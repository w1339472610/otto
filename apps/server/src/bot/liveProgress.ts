import type {
  BotChoiceCard,
  BotTaskStep,
  BotWorkStep,
  OrchestrationV2DomainEvent,
  OrchestrationV2PlanStep,
  OrchestrationV2Run,
  OrchestrationV2TurnItem,
  RunId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { isActiveRun } from "../orchestration-v2/ThreadManagementService.ts";
import { brief } from "./prompt.ts";

const MAX_TRAIL_STEPS = 30;
const INTERNAL_CHAT_TOOLS = new Set(["chat_reply", "chat_tasks", "chat_history", "chat_channels"]);
const WAITING_ITEM_TYPES = new Set<OrchestrationV2TurnItem["type"]>([
  "approval_request",
  "user_input_request",
  "secret_request",
  "link_request",
]);

export interface LiveTurnProgress {
  readonly runId: RunId;
  readonly trailByItemId: Map<string, BotWorkStep>;
  readonly trailOrder: Array<string>;
  readonly waitingItemIds: Set<string>;
  readonly bridgedRequestIds: Set<string>;
  step: BotTaskStep | undefined;
  runWaiting: boolean;
  writing: boolean;
}

export interface LiveEventResult {
  readonly changed: boolean;
  readonly urgent: boolean;
  readonly terminalRun: OrchestrationV2Run | undefined;
  readonly runtimeCard?: BotChoiceCard | undefined;
}

export function createLiveProgress(runId: RunId): LiveTurnProgress {
  return {
    runId,
    trailByItemId: new Map(),
    trailOrder: [],
    waitingItemIds: new Set(),
    bridgedRequestIds: new Set(),
    step: undefined,
    runWaiting: false,
    writing: false,
  };
}

function shortPath(raw: string): string {
  const cleaned = raw.trim().replace(/\/+$/, "");
  if (cleaned === "") return "";
  const parts = cleaned.split("/");
  return parts.length <= 2 ? cleaned : parts.slice(-2).join("/");
}

function classifyCommand(input: string): BotWorkStep {
  const line = input.trim().replace(/\s+/g, " ");
  if (
    /\b(vitest|jest|pytest|cargo\s+test|go\s+test|vp\s+test|(?:npm|pnpm|yarn|bun)\s+test)\b/i.test(
      line,
    )
  ) {
    return { k: "test" };
  }
  if (/\bgit\s+commit\b/i.test(line)) return { k: "commit" };
  if (/\bgit\s+/i.test(line)) return { k: "git" };
  if (/\b(typecheck|lint|check:changed|oxlint|tsc|eslint)\b/i.test(line)) return { k: "check" };
  return { k: "shell", ...(line === "" ? {} : { target: brief(line, 44) }) };
}

function classifyDynamicTool(
  toolName: string | null,
  title: string | null,
): BotWorkStep | undefined {
  const raw = (toolName ?? title ?? "").trim();
  if (raw === "") return { k: "tool" };
  const short = raw.replace(/^mcp__[^_]+__/, "").replace(/^[^./]+\./, "");
  if (INTERNAL_CHAT_TOOLS.has(short) || INTERNAL_CHAT_TOOLS.has(raw)) return undefined;
  const lower = short.toLowerCase();
  const target = title?.trim() ? brief(title.trim(), 40) : brief(short, 40);
  if (/(read|view|cat|open_file|get_file)/.test(lower)) return { k: "read", target };
  if (/(edit|write|patch|replace|create_file|apply_diff)/.test(lower)) return { k: "edit", target };
  if (/(search|grep|glob|find|list_dir)/.test(lower)) return { k: "find", target };
  if (/(web|fetch|http|browser|curl)/.test(lower)) return { k: "web", target };
  return { k: "tool", target };
}

function turnItemToWorkStep(item: OrchestrationV2TurnItem): BotWorkStep | undefined {
  const failed = item.status === "failed";
  switch (item.type) {
    case "command_execution": {
      const step = classifyCommand(item.input);
      const commandFailed =
        failed ||
        item.outputIndicatesFailure === true ||
        (item.exitCode !== undefined && item.exitCode !== 0);
      return commandFailed ? { ...step, failed: true } : step;
    }
    case "file_change": {
      const target = shortPath(item.fileName);
      return {
        k: "edit",
        ...(target === "" ? {} : { target: brief(target, 40) }),
        ...(failed ? { failed: true } : {}),
      };
    }
    case "file_search": {
      const target = item.pattern?.trim();
      return {
        k: "find",
        ...(target ? { target: brief(target, 36) } : {}),
        ...(failed ? { failed: true } : {}),
      };
    }
    case "web_search": {
      const target = item.patterns?.[0]?.trim();
      return {
        k: "web",
        ...(target ? { target: brief(target, 36) } : {}),
        ...(failed ? { failed: true } : {}),
      };
    }
    case "dynamic_tool": {
      const step = classifyDynamicTool(item.toolName, item.title);
      if (step === undefined) return undefined;
      return failed ? { ...step, failed: true } : step;
    }
    case "subagent": {
      const target = item.title?.trim() || brief(item.prompt, 32) || undefined;
      return {
        k: "tool",
        ...(target === undefined ? {} : { target }),
        ...(failed ? { failed: true } : {}),
      };
    }
    case "reasoning":
      return { k: "think" };
    default:
      return undefined;
  }
}

function planStepsToTaskStep(
  steps: ReadonlyArray<OrchestrationV2PlanStep>,
  previous: BotTaskStep | undefined,
  fallbackAtIso: string,
): BotTaskStep | undefined {
  const total = steps.length;
  if (total === 0) return undefined;
  let activeIndex = steps.findIndex((step) => step.status === "running");
  if (activeIndex < 0) activeIndex = steps.findIndex((step) => step.status === "pending");
  if (activeIndex < 0) activeIndex = total - 1;
  const active = steps[activeIndex];
  if (active === undefined) return undefined;
  const index = activeIndex + 1;
  const label = brief(active.text, 48);
  const sameStep = previous !== undefined && previous.index === index && previous.label === label;
  const since = active.durationAnchorAt ?? (sameStep ? previous.since : fallbackAtIso);
  return { index, total, label, since };
}

function sameStep(left: BotWorkStep | undefined, right: BotWorkStep): boolean {
  return (
    left !== undefined &&
    left.k === right.k &&
    left.target === right.target &&
    left.failed === right.failed
  );
}

function sameTaskStep(left: BotTaskStep | undefined, right: BotTaskStep | undefined): boolean {
  if (left === undefined && right === undefined) return true;
  if (left === undefined || right === undefined) return false;
  return (
    left.index === right.index &&
    left.total === right.total &&
    left.label === right.label &&
    left.since === right.since
  );
}

export function applyDomainEvent(
  progress: LiveTurnProgress,
  event: OrchestrationV2DomainEvent,
): LiveEventResult {
  const occurredAtIso = DateTime.formatIso(event.occurredAt);
  switch (event.type) {
    case "run.updated": {
      if (event.payload.id !== progress.runId) {
        return { changed: false, urgent: false, terminalRun: undefined };
      }
      const nextWaiting = event.payload.status === "waiting";
      const waitingChanged = progress.runWaiting !== nextWaiting;
      progress.runWaiting = nextWaiting;
      if (!isActiveRun(event.payload)) {
        return { changed: true, urgent: true, terminalRun: event.payload };
      }
      return { changed: waitingChanged, urgent: waitingChanged, terminalRun: undefined };
    }
    case "plan.updated": {
      if (event.payload.runId !== null && event.payload.runId !== progress.runId) {
        return { changed: false, urgent: false, terminalRun: undefined };
      }
      if (event.payload.kind !== "todo_list") {
        return { changed: false, urgent: false, terminalRun: undefined };
      }
      const nextStep = planStepsToTaskStep(event.payload.steps, progress.step, occurredAtIso);
      const changed = !sameTaskStep(progress.step, nextStep);
      progress.step = nextStep;
      return { changed, urgent: false, terminalRun: undefined };
    }
    case "turn-item.updated": {
      const item = event.payload;
      if (item.runId !== null && item.runId !== progress.runId) {
        return { changed: false, urgent: false, terminalRun: undefined };
      }
      if (item.type === "todo_list") {
        const nextStep = planStepsToTaskStep(item.steps, progress.step, occurredAtIso);
        const changed = !sameTaskStep(progress.step, nextStep);
        progress.step = nextStep;
        return { changed, urgent: false, terminalRun: undefined };
      }
      if (WAITING_ITEM_TYPES.has(item.type)) {
        const isWaiting = item.status === "waiting" || item.status === "pending";
        const before = progress.waitingItemIds.size > 0;
        if (isWaiting) progress.waitingItemIds.add(item.id);
        else progress.waitingItemIds.delete(item.id);
        const after = progress.waitingItemIds.size > 0;
        let runtimeCard: BotChoiceCard | undefined;
        if (isWaiting && item.type === "approval_request") {
          const reqId = String(item.requestId);
          if (!progress.bridgedRequestIds.has(reqId)) {
            progress.bridgedRequestIds.add(reqId);
            runtimeCard = {
              title: brief(item.prompt ?? item.reason ?? item.title ?? "需要你的授权确认", 120),
              options: [
                { label: "允许本次", value: "accept", recommended: true },
                { label: "本会话全部允许", value: "acceptForSession" },
                { label: "拒绝", value: "decline" },
              ],
              runtimeRequestId: reqId,
              runtimeThreadId: String(item.threadId),
              runtimeKind: "approval",
            };
          }
        } else if (isWaiting && item.type === "user_input_request") {
          const reqId = String(item.requestId);
          const firstQ = item.questions[0];
          if (firstQ !== undefined && !progress.bridgedRequestIds.has(reqId)) {
            progress.bridgedRequestIds.add(reqId);
            runtimeCard = {
              title: brief(firstQ.question || firstQ.header, 120),
              options:
                firstQ.options.length > 0
                  ? firstQ.options.map((opt) => ({
                      label: opt.label,
                      ...(opt.description ? { desc: opt.description } : {}),
                      ...(opt.value !== undefined ? { value: opt.value } : {}),
                    }))
                  : [{ label: "继续", value: "继续" }],
              runtimeRequestId: reqId,
              runtimeThreadId: String(item.threadId),
              runtimeKind: "user_input",
              runtimeQuestionId: firstQ.id,
            };
          }
        }
        return {
          changed: before !== after,
          urgent: before !== after || runtimeCard !== undefined,
          terminalRun: undefined,
          ...(runtimeCard === undefined ? {} : { runtimeCard }),
        };
      }
      if (item.type === "assistant_message") {
        const nextWriting = item.streaming && item.text.trim() !== "";
        const changed = progress.writing !== nextWriting;
        progress.writing = nextWriting;
        return { changed, urgent: false, terminalRun: undefined };
      }
      const step = turnItemToWorkStep(item);
      if (step === undefined) {
        return { changed: false, urgent: false, terminalRun: undefined };
      }
      const previous = progress.trailByItemId.get(item.id);
      if (sameStep(previous, step)) {
        return { changed: false, urgent: false, terminalRun: undefined };
      }
      if (previous === undefined) {
        progress.trailOrder.push(item.id);
        while (progress.trailOrder.length > MAX_TRAIL_STEPS) {
          const dropped = progress.trailOrder.shift();
          if (dropped !== undefined) progress.trailByItemId.delete(dropped);
        }
      }
      progress.trailByItemId.set(item.id, step);
      progress.writing = false;
      return { changed: true, urgent: false, terminalRun: undefined };
    }
    default:
      return { changed: false, urgent: false, terminalRun: undefined };
  }
}

export function isWaiting(progress: LiveTurnProgress): boolean {
  return progress.runWaiting || progress.waitingItemIds.size > 0;
}

export function snapshotTrail(progress: LiveTurnProgress): ReadonlyArray<BotWorkStep> {
  const steps: Array<BotWorkStep> = [];
  for (const id of progress.trailOrder) {
    const step = progress.trailByItemId.get(id);
    if (step !== undefined) steps.push(step);
  }
  return steps;
}

export function describeLiveStatus(progress: LiveTurnProgress): string | undefined {
  if (isWaiting(progress)) return "等你回答";
  if (progress.step !== undefined) {
    return `第 ${progress.step.index}/${progress.step.total} 步：${progress.step.label}`;
  }
  if (progress.writing) return "在写回答";
  return undefined;
}
