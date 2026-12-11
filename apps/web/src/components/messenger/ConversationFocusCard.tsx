import {
  ArchiveIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleIcon,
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

export interface ConversationFocusCardProps {
  readonly space: MxSpace;
  readonly waitingTasks: ReadonlyArray<FocusTaskEntry>;
  readonly unansweredChoices: ReadonlyArray<MxMessage>;
  readonly runningTasks: ReadonlyArray<FocusTaskEntry>;
  readonly queuedTasks: ReadonlyArray<FocusTaskEntry>;
  readonly completedTasks: ReadonlyArray<FocusTaskEntry>;
  readonly settledTasks: ReadonlyArray<FocusTaskEntry>;
  readonly pinnedMessages?: ReadonlyArray<MxMessage> | undefined;
  readonly userName?: string | undefined;
  readonly mode: "inline" | "popover";
  readonly actions: MxActions;
  readonly onFocusMessage?: ((seq: number) => void) | undefined;
  readonly onUnpinMessage?: ((seq: number) => void) | undefined;
  readonly onDismissPopover?: (() => void) | undefined;
}

function taskStatusToneClass(task: MxTask): string {
  if (task.archived === true) {
    return task.status === "failed" ? "text-destructive" : "text-muted-foreground";
  }
  switch (task.status) {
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

function taskStatusLabel(task: MxTask): string {
  if (task.archived === true) {
    return task.status === "failed" ? "已收尾 · 没做完" : "已收尾";
  }
  return TASK_WORDS[task.status];
}

function FocusTaskHoverCard({ space, task }: { space: MxSpace; task: MxTask }) {
  const doer = assistantOf(space, task.doerId);
  const requester = assistantOf(space, task.requesterId);
  const brief = task.brief.trim();
  const result = task.result?.trim() ?? "";
  const blockedReason = task.blockedReason?.trim() ?? "";
  const durationLabel =
    task.endedAt !== undefined && task.endedAt >= task.startedAt
      ? `耗时 ${tookText(task.endedAt - task.startedAt)}`
      : (task.status === "running" || task.status === "waiting") && space.now > task.startedAt
        ? `已运行 ${elapsedText(space.now - task.startedAt)}`
        : null;
  const startedLabel = task.startedAt > 0 ? listTime(task.startedAt, space.now) : null;

  return (
    <div className="flex min-w-56 max-w-80 flex-col gap-2 px-1 py-1.5 text-left">
      <div className="text-xs leading-snug font-medium break-words text-foreground">
        {task.title}
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground">
        <span className="inline-flex items-center gap-1 text-foreground/85">
          <AssistantFace assistant={doer} size={13} />
          <span>{doer?.name ?? task.doerId}</span>
        </span>
        <span aria-hidden>·</span>
        <span className={cn("font-medium", taskStatusToneClass(task))}>
          {taskStatusLabel(task)}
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

      {task.step !== undefined && (task.status === "running" || task.status === "waiting") && (
        <div className="text-xs leading-snug text-foreground/85">
          <span className="tabular-nums text-muted-foreground">
            第 {task.step.index}/{task.step.total} 步 ·{" "}
          </span>
          <span>{task.step.label}</span>
        </div>
      )}

      {blockedReason !== "" && (
        <div className="line-clamp-3 text-xs leading-snug break-words text-warning">
          {blockedReason}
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

      {requester !== undefined && requester.id !== task.doerId && (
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
    waitingTasks,
    unansweredChoices,
    runningTasks,
    queuedTasks,
    completedTasks,
    settledTasks,
    pinnedMessages = [],
    userName,
    mode,
    actions,
    onFocusMessage,
    onUnpinMessage,
    onDismissPopover,
  } = props;
  const [pinnedExpanded, setPinnedExpanded] = useState(false);
  const [settledExpanded, setSettledExpanded] = useState(false);
  const [completedLimit, setCompletedLimit] = useState(INITIAL_VISIBLE_COUNT);
  const [pinnedLimit, setPinnedLimit] = useState(INITIAL_VISIBLE_COUNT);
  const [settledLimit, setSettledLimit] = useState(INITIAL_VISIBLE_COUNT);

  const hasOpenItems =
    waitingTasks.length > 0 ||
    unansweredChoices.length > 0 ||
    runningTasks.length > 0 ||
    queuedTasks.length > 0 ||
    completedTasks.length > 0;
  const hasPinned = pinnedMessages.length > 0;
  const hasSettled = settledTasks.length > 0;

  const visibleCompletedTasks = completedTasks.slice(0, completedLimit);
  const remainingCompletedCount = Math.max(0, completedTasks.length - visibleCompletedTasks.length);
  const visiblePinnedMessages = pinnedMessages.slice(0, pinnedLimit);
  const remainingPinnedCount = Math.max(0, pinnedMessages.length - visiblePinnedMessages.length);
  const visibleSettledTasks = settledTasks.slice(0, settledLimit);
  const remainingSettledCount = Math.max(0, settledTasks.length - visibleSettledTasks.length);

  const loadMoreCompleted = () => {
    setCompletedLimit((current) => Math.min(completedTasks.length, current + LAZY_BATCH_SIZE));
  };

  const loadMorePinned = () => {
    setPinnedLimit((current) => Math.min(pinnedMessages.length, current + LAZY_BATCH_SIZE));
  };

  const loadMoreSettled = () => {
    setSettledLimit((current) => Math.min(settledTasks.length, current + LAZY_BATCH_SIZE));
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
    if (settledExpanded && remainingSettledCount > 0) {
      loadMoreSettled();
    } else if (pinnedExpanded && remainingPinnedCount > 0) {
      loadMorePinned();
    } else if (!settledExpanded && !pinnedExpanded && remainingCompletedCount > 0) {
      loadMoreCompleted();
    }
  };

  const openTask = (entry: FocusTaskEntry) => {
    if (mode === "popover") onDismissPopover?.();
    actions.openThread(entry.task.roomId, entry.recordSeq);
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

  const archiveTask = (taskId: string, archived: boolean) => {
    actions.archiveTask(taskId, archived);
    if (!archived) {
      showUndoToast("已恢复", () => {
        actions.archiveTask(taskId, true);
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
                {waitingTasks.map((entry) => {
                  const doer = assistantOf(space, entry.task.doerId);
                  return (
                    <ThreadHoverCardTrigger
                      key={entry.task.id}
                      side="left"
                      align="start"
                      sideOffset={8}
                      delay={HOVER_CARD_OPEN_DELAY_MS}
                      card={<FocusTaskHoverCard space={space} task={entry.task} />}
                      render={<div className="mx-fc-row-wrap" />}
                    >
                      <button
                        type="button"
                        className="mx-fc-row-main"
                        onClick={() => openTask(entry)}
                      >
                        <span className="mx-fc-face">
                          <AssistantFace assistant={doer} size={16} />
                          <span className="mx-fc-dot" data-tone="warn" />
                        </span>
                        <span className="mx-fc-label">{entry.task.title}</span>
                      </button>
                      <button
                        type="button"
                        className="mx-fc-action"
                        data-tone="warn"
                        onClick={() => openTask(entry)}
                      >
                        去处理
                      </button>
                    </ThreadHoverCardTrigger>
                  );
                })}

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

                {runningTasks.map((entry) => {
                  const doer = assistantOf(space, entry.task.doerId);
                  const meta = entry.task.step
                    ? `${entry.task.step.index}/${entry.task.step.total}`
                    : "进行中";
                  return (
                    <ThreadHoverCardTrigger
                      key={entry.task.id}
                      side="left"
                      align="start"
                      sideOffset={8}
                      delay={HOVER_CARD_OPEN_DELAY_MS}
                      card={<FocusTaskHoverCard space={space} task={entry.task} />}
                      render={
                        <button
                          type="button"
                          className="mx-fc-row"
                          onClick={() => openTask(entry)}
                        />
                      }
                    >
                      <span className="mx-fc-face">
                        <AssistantFace assistant={doer} size={16} working />
                        <span className="mx-fc-dot" data-tone="run" />
                      </span>
                      <span className="mx-fc-label">{entry.task.title}</span>
                      <span className="mx-fc-meta" data-tone="run">
                        {meta}
                      </span>
                    </ThreadHoverCardTrigger>
                  );
                })}

                {queuedTasks.map((entry) => {
                  const doer = assistantOf(space, entry.task.doerId);
                  return (
                    <ThreadHoverCardTrigger
                      key={entry.task.id}
                      side="left"
                      align="start"
                      sideOffset={8}
                      delay={HOVER_CARD_OPEN_DELAY_MS}
                      card={<FocusTaskHoverCard space={space} task={entry.task} />}
                      render={
                        <button
                          type="button"
                          className="mx-fc-row"
                          onClick={() => openTask(entry)}
                        />
                      }
                    >
                      <span className="mx-fc-face">
                        <AssistantFace assistant={doer} size={16} />
                      </span>
                      <span className="mx-fc-label" data-muted="">
                        {entry.task.title}
                      </span>
                      <span className="mx-fc-meta">
                        {entry.task.status === "waiting_dependency" ? "等待前置" : "排队中"}
                      </span>
                    </ThreadHoverCardTrigger>
                  );
                })}

                {visibleCompletedTasks.map((entry) => {
                  const doer = assistantOf(space, entry.task.doerId);
                  const isFailed = entry.task.status === "failed";
                  return (
                    <ThreadHoverCardTrigger
                      key={entry.task.id}
                      side="left"
                      align="start"
                      sideOffset={8}
                      delay={HOVER_CARD_OPEN_DELAY_MS}
                      card={<FocusTaskHoverCard space={space} task={entry.task} />}
                      render={<div className="mx-fc-row-wrap" />}
                    >
                      <button
                        type="button"
                        className="mx-fc-row-main"
                        onClick={() => openTask(entry)}
                      >
                        <span className="mx-fc-face">
                          <AssistantFace assistant={doer} size={16} />
                        </span>
                        <span className="mx-fc-label">{entry.task.title}</span>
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
                                  archiveTask(entry.task.id, true);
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
                  {hasSettled ? "当前无待办" : "暂无助手事项"}
                </span>
              </div>
            )}
          </div>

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
                  <span>{settledTasks.length}</span>
                  <ChevronRightIcon
                    className="size-4 mx-fc-chevron"
                    data-open={settledExpanded || undefined}
                  />
                </span>
              </button>

              {settledExpanded && (
                <div className="mx-fc-sub-list">
                  {visibleSettledTasks.map((entry) => {
                    const doer = assistantOf(space, entry.task.doerId);
                    return (
                      <ThreadHoverCardTrigger
                        key={entry.task.id}
                        side="left"
                        align="start"
                        sideOffset={8}
                        delay={HOVER_CARD_OPEN_DELAY_MS}
                        card={<FocusTaskHoverCard space={space} task={entry.task} />}
                        render={<div className="mx-fc-row-wrap mx-fc-sub-row-wrap" />}
                      >
                        <button
                          type="button"
                          className="mx-fc-row-main mx-fc-sub-row"
                          onClick={() => openTask(entry)}
                        >
                          <span className="mx-fc-face">
                            <AssistantFace assistant={doer} size={16} />
                          </span>
                          <span className="mx-fc-label">{entry.task.title}</span>
                        </button>
                        <span className="mx-fc-status-slot">
                          <span className="mx-fc-status">
                            {entry.task.status === "failed" ? "没做完" : (doer?.name ?? "")}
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
                                    archiveTask(entry.task.id, false);
                                  }}
                                >
                                  <RotateCcwIcon className="size-3" aria-hidden="true" />
                                </button>
                              }
                            />
                          </span>
                        </span>
                      </ThreadHoverCardTrigger>
                    );
                  })}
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
        </div>
      </ScrollArea>
    </aside>
  );
}
