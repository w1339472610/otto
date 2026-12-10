// oxlint-disable shadcn/no-unknown-classes -- Reuses Mira Bot's scoped mx-* classes from messenger.css and adock-* classes from agentDock.css.
import {
  EnvironmentId,
  type AgentDockAction,
  type AgentDockItem,
  type BotSnapshot,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon, XIcon } from "lucide-react";
import {
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { adaptBotSnapshot } from "../messenger/adaptBotSnapshot";
import { AssistantFace, botLook, RoomFace } from "../messenger/Faces";
import { mentionAt } from "../messenger/mentions";
import { MessageItem, Star } from "../messenger/MessageItem";
import "../messenger/messenger.css";
import {
  ME,
  assistantOf,
  dayLabel,
  isGrouped,
  oneLine,
  roomMessages,
  stepDoing,
  type MxActions,
  type MxAssistant,
  type MxChoice,
  type MxMessage,
  type MxRoom,
} from "../messenger/messengerModel";
import { clampAgentDockQuickChatScale } from "./agentDockModel";

function foldChoices(main: ReadonlyArray<MxMessage>): {
  under: Map<number, MxChoice>;
  on: Set<number>;
} {
  const under = new Map<number, MxChoice>();
  const on = new Set<number>();
  let cards: MxMessage[] = [];
  for (const message of main) {
    if (message.by !== ME) {
      if (message.choice !== undefined) cards.push(message);
      continue;
    }
    if (cards.length === 1 && message.text.length <= 16) {
      const card = cards[0];
      if (card !== undefined && card.choice !== undefined) {
        under.set(message.seq, { ...card.choice, answer: card.choice.answer ?? message.text });
        on.add(card.seq);
      }
    }
    cards = [];
  }
  return { under, on };
}

interface AgentDockQuickChatProps {
  readonly item: AgentDockItem;
  readonly now: number;
  readonly quickChatScale: number;
  readonly environmentId: string | null;
  readonly snapshot: BotSnapshot | null;
  readonly onAction: (action: AgentDockAction) => void;
  readonly onClose: () => void;
  readonly onPreviewScaleChange?: (scale: number | null) => void;
}

export function AgentDockQuickChat({
  item,
  now,
  quickChatScale,
  environmentId,
  snapshot,
  onAction,
  onClose,
  onPreviewScaleChange,
}: AgentDockQuickChatProps) {
  const gt = useGT();
  const isChannel = item.kind === "channel";
  const [draftText, setDraftText] = useState("");
  const [caretPos, setCaretPos] = useState(0);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [dismissedMentionFrom, setDismissedMentionFrom] = useState<number | null>(null);
  const [replyToSeq, setReplyToSeq] = useState<number | null>(null);
  const [dragScale, setDragScale] = useState<number | null>(null);
  const streamRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const resizeStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startScale: number;
    startWidth: number;
  } | null>(null);

  const space = snapshot ? adaptBotSnapshot(snapshot, now) : null;
  const targetRoom = isChannel
    ? space
      ? (space.rooms.find((room) => room.id === item.id) ?? null)
      : null
    : space && item.channelId
      ? (space.rooms.find((room) => room.id === item.channelId) ?? null)
      : space
        ? (space.rooms.find((room) => room.kind === "dm" && room.assistantId === item.id) ?? null)
        : null;

  const fallbackRoom: MxRoom = {
    id: item.id,
    kind: "channel",
    title: item.name,
    members: [],
    lastAt: 0,
    unread: item.unreadCount,
  };

  const mainMessages = space && targetRoom ? roomMessages(space, targetRoom.id) : [];
  const folds = foldChoices(mainMessages);
  const fallbackAssistant: MxAssistant = {
    id: item.id,
    name: item.name,
    tagline: item.tagline,
    canDispatch: false,
    ...botLook(item.id),
  };
  const mxAssistant =
    !isChannel && space ? (assistantOf(space, item.id) ?? fallbackAssistant) : fallbackAssistant;

  const channelMembers: readonly MxAssistant[] =
    isChannel && space && targetRoom
      ? targetRoom.members
          .filter((id) => id !== ME)
          .map((id) => assistantOf(space, id))
          .filter((candidate): candidate is MxAssistant => candidate !== undefined)
      : [];

  const rawMention = isChannel && channelMembers.length > 0 ? mentionAt(draftText, caretPos) : null;
  const activeMention =
    rawMention !== null && rawMention.from !== dismissedMentionFrom ? rawMention : null;
  const mentionCandidates =
    activeMention === null
      ? []
      : channelMembers.filter((member) => {
          const needle = activeMention.query.toLowerCase();
          if (needle === "") return true;
          return (
            member.name.toLowerCase().includes(needle) || member.id.toLowerCase().includes(needle)
          );
        });
  const clampedMentionIndex =
    mentionCandidates.length > 0 ? Math.min(mentionIndex, mentionCandidates.length - 1) : 0;

  const liveMessage = mainMessages.find(
    (message) =>
      message.state === "working" &&
      message.by !== ME &&
      message.kind !== "dispatch" &&
      message.kind !== "task-mirror",
  );
  const liveLast = liveMessage?.trail?.at(-1);
  const liveWord =
    liveMessage === undefined
      ? ""
      : liveMessage.waiting === true
        ? gt`Waiting for your reply`
        : (liveMessage.statusText ??
          (liveLast === undefined ? gt`Thinking…` : stepDoing(liveLast)));

  const replyMessage =
    replyToSeq !== null
      ? (mainMessages.find((message) => message.seq === replyToSeq) ?? null)
      : null;

  const messageCount = mainMessages.length;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Pins the quick-chat scroll viewport to the latest message before paint so opening does not flash from the top.
  useLayoutEffect(() => {
    if (messageCount >= 0 && streamRef.current) {
      streamRef.current.scrollTop = streamRef.current.scrollHeight;
    }
  }, [messageCount]);

  const parsedEnvId = environmentId ? EnvironmentId.make(environmentId) : null;

  const openInMainWindow = () => {
    if (isChannel) {
      onAction({ type: "openChannel", channelId: targetRoom?.id ?? item.id });
    } else {
      onAction({
        type: "openAssistant",
        assistantId: item.id,
        channelId: targetRoom?.id ?? item.channelId,
      });
    }
    onClose();
  };

  const applyMentionCandidate = (member: MxAssistant) => {
    if (activeMention === null) return;
    const before = draftText.slice(0, activeMention.from);
    const after = draftText.slice(caretPos);
    const inserted = `@${member.name} `;
    const nextText = `${before}${inserted}${after}`;
    const nextCaret = before.length + inserted.length;
    setDraftText(nextText);
    setCaretPos(nextCaret);
    setMentionIndex(0);
    window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  const insertAssistantMention = (assistantId: string): boolean => {
    const target = space ? assistantOf(space, assistantId) : undefined;
    if (!target) return false;
    const prefix = draftText.length > 0 && !/\s$/.test(draftText) ? " " : "";
    const nextText = `${draftText}${prefix}@${target.name} `;
    setDraftText(nextText);
    setCaretPos(nextText.length);
    window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextText.length, nextText.length);
      }
    });
    return true;
  };

  const actions: MxActions = {
    openRoom: (roomId) => {
      onAction({ type: "openCompletedWork", channelId: roomId });
      onClose();
    },
    openThread: (roomId, seq) => {
      onAction({ type: "openThread", channelId: roomId, seq });
      onClose();
    },
    closePanel: onClose,
    openTasks: openInMainWindow,
    replyTo: (_roomId, seq) => {
      setReplyToSeq(seq);
    },
    toggleReaction: (roomId, seq, word) => {
      onAction({ type: "reactMessage", channelId: roomId, seq, word });
    },
    answer: (roomId, seq, label) => {
      onAction({ type: "answerChoice", channelId: roomId, seq, label });
    },
    archiveTask: () => {},
    send: async (roomId, text) => {
      onAction({
        type: "sendMessage",
        ...(isChannel ? {} : { assistantId: item.id }),
        channelId: roomId,
        text,
      });
      return null;
    },
    openSession: openInMainWindow,
  };

  const handleSend = () => {
    const trimmed = draftText.trim();
    if (!trimmed) return;
    onAction({
      type: "sendMessage",
      ...(isChannel ? {} : { assistantId: item.id }),
      channelId: isChannel ? (targetRoom?.id ?? item.id) : (targetRoom?.id ?? item.channelId),
      text: trimmed,
      ...(replyToSeq !== null ? { replyTo: replyToSeq } : {}),
    });
    setDraftText("");
    setCaretPos(0);
    setMentionIndex(0);
    setReplyToSeq(null);
  };

  const effectiveScale = dragScale ?? quickChatScale;

  const updateDragScale = (next: number | null) => {
    setDragScale(next);
    onPreviewScaleChange?.(next);
  };

  const stopResize = () => {
    const state = resizeStateRef.current;
    resizeStateRef.current = null;
    if (state && state.startScale !== effectiveScale) {
      onAction({ type: "setQuickChatScale", scale: effectiveScale });
    }
  };

  const handleResizePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const panel = panelRef.current;
    if (!panel) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeStateRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startScale: effectiveScale,
      startWidth: Math.max(280, panel.getBoundingClientRect().width / effectiveScale),
    };
  };

  const handleResizePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const state = resizeStateRef.current;
    if (!state || event.pointerId !== state.pointerId) return;
    const distance = (event.clientX - state.startX + event.clientY - state.startY) / 2;
    const nextScale = state.startScale + distance / state.startWidth;
    updateDragScale(clampAgentDockQuickChatScale(nextScale));
  };

  const resizeWithKeyboard = (direction: 1 | -1) => {
    updateDragScale(clampAgentDockQuickChatScale(effectiveScale + direction * 0.05));
  };

  return (
    <div
      ref={panelRef}
      className="adock-panel adock-chat-panel mx-root"
      role="dialog"
      aria-label={item.name}
      style={{ "--adock-chat-scale": String(effectiveScale) } as CSSProperties}
    >
      <header className="adock-chat-header">
        <button
          type="button"
          className="adock-chat-main-button"
          aria-label={
            item.tagline
              ? gt`Open ${item.name} in main window: ${item.tagline}`
              : gt`Open ${item.name} in main window`
          }
          onClick={openInMainWindow}
        >
          {isChannel ? (
            <RoomFace size={26} room={targetRoom ?? fallbackRoom} assistants={space?.assistants} />
          ) : (
            <AssistantFace
              assistant={mxAssistant}
              size={26}
              working={item.working}
              ring={item.working || item.waiting}
            />
          )}
          <div className="adock-chat-heading">
            <div className="adock-chat-title-row">
              <span className="adock-panel-title">{item.name}</span>
              <ArrowUpRightIcon className="size-3 shrink-0 text-muted-foreground" />
              {liveWord ? (
                <span className="adock-live-status">
                  <Star still={liveMessage?.waiting === true} />
                  <span className="truncate">{liveWord}</span>
                </span>
              ) : null}
            </div>
          </div>
        </button>
        <button type="button" className="adock-icon-btn" aria-label={gt`Close`} onClick={onClose}>
          <XIcon className="size-3.5" />
        </button>
      </header>

      <div ref={streamRef} className="adock-chat-stream">
        {space && targetRoom && mainMessages.length > 0 ? (
          <div className="mx-stream adock-mx-stream adock-compact">
            {mainMessages.map((message, index) => {
              const previous = mainMessages[index - 1];
              const next = mainMessages[index + 1];
              const previousDay = previous ? dayLabel(previous.at, now) : "";
              const currentDay = dayLabel(message.at, now);
              const showDay = currentDay !== previousDay;
              const grouped = !showDay && isGrouped(previous, message);
              const joined = next !== undefined && isGrouped(message, next);
              return (
                <Fragment key={message.seq}>
                  {showDay ? (
                    <div className="mx-day">
                      <span>{currentDay}</span>
                    </div>
                  ) : null}
                  <MessageItem
                    space={space}
                    environmentId={parsedEnvId}
                    message={message}
                    now={now}
                    userName={gt`You`}
                    actions={actions}
                    grouped={grouped}
                    joined={joined}
                    foldedChoice={folds.under.get(message.seq)}
                    choiceFolded={folds.on.has(message.seq)}
                    compact
                    avatarSize={22}
                    onOpenThread={(seq) => {
                      onAction({ type: "openThread", channelId: targetRoom.id, seq });
                      onClose();
                    }}
                    onMentionAssistant={isChannel ? insertAssistantMention : undefined}
                  />
                </Fragment>
              );
            })}
          </div>
        ) : (
          <div className="adock-chat-empty-rich">
            <p className="mt-2 text-xs text-muted-foreground">
              {isChannel ? (
                <T>Send a message below to start chatting in this channel.</T>
              ) : (
                <T>Send a message below to start chatting directly.</T>
              )}
            </p>
          </div>
        )}
      </div>

      <div className="adock-composer-shell">
        {mentionCandidates.length > 0 ? (
          <div
            className="adock-mention-menu"
            role="listbox"
            aria-label={gt`Mention an agent`}
            onMouseDown={(event) => event.preventDefault()}
          >
            {mentionCandidates.map((member, index) => (
              <button
                key={member.id}
                type="button"
                role="option"
                aria-selected={index === clampedMentionIndex}
                className="adock-picker-row"
                data-active={index === clampedMentionIndex ? "true" : "false"}
                onMouseMove={() => setMentionIndex(index)}
                onClick={() => applyMentionCandidate(member)}
              >
                <AssistantFace assistant={member} size={20} />
                <div className="min-w-0 flex-1">
                  <div className="adock-panel-title">{member.name}</div>
                  {member.tagline ? (
                    <div className="adock-panel-subtitle">{member.tagline}</div>
                  ) : null}
                </div>
              </button>
            ))}
          </div>
        ) : null}
        {replyMessage ? (
          <div className="adock-reply-bar">
            <span className="min-w-0 flex-1 truncate">
              <T>Replying to:</T> {oneLine(replyMessage.text)}
            </span>
            <button
              type="button"
              className="adock-icon-btn"
              aria-label={gt`Cancel reply`}
              onClick={() => setReplyToSeq(null)}
            >
              <XIcon className="size-3" />
            </button>
          </div>
        ) : null}
        <div className="adock-chat-composer">
          <textarea
            ref={inputRef}
            className="adock-chat-input"
            rows={1}
            placeholder={isChannel ? gt`Message #${item.name}…` : gt`Message ${item.name}…`}
            value={draftText}
            onChange={(event) => {
              setDraftText(event.target.value);
              setCaretPos(event.target.selectionStart ?? event.target.value.length);
              setMentionIndex(0);
              setDismissedMentionFrom(null);
            }}
            onClick={(event) => {
              setCaretPos(event.currentTarget.selectionStart ?? draftText.length);
            }}
            onKeyUp={(event) => {
              setCaretPos(event.currentTarget.selectionStart ?? draftText.length);
            }}
            onKeyDown={(event) => {
              if (mentionCandidates.length > 0 && !event.nativeEvent.isComposing) {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setMentionIndex((prev) => (prev + 1) % mentionCandidates.length);
                  return;
                }
                if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setMentionIndex(
                    (prev) => (prev - 1 + mentionCandidates.length) % mentionCandidates.length,
                  );
                  return;
                }
                if (event.key === "Enter" || event.key === "Tab") {
                  const chosen = mentionCandidates[clampedMentionIndex];
                  if (chosen) {
                    event.preventDefault();
                    applyMentionCandidate(chosen);
                    return;
                  }
                }
                if (event.key === "Escape") {
                  event.preventDefault();
                  if (activeMention !== null) {
                    setDismissedMentionFrom(activeMention.from);
                  }
                  return;
                }
              }
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                handleSend();
              }
            }}
          />
          <button
            type="button"
            className="relative isolate flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full shadow-xs transition-all duration-150 enabled:cursor-pointer enabled:inset-shadow-control-highlight hover:scale-105 active:inset-shadow-control-pressed active:shadow-none disabled:pointer-events-none disabled:shadow-none disabled:hover:scale-100 bg-message-action text-message-action-foreground enabled:shadow-message-action/24 hover:bg-message-action-hover disabled:bg-foreground/12 disabled:text-muted-foreground"
            disabled={draftText.trim().length === 0}
            aria-label={gt`Send`}
            onClick={handleSend}
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
              <path
                d="M7 11.5V2.5M7 2.5L3 6.5M7 2.5L11 6.5"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
        <button
          type="button"
          className="adock-resize-handle"
          aria-label={gt`Resize quick chat`}
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={stopResize}
          onPointerCancel={stopResize}
          onDoubleClick={() => {
            updateDragScale(1);
            onAction({ type: "setQuickChatScale", scale: 1 });
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowRight" || event.key === "ArrowDown") {
              event.preventDefault();
              resizeWithKeyboard(1);
            }
            if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
              event.preventDefault();
              resizeWithKeyboard(-1);
            }
          }}
          onKeyUp={() => {
            if (dragScale !== null && dragScale !== quickChatScale) {
              onAction({ type: "setQuickChatScale", scale: dragScale });
            }
            updateDragScale(null);
          }}
        />
      </div>
    </div>
  );
}
