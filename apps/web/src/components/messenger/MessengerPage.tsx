import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";

import { cn } from "~/lib/utils";
import { useComposerDraftStore } from "~/composerDraftStore";
import { RightPanelResizeHandle } from "~/components/preview/RightPanelResizeHandle";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { RESIZABLE_WIDTH_PROPERTY, useResizableWidth } from "~/hooks/useResizableWidth";
import { useStableCallback } from "~/hooks/useStableCallback";
import { shortcutLabelForCommand } from "~/keybindings";
import { observeResize } from "~/lib/observeResize";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "~/rightPanelLayout";
import {
  globalRightPanelRef,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "~/state/environments";
import { primaryServerKeybindingsAtom } from "~/state/server";

import { SidebarInset, useSidebar } from "../ui/sidebar";
import { MobileSpaceList } from "../mobile/MobileSpaceList";
import { MobileTabDock } from "../mobile/MobileTabDock";
import { MobileTasksTab } from "../mobile/MobileTasksTab";
import { AssistantsDrawer } from "./AssistantsDrawer";
import { ChannelMediaDrawer } from "./ChannelMediaDrawer";
import { ChannelNoticeDrawer } from "./ChannelNoticeDrawer";
import { ChannelSearchDrawer } from "./ChannelSearchDrawer";
import { ChannelSettingsDrawer } from "./ChannelSettingsDrawer";
import { ChannelTimelineDrawer } from "./ChannelTimelineDrawer";
import { MOCK_SESSIONS } from "./messengerMock";
import { MessengerConversation } from "./MessengerConversation";
import { QuoteChainPanel } from "./QuoteChainPanel";
import { SessionDrawer } from "./SessionDrawer";
import { TasksDrawer } from "./TasksDrawer";
import { ThreadPanel } from "./ThreadPanel";
import { adaptBotSnapshot } from "./adaptBotSnapshot";
import { FlashContext } from "./messengerContext";
import { useNow } from "./messengerHooks";
import {
  ME,
  roomLatestSeq,
  roomMessage,
  spaceTasks,
  splitAttachments,
  type MxActions,
  type MxMessage,
  type MxSession,
  type MxSpace,
} from "./messengerModel";
import {
  getLoadedAt,
  setLastBotReturn,
  setLastRoomId,
  triggerModeSlide,
  updateMockSpace,
  useMessengerUiState,
} from "./messengerUiStore";
import { useBotSpace } from "./useBotSpace";
import { useMentionSessions } from "./useMentionSessions";
import { useOpenThread } from "./useOpenThread";
import { useTopicSidebarFold } from "./useTopicSidebarFold";

const DRAWER_WIDTH_KEY = "mx-drawer-width";
const DRAWER_WIDTH_MIN = 300;
const DRAWER_WIDTH_MAX = 720;
const DRAWER_WIDTH_DEFAULT = 440;
const MAIN_CONVERSATION_MIN_WIDTH = 320;

/** What the address carries. */
export interface MessengerSearch {
  readonly channel?: string;
  readonly thread?: number;
  readonly chain?: number;
  readonly tasks?: "1";
  readonly settings?: "1";
  readonly media?: "1";
  readonly timeline?: "1";
  readonly notice?: "1";
  readonly search?: "1";
  /** Opens the blank assistant form inside the settings drawer. */
  readonly create?: "assistant";
  readonly mock?: "1";
}

export function parseMessengerSearch(raw: Record<string, unknown>): MessengerSearch {
  return {
    ...(typeof raw.channel === "string" && raw.channel ? { channel: raw.channel } : {}),
    ...(typeof raw.thread === "number" && Number.isFinite(raw.thread)
      ? { thread: raw.thread }
      : {}),
    ...(typeof raw.chain === "number" && Number.isFinite(raw.chain) ? { chain: raw.chain } : {}),
    ...(raw.tasks === "1" || raw.tasks === 1 ? { tasks: "1" } : {}),
    ...(raw.settings === "1" || raw.settings === 1 ? { settings: "1" } : {}),
    ...(raw.media === "1" || raw.media === 1 ? { media: "1" } : {}),
    ...(raw.timeline === "1" || raw.timeline === 1 ? { timeline: "1" } : {}),
    ...(raw.notice === "1" || raw.notice === 1 ? { notice: "1" } : {}),
    ...(raw.search === "1" || raw.search === 1 ? { search: "1" } : {}),
    ...(raw.create === "assistant" ? { create: "assistant" } : {}),
    // The router reads a bare number as a number, so `mock=1` arrives as `1`.
    ...(raw.mock === "1" || raw.mock === 1 ? { mock: "1" } : {}),
  };
}

export function parseMessengerSearchFromHref(href: string | null): MessengerSearch | null {
  if (!href) return null;
  try {
    const url = new URL(href, "http://localhost");
    if (!url.pathname.startsWith("/space")) return null;
    const raw: Record<string, unknown> = {};
    for (const [key, value] of url.searchParams.entries()) {
      raw[key] = key === "thread" || key === "chain" ? Number(value) : value;
    }
    return parseMessengerSearch(raw);
  } catch {
    return null;
  }
}

const DEMO_ANSWER = "这是页面效果的演示数据。去掉地址里的 mock=1 即可连接真实的助手服务。";

function nextSeq(space: MxSpace): number {
  return space.messages.reduce((largest, message) => Math.max(largest, message.seq), 0) + 1;
}

function patchMessage(
  space: MxSpace,
  seq: number,
  patch: (message: MxMessage) => MxMessage,
): MxSpace {
  return {
    ...space,
    messages: space.messages.map((message) => (message.seq === seq ? patch(message) : message)),
  };
}

/**
 * The messenger: the list of conversations, one of them open, and a drawer for tasks, topics,
 * or assistant settings beside it. Defaults to live server state; `?mock=1` shows demo content.
 */
export function MessengerPage(props: {
  readonly search: MessengerSearch;
  readonly onSearch: (next: MessengerSearch, options?: { readonly replace?: boolean }) => void;
  readonly background?: boolean;
  readonly hidden?: boolean;
  readonly onSessionPresentChange?: (present: boolean) => void;
}) {
  const { search, background = false, hidden = false } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const isMock = search.mock === "1";
  const botSpace = useBotSpace(!isMock);
  const openThread = useOpenThread();
  const environmentId = usePrimaryEnvironmentId();
  const providersByEnvironment = useEnvironmentProviders();
  const providers = environmentId === null ? [] : (providersByEnvironment.get(environmentId) ?? []);
  const ui = useMessengerUiState();
  const sidebar = useSidebar();
  const { isMobile: sidebarIsMobile, open: sidebarOpen, setOpen: setSidebarOpen } = sidebar;
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const prefersRightPanelSheet = useMediaQuery(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY);
  const globalPanelRef = environmentId !== null ? globalRightPanelRef(environmentId) : null;
  const globalRightPanelState = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, globalPanelRef),
  );
  const globalRightPanelOpen = globalRightPanelState.isOpen;
  const inlineRightPanelOpen =
    globalRightPanelOpen && (!prefersRightPanelSheet || globalRightPanelState.maximized === true);
  const rightPanelShortcutLabel = shortcutLabelForCommand(keybindings, "rightPanel.toggle");

  const [reply, setReply] = useState<{ room: string; seq: number | null } | null>(null);
  const [sessionTarget, setSessionTarget] = useState<
    | { readonly kind: "task"; readonly taskId: string }
    | {
        readonly kind: "thread";
        readonly threadId: string;
        readonly title: string;
        readonly subtitle?: string | undefined;
      }
    | null
  >(null);
  const [drawerExpanded, setDrawerExpanded] = useState(false);
  const [inboxScope, setInboxScope] = useState<"all" | "room">("all");
  const narrowDrawerLayout = useMediaQuery("(max-width: 1100px)");
  const [deskWidth, setDeskWidth] = useState<number | null>(null);
  const [settingsAssistantId, setSettingsAssistantId] = useState<string | null>(null);
  const [settingsInitialRoutineId, setSettingsInitialRoutineId] = useState<string | null>(null);
  const [prevSearchNavKey, setPrevSearchNavKey] = useState(
    () => `${search.channel ?? ""}\0${search.thread ?? ""}`,
  );
  const searchNavKey = `${search.channel ?? ""}\0${search.thread ?? ""}`;
  if (searchNavKey !== prevSearchNavKey) {
    setPrevSearchNavKey(searchNavKey);
    setSessionTarget(null);
    setDrawerExpanded(false);
    setSettingsAssistantId(null);
    setSettingsInitialRoutineId(null);
  }
  const [toast, setToast] = useState<{ text: string; at: number } | null>(null);
  const timers = useRef<number[]>([]);
  const focusMessageRef = useRef<(seq: number) => void>(() => {});
  const pendingRoomJumpRef = useRef<{ readonly roomId: string; readonly seq: number } | null>(null);
  const mainRestoreDraftRef = useRef<(text: string) => boolean>(() => false);
  const threadRestoreDraftRef = useRef<(text: string) => boolean>(() => false);
  const deskRef = useRef<HTMLDivElement>(null);
  const attachDesk = useStableCallback((node: HTMLDivElement | null) => {
    if (node === null) return;
    deskRef.current = node;
    const measure = () => {
      if (node.clientWidth > 0) setDeskWidth(node.clientWidth);
    };
    measure();
    const stop = observeResize(node, measure);
    return () => {
      stop();
      deskRef.current = null;
    };
  });

  const liveTicking = isMock
    ? ui.mockSpace.messages.some(
        (message) => message.state === "working" && message.queued !== true,
      )
    : botSpace.snapshot !== null &&
      (botSpace.snapshot.messages.some(
        (message) => message.card?.state === "working" && message.card.queued !== true,
      ) ||
        botSpace.snapshot.tasks.some(
          (task) => task.status === "running" || task.status === "waiting",
        ));

  const now = useNow(getLoadedAt(), liveTicking);

  const space: MxSpace | null = isMock
    ? ui.mockSpace
    : botSpace.snapshot === null
      ? null
      : adaptBotSnapshot(botSpace.snapshot, now);
  const liveSessions = useMentionSessions(!isMock);
  const mentionSessions: ReadonlyArray<MxSession> = isMock ? MOCK_SESSIONS : liveSessions;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the toast and demo timers started while the page is mounted
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) window.clearTimeout(timer);
    };
  }, []);

  const flash = (text: string) => {
    setToast({ text, at: Date.now() });
    const timer = window.setTimeout(() => setToast(null), 2200);
    timers.current.push(timer);
  };

  const go = (next: MessengerSearch, options?: { readonly replace?: boolean }) => {
    setSessionTarget(null);
    setDrawerExpanded(false);
    setSettingsAssistantId(null);
    if (next.channel) setLastRoomId(next.channel);
    props.onSearch(
      { ...(search.mock !== undefined ? { mock: search.mock } : {}), ...next },
      options,
    );
  };

  const savedRoomId = search.channel ?? ui.lastRoomId;
  const mostRecentRoom =
    space === null
      ? undefined
      : [...space.rooms].toSorted((left, right) => right.lastAt - left.lastAt)[0];
  const room =
    space === null
      ? undefined
      : (space.rooms.find((item) => item.id === savedRoomId) ?? mostRecentRoom ?? space.rooms[0]);

  const activeRoomId = room?.id;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers the last viewed conversation across navigations back to /space
  useEffect(() => {
    if (activeRoomId !== undefined) setLastRoomId(activeRoomId);
  }, [activeRoomId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- completes a cross-room search jump after navigating to the target room
  useEffect(() => {
    const pending = pendingRoomJumpRef.current;
    if (pending === null || pending.roomId !== activeRoomId) return;
    pendingRoomJumpRef.current = null;
    focusMessageRef.current(pending.seq);
  }, [activeRoomId]);

  const lastSeqInRoom = space !== null && room !== undefined ? roomLatestSeq(space, room.id) : 0;

  const mobileListMode =
    sidebarIsMobile &&
    search.channel === undefined &&
    search.thread === undefined &&
    search.chain === undefined &&
    search.tasks !== "1" &&
    search.settings !== "1" &&
    search.media !== "1" &&
    search.timeline !== "1" &&
    search.notice !== "1" &&
    search.search !== "1" &&
    sessionTarget === null;

  const mobileTasksTabMode =
    sidebarIsMobile &&
    search.channel === undefined &&
    search.thread === undefined &&
    search.chain === undefined &&
    search.tasks === "1" &&
    search.settings !== "1" &&
    search.media !== "1" &&
    search.timeline !== "1" &&
    search.notice !== "1" &&
    search.search !== "1" &&
    sessionTarget === null;

  const lastReadRef = useRef<string>("");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- marks the open channel read on the server when unread messages are viewed
  useEffect(() => {
    if (
      background ||
      hidden ||
      mobileListMode ||
      mobileTasksTabMode ||
      isMock ||
      room === undefined ||
      room.unread === 0 ||
      lastSeqInRoom === 0
    )
      return;
    const key = `${room.id}:${lastSeqInRoom}`;
    if (lastReadRef.current === key) return;
    lastReadRef.current = key;
    void botSpace
      .command({ type: "markRead", channelId: room.id, seq: lastSeqInRoom })
      .then((error) => {
        if (error !== null && lastReadRef.current === key) {
          lastReadRef.current = "";
        }
      });
  }, [
    background,
    hidden,
    mobileListMode,
    mobileTasksTabMode,
    isMock,
    room,
    lastSeqInRoom,
    botSpace,
  ]);

  const root =
    space !== null && search.thread !== undefined
      ? space.messages.find(
          (message) => message.seq === search.thread && message.roomId === room?.id,
        )
      : undefined;
  const chainRoot =
    space !== null && search.chain !== undefined
      ? space.messages.find(
          (message) =>
            message.seq === search.chain &&
            message.roomId === room?.id &&
            message.thread === undefined,
        )
      : undefined;
  const panel =
    root !== undefined
      ? "thread"
      : chainRoot !== undefined
        ? "chain"
        : search.tasks === "1"
          ? "tasks"
          : search.settings === "1"
            ? "settings"
            : search.media === "1"
              ? "media"
              : search.timeline === "1"
                ? "timeline"
                : search.notice === "1"
                  ? "notice"
                  : search.search === "1"
                    ? "search"
                    : "none";
  const sessionEntry =
    sessionTarget?.kind === "task" && space !== null
      ? spaceTasks(space).find(({ task }) => task.id === sessionTarget.taskId)
      : undefined;
  const activeSessionThreadId =
    sessionTarget?.kind === "task"
      ? (sessionEntry?.task.threadId ?? null)
      : sessionTarget?.kind === "thread"
        ? sessionTarget.threadId
        : null;
  const showingSession = activeSessionThreadId !== null && environmentId !== null;
  const sessionPresent = showingSession && !background && !hidden;
  const reportSessionPresent = props.onSessionPresentChange;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the parent-owned mobile dock in step with child session visibility
  useLayoutEffect(() => {
    reportSessionPresent?.(sessionPresent);
    return () => reportSessionPresent?.(false);
  }, [reportSessionPresent, sessionPresent]);
  const drawerFraction =
    !showingSession && (panel === "tasks" || panel === "settings")
      ? 0.38
      : narrowDrawerLayout
        ? 0.44
        : 0.46;
  const availableWidth = deskWidth ?? Infinity;
  const showingTopic = (panel === "thread" || panel === "chain") && !showingSession;
  const topicFillsConversation =
    showingTopic && availableWidth < DRAWER_WIDTH_MIN + MAIN_CONVERSATION_MIN_WIDTH;
  const proportionalWidth = Math.floor(availableWidth * drawerFraction);
  const defaultWidth = Math.min(narrowDrawerLayout ? 420 : DRAWER_WIDTH_DEFAULT, proportionalWidth);
  const minWidth = showingTopic ? DRAWER_WIDTH_MIN : Math.min(DRAWER_WIDTH_MIN, defaultWidth);
  const maxWidth = Math.max(
    minWidth,
    Math.min(
      DRAWER_WIDTH_MAX,
      showingTopic ? availableWidth - MAIN_CONVERSATION_MIN_WIDTH : proportionalWidth,
    ),
  );
  const {
    width: drawerWidth,
    setWidth: setDrawerWidth,
    handlers: drawerResizeHandlers,
  } = useResizableWidth({
    storageKey: DRAWER_WIDTH_KEY,
    defaultWidth,
    minWidth,
    maxWidth,
    edge: "left",
  });
  const replyTo =
    space !== null && reply !== null && reply.room === room?.id && reply.seq !== null
      ? (roomMessage(space, reply.room, reply.seq) ?? null)
      : null;
  const topicVisible = (panel === "thread" || panel === "chain") && !hidden && !sidebarIsMobile;
  useTopicSidebarFold({
    deskRef,
    topicVisible,
    sidebar: { open: sidebarOpen, setOpen: setSidebarOpen },
  });
  /** Demo-only simulated assistant reply when `?mock=1`. */
  const answerLater = (roomId: string, askSeq: number, thread: number | undefined, by: string) => {
    const name = ui.mockSpace.assistants.find((assistant) => assistant.id === by)?.name ?? "助手";
    const liveSeq = nextSeq(ui.mockSpace) + 1;
    const after = (ms: number, run: () => void) => {
      timers.current.push(window.setTimeout(run, ms));
    };
    after(600, () => {
      const live: MxMessage = {
        seq: liveSeq,
        roomId,
        by,
        at: Date.now(),
        text: "",
        kind: "answer",
        replyTo: askSeq,
        ...(thread === undefined ? {} : { thread }),
        state: "working",
        notes: ["收到，先看一眼相关的文件"],
        trail: [{ k: "read", target: "2 个文件" }],
      };
      updateMockSpace((current) => ({
        ...current,
        messages: [...current.messages, live],
      }));
    });
    after(7000, () => {
      updateMockSpace((current) =>
        patchMessage(current, liveSeq, (message) => ({
          ...message,
          state: "done",
          tookMs: 7000,
          notes: ["读了 2 个文件，看了最近的改动", "写了回答"],
          trail: [
            { k: "read", target: "2 个文件" },
            { k: "git", target: "4 次提交" },
            { k: "write" },
          ],
          text: DEMO_ANSWER.replace("{name}", name),
        })),
      );
    });
  };

  if (space === null) {
    return (
      <SidebarInset
        className={cn("h-dvh! min-h-0! overflow-hidden", hidden && "hidden")}
        inert={background || hidden}
      >
        <div className="mx-root">
          <div className="mx-empty" style={{ flex: 1 }}>
            <span>
              {botSpace.error !== null ? `连接空间失败：${botSpace.error}` : "正在连接空间…"}
            </span>
          </div>
          {sidebarIsMobile && !hidden ? (
            <MobileTabDock activeTab={search.tasks === "1" ? "tasks" : "space"} />
          ) : null}
        </div>
      </SidebarInset>
    );
  }

  const actions: MxActions = {
    openRoom(roomId) {
      if (!space.rooms.some((candidate) => candidate.id === roomId)) {
        const assistant = space.assistants.find((item) => `dm-${item.id}` === roomId);
        if (assistant === undefined) return;
        if (isMock) {
          updateMockSpace((current) => ({
            ...current,
            rooms: [
              {
                id: roomId,
                kind: "dm",
                title: assistant.name,
                assistantId: assistant.id,
                members: [ME, assistant.id],
                lastAt: current.now,
                unread: 0,
              },
              ...current.rooms,
            ],
          }));
        } else {
          void botSpace.command({ type: "openDm", assistantId: assistant.id }).then((err) => {
            if (err !== null) flash(err);
          });
        }
      }
      go({ channel: roomId }, sidebarIsMobile ? { replace: false } : undefined);
    },
    openThread(roomId, seq) {
      go({ channel: roomId, thread: seq }, sidebarIsMobile ? { replace: false } : undefined);
    },
    openQuoteChain(roomId, seq) {
      go({ channel: roomId, chain: seq }, sidebarIsMobile ? { replace: false } : undefined);
    },
    closePanel() {
      if (sidebarIsMobile && search.channel === undefined) {
        go({});
        return;
      }
      go(room === undefined ? {} : { channel: room.id });
    },
    openTasks() {
      setInboxScope("all");
      go(room === undefined ? { tasks: "1" } : { channel: room.id, tasks: "1" });
    },
    openInbox(options) {
      setInboxScope(options?.scope ?? "all");
      go(room === undefined ? { tasks: "1" } : { channel: room.id, tasks: "1" });
    },
    openAssistantSettings(assistantId) {
      go(room === undefined ? { settings: "1" } : { channel: room.id, settings: "1" });
      setSettingsAssistantId(assistantId);
    },
    replyTo(roomId, seq) {
      if (seq !== null && space !== null) {
        const target = roomMessage(space, roomId, seq);
        const isTopicMessage =
          target !== undefined &&
          (target.thread !== undefined ||
            target.kind === "dispatch" ||
            target.kind === "task-mirror" ||
            space.messages.some(
              (candidate) => candidate.roomId === roomId && candidate.thread === target.seq,
            ));
        if (isTopicMessage) {
          flash("话题消息不能再被引用");
          return;
        }
      }
      setReply({ room: roomId, seq });
    },
    toggleReaction(roomId, seq, word) {
      if (!isMock) {
        void botSpace
          .command({ type: "toggleReaction", channelId: roomId, seq, word })
          .then((err) => {
            if (err !== null) flash(err);
          });
        return;
      }
      updateMockSpace((current) =>
        patchMessage(current, seq, (message) => {
          const reacts = [...(message.reacts ?? [])];
          const mine = reacts.find((react) => react.word === word);
          if (mine === undefined) return { ...message, reacts: [...reacts, { word, who: [ME] }] };
          const who = mine.who.includes(ME)
            ? mine.who.filter((id) => id !== ME)
            : [...mine.who, ME];
          return {
            ...message,
            reacts:
              who.length === 0
                ? reacts.filter((react) => react.word !== word)
                : reacts.map((react) => (react.word === word ? { ...react, who } : react)),
          };
        }),
      );
    },
    answer(roomId, seq, label) {
      if (!isMock) {
        void botSpace
          .command({
            type: "answerCard",
            channelId: roomId,
            seq,
            answer: label,
          })
          .then((err) => {
            if (err !== null) flash(err);
          });
        return;
      }
      const card = space.messages.find((message) => message.seq === seq);
      const said: MxMessage = {
        seq: nextSeq(space),
        roomId,
        by: ME,
        at: Date.now(),
        text: label,
        kind: "text",
        ...(card?.choice !== undefined ? { replyTo: seq } : {}),
      };
      updateMockSpace((current) => ({
        ...current,
        messages: [
          ...current.messages.map((message) =>
            message.seq === seq && message.choice !== undefined
              ? { ...message, choice: { ...message.choice, answer: label } }
              : message,
          ),
          said,
        ],
      }));
    },
    archiveTask(taskId, archived) {
      if (isMock) {
        updateMockSpace((current) => ({
          ...current,
          messages: current.messages.map((message) =>
            message.task?.id === taskId
              ? { ...message, task: { ...message.task, archived } }
              : message,
          ),
        }));
        return;
      }
      void botSpace.command({ type: "archiveTask", taskId, archived }).then((err) => {
        if (err !== null) flash(err);
      });
    },
    setTaskAttention(taskId, needsYou, reason) {
      if (isMock) {
        updateMockSpace((current) => ({
          ...current,
          messages: current.messages.map((message) => {
            if (message.task?.id !== taskId) return message;
            const {
              needsYou: _oldNeedsYou,
              needsYouReason: _oldReason,
              snoozedUntil: _oldSnooze,
              ...restTask
            } = message.task;
            return {
              ...message,
              task: {
                ...restTask,
                ...(needsYou
                  ? {
                      archived: false,
                      needsYou: true,
                      ...(reason !== undefined ? { needsYouReason: reason } : {}),
                    }
                  : {}),
              },
            };
          }),
        }));
        return;
      }
      void botSpace
        .command({
          type: "setTaskAttention",
          taskId,
          needsYou,
          ...(reason === undefined ? {} : { reason }),
        })
        .then((err) => {
          if (err !== null) flash(err);
        });
    },
    snoozeTask(taskId, snoozedUntil) {
      const parsedUntil = snoozedUntil === null ? undefined : Date.parse(snoozedUntil);
      if (isMock) {
        updateMockSpace((current) => ({
          ...current,
          messages: current.messages.map((message) => {
            if (message.task?.id !== taskId) return message;
            const { snoozedUntil: _oldSnooze, ...restTask } = message.task;
            return {
              ...message,
              task:
                parsedUntil !== undefined && !Number.isNaN(parsedUntil)
                  ? { ...restTask, snoozedUntil: parsedUntil }
                  : restTask,
            };
          }),
        }));
        return;
      }
      void botSpace.command({ type: "snoozeTask", taskId, snoozedUntil }).then((err) => {
        if (err !== null) flash(err);
      });
    },
    actDigestItem(roomId, seq, itemId, action, snoozedUntil) {
      if (isMock) {
        updateMockSpace((current) => ({
          ...current,
          messages: current.messages.map((message) => {
            if (message.roomId !== roomId || message.seq !== seq || message.digest === undefined) {
              return message;
            }
            return {
              ...message,
              digest: {
                ...message.digest,
                items: message.digest.items.map((item) => {
                  if (item.id !== itemId) return item;
                  const { snoozedUntil: _old, ...rest } = item;
                  if (action === "done") return { ...rest, status: "done" as const };
                  if (action === "snooze") {
                    return {
                      ...rest,
                      status: "snoozed" as const,
                      ...(snoozedUntil === undefined ? {} : { snoozedUntil }),
                    };
                  }
                  if (action === "reopen_auto") {
                    return { ...rest, tier: "needs_you" as const, status: "open" as const };
                  }
                  return { ...rest, status: "open" as const };
                }),
              },
            };
          }),
        }));
        return;
      }
      void botSpace
        .command({
          type: "actDigestItem",
          channelId: roomId,
          seq,
          itemId,
          action,
          ...(snoozedUntil === undefined ? {} : { snoozedUntil }),
        })
        .then((err) => {
          if (err !== null) flash(err);
        });
    },
    renameTask(taskId, title) {
      const trimmed = title.trim();
      if (!trimmed) return;
      if (isMock) {
        updateMockSpace((current) => ({
          ...current,
          messages: current.messages.map((message) =>
            message.task?.id === taskId
              ? {
                  ...message,
                  task: {
                    ...message.task,
                    title: trimmed,
                    ...(message.task.sessionTitle !== undefined ? { sessionTitle: trimmed } : {}),
                  },
                }
              : message,
          ),
        }));
        flash("已重命名");
        return;
      }
      void botSpace.command({ type: "renameTask", taskId, title: trimmed }).then((err) => {
        if (err !== null) flash(err);
        else flash("已重命名");
      });
    },
    async send(roomId, text, thread, attachments, delivery, explicitReplyToSeq) {
      const targetReplySeq =
        thread !== undefined
          ? undefined
          : (explicitReplyToSeq ??
            (reply !== null && reply.room === roomId && reply.seq !== null
              ? reply.seq
              : undefined));
      if (thread === undefined && explicitReplyToSeq === undefined) {
        setReply({ room: roomId, seq: null });
      }
      const carried = attachments ?? [];
      if (!isMock) {
        const clientRef = `c-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const failure = await botSpace.command({
          type: "postMessage",
          channelId: roomId,
          text,
          ...(targetReplySeq !== undefined ? { replyTo: targetReplySeq } : {}),
          ...(thread !== undefined ? { thread } : {}),
          ...(carried.length === 0 ? {} : { attachments: carried.map((item) => item.attachment) }),
          ...(delivery === undefined ? {} : { delivery }),
          clientRef,
        });
        if (failure !== null) flash(failure);
        return failure;
      }
      const currentRoom = space.rooms.find((item) => item.id === roomId);
      const seq = nextSeq(space);
      const mentionPool =
        currentRoom?.kind === "channel"
          ? space.assistants.filter((assistant) => currentRoom.members.includes(assistant.id))
          : thread !== undefined
            ? space.assistants
            : space.assistants.filter((assistant) => assistant.id === currentRoom?.assistantId);
      const mentions = mentionPool
        .map((assistant) => ({
          assistant,
          index: text.indexOf(`@${assistant.name}`),
        }))
        .filter((hit) => hit.index >= 0)
        .toSorted((left, right) => left.index - right.index)
        .map((hit) => hit.assistant.id);
      const { pictures, files } = splitAttachments(carried);
      const sent: MxMessage = {
        seq,
        roomId,
        by: ME,
        at: Date.now(),
        text,
        kind: "text",
        ...(thread === undefined ? {} : { thread }),
        ...(mentions.length > 0 ? { mentions } : {}),
        ...(pictures.length === 0 ? {} : { pictures }),
        ...(files.length === 0 ? {} : { files }),
        ...(targetReplySeq !== undefined ? { replyTo: targetReplySeq } : {}),
      };
      updateMockSpace((current) => ({
        ...current,
        rooms: current.rooms.map((item) =>
          item.id === roomId ? { ...item, lastAt: Date.now(), unread: 0 } : item,
        ),
        messages: [...current.messages, sent],
      }));
      const topicRoot =
        thread === undefined
          ? undefined
          : space.messages.find((message) => message.roomId === roomId && message.seq === thread);
      const defaultAssistant =
        currentRoom?.kind === "dm"
          ? currentRoom.assistantId
          : currentRoom?.autoReplyAssistantId !== undefined &&
              currentRoom.members.includes(currentRoom.autoReplyAssistantId)
            ? currentRoom.autoReplyAssistantId
            : undefined;
      const asked =
        mentions[0] ??
        topicRoot?.task?.doerId ??
        defaultAssistant ??
        space.assistants.find(
          (assistant) =>
            assistant.id === topicRoot?.by && (currentRoom?.members.includes(assistant.id) ?? true),
        )?.id;
      if (asked !== undefined && text !== "") answerLater(roomId, seq, thread, asked);
      return null;
    },
    openSession(taskId) {
      const entry = spaceTasks(space).find(({ task }) => task.id === taskId);
      const task = entry?.task;
      if (isMock) {
        flash(
          task?.sessionTitle === undefined
            ? "演示：这里会在右侧栏切换到这次工作的会话"
            : `演示：这里会在右侧栏切换到「${task.sessionTitle}」的会话`,
        );
        return;
      }
      if (task?.threadId) {
        if (environmentId !== null) {
          setSessionTarget({ kind: "task", taskId: task.id });
        } else {
          if (room) {
            setLastBotReturn({
              roomId: room.id,
              roomTitle: room.title,
              ...(entry?.recordSeq !== undefined ? { threadSeq: entry.recordSeq } : {}),
            });
          }
          triggerModeSlide("to-sessions");
          openThread(task.threadId);
        }
      } else {
        flash("这件任务还没有关联的会话");
      }
    },
    openThreadSession(threadId, title, subtitle) {
      if (isMock) {
        flash(`演示：这里会在右侧栏打开「${title}」的会话`);
        return;
      }
      if (environmentId !== null) {
        setSessionTarget({ kind: "thread", threadId, title, subtitle });
      } else {
        if (room) {
          setLastBotReturn({ roomId: room.id, roomTitle: room.title });
        }
        triggerModeSlide("to-sessions");
        openThread(threadId);
      }
    },
    sendToSession(threadId, title, text) {
      if (isMock) {
        flash(`演示：已将内容填入会话「${title}」`);
        return;
      }
      if (environmentId !== null) {
        const ref = scopeThreadRef(environmentId, ThreadId.make(threadId));
        const store = useComposerDraftStore.getState();
        const existing = store.draftsByThreadKey[scopedThreadKey(ref)]?.prompt.trim() ?? "";
        const nextPrompt = existing === "" ? text : `${existing}\n\n${text}`;
        store.setPrompt(ref, nextPrompt);
        setSessionTarget({ kind: "thread", threadId, title });
        flash(`已填入会话「${title}」的输入框`);
      } else {
        openThread(threadId);
      }
    },
    recallMessage(roomId, seq) {
      const recalled = space.messages.find(
        (message) => message.roomId === roomId && message.seq === seq,
      );
      const restoreRecalled = () => {
        if (recalled === undefined || recalled.by !== ME) return;
        if (recalled.text.trim() !== "") {
          if (recalled.thread !== undefined) {
            if (panel === "thread" && root?.seq === recalled.thread) {
              threadRestoreDraftRef.current(recalled.text);
            }
          } else if (room?.id === roomId) {
            mainRestoreDraftRef.current(recalled.text);
          }
        }
        if (recalled.thread === undefined && recalled.replyTo !== undefined) {
          setReply({ room: roomId, seq: recalled.replyTo });
        }
      };
      if (isMock) {
        updateMockSpace((current) =>
          patchMessage(current, seq, (message) => ({
            seq: message.seq,
            roomId: message.roomId,
            by: "host",
            at: message.at,
            text: `${message.by === ME ? "你" : (current.assistants.find((a) => a.id === message.by)?.name ?? message.by)} 撤回了一条消息`,
            kind: "text",
            ...(message.thread === undefined ? {} : { thread: message.thread }),
          })),
        );
        restoreRecalled();
        flash("已撤回");
        return;
      }
      void botSpace.command({ type: "recallMessage", channelId: roomId, seq }).then((err) => {
        if (err !== null) {
          flash(err);
          return;
        }
        restoreRecalled();
        flash("已撤回");
      });
    },
    deleteMessage(roomId, seq) {
      if (search.thread === seq && room?.id === roomId) {
        go({ channel: roomId });
      }
      if (isMock) {
        updateMockSpace((current) => ({
          ...current,
          messages: current.messages.filter(
            (message) =>
              !(message.roomId === roomId && (message.seq === seq || message.thread === seq)),
          ),
        }));
        flash("已彻底删除");
        return;
      }
      void botSpace.command({ type: "deleteMessage", channelId: roomId, seq }).then((err) => {
        if (err !== null) flash(err);
        else flash("已彻底删除");
      });
    },
    createChannel(name, memberIds) {
      if (isMock) {
        flash("演示模式暂不支持新建频道");
        return;
      }
      void botSpace
        .command({
          type: "createChannel",
          name,
          ...(memberIds !== undefined ? { memberIds } : {}),
        })
        .then((err) => {
          if (err !== null) flash(err);
          else flash(`已创建频道「${name}」`);
        });
    },
    updateChannelMembers(roomId, memberIds) {
      if (isMock) {
        updateMockSpace((current) => ({
          ...current,
          rooms: current.rooms.map((candidate) => {
            if (candidate.id !== roomId) return candidate;
            const { autoReplyAssistantId: prevAutoReply, ...withoutAutoReply } = candidate;
            const keepAutoReply = prevAutoReply !== undefined && memberIds.includes(prevAutoReply);
            return {
              ...withoutAutoReply,
              members: [ME, ...memberIds],
              ...(keepAutoReply ? { autoReplyAssistantId: prevAutoReply } : {}),
            };
          }),
        }));
        flash("已更新频道助手");
        return;
      }
      void botSpace
        .command({
          type: "updateChannel",
          channelId: roomId,
          memberIds,
        })
        .then((err) => {
          if (err !== null) flash(err);
          else flash("已更新频道助手");
        });
    },
    updateChannel(roomId, patch) {
      const successText =
        patch.notice !== undefined &&
        patch.name === undefined &&
        patch.avatar === undefined &&
        patch.autoReplyAssistantId === undefined &&
        patch.autoFollowUp === undefined
          ? patch.notice === null || patch.notice.trim() === ""
            ? "已清空群公告"
            : "已保存群公告"
          : patch.autoFollowUp !== undefined &&
              patch.name === undefined &&
              patch.avatar === undefined &&
              patch.autoReplyAssistantId === undefined
            ? patch.autoFollowUp
              ? "已开启任务自动推进"
              : "已关闭任务自动推进"
            : patch.autoReplyAssistantId !== undefined &&
                patch.name === undefined &&
                patch.avatar === undefined
              ? patch.autoReplyAssistantId === null
                ? "已关闭主动应答"
                : "已更新主动应答助手"
              : "已更新频道设置";
      if (isMock) {
        updateMockSpace((current) => ({
          ...current,
          rooms: current.rooms.map((candidate) => {
            if (candidate.id !== roomId) return candidate;
            const {
              avatar: prevAvatar,
              autoReplyAssistantId: prevAutoReply,
              autoFollowUp: prevAutoFollowUp,
              notice: prevNotice,
              noticeUpdatedAt: prevNoticeUpdatedAt,
              noticeUpdatedBy: prevNoticeUpdatedBy,
              ...withoutOptional
            } = candidate;
            const resolvedAvatar =
              patch.avatar === undefined
                ? prevAvatar
                : patch.avatar === null
                  ? undefined
                  : patch.avatar;
            const resolvedAutoReply =
              patch.autoReplyAssistantId === undefined
                ? prevAutoReply
                : patch.autoReplyAssistantId === null
                  ? undefined
                  : patch.autoReplyAssistantId;
            const resolvedAutoFollowUp =
              patch.autoFollowUp === undefined ? prevAutoFollowUp : patch.autoFollowUp;
            const nextNoticeTrimmed =
              patch.notice === undefined
                ? undefined
                : patch.notice === null
                  ? ""
                  : patch.notice.trim();
            const resolvedNotice =
              nextNoticeTrimmed === undefined
                ? prevNotice
                : nextNoticeTrimmed === ""
                  ? undefined
                  : nextNoticeTrimmed;
            const resolvedNoticeUpdatedAt =
              nextNoticeTrimmed === undefined
                ? prevNoticeUpdatedAt
                : nextNoticeTrimmed === ""
                  ? undefined
                  : Date.now();
            const resolvedNoticeUpdatedBy =
              nextNoticeTrimmed === undefined
                ? prevNoticeUpdatedBy
                : nextNoticeTrimmed === ""
                  ? undefined
                  : "user";
            return {
              ...withoutOptional,
              ...(patch.name !== undefined ? { title: patch.name } : {}),
              ...(resolvedAvatar !== undefined ? { avatar: resolvedAvatar } : {}),
              ...(resolvedAutoReply !== undefined
                ? { autoReplyAssistantId: resolvedAutoReply }
                : {}),
              ...(resolvedAutoFollowUp === false ? { autoFollowUp: false } : {}),
              ...(resolvedNotice !== undefined ? { notice: resolvedNotice } : {}),
              ...(resolvedNoticeUpdatedAt !== undefined
                ? { noticeUpdatedAt: resolvedNoticeUpdatedAt }
                : {}),
              ...(resolvedNoticeUpdatedBy !== undefined
                ? { noticeUpdatedBy: resolvedNoticeUpdatedBy }
                : {}),
            };
          }),
        }));
        flash(successText);
        return;
      }
      void botSpace
        .command({
          type: "updateChannel",
          channelId: roomId,
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.avatar !== undefined ? { avatar: patch.avatar } : {}),
          ...(patch.autoReplyAssistantId !== undefined
            ? { autoReplyAssistantId: patch.autoReplyAssistantId }
            : {}),
          ...(patch.autoFollowUp !== undefined ? { autoFollowUp: patch.autoFollowUp } : {}),
          ...(patch.notice !== undefined ? { notice: patch.notice } : {}),
        })
        .then((err) => {
          if (err !== null) flash(err);
          else flash(successText);
        });
    },
    deleteChannel(roomId) {
      const targetTitle = space?.rooms.find((candidate) => candidate.id === roomId)?.title;
      if (isMock) {
        updateMockSpace((current) => ({
          ...current,
          rooms: current.rooms.filter((candidate) => candidate.id !== roomId),
          messages: current.messages.filter((message) => message.roomId !== roomId),
        }));
        flash(targetTitle ? `已删除「${targetTitle}」` : "已删除频道");
        if (activeRoomId === roomId) go({ channel: "general" });
        return;
      }
      void botSpace.command({ type: "deleteChannel", channelId: roomId }).then((err) => {
        if (err !== null) {
          flash(err);
          return;
        }
        flash(targetTitle ? `已删除「${targetTitle}」` : "已删除频道");
        if (activeRoomId === roomId) go({ channel: "general" });
      });
    },
    stopTurn(roomId, seq) {
      if (isMock) return;
      void botSpace.command({ type: "stopTurn", channelId: roomId, seq }).then((err) => {
        if (err !== null) flash(err);
        else flash("已请求停止这一轮");
      });
    },
    steerTurn(roomId, seq) {
      if (isMock) return;
      void botSpace.command({ type: "steerTurn", channelId: roomId, seq }).then((err) => {
        if (err !== null) flash(err);
        else flash("已插进当前会话");
      });
    },
    retryTurn(roomId, seq) {
      if (isMock) return;
      void botSpace.command({ type: "retryTurn", channelId: roomId, seq }).then((err) => {
        if (err !== null) flash(err);
        else flash("已重新发起这一轮");
      });
    },
  };

  const handleMobileCreateChannel = (name: string, memberIds: ReadonlyArray<string>) => {
    if (isMock) {
      const id = `ch-${Date.now().toString(36)}`;
      updateMockSpace((current) => ({
        ...current,
        rooms: [
          {
            id,
            kind: "channel",
            title: name,
            members: [ME, ...memberIds],
            lastAt: Date.now(),
            unread: 0,
          },
          ...current.rooms,
        ],
      }));
      go({ channel: id }, { replace: false });
      flash(`已创建频道「${name}」`);
      return;
    }
    void botSpace.command({ type: "createChannel", name, memberIds }).then((err) => {
      if (err !== null) flash(err);
      else flash(`已创建频道「${name}」`);
    });
  };

  if (mobileListMode) {
    return (
      <FlashContext.Provider value={flash}>
        <SidebarInset
          className={cn("h-dvh! min-h-0! overflow-hidden", hidden && "hidden")}
          inert={background || hidden}
        >
          <MobileSpaceList
            space={space}
            now={now}
            demo={isMock}
            onOpenRoom={(roomId) => actions.openRoom(roomId)}
            onCreateChannel={handleMobileCreateChannel}
            onCreateAssistant={() => go({ settings: "1", create: "assistant" }, { replace: false })}
            onOpenAssistantsSettings={() => go({ settings: "1" }, { replace: false })}
          />
          {toast !== null && (
            <div className="mx-toast" key={toast.at} role="status">
              {toast.text}
            </div>
          )}
        </SidebarInset>
      </FlashContext.Provider>
    );
  }

  if (mobileTasksTabMode) {
    return (
      <FlashContext.Provider value={flash}>
        <SidebarInset
          className={cn("h-dvh! min-h-0! overflow-hidden", hidden && "hidden")}
          inert={background || hidden}
        >
          <MobileTasksTab
            space={space}
            now={now}
            userName="你"
            actions={actions}
            onOpenRoom={(roomId) => actions.openRoom(roomId)}
            onOpenAssistantsSettings={() => go({ settings: "1" }, { replace: false })}
            onCreateChannel={() => go({}, { replace: false })}
          />
          {toast !== null && (
            <div className="mx-toast" key={toast.at} role="status">
              {toast.text}
            </div>
          )}
        </SidebarInset>
      </FlashContext.Provider>
    );
  }

  if (room === undefined) return null;

  const hasDrawer = showingSession || panel !== "none";
  const resizableDrawer = !sidebarIsMobile && !showingSession && hasDrawer && deskWidth !== null;
  const expandedDrawer =
    hasDrawer &&
    (sidebarIsMobile || (!showingSession && (drawerExpanded || topicFillsConversation)));

  return (
    <FlashContext.Provider value={flash}>
      <SidebarInset
        className={cn("h-dvh! min-h-0! overflow-hidden", hidden && "hidden")}
        inert={background || hidden}
      >
        <div
          className="mx-root"
          data-sidebar-collapsed={sidebar.state === "collapsed" ? "true" : undefined}
          data-mobile-layout={sidebarIsMobile ? "true" : undefined}
        >
          <div className="mx-desk">
            <div
              className="mx-conv"
              ref={attachDesk}
              data-with-drawer={hasDrawer || undefined}
              data-drawer-resizable={resizableDrawer || undefined}
              data-drawer-expanded={expandedDrawer ? "true" : undefined}
              style={{ [RESIZABLE_WIDTH_PROPERTY]: `${drawerWidth}px` } as CSSProperties}
            >
              <MessengerConversation
                space={space}
                room={room}
                environmentId={environmentId}
                sessions={mentionSessions}
                now={now}
                userName="你"
                actions={actions}
                replyTo={replyTo}
                tasksOpen={panel === "tasks"}
                settingsOpen={panel === "settings"}
                mediaOpen={panel === "media"}
                timelineOpen={panel === "timeline"}
                noticeOpen={panel === "notice"}
                searchOpen={panel === "search"}
                activeThreadSeq={panel === "thread" ? root?.seq : undefined}
                hasDrawer={hasDrawer}
                rightPanelOpen={globalRightPanelOpen}
                showRightPanelToggle={
                  !sidebarIsMobile && !inlineRightPanelOpen && globalPanelRef !== null
                }
                rightPanelShortcutLabel={rightPanelShortcutLabel}
                botSpace={botSpace}
                providers={providers}
                {...(sidebarIsMobile ? { onBackToList: () => go({}, { replace: false }) } : {})}
                onToggleInbox={(options) => {
                  const targetScope = options?.scope ?? "all";
                  if (
                    panel === "tasks" &&
                    (options?.scope === undefined || targetScope === inboxScope)
                  ) {
                    actions.closePanel();
                  } else {
                    setInboxScope(targetScope);
                    go(
                      { channel: room.id, tasks: "1" },
                      sidebarIsMobile ? { replace: false } : undefined,
                    );
                  }
                }}
                onToggleSettings={() => {
                  setSettingsInitialRoutineId(null);
                  if (panel === "settings") {
                    setSettingsAssistantId(null);
                    actions.closePanel();
                  } else {
                    go(
                      { channel: room.id, settings: "1" },
                      sidebarIsMobile ? { replace: false } : undefined,
                    );
                  }
                }}
                onOpenRoutine={(routine) => {
                  setSettingsAssistantId(routine.assistantId);
                  setSettingsInitialRoutineId(routine.id);
                  go(
                    { channel: room.id, settings: "1" },
                    sidebarIsMobile ? { replace: false } : undefined,
                  );
                }}
                onOpenScheduledTask={(task) => {
                  if (environmentId === null) return;
                  void navigate({
                    to: "/settings/scheduled-tasks",
                    search: { environmentId, taskId: task.id },
                  });
                }}
                onToggleMedia={() =>
                  panel === "media" ? actions.closePanel() : go({ channel: room.id, media: "1" })
                }
                onToggleTimeline={() =>
                  panel === "timeline"
                    ? actions.closePanel()
                    : go({ channel: room.id, timeline: "1" })
                }
                onToggleNotice={() =>
                  panel === "notice" ? actions.closePanel() : go({ channel: room.id, notice: "1" })
                }
                onToggleSearch={() =>
                  panel === "search" ? actions.closePanel() : go({ channel: room.id, search: "1" })
                }
                onFocusMessageRef={(focus) => {
                  focusMessageRef.current = focus;
                }}
                onRestoreDraftRef={(restore) => {
                  mainRestoreDraftRef.current = restore;
                }}
                onToggleRightPanel={() => {
                  if (globalPanelRef) {
                    useRightPanelStore.getState().toggleVisibility(globalPanelRef);
                  }
                }}
                demo={isMock}
              />
              {showingSession ? (
                <SessionDrawer
                  environmentId={environmentId}
                  room={
                    sessionEntry !== undefined
                      ? (space.rooms.find((item) => item.id === sessionEntry.task.roomId) ?? room)
                      : room
                  }
                  task={sessionEntry?.task}
                  threadId={activeSessionThreadId}
                  title={sessionTarget?.kind === "thread" ? sessionTarget.title : undefined}
                  subtitle={sessionTarget?.kind === "thread" ? sessionTarget.subtitle : undefined}
                  canBack={panel === "thread" && root !== undefined}
                  onBack={() => setSessionTarget(null)}
                  onPopOut={() => {
                    setLastBotReturn({
                      roomId: room.id,
                      roomTitle: room.title,
                      ...(root ? { threadSeq: root.seq } : {}),
                    });
                    triggerModeSlide("to-sessions");
                    openThread(activeSessionThreadId);
                  }}
                  onClose={() => {
                    setSessionTarget(null);
                    if (panel !== "none") actions.closePanel();
                  }}
                />
              ) : (
                panel === "thread" &&
                root !== undefined && (
                  <ThreadPanel
                    key={`${room.id}:${root.seq}`}
                    space={space}
                    room={room}
                    environmentId={environmentId}
                    providers={providers}
                    sessions={mentionSessions}
                    root={root}
                    now={now}
                    userName="你"
                    actions={actions}
                    expanded={expandedDrawer}
                    onRestoreDraftRef={(restore) => {
                      threadRestoreDraftRef.current = restore;
                    }}
                    {...(topicFillsConversation || sidebarIsMobile
                      ? {}
                      : { onToggleExpand: () => setDrawerExpanded((value) => !value) })}
                    demo={isMock}
                  />
                )
              )}
              {!showingSession && panel === "chain" && chainRoot !== undefined && (
                <QuoteChainPanel
                  key={`chain:${room.id}:${chainRoot.seq}`}
                  space={space}
                  room={room}
                  environmentId={environmentId}
                  sessions={mentionSessions}
                  root={chainRoot}
                  now={now}
                  userName="你"
                  actions={actions}
                  expanded={expandedDrawer}
                  onRestoreDraftRef={(restore) => {
                    threadRestoreDraftRef.current = restore;
                  }}
                  {...(topicFillsConversation || sidebarIsMobile
                    ? {}
                    : { onToggleExpand: () => setDrawerExpanded((value) => !value) })}
                  demo={isMock}
                />
              )}
              {!showingSession && panel === "tasks" && (
                <TasksDrawer
                  space={space}
                  now={now}
                  userName="你"
                  roomId={room.id}
                  initialScope={inboxScope}
                  openRecord={undefined}
                  providers={providers}
                  actions={actions}
                  onSwitchTimeline={() => go({ channel: room.id, timeline: "1" })}
                />
              )}
              {!showingSession && panel === "media" && (
                <ChannelMediaDrawer
                  space={space}
                  room={room}
                  environmentId={environmentId}
                  userName="你"
                  onJumpToMessage={(seq, thread) => {
                    if (thread !== undefined) {
                      actions.openThread(room.id, thread);
                    } else {
                      focusMessageRef.current(seq);
                    }
                  }}
                  onClose={actions.closePanel}
                />
              )}
              {!showingSession && panel === "timeline" && (
                <ChannelTimelineDrawer
                  space={space}
                  room={room}
                  now={now}
                  userName="你"
                  actions={actions}
                  onJumpToMessage={(seq, thread) => {
                    if (thread !== undefined) {
                      actions.openThread(room.id, thread);
                    } else {
                      focusMessageRef.current(seq);
                    }
                  }}
                  onClose={actions.closePanel}
                />
              )}
              {!showingSession && panel === "notice" && room.kind === "channel" && (
                <ChannelNoticeDrawer
                  key={`notice-${room.id}`}
                  space={space}
                  room={room}
                  now={now}
                  onSave={(roomId, notice) => actions.updateChannel?.(roomId, { notice })}
                  onClose={actions.closePanel}
                />
              )}
              {!showingSession && panel === "search" && (
                <ChannelSearchDrawer
                  space={space}
                  room={room}
                  now={now}
                  userName="你"
                  botSpace={botSpace}
                  demo={isMock}
                  onJumpToMessage={(targetRoomId, seq, thread) => {
                    if (thread !== undefined) {
                      actions.openThread(targetRoomId, thread);
                      return;
                    }
                    if (targetRoomId === room.id) {
                      focusMessageRef.current(seq);
                    } else {
                      pendingRoomJumpRef.current = { roomId: targetRoomId, seq };
                      go({ channel: targetRoomId, search: "1" });
                    }
                  }}
                  onClose={actions.closePanel}
                />
              )}
              {!showingSession &&
                panel === "settings" &&
                (room.kind === "channel" &&
                search.channel !== undefined &&
                search.create !== "assistant" &&
                settingsAssistantId === null ? (
                  <ChannelSettingsDrawer
                    space={space}
                    room={room}
                    providers={providers}
                    onUpdateMembers={(roomId, memberIds) =>
                      actions.updateChannelMembers?.(roomId, memberIds)
                    }
                    onUpdateChannel={(roomId, patch) => actions.updateChannel?.(roomId, patch)}
                    onDeleteChannel={(roomId) => actions.deleteChannel?.(roomId)}
                    onClose={actions.closePanel}
                  />
                ) : (
                  <AssistantsDrawer
                    key={`${settingsAssistantId ?? (room.kind === "dm" ? room.assistantId : "list")}:${settingsInitialRoutineId ?? ""}`}
                    space={space}
                    botSpace={botSpace}
                    providers={providers}
                    activeAssistantId={
                      settingsAssistantId ?? (room.kind === "dm" ? room.assistantId : undefined)
                    }
                    initialRoutineId={settingsInitialRoutineId ?? undefined}
                    createAssistant={search.create === "assistant"}
                    onLeaveCreate={() => go({ channel: room.id, settings: "1" })}
                    onClose={() => {
                      setSettingsAssistantId(null);
                      setSettingsInitialRoutineId(null);
                      actions.closePanel();
                    }}
                  />
                ))}
              {resizableDrawer && !expandedDrawer && minWidth < maxWidth ? (
                <RightPanelResizeHandle
                  handlers={drawerResizeHandlers}
                  className="right-(--resizable-width) left-auto w-2 translate-x-1/2 outline-none [--resizable-width:inherit] [-webkit-app-region:no-drag] any-pointer-coarse:w-3 [&>span]:left-1/2"
                  label={gt`Resize side panel`}
                  tabIndex={0}
                  aria-valuenow={drawerWidth}
                  aria-valuemin={minWidth}
                  aria-valuemax={maxWidth}
                  onKeyDown={(event) => {
                    if (event.altKey || event.ctrlKey || event.metaKey) return;
                    let nextWidth: number;
                    switch (event.key) {
                      case "ArrowLeft":
                        nextWidth = drawerWidth + 16;
                        break;
                      case "ArrowRight":
                        nextWidth = drawerWidth - 16;
                        break;
                      case "Home":
                        nextWidth = minWidth;
                        break;
                      case "End":
                        nextWidth = maxWidth;
                        break;
                      default:
                        return;
                    }
                    event.preventDefault();
                    event.stopPropagation();
                    setDrawerWidth(nextWidth);
                  }}
                />
              ) : null}
            </div>
          </div>
          {toast !== null && (
            <div className="mx-toast" key={toast.at} role="status">
              {toast.text}
            </div>
          )}
        </div>
      </SidebarInset>
    </FlashContext.Provider>
  );
}
