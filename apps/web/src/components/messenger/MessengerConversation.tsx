import type { EnvironmentId, ServerProvider } from "@t3tools/contracts";
import {
  ArrowDownIcon,
  FolderOpenIcon,
  MessageSquareIcon,
  PanelRightIcon,
  PinIcon,
  SquareMenuIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { isElectron } from "~/env";
import { observeResize } from "~/lib/observeResize";

import { ConversationFocusCard } from "./ConversationFocusCard";
import { RoomFace, AssistantFace } from "./Faces";
import { BotSelectionToolbar } from "./BotSelectionToolbar";
import { MessageItem, Star } from "./MessageItem";
import { MessengerComposer } from "./MessengerComposer";
import { useAutoScroll } from "./messengerHooks";
import {
  ME,
  assistantOf,
  dayLabel,
  isGrouped,
  oneLine,
  roomMessages,
  spaceTasks,
  stepDoing,
  type MxActions,
  type MxChoice,
  type MxMessage,
  type MxRoom,
  type MxSession,
  type MxSpace,
} from "./messengerModel";
import { toggleFocusRailOpen, togglePinMessage, useMessengerUiState } from "./messengerUiStore";
import { Toggle } from "../ui/toggle";
import type { BotSpaceConnection } from "./useBotSpace";

/**
 * The assistant's card a short message of the person's answers, if any: one card between this
 * message and their previous one. The card then folds under the answer.
 */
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

export function MessengerConversation(props: {
  readonly space: MxSpace;
  readonly room: MxRoom;
  readonly environmentId?: EnvironmentId | null | undefined;
  /** The T3 sessions someone can `@` in a message. */
  readonly sessions: ReadonlyArray<MxSession>;
  readonly now: number;
  readonly userName: string;
  readonly actions: MxActions;
  readonly replyTo: MxMessage | null;
  readonly tasksOpen: boolean;
  readonly settingsOpen: boolean;
  readonly mediaOpen: boolean;
  readonly hasDrawer?: boolean | undefined;
  readonly rightPanelOpen: boolean;
  readonly showRightPanelToggle: boolean;
  readonly rightPanelShortcutLabel: string | null;
  readonly botSpace: BotSpaceConnection;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly onToggleSettings: () => void;
  readonly onToggleMedia: () => void;
  readonly onToggleRightPanel: () => void;
  readonly onFocusMessageRef?: ((focus: (seq: number) => void) => void) | undefined;
  /** The page runs on made-up content; the header says so. */
  readonly demo: boolean;
}) {
  const { space, room, now, actions } = props;
  const ui = useMessengerUiState();
  const [openMenu, setOpenMenu] = useState<"focus" | "pins" | null>(null);
  const [convWidth, setConvWidth] = useState(0);
  const convMainRef = useRef<HTMLDivElement | null>(null);
  const quoteRef = useRef<(text: string) => boolean>(() => false);
  const assistantMentionRef = useRef<(assistantId: string) => boolean>(() => false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures conversation pane width before first paint to decide inline vs popover focus card
  useLayoutEffect(() => {
    const el = convMainRef.current;
    if (el === null) return;
    const measure = () => {
      const width = el.clientWidth;
      if (width > 0) setConvWidth(width);
    };
    measure();
    const unobserve = observeResize(el, measure);
    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        el.dataset.layoutReady = "true";
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      delete el.dataset.layoutReady;
      unobserve();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes header popovers on outside click or Escape
  useEffect(() => {
    if (openMenu === null) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest("[data-mx-head-popover]")) {
        return;
      }
      setOpenMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenu(null);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenu]);

  const main = roomMessages(space, room.id);
  const folds = foldChoices(main);
  const {
    attach: scrollRef,
    isAway,
    pauseFollowing,
    scrollToBottom,
    element: scrollElement,
  } = useAutoScroll();
  let day: string | null = null;
  const rows: ReactNode[] = [];
  main.forEach((message, index) => {
    const label = dayLabel(message.at, now);
    if (label !== day) {
      day = label;
      rows.push(
        <div className="mx-day" key={`day-${label}-${message.seq}`}>
          <span>{label}</span>
        </div>,
      );
    }
    rows.push(
      <MessageItem
        key={message.seq}
        space={space}
        environmentId={props.environmentId}
        sessions={props.sessions}
        message={message}
        now={now}
        userName={props.userName}
        actions={actions}
        grouped={isGrouped(message, main[index - 1])}
        joined={isGrouped(main[index + 1], message)}
        foldedChoice={folds.under.get(message.seq)}
        choiceFolded={folds.on.has(message.seq)}
        onExpandBody={pauseFollowing}
        onOpenThread={(seq) => actions.openThread(room.id, seq)}
        onMentionAssistant={
          room.kind === "dm" ? undefined : (assistantId) => assistantMentionRef.current(assistantId)
        }
      />,
    );
  });
  const assistant = assistantOf(space, room.assistantId);
  const live = main.find(
    (message) =>
      message.state === "working" &&
      message.by !== ME &&
      message.kind !== "dispatch" &&
      message.kind !== "task-mirror",
  );
  const liveLast = live?.trail?.at(-1);
  const liveWord =
    live === undefined
      ? ""
      : live.waiting === true
        ? "等你回答"
        : (live.statusText ?? (liveLast === undefined ? "正在思考…" : stepDoing(liveLast)));
  const note = props.demo ? "演示" : null;

  const isDispatcherDm = room.kind === "dm" && assistant?.canDispatch === true;
  const roomTasks = spaceTasks(space).filter(({ task }) =>
    room.kind === "dm" && !isDispatcherDm && room.assistantId !== undefined
      ? task.roomId === room.id || task.doerId === room.assistantId
      : task.roomId === room.id,
  );
  const waitingTasks = roomTasks.filter(({ task }) => task.status === "waiting");
  const runningTasks = roomTasks.filter(({ task }) => task.status === "running");
  const queuedTasks = roomTasks.filter(({ task }) => task.status === "queued");
  const completedRoomTasks = roomTasks.filter(
    ({ task }) => task.status === "done" || task.status === "failed",
  );
  const unansweredChoices = main.filter(
    (msg) =>
      msg.by !== ME &&
      msg.choice !== undefined &&
      msg.choice.answer === undefined &&
      !folds.on.has(msg.seq),
  );

  const canPinFocusRail = !props.hasDrawer && convWidth >= 1012;
  const focusMode: "inline" | "popover" = canPinFocusRail ? "inline" : "popover";
  const focusInlineVisible = focusMode === "inline" && ui.focusRailOpen;
  const focusPopoverVisible = focusMode === "popover" && openMenu === "focus";
  const focusTogglePressed = focusMode === "inline" ? ui.focusRailOpen : openMenu === "focus";
  const urgentCount = waitingTasks.length + unansweredChoices.length;

  const collectFocusFaces = (ids: ReadonlyArray<string | undefined>) => {
    const seen = new Set<string>();
    const faces: NonNullable<ReturnType<typeof assistantOf>>[] = [];
    for (const id of ids) {
      if (id === undefined || seen.has(id)) continue;
      seen.add(id);
      const found = assistantOf(space, id);
      if (found !== undefined) faces.push(found);
      if (faces.length >= 3) break;
    }
    return faces;
  };

  const focusSummaryParts: string[] = [];
  if (urgentCount > 0) focusSummaryParts.push(`待处理 ${urgentCount}`);
  if (runningTasks.length > 0) focusSummaryParts.push(`进行中 ${runningTasks.length}`);
  if (queuedTasks.length > 0) focusSummaryParts.push(`排队中 ${queuedTasks.length}`);
  const focusSummaryTip =
    focusSummaryParts.length > 0
      ? `展开对话事项（${focusSummaryParts.join(" · ")}）`
      : "展开 / 收起对话事项";

  const focusPill = focusTogglePressed
    ? null
    : urgentCount > 0
      ? {
          tone: "warn" as const,
          label: "待处理",
          faces: collectFocusFaces([
            ...waitingTasks.map((entry) => entry.task.doerId),
            ...unansweredChoices.map((msg) => msg.by),
          ]),
        }
      : runningTasks.length > 0
        ? {
            tone: "run" as const,
            label: "进行中",
            faces: collectFocusFaces(runningTasks.map((entry) => entry.task.doerId)),
          }
        : queuedTasks.length > 0
          ? {
              tone: "queued" as const,
              label: "排队中",
              faces: collectFocusFaces(queuedTasks.map((entry) => entry.task.doerId)),
            }
          : null;

  const focusPillCompact = convWidth > 0 && convWidth < 560;
  const toggleFocusCard = () => {
    if (focusMode === "inline") {
      toggleFocusRailOpen();
    } else {
      setOpenMenu((m) => (m === "focus" ? null : "focus"));
    }
  };

  const focusMessage = () => {
    scrollToBottom();
  };

  props.onFocusMessageRef?.(focusMessage);

  const pinnedSeqs = ui.pinnedMessageSeqs[room.id] ?? [];
  const pinnedMessages = pinnedSeqs
    .map((seq) => space.messages.find((m) => m.roomId === room.id && m.seq === seq))
    .filter((m): m is MxMessage => m !== undefined);

  let sub: ReactNode;
  if (live !== undefined) {
    sub = (
      <span className="mx-head-live">
        <Star still={live.waiting === true} />
        {liveWord}
      </span>
    );
  } else if (room.kind === "dm") {
    sub = assistant?.tagline ?? "";
  } else {
    sub = `${room.members.length - 1} 个助手`;
  }

  return (
    <div
      className="mx-conv-main"
      ref={convMainRef}
      data-focus-inline={focusInlineVisible ? "true" : undefined}
    >
      <header className={isElectron ? "mx-head drag-region" : "mx-head"}>
        <button
          type="button"
          className="mx-head-agent-btn"
          data-on={props.settingsOpen || undefined}
          data-tip={sub || "点击展开 / 收起助手或频道设置"}
          data-tip-pos="below"
          onClick={props.onToggleSettings}
        >
          {room.kind === "channel" ? (
            <RoomFace size={28} room={room} assistants={space.assistants} />
          ) : (
            <AssistantFace assistant={assistant} size={28} working={live !== undefined} />
          )}
          <span className="mx-head-name">{room.title}</span>
          {note !== null && <span className="mx-tag">演示</span>}
        </button>

        <div className="mx-head-actions">
          <div className="mx-v2-popover-anchor" data-mx-head-popover="">
            {focusPill !== null ? (
              <button
                type="button"
                className="mx-head-pill"
                aria-label="展开对话事项"
                aria-pressed={false}
                data-focus-card-toggle=""
                data-tone={focusPill.tone}
                data-has-faces={focusPill.faces.length > 0 || undefined}
                data-compact={focusPillCompact || undefined}
                data-tip={focusSummaryTip}
                data-tip-pos="below"
                onClick={toggleFocusCard}
              >
                {focusPill.faces.length > 0 && (
                  <span className="mx-head-pill-faces" aria-hidden="true">
                    {focusPill.faces.map((face) => (
                      <span key={face.id} className="mx-head-pill-face">
                        <AssistantFace
                          assistant={face}
                          size={18}
                          working={focusPill.tone === "run"}
                        />
                      </span>
                    ))}
                  </span>
                )}
                {focusPill.tone === "run" && (
                  <span className="mx-head-dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                )}
                {focusPill.tone === "warn" && (
                  <span className="mx-head-pill-dot" data-tone="warn" aria-hidden="true" />
                )}
                <span className="mx-head-pill-label">{focusPill.label}</span>
              </button>
            ) : (
              <Toggle
                className="relative"
                variant="ghost"
                size="sm"
                pressed={focusTogglePressed}
                onPressedChange={toggleFocusCard}
                aria-label="展开 / 收起对话事项"
                data-focus-card-toggle=""
                data-tip={focusPopoverVisible ? undefined : "展开 / 收起对话事项"}
                data-tip-pos="below"
              >
                <SquareMenuIcon className="size-4" />
              </Toggle>
            )}
            {focusPopoverVisible && (
              <ConversationFocusCard
                space={space}
                waitingTasks={waitingTasks}
                unansweredChoices={unansweredChoices}
                runningTasks={runningTasks}
                queuedTasks={queuedTasks}
                completedTasks={completedRoomTasks}
                mode="popover"
                actions={actions}
                onFocusMessage={focusMessage}
                onDismissPopover={() => setOpenMenu(null)}
              />
            )}
          </div>

          <button
            type="button"
            className="mx-icon-btn"
            aria-label="图片、文件和链接"
            data-tip={props.mediaOpen ? "收起图片、文件和链接" : "图片、文件和链接"}
            data-tip-pos="below"
            data-on={props.mediaOpen || undefined}
            data-media-drawer-toggle=""
            onClick={props.onToggleMedia}
          >
            <FolderOpenIcon className="size-4" />
          </button>

          <div className="mx-v2-popover-anchor" data-mx-head-popover="">
            <button
              type="button"
              className="mx-icon-btn relative"
              aria-label="置顶消息"
              data-tip={openMenu === "pins" ? undefined : "查看当前对话置顶消息"}
              data-tip-pos="below"
              data-on={openMenu === "pins" || undefined}
              onClick={() => setOpenMenu((m) => (m === "pins" ? null : "pins"))}
            >
              <PinIcon className="size-4" />
              {pinnedMessages.length > 0 && <span className="mx-pin-active-dot" />}
            </button>
            {openMenu === "pins" && (
              <div className="mx-head-popover mx-pins-popover" role="dialog" aria-label="置顶消息">
                <div className="mx-rtp-head">
                  <strong>置顶消息</strong>
                  <span className="mx-rtp-summary">{pinnedMessages.length} 条</span>
                </div>
                {pinnedMessages.length === 0 ? (
                  <div className="mx-rtp-empty">
                    暂无置顶消息。可将重要结论置顶在这里方便随时回看。
                  </div>
                ) : (
                  <div className="mx-rtp-list">
                    {pinnedMessages.map((msg) => (
                      <div key={msg.seq} className="mx-pin-item">
                        <div className="mx-pin-item-text">
                          {oneLine(msg.text) || "（卡片消息）"}
                        </div>
                        <button
                          type="button"
                          className="mx-icon-btn"
                          aria-label="取消置顶"
                          onClick={() => togglePinMessage(room.id, msg.seq)}
                        >
                          <XIcon className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {props.showRightPanelToggle && (
            <Toggle
              size="sm"
              pressed={props.rightPanelOpen}
              onPressedChange={props.onToggleRightPanel}
              aria-label="展开 / 收起右侧面板"
              data-right-panel-toggle=""
              data-tip={
                props.rightPanelShortcutLabel
                  ? `展开 / 收起右侧面板 (${props.rightPanelShortcutLabel})`
                  : "展开 / 收起右侧面板"
              }
              data-tip-pos="below"
            >
              <PanelRightIcon className="size-4" />
            </Toggle>
          )}
        </div>
      </header>
      <div className="mx-scroll-wrap">
        <div className="mx-scroll" key={room.id} ref={scrollRef}>
          <div className="mx-scroll-inner">
            {rows.length === 0 && (
              <div className="mx-empty">
                <MessageSquareIcon />
                <span>还没有消息</span>
                <span>
                  {room.kind === "channel" ? "@ 一个助手，它会在频道里接活" : "说一句，它就开始"}
                </span>
              </div>
            )}
            {rows}
          </div>
        </div>
        {focusInlineVisible && (
          <ConversationFocusCard
            space={space}
            waitingTasks={waitingTasks}
            unansweredChoices={unansweredChoices}
            runningTasks={runningTasks}
            queuedTasks={queuedTasks}
            completedTasks={completedRoomTasks}
            mode="inline"
            actions={actions}
            onFocusMessage={focusMessage}
          />
        )}
        {isAway && (
          <button
            type="button"
            className="mx-to-bottom"
            onClick={() => scrollToBottom()}
            aria-label="回到最新消息"
          >
            <ArrowDownIcon className="size-3.5" />
            <span>回到最新</span>
          </button>
        )}
      </div>
      <MessengerComposer
        space={space}
        room={room}
        environmentId={props.environmentId}
        demo={props.demo}
        sessions={props.sessions}
        actions={actions}
        userName={props.userName}
        replyTo={props.replyTo}
        onCancelReply={() => actions.replyTo(room.id, null)}
        onQuoteRef={(quote) => {
          quoteRef.current = quote;
        }}
        onAssistantMentionRef={(mention) => {
          assistantMentionRef.current = mention;
        }}
      />
      <BotSelectionToolbar viewport={scrollElement} onQuote={(text) => quoteRef.current(text)} />
    </div>
  );
}
