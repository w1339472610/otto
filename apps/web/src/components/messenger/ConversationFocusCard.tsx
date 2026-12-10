import { ArchiveIcon, CheckIcon, ChevronRightIcon, CircleIcon } from "lucide-react";
import { useState } from "react";

import { AssistantFace } from "./Faces";
import {
  assistantOf,
  type MxActions,
  type MxMessage,
  type MxSpace,
  type MxTask,
} from "./messengerModel";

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
  readonly mode: "inline" | "popover";
  readonly actions: MxActions;
  readonly onFocusMessage?: ((seq: number) => void) | undefined;
  readonly onDismissPopover?: (() => void) | undefined;
}

export function ConversationFocusCard(props: ConversationFocusCardProps) {
  const {
    space,
    waitingTasks,
    unansweredChoices,
    runningTasks,
    queuedTasks,
    completedTasks,
    mode,
    actions,
    onFocusMessage,
    onDismissPopover,
  } = props;
  const [doneExpanded, setDoneExpanded] = useState(false);

  const hasActive =
    waitingTasks.length > 0 ||
    unansweredChoices.length > 0 ||
    runningTasks.length > 0 ||
    queuedTasks.length > 0;

  const openTask = (entry: FocusTaskEntry) => {
    if (mode === "popover") onDismissPopover?.();
    actions.openThread(entry.task.roomId, entry.recordSeq);
  };

  return (
    <aside
      className={mode === "popover" ? "mx-focus-card mx-head-popover" : "mx-focus-card"}
      data-mode={mode}
      aria-label="对话事项"
    >
      <div className="mx-fc-sec">
        {hasActive ? (
          <>
            {waitingTasks.map((entry) => {
              const doer = assistantOf(space, entry.task.doerId);
              return (
                <div key={entry.task.id} className="mx-fc-row-wrap">
                  <button type="button" className="mx-fc-row-main" onClick={() => openTask(entry)}>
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
                </div>
              );
            })}

            {unansweredChoices.map((msg) => {
              const author = assistantOf(space, msg.by);
              const title = msg.choice?.title || "等待你选择";
              return (
                <div key={`choice-${msg.seq}`} className="mx-fc-row-wrap">
                  <button
                    type="button"
                    className="mx-fc-row-main"
                    onClick={() => {
                      if (mode === "popover") onDismissPopover?.();
                      onFocusMessage?.(msg.seq);
                    }}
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
                    onClick={() => {
                      if (mode === "popover") onDismissPopover?.();
                      onFocusMessage?.(msg.seq);
                    }}
                  >
                    去选择
                  </button>
                </div>
              );
            })}

            {runningTasks.map((entry) => {
              const doer = assistantOf(space, entry.task.doerId);
              const meta = entry.task.step
                ? `${entry.task.step.index}/${entry.task.step.total}`
                : "进行中";
              return (
                <button
                  key={entry.task.id}
                  type="button"
                  className="mx-fc-row"
                  onClick={() => openTask(entry)}
                >
                  <span className="mx-fc-face">
                    <AssistantFace assistant={doer} size={16} working />
                    <span className="mx-fc-dot" data-tone="run" />
                  </span>
                  <span className="mx-fc-label">{entry.task.title}</span>
                  <span className="mx-fc-meta">{meta}</span>
                </button>
              );
            })}

            {queuedTasks.map((entry) => {
              const doer = assistantOf(space, entry.task.doerId);
              return (
                <button
                  key={entry.task.id}
                  type="button"
                  className="mx-fc-row"
                  onClick={() => openTask(entry)}
                >
                  <span className="mx-fc-face">
                    <AssistantFace assistant={doer} size={16} />
                  </span>
                  <span className="mx-fc-label" data-muted="">
                    {entry.task.title}
                  </span>
                  <span className="mx-fc-meta">排队中</span>
                </button>
              );
            })}
          </>
        ) : (
          <div className="mx-fc-row" data-static="">
            <span className="mx-fc-icon" data-tone={completedTasks.length > 0 ? "ok" : "muted"}>
              {completedTasks.length > 0 ? (
                <CheckIcon className="size-4" />
              ) : (
                <CircleIcon className="size-4" />
              )}
            </span>
            <span className="mx-fc-label" data-muted="">
              {completedTasks.length > 0 ? "当前无待办" : "暂无助手事项"}
            </span>
          </div>
        )}
      </div>

      {completedTasks.length > 0 && (
        <div className="mx-fc-sec">
          <button
            type="button"
            className="mx-fc-row"
            aria-expanded={doneExpanded}
            onClick={() => setDoneExpanded((v) => !v)}
          >
            <span className="mx-fc-icon">
              <ArchiveIcon className="size-4" />
            </span>
            <span className="mx-fc-label" data-muted="">
              已收尾
            </span>
            <span className="mx-fc-meta">
              <span>{completedTasks.length}</span>
              <ChevronRightIcon
                className="size-4 mx-fc-chevron"
                data-open={doneExpanded || undefined}
              />
            </span>
          </button>

          {doneExpanded && (
            <div className="mx-fc-sub-list">
              {completedTasks.map((entry) => {
                const doer = assistantOf(space, entry.task.doerId);
                return (
                  <button
                    key={entry.task.id}
                    type="button"
                    className="mx-fc-row mx-fc-sub-row"
                    onClick={() => openTask(entry)}
                  >
                    <span className="mx-fc-face">
                      <AssistantFace assistant={doer} size={16} />
                    </span>
                    <span className="mx-fc-label">{entry.task.title}</span>
                    <span className="mx-fc-meta">
                      {entry.task.status === "failed" ? "没做完" : (doer?.name ?? "")}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
