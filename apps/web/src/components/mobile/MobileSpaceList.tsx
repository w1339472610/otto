import { T, useGT } from "gt-react";
import {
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
import { AssistantFace, RoomFace } from "../messenger/Faces";
import {
  assistantOf,
  listTime,
  roomMessages,
  roomPreview,
  type MxAssistant,
  type MxRoom,
  type MxSpace,
} from "../messenger/messengerModel";
import { MobileBottomSheet, MobileBottomSheetItem } from "./MobileBottomSheet";
import { MobileLeftDrawer } from "./MobileLeftDrawer";
import {
  dismissMobileRoom,
  restoreAllMobileRooms,
  restoreMobileRoom,
  setMobileDockStatus,
  toggleMobilePinnedRoom,
  useMobileDismissedRooms,
  useMobilePinnedRoomIds,
} from "./mobileNavStore";
import { MobileSwipeableRow } from "./MobileSwipeableRow";
import { countSpaceWaitingItems } from "./MobileTasksTab";

type MobileSpaceFilter = "all" | "dm" | "channel" | "unread";

function isRoomWorking(space: MxSpace, roomId: string): boolean {
  return space.messages.some(
    (message) =>
      message.roomId === roomId &&
      ((message.state === "working" && message.by !== "me") ||
        (message.task !== undefined &&
          message.task.archived !== true &&
          (message.task.status === "running" || message.task.status === "queued"))),
  );
}

function isRoomWaiting(space: MxSpace, roomId: string): boolean {
  return space.messages.some(
    (message) =>
      message.roomId === roomId &&
      (message.waiting === true ||
        (message.task !== undefined &&
          message.task.archived !== true &&
          message.task.status === "waiting")),
  );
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
        primaryAction={{
          key: "collapse",
          label: gt`Collapse`,
          accessibilityLabel: gt`Collapse ${{ room: room.title }}`,
          tone: "secondary",
          icon: <ChevronsDownIcon className="size-4" />,
          onPress: props.onCollapse,
        }}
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
                <span className="truncate text-base font-semibold text-foreground">
                  {room.title}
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
                  <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-3xs font-semibold text-primary-foreground tabular-nums">
                    {room.unread > 99 ? "99+" : room.unread}
                  </span>
                ) : null}
              </div>
            </div>
          </button>
        )}
      </MobileSwipeableRow>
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
  readonly onCreateChannel: (name: string, memberIds: ReadonlyArray<string>) => void;
  readonly onCreateAssistant: () => void;
  readonly onOpenAssistantsSettings: () => void;
}) {
  const { space, now } = props;
  const gt = useGT();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const primaryEnv =
    environments.find((env) => env.environmentId === primaryEnvironmentId) ?? environments[0];
  const pinnedRoomIds = useMobilePinnedRoomIds();
  const dismissedRooms = useMobileDismissedRooms();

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
    restoreMobileRoom(roomId);
    props.onOpenRoom(roomId);
  };

  const handleCollapseRoom = (room: MxRoom) => {
    setOpenSwipeRoomId(null);
    dismissMobileRoom(room.id, roomLatestTimestamp(space, room));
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
  const isRoomDismissed = (room: MxRoom) => {
    const dismissedAt = dismissedRooms[room.id];
    if (dismissedAt === undefined) return false;
    if (room.unread > 0) return false;
    return roomLatestTimestamp(space, room) <= dismissedAt;
  };
  const visibleRooms = needle !== "" ? sortedRooms : sortedRooms.filter((r) => !isRoomDismissed(r));
  const hiddenRoomCount =
    sortedRooms.length - sortedRooms.filter((r) => !isRoomDismissed(r)).length;
  const unreadRoomCount = visibleRooms.filter((room) => room.unread > 0).length;

  const filteredRooms = visibleRooms.filter((room) => {
    if (filter === "dm" && room.kind !== "dm") return false;
    if (filter === "channel" && room.kind !== "channel") return false;
    if (filter === "unread" && room.unread <= 0) return false;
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
    if (isRoomWaiting(space, room.id)) {
      activeRooms.push({ room, status: "waiting" });
    } else if (isRoomWorking(space, room.id)) {
      activeRooms.push({ room, status: "working" });
    } else {
      otherRooms.push(room);
    }
  }

  const dmAssistantIds = new Set(
    space.rooms.filter((room) => room.kind === "dm").map((room) => room.assistantId),
  );
  const freshAssistants =
    filter === "channel" || filter === "unread"
      ? []
      : space.assistants.filter(
          (assistant) =>
            !dmAssistantIds.has(assistant.id) &&
            (matches(assistant.name) || matches(assistant.tagline)),
        );

  const totalUnread = space.rooms.reduce((sum, room) => sum + room.unread, 0);
  const waitingBadge = countSpaceWaitingItems(space);
  const hasAny = activeRooms.length > 0 || otherRooms.length > 0 || freshAssistants.length > 0;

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
                className="flex size-6 items-center justify-center rounded-full text-muted-foreground"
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
        <div className="flex items-center gap-2 overflow-x-auto px-4 pt-1 pb-3">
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
        </div>

        {showPinnedStrip ? (
          <section aria-label={gt`Pinned`} className="px-4 pb-4">
            <div className="px-0.5 pb-2 text-xs font-semibold text-muted-foreground">
              <T>Pinned</T>
            </div>
            <div className="grid grid-cols-4 gap-2.5">
              {pinnedStripRooms.map((room) => {
                const assistant = assistantOf(space, room.assistantId);
                const working = isRoomWorking(space, room.id);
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
                      toggleMobilePinnedRoom(room.id);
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
                  <T>Recent</T>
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
                      toggleMobilePinnedRoom(room.id);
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

            {needle === "" && hiddenRoomCount > 0 ? (
              <div className="flex justify-center px-4 pt-5 pb-2">
                <button
                  type="button"
                  onClick={() => restoreAllMobileRooms()}
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors active:bg-foreground/[0.06] active:text-foreground"
                >
                  <RotateCcwIcon className="size-3.5" />
                  <span>{gt`Restore ${{ count: hiddenRoomCount }} collapsed`}</span>
                </button>
              </div>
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
                restoreMobileRoom(undoRemoved.roomId);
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
