// oxlint-disable shadcn/no-unknown-classes -- Reuses Mira Bot's scoped mx-* classes from messenger.css and adock-* classes from agentDock.css.
import {
  EnvironmentId,
  type AgentDockAction,
  type AgentDockAssistantItem,
  type BotSnapshot,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon, XIcon } from "lucide-react";
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { adaptBotSnapshot } from "../messenger/adaptBotSnapshot";
import { AssistantFace, botLook } from "../messenger/Faces";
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
  type MxChoice,
  type MxMessage,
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
  readonly assistant: AgentDockAssistantItem;
  readonly now: number;
  readonly quickChatScale: number;
  readonly environmentId: string | null;
  readonly snapshot: BotSnapshot | null;
  readonly onAction: (action: AgentDockAction) => void;
  readonly onClose: () => void;
  readonly onPreviewScaleChange?: (scale: number | null) => void;
}

export function AgentDockQuickChat({
  assistant,
  now,
  quickChatScale,
  environmentId,
  snapshot,
  onAction,
  onClose,
  onPreviewScaleChange,
}: AgentDockQuickChatProps) {
  const gt = useGT();
  const [draftText, setDraftText] = useState("");
  const [replyToSeq, setReplyToSeq] = useState<number | null>(null);
  const [dragScale, setDragScale] = useState<number | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const resizeStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startScale: number;
    startWidth: number;
  } | null>(null);

  const space = snapshot ? adaptBotSnapshot(snapshot, now) : null;
  const dmRoom =
    space && assistant.dmChannelId
      ? (space.rooms.find((room) => room.id === assistant.dmChannelId) ?? null)
      : space
        ? (space.rooms.find((room) => room.kind === "dm" && room.assistantId === assistant.id) ??
          null)
        : null;

  const mainMessages = space && dmRoom ? roomMessages(space, dmRoom.id) : [];
  const folds = foldChoices(mainMessages);
  const fallbackAssistant = {
    id: assistant.id,
    name: assistant.name,
    tagline: assistant.tagline,
    canDispatch: false,
    ...botLook(assistant.id),
  };
  const mxAssistant = space
    ? (assistantOf(space, assistant.id) ?? fallbackAssistant)
    : fallbackAssistant;
  const liveMessage = mainMessages.find(
    (message) => message.state === "working" && message.by !== ME && message.kind !== "dispatch",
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps the quick-chat scroll viewport pinned to the latest message.
  useEffect(() => {
    if (messageCount >= 0) {
      messagesEndRef.current?.scrollIntoView({ block: "end" });
    }
  }, [messageCount]);

  const parsedEnvId = environmentId ? EnvironmentId.make(environmentId) : null;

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
    openTasks: () => {
      onAction({
        type: "openAssistant",
        assistantId: assistant.id,
        channelId: dmRoom?.id ?? assistant.dmChannelId,
      });
      onClose();
    },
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
        assistantId: assistant.id,
        channelId: roomId,
        text,
      });
      return null;
    },
    openSession: () => {
      onAction({
        type: "openAssistant",
        assistantId: assistant.id,
        channelId: dmRoom?.id ?? assistant.dmChannelId,
      });
      onClose();
    },
  };

  const handleSend = () => {
    const trimmed = draftText.trim();
    if (!trimmed) return;
    onAction({
      type: "sendMessage",
      assistantId: assistant.id,
      channelId: dmRoom?.id ?? assistant.dmChannelId,
      text: trimmed,
      ...(replyToSeq !== null ? { replyTo: replyToSeq } : {}),
    });
    setDraftText("");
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
      aria-label={assistant.name}
      style={{ "--adock-chat-scale": String(effectiveScale) } as CSSProperties}
    >
      <header className="adock-chat-header">
        <button type="button" className="adock-icon-btn" aria-label={gt`Close`} onClick={onClose}>
          <XIcon className="size-3.5" />
        </button>
        <button
          type="button"
          className="adock-chat-main-button"
          aria-label={
            assistant.tagline
              ? gt`Open ${assistant.name} in main window: ${assistant.tagline}`
              : gt`Open ${assistant.name} in main window`
          }
          onClick={() => {
            onAction({
              type: "openAssistant",
              assistantId: assistant.id,
              channelId: dmRoom?.id ?? assistant.dmChannelId,
            });
            onClose();
          }}
        >
          <AssistantFace
            assistant={mxAssistant}
            size={26}
            working={assistant.working}
            ring={assistant.working || assistant.waiting}
          />
          <div className="adock-chat-heading">
            <div className="adock-chat-title-row">
              <span className="adock-panel-title">{assistant.name}</span>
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
      </header>

      <div className="adock-chat-stream">
        {space && dmRoom && mainMessages.length > 0 ? (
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
                      onAction({ type: "openThread", channelId: dmRoom.id, seq });
                      onClose();
                    }}
                  />
                </Fragment>
              );
            })}
            <div ref={messagesEndRef} />
          </div>
        ) : (
          <div className="adock-chat-empty-rich">
            <p className="mt-2 text-xs text-muted-foreground">
              <T>Send a message below to start chatting directly.</T>
            </p>
          </div>
        )}
      </div>

      <div className="adock-composer-shell">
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
            className="adock-chat-input"
            rows={1}
            placeholder={gt`Message ${assistant.name}…`}
            value={draftText}
            onChange={(event) => setDraftText(event.target.value)}
            onKeyDown={(event) => {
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
