import {
  type BotAssistant,
  type BotBinding,
  type BotChannel,
  type BotChannelAvatar,
  type BotChoiceOption,
  type BotCommand,
  type BotDigestCard,
  BotError,
  type BotAssistantId,
  type BotFileRef,
  type BotInboxItem,
  type BotMessage,
  type BotRoutine,
  type BotSnapshot,
  type BotTask,
  type BotWorkStep,
  type ChatAttachment,
  CommandId,
  MessageId,
  type ModelSelection,
  type OrchestrationV2BotOrigin,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  type Project,
  ProjectId,
  type ProviderApprovalDecision,
  ProviderInstanceId,
  type RunId,
  RuntimeRequestId,
  type ServerProvider,
  ThreadId,
  type ThreadToolOverrides,
} from "@t3tools/contracts";
import { botRefKey, findBotRefs } from "@t3tools/shared/botMentions";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import * as ThreadMessageIntake from "../orchestration-v2/ThreadMessageIntake.ts";
import {
  isActiveRun,
  ThreadManagementService,
} from "../orchestration-v2/ThreadManagementService.ts";
import { ThreadLaunchService } from "../orchestration-v2/ThreadLaunchService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import {
  applyDomainEvent,
  createLiveProgress,
  describeLiveStatus,
  isWaiting,
  type LiveTurnProgress,
  snapshotTrail,
} from "./liveProgress.ts";
import {
  attachmentClaimMap,
  attachmentNames,
  postAttachmentProblem,
  turnAttachments,
  withClaimedAttachments,
} from "./attachments.ts";
import { formatNotesForPrompt, makeBotMemory } from "./memory.ts";
import {
  brief,
  firstParagraph,
  messageWords,
  messageTurnPrompt,
  persona,
  referenceBlock,
  taskOfReference,
  taskTurnPrompt,
  type BotReference,
} from "./prompt.ts";
import { makeFeishuBridge, type FeishuBridge } from "./feishu/bridge.ts";
import {
  buildBriefingDigestCard,
  buildRoutinePrompt,
  buildStallDigestCard,
  DEFAULT_BOT_PROACTIVE_CONFIG,
  detectStalledItems,
  formatBriefingMessage,
  formatRoutineSchedule,
  formatStallDigestText,
  isBriefingDue,
  isInQuietHours,
  isQuietNoUpdateAnswer,
  isRecoverableInterruption,
  isRoutineDue,
  localDateKey,
  normalizeProactiveConfig,
  routineFromInput,
  ROUTINE_STATUS_WORD,
  type RoutineDraftInput,
} from "./proactive.ts";
import { type BotLogEntry, type BotStoredState, makeBotStore } from "./store.ts";

const MAX_SNAPSHOT_MESSAGES_PER_CHANNEL = 300;
const MAX_NOTES = 12;
const LIVE_BROADCAST_MS = 250;
const MAX_TURN_MS = 2 * 60 * 60 * 1000;
const GENERAL_CHANNEL_ID = "general";
/** Threads the bot layer runs have ids of this shape, which is how its tools know their caller. */
const BOT_THREAD_PREFIX = "bot:";
const BOT_TASK_THREAD_PREFIX = "bot:task:";
const TOOL_ITEMS = new Set<OrchestrationV2TurnItem["type"]>([
  "subagent",
  "command_execution",
  "dynamic_tool",
  "file_change",
  "file_search",
  "web_search",
]);
const STATUS_WORD: Partial<Record<OrchestrationV2Run["status"], string>> = {
  queued: "这一轮一直在排队，没有开始",
  failed: "这一轮出错了",
  interrupted: "这一轮中途断了",
  cancelled: "这一轮被停止了",
  rolled_back: "这一轮被回退了",
};
const TASK_WORD: Record<BotTask["status"], string> = {
  queued: "排队中",
  running: "在做",
  waiting: "等你回答",
  done: "已完成",
  failed: "没做完",
  stopped: "已停止",
};
const RUNTIME_MODE_RANK: Record<BotAssistant["runtimeMode"], number> = {
  "approval-required": 0,
  "auto-accept-edits": 1,
  auto: 2,
  "full-access": 3,
};
const RUNTIME_MODES = Object.keys(RUNTIME_MODE_RANK) as ReadonlyArray<BotAssistant["runtimeMode"]>;

export const isBotThread = (threadId: string): boolean => threadId.startsWith(BOT_THREAD_PREFIX);
export const isBotTaskThread = (threadId: string): boolean =>
  threadId.startsWith(BOT_TASK_THREAD_PREFIX);

type StoredState = BotStoredState;

/** A turn of an assistant's thread that the channel is waiting on. Not kept across restarts. */
interface Turn {
  readonly threadId: string;
  readonly projectId: string;
  readonly channelId: string;
  /** The person's messages this turn answers; the answer quotes the first. */
  readonly requests: Array<number>;
  /** The channel message that holds the working card and then the answer. */
  readonly cardSeq: number;
  /** Set when this turn does a handed-out task. */
  readonly taskId: string | undefined;
  /** Epoch ms when the turn started, used to compute `tookMs` on finish. */
  readonly startedAtMs: number;
  /** Active run id for interruption (`stopTurn`). */
  runId: RunId | undefined;
  /** A task was handed out during this turn; the record is its answer. */
  dispatched: boolean;
}

interface LiveTurnEntry {
  readonly turn: Turn;
  readonly progress: LiveTurnProgress;
}

interface TakeInput {
  readonly assistant: BotAssistant;
  readonly channelId: string;
  readonly requests: ReadonlyArray<number>;
  readonly prompt: string;
  /** The uploads the turn carries, as the person's messages hold them. */
  readonly attachments?: ReadonlyArray<ChatAttachment>;
  /** The thread to speak in, when it is not the assistant's thread for the channel. */
  readonly target?:
    | {
        readonly threadId: string;
        readonly projectId: string;
        readonly modelSelection?: ModelSelection;
      }
    | undefined;
  /** An existing channel message that holds this turn's card; a new one is posted when left out. */
  readonly cardSeq?: number;
  readonly queuedReply?: true;
  readonly thread?: number;
  readonly taskId?: string;
}

export interface BotStartTaskInput {
  readonly title: string;
  readonly brief: string;
  readonly say: string;
  /** Who does it: an assistant's id or name, as the requester wrote it. */
  readonly assistant?: string | undefined;
}

type TurnEffect = Effect.fn.Return<void, BotError>;

interface TopicReply {
  readonly channelId: string;
  readonly thread: number;
  readonly assistantId: string;
}

function queuedTopicReply(message: BotMessage): TopicReply | undefined {
  return message.card?.state === "working" &&
    message.card.queued === true &&
    message.thread !== undefined &&
    message.replyTo !== undefined
    ? { channelId: message.channelId, thread: message.thread, assistantId: message.by }
    : undefined;
}

const SEED_ASSISTANTS: ReadonlyArray<BotAssistant> = [
  {
    id: "lead",
    name: "主管",
    tagline: "你的总助理：接需求、派给合适的助手、跟进度",
    job: "你是这个空间的主管。和用户聊清楚要什么，把要动手的活写成任务派给合适的助手，跟进进度，只把需要用户拍板的事带回来。自己不直接改代码、不做调研，这些都派出去。闲聊和简单的问题直接回答。",
    ways: [
      "一件能单独验收的交付派成一件任务，不按步骤拆",
      "派活时把对方原话里没有的背景和验收标准写进说明",
    ],
    rules: ["回复用中文，结论先行", "涉及删除数据或对外发送，先问一次"],
    canDispatch: true,
    workspaceRoot: "",
    modelSelection: null,
    runtimeMode: "full-access",
    builtin: true,
  },
  {
    id: "dev",
    name: "开发助手",
    tagline: "写代码、修 bug、跑测试",
    job: "负责开发：读代码、改实现、补测试，改完自己验证一遍再交付。交付时说清改了哪些文件、怎么验证的、还有什么没做。没让提交就不提交、不推送。",
    ways: ["先读懂现有代码和测试再动手", "没让提交就不提交、不推送"],
    rules: [],
    canDispatch: false,
    workspaceRoot: "",
    modelSelection: null,
    runtimeMode: "full-access",
    builtin: true,
  },
];

const now = () => Effect.map(DateTime.now, DateTime.formatIso);
const fail = (message: string) => Effect.fail(new BotError({ message }));

function describe(cause: unknown): string {
  if (typeof cause === "object" && cause !== null && "message" in cause) {
    const message = (cause as { readonly message: unknown }).message;
    if (typeof message === "string") return message;
  }
  return String(cause);
}

/** Resolves the main-flow message a `task-report` should quote: never quote an internal `task-note` relay. */
export function resolveMainReportReplyTo(
  messages: ReadonlyArray<BotMessage>,
  task: Pick<BotTask, "channelId" | "requestSeq" | "answerSeq">,
): number {
  if (task.answerSeq === undefined) return task.requestSeq;
  const answer = messages.find(
    (candidate) => candidate.channelId === task.channelId && candidate.seq === task.answerSeq,
  );
  if (answer === undefined) return task.requestSeq;
  if (answer.thread === undefined) return answer.seq;
  if (answer.card?.kind === "task-note" && answer.replyTo !== undefined) {
    const relayedFrom = messages.find(
      (candidate) => candidate.channelId === task.channelId && candidate.seq === answer.replyTo,
    );
    if (
      relayedFrom !== undefined &&
      relayedFrom.thread === undefined &&
      relayedFrom.by === "user"
    ) {
      return relayedFrom.seq;
    }
  }
  return task.requestSeq;
}

function nextSeq(state: StoredState, channelId: string): number {
  return (
    state.messages.reduce((highest, message) => {
      if (message.channelId !== channelId) return highest;
      return Math.max(highest, message.seq);
    }, 0) + 1
  );
}

function withMessages(state: StoredState, added: ReadonlyArray<BotMessage>): StoredState {
  return { ...state, messages: [...state.messages, ...added] };
}

function recentMessagesPerChannel(
  messages: ReadonlyArray<BotMessage>,
  limit: number,
): ReadonlyArray<BotMessage> {
  const kept: Array<BotMessage> = [];
  const counts = new Map<string, number>();
  for (const message of [...messages].toReversed()) {
    const count = (counts.get(message.channelId) ?? 0) + 1;
    counts.set(message.channelId, count);
    if (count <= limit) kept.push(message);
  }
  return kept.reverse();
}

function patchMessage(
  state: StoredState,
  channelId: string,
  seq: number,
  patch: (message: BotMessage) => BotMessage,
): StoredState {
  return {
    ...state,
    messages: state.messages.map((message) =>
      message.channelId === channelId && message.seq === seq ? patch(message) : message,
    ),
  };
}

function concurrencyLimitOf(raw: BotAssistant["maxConcurrency"]): number | undefined {
  if (raw === undefined || !Number.isFinite(raw) || raw <= 0) return undefined;
  return Math.max(1, Math.floor(raw));
}

const bindingKey = (channelId: string, assistantId: string, thread?: number): string =>
  thread === undefined ? `${channelId}|${assistantId}` : `${channelId}#${thread}|${assistantId}`;

function patchTaskCards(
  state: StoredState,
  task: Pick<BotTask, "channelId" | "recordSeq" | "doerDm">,
  patch: (card: NonNullable<BotMessage["card"]>) => NonNullable<BotMessage["card"]>,
): StoredState {
  const withOrigin = patchMessage(state, task.channelId, task.recordSeq, (message) =>
    message.card === undefined ? message : { ...message, card: patch(message.card) },
  );
  if (task.doerDm === undefined) return withOrigin;
  return patchMessage(withOrigin, task.doerDm.channelId, task.doerDm.seq, (message) =>
    message.card === undefined ? message : { ...message, card: patch(message.card) },
  );
}

/** A task opened again has no end, as one that never ended has none. */
const withoutEndedAt = (task: BotTask): BotTask => {
  const { endedAt: _endedAt, ...rest } = task;
  return rest;
};

const findMessage = (state: StoredState, channelId: string, seq: number) =>
  state.messages.find((message) => message.channelId === channelId && message.seq === seq);

/** Assistants participating in a channel; legacy channels without `memberIds` include all assistants. */
function channelAssistants(state: StoredState, channel: BotChannel): ReadonlyArray<BotAssistant> {
  if (channel.kind === "dm" && channel.assistantId !== undefined) {
    return state.assistants.filter((assistant) => assistant.id === channel.assistantId);
  }
  if (channel.memberIds === undefined) return state.assistants;
  const allowed = new Set(channel.memberIds);
  return state.assistants.filter((assistant) => allowed.has(assistant.id));
}

/** By id or name, as an agent might write it, with or without the `@`. */
function resolveAssistant(assistants: ReadonlyArray<BotAssistant>, word: string | undefined) {
  const needle = word?.trim().replace(/^@/, "");
  if (!needle) return undefined;
  return (
    assistants.find((assistant) => assistant.id === needle) ??
    assistants.find((assistant) => assistant.name === needle) ??
    assistants.find((assistant) => assistant.name.includes(needle))
  );
}

/** Where a thread stands in the space: a channel it speaks in, or a task it does. */
function contextOf(state: StoredState, threadId: string) {
  const binding = Object.values(state.bindings).find(
    (candidate) => candidate.threadId === threadId,
  );
  if (binding !== undefined) {
    return {
      kind: "channel" as const,
      channelId: binding.channelId,
      thread: binding.thread,
      speaker: state.assistants.find((assistant) => assistant.id === binding.assistantId),
    };
  }
  const task = state.tasks.find((candidate) => candidate.threadId === threadId);
  if (task !== undefined) return { kind: "task" as const, channelId: task.channelId, task };
  return undefined;
}

/** The text a turn ended on, after its last tool call, and the error it ended with. */
export function turnOutcome(items: ReadonlyArray<OrchestrationV2TurnItem>) {
  const ordered = items.toSorted((left, right) => left.ordinal - right.ordinal);
  let lastTool = -1;
  ordered.forEach((item, index) => {
    if (TOOL_ITEMS.has(item.type)) lastTool = index;
  });
  const words = (candidates: ReadonlyArray<OrchestrationV2TurnItem>) =>
    candidates
      .filter((item) => item.type === "assistant_message")
      .map((item) => (item.type === "assistant_message" ? item.text.trim() : ""))
      .filter((part) => part !== "")
      .join("\n\n");
  /** The last paragraph of what was said, when the turn ended without closing words. */
  const closing = (text: string) => {
    const last = text.lastIndexOf("\n\n");
    return last < 0 ? text : text.slice(last + 2);
  };
  const error = ordered.findLast((item) => item.type === "error");
  const seenFiles = new Set<string>();
  const files: BotFileRef[] = [];
  const pushFile = (rawPath: string) => {
    const cleaned = rawPath.trim();
    if (cleaned === "" || seenFiles.has(cleaned)) return;
    seenFiles.add(cleaned);
    const name = cleaned.split(/[\\/]/).pop();
    files.push({
      path: cleaned,
      ...(name !== undefined && name !== "" ? { name } : {}),
    });
  };
  for (const item of ordered) {
    if (item.type !== "file_change" || item.status === "failed") continue;
    if (item.changes !== undefined && item.changes.length > 0) {
      for (const change of item.changes) {
        if (/^del(ete)?/i.test(change.operation)) continue;
        pushFile(change.path);
      }
    } else {
      pushFile(item.fileName);
    }
  }
  return {
    // A turn that ended on a tool call has no closing words; what it said last before is the answer.
    text: words(ordered.slice(lastTool + 1)) || closing(words(ordered)),
    error: error?.type === "error" ? error.failure.message : undefined,
    files,
  };
}

function assistantToolOverrides(assistant: BotAssistant): ThreadToolOverrides | undefined {
  const disabled = assistant.disabledMcpServers;
  if (disabled === undefined || disabled.length === 0) return undefined;
  return { mcpServers: Object.fromEntries(disabled.map((name) => [name, false])) };
}

function supportedMode(
  requested: BotAssistant["runtimeMode"],
  provider: ServerProvider | undefined,
): BotAssistant["runtimeMode"] {
  const supported = provider?.supportedRuntimeModes;
  if (supported === undefined || supported.length === 0 || supported.includes(requested))
    return requested;
  return (
    supported
      .filter((mode) => RUNTIME_MODE_RANK[mode] <= RUNTIME_MODE_RANK[requested])
      .toSorted((left, right) => RUNTIME_MODE_RANK[right] - RUNTIME_MODE_RANK[left])[0] ??
    "approval-required"
  );
}

/** The words of a text without its markdown; its marks are noise in a one-line excerpt. */
export const plainText = (text: string) =>
  text
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1")
    .replace(/```[^\n]*\n/g, "")
    .replace(/\n?```/g, "")
    .replace(/`([^`\n]*)`/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/(^|\n)#+\s+/g, "$1");

const flatten = (text: string) => brief(plainText(text).replace(/\s+/g, " "), 160);

export class Bot extends Context.Service<
  Bot,
  {
    readonly snapshot: Effect.Effect<BotSnapshot>;
    /** Emits the current state, then every change. */
    readonly streamChanges: Stream.Stream<BotSnapshot>;
    readonly command: (input: BotCommand) => Effect.Effect<BotSnapshot, BotError>;
    /** What an assistant has in a thread the bot layer runs; `threadId` is the calling thread. */
    readonly reply: (threadId: string, text: string) => Effect.Effect<string, BotError>;
    readonly postCard: (
      threadId: string,
      title: string,
      options: ReadonlyArray<BotChoiceOption>,
    ) => Effect.Effect<string, BotError>;
    readonly searchHistory: (
      threadId: string,
      query: string,
      limit: number | undefined,
    ) => Effect.Effect<string, BotError>;
    readonly startTask: (
      threadId: string,
      input: BotStartTaskInput,
    ) => Effect.Effect<string, BotError>;
    readonly tellTask: (
      threadId: string,
      task: string,
      text: string,
    ) => Effect.Effect<string, BotError>;
    readonly stopTask: (threadId: string, taskId: string) => Effect.Effect<string, BotError>;
    readonly retryTask: (threadId: string, taskId: string) => Effect.Effect<string, BotError>;
    readonly tasksText: (threadId: string) => Effect.Effect<string, BotError>;
    readonly historyText: (
      threadId: string,
      channel: string | undefined,
      limit: number | undefined,
    ) => Effect.Effect<string, BotError>;
    readonly addRule: (threadId: string, rule: string) => Effect.Effect<string, BotError>;
    readonly removeRule: (threadId: string, index: number) => Effect.Effect<string, BotError>;
    readonly addNote: (
      threadId: string,
      section: "lessons" | "background",
      text: string,
    ) => Effect.Effect<string, BotError>;
    readonly fixNote: (
      threadId: string,
      section: "lessons" | "background",
      match: string,
      replacement: string | undefined,
    ) => Effect.Effect<string, BotError>;
    readonly assistantsText: (threadId: string) => Effect.Effect<string, BotError>;
    readonly saveAssistantFromThread: (
      threadId: string,
      assistant: BotAssistant,
    ) => Effect.Effect<string, BotError>;
    readonly deleteAssistantFromThread: (
      threadId: string,
      id: string,
    ) => Effect.Effect<string, BotError>;
    readonly createChannelFromThread: (
      threadId: string,
      name: string,
    ) => Effect.Effect<string, BotError>;
    readonly routinesText: (threadId: string) => Effect.Effect<string, BotError>;
    readonly saveRoutineFromThread: (
      threadId: string,
      input: RoutineDraftInput,
    ) => Effect.Effect<string, BotError>;
    readonly deleteRoutineFromThread: (
      threadId: string,
      routine: string,
    ) => Effect.Effect<string, BotError>;
  }
>()("t3/bot/Bot") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const config = yield* ServerConfig.ServerConfig;
  const documents = yield* DocumentText.DocumentText;
  const orchestrator = yield* OrchestratorV2;
  const threads = yield* ThreadManagementService;
  const launches = yield* ThreadLaunchService;
  const projects = yield* ProjectService.ProjectService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const platform = yield* HostProcess.Platform;
  const secretStore = Option.getOrUndefined(
    yield* Effect.serviceOption(ServerSecretStore.ServerSecretStore),
  );
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  let feishuBridge: FeishuBridge | undefined;

  const store = makeBotStore({ baseDir: config.baseDir, fs, path, platform });
  const memory = yield* makeBotMemory({ baseDir: config.baseDir, fs, path, platform });
  const uuid = random.uuidV4();
  const lock = yield* Semaphore.make(1);
  const projectLock = yield* KeyedLock.make<string>();
  const topicLock = yield* KeyedLock.make<string>();
  const taskLaunchLock = yield* KeyedLock.make<string>();
  const changes = yield* PubSub.sliding<BotSnapshot>(1);
  const turns = new Map<string, Turn>();
  type PendingBatchItem = { readonly assistant: BotAssistant; readonly message: BotMessage };
  // Buffers messages arriving while a thread's turn window is open so they drain together in strict serial order.
  const pendingBatch = new Map<string, PendingBatchItem[]>();
  const enqueuePendingBatch = (threadId: string, item: PendingBatchItem): void => {
    const queue = pendingBatch.get(threadId);
    if (queue !== undefined) queue.push(item);
    else pendingBatch.set(threadId, [item]);
  };
  // Tracks the last persona/rules/notes fingerprint injected per durable thread so follow-up turns stay compact.
  const injectedPersona = new Map<string, string>();
  const personaFingerprint = (
    assistant: BotAssistant,
    channelName: string,
    channelKind: "dm" | "channel",
    notesBlock: string,
  ): string =>
    [
      assistant.name,
      assistant.job,
      assistant.tagline,
      ...(assistant.ways ?? []),
      ...(assistant.rules ?? []),
      assistant.needs ?? "",
      String(assistant.canDispatch),
      ...(assistant.allowCall ?? []),
      channelKind,
      channelName,
      notesBlock,
    ].join("\u001f");
  const liveTurns = new Map<string, LiveTurnEntry>();
  const availableTaskSlots = (state: StoredState, doer: BotAssistant): number => {
    const limit = concurrencyLimitOf(doer.maxConcurrency);
    if (limit === undefined) return Infinity;
    const active = state.tasks.filter((task) => {
      if (task.doerId !== doer.id || task.archived === true || task.status !== "running") {
        return false;
      }
      const live = task.threadId === null ? undefined : liveTurns.get(task.threadId);
      return live === undefined || !isWaiting(live.progress);
    }).length;
    return Math.max(0, limit - active);
  };
  const notesCache = new Map<string, string>();
  const liveFlushFiberRef = yield* Ref.make<Fiber.Fiber<void> | undefined>(undefined);
  const lastLiveAtRef = yield* Ref.make(0);

  const refreshNoteCache = Effect.fn("Bot.refreshNoteCache")(function* (assistantId: string) {
    const loaded = yield* memory.read(assistantId);
    notesCache.set(assistantId, loaded.raw);
  });

  const speakerLabel = (assistants: ReadonlyArray<BotAssistant>, by: string) =>
    by === "user"
      ? "用户"
      : by === "host"
        ? "系统"
        : (assistants.find((assistant) => assistant.id === by)?.name ?? by);

  const seed = (at: string): StoredState => ({
    assistants: structuredClone(SEED_ASSISTANTS),
    channels: [{ id: GENERAL_CHANNEL_ID, name: "大厅", kind: "channel", createdAt: at }],
    messages: [],
    bindings: {},
    tasks: [],
    inbox: [],
    proactive: { ...DEFAULT_BOT_PROACTIVE_CONFIG },
    routines: [],
  });

  const load = Effect.gen(function* () {
    const restartedAt = yield* now();
    const stored = yield* store.load(seed, restartedAt, speakerLabel);
    for (const assistant of stored.assistants) {
      yield* refreshNoteCache(assistant.id);
    }
    const recoverableTaskIds = new Set(
      stored.tasks
        .filter(
          (task) =>
            task.status === "queued" ||
            ((task.status === "running" || task.status === "waiting") && task.threadId !== null),
        )
        .map((task) => task.id),
    );
    let dirty = false;
    const messages = stored.messages.map((message) => {
      if (message.card?.state !== "working" || message.card.queued === true) return message;
      if (message.card.taskId !== undefined && recoverableTaskIds.has(message.card.taskId)) {
        return message;
      }
      dirty = true;
      return {
        ...message,
        text: message.text || "（服务重启，这一轮中途被打断）",
        card: { ...message.card, state: "failed" as const, reason: "服务重启，中途被打断" },
      };
    });
    const tasks = stored.tasks.map((task) => {
      if (task.status !== "running" && task.status !== "waiting") return task;
      if (task.threadId !== null) return task;
      dirty = true;
      return {
        ...task,
        status: "failed" as const,
        result: "服务重启，中途被打断",
        endedAt: restartedAt,
      };
    });
    const next: StoredState = { ...stored, messages, tasks };
    if (dirty) {
      yield* store.saveMeta(next);
      for (let i = 0; i < stored.messages.length; i += 1) {
        const before = stored.messages[i];
        const after = messages[i];
        if (before !== undefined && after !== undefined && before !== after) {
          yield* store.appendEntry(after.channelId, {
            v: 1,
            kind: "edit",
            seq: after.seq,
            message: after,
            ts: restartedAt,
          });
        }
      }
    }
    return next;
  });

  const stateRef = yield* Ref.make(yield* load);
  const seqRef = yield* Ref.make(0);

  const rootOf = (assistant: BotAssistant) =>
    assistant.workspaceRoot.trim() || path.join(config.baseDir, "bot", "workspaces", assistant.id);

  const toSnapshot = (state: StoredState, seq: number): BotSnapshot => {
    const liveByCard = new Map<string, LiveTurnProgress>();
    const liveByTask = new Map<string, LiveTurnProgress>();
    for (const entry of liveTurns.values()) {
      liveByCard.set(`${entry.turn.channelId}:${entry.turn.cardSeq}`, entry.progress);
      if (entry.turn.taskId !== undefined) {
        liveByTask.set(entry.turn.taskId, entry.progress);
      }
    }
    return {
      seq,
      assistants: state.assistants.map((assistant) => ({
        ...assistant,
        workspaceRoot: rootOf(assistant),
      })),
      channels: [...state.channels],
      messages: recentMessagesPerChannel(state.messages, MAX_SNAPSHOT_MESSAGES_PER_CHANNEL).map(
        (message) => {
          if (message.card?.state !== "working") return message;
          const progress = liveByCard.get(`${message.channelId}:${message.seq}`);
          if (progress === undefined) return message;
          const trail = snapshotTrail(progress);
          const statusText = describeLiveStatus(progress);
          const waiting = isWaiting(progress);
          return {
            ...message,
            card: {
              ...message.card,
              ...(trail.length > 0 ? { trail } : {}),
              ...(statusText !== undefined ? { statusText } : {}),
              ...(waiting ? { waiting: true } : {}),
            },
          };
        },
      ),
      tasks: state.tasks.slice(-200).map((task) => {
        if (task.status !== "running") return task;
        const progress = liveByTask.get(task.id);
        if (progress === undefined) return task;
        const waiting = isWaiting(progress);
        return {
          ...task,
          ...(waiting ? { status: "waiting" as const } : {}),
          ...(progress.step !== undefined ? { step: progress.step } : {}),
        };
      }),
      inbox: state.inbox
        .toReversed()
        .filter((item, index) => item.state === "pending" || index < 30)
        .slice(0, 200),
      bindings: Object.values(state.bindings),
      notes: Object.fromEntries(notesCache),
      ...(feishuBridge ? { feishu: feishuBridge.getState() } : {}),
      proactive: normalizeProactiveConfig(state.proactive),
      routines: [...(state.routines ?? [])],
    };
  };

  const publishSnapshot = (state: StoredState, seq: number) => {
    const snap = toSnapshot(state, seq);
    feishuBridge?.onBotSnapshot(snap);
    return PubSub.publish(changes, snap);
  };

  const current = Effect.map(Effect.all([Ref.get(seqRef), Ref.get(stateRef)]), ([seq, state]) =>
    toSnapshot(state, seq),
  );

  /** Publishes in-memory live progress without writing to disk. */
  const broadcastLiveNow = Effect.gen(function* () {
    const pending = yield* Ref.getAndSet(liveFlushFiberRef, undefined);
    if (pending !== undefined) yield* Fiber.interrupt(pending);
    const at = yield* Clock.currentTimeMillis;
    yield* Ref.set(lastLiveAtRef, at);
    const state = yield* Ref.get(stateRef);
    const seq = yield* Ref.updateAndGet(seqRef, (count) => count + 1);
    yield* publishSnapshot(state, seq);
  });

  // Hot path for per-event live progress throttling; avoids a span on every stream chunk.
  const scheduleLiveBroadcast = Effect.fnUntraced(function* (urgent: boolean) {
    if (urgent) {
      yield* broadcastLiveNow;
      return;
    }
    const at = yield* Clock.currentTimeMillis;
    const last = yield* Ref.get(lastLiveAtRef);
    if (at - last >= LIVE_BROADCAST_MS) {
      yield* broadcastLiveNow;
      return;
    }
    const existing = yield* Ref.get(liveFlushFiberRef);
    if (existing !== undefined) return;
    const delay = Math.max(1, LIVE_BROADCAST_MS - (at - last));
    const fiber = yield* Effect.sleep(Duration.millis(delay)).pipe(
      Effect.andThen(broadcastLiveNow),
      Effect.forkDetach,
    );
    yield* Ref.set(liveFlushFiberRef, fiber);
  });

  /** Persists metadata and appends changed message log entries to room JSONL + Markdown mirrors. */
  const persistDelta = Effect.fn("Bot.persistDelta")(function* (
    prev: StoredState,
    next: StoredState,
    ts: string,
  ) {
    const metaChanged =
      prev.assistants !== next.assistants ||
      prev.channels !== next.channels ||
      prev.bindings !== next.bindings ||
      prev.tasks !== next.tasks ||
      prev.inbox !== next.inbox ||
      prev.proactive !== next.proactive ||
      prev.routines !== next.routines;
    if (metaChanged) {
      yield* store.saveMeta(next);
    }
    if (prev.messages === next.messages) return;
    const prevMap = new Map<string, BotMessage>();
    for (const message of prev.messages) {
      prevMap.set(`${message.channelId}:${message.seq}`, message);
    }
    const nextMap = new Map<string, BotMessage>();
    for (const message of next.messages) {
      const key = `${message.channelId}:${message.seq}`;
      nextMap.set(key, message);
      const before = prevMap.get(key);
      if (before === undefined) {
        yield* store.appendEntry(
          message.channelId,
          { v: 1, kind: "message", message },
          speakerLabel(next.assistants, message.by),
        );
      } else if (before !== message) {
        const edit: BotLogEntry = { v: 1, kind: "edit", seq: message.seq, message, ts };
        yield* store.appendEntry(message.channelId, edit);
      }
    }
    for (const [key, before] of prevMap) {
      if (!nextMap.has(key)) {
        yield* store.appendEntry(before.channelId, {
          v: 1,
          kind: "remove",
          seq: before.seq,
          ts,
        });
      }
    }
  });

  /** Every change goes through here, one at a time: save it, then show it. */
  const mutate = <A>(update: (state: StoredState) => readonly [A, StoredState]) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const prev = yield* Ref.get(stateRef);
        const [result, next] = update(prev);
        if (next === prev) return result;
        yield* Ref.set(stateRef, next);
        const ts = yield* now();
        yield* persistDelta(prev, next, ts);
        const seq = yield* Ref.updateAndGet(seqRef, (count) => count + 1);
        yield* publishSnapshot(next, seq);
        return result;
      }),
    );

  const post = (message: Omit<BotMessage, "seq" | "createdAt">) =>
    Effect.flatMap(now(), (createdAt) =>
      mutate((state) => {
        const full: BotMessage = {
          ...message,
          seq: nextSeq(state, message.channelId),
          createdAt,
        };
        return [full, withMessages(state, [full])] as const;
      }),
    );

  const annotate = (turn: Turn, note: string) =>
    mutate(
      (state) =>
        [
          undefined,
          patchMessage(state, turn.channelId, turn.cardSeq, (message) =>
            message.card === undefined
              ? message
              : {
                  ...message,
                  card: { ...message.card, notes: [...message.card.notes, note].slice(-MAX_NOTES) },
                },
          ),
        ] as const,
    );

  const ensureProject = Effect.fn("Bot.ensureProject")(function* (assistant: BotAssistant) {
    const root = rootOf(assistant);
    return yield* projectLock.withLock(
      root,
      Effect.gen(function* () {
        yield* fs
          .makeDirectory(root, { recursive: true })
          .pipe(Effect.orElseSucceed(() => undefined));
        const existing = yield* projects
          .getByWorkspaceRoot(root)
          .pipe(Effect.orElseSucceed((): Option.Option<Project> => Option.none()));
        if (Option.isSome(existing) && existing.value.deletedAt === null) return existing.value;
        const commandId = CommandId.make(`bot:project:${assistant.id}:${yield* uuid}`);
        return yield* projects
          .create({
            commandId,
            projectId: ProjectId.make(commandId),
            title: assistant.name,
            workspaceRoot: root,
            createWorkspaceRootIfMissing: true,
          })
          .pipe(
            Effect.mapError(
              (error) =>
                new BotError({
                  message: `没能登记「${assistant.name}」的工作区：${error.message}`,
                }),
            ),
          );
      }),
    );
  });

  const ensureDmChannel = Effect.fn("Bot.ensureDmChannel")(function* (assistant: BotAssistant) {
    const id = `dm-${assistant.id}`;
    const state = yield* Ref.get(stateRef);
    if (state.channels.some((channel) => channel.id === id)) return id;
    const createdAt = yield* now();
    yield* mutate((latest) => {
      if (latest.channels.some((channel) => channel.id === id)) return [undefined, latest];
      return [
        undefined,
        {
          ...latest,
          channels: [
            ...latest.channels,
            {
              id,
              name: assistant.name,
              kind: "dm" as const,
              assistantId: assistant.id,
              createdAt,
            },
          ],
        },
      ] as const;
    });
    return id;
  });

  /** What an assistant runs on: its own choice, the project's default, else the first usable provider. */
  const resolveModel = Effect.fn("Bot.resolveModel")(function* (
    assistant: BotAssistant,
    project: Project,
  ) {
    const providers = yield* providerRegistry.getProviders;
    const usable = (provider: ServerProvider | undefined): provider is ServerProvider =>
      provider !== undefined && provider.enabled && provider.installed;
    const chosen = assistant.modelSelection;
    if (chosen !== null) {
      const instanceId = ProviderInstanceId.make(chosen.instanceId);
      const provider = providers.find((candidate) => candidate.instanceId === instanceId);
      if (!usable(provider))
        return yield* fail(
          `「${assistant.name}」选的模型（${chosen.instanceId}）现在用不了，请在「空间」页给它换一个。`,
        );
      return {
        provider,
        selection: { instanceId, model: chosen.model } satisfies ModelSelection,
      };
    }
    const projectDefault = project.defaultModelSelection;
    if (projectDefault !== null && projectDefault.instanceId !== undefined) {
      const provider = providers.find(
        (candidate) => candidate.instanceId === projectDefault.instanceId,
      );
      if (usable(provider))
        return {
          provider,
          selection: { instanceId: provider.instanceId, model: projectDefault.model },
        };
    }
    const provider = providers.find(usable);
    const model =
      provider?.models.find((candidate) => candidate.isDefault)?.slug ?? provider?.models[0]?.slug;
    if (provider === undefined || model === undefined)
      return yield* fail("还没有能用的模型：先在 Otto 的设置里装好并登录一个 provider。");
    if (provider.auth.status === "unauthenticated")
      return yield* fail(
        `${provider.displayName ?? provider.instanceId} 还没登录，先在 Otto 的设置里登录。`,
      );
    return { provider, selection: { instanceId: provider.instanceId, model } };
  });

  /** A new thread in the assistant's workspace, for a task or for a channel. */
  const launch = Effect.fn("Bot.launch")(function* (input: {
    readonly assistant: BotAssistant;
    readonly title: string;
    /** Left out for a thread of its own, as a task has. */
    readonly threadId: string | undefined;
    readonly prompt: string | undefined;
    readonly botOrigin: OrchestrationV2BotOrigin;
  }) {
    const project = yield* ensureProject(input.assistant);
    const { provider, selection } = yield* resolveModel(input.assistant, project);
    const id = yield* uuid;
    const prefix = input.botOrigin.kind === "task" ? BOT_TASK_THREAD_PREFIX : BOT_THREAD_PREFIX;
    const threadId = ThreadId.make(input.threadId ?? `${prefix}${id}`);
    const messageId = MessageId.make(`bot:first:${id}`);
    const modelSelection = selection satisfies ModelSelection;
    const toolOverrides = assistantToolOverrides(input.assistant);
    const result = yield* launches
      .launch({
        commandId: CommandId.make(`bot:launch:${id}`),
        threadId,
        projectId: project.id,
        title: input.title,
        modelSelection,
        runtimeMode: supportedMode(input.assistant.runtimeMode, provider),
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        ...(toolOverrides === undefined ? {} : { toolOverrides }),
        ...(input.prompt === undefined
          ? {}
          : { initialMessage: { messageId, text: input.prompt, attachments: [] } }),
        createdBy: "user",
        creationSource: "server",
        botOrigin: input.botOrigin,
      })
      .pipe(
        Effect.mapError(
          (error) =>
            new BotError({ message: `没能给「${input.assistant.name}」开会话：${error.message}` }),
        ),
      );
    const run = result.projection.runs.find((candidate) => candidate.userMessageId === messageId);
    return {
      threadId: threadId as string,
      projectId: project.id as string,
      runId: (run?.id ?? null) as RunId | null,
      modelSelection: result.projection.thread.modelSelection,
    };
  });

  const ensureBinding = Effect.fn("Bot.ensureBinding")(function* (
    assistant: BotAssistant,
    channelId: string,
    thread?: number,
  ) {
    const key = bindingKey(channelId, assistant.id, thread);
    const state = yield* Ref.get(stateRef);
    const existing = state.bindings[key];
    if (existing !== undefined) {
      const shell = yield* threads
        .getThreadShell(ThreadId.make(existing.threadId))
        .pipe(Effect.orElseSucceed(() => null));
      if (shell !== null && shell.deletedAt === null)
        return {
          threadId: existing.threadId,
          projectId: existing.projectId,
          modelSelection: shell.modelSelection,
        };
      yield* mutate((latest) => {
        const bindings = { ...latest.bindings };
        delete bindings[key];
        return [undefined, { ...latest, bindings }] as const;
      });
    }
    const channel = state.channels.find((candidate) => candidate.id === channelId);
    const channelTitle = channel?.name?.trim() || channelId;
    const baseTitle =
      channel?.kind === "dm"
        ? `与${assistant.name}的私信`
        : channelTitle === assistant.name
          ? channelTitle
          : `${channelTitle} · ${assistant.name}`;
    const title = thread === undefined ? baseTitle : `${baseTitle} · 话题 #${thread}`;
    const botOrigin: OrchestrationV2BotOrigin = {
      channelId,
      assistantId: assistant.id,
      kind: "channel",
      ...(thread === undefined ? {} : { recordSeq: thread }),
    };
    const deterministicThreadId =
      thread === undefined
        ? `${BOT_THREAD_PREFIX}${channelId}:${assistant.id}`
        : `${BOT_THREAD_PREFIX}${channelId}:t${thread}:${assistant.id}`;
    const launched = yield* launch({
      assistant,
      title,
      threadId: deterministicThreadId,
      prompt: undefined,
      botOrigin,
    }).pipe(
      // A thread the person deleted keeps its id, so the replacement takes one of its own.
      Effect.catch(() =>
        launch({ assistant, title, threadId: undefined, prompt: undefined, botOrigin }),
      ),
    );
    const binding: BotBinding = {
      channelId,
      assistantId: assistant.id,
      ...(thread === undefined ? {} : { thread }),
      threadId: launched.threadId,
      projectId: launched.projectId,
    };
    yield* mutate(
      (latest) =>
        [undefined, { ...latest, bindings: { ...latest.bindings, [key]: binding } }] as const,
    );
    return {
      threadId: launched.threadId,
      projectId: launched.projectId,
      modelSelection: launched.modelSelection,
    };
  });

  const send = Effect.fn("Bot.send")(function* (
    target: { readonly threadId: string; readonly projectId: string },
    text: string,
    modelSelection: ModelSelection | undefined,
    attachments: ReadonlyArray<ChatAttachment> = [],
    queue = false,
  ) {
    const id = yield* uuid;
    // The intake claims uploads into copies the thread keeps, and drops the copies if the send is refused.
    return yield* ThreadMessageIntake.sendToThread({
      projectId: ProjectId.make(target.projectId),
      commandId: CommandId.make(`bot:send:${id}`),
      threadId: ThreadId.make(target.threadId),
      messageId: MessageId.make(`bot:message:${id}`),
      text,
      attachments,
      mode: queue ? "queue" : "auto",
      ...(modelSelection === undefined ? {} : { modelSelection }),
      createdBy: "user",
      creationSource: "server",
    }).pipe(
      Effect.provideService(DocumentText.DocumentText, documents),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(ServerConfig.ServerConfig, config),
      Effect.provideService(ThreadManagementService, threads),
      Effect.mapError((error) => new BotError({ message: `消息没能送进会话：${describe(error)}` })),
    );
  });

  /**
   * Mira-style task finish: full delivery lands inside the task's topic (`thread = recordSeq`),
   * the original dispatch message keeps its natural-language copy and flips state, and a fresh
   * `task-report` message with the first-paragraph summary lands at the bottom of the main flow.
   * Both doer and requester get an automatic `Done` line in their cross-session notes.
   */
  const finishTask = Effect.fn("Bot.finishTask")(function* (
    taskId: string,
    outcome: "done" | "failed",
    detail: string,
    meta?: {
      readonly tookMs?: number;
      readonly trail?: ReadonlyArray<BotWorkStep>;
      readonly liveCardSeq?: number;
      readonly files?: ReadonlyArray<BotFileRef>;
    },
  ): TurnEffect {
    const state = yield* Ref.get(stateRef);
    const task = state.tasks.find((candidate) => candidate.id === taskId);
    const doer = state.assistants.find((candidate) => candidate.id === task?.doerId);
    if (task === undefined || doer === undefined) return;
    const requester = state.assistants.find((candidate) => candidate.id === task.requesterId);
    const createdAt = yield* now();
    const fullText =
      outcome === "done"
        ? detail.trim() || `「${task.title}」做完了，明细在任务会话里。`
        : `「${task.title}」没做完：${detail}`;
    const reportText =
      outcome === "done"
        ? firstParagraph(detail) || `「${task.title}」已完成，明细在任务话题里。`
        : `「${task.title}」没做完：${brief(detail, 240)}`;

    yield* mutate((latest) => {
      const count = latest.inbox.filter((item) => item.taskId === taskId).length;
      const liveCard =
        meta?.liveCardSeq !== undefined && meta.liveCardSeq !== task.recordSeq
          ? findMessage(latest, task.channelId, meta.liveCardSeq)
          : undefined;
      const settled = patchTaskCards(latest, task, (card) => ({
        ...card,
        state: outcome === "done" ? "done" : "failed",
      }));
      const withTopicResult =
        liveCard !== undefined
          ? patchMessage(settled, task.channelId, liveCard.seq, (message) => ({
              ...message,
              text: fullText,
              ...(meta?.files !== undefined && meta.files.length > 0
                ? { files: [...meta.files] }
                : {}),
              card: {
                kind: "task-result",
                state: outcome === "done" ? "done" : "failed",
                notes: message.card?.notes ?? [],
                ...(meta?.tookMs !== undefined ? { tookMs: meta.tookMs } : {}),
                ...(meta?.trail !== undefined && meta.trail.length > 0
                  ? { trail: meta.trail }
                  : {}),
                taskId,
                title: task.title,
              },
            }))
          : withMessages(settled, [
              {
                seq: nextSeq(settled, task.channelId),
                channelId: task.channelId,
                by: task.doerId,
                text: fullText,
                thread: task.recordSeq,
                replyTo: task.answerSeq ?? task.recordSeq,
                mentions: [],
                ...(meta?.files !== undefined && meta.files.length > 0
                  ? { files: [...meta.files] }
                  : {}),
                card: {
                  kind: "task-result",
                  state: outcome === "done" ? "done" : "failed",
                  notes: [],
                  ...(meta?.tookMs !== undefined ? { tookMs: meta.tookMs } : {}),
                  ...(meta?.trail !== undefined && meta.trail.length > 0
                    ? { trail: meta.trail }
                    : {}),
                  taskId,
                  title: task.title,
                },
                createdAt,
              },
            ]);
      let previousReportSeq: number | undefined;
      for (const candidate of withTopicResult.messages) {
        if (
          candidate.channelId === task.channelId &&
          candidate.thread === undefined &&
          candidate.card?.kind === "task-report" &&
          candidate.card.taskId === taskId &&
          (previousReportSeq === undefined || candidate.seq > previousReportSeq)
        ) {
          previousReportSeq = candidate.seq;
        }
      }
      const withMainState = withMessages(withTopicResult, [
        {
          seq: nextSeq(withTopicResult, task.channelId),
          channelId: task.channelId,
          by: task.requesterId,
          text: reportText,
          replyTo: resolveMainReportReplyTo(withTopicResult.messages, task),
          mentions: [],
          card: {
            kind: "task-report",
            state: outcome === "done" ? "done" : "failed",
            notes: [],
            ...(previousReportSeq !== undefined ? { supersedes: previousReportSeq } : {}),
            taskId,
            title: task.title,
          },
          createdAt,
        },
      ]);
      const item: BotInboxItem = {
        id: `inbox:${taskId}:${count + 1}`,
        taskId,
        title: task.title,
        excerpt: flatten(reportText) || "（没有留下文字结果）",
        channelId: task.channelId,
        state: "pending",
        createdAt,
      };
      return [
        undefined,
        {
          ...withMainState,
          tasks: latest.tasks.map((candidate) =>
            candidate.id === taskId
              ? {
                  ...candidate,
                  status: outcome,
                  result: brief(fullText, 6000),
                  endedAt: createdAt,
                }
              : candidate,
          ),
          inbox: [...latest.inbox, item],
        },
      ] as const;
    });

    // Host automatically logs `Done` into both doer's and requester's cross-session notes.
    const summary = flatten(reportText) || (outcome === "done" ? "已完成" : "没做完");
    const sourceRef = `${task.channelId}#${task.recordSeq}`;
    const noteText =
      outcome === "done" ? `${task.title}: ${summary}` : `${task.title}（没做完：${summary}）`;
    yield* memory.append({
      assistantId: doer.id,
      assistantName: doer.name,
      section: "done",
      text: noteText,
      dateIso: createdAt,
      sourceRef,
    });
    yield* refreshNoteCache(doer.id);
    if (requester !== undefined && requester.id !== doer.id) {
      yield* memory.append({
        assistantId: requester.id,
        assistantName: requester.name,
        section: "done",
        text: `派给${doer.name}：${noteText}`,
        dateIso: createdAt,
        sourceRef,
      });
      yield* refreshNoteCache(requester.id);
    }
    yield* drainQueuedTasks(doer.id).pipe(Effect.forkDetach);
    if (task.threadId === null) {
      yield* runTopicReply({
        channelId: task.channelId,
        thread: task.recordSeq,
        assistantId: task.doerId,
      }).pipe(Effect.forkDetach);
    }
    if (outcome === "failed") {
      yield* handleInterruptedTask(taskId, detail).pipe(Effect.forkDetach);
    }
  });

  /**
   * The T3 thread behind a wrapped-up task was archived with it, and an archived thread takes no
   * messages: it is opened before the task's next round.
   */
  const unarchiveTaskThread = Effect.fn("Bot.unarchiveTaskThread")(function* (
    task: BotTask,
  ): TurnEffect {
    if (task.threadId === null) return;
    yield* orchestrator
      .dispatch({
        type: "thread.unarchive",
        commandId: CommandId.make(`bot:archive:${yield* uuid}`),
        threadId: ThreadId.make(task.threadId),
      })
      .pipe(Effect.ignore);
  });

  /** The turn ended: its answer, or how it fell short, goes to the card the channel is watching. */
  const finishAnswer = Effect.fn("Bot.finishAnswer")(function* (
    turn: Turn,
    run: OrchestrationV2Run | null,
    finalTrail: ReadonlyArray<BotWorkStep> = [],
  ): TurnEffect {
    const endedAtMs = yield* Clock.currentTimeMillis;
    const tookMs = Math.max(0, endedAtMs - turn.startedAtMs);
    const records = yield* threads
      .getThreadRecords(
        ThreadId.make(turn.threadId),
        ["turnItems"],
        run === null ? {} : { turnItemRunIds: [run.id] },
      )
      .pipe(Effect.option);
    const outcome = turnOutcome(Option.isSome(records) ? records.value.turnItems : []);
    const stateForFiles = yield* Ref.get(stateRef);
    const turnAssistantId =
      turn.taskId !== undefined
        ? stateForFiles.tasks.find((task) => task.id === turn.taskId)?.doerId
        : Object.values(stateForFiles.bindings).find(
            (binding) => binding.threadId === turn.threadId,
          )?.assistantId;
    const turnAssistant =
      turnAssistantId === undefined
        ? undefined
        : stateForFiles.assistants.find((a) => a.id === turnAssistantId);
    const workspaceRoot =
      turnAssistant !== undefined && turnAssistant.workspaceRoot.trim() !== ""
        ? turnAssistant.workspaceRoot.trim()
        : undefined;
    const files: ReadonlyArray<BotFileRef> = outcome.files.map((file) =>
      workspaceRoot !== undefined &&
      !file.path.startsWith("/") &&
      !/^[a-zA-Z]:[\\/]/.test(file.path)
        ? { ...file, workspace: workspaceRoot }
        : file,
    );
    const ok = run !== null && run.status === "completed";
    const why =
      run === null
        ? "这一轮没有留下结果"
        : `${STATUS_WORD[run.status] ?? "这一轮没完成"}${outcome.error ? `：${outcome.error}` : ""}`;
    if (turn.taskId !== undefined) {
      yield* finishTask(turn.taskId, ok ? "done" : "failed", ok ? outcome.text : why, {
        tookMs,
        trail: finalTrail,
        liveCardSeq: turn.cardSeq,
        ...(files.length > 0 ? { files } : {}),
      });
      return;
    }
    if (turn.dispatched) {
      // The record of the task it handed out is its answer; the working card has nothing to show.
      yield* mutate(
        (state) =>
          [
            undefined,
            {
              ...state,
              messages: state.messages.filter(
                (message) => message.channelId !== turn.channelId || message.seq !== turn.cardSeq,
              ),
            },
          ] as const,
      );
      return;
    }
    const text = ok
      ? outcome.text || "（这一轮没有留下文字回答，过程在会话里。）"
      : `（这一轮没完成：${why}）`;
    yield* mutate(
      (state) =>
        [
          undefined,
          patchMessage(state, turn.channelId, turn.cardSeq, (message) => ({
            ...message,
            text,
            ...(files.length > 0 ? { files: [...files] } : {}),
            ...(turn.requests.length > 1 ? { replyToSeqs: [...turn.requests] } : {}),
            card: {
              kind: "answer",
              state: ok ? "done" : "failed",
              notes: message.card?.notes ?? [],
              tookMs,
              ...(finalTrail.length > 0 ? { trail: finalTrail } : {}),
              ...(ok ? {} : { reason: why }),
            },
          })),
        ] as const,
    );
  });

  const finish = Effect.fn("Bot.finish")(function* (
    turn: Turn,
    run: OrchestrationV2Run | null,
    finalTrail: ReadonlyArray<BotWorkStep> = [],
  ) {
    yield* finishAnswer(turn, run, finalTrail).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (turns.get(turn.threadId) === turn) turns.delete(turn.threadId);
          if (liveTurns.get(turn.threadId)?.turn === turn) liveTurns.delete(turn.threadId);
        }),
      ),
    );
    const state = yield* Ref.get(stateRef);
    const context = contextOf(state, turn.threadId);
    if (context?.kind === "task") {
      yield* runTopicReply({
        channelId: context.channelId,
        thread: context.task.recordSeq,
        assistantId: context.task.doerId,
      }).pipe(Effect.forkDetach);
    } else if (context?.thread !== undefined && context.speaker !== undefined) {
      yield* runTopicReply({
        channelId: context.channelId,
        thread: context.thread,
        assistantId: context.speaker.id,
      }).pipe(Effect.forkDetach);
    } else {
      yield* drainPendingBatch(turn.threadId).pipe(Effect.forkDetach);
    }
  });

  /** Follows the turn by subscribing to the thread's stored event stream; live state stays in memory. */
  const follow = Effect.fn("Bot.follow")(function* (
    turn: Turn,
    runId: RunId,
    afterSequence: number,
  ): TurnEffect {
    turn.runId = runId;
    const progress = createLiveProgress(runId);
    liveTurns.set(turn.threadId, { turn, progress });
    let terminalRun: OrchestrationV2Run | null = null;
    const threadId = ThreadId.make(turn.threadId);
    const stream = threads.streamStoredEventsFrom({ threadId, afterSequence }).pipe(
      Stream.runForEach((stored) =>
        Effect.gen(function* () {
          const wasWaiting = isWaiting(progress);
          const applied = applyDomainEvent(progress, stored.event);
          if (turn.taskId !== undefined && !wasWaiting && isWaiting(progress)) {
            const state = yield* Ref.get(stateRef);
            const task = state.tasks.find((candidate) => candidate.id === turn.taskId);
            if (task !== undefined) {
              yield* drainQueuedTasks(task.doerId).pipe(Effect.forkDetach);
            }
          }
          if (applied.runtimeCard !== undefined) {
            const latestState = yield* Ref.get(stateRef);
            const task =
              turn.taskId === undefined
                ? undefined
                : latestState.tasks.find((candidate) => candidate.id === turn.taskId);
            const ctx = contextOf(latestState, turn.threadId);
            const speakerId =
              task?.doerId ?? (ctx?.kind === "channel" ? (ctx.speaker?.id ?? "host") : "host");
            const topic = task?.recordSeq ?? (ctx?.kind === "channel" ? ctx.thread : undefined);
            yield* post({
              channelId: turn.channelId,
              by: speakerId,
              text: "",
              ...(turn.requests[0] === undefined ? {} : { replyTo: turn.requests[0] }),
              ...(turn.requests.length > 1 ? { replyToSeqs: [...turn.requests] } : {}),
              ...(topic === undefined ? {} : { thread: topic }),
              mentions: ["user"],
              choice: applied.runtimeCard,
            });
          }
          if (applied.terminalRun !== undefined) {
            terminalRun = applied.terminalRun;
            return yield* Effect.fail("BOT_TURN_DONE" as const);
          }
          if (applied.changed) {
            yield* scheduleLiveBroadcast(applied.urgent);
          }
        }),
      ),
      Effect.catchIf(
        (error): error is "BOT_TURN_DONE" => error === "BOT_TURN_DONE",
        () => Effect.void,
      ),
      Effect.ignoreCause,
    );
    const timedOut = Option.isNone(
      yield* stream.pipe(Effect.timeoutOption(Duration.millis(MAX_TURN_MS))),
    );
    if (terminalRun === null) {
      const records = yield* threads
        .getThreadRecords(threadId, ["runs"], { runIds: [runId] })
        .pipe(Effect.option);
      const latest = Option.isSome(records)
        ? (records.value.runs.find((candidate) => candidate.id === runId) ?? null)
        : null;
      if (latest !== null) {
        terminalRun = timedOut && isActiveRun(latest) ? { ...latest, status: "failed" } : latest;
      }
    }
    yield* finish(turn, terminalRun, snapshotTrail(progress));
  });

  /** Start a turn in a thread for this channel, and follow it for the channel. */
  const take = Effect.fn("Bot.take")(function* (input: TakeInput): TurnEffect {
    const { assistant, channelId } = input;
    const binding = input.target ?? (yield* ensureBinding(assistant, channelId, input.thread));
    const currentTurn = turns.get(binding.threadId);
    // An assistant's own choice of model follows it into its thread.
    const chosen = assistant.modelSelection;
    const modelSelection: ModelSelection | undefined =
      chosen !== null &&
      input.target === undefined &&
      binding.modelSelection !== undefined &&
      (binding.modelSelection.instanceId !== chosen.instanceId ||
        binding.modelSelection.model !== chosen.model)
        ? { instanceId: ProviderInstanceId.make(chosen.instanceId), model: chosen.model }
        : undefined;
    const afterSequence = yield* threads
      .getThreadEventSequence(ThreadId.make(binding.threadId))
      .pipe(Effect.orElseSucceed(() => 0));
    const attachments = input.attachments ?? [];
    const sent = yield* send(
      binding,
      input.prompt,
      modelSelection,
      attachments,
      input.queuedReply === true,
    );
    const claims = attachmentClaimMap(sent.message.attachments, attachments);
    if (claims.size > 0) {
      // The channel now points at the thread's copies, which live as long as the thread does.
      yield* mutate(
        (state) =>
          [
            undefined,
            input.requests.reduce(
              (latest, seq) =>
                patchMessage(latest, channelId, seq, (message) =>
                  withClaimedAttachments(message, claims),
                ),
              state,
            ),
          ] as const,
      );
    }
    if (currentTurn !== undefined && sent.delivery === "steered") {
      // The assistant is still working here; these words join that turn.
      currentTurn.requests.push(...input.requests);
      yield* mutate(
        (state) =>
          [
            undefined,
            input.requests.reduce(
              (latest, seq) =>
                patchMessage(latest, channelId, seq, (message) => ({
                  ...message,
                  joinedInto: currentTurn.cardSeq,
                })),
              state,
            ),
          ] as const,
      );
      return;
    }
    let cardSeq = input.cardSeq;
    if (cardSeq === undefined) {
      const first = input.requests[0];
      cardSeq = (yield* post({
        channelId,
        by: assistant.id,
        text: "",
        ...(first === undefined ? {} : { replyTo: first }),
        ...(input.requests.length > 1 ? { replyToSeqs: [...input.requests] } : {}),
        ...(input.thread === undefined ? {} : { thread: input.thread }),
        mentions: [],
        card: { kind: "answer", state: "working", notes: [] },
      })).seq;
    }
    const startedAtMs = yield* Clock.currentTimeMillis;
    if (input.queuedReply === true) {
      const startedAt = DateTime.formatIso(DateTime.makeUnsafe(startedAtMs));
      yield* mutate((state) => [
        undefined,
        patchMessage(state, channelId, cardSeq, (message) =>
          message.card === undefined
            ? message
            : { ...message, card: { ...message.card, queued: false, startedAt } },
        ),
      ]);
    }
    const turn: Turn = {
      threadId: binding.threadId,
      projectId: binding.projectId,
      channelId,
      requests: [...input.requests],
      cardSeq,
      taskId: input.taskId,
      startedAtMs,
      runId: sent.run.id,
      dispatched: false,
    };
    turns.set(binding.threadId, turn);
    yield* follow(turn, sent.run.id, afterSequence).pipe(Effect.forkDetach);
  });

  /** The `@会话[…]` and `@话题[…]` of what the person wrote, resolved to what an assistant can act on. */
  const resolveReferences = Effect.fn("Bot.resolveReferences")(function* (
    texts: ReadonlyArray<string>,
  ) {
    const state = yield* Ref.get(stateRef);
    const references: BotReference[] = [];
    const seen = new Set<string>();
    // The newest thread going by a title comes first in the list, so it wins a shared title.
    let sessions: ReadonlyArray<{ readonly id: string; readonly title: string }> | undefined;
    for (const text of texts) {
      for (const ref of findBotRefs(text)) {
        const key = `${ref.kind}:${botRefKey(ref.title)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (ref.kind === "file") {
          const rawTitle = ref.title.trim();
          let resolvedPath: string | undefined =
            rawTitle.startsWith("/") ||
            rawTitle.startsWith("~/") ||
            /^[a-zA-Z]:[\\/]/.test(rawTitle)
              ? rawTitle
              : undefined;
          if (resolvedPath === undefined) {
            const targetKey = botRefKey(rawTitle);
            for (let i = state.messages.length - 1; i >= 0 && resolvedPath === undefined; i -= 1) {
              const msg = state.messages[i];
              for (const file of msg?.files ?? []) {
                const full =
                  file.workspace !== undefined &&
                  file.workspace !== "" &&
                  !file.path.startsWith("/") &&
                  !file.path.startsWith("~/") &&
                  !/^[a-zA-Z]:[\\/]/.test(file.path)
                    ? `${file.workspace.replace(/[\\/]+$/, "")}/${file.path.replace(/^[\\/]+/, "")}`
                    : file.path;
                const fileName = file.name ?? full.split(/[\\/]/).pop() ?? full;
                if (botRefKey(fileName) === targetKey || botRefKey(full) === targetKey) {
                  resolvedPath = full;
                  break;
                }
              }
            }
          }
          references.push({
            kind: "file",
            title: rawTitle,
            path: resolvedPath,
          });
          continue;
        }
        if (ref.kind === "topic") {
          const task = taskOfReference(state.tasks, ref.title);
          references.push({
            kind: "topic",
            title: ref.title,
            task,
            doer: state.assistants.find((assistant) => assistant.id === task?.doerId)?.name,
          });
          continue;
        }
        if (sessions === undefined) {
          sessions = yield* threads.listProjectThreads({ includeSubagents: false }).pipe(
            Effect.map((list) => list.filter((thread) => !isBotThread(thread.id))),
            Effect.orElseSucceed(() => []),
          );
        }
        references.push({
          kind: "session",
          title: ref.title,
          threadId: sessions.find((thread) => botRefKey(thread.title) === botRefKey(ref.title))?.id,
        });
      }
    }
    return references;
  });

  /** Sends one or more consecutive messages to the assistant as a single batched turn. */
  const answerBatch = Effect.fn("Bot.answerBatch")(function* (
    messages: ReadonlyArray<BotMessage>,
    assistant: BotAssistant,
  ): TurnEffect {
    const first = messages[0];
    const last = messages.at(-1);
    if (first === undefined || last === undefined) return;
    const channelId = last.channelId;
    const key = bindingKey(channelId, assistant.id, last.thread);
    yield* topicLock.withLock(key, answerInTopic(messages, assistant, first, last, key));
  });

  const answerInTopic = Effect.fn("Bot.answerInTopic")(function* (
    messages: ReadonlyArray<BotMessage>,
    assistant: BotAssistant,
    first: BotMessage,
    last: BotMessage,
    key: string,
    cardSeq?: number,
  ): TurnEffect {
    const state = yield* Ref.get(stateRef);
    const channelId = last.channelId;
    const channel = state.channels.find((candidate) => candidate.id === channelId);
    const channelName = channel?.name ?? channelId;
    const channelKind = channel?.kind ?? "channel";
    const notes = yield* memory.read(assistant.id);
    const notesBlock = formatNotesForPrompt(notes);
    const fingerprint = personaFingerprint(assistant, channelName, channelKind, notesBlock);
    const existingBinding = state.bindings[key];
    if (existingBinding !== undefined && turns.get(existingBinding.threadId) !== undefined) {
      for (const msg of messages) {
        enqueuePendingBatch(existingBinding.threadId, {
          assistant,
          message: msg,
        });
      }
      return;
    }
    const includePersona =
      existingBinding === undefined ||
      injectedPersona.get(existingBinding.threadId) !== fingerprint;
    const references = yield* resolveReferences(messages.map((item) => item.text));
    const quoted =
      first.replyTo !== undefined
        ? findMessage(state, channelId, first.replyTo)
        : last.thread !== undefined
          ? findMessage(state, channelId, last.thread)
          : undefined;
    yield* take({
      assistant,
      channelId,
      requests: messages.map((item) => item.seq),
      ...(cardSeq === undefined ? {} : { cardSeq, queuedReply: true as const }),
      ...(last.thread === undefined ? {} : { thread: last.thread }),
      attachments: turnAttachments(messages, quoted),
      prompt: messageTurnPrompt({
        assistant,
        assistants: state.assistants,
        channelName,
        channelKind,
        earlier: state.messages.filter(
          (candidate) =>
            candidate.channelId === channelId &&
            candidate.thread === last.thread &&
            candidate.seq < first.seq,
        ),
        message: last,
        batch: messages,
        quoted,
        notesPath: notes.path,
        notesBlock,
        roomsDir: store.roomsDir,
        includePersona,
        references,
      }),
    });
    const latestState = yield* Ref.get(stateRef);
    const latestBinding = latestState.bindings[key];
    if (latestBinding !== undefined) {
      injectedPersona.set(latestBinding.threadId, fingerprint);
    }
  });

  /** The person's message reaches the assistant it names, with what was said before it. */
  const answer = Effect.fn("Bot.answer")(function* (message: BotMessage, assistant: BotAssistant) {
    yield* answerBatch([message], assistant);
  });

  const drainPendingBatch = Effect.fn("Bot.drainPendingBatch")(function* (
    threadId: string,
  ): TurnEffect {
    if (turns.has(threadId)) return;
    const batch = pendingBatch.get(threadId);
    const last = batch?.at(-1);
    if (batch === undefined || last === undefined) return;
    pendingBatch.delete(threadId);
    yield* answerBatch(
      batch.map((item) => item.message),
      last.assistant,
    ).pipe(
      Effect.catch((error) =>
        post({
          channelId: last.message.channelId,
          by: last.assistant.id,
          text: "",
          replyTo: batch[0]!.message.seq,
          ...(batch.length > 1 ? { replyToSeqs: batch.map((item) => item.message.seq) } : {}),
          mentions: [],
          card: { kind: "answer", state: "failed", notes: [], reason: error.message },
        }),
      ),
      Effect.ignore,
    );
  });

  const runTopicReply = Effect.fn("Bot.runTopicReply")(
    function* (topic: TopicReply) {
      const { channelId, thread, assistantId } = topic;
      for (;;) {
        const state = yield* Ref.get(stateRef);
        const card = state.messages.find(
          (message) =>
            message.channelId === channelId &&
            message.thread === thread &&
            message.by === assistantId &&
            queuedTopicReply(message) !== undefined,
        );
        if (card === undefined) return;
        const assistant = state.assistants.find((candidate) => candidate.id === assistantId);
        const task = state.tasks.find(
          (candidate) => candidate.channelId === channelId && candidate.recordSeq === thread,
        );
        const key = bindingKey(channelId, assistantId, thread);
        const threadId = task?.threadId ?? state.bindings[key]?.threadId;
        if (
          (threadId !== undefined && turns.has(threadId)) ||
          task?.status === "queued" ||
          task?.status === "running" ||
          task?.status === "waiting"
        )
          return;
        const request =
          card.replyTo === undefined ? undefined : findMessage(state, channelId, card.replyTo);
        if (request?.by !== "user") {
          yield* mutate((latest) => [
            undefined,
            {
              ...latest,
              messages: latest.messages.filter(
                (message) => message.channelId !== channelId || message.seq !== card.seq,
              ),
            },
          ]);
          continue;
        }

        const failure = yield* Effect.gen(function* () {
          if (assistant === undefined) return yield* fail("接收这条消息的助手已经不在了。");
          if (task === undefined) {
            yield* answerInTopic([request], assistant, request, request, key, card.seq);
            return;
          }
          if (task.threadId === null || task.projectId === null) {
            return yield* fail("任务会话还未建立。请重试原任务后再试。");
          }
          if (task.archived === true) yield* unarchiveTaskThread(task);
          const references = referenceBlock(yield* resolveReferences([request.text]));
          const quoted =
            request.replyTo === undefined
              ? undefined
              : findMessage(state, channelId, request.replyTo);
          yield* mutate((latest) => [
            undefined,
            {
              ...patchTaskCards(latest, task, (previous) => ({ ...previous, state: "working" })),
              tasks: latest.tasks.map((candidate) =>
                candidate.id === task.id
                  ? {
                      ...withoutEndedAt(candidate),
                      archived: false,
                      status: "running",
                      answerSeq: request.seq,
                    }
                  : candidate,
              ),
            },
          ]);
          yield* take({
            assistant,
            channelId,
            requests: [request.seq],
            cardSeq: card.seq,
            queuedReply: true,
            target: { threadId: task.threadId, projectId: task.projectId },
            thread,
            taskId: task.id,
            attachments: turnAttachments([request], quoted),
            prompt: `用户在任务「${task.title}」的话题里接着说：

${messageWords(request)}

${
  references === ""
    ? ""
    : `${references}

`
}请按新要求继续处理并交付；第一段写结论会回显到主线。`,
          }).pipe(
            Effect.tapError(() =>
              mutate((latest) => [
                undefined,
                {
                  ...patchTaskCards(latest, task, (previous) => ({
                    ...previous,
                    state: task.status === "done" ? "done" : "failed",
                  })),
                  tasks: latest.tasks.map((candidate) =>
                    candidate.id === task.id ? { ...task, archived: false } : candidate,
                  ),
                },
              ]),
            ),
          );
        }).pipe(
          Effect.as(undefined),
          Effect.catch((error) => Effect.succeed(error.message)),
        );
        if (failure === undefined) return;
        yield* mutate((latest) => [
          undefined,
          patchMessage(latest, channelId, card.seq, (message) => ({
            ...message,
            card: { kind: "answer", state: "failed", notes: [], reason: failure },
          })),
        ]);
      }
    },
    (effect, topic) =>
      topicLock.withLock(bindingKey(topic.channelId, topic.assistantId, topic.thread), effect),
  );

  const cancelTopicReply = Effect.fn("Bot.cancelTopicReply")(function* (
    topic: TopicReply,
    seq: number,
  ) {
    yield* topicLock.withLock(
      bindingKey(topic.channelId, topic.assistantId, topic.thread),
      mutate((state) => [
        undefined,
        patchMessage(state, topic.channelId, seq, (message) =>
          queuedTopicReply(message) === undefined
            ? message
            : {
                ...message,
                card: { kind: "answer", state: "failed", notes: [], reason: "已取消排队" },
              },
        ),
      ]),
    );
  });

  const reply = Effect.fn("Bot.reply")(function* (threadId: string, text: string) {
    const turn = turns.get(threadId);
    if (turn === undefined) return "现在没有在回答谁，这句没有发出去。";
    const note = text.trim();
    if (note === "") return "进度是空的，没有发。";
    yield* annotate(turn, brief(note, 300));
    return "已显示为进度。";
  });

  const launchTaskRun = Effect.fn("Bot.launchTaskRun")(
    function* (taskId: string, liveCardSeq: number): TurnEffect {
      const state = yield* Ref.get(stateRef);
      const task = state.tasks.find((candidate) => candidate.id === taskId);
      if (task?.status !== "running") return;
      const doer = state.assistants.find((candidate) => candidate.id === task.doerId);
      const requester = state.assistants.find((candidate) => candidate.id === task.requesterId);
      if (doer === undefined || requester === undefined) {
        yield* finishTask(taskId, "failed", "接这件活的助手已经不在了", { liveCardSeq });
        return;
      }
      const channel = state.channels.find((candidate) => candidate.id === task.channelId);
      const channelName = channel?.name ?? task.channelId;
      const channelKind = channel?.kind ?? "channel";
      const originMessage = findMessage(state, task.channelId, task.requestSeq);
      const doerNotes = yield* memory.read(doer.id);
      const launched = yield* launch({
        assistant: doer,
        title: task.title,
        threadId: undefined,
        botOrigin: {
          channelId: task.channelId,
          assistantId: doer.id,
          kind: "task",
          taskId,
          recordSeq: task.recordSeq,
        },
        prompt: taskTurnPrompt({
          requester,
          title: task.title,
          brief: task.brief,
          additions: [],
          ...(originMessage !== undefined ? { originText: originMessage.text } : {}),
          channelId: task.channelId,
          channelName,
          channelKind,
          recordSeq: task.recordSeq,
          createdAt: task.createdAt,
          personaBlock: persona({
            assistant: doer,
            assistants: state.assistants,
            channelName,
            channelKind,
            notesPath: doerNotes.path,
            notesBlock: formatNotesForPrompt(doerNotes),
            roomsDir: store.roomsDir,
            inTask: true,
          }),
        }),
      }).pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            yield* finishTask(taskId, "failed", error.message, { liveCardSeq });
            return yield* fail(error.message);
          }),
        ),
      );
      if (launched.runId === null) {
        yield* finishTask(taskId, "failed", "任务会话开了，但没有开始跑", { liveCardSeq });
        return yield* fail("任务会话开了，但没有开始跑");
      }
      yield* mutate(
        (latest) =>
          [
            undefined,
            {
              ...latest,
              tasks: latest.tasks.map((candidate) =>
                candidate.id === taskId
                  ? { ...candidate, threadId: launched.threadId, projectId: launched.projectId }
                  : candidate,
              ),
            },
          ] as const,
      );
      const startedAtMs = yield* Clock.currentTimeMillis;
      const doerTurn: Turn = {
        threadId: launched.threadId,
        projectId: launched.projectId,
        channelId: task.channelId,
        requests: [task.recordSeq],
        cardSeq: liveCardSeq,
        taskId,
        startedAtMs,
        runId: launched.runId,
        dispatched: false,
      };
      turns.set(launched.threadId, doerTurn);
      yield* follow(doerTurn, launched.runId, 0).pipe(Effect.forkDetach);
    },
    (effect, taskId) => taskLaunchLock.withLock(taskId, effect),
  );

  const drainQueuedTasks = Effect.fn("Bot.drainQueuedTasks")(function* (doerId: string) {
    const ready = yield* mutate((state) => {
      const doer = state.assistants.find((candidate) => candidate.id === doerId);
      if (doer === undefined) return [[], state];
      const slots = availableTaskSlots(state, doer);
      if (slots === 0) return [[], state];
      const queued = state.tasks
        .filter(
          (task) => task.doerId === doerId && task.archived !== true && task.status === "queued",
        )
        .slice(0, slots);
      if (queued.length === 0) return [[], state];
      const ids = new Set(queued.map((task) => task.id));
      const launches = queued.map((task) => ({
        id: task.id,
        cardSeq:
          state.messages.find(
            (message) =>
              message.channelId === task.channelId &&
              message.thread === task.recordSeq &&
              message.card?.state === "working",
          )?.seq ?? task.recordSeq,
      }));
      return [
        launches,
        {
          ...state,
          tasks: state.tasks.map((task) =>
            ids.has(task.id) ? { ...task, status: "running" } : task,
          ),
        },
      ];
    });
    yield* Effect.forEach(
      ready,
      ({ id, cardSeq }) => launchTaskRun(id, cardSeq).pipe(Effect.ignore),
      { concurrency: "unbounded", discard: true },
    );
  });

  /** `chat_start_task`: the requester hands a piece of work to another assistant. */
  const startTask = Effect.fn("Bot.startTask")(function* (
    threadId: string,
    input: BotStartTaskInput,
  ) {
    const turn = turns.get(threadId);
    const state = yield* Ref.get(stateRef);
    const context = contextOf(state, threadId);
    if (context?.kind !== "channel" || context.speaker === undefined)
      return "这个会话不在频道里，派不了活。";
    const requester = context.speaker;
    if (!requester.canDispatch) return "你没有派活的权限：这件事自己做，或者请用户交给主管。";
    if (turn === undefined) return "现在没有在回答谁，派不了活。";
    const allow = requester.allowCall;
    const allowedOthers = state.assistants.filter(
      (candidate) =>
        candidate.id !== requester.id &&
        (allow === undefined || allow.length === 0 || allow.includes(candidate.id)),
    );
    const doer =
      resolveAssistant(allowedOthers, input.assistant) ??
      allowedOthers.find((candidate) => !candidate.canDispatch);
    if (doer === undefined || doer.id === requester.id)
      return `没有找到可以接这件活的助手${
        input.assistant ? `「${input.assistant}」` : ""
      }。可派给：${allowedOthers.map((candidate) => `${candidate.name}(${candidate.id})`).join("、") || "无"}`;
    const title = brief(input.title.trim(), 80) || "任务";
    const taskBrief = input.brief.trim();
    if (taskBrief === "") return "任务的 brief 是空的，没有派。";
    const id = yield* uuid;
    const taskId = `t-${id.slice(0, 8)}`;
    const channelId = turn.channelId;
    const request = turn.requests.at(-1) ?? turn.cardSeq;
    const firstRequest = turn.requests[0] ?? request;
    const said = input.say.trim() || `这件交给${doer.name}，进度在任务话题里。`;
    const createdAt = yield* now();
    const doerDmChannelId =
      channelId === `dm-${doer.id}` ? undefined : yield* ensureDmChannel(doer);
    const { recordSeq, liveCardSeq, queued } = yield* mutate((latest) => {
      const currentDoer = latest.assistants.find((candidate) => candidate.id === doer.id) ?? doer;
      const queued =
        availableTaskSlots(latest, currentDoer) === 0 ||
        latest.tasks.some(
          (task) => task.doerId === doer.id && task.archived !== true && task.status === "queued",
        );
      const seqBase = nextSeq(latest, channelId);
      const recordMessage: BotMessage = {
        seq: seqBase,
        channelId,
        by: requester.id,
        text: said,
        replyTo: firstRequest,
        ...(turn.requests.length > 1 ? { replyToSeqs: [...turn.requests] } : {}),
        mentions: [doer.id],
        card: { kind: "task", state: "working", notes: [], taskId, title },
        createdAt,
      };
      const liveCard: BotMessage = {
        seq: seqBase + 1,
        channelId,
        by: doer.id,
        thread: seqBase,
        text: "",
        mentions: [],
        card: {
          kind: "answer",
          state: "working",
          notes: queued ? ["排队中：有空闲名额后自动开始"] : [],
          taskId,
          title,
        },
        createdAt,
      };
      const addedMessages: BotMessage[] = [recordMessage, liveCard];
      let doerDm: { readonly channelId: string; readonly seq: number } | undefined;
      if (doerDmChannelId !== undefined) {
        const dmSeq = nextSeq(latest, doerDmChannelId);
        doerDm = { channelId: doerDmChannelId, seq: dmSeq };
        addedMessages.push({
          seq: dmSeq,
          channelId: doerDmChannelId,
          by: doer.id,
          via: requester.id,
          text: "",
          mentions: [],
          card: { kind: "task-mirror", state: "working", notes: [], taskId, title },
          createdAt,
        });
      }
      const task: BotTask = {
        id: taskId,
        title,
        brief: taskBrief,
        requesterId: requester.id,
        doerId: doer.id,
        channelId,
        requestSeq: request,
        recordSeq: seqBase,
        ...(doerDm === undefined ? {} : { doerDm }),
        threadId: null,
        projectId: null,
        status: queued ? "queued" : "running",
        createdAt,
      };
      return [
        { recordSeq: seqBase, liveCardSeq: seqBase + 1, queued },
        {
          ...withMessages(latest, addedMessages),
          tasks: [...latest.tasks, task],
        },
      ] as const;
    });
    turn.dispatched = true;
    if (queued) {
      yield* drainQueuedTasks(doer.id).pipe(Effect.forkDetach);
      return `已排入${doer.name}的队列（任务 id ${taskId}，「${title}」，话题 #${recordSeq}，有空闲名额后自动开始）。如本轮还有其他独立任务，可继续调用 chat_start_task；全部派完后直接结束本轮，不要再写多余文字。`;
    }
    yield* launchTaskRun(taskId, liveCardSeq);
    return `已经派给${doer.name}，任务 id ${taskId}，「${title}」，在一个独立新会话里并行执行（话题 #${recordSeq}）。如本轮还有其他独立任务，可继续调用 chat_start_task 一并派发；全部派完后直接结束本轮，不要再写多余文字。`;
  });

  /** `chat_tell_task`: more words for a task, while it runs or after it ended. */
  const tellTask = Effect.fn("Bot.tellTask")(function* (
    threadId: string,
    taskRef: string,
    text: string,
  ) {
    const state = yield* Ref.get(stateRef);
    const context = contextOf(state, threadId);
    const needle = taskRef.trim().replace(/^#/, "");
    const task =
      state.tasks.find((candidate) => candidate.id === needle || candidate.id === `t-${needle}`) ??
      state.tasks.findLast((candidate) => candidate.title.includes(needle));
    if (context === undefined || task === undefined)
      return `没有找到这件任务：${taskRef}。用 chat_tasks 看看现有的任务。`;
    if (task.archived === true) {
      return `任务「${task.title}」已经收尾了，不再往里补充。新需求请另开一件任务。`;
    }
    const doer = state.assistants.find((candidate) => candidate.id === task.doerId);
    const from =
      context.kind === "channel"
        ? context.speaker
        : state.assistants.find((candidate) => candidate.id === task.requesterId);
    const words = text.trim();
    if (doer === undefined) return "接这件活的助手已经不在了。";
    if (words === "") return "补充是空的，没有转。";
    const callerTurn = turns.get(threadId);
    const callerRequestSeq =
      callerTurn?.channelId === task.channelId ? callerTurn.requests.at(-1) : undefined;
    const noteSeq = (yield* post({
      channelId: task.channelId,
      by: from?.id ?? task.requesterId,
      text: words,
      thread: task.recordSeq,
      replyTo: callerRequestSeq ?? task.recordSeq,
      mentions: [doer.id],
      card: {
        kind: "task-note",
        state: "working",
        notes: [],
        taskId: task.id,
        title: task.title,
      },
    })).seq;
    const noteFailed = (reason: string) =>
      mutate(
        (latest) =>
          [
            undefined,
            patchMessage(latest, task.channelId, noteSeq, (message) => ({
              ...message,
              card: {
                kind: "task-note",
                state: "failed",
                notes: [],
                taskId: task.id,
                title: task.title,
                reason,
              },
            })),
          ] as const,
      );
    if (task.threadId === null || task.projectId === null) {
      yield* noteFailed("这件任务还没有会话");
      return "这件任务还没有会话，补充没有送进去。";
    }
    const underWay = turns.get(task.threadId) !== undefined;
    if (!underWay) {
      // A task that ended is opened again by what was added to it.
      yield* mutate(
        (latest) =>
          [
            undefined,
            {
              ...patchTaskCards(latest, task, (card) => ({ ...card, state: "working" })),
              tasks: latest.tasks.map((candidate) =>
                candidate.id === task.id
                  ? { ...withoutEndedAt(candidate), status: "running" }
                  : candidate,
              ),
            },
          ] as const,
      );
    }
    const sender = from?.name ?? "主管";
    const failure = yield* take({
      assistant: doer,
      channelId: task.channelId,
      requests: [noteSeq],
      target: { threadId: task.threadId, projectId: task.projectId },
      cardSeq: task.recordSeq,
      taskId: task.id,
      prompt: underWay
        ? `${sender}转来一条补充，手上的任务按它调整：\n\n${words}`
        : `${sender}对你之前做完的任务「${task.title}」转来后续要求：\n\n${words}\n\n只在需要时接着做，做完再交付一次。`,
    }).pipe(
      Effect.as(undefined),
      Effect.catch((error) => Effect.succeed(error.message)),
    );
    if (failure !== undefined) {
      yield* noteFailed(failure);
      return `转过去了，但没能送进它的会话：${failure}`;
    }
    yield* mutate(
      (latest) =>
        [
          undefined,
          {
            ...patchMessage(latest, task.channelId, noteSeq, (message) =>
              message.card === undefined
                ? message
                : { ...message, card: { ...message.card, state: "done" } },
            ),
            // What this round delivers answers the note, not the request that opened the task.
            tasks: latest.tasks.map((candidate) =>
              candidate.id === task.id ? { ...candidate, answerSeq: noteSeq } : candidate,
            ),
          },
        ] as const,
    );
    return `已经转给${doer.name}（任务「${task.title}」${
      underWay ? "，它正在做这件，补充会并进这一轮" : ""
    }）。`;
  });

  const cancelUnstartedTask = Effect.fn("Bot.cancelUnstartedTask")(
    function* (taskId: string) {
      const endedAt = yield* now();
      const reason = "已取消任务";
      return yield* mutate((state) => {
        const task = state.tasks.find((candidate) => candidate.id === taskId);
        if (
          task === undefined ||
          task.archived === true ||
          (task.status !== "queued" && (task.status !== "running" || task.threadId !== null))
        )
          return [false, state];
        const withCards = patchTaskCards(state, task, (card) => ({
          ...card,
          state: "failed",
          reason,
        }));
        const liveCard = state.messages.find(
          (message) =>
            message.channelId === task.channelId &&
            message.thread === task.recordSeq &&
            message.card?.taskId === task.id &&
            message.card.state === "working",
        );
        const withResult =
          liveCard === undefined
            ? withCards
            : patchMessage(withCards, task.channelId, liveCard.seq, (message) => ({
                ...message,
                text: `（${reason}）`,
                ...(liveCard.card === undefined
                  ? {}
                  : { card: { ...liveCard.card, state: "failed", reason } }),
              }));
        return [
          true,
          {
            ...withResult,
            tasks: state.tasks.map((candidate) =>
              candidate.id === task.id
                ? { ...candidate, status: "stopped", result: reason, endedAt }
                : candidate,
            ),
          },
        ];
      });
    },
    (effect, taskId) => taskLaunchLock.withLock(taskId, effect),
  );

  const stopTask = Effect.fn("Bot.stopTask")(function* (threadId: string, taskId: string) {
    const state = yield* Ref.get(stateRef);
    const context = contextOf(state, threadId);
    if (context === undefined) return "这个会话不在空间里，停不了任务。";
    const task = state.tasks.find((candidate) => candidate.id === taskId);
    if (task === undefined) return `没有找到任务 ${taskId}。用 chat_tasks 看看现有的任务。`;
    if (task.archived === true) return `任务「${task.title}」已收尾，不需要停。`;
    if (
      (task.status === "queued" || task.threadId === null) &&
      (yield* cancelUnstartedTask(taskId))
    ) {
      yield* drainQueuedTasks(task.doerId).pipe(Effect.forkDetach);
      return `任务「${task.title}」已取消排队。`;
    }
    if (task.status !== "running" && task.status !== "waiting" && task.status !== "queued")
      return `任务「${task.title}」已经${TASK_WORD[task.status]}，不需要停。`;
    const activeTurn = [...turns.values()].find((candidate) => candidate.taskId === taskId);
    if (activeTurn !== undefined && activeTurn.runId !== undefined) {
      const cmdId = CommandId.make(`bot:stop:${yield* uuid}`);
      yield* orchestrator
        .dispatch({
          type: "run.interrupt",
          commandId: cmdId,
          threadId: ThreadId.make(activeTurn.threadId),
          runId: activeTurn.runId,
          reason: "主管要求停止",
        })
        .pipe(Effect.ignore);
      return `已请求停止任务「${task.title}」的会话（${activeTurn.threadId}）。`;
    }
    return `任务「${task.title}」状态是${TASK_WORD[task.status]}，但没有找到正在跑的会话。`;
  });

  const retryTask = Effect.fn("Bot.retryTask")(function* (threadId: string, taskId: string) {
    const state = yield* Ref.get(stateRef);
    const context = contextOf(state, threadId);
    if (context === undefined) return "这个会话不在空间里，重试不了任务。";
    const task = state.tasks.find((candidate) => candidate.id === taskId);
    if (task === undefined) return `没有找到任务 ${taskId}。用 chat_tasks 看看现有的任务。`;
    if (task.archived === true) return `任务「${task.title}」已收尾，不能重试。`;
    if (task.status === "running" || task.status === "waiting" || task.status === "queued")
      return `任务「${task.title}」还在${TASK_WORD[task.status]}，不需要重试。`;
    if (task.threadId === null || task.projectId === null)
      return `任务「${task.title}」还没有关联会话，重试不了。`;
    const doer = state.assistants.find((candidate) => candidate.id === task.doerId);
    if (doer === undefined) return `接这件活的助手已经不在了，重试不了。`;
    const liveCard = yield* post({
      channelId: task.channelId,
      by: task.doerId,
      thread: task.recordSeq,
      text: "",
      mentions: [],
      card: {
        kind: "answer",
        state: "working",
        notes: ["重新开始执行"],
        taskId: task.id,
        title: task.title,
      },
    });
    yield* mutate(
      (latest) =>
        [
          undefined,
          {
            ...patchTaskCards(latest, task, (card) => ({ ...card, state: "working" as const })),
            tasks: latest.tasks.map((candidate) =>
              candidate.id === taskId
                ? { ...withoutEndedAt(candidate), status: "running" as const }
                : candidate,
            ),
          },
        ] as const,
    );
    yield* launchTaskRun(task.id, liveCard.seq).pipe(Effect.ignore);
    return `已重新开始任务「${task.title}」（${doer.name}在做）。`;
  });

  const tasksText = Effect.fn("Bot.tasksText")(function* () {
    const state = yield* Ref.get(stateRef);
    const name = (id: string) =>
      state.assistants.find((candidate) => candidate.id === id)?.name ?? id;
    const rows = state.tasks.slice(-40).toReversed();
    if (rows.length === 0) return "现在没有任务。";
    return rows
      .map(
        (task) =>
          `- 「${task.title}」${name(task.requesterId)} → ${name(task.doerId)} · ${
            TASK_WORD[task.status]
          } · id ${task.id}${task.threadId !== null ? ` · 会话 ${task.threadId}` : ""}${
            task.result ? ` · 结果：${flatten(task.result)}` : ""
          }`,
      )
      .join("\n");
  });

  /** Only a dispatching coordinator in a channel thread manages the team. */
  const requireDispatchingChannel = Effect.fn("Bot.requireDispatchingChannel")(function* (
    threadId: string,
  ) {
    const state = yield* Ref.get(stateRef);
    const context = contextOf(state, threadId);
    if (context?.kind !== "channel" || context.speaker === undefined)
      return yield* fail("这个会话不在频道里，管不了助手。");
    if (!context.speaker.canDispatch)
      return yield* fail("你没有管助手的权限：请用户在助手设置里改，或交给主管。");
    return context.speaker;
  });

  const assistantsText = Effect.fn("Bot.assistantsText")(function* (_threadId: string) {
    const state = yield* Ref.get(stateRef);
    const rows = state.assistants.map((assistant) => {
      const parts = [
        `${assistant.name}（id: ${assistant.id}）`,
        assistant.tagline,
        `canDispatch: ${assistant.canDispatch}`,
        `runtimeMode: ${assistant.runtimeMode}`,
        `maxConcurrency: ${concurrencyLimitOf(assistant.maxConcurrency) ?? "unlimited"}`,
        `workspaceRoot: ${assistant.workspaceRoot || "自动"}`,
        `model: ${assistant.modelSelection ? `${assistant.modelSelection.instanceId}/${assistant.modelSelection.model}` : "默认"}`,
        `allowCall: ${assistant.allowCall === undefined || assistant.allowCall.length === 0 ? "所有人" : assistant.allowCall.join(", ")}`,
      ];
      return `- ${parts.join(" · ")}`;
    });
    return `当前助手（${rows.length}）：\n${rows.join("\n")}`;
  });

  const saveAssistantFromThread = Effect.fn("Bot.saveAssistantFromThread")(function* (
    threadId: string,
    assistant: BotAssistant,
  ) {
    yield* requireDispatchingChannel(threadId);
    yield* command({ type: "saveAssistant", assistant });
    const state = yield* Ref.get(stateRef);
    const saved = state.assistants.find((candidate) => candidate.id === assistant.id);
    return saved === undefined
      ? "保存成功，但读不到最新状态。"
      : `已保存「${saved.name}」（id: ${saved.id}）。`;
  });

  const deleteAssistantFromThread = Effect.fn("Bot.deleteAssistantFromThread")(function* (
    threadId: string,
    id: string,
  ) {
    yield* requireDispatchingChannel(threadId);
    yield* command({ type: "deleteAssistant", id: id as BotAssistantId });
    return `已删除助手（id: ${id}）。`;
  });

  const createChannelFromThread = Effect.fn("Bot.createChannelFromThread")(function* (
    threadId: string,
    name: string,
  ) {
    yield* requireDispatchingChannel(threadId);
    const trimmed = name.trim();
    const existing = (yield* Ref.get(stateRef)).channels.find(
      (channel) => channel.kind === "channel" && channel.name === trimmed,
    );
    if (existing !== undefined) return `频道已存在：「${existing.name}」（id ${existing.id}）。`;
    yield* command({ type: "createChannel", name: trimmed });
    const created = (yield* Ref.get(stateRef)).channels.findLast(
      (channel) => channel.kind === "channel" && channel.name === trimmed,
    );
    return created === undefined
      ? "创建成功，但读不到最新状态。"
      : `已创建频道「${created.name}」（id ${created.id}）。这不是任务会话。`;
  });

  const routinesText = Effect.fn("Bot.routinesText")(function* (threadId: string) {
    const state = yield* Ref.get(stateRef);
    const found = speakerOfThread(state, threadId);
    if (found === undefined) return "这个会话不在空间里，看不到例行任务。";
    const routines = state.routines ?? [];
    if (routines.length === 0) {
      return "空间里还没有例行任务。用户让你定时或周期做事时，用 chat_save_routine 建一个。";
    }
    const owner = (id: string) =>
      `${state.assistants.find((candidate) => candidate.id === id)?.name ?? id}${
        id === found.assistant.id ? "（你）" : ""
      }`;
    return [
      `例行任务（${routines.length} 项）：`,
      ...routines.map((routine) => {
        const status =
          routine.lastStatus === undefined
            ? "还没跑过"
            : `上次${ROUTINE_STATUS_WORD[routine.lastStatus]}${
                routine.lastSummary !== undefined && routine.lastSummary !== ""
                  ? `：${brief(routine.lastSummary, 80)}`
                  : ""
              }`;
        return `- 「${routine.name}」 · ${owner(routine.assistantId)} · ${formatRoutineSchedule(routine)} · id ${routine.id}${routine.enabled ? "" : " · 已停用"}${routine.quiet ? " · 无事不发" : ""} · ${status}`;
      }),
    ].join("\n");
  });

  const saveRoutineFromThread = Effect.fn("Bot.saveRoutineFromThread")(function* (
    threadId: string,
    input: RoutineDraftInput,
  ) {
    const state = yield* Ref.get(stateRef);
    const found = speakerOfThread(state, threadId);
    if (found === undefined) return "这个会话不在空间里，设不了例行任务。";
    const existing =
      input.id === undefined
        ? undefined
        : (state.routines ?? []).find((candidate) => candidate.id === input.id);
    if (input.id !== undefined && existing === undefined) {
      return `没有找到例行任务 ${input.id}。用 chat_routines 看看现有的。`;
    }
    if (existing !== undefined && existing.assistantId !== found.assistant.id) {
      return `「${existing.name}」是别的助手的例行任务，只能改自己的。`;
    }
    const channelIds = new Set(
      state.channels.filter((channel) => channel.kind !== "dm").map((channel) => channel.id),
    );
    const built = routineFromInput(input, {
      assistantId: found.assistant.id,
      id: `routine-${(yield* uuid).slice(0, 8)}`,
      nowIso: yield* now(),
      channelIds,
      existing,
    });
    if (!built.ok) return built.error;
    yield* command({ type: "saveRoutine", routine: built.routine });
    const saved = (yield* Ref.get(stateRef)).routines?.find(
      (candidate) => candidate.id === built.routine.id,
    );
    return saved === undefined
      ? "已保存例行任务，但读不到最新状态。"
      : `已保存例行任务「${saved.name}」：${formatRoutineSchedule(saved)}（id ${saved.id}）。到点会在独立线程运行，结果发回${saved.delivery === "channel" ? "指定频道" : "你的私信"}。`;
  });

  const deleteRoutineFromThread = Effect.fn("Bot.deleteRoutineFromThread")(function* (
    threadId: string,
    routine: string,
  ) {
    const state = yield* Ref.get(stateRef);
    const found = speakerOfThread(state, threadId);
    if (found === undefined) return "这个会话不在空间里，删不了例行任务。";
    const needle = routine.trim();
    const routines = state.routines ?? [];
    const target =
      routines.find((candidate) => candidate.id === needle) ??
      routines.find(
        (candidate) => candidate.assistantId === found.assistant.id && candidate.name === needle,
      );
    if (target === undefined) {
      return `没有找到例行任务「${needle}」。用 chat_routines 看看现有的。`;
    }
    if (target.assistantId !== found.assistant.id) {
      return `「${target.name}」是别的助手的例行任务，只能删自己的。`;
    }
    yield* command({ type: "deleteRoutine", id: target.id });
    return `已删除例行任务「${target.name}」。`;
  });

  const historyText = Effect.fn("Bot.historyText")(function* (
    threadId: string,
    channel: string | undefined,
    limit: number | undefined,
  ) {
    const state = yield* Ref.get(stateRef);
    const context = contextOf(state, threadId);
    const target =
      (channel === undefined
        ? undefined
        : state.channels.find(
            (candidate) => candidate.id === channel || candidate.name === channel,
          )) ??
      (context === undefined
        ? undefined
        : state.channels.find((candidate) => candidate.id === context.channelId)) ??
      state.channels[0];
    if (target === undefined) return "空间里还没有频道。";
    const messages = state.messages
      .filter((message) => message.channelId === target.id)
      .slice(-(limit ?? 30));
    if (messages.length === 0) return `频道「${target.name}」里还没有人说话。`;
    const lines = messages.map((message) => {
      const who =
        message.by === "user"
          ? "用户"
          : (state.assistants.find((candidate) => candidate.id === message.by)?.name ?? message.by);
      const card = message.card;
      const mark =
        card?.kind === "task"
          ? `（派了任务「${card.title ?? ""}」，${
              card.state === "working" ? "进行中" : card.state === "done" ? "已完成" : "没做完"
            }）`
          : card?.kind === "task-result"
            ? "（任务结果）"
            : card?.kind === "task-note"
              ? "（任务补充）"
              : "";
      const replyTo = message.replyTo !== undefined ? `（回复 #${message.replyTo}）` : "";
      const attached = attachmentNames(message);
      const attachmentMark = attached === "" ? "" : `（附件：${attached}）`;
      return `#${message.seq} 【${who}】${replyTo}${mark}${attachmentMark} ${brief(
        plainText(message.text).replace(/\s+/g, " "),
        600,
      )}`;
    });
    return `频道「${target.name}」（id ${target.id}）最近的记录：\n${lines.join("\n")}`;
  });

  const PROACTIVE_COOLDOWN_MS = 6 * 60 * 60 * 1000;
  const autoResumeCountByTask = new Map<string, number>();
  const alertCooldowns = new Map<string, number>();
  const deferredDigest: Array<string> = [];
  const runningRoutineIds = new Set<string>();
  let lastBriefingDate: string | null = null;

  const managerAssistantOf = (state: StoredState): BotAssistant | undefined =>
    state.assistants.find((a) => a.canDispatch) ?? state.assistants[0];

  const consumeBackgroundRun = Effect.fn("Bot.consumeBackgroundRun")(function* () {
    const today = localDateKey(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
    return yield* mutate((latest) => {
      const cfg = normalizeProactiveConfig(latest.proactive);
      const currentCount = cfg.todayDate === today ? (cfg.todayRuns ?? 0) : 0;
      if (currentCount >= cfg.dailyRunLimit) {
        return [false, latest] as const;
      }
      return [
        true,
        {
          ...latest,
          proactive: {
            ...cfg,
            todayDate: today,
            todayRuns: currentCount + 1,
          },
        },
      ] as const;
    });
  });

  const notifyProactive = Effect.fn("Bot.notifyProactive")(function* (
    text: string,
    opts?: {
      readonly bypassQuiet?: boolean;
      readonly syncFeishu?: boolean;
      readonly assistant?: BotAssistant;
      readonly channelId?: string;
      readonly digest?: BotDigestCard;
    },
  ) {
    const state = yield* Ref.get(stateRef);
    const cfg = normalizeProactiveConfig(state.proactive);
    const currentDate = DateTime.makeUnsafe(yield* Clock.currentTimeMillis);
    if (opts?.bypassQuiet !== true && isInQuietHours(currentDate, cfg)) {
      deferredDigest.push(brief(text.replace(/\s+/g, " "), 160));
      if (deferredDigest.length > 20) deferredDigest.shift();
      return;
    }
    const speaker = opts?.assistant ?? managerAssistantOf(state);
    if (speaker === undefined) return;
    const targetChannelId = opts?.channelId ?? (yield* ensureDmChannel(speaker));
    yield* post({
      channelId: targetChannelId,
      by: speaker.id,
      text,
      mentions: ["user"],
      ...(opts?.digest === undefined ? {} : { digest: opts.digest }),
    });
    const shouldFeishu = opts?.syncFeishu ?? cfg.syncFeishu;
    if (shouldFeishu && feishuBridge !== undefined) {
      yield* feishuBridge.notifyOwner(text);
    }
  });

  const handleInterruptedTask = Effect.fn("Bot.handleInterruptedTask")(function* (
    taskId: string,
    reason: string,
  ) {
    const state = yield* Ref.get(stateRef);
    const cfg = normalizeProactiveConfig(state.proactive);
    if (!cfg.enabled) return;
    const task = state.tasks.find((candidate) => candidate.id === taskId);
    if (task === undefined || task.archived === true) return;

    const used = autoResumeCountByTask.get(taskId) ?? 0;
    if (
      cfg.onInterrupted === "auto_resume" &&
      used < 1 &&
      isRecoverableInterruption(reason) &&
      task.threadId !== null &&
      task.projectId !== null
    ) {
      const allowed = yield* consumeBackgroundRun();
      if (allowed) {
        const doer = state.assistants.find((candidate) => candidate.id === task.doerId);
        if (doer !== undefined) {
          autoResumeCountByTask.set(taskId, used + 1);
          const liveCard = yield* post({
            channelId: task.channelId,
            by: task.doerId,
            thread: task.recordSeq,
            text: "",
            mentions: [],
            card: {
              kind: "answer",
              state: "working",
              notes: ["检测到中断，后台已自动续跑一次"],
              taskId: task.id,
              title: task.title,
            },
          });
          yield* mutate(
            (latest) =>
              [
                undefined,
                {
                  ...patchMessage(latest, task.channelId, task.recordSeq, (msg) =>
                    msg.card === undefined
                      ? msg
                      : { ...msg, card: { ...msg.card, state: "working" as const } },
                  ),
                  tasks: latest.tasks.map((candidate) =>
                    candidate.id === taskId
                      ? { ...withoutEndedAt(candidate), status: "running" as const }
                      : candidate,
                  ),
                },
              ] as const,
          );
          yield* take({
            assistant: doer,
            channelId: task.channelId,
            requests: [task.recordSeq],
            cardSeq: liveCard.seq,
            taskId: task.id,
            target: { threadId: task.threadId, projectId: task.projectId },
            prompt: `上次执行因「${brief(reason, 120)}」意外中断。请基于当前已有进度直接继续完成剩余工作，不要重复已完成部分。`,
          }).pipe(Effect.ignore);
          return;
        }
      }
    }

    if (cfg.onInterrupted === "notify" || (cfg.onInterrupted === "auto_resume" && used >= 1)) {
      const prefix = used >= 1 ? "自动续跑后仍未完成" : "执行被打断";
      yield* notifyProactive(`【任务${prefix}】「${task.title}」：${brief(reason, 160)}`);
    }
  });

  const patchRoutine = (routineId: string, fn: (routine: BotRoutine) => BotRoutine) =>
    mutate((latest) => {
      const routines = latest.routines ?? [];
      if (!routines.some((r) => r.id === routineId)) return [undefined, latest] as const;
      return [
        undefined,
        {
          ...latest,
          routines: routines.map((r) => (r.id === routineId ? fn(r) : r)),
        },
      ] as const;
    });

  const awaitIsolatedRun = Effect.fn("Bot.awaitIsolatedRun")(function* (
    threadId: string,
    runId: RunId,
  ) {
    const progress = createLiveProgress(runId);
    let terminalRun: OrchestrationV2Run | null = null;
    yield* threads
      .streamStoredEventsFrom({ threadId: ThreadId.make(threadId), afterSequence: 0 })
      .pipe(
        Stream.runForEach((stored) =>
          Effect.gen(function* () {
            const applied = applyDomainEvent(progress, stored.event);
            if (applied.terminalRun !== undefined) {
              terminalRun = applied.terminalRun;
              return yield* Effect.fail("BOT_ROUTINE_DONE" as const);
            }
          }),
        ),
        Effect.catchIf(
          (error): error is "BOT_ROUTINE_DONE" => error === "BOT_ROUTINE_DONE",
          () => Effect.void,
        ),
        Effect.timeoutOption(Duration.millis(15 * 60 * 1000)),
      );
    const records = yield* threads
      .getThreadRecords(ThreadId.make(threadId), ["turnItems", "runs"], {
        turnItemRunIds: [runId],
      })
      .pipe(Effect.option);
    const run =
      terminalRun ??
      (Option.isSome(records)
        ? records.value.runs.find((candidate) => candidate.id === runId)
        : undefined);
    const outcome = turnOutcome(Option.isSome(records) ? records.value.turnItems : []);
    const ok = run !== undefined && run.status === "completed" && outcome.error === undefined;
    const error = outcome.error ?? (ok ? null : "例行任务未能正常结束");
    return { ok, answer: outcome.text, error };
  });

  const runRoutine = Effect.fn("Bot.runRoutine")(function* (
    routineId: string,
    trigger: "schedule" | "manual",
  ) {
    if (runningRoutineIds.has(routineId)) return;
    const state = yield* Ref.get(stateRef);
    const routine = (state.routines ?? []).find((r) => r.id === routineId);
    if (routine === undefined) return;
    const assistant = state.assistants.find((a) => a.id === routine.assistantId);
    if (assistant === undefined) return;

    if (trigger === "schedule") {
      const allowed = yield* consumeBackgroundRun();
      if (!allowed) return;
    }

    runningRoutineIds.add(routineId);
    const startedIso = yield* now();
    yield* patchRoutine(routineId, (r) => ({
      ...r,
      lastRunAt: startedIso,
      lastStatus: "running",
      lastSummary: "正在独立线程运行…",
    }));

    const finishWithError = Effect.fn("Bot.runRoutine.finishWithError")(function* (
      message: string,
    ) {
      yield* patchRoutine(routineId, (r) => ({
        ...r,
        lastStatus: "failed",
        lastSummary: brief(message, 120),
      }));
      const latest = yield* Ref.get(stateRef);
      const cfg = normalizeProactiveConfig(latest.proactive);
      if (cfg.enabled && cfg.systemAlerts) {
        yield* notifyProactive(
          `【例行任务异常】「${routine.name}」执行失败：${brief(message, 140)}`,
          {
            assistant,
            syncFeishu: routine.syncFeishu,
          },
        );
      }
    });

    yield* Effect.gen(function* () {
      const cfg = normalizeProactiveConfig(state.proactive);
      const effectiveAssistant: BotAssistant =
        assistant.modelSelection === null && cfg.backgroundModel !== null
          ? { ...assistant, modelSelection: cfg.backgroundModel }
          : assistant;
      const runIdSuffix = (yield* uuid).slice(0, 8);
      const launched = yield* launch({
        assistant: effectiveAssistant,
        title: `例行：${routine.name}`,
        threadId: `${BOT_THREAD_PREFIX}routine:${routine.id}:${runIdSuffix}`,
        prompt: buildRoutinePrompt(routine),
        botOrigin: {
          channelId:
            routine.delivery === "channel" && routine.deliveryChannelId
              ? routine.deliveryChannelId
              : `dm-${assistant.id}`,
          assistantId: assistant.id,
          kind: "task",
          taskId: `routine:${routine.id}`,
        },
      });
      if (launched.runId === null) {
        yield* finishWithError("未能启动例行会话");
        return;
      }
      const result = yield* awaitIsolatedRun(launched.threadId, launched.runId);
      if (!result.ok) {
        yield* finishWithError(result.error ?? "执行失败");
        return;
      }
      if (routine.quiet && isQuietNoUpdateAnswer(result.answer)) {
        yield* patchRoutine(routineId, (r) => ({
          ...r,
          lastStatus: "silent",
          lastSummary: "无事跳过 [[no-update]]",
        }));
        return;
      }
      const text = result.answer.trim() || `「${routine.name}」已完成，无补充说明。`;
      const formatted = `【例行：${routine.name}】\n${text}`;
      const channelId =
        routine.delivery === "channel" && routine.deliveryChannelId
          ? routine.deliveryChannelId
          : yield* ensureDmChannel(assistant);
      yield* notifyProactive(formatted, {
        bypassQuiet: trigger === "manual",
        syncFeishu: routine.syncFeishu,
        assistant,
        channelId,
      });
      yield* patchRoutine(routineId, (r) => ({
        ...r,
        lastStatus: "delivered",
        lastSummary: brief(firstParagraph(text) || "已推送", 100),
      }));
    }).pipe(
      Effect.catch((error) => finishWithError(describe(error))),
      Effect.ensuring(
        Effect.sync(() => {
          runningRoutineIds.delete(routineId);
        }),
      ),
    );
  });

  const triggerBriefing = Effect.fn("Bot.triggerBriefing")(function* (force: boolean) {
    const state = yield* Ref.get(stateRef);
    const cfg = normalizeProactiveConfig(state.proactive);
    const nowMs = yield* Clock.currentTimeMillis;
    const pendingInbox = state.inbox.filter((item) => item.state === "pending");
    const stalled = detectStalledItems({
      tasks: state.tasks,
      inbox: state.inbox,
      messages: state.messages,
      assistants: state.assistants,
      nowMs,
      stallMinutes: cfg.stallMinutes,
      activeRuntimeThreadIds: new Set(turns.keys()),
    });
    const failedTasks = state.tasks.filter(
      (task) => task.archived !== true && task.status === "failed",
    );
    const deferred = deferredDigest.splice(0, deferredDigest.length);
    const briefingInput = {
      pendingInbox,
      stalled,
      failedTasks,
      deferredNotes: deferred,
    };
    const message = formatBriefingMessage(briefingInput);
    const digest = buildBriefingDigestCard(briefingInput);
    lastBriefingDate = localDateKey(DateTime.makeUnsafe(nowMs));
    if (message === null) {
      if (force) {
        yield* notifyProactive("【每日简报】当前一切正常，暂无待拍板或停顿事项。", {
          bypassQuiet: true,
        });
      }
      return;
    }
    yield* notifyProactive(message, {
      bypassQuiet: true,
      ...(digest === null ? {} : { digest }),
    });
  });

  const proactiveTick = Effect.fn("Bot.proactiveTick")(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const nowDate = DateTime.makeUnsafe(nowMs);
    const state = yield* Ref.get(stateRef);
    const cfg = normalizeProactiveConfig(state.proactive);

    if (cfg.enabled && cfg.onStall !== "ignore") {
      const stalled = detectStalledItems({
        tasks: state.tasks,
        inbox: state.inbox,
        messages: state.messages,
        assistants: state.assistants,
        nowMs,
        stallMinutes: cfg.stallMinutes,
        activeRuntimeThreadIds: new Set(turns.keys()),
      });
      const fresh = stalled.filter((alert) => {
        const lastAt = alertCooldowns.get(alert.key) ?? 0;
        return nowMs - lastAt >= PROACTIVE_COOLDOWN_MS;
      });
      if (fresh.length > 0) {
        for (const alert of fresh) {
          alertCooldowns.set(alert.key, nowMs);
        }
        if (cfg.onStall === "briefing") {
          for (const alert of fresh) {
            deferredDigest.push(alert.detail);
          }
        } else {
          yield* notifyProactive(formatStallDigestText(fresh), {
            digest: buildStallDigestCard(fresh),
          });
        }
      }
    }

    if (isBriefingDue(cfg, lastBriefingDate, nowDate)) {
      yield* triggerBriefing(false);
    }

    for (const routine of state.routines ?? []) {
      if (isRoutineDue(routine, nowDate) && !runningRoutineIds.has(routine.id)) {
        yield* runRoutine(routine.id, "schedule").pipe(Effect.forkDetach);
      }
    }
  });

  const command = Effect.fn("Bot.command")(function* (
    input: BotCommand,
  ): Effect.fn.Return<BotSnapshot, BotError> {
    switch (input.type) {
      case "postMessage": {
        const state = yield* Ref.get(stateRef);
        const channel = state.channels.find((candidate) => candidate.id === input.channelId);
        if (channel === undefined) return yield* fail("这个频道不在了。");
        const text = input.text.trim();
        const attachments = input.attachments ?? [];
        if (text === "" && attachments.length === 0) return yield* fail("消息是空的。");
        const attachmentProblem = postAttachmentProblem(attachments);
        if (attachmentProblem !== null) return yield* fail(attachmentProblem);
        const members = channelAssistants(state, channel);
        const mentions = members
          .filter(
            (assistant) => text.includes(`@${assistant.name}`) || text.includes(`@${assistant.id}`),
          )
          .map((assistant) => assistant.id);
        const quoted =
          input.replyTo === undefined
            ? undefined
            : findMessage(state, input.channelId, input.replyTo);
        const threadRoot =
          input.thread === undefined
            ? undefined
            : findMessage(state, input.channelId, input.thread);
        // Posting inside a task's topic routes directly into that task's thread.
        const topicTask =
          input.thread === undefined
            ? undefined
            : state.tasks.find(
                (candidate) =>
                  candidate.channelId === input.channelId && candidate.recordSeq === input.thread,
              );
        const doer =
          topicTask === undefined
            ? undefined
            : state.assistants.find((candidate) => candidate.id === topicTask.doerId);
        const topicSpeaker =
          input.thread === undefined
            ? undefined
            : state.messages.findLast(
                (message) =>
                  message.channelId === input.channelId &&
                  message.thread === input.thread &&
                  members.some((assistant) => assistant.id === message.by),
              )?.by;
        // The first assistant named answers; a reply to an assistant's message, a topic on it, or a DM reaches it too.
        const target =
          members.find((assistant) => assistant.id === mentions[0]) ??
          members.find((assistant) => assistant.id === quoted?.by) ??
          members.find((assistant) => assistant.id === topicSpeaker) ??
          members.find((assistant) => assistant.id === threadRoot?.by) ??
          (channel.kind === "dm" && channel.assistantId !== undefined
            ? members.find((assistant) => assistant.id === channel.assistantId)
            : undefined);
        // Without an assistant to read them the files would sit unseen until their upload is swept.
        if (attachments.length > 0 && target === undefined && doer === undefined) {
          return yield* fail("带了附件的消息要有助手接：@ 一位助手，或回复它的消息。");
        }
        const topicAssistant = topicTask === undefined ? target : doer;
        const topic: TopicReply | undefined =
          input.thread === undefined || topicAssistant === undefined
            ? undefined
            : { channelId: input.channelId, thread: input.thread, assistantId: topicAssistant.id };
        const createdAt = yield* now();
        const message = yield* mutate((latest) => {
          if (
            input.clientRef !== undefined &&
            latest.messages.some(
              (candidate) =>
                candidate.channelId === input.channelId &&
                candidate.by === "user" &&
                candidate.clientRef === input.clientRef,
            )
          )
            return [undefined, latest];
          const sent: BotMessage = {
            seq: nextSeq(latest, input.channelId),
            channelId: input.channelId,
            by: "user",
            text,
            mentions,
            createdAt,
            ...(attachments.length === 0 ? {} : { attachments }),
            ...(input.replyTo === undefined ? {} : { replyTo: input.replyTo }),
            ...(input.thread === undefined ? {} : { thread: input.thread }),
            ...(input.clientRef === undefined ? {} : { clientRef: input.clientRef }),
          };
          const received: ReadonlyArray<BotMessage> =
            topic === undefined
              ? [sent]
              : [
                  sent,
                  {
                    seq: sent.seq + 1,
                    channelId: topic.channelId,
                    by: topic.assistantId,
                    thread: topic.thread,
                    replyTo: sent.seq,
                    text: "",
                    mentions: [],
                    createdAt,
                    card: { kind: "answer", state: "working", queued: true, notes: [] },
                  },
                ];
          return [
            sent,
            {
              ...withMessages(latest, received),
              channels: latest.channels.map((candidate) =>
                candidate.id === input.channelId
                  ? { ...candidate, readSeq: Math.max(candidate.readSeq ?? 0, sent.seq) }
                  : candidate,
              ),
            },
          ];
        });
        if (message === undefined) return yield* current;
        if (topic !== undefined) {
          yield* runTopicReply(topic).pipe(Effect.forkDetach);
          return yield* current;
        }
        if (topicTask !== undefined) return yield* current;
        if (target !== undefined) {
          yield* answer(message, target).pipe(
            Effect.catch((error) =>
              post({
                channelId: input.channelId,
                by: target.id,
                text: "",
                replyTo: message.seq,
                ...(input.thread !== undefined ? { thread: input.thread } : {}),
                mentions: [],
                card: { kind: "answer", state: "failed", notes: [], reason: error.message },
              }),
            ),
            Effect.ignore,
          );
        }
        return yield* current;
      }
      case "saveAssistant": {
        const id = input.assistant.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
        const name = input.assistant.name.trim();
        if (id === "" || name === "") return yield* fail("助手要有 id 和名字。");
        if (!RUNTIME_MODES.includes(input.assistant.runtimeMode))
          return yield* fail("助手的运行方式不对。");
        // The page shows a default directory as a path; saving it back as a path would freeze it.
        const givenRoot = input.assistant.workspaceRoot.trim();
        const workspaceRoot =
          givenRoot === path.join(config.baseDir, "bot", "workspaces", id) ? "" : givenRoot;
        const avatarImage = input.assistant.avatarImage?.trim();
        if (
          avatarImage !== undefined &&
          avatarImage !== "" &&
          (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,/.test(avatarImage) ||
            avatarImage.length > 100_000)
        ) {
          return yield* fail("头像图片格式不支持或体积过大。");
        }
        const avatarInk = input.assistant.avatarInk?.trim();
        const avatarEmoji = input.assistant.avatarEmoji?.trim().slice(0, 16);
        const savedAssistant = yield* mutate((state) => {
          const builtin = state.assistants.find((assistant) => assistant.id === id)?.builtin;
          const {
            avatarImage: _rawImg,
            avatarInk: _rawInk,
            avatarEmoji: _rawEmoji,
            allowCall: rawAllowCall,
            disabledMcpServers: rawDisabledMcp,
            maxConcurrency: rawMaxConcurrency,
            ...rest
          } = input.assistant;
          const cleanedAllow = rawAllowCall?.filter((targetId) => targetId !== id);
          const cleanedDisabledMcp = rawDisabledMcp
            ? [...new Set(rawDisabledMcp.map((item) => item.trim()).filter(Boolean))]
            : undefined;
          const cleanedMaxConcurrency = concurrencyLimitOf(rawMaxConcurrency);
          const next: BotAssistant = {
            ...rest,
            id,
            name,
            workspaceRoot,
            ...(avatarInk ? { avatarInk } : {}),
            ...(avatarEmoji ? { avatarEmoji } : {}),
            ...(avatarImage ? { avatarImage } : {}),
            ...(cleanedAllow && cleanedAllow.length > 0 ? { allowCall: cleanedAllow } : {}),
            ...(cleanedDisabledMcp && cleanedDisabledMcp.length > 0
              ? { disabledMcpServers: cleanedDisabledMcp }
              : {}),
            ...(cleanedMaxConcurrency !== undefined
              ? { maxConcurrency: cleanedMaxConcurrency }
              : {}),
            ...(builtin === undefined ? {} : { builtin }),
          };
          const exists = state.assistants.some((assistant) => assistant.id === id);
          return [
            next,
            {
              ...state,
              assistants: exists
                ? state.assistants.map((assistant) => (assistant.id === id ? next : assistant))
                : [...state.assistants, next],
            },
          ] as const;
        });
        const latestState = yield* Ref.get(stateRef);
        const toolOverrides = assistantToolOverrides(savedAssistant) ?? {};
        for (const binding of Object.values(latestState.bindings)) {
          if (binding.assistantId !== id) continue;
          const syncId = yield* uuid;
          yield* orchestrator
            .dispatch({
              type: "thread.tool-overrides.set",
              commandId: CommandId.make(`bot:mcp-sync:${syncId}`),
              threadId: ThreadId.make(binding.threadId),
              toolOverrides,
            })
            .pipe(Effect.ignore);
        }
        yield* drainQueuedTasks(id).pipe(Effect.forkDetach);
        return yield* current;
      }
      case "deleteAssistant": {
        const state = yield* Ref.get(stateRef);
        const assistant = state.assistants.find((candidate) => candidate.id === input.id);
        if (assistant === undefined || assistant.builtin === true)
          return yield* fail("内置的助手不能删。");
        yield* mutate(
          (latest) =>
            [
              undefined,
              {
                ...latest,
                bindings: Object.fromEntries(
                  Object.entries(latest.bindings).filter(
                    ([, binding]) => binding.assistantId !== input.id,
                  ),
                ),
                channels: latest.channels.map((channel) =>
                  channel.memberIds === undefined
                    ? channel
                    : {
                        ...channel,
                        memberIds: channel.memberIds.filter((memberId) => memberId !== input.id),
                      },
                ),
                assistants: latest.assistants.filter((candidate) => candidate.id !== input.id),
              },
            ] as const,
        );
        return yield* current;
      }
      case "createChannel": {
        const name = input.name.trim();
        if (name === "") return yield* fail("频道名是空的。");
        const id = `c-${(yield* uuid).slice(0, 8)}`;
        const createdAt = yield* now();
        yield* mutate((state) => {
          const validIds = new Set(state.assistants.map((assistant) => assistant.id));
          const memberIds =
            input.memberIds === undefined
              ? undefined
              : [...new Set(input.memberIds.filter((candidate) => validIds.has(candidate)))];
          const channel: BotChannel = {
            id,
            name,
            kind: "channel",
            ...(memberIds !== undefined ? { memberIds } : {}),
            createdAt,
          };
          return [
            undefined,
            {
              ...state,
              channels: [...state.channels, channel],
            },
          ] as const;
        });
        return yield* current;
      }
      case "updateChannel": {
        const state = yield* Ref.get(stateRef);
        const channel = state.channels.find((candidate) => candidate.id === input.channelId);
        if (channel === undefined) return yield* fail("这个频道不在了。");
        if (channel.kind === "dm") return yield* fail("私聊不支持修改频道设置。");
        const nextName = input.name?.trim();
        if (input.name !== undefined && nextName === "") {
          return yield* fail("频道名是空的。");
        }
        let nextAvatar: BotChannelAvatar | null | undefined = undefined;
        if (input.avatar === null) {
          nextAvatar = null;
        } else if (input.avatar !== undefined) {
          switch (input.avatar.kind) {
            case "cluster":
              nextAvatar = { kind: "cluster" };
              break;
            case "text": {
              const rawText = input.avatar.text?.trim() ?? "";
              const text = rawText === "" ? undefined : [...rawText].slice(0, 2).join("");
              const ink = input.avatar.ink?.trim();
              nextAvatar = {
                kind: "text",
                ...(text !== undefined ? { text } : {}),
                ...(ink ? { ink } : {}),
              };
              break;
            }
            case "emoji": {
              const emoji = input.avatar.emoji.trim().slice(0, 16);
              if (emoji === "") return yield* fail("请输入表情。");
              const ink = input.avatar.ink?.trim();
              nextAvatar = {
                kind: "emoji",
                emoji,
                ...(ink ? { ink } : {}),
              };
              break;
            }
            case "image": {
              const image = input.avatar.image.trim();
              if (
                !/^data:image\/(png|jpeg|jpg|webp|gif);base64,/.test(image) ||
                image.length > 100_000
              ) {
                return yield* fail("头像图片格式不支持或体积过大。");
              }
              nextAvatar = { kind: "image", image };
              break;
            }
          }
        }
        yield* mutate((latest) => {
          const validIds = new Set(latest.assistants.map((assistant) => assistant.id));
          const nextMemberIds =
            input.memberIds === undefined
              ? undefined
              : [...new Set(input.memberIds.filter((candidate) => validIds.has(candidate)))];
          return [
            undefined,
            {
              ...latest,
              channels: latest.channels.map((candidate) => {
                if (candidate.id !== input.channelId) return candidate;
                const { avatar: prevAvatar, ...withoutAvatar } = candidate;
                const resolvedAvatar =
                  nextAvatar === undefined
                    ? prevAvatar
                    : nextAvatar === null
                      ? undefined
                      : nextAvatar;
                return {
                  ...withoutAvatar,
                  ...(nextName !== undefined ? { name: nextName } : {}),
                  ...(nextMemberIds !== undefined ? { memberIds: nextMemberIds } : {}),
                  ...(resolvedAvatar !== undefined ? { avatar: resolvedAvatar } : {}),
                };
              }),
            },
          ] as const;
        });
        return yield* current;
      }
      case "openDm": {
        const state = yield* Ref.get(stateRef);
        const assistant = state.assistants.find((candidate) => candidate.id === input.assistantId);
        if (assistant === undefined) return yield* fail("找不到这个助手。");
        yield* ensureDmChannel(assistant);
        return yield* current;
      }
      case "markRead": {
        const state = yield* Ref.get(stateRef);
        const channel = state.channels.find((candidate) => candidate.id === input.channelId);
        if (channel === undefined || (channel.readSeq ?? 0) >= input.seq) return yield* current;
        yield* mutate(
          (latest) =>
            [
              undefined,
              {
                ...latest,
                channels: latest.channels.map((candidate) =>
                  candidate.id === input.channelId
                    ? { ...candidate, readSeq: Math.max(candidate.readSeq ?? 0, input.seq) }
                    : candidate,
                ),
              },
            ] as const,
        );
        return yield* current;
      }
      case "archiveTask": {
        const before = yield* Ref.get(stateRef);
        const task = before.tasks.find((candidate) => candidate.id === input.taskId);
        const decidedAt = yield* now();
        yield* mutate(
          (state) =>
            [
              undefined,
              {
                ...state,
                tasks: state.tasks.map((candidate) =>
                  candidate.id === input.taskId
                    ? { ...candidate, archived: input.archived }
                    : candidate,
                ),
                inbox: state.inbox.map((item) =>
                  item.taskId === input.taskId
                    ? {
                        ...item,
                        state: input.archived ? "archived" : "pending",
                        decidedAt,
                      }
                    : item,
                ),
              },
            ] as const,
        );
        // Mirror task archive state onto the underlying T3 thread.
        if (task?.threadId !== null && task?.threadId !== undefined) {
          const cmdId = CommandId.make(`bot:archive:${yield* uuid}`);
          yield* orchestrator
            .dispatch({
              type: input.archived ? "thread.archive" : "thread.unarchive",
              commandId: cmdId,
              threadId: ThreadId.make(task.threadId),
            })
            .pipe(Effect.ignore);
        }
        if (task !== undefined) yield* drainQueuedTasks(task.doerId).pipe(Effect.forkDetach);
        return yield* current;
      }
      case "renameTask": {
        const before = yield* Ref.get(stateRef);
        const task = before.tasks.find((candidate) => candidate.id === input.taskId);
        if (task === undefined) return yield* current;
        yield* mutate(
          (state) =>
            [
              undefined,
              {
                ...patchTaskCards(state, task, (card) => ({ ...card, title: input.title })),
                tasks: state.tasks.map((candidate) =>
                  candidate.id === input.taskId ? { ...candidate, title: input.title } : candidate,
                ),
              },
            ] as const,
        );
        if (task.threadId !== null) {
          const cmdId = CommandId.make(`bot:rename:${yield* uuid}`);
          yield* orchestrator
            .dispatch({
              type: "thread.metadata.update",
              commandId: cmdId,
              threadId: ThreadId.make(task.threadId),
              title: input.title,
            })
            .pipe(Effect.ignore);
        }
        return yield* current;
      }
      case "stopTurn": {
        const state = yield* Ref.get(stateRef);
        const targetMsg = findMessage(state, input.channelId, input.seq);
        if (targetMsg === undefined) return yield* current;
        const topic = queuedTopicReply(targetMsg);
        if (topic !== undefined) {
          yield* cancelTopicReply(topic, targetMsg.seq);
          return yield* current;
        }
        const taskId = targetMsg.card?.taskId;
        const task =
          taskId === undefined
            ? undefined
            : state.tasks.find((candidate) => candidate.id === taskId);
        if (task !== undefined && (task.status === "queued" || task.threadId === null)) {
          if (yield* cancelUnstartedTask(task.id)) {
            yield* drainQueuedTasks(task.doerId).pipe(Effect.forkDetach);
            return yield* current;
          }
        }
        const activeTurn = [...turns.values()].find(
          (candidate) =>
            (candidate.channelId === input.channelId && candidate.cardSeq === input.seq) ||
            (taskId !== undefined && candidate.taskId === taskId),
        );
        if (activeTurn !== undefined && activeTurn.runId !== undefined) {
          const cmdId = CommandId.make(`bot:stop:${yield* uuid}`);
          yield* orchestrator
            .dispatch({
              type: "run.interrupt",
              commandId: cmdId,
              threadId: ThreadId.make(activeTurn.threadId),
              runId: activeTurn.runId,
              reason: "用户手动停止",
            })
            .pipe(Effect.ignore);
        }
        return yield* current;
      }
      case "retryTurn": {
        const state = yield* Ref.get(stateRef);
        const failedMsg = findMessage(state, input.channelId, input.seq);
        if (failedMsg === undefined) return yield* current;
        if (
          failedMsg.thread !== undefined &&
          failedMsg.card?.state === "failed" &&
          failedMsg.replyTo !== undefined &&
          findMessage(state, input.channelId, failedMsg.replyTo)?.by === "user"
        ) {
          yield* mutate((latest) => [
            undefined,
            patchMessage(latest, input.channelId, input.seq, (message) =>
              message.card?.state === "failed"
                ? {
                    ...message,
                    text: "",
                    card: { kind: "answer", state: "working", queued: true, notes: [] },
                  }
                : message,
            ),
          ]);
          yield* runTopicReply({
            channelId: input.channelId,
            thread: failedMsg.thread,
            assistantId: failedMsg.by,
          }).pipe(Effect.forkDetach);
          return yield* current;
        }
        const taskId = failedMsg.card?.taskId;
        if (taskId !== undefined) {
          const task = state.tasks.find((candidate) => candidate.id === taskId);
          if (task !== undefined) {
            const liveCard = yield* post({
              channelId: task.channelId,
              by: task.doerId,
              thread: task.recordSeq,
              text: "",
              mentions: [],
              card: {
                kind: "answer",
                state: "working",
                notes: ["重新开始执行"],
                taskId,
                title: task.title,
              },
            });
            yield* mutate(
              (latest) =>
                [
                  undefined,
                  {
                    ...patchTaskCards(latest, task, (card) => ({
                      ...card,
                      state: "working" as const,
                    })),
                    tasks: latest.tasks.map((candidate) =>
                      candidate.id === task.id
                        ? { ...withoutEndedAt(candidate), status: "running" as const }
                        : candidate,
                    ),
                  },
                ] as const,
            );
            yield* launchTaskRun(task.id, liveCard.seq).pipe(Effect.ignore);
            return yield* current;
          }
        }
        const assistant = state.assistants.find((candidate) => candidate.id === failedMsg.by);
        const origin =
          failedMsg.replyTo === undefined
            ? undefined
            : findMessage(state, input.channelId, failedMsg.replyTo);
        if (assistant !== undefined && origin !== undefined) {
          yield* answer(origin, assistant).pipe(Effect.ignore);
        }
        return yield* current;
      }
      case "toggleReaction": {
        const word = input.word.trim();
        if (word === "") return yield* current;
        yield* mutate(
          (state) =>
            [
              undefined,
              patchMessage(state, input.channelId, input.seq, (message) => {
                const reacts = [...(message.reacts ?? [])];
                const existing = reacts.find((react) => react.word === word);
                if (existing === undefined) {
                  return { ...message, reacts: [...reacts, { word, who: ["user"] }] };
                }
                const hasMe = existing.who.includes("user");
                const nextWho = hasMe
                  ? existing.who.filter((id) => id !== "user")
                  : [...existing.who, "user"];
                return {
                  ...message,
                  reacts:
                    nextWho.length === 0
                      ? reacts.filter((react) => react.word !== word)
                      : reacts.map((react) =>
                          react.word === word ? { ...react, who: nextWho } : react,
                        ),
                };
              }),
            ] as const,
        );
        return yield* current;
      }
      case "recallMessage": {
        const state = yield* Ref.get(stateRef);
        const existing = findMessage(state, input.channelId, input.seq);
        if (existing === undefined) return yield* fail("找不到这条消息。");
        if (existing.by === "host") return yield* current;
        const who =
          existing.by === "user"
            ? "你"
            : (state.assistants.find((assistant) => assistant.id === existing.by)?.name ??
              existing.by);
        yield* mutate(
          (latest) =>
            [
              undefined,
              patchMessage(latest, input.channelId, input.seq, (message) => ({
                seq: message.seq,
                channelId: message.channelId,
                by: "host",
                text: `${who} 撤回了一条消息`,
                ...(message.thread === undefined ? {} : { thread: message.thread }),
                mentions: [],
                createdAt: message.createdAt,
              })),
            ] as const,
        );
        return yield* current;
      }
      case "deleteMessage": {
        const state = yield* Ref.get(stateRef);
        const existing = findMessage(state, input.channelId, input.seq);
        if (existing === undefined) return yield* fail("找不到这条消息。");
        yield* mutate(
          (latest) =>
            [
              undefined,
              {
                ...latest,
                messages: latest.messages.filter(
                  (message) =>
                    !(
                      message.channelId === input.channelId &&
                      (message.seq === input.seq || message.thread === input.seq)
                    ),
                ),
              },
            ] as const,
        );
        return yield* current;
      }
      case "answerCard": {
        const state = yield* Ref.get(stateRef);
        const cardMsg = findMessage(state, input.channelId, input.seq);
        if (cardMsg?.choice === undefined || cardMsg.choice.answer !== undefined) {
          return yield* current;
        }
        const choice = cardMsg.choice;
        const pickedOpt = choice.options.find(
          (opt) => opt.label === input.answer || opt.value === input.answer,
        );
        const resolvedValue = pickedOpt?.value ?? input.answer;
        const resolvedLabel = pickedOpt?.label ?? input.answer;
        yield* mutate(
          (latest) =>
            [
              undefined,
              patchMessage(latest, input.channelId, input.seq, (message) =>
                message.choice === undefined
                  ? message
                  : { ...message, choice: { ...message.choice, answer: resolvedLabel } },
              ),
            ] as const,
        );
        if (choice.runtimeRequestId !== undefined && choice.runtimeThreadId !== undefined) {
          const cmdId = CommandId.make(`bot:respond:${yield* uuid}`);
          if (choice.runtimeKind === "approval") {
            const decision: ProviderApprovalDecision =
              resolvedValue === "accept" ||
              resolvedValue === "acceptForSession" ||
              resolvedValue === "decline"
                ? resolvedValue
                : "accept";
            yield* orchestrator
              .dispatch({
                type: "runtime-request.respond",
                commandId: cmdId,
                threadId: ThreadId.make(choice.runtimeThreadId),
                requestId: RuntimeRequestId.make(choice.runtimeRequestId),
                decision,
              })
              .pipe(Effect.ignore);
          } else {
            const qId = choice.runtimeQuestionId ?? "answer";
            yield* orchestrator
              .dispatch({
                type: "runtime-request.respond",
                commandId: cmdId,
                threadId: ThreadId.make(choice.runtimeThreadId),
                requestId: RuntimeRequestId.make(choice.runtimeRequestId),
                answers: { [qId]: resolvedValue },
              })
              .pipe(Effect.ignore);
          }
          return yield* current;
        }
        // Regular `chat_card`: post user's pick as a reply to trigger the assistant's next turn.
        return yield* command({
          type: "postMessage",
          channelId: input.channelId,
          text: resolvedLabel,
          replyTo: input.seq,
          ...(input.clientRef !== undefined ? { clientRef: input.clientRef } : {}),
          ...(cardMsg.thread !== undefined ? { thread: cardMsg.thread } : {}),
        });
      }
      case "saveNotes": {
        yield* memory.writeRaw(input.assistantId, input.raw);
        yield* refreshNoteCache(input.assistantId);
        yield* broadcastLiveNow;
        return yield* current;
      }
      case "setInboxState": {
        const decidedAt = yield* now();
        yield* mutate(
          (state) =>
            [
              undefined,
              {
                ...state,
                inbox: state.inbox.map((item) =>
                  item.id === input.id ? { ...item, state: input.state, decidedAt } : item,
                ),
              },
            ] as const,
        );
        return yield* current;
      }
      case "feishuConnect": {
        if (!feishuBridge) return yield* fail("飞书通道尚未初始化。");
        if (input.assistantId !== undefined) {
          const state = yield* Ref.get(stateRef);
          if (!state.assistants.some((a) => a.id === input.assistantId)) {
            return yield* fail("找不到指定的助手。");
          }
        }
        yield* feishuBridge
          .connect({
            service: input.service,
            appId: input.appId,
            appSecret: input.appSecret,
            ...(input.assistantId !== undefined ? { assistantId: input.assistantId } : {}),
          })
          .pipe(Effect.mapError((message) => new BotError({ message })));
        return yield* current;
      }
      case "feishuDisconnect": {
        if (!feishuBridge) return yield* fail("飞书通道尚未初始化。");
        yield* feishuBridge.disconnect();
        return yield* current;
      }
      case "feishuReconnect": {
        if (!feishuBridge) return yield* fail("飞书通道尚未初始化。");
        yield* feishuBridge
          .reconnect()
          .pipe(Effect.mapError((message) => new BotError({ message })));
        return yield* current;
      }
      case "feishuSetAssistant": {
        if (!feishuBridge) return yield* fail("飞书通道尚未初始化。");
        const state = yield* Ref.get(stateRef);
        if (!state.assistants.some((a) => a.id === input.assistantId)) {
          return yield* fail("找不到指定的助手。");
        }
        yield* feishuBridge.setAssistant(input.assistantId);
        return yield* current;
      }
      case "feishuRegistrationBegin": {
        if (!feishuBridge) return yield* fail("飞书通道尚未初始化。");
        if (input.assistantId !== undefined) {
          const state = yield* Ref.get(stateRef);
          if (!state.assistants.some((a) => a.id === input.assistantId)) {
            return yield* fail("找不到指定的助手。");
          }
        }
        yield* feishuBridge
          .startRegistration({
            service: input.service,
            ...(input.assistantId !== undefined ? { assistantId: input.assistantId } : {}),
          })
          .pipe(Effect.mapError((message) => new BotError({ message })));
        return yield* current;
      }
      case "feishuRegistrationCancel": {
        if (!feishuBridge) return yield* fail("飞书通道尚未初始化。");
        yield* feishuBridge.cancelRegistration();
        return yield* current;
      }
      case "saveProactive": {
        const normalized = normalizeProactiveConfig(input.config);
        yield* mutate(
          (latest) =>
            [
              undefined,
              {
                ...latest,
                proactive: {
                  ...normalized,
                  ...(latest.proactive?.todayDate !== undefined
                    ? { todayDate: latest.proactive.todayDate }
                    : {}),
                  ...(latest.proactive?.todayRuns !== undefined
                    ? { todayRuns: latest.proactive.todayRuns }
                    : {}),
                },
              },
            ] as const,
        );
        return yield* current;
      }
      case "saveRoutine": {
        const state = yield* Ref.get(stateRef);
        if (!state.assistants.some((a) => a.id === input.routine.assistantId)) {
          return yield* fail("找不到指定的助手。");
        }
        const ts = yield* now();
        yield* mutate((latest) => {
          const routines = latest.routines ?? [];
          const exists = routines.some((r) => r.id === input.routine.id);
          const nextRoutine: BotRoutine = {
            ...input.routine,
            updatedAt: ts,
            createdAt: exists ? input.routine.createdAt : ts,
          };
          return [
            undefined,
            {
              ...latest,
              routines: exists
                ? routines.map((r) => (r.id === input.routine.id ? nextRoutine : r))
                : [nextRoutine, ...routines],
            },
          ] as const;
        });
        return yield* current;
      }
      case "deleteRoutine": {
        yield* mutate((latest) => {
          const routines = latest.routines ?? [];
          return [
            undefined,
            {
              ...latest,
              routines: routines.filter((r) => r.id !== input.id),
            },
          ] as const;
        });
        return yield* current;
      }
      case "runRoutineNow": {
        const state = yield* Ref.get(stateRef);
        if (!(state.routines ?? []).some((r) => r.id === input.id)) {
          return yield* fail("找不到这个例行任务。");
        }
        yield* runRoutine(input.id, "manual").pipe(Effect.forkDetach);
        return yield* current;
      }
      case "triggerBriefingNow": {
        yield* triggerBriefing(true).pipe(Effect.forkDetach);
        return yield* current;
      }
    }
  });

  const speakerOfThread = (state: StoredState, threadId: string) => {
    const context = contextOf(state, threadId);
    if (context === undefined) return undefined;
    if (context.kind === "channel") {
      return context.speaker === undefined
        ? undefined
        : { assistant: context.speaker, channelId: context.channelId, seq: context.thread };
    }
    const doer = state.assistants.find((candidate) => candidate.id === context.task.doerId);
    return doer === undefined
      ? undefined
      : { assistant: doer, channelId: context.channelId, seq: context.task.recordSeq };
  };

  const addRule = Effect.fn("Bot.addRule")(function* (threadId: string, rule: string) {
    const cleaned = brief(rule.trim(), 200);
    if (cleaned === "") return "规矩是空的，没有记。";
    const state = yield* Ref.get(stateRef);
    const found = speakerOfThread(state, threadId);
    if (found === undefined) return "这个会话不在空间里，记不了规矩。";
    const assistant = found.assistant;
    const existing = assistant.rules ?? [];
    if (existing.includes(cleaned)) return `这条规矩已经记过了：「${cleaned}」。`;
    yield* mutate(
      (latest) =>
        [
          undefined,
          {
            ...latest,
            assistants: latest.assistants.map((candidate) =>
              candidate.id === assistant.id
                ? { ...candidate, rules: [...(candidate.rules ?? []), cleaned] }
                : candidate,
            ),
          },
        ] as const,
    );
    return `已记成规矩（第 ${existing.length + 1} 条）：「${cleaned}」。`;
  });

  const removeRule = Effect.fn("Bot.removeRule")(function* (threadId: string, index: number) {
    const state = yield* Ref.get(stateRef);
    const found = speakerOfThread(state, threadId);
    if (found === undefined) return "这个会话不在空间里，删不了规矩。";
    const assistant = found.assistant;
    const existing = assistant.rules ?? [];
    const pos = Math.floor(index) - 1;
    if (pos < 0 || pos >= existing.length) {
      return `没有第 ${index} 条规矩（现有 ${existing.length} 条）。`;
    }
    const removed = existing[pos];
    yield* mutate(
      (latest) =>
        [
          undefined,
          {
            ...latest,
            assistants: latest.assistants.map((candidate) =>
              candidate.id === assistant.id
                ? { ...candidate, rules: (candidate.rules ?? []).filter((_, i) => i !== pos) }
                : candidate,
            ),
          },
        ] as const,
    );
    return `已移除第 ${index} 条规矩：「${removed ?? ""}」。`;
  });

  const addNote = Effect.fn("Bot.addNote")(function* (
    threadId: string,
    section: "lessons" | "background",
    text: string,
  ) {
    const cleaned = text.trim();
    if (cleaned === "") return "笔记内容是空的，没有记。";
    const state = yield* Ref.get(stateRef);
    const found = speakerOfThread(state, threadId);
    if (found === undefined) return "这个会话不在空间里，记不了笔记。";
    const turn = turns.get(threadId);
    const refSeq = turn?.requests.at(-1) ?? found.seq;
    const sourceRef = refSeq !== undefined ? `${found.channelId}#${refSeq}` : found.channelId;
    const dateIso = yield* now();
    yield* memory.append({
      assistantId: found.assistant.id,
      assistantName: found.assistant.name,
      section,
      text: cleaned,
      dateIso,
      sourceRef,
    });
    yield* refreshNoteCache(found.assistant.id);
    yield* broadcastLiveNow;
    return `已记入 ${section} 笔记。`;
  });

  const fixNote = Effect.fn("Bot.fixNote")(function* (
    threadId: string,
    section: "lessons" | "background",
    match: string,
    replacement: string | undefined,
  ) {
    const state = yield* Ref.get(stateRef);
    const found = speakerOfThread(state, threadId);
    if (found === undefined) return "这个会话不在空间里，改不了笔记。";
    const turn = turns.get(threadId);
    const refSeq = turn?.requests.at(-1) ?? found.seq;
    const sourceRef = refSeq !== undefined ? `${found.channelId}#${refSeq}` : found.channelId;
    const dateIso = yield* now();
    const res = yield* memory.fix({
      assistantId: found.assistant.id,
      assistantName: found.assistant.name,
      section,
      match,
      ...(replacement === undefined ? {} : { replacement }),
      dateIso,
      sourceRef,
    });
    if (!res.updated) return `在 ${section} 笔记里没找到包含「${match}」的条目。`;
    yield* refreshNoteCache(found.assistant.id);
    yield* broadcastLiveNow;
    return replacement && replacement.trim() !== ""
      ? `已更新 ${section} 笔记里匹配的条目。`
      : `已删除 ${section} 笔记里匹配的条目。`;
  });

  const postCard = Effect.fn("Bot.postCard")(function* (
    threadId: string,
    title: string,
    options: ReadonlyArray<BotChoiceOption>,
  ) {
    const state = yield* Ref.get(stateRef);
    const found = speakerOfThread(state, threadId);
    if (found === undefined) return "这个会话不在空间里，发不了选择卡。";
    if (options.length === 0) return "选择卡至少需要一个选项。";
    const requests = turns.get(threadId)?.requests ?? [];
    yield* post({
      channelId: found.channelId,
      by: found.assistant.id,
      text: "",
      ...(requests[0] === undefined ? {} : { replyTo: requests[0] }),
      ...(requests.length > 1 ? { replyToSeqs: [...requests] } : {}),
      ...(found.seq !== undefined ? { thread: found.seq } : {}),
      mentions: ["user"],
      choice: { title: brief(title.trim(), 120) || "请选择", options: [...options] },
    });
    return "选择卡已发给用户。请结束这一轮，等用户点选后再继续。";
  });

  const searchHistory = Effect.fn("Bot.searchHistory")(function* (
    _threadId: string,
    query: string,
    limit: number | undefined,
  ) {
    const needle = query.trim().toLowerCase();
    if (needle === "") return "搜索关键词是空的。";
    const state = yield* Ref.get(stateRef);
    const max = Math.min(Math.max(1, limit ?? 20), 50);
    const hits = state.messages
      .filter((message) => message.text.toLowerCase().includes(needle))
      .slice(-max);
    if (hits.length === 0) return `整个空间里没有找到包含「${query}」的消息。`;
    return hits
      .map((message) => {
        const who = speakerLabel(state.assistants, message.by);
        const loc = `${message.channelId}#${message.seq}${message.thread !== undefined ? ` (话题 #${message.thread})` : ""}`;
        return `- ${loc} 【${who}】${brief(plainText(message.text).replace(/\s+/g, " "), 180)}`;
      })
      .join("\n");
  });

  /** On startup, re-attach any task whose underlying T3 run is still active instead of failing it. */
  const recoverActiveTasks = Effect.gen(function* () {
    const state = yield* Ref.get(stateRef);
    const candidates = state.tasks.filter(
      (task) =>
        (task.status === "running" || task.status === "waiting") &&
        task.threadId !== null &&
        task.projectId !== null,
    );
    for (const task of candidates) {
      if (task.threadId === null || task.projectId === null) continue;
      const liveCard = state.messages.find(
        (message) =>
          message.channelId === task.channelId &&
          message.thread === task.recordSeq &&
          message.card?.state === "working" &&
          message.card.queued !== true,
      );
      const records = yield* threads
        .getThreadRecords(ThreadId.make(task.threadId), ["runs"])
        .pipe(Effect.option);
      const latestRun = Option.isSome(records) ? records.value.runs.at(-1) : undefined;
      const startedAtMs = Date.parse(task.createdAt) || (yield* Clock.currentTimeMillis);
      const recoveredTurn: Turn = {
        threadId: task.threadId,
        projectId: task.projectId,
        channelId: task.channelId,
        requests:
          liveCard?.replyToSeqs !== undefined
            ? [...liveCard.replyToSeqs]
            : [liveCard?.replyTo ?? task.recordSeq],
        cardSeq: liveCard?.seq ?? task.recordSeq,
        taskId: task.id,
        startedAtMs,
        runId: latestRun?.id,
        dispatched: false,
      };
      if (latestRun !== undefined && isActiveRun(latestRun)) {
        turns.set(task.threadId, recoveredTurn);
        yield* follow(recoveredTurn, latestRun.id, 0).pipe(Effect.forkDetach);
      } else if (latestRun !== undefined) {
        yield* finish(recoveredTurn, latestRun);
      } else {
        yield* finishTask(
          task.id,
          "failed",
          "服务重启后未找到对应的运行记录",
          liveCard?.seq === undefined ? undefined : { liveCardSeq: liveCard.seq },
        );
      }
    }
  });

  feishuBridge = makeFeishuBridge({
    baseDir: config.baseDir,
    fs,
    path,
    platform,
    secretStore,
    getSnapshot: () => current,
    runCommand: (cmd) => command(cmd),
    onStateChanged: () => {
      runFork(broadcastLiveNow.pipe(Effect.ignore));
    },
    runFork: (effect) => {
      runFork(effect.pipe(Effect.ignore));
    },
  });
  yield* Effect.addFinalizer(() => Effect.sync(() => feishuBridge?.dispose()));
  yield* feishuBridge.loadAndAutoConnect().pipe(Effect.forkDetach);
  yield* recoverActiveTasks.pipe(
    Effect.andThen(
      Effect.gen(function* () {
        const state = yield* Ref.get(stateRef);
        const doers = new Set(
          state.tasks.filter((task) => task.status === "queued").map((task) => task.doerId),
        );
        yield* Effect.forEach(doers, drainQueuedTasks, { concurrency: "unbounded", discard: true });
        const topics = new Map<string, TopicReply>();
        for (const message of state.messages) {
          const topic = queuedTopicReply(message);
          if (topic !== undefined) {
            topics.set(bindingKey(topic.channelId, topic.assistantId, topic.thread), topic);
          }
        }
        yield* Effect.forEach(topics.values(), runTopicReply, {
          concurrency: "unbounded",
          discard: true,
        });
      }),
    ),
    Effect.forkDetach,
  );
  const proactiveFiber = yield* Effect.sleep(Duration.seconds(30)).pipe(
    Effect.andThen(
      proactiveTick().pipe(
        Effect.catchCause((cause) => Effect.logError("Bot proactive tick failed", cause)),
        Effect.repeat(Schedule.spaced(Duration.seconds(60))),
      ),
    ),
    Effect.forkDetach,
  );
  yield* Effect.addFinalizer(() => Fiber.interrupt(proactiveFiber));

  return {
    snapshot: current,
    get streamChanges() {
      return Stream.unwrap(
        Effect.gen(function* () {
          const subscription = yield* PubSub.subscribe(changes);
          const initial = yield* current;
          return Stream.concat(
            Stream.make(initial),
            Stream.fromSubscription(subscription).pipe(
              Stream.filter((update) => update.seq > initial.seq),
            ),
          );
        }),
      );
    },
    command,
    reply,
    postCard,
    searchHistory,
    startTask,
    tellTask,
    stopTask,
    retryTask,
    tasksText,
    historyText,
    addRule,
    removeRule,
    addNote,
    fixNote,
    assistantsText,
    saveAssistantFromThread,
    deleteAssistantFromThread,
    createChannelFromThread,
    routinesText,
    saveRoutineFromThread,
    deleteRoutineFromThread,
  } satisfies Bot["Service"];
});

export const layer = Layer.effect(Bot, make);
