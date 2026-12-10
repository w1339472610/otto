import type { ServerProvider } from "@t3tools/contracts";
import { ChevronLeftIcon, ListFilterIcon, SearchIcon } from "lucide-react";
import { useState } from "react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

import { IdentityFace } from "./Faces";
import { useFlash } from "./messengerContext";
import {
  elapsedText,
  hhmm,
  listTime,
  oneLine,
  resolveTaskModelDisplay,
  spaceTasks,
  type MxActions,
  type MxSpace,
  type MxTask,
} from "./messengerModel";

/** Every piece of work on record: what is running, what has a result waiting to be archived. */
export function TasksDrawer(props: {
  readonly space: MxSpace;
  readonly now: number;
  readonly userName: string;
  readonly roomId: string | undefined;
  readonly openRecord: number | undefined;
  readonly providers?: ReadonlyArray<ServerProvider> | undefined;
  readonly actions: MxActions;
}) {
  const { space, now, actions } = props;
  const flash = useFlash();
  const [onlyRoom, setOnlyRoom] = useState(false);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const tasks = spaceTasks(space)
    .filter(({ task }) => !(task.archived === true))
    .filter(({ task }) => !onlyRoom || task.roomId === props.roomId)
    .filter(({ task }) => needle === "" || task.title.toLowerCase().includes(needle));
  const running = tasks.filter(
    ({ task }) =>
      task.status === "running" ||
      task.status === "queued" ||
      task.status === "waiting_dependency" ||
      task.status === "waiting",
  );
  const finished = tasks.filter(({ task }) => task.status === "done" || task.status === "failed");
  const archiveAll = () => {
    for (const { task } of finished) actions.archiveTask(task.id, true);
    flash(finished.length === 0 ? "没有可收尾的" : `收尾了 ${finished.length} 件`);
  };

  const row = ({ task, recordSeq }: { task: MxTask; recordSeq: number }) => {
    const live =
      task.status === "running" ||
      task.status === "queued" ||
      task.status === "waiting_dependency" ||
      task.status === "waiting";
    const stepMs = task.step === undefined ? 0 : now - task.step.since;
    const taskModel =
      task.modelSelection === undefined
        ? undefined
        : resolveTaskModelDisplay(task.modelSelection, props.providers);
    return (
      <button
        type="button"
        key={task.id}
        className="mx-task-row"
        data-on={recordSeq === props.openRecord || undefined}
        onClick={() => actions.openThread(task.roomId, recordSeq)}
      >
        <IdentityFace
          id={task.doerId}
          size={28}
          assistants={space.assistants}
          userName={props.userName}
          working={task.status === "running"}
        />
        <span className="mx-task-row-main">
          <span className="mx-task-row-top">
            <span>{task.title}</span>
            <time>{listTime(task.startedAt, now)}</time>
          </span>
          <span className="mx-task-row-sub">
            <span
              className="mx-task-chip"
              data-s={live ? undefined : task.status === "failed" ? "failed" : "done"}
            >
              {live
                ? task.status === "running"
                  ? `在跑 · ${elapsedText(now - task.startedAt)}`
                  : task.status === "waiting"
                    ? "等你回答"
                    : task.status === "waiting_dependency"
                      ? "等待前置"
                      : "排队中"
                : task.status === "failed"
                  ? "没做完"
                  : "有结果"}
            </span>
            {task.mode !== undefined && (
              <span className="mx-task-model-chip">
                {task.mode === "handoff" ? "移交" : "协作"}
              </span>
            )}
            {taskModel !== undefined && (
              <SharedTooltipTrigger
                render={<span className="mx-task-model-chip" />}
                label={taskModel.fullLabel}
              >
                {taskModel.shortModelLabel}
              </SharedTooltipTrigger>
            )}
            <span>
              {live
                ? task.step === undefined
                  ? ""
                  : `第 ${task.step.index}/${task.step.total} 步：${task.step.label} ${elapsedText(stepMs)}`
                : oneLine(task.result ?? "") ||
                  (task.endedAt === undefined ? "" : hhmm(task.endedAt))}
            </span>
          </span>
        </span>
      </button>
    );
  };

  return (
    <aside className="mx-drawer" data-kind="tasks" aria-label="助手任务">
      <div className="mx-drawer-head">
        <button
          type="button"
          className="mx-icon-btn mx-mobile-only-btn mx-mobile-back-btn"
          aria-label="返回"
          onClick={actions.closePanel}
        >
          <ChevronLeftIcon />
        </button>
        <span>助手任务</span>
        <button
          type="button"
          className="mx-head-btn"
          data-on={onlyRoom || undefined}
          onClick={() => setOnlyRoom((value) => !value)}
        >
          只看这个对话
        </button>
        <button
          type="button"
          className="mx-icon-btn"
          aria-label="筛选"
          data-tip="筛选"
          data-tip-pos="below"
          onClick={() => flash("演示：筛选在下一阶段")}
        >
          <ListFilterIcon />
        </button>
      </div>
      <div className="mx-tasks-body">
        <label className="mx-search">
          <SearchIcon />
          <input
            value={query}
            placeholder="搜索助手任务"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        {running.length === 0 && finished.length === 0 && (
          <div className="mx-section">
            {needle === "" ? "这里还没有交给助手的活" : "没有匹配的任务"}
          </div>
        )}
        {running.length > 0 && (
          <>
            <div className="mx-section">在跑 {running.length}</div>
            {running.map(row)}
          </>
        )}
        {finished.length > 0 && (
          <>
            <div className="mx-section">
              有结果 {finished.length}
              <button type="button" className="mx-section-link" onClick={archiveAll}>
                全部收尾
              </button>
            </div>
            {finished.map(row)}
          </>
        )}
      </div>
    </aside>
  );
}
