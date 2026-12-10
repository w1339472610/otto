import type { EnvironmentId, ServerProvider } from "@t3tools/contracts";
import {
  ArrowDownIcon,
  FileTextIcon,
  FolderOpenIcon,
  MessageSquareIcon,
  MoreHorizontalIcon,
  PanelRightIcon,
  PinIcon,
  SearchIcon,
  SquareMenuIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { isElectron } from "~/env";
import { observeResize } from "~/lib/observeResize";

import { ConversationFocusCard } from "./ConversationFocusCard";
import { RoomFace, AssistantFace } from "./Faces";
import { BotSelectionToolbar } from "./BotSelectionToolbar";
import { LoadEarlierMessages } from "./LoadEarlierMessages";
import { MessageItem, Star } from "./MessageItem";
import { MessengerComposer } from "./MessengerComposer";
import { useAutoScroll, useVisibleMessages } from "./messengerHooks";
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
import { THREAD_DETAILS_CARD_GAP } from "../chat/threadDetailsCardLayout";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuTrigger } from "../ui/menu";
import { Popover, PopoverCreateHandle, PopoverPopup, PopoverTrigger } from "../ui/popover";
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
  readonly summaryOpen?: boolean | undefined;
  readonly searchOpen?: boolean | undefined;
  readonly hasDrawer?: boolean | undefined;
  readonly rightPanelOpen: boolean;
  readonly showRightPanelToggle: boolean;
  readonly rightPanelShortcutLabel: string | null;
  readonly botSpace: BotSpaceConnection;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly onToggleSettings: () => void;
  readonly onToggleMedia: () => void;
  readonly onToggleSummary?: (() => void) | undefined;
  readonly onToggleSearch?: (() => void) | undefined;
  readonly onToggleRightPanel: () => void;
  readonly onFocusMessageRef?: ((focus: (seq: number) => void) => void) | undefined;
  readonly onRestoreDraftRef?: ((restore: (text: string) => boolean) => void) | undefined;
  /** The page runs on made-up content; the header says so. */
  readonly demo: boolean;
}) {
  const { space, room, now, actions } = props;
  const ui = useMessengerUiState();
  const [openMenu, setOpenMenu] = useState<"focus" | "pins" | null>(null);
  const [focusPopoverHandle] = useState(PopoverCreateHandle);
  const [convWidth, setConvWidth] = useState(0);
  const convMainRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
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
    if (openMenu !== "pins") return;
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
  const serverHiddenCount = space.olderMessageCounts?.[room.id] ?? 0;
  const loadingEarlier = props.botSpace.loadingEarlierChannelId === room.id;
  const {
    visible: visibleMain,
    hiddenCount,
    step: loadStep,
    loadEarlier,
    revealSeq,
  } = useVisibleMessages(room.id, main, {
    scrollElement,
    onBeforeLoadEarlier: pauseFollowing,
    serverHiddenCount,
    ...(props.botSpace.loadEarlierMessages === undefined
      ? {}
      : {
          onFetchEarlier: async (beforeSeq: number, limit: number) => {
            const result = await props.botSpace.loadEarlierMessages?.({
              channelId: room.id,
              beforeSeq,
              limit,
            });
            if (result === null || result === undefined) return null;
            return { oldestSeq: result.messages[0]?.seq, remaining: result.remaining };
          },
        }),
  });
  let day: string | null = null;
  const rows: ReactNode[] = [];
  visibleMain.forEach((message, index) => {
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
        grouped={isGrouped(message, visibleMain[index - 1])}
        joined={isGrouped(visibleMain[index + 1], message)}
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
  const activeRoomTasks = roomTasks.filter(({ task }) => task.archived !== true);
  const waitingTasks = activeRoomTasks.filter(({ task }) => task.status === "waiting");
  const runningTasks = activeRoomTasks.filter(({ task }) => task.status === "running");
  const queuedTasks = activeRoomTasks.filter(
    ({ task }) => task.status === "queued" || task.status === "waiting_dependency",
  );
  const completedRoomTasks = activeRoomTasks.filter(
    ({ task }) => task.status === "done" || task.status === "failed",
  );
  const settledRoomTasks = roomTasks.filter(({ task }) => task.archived === true);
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

  const pendingJumpSeqRef = useRef<number | null>(null);
  const jumpFlashTimerRef = useRef<number | null>(null);
  const jumpFlashElRef = useRef<HTMLElement | null>(null);

  const clearJumpFlash = () => {
    if (jumpFlashTimerRef.current !== null) {
      window.clearTimeout(jumpFlashTimerRef.current);
      jumpFlashTimerRef.current = null;
    }
    if (jumpFlashElRef.current !== null) {
      delete jumpFlashElRef.current.dataset.jumpFlash;
      jumpFlashElRef.current = null;
    }
  };

  const highlightAndScrollTo = (target: HTMLElement) => {
    pauseFollowing();
    target.scrollIntoView({ block: "center", behavior: "smooth" });
    clearJumpFlash();
    void target.offsetWidth;
    target.dataset.jumpFlash = "true";
    jumpFlashElRef.current = target;
    jumpFlashTimerRef.current = window.setTimeout(() => {
      delete target.dataset.jumpFlash;
      if (jumpFlashElRef.current === target) jumpFlashElRef.current = null;
      jumpFlashTimerRef.current = null;
    }, 1800);
  };

  const focusMessage = (seq?: number) => {
    if (seq === undefined) {
      scrollToBottom();
      return;
    }
    pauseFollowing();
    const existing = scrollElement?.querySelector<HTMLElement>(`[data-chat-msg="${seq}"]`);
    if (existing !== null && existing !== undefined) {
      pendingJumpSeqRef.current = null;
      highlightAndScrollTo(existing);
      return;
    }
    pendingJumpSeqRef.current = seq;
    void revealSeq(seq).then((found) => {
      if (!found && pendingJumpSeqRef.current === seq) {
        pendingJumpSeqRef.current = null;
      }
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- exposes focusMessage imperative callback to parent drawer
  useEffect(() => {
    props.onFocusMessageRef?.(focusMessage);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls to a requested message once it is rendered in the DOM
  useEffect(() => {
    const seq = pendingJumpSeqRef.current;
    if (seq === null || scrollElement === null || visibleMain.length === 0) return;
    const target = scrollElement.querySelector<HTMLElement>(`[data-chat-msg="${seq}"]`);
    if (target === null) return;
    pendingJumpSeqRef.current = null;
    pauseFollowing();
    target.scrollIntoView({ block: "center", behavior: "smooth" });
    if (jumpFlashTimerRef.current !== null) {
      window.clearTimeout(jumpFlashTimerRef.current);
      jumpFlashTimerRef.current = null;
    }
    if (jumpFlashElRef.current !== null) {
      delete jumpFlashElRef.current.dataset.jumpFlash;
      jumpFlashElRef.current = null;
    }
    void target.offsetWidth;
    target.dataset.jumpFlash = "true";
    jumpFlashElRef.current = target;
    jumpFlashTimerRef.current = window.setTimeout(() => {
      delete target.dataset.jumpFlash;
      if (jumpFlashElRef.current === target) jumpFlashElRef.current = null;
      jumpFlashTimerRef.current = null;
    }, 1800);
  }, [scrollElement, visibleMain.length, pauseFollowing]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears any pending jump highlight timer on unmount
  useEffect(() => {
    return () => {
      if (jumpFlashTimerRef.current !== null) {
        window.clearTimeout(jumpFlashTimerRef.current);
        jumpFlashTimerRef.current = null;
      }
      if (jumpFlashElRef.current !== null) {
        delete jumpFlashElRef.current.dataset.jumpFlash;
        jumpFlashElRef.current = null;
      }
    };
  }, []);

  const pinnedSeqs = ui.pinnedMessageSeqs[room.id] ?? [];
  const pinnedMessages = pinnedSeqs
    .map((seq) => space.messages.find((m) => m.roomId === room.id && m.seq === seq))
    .filter((m): m is MxMessage => m !== undefined);

  const autoReplyAssistant =
    room.kind === "channel" &&
    room.autoReplyAssistantId !== undefined &&
    room.members.includes(room.autoReplyAssistantId)
      ? assistantOf(space, room.autoReplyAssistantId)
      : undefined;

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
    sub =
      autoReplyAssistant !== undefined
        ? `${room.members.length - 1} 个助手 · ${autoReplyAssistant.name} 主动应答`
        : `${room.members.length - 1} 个助手`;
  }

  return (
    <div
      className="mx-conv-main"
      ref={convMainRef}
      data-focus-inline={focusInlineVisible ? "true" : undefined}
    >
      <header
        ref={headerRef}
        className={isElectron ? "mx-head drag-region" : "mx-head"}
        data-sheet-open={openMenu === "pins" ? "true" : undefined}
      >
        {openMenu === "pins" && (
          <div className="mx-sheet-backdrop" aria-hidden="true" onClick={() => setOpenMenu(null)} />
        )}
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
          <div className="mx-v2-popover-anchor">
            {(() => {
              const focusTrigger =
                focusPill !== null ? (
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
                    onClick={focusMode === "popover" ? undefined : toggleFocusCard}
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
                    onPressedChange={focusMode === "popover" ? undefined : toggleFocusCard}
                    aria-label="展开 / 收起对话事项"
                    data-focus-card-toggle=""
                    data-tip={focusPopoverVisible ? undefined : "展开 / 收起对话事项"}
                    data-tip-pos="below"
                  >
                    <SquareMenuIcon className="size-4" />
                  </Toggle>
                );
              return focusMode === "popover" ? (
                <PopoverTrigger handle={focusPopoverHandle} render={focusTrigger} />
              ) : (
                focusTrigger
              );
            })()}
          </div>

          {props.onToggleSearch !== undefined && (
            <button
              type="button"
              className="mx-icon-btn mx-desktop-only-action"
              aria-label="搜索聊天记录"
              data-tip={props.searchOpen ? "收起搜索聊天记录" : "搜索聊天记录"}
              data-tip-pos="below"
              data-on={props.searchOpen || undefined}
              data-search-drawer-toggle=""
              onClick={props.onToggleSearch}
            >
              <SearchIcon className="size-4" />
            </button>
          )}

          {room.kind === "channel" && props.onToggleSummary !== undefined && (
            <button
              type="button"
              className="mx-icon-btn mx-desktop-only-action relative"
              aria-label="频道总结"
              data-tip={props.summaryOpen ? "收起频道总结" : "频道总结"}
              data-tip-pos="below"
              data-on={props.summaryOpen || undefined}
              data-summary-drawer-toggle=""
              onClick={props.onToggleSummary}
            >
              <FileTextIcon className="size-4" />
              {room.summary !== undefined && room.summary.text.trim() !== "" && (
                <span className="mx-pin-active-dot" />
              )}
            </button>
          )}

          <button
            type="button"
            className="mx-icon-btn mx-desktop-only-action"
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
              className="mx-icon-btn mx-desktop-only-action relative"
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

          <Menu>
            <MenuTrigger
              render={
                <button
                  type="button"
                  className="mx-icon-btn mx-mobile-only-btn relative"
                  aria-label="更多对话操作"
                />
              }
            >
              <MoreHorizontalIcon className="size-4" />
              {pinnedMessages.length > 0 && <span className="mx-pin-active-dot" />}
            </MenuTrigger>
            <MenuPopup align="end">
              {props.onToggleSearch !== undefined && (
                <MenuItem onClick={props.onToggleSearch}>
                  <SearchIcon className="size-4" />
                  <MenuItemLabel>搜索聊天记录</MenuItemLabel>
                </MenuItem>
              )}
              {room.kind === "channel" && props.onToggleSummary !== undefined && (
                <MenuItem onClick={props.onToggleSummary}>
                  <FileTextIcon className="size-4" />
                  <MenuItemLabel>频道总结</MenuItemLabel>
                </MenuItem>
              )}
              <MenuItem onClick={props.onToggleMedia}>
                <FolderOpenIcon className="size-4" />
                <MenuItemLabel>图片、文件和链接</MenuItemLabel>
              </MenuItem>
              <MenuItem onClick={() => setOpenMenu("pins")}>
                <PinIcon className="size-4" />
                <MenuItemLabel>
                  {pinnedMessages.length > 0 ? `置顶消息 (${pinnedMessages.length})` : "置顶消息"}
                </MenuItemLabel>
              </MenuItem>
            </MenuPopup>
          </Menu>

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
            <LoadEarlierMessages
              hiddenCount={hiddenCount}
              step={loadStep}
              loading={loadingEarlier}
              onLoad={loadEarlier}
            />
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
            key={room.id}
            space={space}
            waitingTasks={waitingTasks}
            unansweredChoices={unansweredChoices}
            runningTasks={runningTasks}
            queuedTasks={queuedTasks}
            completedTasks={completedRoomTasks}
            settledTasks={settledRoomTasks}
            mode="inline"
            actions={actions}
            onFocusMessage={focusMessage}
          />
        )}
        <Popover
          handle={focusPopoverHandle}
          open={focusPopoverVisible}
          onOpenChange={(open) => {
            setOpenMenu((current) => {
              if (open) return "focus";
              return current === "focus" ? null : current;
            });
          }}
        >
          <PopoverPopup
            role="dialog"
            anchor={headerRef}
            align="end"
            alignOffset={THREAD_DETAILS_CARD_GAP - 8}
            collisionAvoidance={{ side: "shift", align: "shift", fallbackAxisSide: "none" }}
            side="bottom"
            sideOffset={0}
            variant="panel"
            padding="none"
          >
            {focusPopoverVisible ? (
              <div className="mx-popover-portal">
                <ConversationFocusCard
                  key={room.id}
                  space={space}
                  waitingTasks={waitingTasks}
                  unansweredChoices={unansweredChoices}
                  runningTasks={runningTasks}
                  queuedTasks={queuedTasks}
                  completedTasks={completedRoomTasks}
                  settledTasks={settledRoomTasks}
                  mode="popover"
                  actions={actions}
                  onFocusMessage={focusMessage}
                  onDismissPopover={() => setOpenMenu(null)}
                />
              </div>
            ) : null}
          </PopoverPopup>
        </Popover>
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
        sessionBusy={space.messages.some(
          (candidate) =>
            candidate.roomId === room.id &&
            candidate.thread === undefined &&
            candidate.state === "working" &&
            candidate.queued !== true,
        )}
        onCancelReply={() => actions.replyTo(room.id, null)}
        onQuoteRef={(quote) => {
          quoteRef.current = quote;
        }}
        onAssistantMentionRef={(mention) => {
          assistantMentionRef.current = mention;
        }}
        {...(props.onRestoreDraftRef === undefined
          ? {}
          : { onRestoreDraftRef: props.onRestoreDraftRef })}
      />
      <BotSelectionToolbar viewport={scrollElement} onQuote={(text) => quoteRef.current(text)} />
    </div>
  );
}
