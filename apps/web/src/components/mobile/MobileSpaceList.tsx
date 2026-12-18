import { T, useGT } from "gt-react";
import {
  BellOffIcon,
  BotIcon,
  ChevronsDownIcon,
  HashIcon,
  MenuIcon,
  MessageSquareIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { CreateChannelDialog } from "../messenger/CreateChannelDialog";
import { AssistantFace, RoomFace, TopicFace } from "../messenger/Faces";
import {
  assistantOf,
  isTaskSnoozedAt,
  listTime,
  ME,
  roomMessages,
  roomPreview,
  spaceMessageTopics,
  type MxAssistant,
  type MxRoom,
  type MxSpace,
  type MxSubscribedTopic,
} from "../messenger/messengerModel";
import {
  clearMarkUnreadRoom,
  solveRoom,
  togglePinRoom,
  unsolveRoom,
  useMessengerUiState,
  type SnoozedTaskEntry,
} from "../messenger/messengerUiStore";
import { MobileBottomSheet, MobileBottomSheetItem } from "./MobileBottomSheet";
import { MobileLeftDrawer } from "./MobileLeftDrawer";
import { setMobileDockStatus } from "./mobileNavStore";
import { MobileSwipeableRow } from "./MobileSwipeableRow";
import { countSpaceWaitingItems } from "./MobileTasksTab";

type MobileSpaceFilter = "all" | "dm" | "channel" | "topic" | "unread" | "solved";

function isRoomWorking(
  space: MxSpace,
  roomId: string,
  now: number,
  localSnoozedTasks: Readonly<Record<string, SnoozedTaskEntry>>,
): boolean {
  return space.messages.some((message) => {
    if (message.roomId !== roomId) return false;
    if (message.thread !== undefined) return false;
    if (space.archivedTopics?.[`${roomId}:${message.seq}`] === true) return false;
    if (message.state === "working" && message.by !== ME) return true;
    if (
      message.task !== undefined &&
      message.task.archived !== true &&
      !isTaskSnoozedAt(message.task, now, localSnoozedTasks) &&
      (message.task.status === "running" ||
        message.task.status === "queued" ||
        message.task.status === "waiting_dependency")
    ) {
      return true;
    }
    return false;
  });
}

function isRoomWaiting(
  space: MxSpace,
  roomId: string,
  now: number,
  localSnoozedTasks: Readonly<Record<string, SnoozedTaskEntry>>,
): boolean {
  return space.messages.some((message) => {
    if (message.roomId !== roomId) return false;
    if (message.thread !== undefined) return false;
    if (space.archivedTopics?.[`${roomId}:${message.seq}`] === true) return false;
    if (message.waiting === true) return true;
    if (message.by !== ME && message.choice !== undefined && message.choice.answer === undefined) {
      return true;
    }
    if (
      message.task !== undefined &&
      message.task.archived !== true &&
      !isTaskSnoozedAt(message.task, now, localSnoozedTasks) &&
      (message.task.status === "waiting" || message.task.needsYou === true)
    ) {
      return true;
    }
    return false;
  });
}

function roomLatestTimestamp(space: MxSpace, room: MxRoom): number {
  return roomMessages(space, room.id).at(-1)?.at ?? room.lastAt;
}

function MobileSpaceRoomRow(props: {
  readonly space: MxSpace;
  readonly room: MxRoom;
  readonly now: number;
  readonly status: "working" | "waiting" | "idle";
  readonly showSeparator: boolean;
  readonly isPinned: boolean;
  readonly isMuted: boolean;
  readonly isMarkedUnread: boolean;
  readonly isSolved?: boolean;
  readonly isSwipeOpen: boolean;
  readonly onSwipeOpenChange: (open: boolean) => void;
  readonly onSwipeStart: () => void;
  readonly onTogglePin: () => void;
  readonly onCollapse: () => void;
  readonly onOpen: () => void;
}) {
  const { space, room, now, status } = props;
  const gt = useGT();
  const assistant = assistantOf(space, room.assistantId);
  const preview = roomPreview(space, room);
  const timeLabel = listTime(roomLatestTimestamp(space, room), now);
  const unreadMentions = room.unreadMentions ?? 0;

  return (
    <div>
      {props.showSeparator ? (
        <div className="mr-4 ml-[72px] h-px bg-border/60" aria-hidden="true" />
      ) : null}
      <MobileSwipeableRow
        isOpen={props.isSwipeOpen}
        onOpenChange={props.onSwipeOpenChange}
        onSwipeStart={props.onSwipeStart}
        primaryAction={
          props.isSolved
            ? {
                key: "restore",
                label: gt`Restore`,
                accessibilityLabel: gt`Restore ${{ room: room.title }}`,
                tone: "primary",
                icon: <RotateCcwIcon className="size-4" />,
                onPress: props.onCollapse,
              }
            : {
                key: "collapse",
                label: gt`Collapse`,
                accessibilityLabel: gt`Collapse ${{ room: room.title }}`,
                tone: "secondary",
                icon: <ChevronsDownIcon className="size-4" />,
                onPress: props.onCollapse,
              }
        }
        secondaryAction={{
          key: "pin",
          label: props.isPinned ? gt`Unpin` : gt`Pin`,
          accessibilityLabel: props.isPinned
            ? gt`Unpin ${{ room: room.title }}`
            : gt`Pin ${{ room: room.title }}`,
          tone: "secondary",
          icon: props.isPinned ? <PinOffIcon className="size-4" /> : <PinIcon className="size-4" />,
          onPress: props.onTogglePin,
        }}
      >
        {({ isOpen, close }) => (
          <button
            type="button"
            onClick={() => {
              if (isOpen) {
                close();
                return;
              }
              props.onOpen();
            }}
            className="flex w-full items-center gap-3.5 bg-background px-4 py-3.5 text-left transition-colors active:bg-foreground/[0.04]"
          >
            <div className="shrink-0">
              {room.kind === "channel" ? (
                <RoomFace size={44} room={room} assistants={space.assistants} />
              ) : (
                <AssistantFace assistant={assistant} size={44} working={status === "working"} />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-base font-semibold text-foreground">
                    {room.title}
                  </span>
                  {props.isMuted ? (
                    <BellOffIcon
                      className="size-3.5 shrink-0 text-muted-foreground/70"
                      aria-hidden="true"
                    />
                  ) : null}
                </span>
                {timeLabel ? (
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {timeLabel}
                  </span>
                ) : null}
              </div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  {status === "working" ? (
                    <span
                      className="size-1.5 shrink-0 rounded-full bg-primary"
                      aria-hidden="true"
                    />
                  ) : status === "waiting" ? (
                    <span
                      className="size-1.5 shrink-0 rounded-full bg-warning-foreground"
                      aria-hidden="true"
                    />
                  ) : null}
                  <span className="truncate text-sm text-muted-foreground">
                    {unreadMentions > 0 ? (
                      <span className="font-semibold text-warning-foreground">
                        <T>[@me]</T>{" "}
                      </span>
                    ) : null}
                    {preview}
                  </span>
                </div>
                {room.unread > 0 ? (
                  <span
                    className={cn(
                      "flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-3xs font-semibold tabular-nums",
                      props.isMuted
                        ? "bg-muted text-muted-foreground"
                        : "bg-primary text-primary-foreground",
                    )}
                  >
                    {room.unread > 99 ? "99+" : room.unread}
                  </span>
                ) : props.isMarkedUnread ? (
                  <span className="size-2.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                ) : null}
              </div>
            </div>
          </button>
        )}
      </MobileSwipeableRow>
    </div>
  );
}

function MobileTopicRow(props: {
  readonly space: MxSpace;
  readonly topic: MxSubscribedTopic;
  readonly now: number;
  readonly showSeparator: boolean;
  readonly onOpen: () => void;
}) {
  const { space, topic, now } = props;
  const room = space.rooms.find((candidate) => candidate.id === topic.roomId);
  const timeLabel = listTime(topic.lastAt, now);
  const replyCount = topic.topicState.replies.length;
  const lastReply = topic.topicState.replies.at(-1);
  const preview = lastReply?.text.trim() || topic.root?.text.trim() || room?.title || "";

  return (
    <div>
      {props.showSeparator ? (
        <div className="mr-4 ml-[72px] h-px bg-border/60" aria-hidden="true" />
      ) : null}
      <button
        type="button"
        onClick={props.onOpen}
        className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors active:bg-foreground/[0.04]"
      >
        <div className="shrink-0">
          <TopicFace size={44} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate text-base font-semibold text-foreground">{topic.title}</span>
            {timeLabel ? (
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {timeLabel}
              </span>
            ) : null}
          </div>
          <div className="mt-1 flex items-center justify-between gap-2">
            <span className="truncate text-sm text-muted-foreground">
              {room ? `${room.title} · ` : ""}
              {preview}
            </span>
            {replyCount > 0 ? (
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {replyCount}
              </span>
            ) : null}
          </div>
        </div>
      </button>
    </div>
  );
}

function MobileFreshAssistantRow(props: {
  readonly assistant: MxAssistant;
  readonly showSeparator: boolean;
  readonly onOpen: () => void;
}) {
  const { assistant } = props;
  return (
    <div>
      {props.showSeparator ? (
        <div className="mr-4 ml-[72px] h-px bg-border/60" aria-hidden="true" />
      ) : null}
      <button
        type="button"
        onClick={props.onOpen}
        className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors active:bg-foreground/[0.04]"
      >
        <div className="shrink-0">
          <AssistantFace assistant={assistant} size={44} />
        </div>
        <div className="min-w-0 flex-1">
          <span className="block truncate text-base font-semibold text-foreground">
            {assistant.name}
          </span>
          <span className="mt-1 block truncate text-sm text-muted-foreground">
            {assistant.tagline}
          </span>
        </div>
      </button>
    </div>
  );
}

export function MobileSpaceList(props: {
  readonly space: MxSpace;
  readonly now: number;
  readonly demo: boolean;
  readonly onOpenRoom: (roomId: string) => void;
  readonly onOpenThread?: (roomId: string, seq: number) => void;
  readonly onCreateChannel: (name: string, memberIds: ReadonlyArray<string>) => void;
  readonly onCreateAssistant: () => void;
  readonly onOpenAssistantsSettings: () => void;
}) {
  const { space, now } = props;
  const gt = useGT();
  const ui = useMessengerUiState();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const primaryEnv =
    environments.find((env) => env.environmentId === primaryEnvironmentId) ?? environments[0];
  const pinnedRoomIds = ui.pinnedRoomIds;
  const solvedRoomIdSet = new Set(ui.solvedRoomIds);
  const mutedRoomIdSet = new Set(ui.mutedRoomIds);
  const markedUnreadRoomIdSet = new Set(ui.markedUnreadRoomIds);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<MobileSpaceFilter>("all");
  const [createSheetOpen, setCreateSheetOpen] = useState(false);
  const [creatingChannel, setCreatingChannel] = useState(false);
  const [openSwipeRoomId, setOpenSwipeRoomId] = useState<string | null>(null);
  const [undoRemoved, setUndoRemoved] = useState<{
    readonly roomId: string;
    readonly title: string;
  } | null>(null);
  const undoTimerRef = useRef<number | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the auto-dismiss undo timer on unmount
  useLayoutEffect(() => {
    return () => {
      if (undoTimerRef.current !== null) {
        window.clearTimeout(undoTimerRef.current);
      }
    };
  }, []);

  const handleOpenRoom = (roomId: string) => {
    setOpenSwipeRoomId(null);
    unsolveRoom(roomId);
    clearMarkUnreadRoom(roomId);
    props.onOpenRoom(roomId);
  };

  const handleCollapseRoom = (room: MxRoom) => {
    setOpenSwipeRoomId(null);
    if (solvedRoomIdSet.has(room.id)) {
      unsolveRoom(room.id);
      return;
    }
    solveRoom(room.id);
    setUndoRemoved({ roomId: room.id, title: room.title });
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
    }
    undoTimerRef.current = window.setTimeout(() => {
      undoTimerRef.current = null;
      setUndoRemoved(null);
    }, 4500);
  };

  const needle = query.trim().toLowerCase();
  const matches = (value: string) => needle === "" || value.toLowerCase().includes(needle);

  const sortedRooms = [...space.rooms].toSorted(
    (left, right) => roomLatestTimestamp(space, right) - roomLatestTimestamp(space, left),
  );
  const isRoomSolved = (room: MxRoom) => {
    if (!solvedRoomIdSet.has(room.id)) return false;
    if (room.unread > 0 || markedUnreadRoomIdSet.has(room.id)) return false;
    return true;
  };
  const solvedRooms = sortedRooms.filter(isRoomSolved);
  const visibleRooms =
    filter === "solved"
      ? solvedRooms
      : needle !== ""
        ? sortedRooms
        : sortedRooms.filter((r) => !isRoomSolved(r));
  const isRoomUnread = (room: MxRoom) => room.unread > 0 || markedUnreadRoomIdSet.has(room.id);
  const unreadRoomCount = sortedRooms.filter((r) => !isRoomSolved(r) && isRoomUnread(r)).length;

  const messageTopics = spaceMessageTopics(space);
  const filteredTopics =
    filter === "topic"
      ? messageTopics.filter((topic) => {
          const room = space.rooms.find((candidate) => candidate.id === topic.roomId);
          return (
            matches(topic.title) ||
            (room !== undefined && matches(room.title)) ||
            matches(topic.root?.text ?? "")
          );
        })
      : [];

  const filteredRooms =
    filter === "topic"
      ? []
      : visibleRooms.filter((room) => {
          if (filter === "dm" && room.kind !== "dm") return false;
          if (filter === "channel" && room.kind !== "channel") return false;
          if (filter === "unread" && !isRoomUnread(room)) return false;
          return matches(room.title) || matches(roomPreview(space, room));
        });

  const explicitPinnedRooms = pinnedRoomIds
    .map((id) => sortedRooms.find((room) => room.id === id))
    .filter((room): room is MxRoom => room !== undefined);
  const pinnedStripRooms =
    explicitPinnedRooms.length > 0 ? explicitPinnedRooms.slice(0, 4) : sortedRooms.slice(0, 4);
  const showPinnedStrip =
    needle === "" &&
    filter === "all" &&
    (explicitPinnedRooms.length > 0 || pinnedStripRooms.length >= 2);

  const activeRooms: Array<{ room: MxRoom; status: "working" | "waiting" }> = [];
  const otherRooms: MxRoom[] = [];
  for (const room of filteredRooms) {
    if (isRoomWaiting(space, room.id, now, ui.snoozedTasks)) {
      activeRooms.push({ room, status: "waiting" });
    } else if (isRoomWorking(space, room.id, now, ui.snoozedTasks)) {
      activeRooms.push({ room, status: "working" });
    } else {
      otherRooms.push(room);
    }
  }

  const dmAssistantIds = new Set(
    space.rooms.filter((room) => room.kind === "dm").map((room) => room.assistantId),
  );
  const freshAssistants =
    filter === "channel" || filter === "unread" || filter === "topic" || filter === "solved"
      ? []
      : space.assistants.filter(
          (assistant) =>
            !dmAssistantIds.has(assistant.id) &&
            (matches(assistant.name) || matches(assistant.tagline)),
        );

  const totalUnread = sortedRooms.reduce((sum, room) => {
    if (isRoomSolved(room) || mutedRoomIdSet.has(room.id)) return sum;
    if (room.unread > 0) return sum + room.unread;
    return markedUnreadRoomIdSet.has(room.id) ? sum + 1 : sum;
  }, 0);
  const waitingBadge = countSpaceWaitingItems(space, {
    now,
    localSnoozedTasks: ui.snoozedTasks,
  });
  const hasAny =
    activeRooms.length > 0 ||
    otherRooms.length > 0 ||
    freshAssistants.length > 0 ||
    filteredTopics.length > 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the layout-owned dock badges in step with the visible tab
  useLayoutEffect(() => {
    setMobileDockStatus({ spaceBadge: totalUnread, tasksBadge: waitingBadge });
  }, [totalUnread, waitingBadge]);

  return (
    <div className="relative flex h-dvh min-h-0 flex-1 flex-col bg-background text-foreground">
      <header className="mobile-floating-top pointer-events-none sticky top-0 z-20 shrink-0 px-4 pb-2">
        <div className="pointer-events-auto flex items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              aria-label={gt`Open navigation menu`}
              onClick={() => setDrawerOpen(true)}
              className="mobile-glass-circle flex size-11 shrink-0 items-center justify-center rounded-full text-foreground transition-transform active:scale-95"
            >
              <MenuIcon className="size-5" strokeWidth={1.9} />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-xl font-semibold tracking-tight text-foreground">
                  <T>Messages</T>
                </h1>
                {props.demo ? (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-2xs font-medium text-muted-foreground">
                    <T>Demo</T>
                  </span>
                ) : null}
              </div>
              {primaryEnv ? (
                <div className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                  <span
                    className={
                      primaryEnv.connection.phase === "connected"
                        ? "size-1.5 shrink-0 rounded-full bg-success"
                        : "size-1.5 shrink-0 rounded-full bg-muted-foreground/45"
                    }
                    aria-hidden="true"
                  />
                  <span className="truncate">{primaryEnv.label}</span>
                </div>
              ) : null}
            </div>
          </div>

          <div className="mobile-glass-capsule flex h-11 shrink-0 items-center gap-0.5 rounded-full px-1">
            <button
              type="button"
              aria-label={searchOpen ? gt`Close search` : gt`Search space`}
              aria-expanded={searchOpen}
              onClick={() => {
                if (searchOpen) {
                  setQuery("");
                  setSearchOpen(false);
                } else {
                  setSearchOpen(true);
                }
              }}
              className="flex size-9 items-center justify-center rounded-full text-foreground transition-colors active:bg-foreground/[0.06]"
            >
              {searchOpen ? (
                <XIcon className="size-[19px]" strokeWidth={1.9} />
              ) : (
                <SearchIcon className="size-[19px]" strokeWidth={1.9} />
              )}
            </button>
            <span className="h-4 w-px bg-border/70" aria-hidden="true" />
            <button
              type="button"
              aria-label={gt`New channel or assistant`}
              onClick={() => setCreateSheetOpen(true)}
              className="flex size-9 items-center justify-center rounded-full text-foreground transition-colors active:bg-foreground/[0.06]"
            >
              <PlusIcon className="size-5" strokeWidth={2} />
            </button>
          </div>
        </div>

        {searchOpen || query.length > 0 ? (
          <div className="mobile-glass-search pointer-events-auto mt-2.5 flex h-11 items-center gap-2.5 rounded-full px-4">
            <SearchIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              type="search"
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              placeholder={gt`Search space`}
              aria-label={gt`Search space`}
              className="min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            {query.length > 0 ? (
              <button
                type="button"
                aria-label={gt`Clear search`}
                onClick={() => setQuery("")}
                className="-mr-1.5 flex size-9 items-center justify-center rounded-full text-muted-foreground"
              >
                <XIcon className="size-4" />
              </button>
            ) : null}
          </div>
        ) : null}
      </header>

      <div
        className="mobile-dock-spacer min-h-0 flex-1 overflow-y-auto"
        onScroll={() => {
          if (openSwipeRoomId !== null) setOpenSwipeRoomId(null);
        }}
      >
        <div className="mobile-sticky-filter-tabs flex items-center gap-2 overflow-x-auto px-4 pt-1 pb-3">
          <button
            type="button"
            data-active={filter === "all" ? "true" : undefined}
            onClick={() => setFilter("all")}
            className="mobile-filter-pill inline-flex h-9 shrink-0 items-center rounded-full px-3.5 text-sm font-medium transition-colors"
          >
            <T>All</T>
          </button>
          <button
            type="button"
            data-active={filter === "dm" ? "true" : undefined}
            onClick={() => setFilter("dm")}
            className="mobile-filter-pill inline-flex h-9 shrink-0 items-center rounded-full px-3.5 text-sm font-medium transition-colors"
          >
            <T>Direct</T>
          </button>
          <button
            type="button"
            data-active={filter === "channel" ? "true" : undefined}
            onClick={() => setFilter("channel")}
            className="mobile-filter-pill inline-flex h-9 shrink-0 items-center rounded-full px-3.5 text-sm font-medium transition-colors"
          >
            <T>Channels</T>
          </button>
          {messageTopics.length > 0 ? (
            <button
              type="button"
              data-active={filter === "topic" ? "true" : undefined}
              onClick={() => setFilter("topic")}
              className="mobile-filter-pill inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors"
            >
              <span>
                <T>Topics</T>
              </span>
              <span className="tabular-nums opacity-75">{messageTopics.length}</span>
            </button>
          ) : null}
          <button
            type="button"
            data-active={filter === "unread" ? "true" : undefined}
            onClick={() => setFilter("unread")}
            className="mobile-filter-pill inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors"
          >
            <span>
              <T>Unread</T>
            </span>
            {unreadRoomCount > 0 ? (
              <span className="tabular-nums opacity-75">{unreadRoomCount}</span>
            ) : null}
          </button>
          {solvedRooms.length > 0 ? (
            <button
              type="button"
              data-active={filter === "solved" ? "true" : undefined}
              onClick={() => setFilter("solved")}
              className="mobile-filter-pill inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors"
            >
              <span>
                <T>Collapsed</T>
              </span>
              <span className="tabular-nums opacity-75">{solvedRooms.length}</span>
            </button>
          ) : null}
        </div>

        {showPinnedStrip ? (
          <section aria-label={gt`Pinned`} className="px-4 pb-4">
            <div className="px-0.5 pb-2 text-xs font-semibold text-muted-foreground">
              <T>Pinned</T>
            </div>
            <div className="grid grid-cols-4 gap-2.5">
              {pinnedStripRooms.map((room) => {
                const assistant = assistantOf(space, room.assistantId);
                const working = isRoomWorking(space, room.id, now, ui.snoozedTasks);
                const hasMention = (room.unreadMentions ?? 0) > 0;
                return (
                  <button
                    key={`pin-${room.id}`}
                    type="button"
                    onClick={() => handleOpenRoom(room.id)}
                    className="mobile-subtle-card flex flex-col items-center gap-2 rounded-3xl px-1.5 py-3 transition-transform active:scale-95"
                  >
                    <span className="relative flex items-center justify-center">
                      {room.kind === "channel" ? (
                        <RoomFace size={42} room={room} assistants={space.assistants} />
                      ) : (
                        <AssistantFace assistant={assistant} size={42} working={working} />
                      )}
                      {hasMention ? (
                        <span className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-primary text-3xs font-bold text-primary-foreground">
                          @
                        </span>
                      ) : room.unread > 0 ? (
                        <span className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-primary ring-2 ring-background" />
                      ) : null}
                    </span>
                    <span className="w-full truncate text-center text-xs font-medium text-foreground">
                      {room.title}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        {!hasAny ? (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-20 text-center">
            <MessageSquareIcon className="size-7 text-muted-foreground/60" />
            <p className="text-sm font-medium text-foreground">
              {needle || filter !== "all" ? (
                <T>No matching conversations</T>
              ) : (
                <T>No conversations yet</T>
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {needle || filter !== "all" ? (
                <T>Try a different keyword or filter.</T>
              ) : (
                <T>Start a channel or talk to an assistant to get going.</T>
              )}
            </p>
          </div>
        ) : (
          <div>
            {filteredTopics.length > 0 ? (
              <section aria-label={gt`Topics`}>
                <div className="px-4 pt-1 pb-1 text-xs font-semibold text-muted-foreground">
                  <T>Topics</T>
                </div>
                {filteredTopics.map((topic, index) => (
                  <MobileTopicRow
                    key={topic.key}
                    space={space}
                    topic={topic}
                    now={now}
                    showSeparator={index > 0}
                    onOpen={() => {
                      if (props.onOpenThread) {
                        props.onOpenThread(topic.roomId, topic.recordSeq);
                      } else {
                        handleOpenRoom(topic.roomId);
                      }
                    }}
                  />
                ))}
              </section>
            ) : null}

            {activeRooms.length > 0 ? (
              <section aria-label={gt`In progress`}>
                <div className="px-4 pt-1 pb-1 text-xs font-semibold text-muted-foreground">
                  <T>In progress</T>
                </div>
                {activeRooms.map(({ room, status }, index) => (
                  <MobileSpaceRoomRow
                    key={room.id}
                    space={space}
                    room={room}
                    now={now}
                    status={status}
                    showSeparator={index > 0}
                    isPinned={pinnedRoomIds.includes(room.id)}
                    isMuted={mutedRoomIdSet.has(room.id)}
                    isMarkedUnread={markedUnreadRoomIdSet.has(room.id)}
                    isSolved={filter === "solved"}
                    isSwipeOpen={openSwipeRoomId === room.id}
                    onSwipeOpenChange={(open) =>
                      setOpenSwipeRoomId((current) =>
                        open ? room.id : current === room.id ? null : current,
                      )
                    }
                    onSwipeStart={() =>
                      setOpenSwipeRoomId((current) =>
                        current !== null && current !== room.id ? null : current,
                      )
                    }
                    onTogglePin={() => {
                      setOpenSwipeRoomId(null);
                      togglePinRoom(room.id);
                    }}
                    onCollapse={() => handleCollapseRoom(room)}
                    onOpen={() => handleOpenRoom(room.id)}
                  />
                ))}
              </section>
            ) : null}

            {otherRooms.length > 0 ? (
              <section aria-label={gt`All conversations`}>
                <div
                  className={cn(
                    "px-4 pb-1 text-xs font-semibold text-muted-foreground",
                    activeRooms.length > 0 ? "pt-4" : "pt-1",
                  )}
                >
                  {filter === "solved" ? <T>Collapsed</T> : <T>Recent</T>}
                </div>
                {otherRooms.map((room, index) => (
                  <MobileSpaceRoomRow
                    key={room.id}
                    space={space}
                    room={room}
                    now={now}
                    status="idle"
                    showSeparator={index > 0}
                    isPinned={pinnedRoomIds.includes(room.id)}
                    isMuted={mutedRoomIdSet.has(room.id)}
                    isMarkedUnread={markedUnreadRoomIdSet.has(room.id)}
                    isSolved={filter === "solved"}
                    isSwipeOpen={openSwipeRoomId === room.id}
                    onSwipeOpenChange={(open) =>
                      setOpenSwipeRoomId((current) =>
                        open ? room.id : current === room.id ? null : current,
                      )
                    }
                    onSwipeStart={() =>
                      setOpenSwipeRoomId((current) =>
                        current !== null && current !== room.id ? null : current,
                      )
                    }
                    onTogglePin={() => {
                      setOpenSwipeRoomId(null);
                      togglePinRoom(room.id);
                    }}
                    onCollapse={() => handleCollapseRoom(room)}
                    onOpen={() => handleOpenRoom(room.id)}
                  />
                ))}
              </section>
            ) : null}

            {freshAssistants.length > 0 ? (
              <section aria-label={gt`Assistants`}>
                <div className="px-4 pt-4 pb-1 text-xs font-semibold text-muted-foreground">
                  <T>Assistants</T>
                </div>
                {freshAssistants.map((assistant, index) => (
                  <MobileFreshAssistantRow
                    key={assistant.id}
                    assistant={assistant}
                    showSeparator={index > 0}
                    onOpen={() => handleOpenRoom(`dm-${assistant.id}`)}
                  />
                ))}
              </section>
            ) : null}
          </div>
        )}
      </div>

      {undoRemoved !== null ? (
        <div className="mobile-undo-bar pointer-events-none fixed inset-x-0 z-50 flex justify-center px-4 md:hidden">
          <div
            role="status"
            className="mobile-glass-dock-pill pointer-events-auto flex items-center gap-3 rounded-full py-2 pr-2.5 pl-4 text-sm text-foreground"
          >
            <span className="max-w-52 truncate">{gt`Collapsed ${{ room: undoRemoved.title }}`}</span>
            <button
              type="button"
              onClick={() => {
                unsolveRoom(undoRemoved.roomId);
                setUndoRemoved(null);
              }}
              className="rounded-full bg-primary/15 px-3 py-1 text-xs font-semibold text-primary active:opacity-75"
            >
              <T>Undo</T>
            </button>
          </div>
        </div>
      ) : null}

      <MobileLeftDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        assistants={space.assistants}
        onOpenAssistantRoom={(assistantId) => handleOpenRoom(`dm-${assistantId}`)}
        onOpenAssistantsSettings={props.onOpenAssistantsSettings}
        onPrimaryCreate={() => setCreateSheetOpen(true)}
        primaryCreateLabel={gt`New`}
      />

      <MobileBottomSheet open={createSheetOpen} onOpenChange={setCreateSheetOpen} title={gt`New`}>
        <MobileBottomSheetItem
          icon={<HashIcon className="size-5" />}
          label={<T>New channel</T>}
          description={<T>Group assistants around a topic</T>}
          onClick={() => {
            setCreateSheetOpen(false);
            setCreatingChannel(true);
          }}
        />
        <MobileBottomSheetItem
          icon={<BotIcon className="size-5" />}
          label={<T>New assistant</T>}
          description={<T>Create a dedicated specialist</T>}
          onClick={() => {
            setCreateSheetOpen(false);
            props.onCreateAssistant();
          }}
        />
      </MobileBottomSheet>

      <CreateChannelDialog
        open={creatingChannel}
        assistants={space.assistants}
        onClose={() => setCreatingChannel(false)}
        onCreate={(name, memberIds) => {
          setCreatingChannel(false);
          props.onCreateChannel(name, memberIds);
        }}
      />
    </div>
  );
}
