import type { EnvironmentId, ServerProvider } from "@t3tools/contracts";
import { splitBotMentions } from "@t3tools/shared/botMentions";
import {
  ArrowDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CpuIcon,
  FolderIcon,
  Maximize2Icon,
  Minimize2Icon,
  MoreHorizontalIcon,
  RotateCcwIcon,
  Share2Icon,
  SquarePenIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import {
  Menu,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

import { IdentityFace } from "./Faces";
import { LoadEarlierMessages } from "./LoadEarlierMessages";
import { MessageItem, Star, TASK_WORDS } from "./MessageItem";
import { MessengerComposer } from "./MessengerComposer";
import { useAutoScroll, useVisibleMessages } from "./messengerHooks";
import { useFlash } from "./messengerContext";
import { BotSelectionToolbar } from "./BotSelectionToolbar";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";

import {
  ME,
  assistantOf,
  oneLine,
  resolveTaskModelDisplay,
  resolveTopicState,
  speakerName,
  type MxActions,
  type MxAssistant,
  type MxMessage,
  type MxRoom,
  type MxSession,
  type MxSpace,
} from "./messengerModel";

/** A topic beside the conversation: the work handed to an assistant, and what came of it. */
export function ThreadPanel(props: {
  readonly space: MxSpace;
  readonly room: MxRoom;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly providers?: ReadonlyArray<ServerProvider> | undefined;
  /** The T3 sessions someone can `@` in a message. */
  readonly sessions: ReadonlyArray<MxSession>;
  readonly root: MxMessage;
  readonly now: number;
  readonly userName: string;
  readonly actions: MxActions;
  readonly expanded?: boolean;
  readonly onToggleExpand?: () => void;
  readonly onRestoreDraftRef?: ((restore: (text: string) => boolean) => void) | undefined;
  /** The page runs on made-up content; nothing is uploaded. */
  readonly demo?: boolean;
}) {
  const { space, root, now, actions } = props;
  const flash = useFlash();
  const [briefOpen, setBriefOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const topicState = resolveTopicState(space, props.room.id, root.seq, { root });
  const { replies, tasks: allTopicTasks, status: topicStatus, archived, live } = topicState;
  const task = root.task ?? topicState.primaryTask;
  const taskModel =
    task?.modelSelection === undefined
      ? undefined
      : resolveTaskModelDisplay(task.modelSelection, props.providers);
  const {
    attach: scrollRef,
    isAway,
    pauseFollowing,
    scrollToBottom,
    element: scrollElement,
  } = useAutoScroll();
  const {
    visible: visibleReplies,
    hiddenCount,
    step: loadStep,
    loadEarlier,
  } = useVisibleMessages(`${props.room.id}:${root.seq}`, replies, {
    scrollElement,
    onBeforeLoadEarlier: pauseFollowing,
  });
  const doer = task === undefined ? undefined : assistantOf(space, task.doerId);
  const mentionPool =
    props.room.kind === "dm"
      ? space.assistants
      : space.assistants.filter((assistant) => props.room.members.includes(assistant.id));
  const selectableDoer =
    doer !== undefined && mentionPool.some((assistant) => assistant.id === doer.id)
      ? doer
      : undefined;
  const defaultRoomAssistant =
    props.room.kind === "dm"
      ? assistantOf(space, props.room.assistantId)
      : props.room.autoReplyAssistantId !== undefined &&
          props.room.members.includes(props.room.autoReplyAssistantId)
        ? assistantOf(space, props.room.autoReplyAssistantId)
        : undefined;
  const requester = task === undefined ? undefined : assistantOf(space, task.requesterId);
  const baseTopicAssistant =
    selectableDoer ??
    defaultRoomAssistant ??
    requester ??
    doer ??
    mentionPool.find((assistant) => assistant.id === root.by);
  const findMentionedAssistant = (reply: MxMessage): MxAssistant | undefined => {
    const byId = reply.mentions
      ?.map((id) => mentionPool.find((assistant) => assistant.id === id))
      .find((assistant) => assistant !== undefined);
    if (byId !== undefined) return byId;
    for (const part of splitBotMentions(reply.text)) {
      if (part.type !== "name") continue;
      const found = mentionPool.find((assistant) => assistant.name === part.name);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  let lastTopicAssistant: MxAssistant | undefined;
  let previousDistinctAssistant: MxAssistant | undefined;
  for (let index = replies.length - 1; index >= 0; index -= 1) {
    const reply = replies[index];
    if (reply === undefined) continue;
    if (
      reply.kind === "text" &&
      reply.task !== undefined &&
      reply.by !== ME &&
      reply.by !== reply.task.doerId
    ) {
      continue;
    }
    const candidate =
      reply.by === ME
        ? findMentionedAssistant(reply)
        : mentionPool.find((assistant) => assistant.id === reply.by);
    if (candidate === undefined) continue;
    if (lastTopicAssistant === undefined) {
      lastTopicAssistant = candidate;
    } else if (candidate.id !== lastTopicAssistant.id) {
      previousDistinctAssistant = candidate;
      break;
    }
  }
  const topicRecipient = lastTopicAssistant ?? baseTopicAssistant;
  const topicSwitchBackRecipient =
    topicRecipient === undefined
      ? undefined
      : baseTopicAssistant !== undefined && baseTopicAssistant.id !== topicRecipient.id
        ? baseTopicAssistant
        : baseTopicAssistant === undefined
          ? previousDistinctAssistant
          : undefined;
  const origin =
    root.replyTo === undefined
      ? undefined
      : space.messages.find(
          (message) => message.seq === root.replyTo && message.roomId === root.roomId,
        );
  const name = doer?.name ?? replies.at(-1)?.by ?? "";
  const title = task?.title ?? (oneLine(root.text) || speakerName(space, root.by, props.userName));
  const finished =
    allTopicTasks.length > 0 &&
    !live &&
    allTopicTasks.every((item) => item.status === "done" || item.status === "failed");
  const showArchiveButton = allTopicTasks.length > 0 && !live && (finished || archived);
  const archiveLabel = archived ? "重新打开" : "收尾";
  const expanded = props.expanded === true;
  const expandLabel = expanded ? "还原宽度" : "展开面板";
  const toggleArchive = () => {
    if (allTopicTasks.length === 0) return;
    const nextArchived = !archived;
    const targets = allTopicTasks.filter((item) =>
      nextArchived ? item.archived !== true : item.archived === true,
    );
    for (const target of targets.length > 0 ? targets : allTopicTasks) {
      actions.archiveTask(target.id, nextArchived);
    }
    flash(archived ? "已重新打开" : "已收尾");
  };
  const quoteRef = useRef<(text: string) => boolean>(() => false);
  const startRename = () => {
    if (task === undefined || actions.renameTask === undefined) return;
    setDraftTitle(title);
    setRenaming(true);
  };
  const commitRename = () => {
    setRenaming(false);
    if (task === undefined || actions.renameTask === undefined) return;
    const next = draftTitle.trim();
    if (!next || next === title) return;
    actions.renameTask(task.id, next);
  };
  const shareToRoom = (target: MxRoom) => {
    const latestReply = [...replies].reverse().find((reply) => oneLine(reply.text) !== "");
    const summary = latestReply
      ? oneLine(latestReply.text).slice(0, 140)
      : oneLine(root.text).slice(0, 140);
    const body = summary ? `分享话题「${title}」\n${summary}` : `分享话题「${title}」`;
    void actions.send(target.id, body);
    flash(`已分享到「${target.title}」`);
  };

  let status: ReactNode = null;
  if (live && topicStatus !== "waiting") {
    status = (
      <span
        className="mx-thread-live"
        role="img"
        aria-label={topicStatus !== undefined ? TASK_WORDS[topicStatus] : "进行中"}
      >
        <Star />
      </span>
    );
  } else if (topicStatus === "waiting") {
    status = (
      <span className="mx-state-pill" data-s="waiting">
        {TASK_WORDS.waiting}
      </span>
    );
  } else if (task !== undefined && topicStatus !== undefined) {
    status = (
      <span className="mx-state-pill" data-s={archived ? undefined : topicStatus}>
        {archived ? "已收尾" : TASK_WORDS[topicStatus]}
      </span>
    );
  }

  return (
    <aside className="mx-drawer" data-kind="thread" aria-label="话题">
      <div className="mx-drawer-head">
        <button
          type="button"
          className="mx-icon-btn mx-mobile-only-btn mx-mobile-back-btn"
          aria-label="返回"
          onClick={actions.closePanel}
        >
          <ChevronLeftIcon />
        </button>
        <div className="mx-thread-head-main">
          <h2 className="mx-thread-heading">话题</h2>
          <span className="mx-thread-room">
            {props.room.kind === "channel" ? `# ${props.room.title}` : props.room.title}
          </span>
        </div>
        <div className="mx-thread-head-acts">
          {status}
          {showArchiveButton && (
            <button
              type="button"
              className="mx-icon-btn"
              aria-label={archiveLabel}
              data-tip={archiveLabel}
              data-tip-pos="below"
              onClick={toggleArchive}
            >
              {archived ? <RotateCcwIcon /> : <CircleCheckIcon />}
            </button>
          )}
          <Menu>
            <MenuTrigger
              render={
                <button
                  type="button"
                  className="mx-icon-btn"
                  aria-label="更多"
                  data-tip="更多"
                  data-tip-pos="below"
                />
              }
            >
              <MoreHorizontalIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuSub>
                <MenuSubTrigger>
                  <Share2Icon className="size-4" />
                  <span>分享到聊天…</span>
                </MenuSubTrigger>
                <MenuSubPopup>
                  {space.rooms.map((target) => (
                    <MenuItem key={target.id} onClick={() => shareToRoom(target)}>
                      <MenuItemLabel>
                        {target.kind === "channel" ? `# ${target.title}` : target.title}
                      </MenuItemLabel>
                    </MenuItem>
                  ))}
                </MenuSubPopup>
              </MenuSub>
              {task !== undefined && actions.renameTask !== undefined && (
                <MenuItem onClick={startRename}>
                  <SquarePenIcon className="size-4" />
                  <MenuItemLabel>重命名</MenuItemLabel>
                </MenuItem>
              )}
              {task !== undefined && !showArchiveButton && (
                <MenuItem onClick={toggleArchive}>
                  {archived ? (
                    <RotateCcwIcon className="size-4" />
                  ) : (
                    <CircleCheckIcon className="size-4" />
                  )}
                  <MenuItemLabel>{archiveLabel}</MenuItemLabel>
                </MenuItem>
              )}
            </MenuPopup>
          </Menu>
          {props.onToggleExpand !== undefined && (
            <button
              type="button"
              className="mx-icon-btn"
              aria-label={expandLabel}
              data-tip={expandLabel}
              data-tip-pos="below"
              data-on={expanded || undefined}
              onClick={props.onToggleExpand}
            >
              {expanded ? <Minimize2Icon /> : <Maximize2Icon />}
            </button>
          )}
          <button
            type="button"
            className="mx-icon-btn"
            aria-label="关闭"
            data-tip="关闭"
            data-tip-pos="below"
            onClick={actions.closePanel}
          >
            <XIcon />
          </button>
        </div>
      </div>
      {task !== undefined && (
        <div className="mx-brief-wrap">
          <div className="mx-brief" data-open={briefOpen || undefined}>
            {renaming ? (
              <input
                type="text"
                className="mx-thread-rename-input"
                aria-label="重命名话题"
                value={draftTitle}
                autoFocus
                onChange={(event) => setDraftTitle(event.target.value)}
                onBlur={commitRename}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    commitRename();
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    setRenaming(false);
                  }
                }}
              />
            ) : (
              <button
                type="button"
                aria-expanded={briefOpen}
                onClick={() => setBriefOpen((value) => !value)}
              >
                <span className="mx-brief-row">
                  <SharedTooltipTrigger render={<span className="mx-brief-title" />} label={title}>
                    {title}
                  </SharedTooltipTrigger>
                  <span className="mx-brief-handoff">
                    <span className="mx-brief-actor">
                      <span className="mx-brief-actor-face" aria-hidden>
                        <IdentityFace
                          id={requester?.id ?? ME}
                          size={18}
                          assistants={space.assistants}
                          userName={props.userName}
                        />
                      </span>
                      <strong>{requester?.name ?? "你"}</strong>
                    </span>
                    <span className="mx-brief-handoff-verb">交给</span>
                    <span className="mx-brief-actor">
                      <span className="mx-brief-actor-face" aria-hidden>
                        <IdentityFace
                          id={task.doerId}
                          size={18}
                          assistants={space.assistants}
                          userName={props.userName}
                        />
                      </span>
                      <strong>{doer?.name ?? "助手"}</strong>
                    </span>
                  </span>
                  <span className="mx-chev">
                    <ChevronRightIcon />
                  </span>
                </span>
              </button>
            )}
            {briefOpen && (
              <div className="mx-brief-body">
                {(taskModel !== undefined || task.workspaceRoot !== undefined) && (
                  <div className="mx-brief-meta">
                    {taskModel !== undefined && (
                      <SharedTooltipTrigger
                        render={<span className="mx-brief-pill" />}
                        label={taskModel.rawLabel}
                      >
                        {taskModel.provider !== undefined ? (
                          <ProviderInstanceIcon
                            driverKind={taskModel.provider.driver}
                            displayName={taskModel.providerLabel}
                            accentColor={taskModel.provider.accentColor}
                            acpRegistryIconUrl={taskModel.provider.iconUrl}
                            className="mx-brief-model-ic"
                            iconClassName="size-3"
                            indicatorBackground="var(--mx-panel)"
                          />
                        ) : (
                          <CpuIcon />
                        )}
                        <span className="mx-brief-pill-text">{taskModel.fullLabel}</span>
                      </SharedTooltipTrigger>
                    )}
                    {task.workspaceRoot !== undefined && (
                      <SharedTooltipTrigger
                        render={<span className="mx-brief-pill" />}
                        label={task.workspaceRoot}
                      >
                        <FolderIcon />
                        <span className="mx-brief-pill-text">{folderName(task.workspaceRoot)}</span>
                      </SharedTooltipTrigger>
                    )}
                  </div>
                )}
                <div className="mx-brief-said">{requester?.name ?? "你"}的说明：</div>
                {task.brief}
              </div>
            )}
          </div>
        </div>
      )}
      <div className="mx-scroll-wrap">
        <div className="mx-scroll" key={`scroll-${props.room.id}-${root.seq}`} ref={scrollRef}>
          <div className="mx-scroll-inner">
            {origin !== undefined ? (
              <MessageItem
                space={space}
                environmentId={props.environmentId}
                sessions={props.sessions}
                message={origin}
                now={now}
                userName={props.userName}
                actions={actions}
                inThread
                onExpandBody={pauseFollowing}
                onOpenThread={(seq) => actions.openThread(props.room.id, seq)}
              />
            ) : task === undefined ? (
              <MessageItem
                space={space}
                environmentId={props.environmentId}
                sessions={props.sessions}
                message={root}
                now={now}
                userName={props.userName}
                actions={actions}
                inThread
                onExpandBody={pauseFollowing}
                onOpenThread={() => {}}
              />
            ) : null}
            {(live || replies.length > 0) && (
              <div className="mx-new">
                <span>新消息</span>
              </div>
            )}
            {replies.length === 0 && (
              <div className="mx-empty">
                <span>{live ? `${name} 正在做` : "还没有回复"}</span>
              </div>
            )}
            <LoadEarlierMessages hiddenCount={hiddenCount} step={loadStep} onLoad={loadEarlier} />
            {visibleReplies.map((reply) => (
              <MessageItem
                key={reply.seq}
                space={space}
                environmentId={props.environmentId}
                sessions={props.sessions}
                message={reply}
                now={now}
                userName={props.userName}
                actions={actions}
                inThread
                rootTask={task}
                onExpandBody={pauseFollowing}
                onOpenThread={(seq) => actions.openThread(props.room.id, seq)}
              />
            ))}
          </div>
        </div>
        {isAway && (
          <button
            type="button"
            className="mx-to-bottom"
            onClick={scrollToBottom}
            aria-label="回到最新消息"
          >
            <ArrowDownIcon className="size-3.5" />
            <span>回到最新</span>
          </button>
        )}
      </div>
      <MessengerComposer
        key={`composer-${props.room.id}-${root.seq}`}
        space={space}
        room={props.room}
        environmentId={props.environmentId}
        demo={props.demo ?? false}
        actions={actions}
        userName={props.userName}
        thread={root.seq}
        sessionBusy={topicState.workingReply !== undefined || task?.status === "running"}
        {...(topicRecipient === undefined ? {} : { topicRecipient: topicRecipient.name })}
        {...(topicSwitchBackRecipient === undefined
          ? {}
          : { topicSwitchBackRecipient: topicSwitchBackRecipient.name })}
        onQuoteRef={(quote) => {
          quoteRef.current = quote;
        }}
        {...(props.onRestoreDraftRef === undefined
          ? {}
          : { onRestoreDraftRef: props.onRestoreDraftRef })}
      />
      <BotSelectionToolbar viewport={scrollElement} onQuote={(text) => quoteRef.current(text)} />
    </aside>
  );
}

function folderName(path: string): string {
  return path.split(/[\\/]/).findLast((part) => part !== "") ?? path;
}
