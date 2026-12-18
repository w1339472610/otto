import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import { ArrowUpRightIcon, ChevronLeftIcon, XIcon } from "lucide-react";

import ChatView from "~/components/ChatView";
import { BackgroundThreadContext } from "~/components/chat/backgroundThread";
import { ComposerHandleContext } from "~/composerHandleContext";
import type { SideChatParentPanel } from "~/lib/sideChatPane";
import { globalRightPanelRef } from "~/rightPanelStore";

import { TASK_WORDS, type MxRoom, type MxTask } from "./messengerModel";

/** Native T3 session embedded directly in the messenger right drawer, matching Mira's drawer flow. */
export function SessionDrawer(props: {
  readonly environmentId: EnvironmentId;
  readonly room: MxRoom;
  readonly task?: MxTask | undefined;
  readonly threadId?: string | undefined;
  readonly title?: string | undefined;
  readonly subtitle?: string | undefined;
  readonly canBack: boolean;
  readonly onBack: () => void;
  readonly onPopOut: () => void;
  readonly onClose: () => void;
}) {
  const { environmentId, room, task } = props;
  const threadId = task?.threadId ?? props.threadId;
  if (!threadId) return null;
  // Route file/PR/preview clicks from the embedded session into the global right panel.
  const embeddedPanel: SideChatParentPanel = {
    hostRef: globalRightPanelRef(environmentId),
    openToolDiff() {},
    runShellCommand() {},
  };
  const prefix = room.kind === "dm" ? "" : "# ";
  const archived = task?.archived === true;
  const sessionTitle = task ? (task.sessionTitle ?? task.title) : (props.title ?? "会话");
  const crumb = task
    ? `${prefix}${room.title} › ${task.title} › ${sessionTitle}`
    : (props.subtitle ?? `${prefix}${room.title} › ${sessionTitle}`);

  return (
    <aside className="mx-drawer" data-kind="session" data-side-chat-pane aria-label="会话">
      <div className="mx-drawer-head mx-session-head">
        {props.canBack ? (
          <button
            type="button"
            className="mx-icon-btn"
            aria-label="返回话题"
            data-tip="返回话题"
            data-tip-pos="below"
            onClick={props.onBack}
          >
            <ChevronLeftIcon />
          </button>
        ) : (
          <button
            type="button"
            className="mx-icon-btn mx-mobile-only-btn mx-mobile-back-btn"
            aria-label="返回"
            onClick={props.onClose}
          >
            <ChevronLeftIcon />
          </button>
        )}
        <div className="mx-session-head-main">
          <div className="mx-session-title-row">
            <span className="mx-session-badge">会话</span>
            <h2>{sessionTitle}</h2>
          </div>
          <div className="mx-session-crumb">{crumb}</div>
        </div>
        {task !== undefined && (
          <span className="mx-session-state" data-s={archived ? undefined : task.status}>
            {archived ? "已收尾" : TASK_WORDS[task.status]}
          </span>
        )}
        <button
          type="button"
          className="mx-icon-btn"
          aria-label="在工作区打开"
          data-tip="在工作区打开"
          data-tip-pos="below"
          onClick={props.onPopOut}
        >
          <ArrowUpRightIcon />
        </button>
        <button
          type="button"
          className="mx-icon-btn mx-desktop-only-action"
          aria-label="关闭"
          data-tip="关闭"
          data-tip-pos="below"
          onClick={props.onClose}
        >
          <XIcon />
        </button>
      </div>
      <div className="mx-session-body">
        <BackgroundThreadContext value>
          <ComposerHandleContext value={null}>
            <ChatView
              environmentId={environmentId}
              threadId={ThreadId.make(threadId)}
              routeKind="server"
              embedded={embeddedPanel}
            />
          </ComposerHandleContext>
        </BackgroundThreadContext>
      </div>
    </aside>
  );
}
