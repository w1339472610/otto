import {
  ArchiveIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleIcon,
  FileTextIcon,
  FolderOpenIcon,
  GitBranchIcon,
  MessagesSquareIcon,
  PinIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";
import { useState, type UIEvent } from "react";

import { cn } from "../../lib/utils";
import { ThreadHoverCardTrigger } from "../ThreadHoverCard";
import { ScrollArea } from "../ui/scroll-area";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { AssistantFace } from "./Faces";
import {
  ME,
  assistantOf,
  elapsedText,
  listTime,
  oneLine,
  TASK_WORDS,
  tookText,
  type MxActions,
  type MxMessage,
  type MxSpace,
  type MxTask,
  type MxTaskStatus,
} from "./messengerModel";
import { showUndoToast } from "./messengerUiStore";

const INITIAL_VISIBLE_COUNT = 15;
const LAZY_BATCH_SIZE = 15;
const LOAD_MORE_SCROLL_THRESHOLD_PX = 80;
const HOVER_CARD_OPEN_DELAY_MS = 150;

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
  readonly completedTopics: ReadonlyArray<FocusTopicEntry>;
  readonly settledTopics: ReadonlyArray<FocusTopicEntry>;
}

function resolveTopicStatus(tasks: ReadonlyArray<MxTask>): MxTaskStatus {
  if (tasks.some((task) => task.status === "waiting")) return "waiting";
  if (tasks.some((task) => task.status === "running")) return "running";
  if (tasks.some((task) => task.status === "queued")) return "queued";
  if (tasks.some((task) => task.status === "waiting_dependency")) return "waiting_dependency";
  if (tasks.some((task) => task.status === "failed")) return "failed";
  return "done";
}

function resolvePrimaryTask(tasks: ReadonlyArray<MxTask>, status: MxTaskStatus): MxTask {
  return (
    tasks.findLast((task) => task.status === status) ??
    tasks.findLast(
      (task) =>
        task.status === "waiting" ||
        task.status === "running" ||
        task.status === "queued" ||
        task.status === "waiting_dependency",
    ) ??
    tasks.at(-1)!
  );
}

/**
 * Groups task entries by topic (`roomId:recordSeq`) so a multi-assistant topic appears as one
 * matter row rather than one row per assistant subtask.
 */
export function groupFocusTopics(
  space: MxSpace,
  entries: ReadonlyArray<FocusTaskEntry>,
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

    const archived = tasks.every((task) => task.archived === true);
    const relevantTasks = archived ? tasks : tasks.filter((task) => task.archived !== true);
    const status = resolveTopicStatus(relevantTasks);
    const primaryTask = resolvePrimaryTask(relevantTasks, status);

    const rootMsg = space.messages.find(
      (message) => message.roomId === group.roomId && message.seq === group.recordSeq,
    );
    const rootTask = tasks.find((task) => task.parentTaskId === undefined) ?? tasks[0]!;
    const title =
      rootMsg?.task?.title.trim() ||
      rootTask.title.trim() ||
      oneLine(rootMsg?.text ?? "") ||
      `话题 #${group.recordSeq}`;

    let startedAt = tasks[0]!.startedAt;
    let latestAt = Math.max(tasks[0]!.startedAt, tasks[0]!.endedAt ?? 0);
    let allEnded = true;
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

  const waitingTopics: FocusTopicEntry[] = [];
  const runningTopics: FocusTopicEntry[] = [];
  const queuedTopics: FocusTopicEntry[] = [];
  const completedTopics: FocusTopicEntry[] = [];
  const settledTopics: FocusTopicEntry[] = [];

  for (const topic of topics) {
    if (topic.archived) {
      settledTopics.push(topic);
    } else if (topic.status === "waiting") {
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
    completedTopics,
    settledTopics,
  };
}

export interface ConversationFocusCardProps {
  readonly space: MxSpace;
  readonly waitingTopics: ReadonlyArray<FocusTopicEntry>;
  readonly unansweredChoices: ReadonlyArray<MxMessage>;
  readonly runningTopics: ReadonlyArray<FocusTopicEntry>;
  readonly queuedTopics: ReadonlyArray<FocusTopicEntry>;
  readonly completedTopics: ReadonlyArray<FocusTopicEntry>;
  readonly settledTopics: ReadonlyArray<FocusTopicEntry>;
  readonly pinnedMessages?: ReadonlyArray<MxMessage> | undefined;
  readonly userName?: string | undefined;
  readonly mode: "inline" | "popover";
  readonly actions: MxActions;
  readonly onFocusMessage?: ((seq: number) => void) | undefined;
  readonly onUnpinMessage?: ((seq: number) => void) | undefined;
  readonly onDismissPopover?: (() => void) | undefined;
  readonly timelineOpen?: boolean | undefined;
  readonly summaryOpen?: boolean | undefined;
  readonly mediaOpen?: boolean | undefined;
  readonly hasSummary?: boolean | undefined;
  readonly onToggleTimeline?: (() => void) | undefined;
  readonly onToggleSummary?: (() => void) | undefined;
  readonly onToggleMedia?: (() => void) | undefined;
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

function FocusPinnedHoverCard({
  space,
  msg,
  userName,
}: {
  space: MxSpace;
  msg: MxMessage;
  userName?: string | undefined;
}) {
  const author = msg.by === ME ? undefined : assistantOf(space, msg.by);
  const authorName = msg.by === ME ? userName || "你" : (author?.name ?? msg.by);
  const body = msg.text.trim() || "（卡片消息）";

  return (
    <div className="flex min-w-56 max-w-80 flex-col gap-2 px-1 py-1.5 text-left">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground">
        <span className="inline-flex items-center gap-1 text-foreground/85">
          {msg.by === ME ? (
            <PinIcon className="size-3 text-muted-foreground" />
          ) : (
            <AssistantFace assistant={author} size={13} />
          )}
          <span>{authorName}</span>
        </span>
        {msg.at > 0 && (
          <>
            <span aria-hidden>·</span>
            <span className="tabular-nums">{listTime(msg.at, space.now)}</span>
          </>
        )}
      </div>
      <p className="line-clamp-6 text-xs leading-snug whitespace-pre-wrap break-words text-foreground/90">
        {body}
      </p>
    </div>
  );
}

function FocusLoadMoreRow({
  remainingCount,
  onLoadMore,
}: {
  remainingCount: number;
  onLoadMore: () => void;
}) {
  return (
    <button
      type="button"
      className="mx-fc-row justify-center text-xs font-normal text-muted-foreground hover:text-foreground"
      onClick={onLoadMore}
    >
      加载更多（还有 {remainingCount} 项）
    </button>
  );
}

export function ConversationFocusCard(props: ConversationFocusCardProps) {
  const {
    space,
    waitingTopics,
    unansweredChoices,
    runningTopics,
    queuedTopics,
    completedTopics,
    settledTopics,
    pinnedMessages = [],
    userName,
    mode,
    actions,
    onFocusMessage,
    onUnpinMessage,
    onDismissPopover,
    timelineOpen = false,
    summaryOpen = false,
    mediaOpen = false,
    hasSummary = false,
    onToggleTimeline,
    onToggleSummary,
    onToggleMedia,
  } = props;
  const [pinnedExpanded, setPinnedExpanded] = useState(false);
  const [settledExpanded, setSettledExpanded] = useState(false);
  const [completedLimit, setCompletedLimit] = useState(INITIAL_VISIBLE_COUNT);
  const [pinnedLimit, setPinnedLimit] = useState(INITIAL_VISIBLE_COUNT);
  const [settledLimit, setSettledLimit] = useState(INITIAL_VISIBLE_COUNT);

  const hasOpenItems =
    waitingTopics.length > 0 ||
    unansweredChoices.length > 0 ||
    runningTopics.length > 0 ||
    queuedTopics.length > 0 ||
    completedTopics.length > 0;
  const hasPinned = pinnedMessages.length > 0;
  const hasSettled = settledTopics.length > 0;
  const hasDrawerActions =
    onToggleTimeline !== undefined || onToggleSummary !== undefined || onToggleMedia !== undefined;

  const visibleCompletedTopics = completedTopics.slice(0, completedLimit);
  const remainingCompletedCount = Math.max(
    0,
    completedTopics.length - visibleCompletedTopics.length,
  );
  const visiblePinnedMessages = pinnedMessages.slice(0, pinnedLimit);
  const remainingPinnedCount = Math.max(0, pinnedMessages.length - visiblePinnedMessages.length);
  const visibleSettledTopics = settledTopics.slice(0, settledLimit);
  const remainingSettledCount = Math.max(0, settledTopics.length - visibleSettledTopics.length);

  const loadMoreCompleted = () => {
    setCompletedLimit((current) => Math.min(completedTopics.length, current + LAZY_BATCH_SIZE));
  };

  const loadMorePinned = () => {
    setPinnedLimit((current) => Math.min(pinnedMessages.length, current + LAZY_BATCH_SIZE));
  };

  const loadMoreSettled = () => {
    setSettledLimit((current) => Math.min(settledTopics.length, current + LAZY_BATCH_SIZE));
  };

  const togglePinned = () => {
    setPinnedExpanded((expanded) => {
      if (expanded) {
        setPinnedLimit(INITIAL_VISIBLE_COUNT);
      }
      return !expanded;
    });
  };

  const toggleSettled = () => {
    setSettledExpanded((expanded) => {
      if (expanded) {
        setSettledLimit(INITIAL_VISIBLE_COUNT);
      }
      return !expanded;
    });
  };

  const handleViewportScrollCapture = (event: UIEvent<HTMLDivElement>) => {
    const target = event.target;
    if (!(target instanceof HTMLElement) || target.dataset.slot !== "scroll-area-viewport") {
      return;
    }
    const distanceToBottom = target.scrollHeight - target.scrollTop - target.clientHeight;
    if (distanceToBottom > LOAD_MORE_SCROLL_THRESHOLD_PX) return;
    if (pinnedExpanded && remainingPinnedCount > 0) {
      loadMorePinned();
    } else if (settledExpanded && remainingSettledCount > 0) {
      loadMoreSettled();
    } else if (!pinnedExpanded && !settledExpanded && remainingCompletedCount > 0) {
      loadMoreCompleted();
    }
  };

  const openTopic = (entry: FocusTopicEntry) => {
    if (mode === "popover") onDismissPopover?.();
    actions.openThread(entry.roomId, entry.recordSeq);
  };

  const jumpToMessage = (seq: number) => {
    if (mode === "popover") onDismissPopover?.();
    onFocusMessage?.(seq);
  };

  const openPinnedMessage = (msg: MxMessage) => {
    if (mode === "popover") onDismissPopover?.();
    if (msg.thread !== undefined) {
      actions.openThread(msg.roomId, msg.thread);
      return;
    }
    onFocusMessage?.(msg.seq);
  };

  const triggerDrawer = (toggle: () => void) => {
    if (mode === "popover") onDismissPopover?.();
    toggle();
  };

  const archiveTopic = (entry: FocusTopicEntry, archived: boolean) => {
    const targets = entry.tasks.filter((task) =>
      archived ? task.archived !== true : task.archived === true,
    );
    const taskIds = (targets.length > 0 ? targets : entry.tasks).map((task) => task.id);
    for (const taskId of taskIds) {
      actions.archiveTask(taskId, archived);
    }
    if (!archived) {
      showUndoToast("已恢复", () => {
        for (const taskId of taskIds) {
          actions.archiveTask(taskId, true);
        }
      });
    }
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
      <ScrollArea scrollFade className="min-h-0" onScrollCapture={handleViewportScrollCapture}>
        <div>
          <div className="mx-fc-sec">
            {hasOpenItems ? (
              <>
                {waitingTopics.map((entry) => (
                  <ThreadHoverCardTrigger
                    key={entry.key}
                    side="left"
                    align="start"
                    sideOffset={8}
                    delay={HOVER_CARD_OPEN_DELAY_MS}
                    card={<FocusTopicHoverCard space={space} topic={entry} />}
                    render={<div className="mx-fc-row-wrap" />}
                  >
                    <button
                      type="button"
                      className="mx-fc-row-main"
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
                      去处理
                    </button>
                  </ThreadHoverCardTrigger>
                ))}

                {unansweredChoices.map((msg) => {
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
                      render={<div className="mx-fc-row-wrap" />}
                    >
                      <button
                        type="button"
                        className="mx-fc-row-main"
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
                        去选择
                      </button>
                    </ThreadHoverCardTrigger>
                  );
                })}

                {runningTopics.map((entry) => {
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
                          className="mx-fc-row"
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
                })}

                {queuedTopics.map((entry) => (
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
                        className="mx-fc-row"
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
                ))}

                {visibleCompletedTopics.map((entry) => {
                  const isFailed = entry.status === "failed";
                  return (
                    <ThreadHoverCardTrigger
                      key={entry.key}
                      side="left"
                      align="start"
                      sideOffset={8}
                      delay={HOVER_CARD_OPEN_DELAY_MS}
                      card={<FocusTopicHoverCard space={space} topic={entry} />}
                      render={<div className="mx-fc-row-wrap" />}
                    >
                      <button
                        type="button"
                        className="mx-fc-row-main"
                        onClick={() => openTopic(entry)}
                      >
                        <span className="mx-fc-icon">
                          <MessagesSquareIcon className="size-3.5" aria-hidden="true" />
                        </span>
                        <span className="mx-fc-label">{entry.title}</span>
                      </button>
                      <span className="mx-fc-status-slot">
                        <span className="mx-fc-status" data-tone={isFailed ? "err" : "ok"}>
                          {isFailed ? (
                            <XIcon className="size-3" aria-hidden="true" />
                          ) : (
                            <CheckIcon className="size-3" aria-hidden="true" />
                          )}
                          <span>{isFailed ? "没做完" : "已完成"}</span>
                        </span>
                        <span className="mx-fc-hover-acts">
                          <SharedTooltipTrigger
                            side="top"
                            label="收尾"
                            render={
                              <button
                                type="button"
                                className="mx-fc-hover-btn"
                                aria-label="收尾"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  archiveTopic(entry, true);
                                }}
                              >
                                <ArchiveIcon className="size-3.5" aria-hidden="true" />
                                <span>收尾</span>
                              </button>
                            }
                          />
                        </span>
                      </span>
                    </ThreadHoverCardTrigger>
                  );
                })}

                {remainingCompletedCount > 0 && (
                  <FocusLoadMoreRow
                    remainingCount={remainingCompletedCount}
                    onLoadMore={loadMoreCompleted}
                  />
                )}
              </>
            ) : (
              <div className="mx-fc-row" data-static="">
                <span className="mx-fc-icon" data-tone={hasSettled ? "ok" : "muted"}>
                  {hasSettled ? (
                    <CheckIcon className="size-4" />
                  ) : (
                    <CircleIcon className="size-4" />
                  )}
                </span>
                <span className="mx-fc-label" data-muted="">
                  {hasSettled ? "当前无待办" : "暂无事项话题"}
                </span>
              </div>
            )}
          </div>

          {hasSettled && (
            <div className="mx-fc-sec">
              <button
                type="button"
                className="mx-fc-row"
                aria-expanded={settledExpanded}
                onClick={toggleSettled}
              >
                <span className="mx-fc-icon">
                  <ArchiveIcon className="size-4" />
                </span>
                <span className="mx-fc-label" data-muted="">
                  已收尾
                </span>
                <span className="mx-fc-meta">
                  <span>{settledTopics.length}</span>
                  <ChevronRightIcon
                    className="size-4 mx-fc-chevron"
                    data-open={settledExpanded || undefined}
                  />
                </span>
              </button>

              {settledExpanded && (
                <div className="mx-fc-sub-list">
                  {visibleSettledTopics.map((entry) => (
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
                        </span>
                        <span className="mx-fc-label">{entry.title}</span>
                      </button>
                      <span className="mx-fc-status-slot">
                        <span className="mx-fc-status">
                          {entry.status === "failed" ? "没做完" : ""}
                        </span>
                        <span className="mx-fc-hover-acts">
                          <SharedTooltipTrigger
                            side="top"
                            label="恢复"
                            render={
                              <button
                                type="button"
                                className="mx-fc-hover-btn mx-fc-hover-btn-icon"
                                aria-label="恢复"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  archiveTopic(entry, false);
                                }}
                              >
                                <RotateCcwIcon className="size-3" aria-hidden="true" />
                              </button>
                            }
                          />
                        </span>
                      </span>
                    </ThreadHoverCardTrigger>
                  ))}
                  {remainingSettledCount > 0 && (
                    <FocusLoadMoreRow
                      remainingCount={remainingSettledCount}
                      onLoadMore={loadMoreSettled}
                    />
                  )}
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

              {onToggleSummary !== undefined && (
                <button
                  type="button"
                  className="mx-fc-row"
                  aria-pressed={summaryOpen}
                  data-active={summaryOpen || undefined}
                  data-summary-drawer-toggle=""
                  onClick={() => triggerDrawer(onToggleSummary)}
                >
                  <span className="mx-fc-icon">
                    <FileTextIcon className="size-4" />
                  </span>
                  <span className="mx-fc-label" data-muted="">
                    频道总结
                  </span>
                  <span className="mx-fc-meta">
                    {hasSummary && <span className="mx-fc-meta-dot" aria-hidden="true" />}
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

          {hasPinned && (
            <div className="mx-fc-sec">
              <button
                type="button"
                className="mx-fc-row"
                aria-expanded={pinnedExpanded}
                onClick={togglePinned}
              >
                <span className="mx-fc-icon">
                  <PinIcon className="size-4" />
                </span>
                <span className="mx-fc-label" data-muted="">
                  置顶消息
                </span>
                <span className="mx-fc-meta">
                  <span>{pinnedMessages.length}</span>
                  <ChevronRightIcon
                    className="size-4 mx-fc-chevron"
                    data-open={pinnedExpanded || undefined}
                  />
                </span>
              </button>

              {pinnedExpanded && (
                <div className="mx-fc-sub-list">
                  {visiblePinnedMessages.map((msg) => {
                    const author = msg.by === ME ? undefined : assistantOf(space, msg.by);
                    const authorName = msg.by === ME ? userName || "你" : (author?.name ?? msg.by);
                    const preview = oneLine(msg.text) || "（卡片消息）";
                    return (
                      <ThreadHoverCardTrigger
                        key={`pin-${msg.seq}`}
                        side="left"
                        align="start"
                        sideOffset={8}
                        delay={HOVER_CARD_OPEN_DELAY_MS}
                        card={<FocusPinnedHoverCard space={space} msg={msg} userName={userName} />}
                        render={<div className="mx-fc-row-wrap mx-fc-sub-row-wrap" />}
                      >
                        <button
                          type="button"
                          className="mx-fc-row-main mx-fc-sub-row"
                          onClick={() => openPinnedMessage(msg)}
                        >
                          {msg.by === ME ? (
                            <span className="mx-fc-icon">
                              <PinIcon className="size-3.5" />
                            </span>
                          ) : (
                            <span className="mx-fc-face">
                              <AssistantFace assistant={author} size={16} />
                            </span>
                          )}
                          <span className="mx-fc-label">{preview}</span>
                        </button>
                        <span className="mx-fc-status-slot">
                          <span className="mx-fc-status">{authorName}</span>
                          {onUnpinMessage !== undefined && (
                            <span className="mx-fc-hover-acts">
                              <SharedTooltipTrigger
                                side="top"
                                label="取消置顶"
                                render={
                                  <button
                                    type="button"
                                    className="mx-fc-hover-btn mx-fc-hover-btn-icon"
                                    aria-label="取消置顶"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      onUnpinMessage(msg.seq);
                                    }}
                                  >
                                    <XIcon className="size-3" aria-hidden="true" />
                                  </button>
                                }
                              />
                            </span>
                          )}
                        </span>
                      </ThreadHoverCardTrigger>
                    );
                  })}
                  {remainingPinnedCount > 0 && (
                    <FocusLoadMoreRow
                      remainingCount={remainingPinnedCount}
                      onLoadMore={loadMorePinned}
                    />
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </ScrollArea>
    </aside>
  );
}
