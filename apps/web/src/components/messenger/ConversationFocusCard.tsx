import type { BotRoutine, ScheduledTask } from "@t3tools/contracts";
import {
  CalendarClockIcon,
  CheckIcon,
  ChevronRightIcon,
  ClockIcon,
  FolderOpenIcon,
  GitBranchIcon,
  InboxIcon,
  MegaphoneIcon,
  MessagesSquareIcon,
  PauseIcon,
  PlayIcon,
  PowerIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { ThreadHoverCardTrigger } from "../ThreadHoverCard";
import { ScrollArea } from "../ui/scroll-area";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { formatRoutineSchedule } from "./BotProactiveSubpages";
import { AssistantFace } from "./Faces";
import {
  assistantOf,
  elapsedText,
  isTaskSnoozedAt,
  listTime,
  oneLine,
  resolveInboxMatterStatus,
  resolveTopicState,
  TASK_WORDS,
  tookText,
  type MxActions,
  type MxMessage,
  type MxRoom,
  type MxSpace,
  type MxTask,
  type MxTaskStatus,
} from "./messengerModel";

const HOVER_CARD_OPEN_DELAY_MS = 150;
const MAX_INBOX_PREVIEW_ITEMS = 5;

type InboxPreviewItem =
  | {
      readonly kind: "running";
      readonly entry: FocusTopicEntry;
      readonly sortAt: number;
      readonly sortSeq: number;
    }
  | {
      readonly kind: "waiting";
      readonly entry: FocusTopicEntry;
      readonly sortAt: number;
      readonly sortSeq: number;
    }
  | {
      readonly kind: "choice";
      readonly msg: MxMessage;
      readonly sortAt: number;
      readonly sortSeq: number;
    }
  | {
      readonly kind: "queued";
      readonly entry: FocusTopicEntry;
      readonly sortAt: number;
      readonly sortSeq: number;
    }
  | {
      readonly kind: "snoozed";
      readonly entry: FocusTopicEntry;
      readonly sortAt: number;
      readonly sortSeq: number;
    }
  | {
      readonly kind: "done";
      readonly entry: FocusTopicEntry;
      readonly sortAt: number;
      readonly sortSeq: number;
    };

export interface FocusTaskEntry {
  readonly task: MxTask;
  readonly recordSeq: number;
}

export interface FocusTopicEntry {
  readonly key: string;
  readonly roomId: string;
  readonly recordSeq: number;
  readonly title: string;
  readonly status: MxTaskStatus;
  readonly archived: boolean;
  readonly tasks: ReadonlyArray<MxTask>;
  readonly primaryTask: MxTask;
  readonly startedAt: number;
  readonly latestAt: number;
  readonly endedAt?: number | undefined;
}

export interface FocusTopicBuckets {
  readonly waitingTopics: ReadonlyArray<FocusTopicEntry>;
  readonly runningTopics: ReadonlyArray<FocusTopicEntry>;
  readonly queuedTopics: ReadonlyArray<FocusTopicEntry>;
  readonly snoozedTopics: ReadonlyArray<FocusTopicEntry>;
  readonly completedTopics: ReadonlyArray<FocusTopicEntry>;
  readonly settledTopics: ReadonlyArray<FocusTopicEntry>;
}

/**
 * Groups task entries by topic (`roomId:recordSeq`) so a multi-assistant topic appears as one
 * matter row rather than one row per assistant subtask.
 */
export function groupFocusTopics(
  space: MxSpace,
  entries: ReadonlyArray<FocusTaskEntry>,
  options?: {
    readonly now?: number | undefined;
    readonly localSnoozedTasks?: Readonly<Record<string, { readonly until: number }>> | undefined;
  },
): FocusTopicBuckets {
  const byTopic = new Map<
    string,
    { roomId: string; recordSeq: number; tasks: Map<string, MxTask> }
  >();

  for (const { task, recordSeq } of entries) {
    const key = `${task.roomId}:${recordSeq}`;
    let group = byTopic.get(key);
    if (group === undefined) {
      group = { roomId: task.roomId, recordSeq, tasks: new Map() };
      byTopic.set(key, group);
    }
    group.tasks.set(task.id, task);
  }

  const topics: FocusTopicEntry[] = [];
  for (const [key, group] of byTopic) {
    const tasks = [...group.tasks.values()].toSorted(
      (left, right) => left.startedAt - right.startedAt,
    );
    if (tasks.length === 0) continue;

    const rootMsg = space.messages.find(
      (message) => message.roomId === group.roomId && message.seq === group.recordSeq,
    );
    const topicState = resolveTopicState(space, group.roomId, group.recordSeq, {
      root: rootMsg,
      tasks,
    });
    const archived = topicState.archived;
    const status = topicState.status ?? "done";
    const primaryTask = topicState.primaryTask ?? tasks.at(-1)!;
    const rootTask = tasks.find((task) => task.parentTaskId === undefined) ?? tasks[0]!;
    const title =
      rootMsg?.task?.title.trim() ||
      rootTask.title.trim() ||
      oneLine(rootMsg?.text ?? "") ||
      `话题 #${group.recordSeq}`;

    let startedAt = tasks[0]!.startedAt;
    let latestAt = Math.max(tasks[0]!.startedAt, tasks[0]!.endedAt ?? 0);
    let allEnded = !topicState.live;
    let maxEndedAt = 0;
    for (const task of tasks) {
      if (task.startedAt < startedAt) startedAt = task.startedAt;
      const taskLatest = Math.max(task.startedAt, task.endedAt ?? 0);
      if (taskLatest > latestAt) latestAt = taskLatest;
      if (task.endedAt === undefined) {
        allEnded = false;
      } else if (task.endedAt > maxEndedAt) {
        maxEndedAt = task.endedAt;
      }
    }
    for (const reply of topicState.replies) {
      if (reply.at > latestAt) latestAt = reply.at;
    }

    topics.push({
      key,
      roomId: group.roomId,
      recordSeq: group.recordSeq,
      title,
      status,
      archived,
      tasks,
      primaryTask,
      startedAt,
      latestAt,
      ...(allEnded && maxEndedAt > 0 ? { endedAt: maxEndedAt } : {}),
    });
  }

  topics.sort((left, right) => right.latestAt - left.latestAt || right.recordSeq - left.recordSeq);

  const nowMs = options?.now ?? space.now;
  const waitingTopics: FocusTopicEntry[] = [];
  const runningTopics: FocusTopicEntry[] = [];
  const queuedTopics: FocusTopicEntry[] = [];
  const snoozedTopics: FocusTopicEntry[] = [];
  const completedTopics: FocusTopicEntry[] = [];
  const settledTopics: FocusTopicEntry[] = [];

  for (const topic of topics) {
    const matterStatus = resolveInboxMatterStatus({
      status: topic.status,
      archived: topic.archived,
      tasks: topic.tasks,
    });
    if (matterStatus === "settled") {
      settledTopics.push(topic);
    } else if (isTaskSnoozedAt(topic.primaryTask, nowMs, options?.localSnoozedTasks)) {
      snoozedTopics.push(topic);
    } else if (matterStatus === "needs_you") {
      waitingTopics.push(topic);
    } else if (topic.status === "running") {
      runningTopics.push(topic);
    } else if (topic.status === "queued" || topic.status === "waiting_dependency") {
      queuedTopics.push(topic);
    } else {
      completedTopics.push(topic);
    }
  }

  return {
    waitingTopics,
    runningTopics,
    queuedTopics,
    snoozedTopics,
    completedTopics,
    settledTopics,
  };
}

export interface FocusScheduledEntry {
  readonly key: string;
  readonly kind: "routine" | "scheduled_task";
  readonly id: string;
  readonly title: string;
  readonly scheduleLabel: string;
  readonly compactScheduleLabel: string;
  readonly enabled: boolean;
  readonly running: boolean;
  readonly failed: boolean;
  readonly assistantId?: string | undefined;
  readonly targetLabel?: string | undefined;
  readonly tags?: ReadonlyArray<string> | undefined;
  readonly summary?: string | undefined;
  readonly prompt: string;
  readonly canRunNow: boolean;
  readonly routine?: BotRoutine | undefined;
  readonly scheduledTask?: ScheduledTask | undefined;
}

export function collectRoomScheduledEntries(input: {
  readonly space: MxSpace;
  readonly room: MxRoom;
  readonly routines: ReadonlyArray<BotRoutine>;
  readonly scheduledTasks: ReadonlyArray<ScheduledTask>;
  readonly formatScheduledTask: (task: ScheduledTask) => string;
}): ReadonlyArray<FocusScheduledEntry> {
  const { space, room, routines, scheduledTasks, formatScheduledTask } = input;
  const primaryAssistantId = space.assistants[0]?.id;
  const roomTitleById = (channelId: string) =>
    space.rooms.find((candidate) => candidate.id === channelId)?.title ?? channelId;

  const entries: FocusScheduledEntry[] = [];

  for (const routine of routines) {
    const matches =
      room.kind === "channel"
        ? routine.delivery === "channel" && routine.deliveryChannelId === room.id
        : room.assistantId !== undefined && routine.assistantId === room.assistantId;
    if (!matches) continue;

    const fullSchedule = formatRoutineSchedule(routine);
    const compactSchedule =
      routine.scheduleKind === "once"
        ? routine.runAt !== undefined
          ? routine.runAt.slice(5, 16).replace("T", " ")
          : "一次性"
        : fullSchedule;
    const targetLabel =
      routine.delivery === "channel" && routine.deliveryChannelId
        ? `#${roomTitleById(routine.deliveryChannelId)}`
        : "私信";
    const running = routine.lastStatus === "running";
    const failed = routine.lastStatus === "failed";

    entries.push({
      key: `routine:${routine.id}`,
      kind: "routine",
      id: routine.id,
      title: routine.name,
      scheduleLabel: fullSchedule,
      compactScheduleLabel: compactSchedule,
      enabled: routine.enabled,
      running,
      failed,
      assistantId: routine.assistantId,
      targetLabel,
      tags: [routine.quiet ? "无事不发" : "必发汇报", ...(routine.syncFeishu ? ["飞书"] : [])],
      ...(routine.lastSummary !== undefined ? { summary: routine.lastSummary } : {}),
      prompt: routine.prompt,
      canRunNow: !running,
      routine,
    });
  }

  for (const task of scheduledTasks) {
    const delivery = task.delivery;
    if (delivery === undefined || delivery === null) continue;
    const matches =
      room.kind === "channel"
        ? delivery.mode === "channel" && delivery.channelId === room.id
        : room.assistantId !== undefined &&
          ((delivery.mode === "assistant" &&
            (delivery.assistantId ?? primaryAssistantId) === room.assistantId) ||
            (delivery.mode === "channel" && delivery.assistantId === room.assistantId));
    if (!matches) continue;

    const fullSchedule = formatScheduledTask(task);
    const assistantId =
      delivery.assistantId ?? (delivery.mode === "assistant" ? primaryAssistantId : undefined);
    const targetLabel =
      delivery.mode === "channel" && delivery.channelId
        ? `#${roomTitleById(delivery.channelId)}`
        : delivery.mode === "assistant"
          ? "私信"
          : undefined;
    const running = task.lastRunStatus === "running";
    const failed = task.lastRunStatus === "failed";
    const summary = task.lastRunError ?? task.blockedByPolicy ?? undefined;
    const tags = [
      ...(delivery.syncFeishu ? ["飞书"] : []),
      ...(task.blockedByPolicy !== undefined ? [task.blockedByPolicy] : []),
    ];

    entries.push({
      key: `scheduled:${task.id}`,
      kind: "scheduled_task",
      id: task.id,
      title: task.title,
      scheduleLabel: fullSchedule,
      compactScheduleLabel: fullSchedule,
      enabled: task.enabled,
      running,
      failed,
      ...(assistantId !== undefined ? { assistantId } : {}),
      ...(targetLabel !== undefined ? { targetLabel } : {}),
      ...(tags.length > 0 ? { tags } : {}),
      ...(summary !== undefined ? { summary } : {}),
      prompt: task.prompt,
      canRunNow: task.schedule.type !== "webhook" && !running,
      scheduledTask: task,
    });
  }

  entries.sort((left, right) => {
    if (left.running !== right.running) return left.running ? -1 : 1;
    if (left.enabled !== right.enabled) return left.enabled ? -1 : 1;
    return left.title.localeCompare(right.title, "zh-Hans");
  });

  return entries;
}

export interface ConversationFocusCardProps {
  readonly space: MxSpace;
  readonly waitingTopics: ReadonlyArray<FocusTopicEntry>;
  readonly unansweredChoices: ReadonlyArray<MxMessage>;
  readonly runningTopics: ReadonlyArray<FocusTopicEntry>;
  readonly queuedTopics: ReadonlyArray<FocusTopicEntry>;
  readonly snoozedTopics?: ReadonlyArray<FocusTopicEntry> | undefined;
  readonly completedTopics: ReadonlyArray<FocusTopicEntry>;
  readonly settledTopics: ReadonlyArray<FocusTopicEntry>;
  readonly scheduledEntries?: ReadonlyArray<FocusScheduledEntry> | undefined;
  readonly mode: "inline" | "popover";
  readonly actions: MxActions;
  readonly onFocusMessage?: ((seq: number) => void) | undefined;
  readonly onDismissPopover?: (() => void) | undefined;
  readonly onOpenInbox?: (() => void) | undefined;
  readonly onOpenScheduled?: ((entry: FocusScheduledEntry) => void) | undefined;
  readonly onRunScheduledNow?: ((entry: FocusScheduledEntry) => void) | undefined;
  readonly onToggleScheduledEnabled?:
    | ((entry: FocusScheduledEntry, enabled: boolean) => void)
    | undefined;
  readonly timelineOpen?: boolean | undefined;
  readonly mediaOpen?: boolean | undefined;
  readonly noticeOpen?: boolean | undefined;
  readonly hasNotice?: boolean | undefined;
  readonly onToggleTimeline?: (() => void) | undefined;
  readonly onToggleMedia?: (() => void) | undefined;
  readonly onToggleNotice?: (() => void) | undefined;
}

function statusToneClass(status: MxTaskStatus, archived: boolean): string {
  if (archived) {
    return status === "failed" ? "text-destructive" : "text-muted-foreground";
  }
  switch (status) {
    case "waiting":
      return "text-warning";
    case "running":
      return "text-info-foreground";
    case "done":
      return "text-success";
    case "failed":
      return "text-destructive";
    case "queued":
    case "waiting_dependency":
      return "text-muted-foreground";
  }
}

function statusLabel(status: MxTaskStatus, archived: boolean): string {
  if (archived) {
    return status === "failed" ? "已收尾 · 没做完" : "已收尾";
  }
  return TASK_WORDS[status];
}

function FocusTopicHoverCard({ space, topic }: { space: MxSpace; topic: FocusTopicEntry }) {
  const isMultiTask = topic.tasks.length > 1;
  const task = topic.primaryTask;
  const doer = assistantOf(space, task.doerId);
  const requester = assistantOf(space, task.requesterId);
  const brief = task.brief.trim();
  const result = task.result?.trim() ?? "";
  const blockedReason =
    topic.tasks.find((item) => item.blockedReason?.trim())?.blockedReason?.trim() ?? "";
  const durationLabel =
    topic.endedAt !== undefined && topic.endedAt >= topic.startedAt
      ? `耗时 ${tookText(topic.endedAt - topic.startedAt)}`
      : (topic.status === "running" || topic.status === "waiting") && space.now > topic.startedAt
        ? `已运行 ${elapsedText(space.now - topic.startedAt)}`
        : null;
  const startedLabel = topic.startedAt > 0 ? listTime(topic.startedAt, space.now) : null;

  return (
    <div className="flex min-w-56 max-w-80 flex-col gap-2 px-1 py-1.5 text-left">
      <div className="text-xs leading-snug font-medium break-words text-foreground">
        {topic.title}
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground">
        {!isMultiTask && (
          <>
            <span className="inline-flex items-center gap-1 text-foreground/85">
              <AssistantFace assistant={doer} size={13} />
              <span>{doer?.name ?? task.doerId}</span>
            </span>
            <span aria-hidden>·</span>
          </>
        )}
        <span className={cn("font-medium", statusToneClass(topic.status, topic.archived))}>
          {statusLabel(topic.status, topic.archived)}
        </span>
        {startedLabel !== null && (
          <>
            <span aria-hidden>·</span>
            <span className="tabular-nums">{startedLabel}</span>
          </>
        )}
        {durationLabel !== null && (
          <>
            <span aria-hidden>·</span>
            <span className="tabular-nums">{durationLabel}</span>
          </>
        )}
      </div>

      {isMultiTask ? (
        <div className="flex flex-col gap-1">
          {topic.tasks.map((item) => {
            const itemDoer = assistantOf(space, item.doerId);
            return (
              <div key={item.id} className="flex items-center gap-1.5 text-xs leading-snug">
                <span className="inline-flex shrink-0 items-center">
                  <AssistantFace assistant={itemDoer} size={13} />
                </span>
                <span className="min-w-0 flex-1 truncate text-foreground/85">{item.title}</span>
                <span
                  className={cn(
                    "shrink-0 text-2xs font-medium",
                    statusToneClass(item.status, item.archived === true),
                  )}
                >
                  {statusLabel(item.status, item.archived === true)}
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <>
          {task.step !== undefined && (task.status === "running" || task.status === "waiting") && (
            <div className="text-xs leading-snug text-foreground/85">
              <span className="tabular-nums text-muted-foreground">
                第 {task.step.index}/{task.step.total} 步 ·{" "}
              </span>
              <span>{task.step.label}</span>
            </div>
          )}

          {brief !== "" && (
            <div className="flex flex-col gap-0.5">
              <span className="text-2xs font-medium text-muted-foreground/80">任务说明</span>
              <p className="line-clamp-3 text-xs leading-snug whitespace-pre-wrap break-words text-muted-foreground">
                {brief}
              </p>
            </div>
          )}
        </>
      )}

      {blockedReason !== "" && (
        <div className="line-clamp-3 text-xs leading-snug break-words text-warning">
          {blockedReason}
        </div>
      )}

      {result !== "" && (
        <div className="flex flex-col gap-0.5">
          <span className="text-2xs font-medium text-muted-foreground/80">
            {task.status === "failed" ? "失败说明" : "处理结果"}
          </span>
          <p className="line-clamp-3 text-xs leading-snug whitespace-pre-wrap break-words text-foreground/85">
            {result}
          </p>
        </div>
      )}

      {!isMultiTask && requester !== undefined && requester.id !== task.doerId && (
        <div className="text-2xs text-muted-foreground/80">由 {requester.name} 交办</div>
      )}
    </div>
  );
}

function FocusChoiceHoverCard({ space, msg }: { space: MxSpace; msg: MxMessage }) {
  const author = assistantOf(space, msg.by);
  const title = msg.choice?.title || "等待你选择";
  const body = oneLine(msg.text);
  const options = msg.choice?.options ?? [];
  const visibleOptions = options.slice(0, 4);
  const extraOptionCount = options.length - visibleOptions.length;

  return (
    <div className="flex min-w-56 max-w-80 flex-col gap-2 px-1 py-1.5 text-left">
      <div className="text-xs leading-snug font-medium break-words text-foreground">{title}</div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground">
        <span className="inline-flex items-center gap-1 text-foreground/85">
          <AssistantFace assistant={author} size={13} />
          <span>{author?.name ?? msg.by}</span>
        </span>
        <span aria-hidden>·</span>
        <span className="font-medium text-warning">等你选择</span>
        {msg.at > 0 && (
          <>
            <span aria-hidden>·</span>
            <span className="tabular-nums">{listTime(msg.at, space.now)}</span>
          </>
        )}
      </div>
      {body !== "" && body !== title && (
        <p className="line-clamp-2 text-xs leading-snug break-words text-muted-foreground">
          {body}
        </p>
      )}
      {visibleOptions.length > 0 && (
        <div className="flex flex-col gap-1">
          {visibleOptions.map((option) => (
            <div key={option.label} className="truncate text-xs text-foreground/85">
              · {option.label}
            </div>
          ))}
          {extraOptionCount > 0 && (
            <div className="text-2xs text-muted-foreground">还有 {extraOptionCount} 个选项</div>
          )}
        </div>
      )}
    </div>
  );
}

function FocusScheduledHoverCard({ space, entry }: { space: MxSpace; entry: FocusScheduledEntry }) {
  const assistant = assistantOf(space, entry.assistantId);
  const statusText = entry.running
    ? "进行中"
    : !entry.enabled
      ? "已暂停"
      : entry.failed
        ? "上次失败"
        : "已启用";
  const statusTone = entry.running
    ? "text-info-foreground"
    : !entry.enabled
      ? "text-muted-foreground"
      : entry.failed
        ? "text-destructive"
        : "text-success";
  const prompt = entry.prompt.trim();
  const summary = entry.summary?.trim() ?? "";

  return (
    <div className="flex min-w-56 max-w-80 flex-col gap-2 px-1 py-1.5 text-left">
      <div className="text-xs leading-snug font-medium break-words text-foreground">
        {entry.title}
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground">
        {assistant !== undefined && (
          <>
            <span className="inline-flex items-center gap-1 text-foreground/85">
              <AssistantFace assistant={assistant} size={13} />
              <span>{assistant.name}</span>
            </span>
            <span aria-hidden>·</span>
          </>
        )}
        <span className={cn("font-medium", statusTone)}>{statusText}</span>
        <span aria-hidden>·</span>
        <span>{entry.scheduleLabel}</span>
      </div>

      {(entry.targetLabel !== undefined || (entry.tags !== undefined && entry.tags.length > 0)) && (
        <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
          {entry.targetLabel !== undefined && <span>→ {entry.targetLabel}</span>}
          {entry.tags?.map((tag) => (
            <span key={tag}>· {tag}</span>
          ))}
        </div>
      )}

      {prompt !== "" && (
        <p className="line-clamp-3 text-xs leading-snug break-words text-muted-foreground">
          {prompt}
        </p>
      )}

      {summary !== "" && (
        <p
          className={cn(
            "line-clamp-2 text-2xs leading-snug break-words",
            entry.failed ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {summary}
        </p>
      )}
    </div>
  );
}

export function ConversationFocusCard(props: ConversationFocusCardProps) {
  const {
    space,
    waitingTopics,
    unansweredChoices,
    runningTopics,
    queuedTopics,
    snoozedTopics = [],
    completedTopics,
    settledTopics,
    scheduledEntries = [],
    mode,
    actions,
    onFocusMessage,
    onDismissPopover,
    onOpenInbox,
    onOpenScheduled,
    onRunScheduledNow,
    onToggleScheduledEnabled,
    timelineOpen = false,
    mediaOpen = false,
    noticeOpen = false,
    hasNotice = false,
    onToggleTimeline,
    onToggleMedia,
    onToggleNotice,
  } = props;
  const hasActiveInboxItems =
    waitingTopics.length > 0 ||
    unansweredChoices.length > 0 ||
    runningTopics.length > 0 ||
    queuedTopics.length > 0;
  const [inboxExpanded, setInboxExpanded] = useState(
    hasActiveInboxItems ||
      snoozedTopics.length > 0 ||
      completedTopics.length > 0 ||
      settledTopics.length > 0,
  );
  const [scheduledExpanded, setScheduledExpanded] = useState(true);

  const allInboxItems: InboxPreviewItem[] = [
    ...runningTopics.map((entry) => ({
      kind: "running" as const,
      entry,
      sortAt: entry.latestAt,
      sortSeq: entry.recordSeq,
    })),
    ...waitingTopics.map((entry) => ({
      kind: "waiting" as const,
      entry,
      sortAt: entry.latestAt,
      sortSeq: entry.recordSeq,
    })),
    ...unansweredChoices.map((msg) => ({
      kind: "choice" as const,
      msg,
      sortAt: msg.at,
      sortSeq: msg.seq,
    })),
    ...queuedTopics.map((entry) => ({
      kind: "queued" as const,
      entry,
      sortAt: entry.latestAt,
      sortSeq: entry.recordSeq,
    })),
    ...snoozedTopics.map((entry) => ({
      kind: "snoozed" as const,
      entry,
      sortAt: entry.latestAt,
      sortSeq: entry.recordSeq,
    })),
    ...completedTopics.map((entry) => ({
      kind: "done" as const,
      entry,
      sortAt: entry.latestAt,
      sortSeq: entry.recordSeq,
    })),
    ...settledTopics.map((entry) => ({
      kind: "done" as const,
      entry,
      sortAt: entry.latestAt,
      sortSeq: entry.recordSeq,
    })),
  ].toSorted((left, right) => {
    const leftRunning = left.kind === "running";
    const rightRunning = right.kind === "running";
    if (leftRunning !== rightRunning) return leftRunning ? -1 : 1;
    return right.sortAt - left.sortAt || right.sortSeq - left.sortSeq;
  });
  const visibleInboxItems = allInboxItems.slice(0, MAX_INBOX_PREVIEW_ITEMS);
  const hasInboxItems = visibleInboxItems.length > 0;
  const activeInboxCount =
    waitingTopics.length + unansweredChoices.length + runningTopics.length + queuedTopics.length;
  const archivedInboxCount = completedTopics.length + snoozedTopics.length + settledTopics.length;
  const inboxMetaParts: string[] = [];
  if (!inboxExpanded) {
    if (activeInboxCount > 0) {
      inboxMetaParts.push(`${activeInboxCount} 待办`);
    } else if (archivedInboxCount === 0) {
      inboxMetaParts.push("无待办");
    }
  }
  if (archivedInboxCount > 0) {
    inboxMetaParts.push(`${archivedInboxCount} 归档`);
  }
  const inboxMeta = inboxMetaParts.length > 0 ? inboxMetaParts.join(" · ") : null;
  const hasScheduled = scheduledEntries.length > 0;
  const hasDrawerActions = onToggleTimeline !== undefined || onToggleMedia !== undefined;

  const openTopic = (entry: FocusTopicEntry) => {
    if (mode === "popover") onDismissPopover?.();
    actions.openThread(entry.roomId, entry.recordSeq);
  };

  const openInbox = () => {
    if (mode === "popover") onDismissPopover?.();
    if (onOpenInbox !== undefined) {
      onOpenInbox();
    } else if (actions.openInbox !== undefined) {
      actions.openInbox({ scope: "room" });
    } else {
      actions.openTasks();
    }
  };

  const openScheduled = (entry: FocusScheduledEntry) => {
    if (mode === "popover") onDismissPopover?.();
    onOpenScheduled?.(entry);
  };

  const jumpToMessage = (seq: number) => {
    if (mode === "popover") onDismissPopover?.();
    onFocusMessage?.(seq);
  };

  const triggerDrawer = (toggle: () => void) => {
    if (mode === "popover") onDismissPopover?.();
    toggle();
  };

  return (
    <aside
      className={cn(
        "mx-focus-card dropdown-glass isolate contain-paint grid max-h-full grid-rows-[minmax(0,1fr)] overflow-hidden rounded-2xl",
        mode === "popover" &&
          "max-h-[min(calc(100dvh-6.5rem),calc(var(--available-height,100dvh)-1rem))]",
      )}
      data-mode={mode}
      aria-label="对话事项"
    >
      <ScrollArea scrollFade className="min-h-0">
        <div>
          <div className="mx-fc-sec">
            <div className="mx-fc-split-head">
              <button
                type="button"
                className="mx-fc-split-main"
                data-inbox-drawer-jump=""
                onClick={openInbox}
              >
                <span className="mx-fc-icon">
                  <InboxIcon className="size-4" />
                </span>
                <span className="mx-fc-label font-medium">收件箱</span>
                {inboxMeta !== null && <span className="mx-fc-meta">{inboxMeta}</span>}
              </button>
              <span className="mx-fc-split-sep" aria-hidden="true" />
              <button
                type="button"
                className="mx-fc-split-toggle"
                data-inbox-collapse-toggle=""
                aria-expanded={inboxExpanded}
                aria-label={inboxExpanded ? "收起收件箱" : "展开收件箱"}
                onClick={() => setInboxExpanded((expanded) => !expanded)}
              >
                <ChevronRightIcon
                  className="size-4 mx-fc-chevron"
                  data-open={inboxExpanded || undefined}
                />
              </button>
            </div>

            {inboxExpanded &&
              (hasInboxItems ? (
                <div className="mx-fc-sub-list">
                  {visibleInboxItems.map((item) => {
                    if (item.kind === "running") {
                      const { entry } = item;
                      const meta = entry.primaryTask.step
                        ? `${entry.primaryTask.step.index}/${entry.primaryTask.step.total}`
                        : "进行中";
                      return (
                        <ThreadHoverCardTrigger
                          key={entry.key}
                          side="left"
                          align="start"
                          sideOffset={8}
                          delay={HOVER_CARD_OPEN_DELAY_MS}
                          card={<FocusTopicHoverCard space={space} topic={entry} />}
                          render={
                            <button
                              type="button"
                              className="mx-fc-row mx-fc-sub-row"
                              onClick={() => openTopic(entry)}
                            />
                          }
                        >
                          <span className="mx-fc-icon">
                            <MessagesSquareIcon className="size-3.5" aria-hidden="true" />
                            <span className="mx-fc-dot" data-tone="run" />
                          </span>
                          <span className="mx-fc-label">{entry.title}</span>
                          <span className="mx-fc-meta" data-tone="run">
                            {meta}
                          </span>
                        </ThreadHoverCardTrigger>
                      );
                    }

                    if (item.kind === "waiting") {
                      const { entry } = item;
                      return (
                        <ThreadHoverCardTrigger
                          key={entry.key}
                          side="left"
                          align="start"
                          sideOffset={8}
                          delay={HOVER_CARD_OPEN_DELAY_MS}
                          card={<FocusTopicHoverCard space={space} topic={entry} />}
                          render={<div className="mx-fc-row-wrap mx-fc-sub-row-wrap" />}
                        >
                          <button
                            type="button"
                            className="mx-fc-row-main mx-fc-sub-row"
                            onClick={() => openTopic(entry)}
                          >
                            <span className="mx-fc-icon">
                              <MessagesSquareIcon className="size-3.5" aria-hidden="true" />
                              <span className="mx-fc-dot" data-tone="warn" />
                            </span>
                            <span className="mx-fc-label">{entry.title}</span>
                          </button>
                          <button
                            type="button"
                            className="mx-fc-action"
                            data-tone="warn"
                            onClick={() => openTopic(entry)}
                          >
                            需要你
                          </button>
                        </ThreadHoverCardTrigger>
                      );
                    }

                    if (item.kind === "choice") {
                      const { msg } = item;
                      const author = assistantOf(space, msg.by);
                      const title = msg.choice?.title || "等待你选择";
                      return (
                        <ThreadHoverCardTrigger
                          key={`choice-${msg.seq}`}
                          side="left"
                          align="start"
                          sideOffset={8}
                          delay={HOVER_CARD_OPEN_DELAY_MS}
                          card={<FocusChoiceHoverCard space={space} msg={msg} />}
                          render={<div className="mx-fc-row-wrap mx-fc-sub-row-wrap" />}
                        >
                          <button
                            type="button"
                            className="mx-fc-row-main mx-fc-sub-row"
                            onClick={() => jumpToMessage(msg.seq)}
                          >
                            <span className="mx-fc-face">
                              <AssistantFace assistant={author} size={16} />
                              <span className="mx-fc-dot" data-tone="warn" />
                            </span>
                            <span className="mx-fc-label">{title}</span>
                          </button>
                          <button
                            type="button"
                            className="mx-fc-action"
                            data-tone="warn"
                            onClick={() => jumpToMessage(msg.seq)}
                          >
                            需要你
                          </button>
                        </ThreadHoverCardTrigger>
                      );
                    }

                    if (item.kind === "queued") {
                      const { entry } = item;
                      return (
                        <ThreadHoverCardTrigger
                          key={entry.key}
                          side="left"
                          align="start"
                          sideOffset={8}
                          delay={HOVER_CARD_OPEN_DELAY_MS}
                          card={<FocusTopicHoverCard space={space} topic={entry} />}
                          render={
                            <button
                              type="button"
                              className="mx-fc-row mx-fc-sub-row"
                              onClick={() => openTopic(entry)}
                            />
                          }
                        >
                          <span className="mx-fc-icon">
                            <MessagesSquareIcon className="size-3.5" aria-hidden="true" />
                          </span>
                          <span className="mx-fc-label" data-muted="">
                            {entry.title}
                          </span>
                          <span className="mx-fc-meta">
                            {entry.status === "waiting_dependency" ? "等待前置" : "排队中"}
                          </span>
                        </ThreadHoverCardTrigger>
                      );
                    }

                    if (item.kind === "snoozed") {
                      const { entry } = item;
                      return (
                        <ThreadHoverCardTrigger
                          key={entry.key}
                          side="left"
                          align="start"
                          sideOffset={8}
                          delay={HOVER_CARD_OPEN_DELAY_MS}
                          card={<FocusTopicHoverCard space={space} topic={entry} />}
                          render={
                            <button
                              type="button"
                              className="mx-fc-row mx-fc-sub-row"
                              onClick={() => openTopic(entry)}
                            />
                          }
                        >
                          <span className="mx-fc-icon">
                            <ClockIcon className="size-3.5" aria-hidden="true" />
                          </span>
                          <span className="mx-fc-label" data-muted="">
                            {entry.title}
                          </span>
                          <span className="mx-fc-meta">已延后</span>
                        </ThreadHoverCardTrigger>
                      );
                    }

                    const { entry } = item;
                    const doneLabel = entry.status === "failed" ? "失败" : "已完成";
                    return (
                      <ThreadHoverCardTrigger
                        key={entry.key}
                        side="left"
                        align="start"
                        sideOffset={8}
                        delay={HOVER_CARD_OPEN_DELAY_MS}
                        card={<FocusTopicHoverCard space={space} topic={entry} />}
                        render={
                          <button
                            type="button"
                            className="mx-fc-row mx-fc-sub-row"
                            onClick={() => openTopic(entry)}
                          />
                        }
                      >
                        <span
                          className="mx-fc-icon"
                          data-tone={entry.status === "done" ? "ok" : "muted"}
                        >
                          {entry.status === "done" ? (
                            <CheckIcon className="size-3.5" aria-hidden="true" />
                          ) : (
                            <MessagesSquareIcon className="size-3.5" aria-hidden="true" />
                          )}
                        </span>
                        <span className="mx-fc-label" data-muted="">
                          {entry.title}
                        </span>
                        <span className="mx-fc-meta">{doneLabel}</span>
                      </ThreadHoverCardTrigger>
                    );
                  })}

                  <button
                    type="button"
                    className="mx-fc-row mx-fc-sub-row"
                    data-inbox-more=""
                    aria-label="更多"
                    onClick={openInbox}
                  >
                    <span className="mx-fc-more-dots" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </span>
                  </button>
                </div>
              ) : (
                <div className="mx-fc-sub-list">
                  <div className="mx-fc-row mx-fc-sub-row" data-static="">
                    <span className="mx-fc-icon" data-tone="ok">
                      <CheckIcon className="size-3.5" />
                    </span>
                    <span className="mx-fc-label" data-muted="">
                      当前无待办
                    </span>
                  </div>
                </div>
              ))}
          </div>

          {hasScheduled && (
            <div className="mx-fc-sec">
              <button
                type="button"
                className="mx-fc-row"
                aria-expanded={scheduledExpanded}
                onClick={() => setScheduledExpanded((expanded) => !expanded)}
              >
                <span className="mx-fc-icon">
                  <CalendarClockIcon className="size-4" />
                </span>
                <span className="mx-fc-label" data-muted="">
                  定时任务
                </span>
                <span className="mx-fc-meta">
                  <span>{scheduledEntries.length}</span>
                  <ChevronRightIcon
                    className="size-4 mx-fc-chevron"
                    data-open={scheduledExpanded || undefined}
                  />
                </span>
              </button>

              {scheduledExpanded && (
                <div className="mx-fc-sub-list">
                  {scheduledEntries.map((entry) => {
                    const hasHoverActions =
                      (onRunScheduledNow !== undefined && entry.canRunNow) ||
                      onToggleScheduledEnabled !== undefined;
                    const statusTone = entry.running
                      ? "run"
                      : entry.failed && entry.enabled
                        ? "err"
                        : undefined;
                    const statusText = entry.running
                      ? "进行中"
                      : !entry.enabled
                        ? "已暂停"
                        : entry.failed
                          ? "上次失败"
                          : entry.compactScheduleLabel;
                    return (
                      <ThreadHoverCardTrigger
                        key={entry.key}
                        side="left"
                        align="start"
                        sideOffset={8}
                        delay={HOVER_CARD_OPEN_DELAY_MS}
                        card={<FocusScheduledHoverCard space={space} entry={entry} />}
                        render={
                          <div
                            className="mx-fc-row-wrap mx-fc-sub-row-wrap"
                            data-no-hover-acts={!hasHoverActions || undefined}
                          />
                        }
                      >
                        <button
                          type="button"
                          className="mx-fc-row-main mx-fc-sub-row"
                          onClick={() => openScheduled(entry)}
                        >
                          <span className="mx-fc-icon">
                            <ClockIcon className="size-3.5" aria-hidden="true" />
                            {entry.running && <span className="mx-fc-dot" data-tone="run" />}
                          </span>
                          <span className="mx-fc-label" data-muted={!entry.enabled || undefined}>
                            {entry.title}
                          </span>
                        </button>
                        <span className="mx-fc-status-slot">
                          <span className="mx-fc-status" data-tone={statusTone}>
                            {statusText}
                          </span>
                          {hasHoverActions && (
                            <span className="mx-fc-hover-acts">
                              {onRunScheduledNow !== undefined && entry.canRunNow && (
                                <SharedTooltipTrigger
                                  side="top"
                                  label="立即运行"
                                  render={
                                    <button
                                      type="button"
                                      className="mx-fc-hover-btn mx-fc-hover-btn-icon"
                                      aria-label={`立即运行 ${entry.title}`}
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        onRunScheduledNow(entry);
                                      }}
                                    >
                                      <PlayIcon className="size-3" aria-hidden="true" />
                                    </button>
                                  }
                                />
                              )}
                              {onToggleScheduledEnabled !== undefined && (
                                <SharedTooltipTrigger
                                  side="top"
                                  label={entry.enabled ? "暂停" : "启用"}
                                  render={
                                    <button
                                      type="button"
                                      className="mx-fc-hover-btn mx-fc-hover-btn-icon"
                                      aria-label={`${entry.enabled ? "暂停" : "启用"} ${entry.title}`}
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        onToggleScheduledEnabled(entry, !entry.enabled);
                                      }}
                                    >
                                      {entry.enabled ? (
                                        <PauseIcon className="size-3" aria-hidden="true" />
                                      ) : (
                                        <PowerIcon className="size-3" aria-hidden="true" />
                                      )}
                                    </button>
                                  }
                                />
                              )}
                            </span>
                          )}
                        </span>
                      </ThreadHoverCardTrigger>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {hasDrawerActions && (
            <div className="mx-fc-sec">
              {onToggleTimeline !== undefined && (
                <button
                  type="button"
                  className="mx-fc-row"
                  aria-pressed={timelineOpen}
                  data-active={timelineOpen || undefined}
                  data-timeline-drawer-toggle=""
                  onClick={() => triggerDrawer(onToggleTimeline)}
                >
                  <span className="mx-fc-icon">
                    <GitBranchIcon className="size-4" />
                  </span>
                  <span className="mx-fc-label" data-muted="">
                    话题脉络
                  </span>
                  <span className="mx-fc-meta">
                    <ChevronRightIcon className="size-4 mx-fc-chevron" />
                  </span>
                </button>
              )}

              {onToggleMedia !== undefined && (
                <button
                  type="button"
                  className="mx-fc-row"
                  aria-pressed={mediaOpen}
                  data-active={mediaOpen || undefined}
                  data-media-drawer-toggle=""
                  onClick={() => triggerDrawer(onToggleMedia)}
                >
                  <span className="mx-fc-icon">
                    <FolderOpenIcon className="size-4" />
                  </span>
                  <span className="mx-fc-label" data-muted="">
                    图片、文件和链接
                  </span>
                  <span className="mx-fc-meta">
                    <ChevronRightIcon className="size-4 mx-fc-chevron" />
                  </span>
                </button>
              )}
            </div>
          )}

          {onToggleNotice !== undefined && (
            <div className="mx-fc-sec">
              <button
                type="button"
                className="mx-fc-row"
                aria-pressed={noticeOpen}
                data-active={noticeOpen || undefined}
                data-notice-drawer-toggle=""
                onClick={() => triggerDrawer(onToggleNotice)}
              >
                <span className="mx-fc-icon">
                  <MegaphoneIcon className="size-4" />
                </span>
                <span className="mx-fc-label" data-muted={!hasNotice || undefined}>
                  群公告
                </span>
                <span className="mx-fc-meta">
                  <span>{hasNotice ? "已设置" : "未设置"}</span>
                  <ChevronRightIcon className="size-4 mx-fc-chevron" />
                </span>
              </button>
            </div>
          )}
        </div>
      </ScrollArea>
    </aside>
  );
}
