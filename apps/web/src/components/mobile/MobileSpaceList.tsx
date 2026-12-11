import { T, useGT } from "gt-react";
import {
  BotIcon,
  HashIcon,
  MessageSquareIcon,
  PlusIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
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
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { MobileTabDock } from "./MobileTabDock";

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
  readonly onOpen: () => void;
}) {
  const { space, room, now, status } = props;
  const assistant = assistantOf(space, room.assistantId);
  const preview = roomPreview(space, room);
  const timeLabel = listTime(roomLatestTimestamp(space, room), now);
  const unreadMentions = room.unreadMentions ?? 0;

  return (
    <div>
      {props.showSeparator ? (
        <div className="mr-4 ml-[66px] h-px bg-border/60" aria-hidden="true" />
      ) : null}
      <button
        type="button"
        onClick={props.onOpen}
        className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors active:bg-foreground/[0.04]"
      >
        <div className="shrink-0">
          {room.kind === "channel" ? (
            <RoomFace size={40} room={room} assistants={space.assistants} />
          ) : (
            <AssistantFace assistant={assistant} size={40} working={status === "working"} />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate text-sm font-medium text-foreground">{room.title}</span>
            {timeLabel ? (
              <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                {timeLabel}
              </span>
            ) : null}
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              {status === "working" ? (
                <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
              ) : status === "waiting" ? (
                <span
                  className="size-1.5 shrink-0 rounded-full bg-warning-foreground"
                  aria-hidden="true"
                />
              ) : null}
              <span className="truncate text-xs text-muted-foreground">
                {unreadMentions > 0 ? (
                  <span className="font-semibold text-warning-foreground">
                    <T>[@me]</T>{" "}
                  </span>
                ) : null}
                {preview}
              </span>
            </div>
            {room.unread > 0 ? (
              <span className="flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-3xs font-semibold text-primary-foreground tabular-nums">
                {room.unread > 99 ? "99+" : room.unread}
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
        <div className="mr-4 ml-[66px] h-px bg-border/60" aria-hidden="true" />
      ) : null}
      <button
        type="button"
        onClick={props.onOpen}
        className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors active:bg-foreground/[0.04]"
      >
        <div className="shrink-0">
          <AssistantFace assistant={assistant} size={40} />
        </div>
        <div className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">
            {assistant.name}
          </span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground">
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
  const [query, setQuery] = useState("");
  const [creatingChannel, setCreatingChannel] = useState(false);

  const needle = query.trim().toLowerCase();
  const matches = (value: string) => needle === "" || value.toLowerCase().includes(needle);

  const sortedRooms = [...space.rooms].toSorted(
    (left, right) => roomLatestTimestamp(space, right) - roomLatestTimestamp(space, left),
  );
  const filteredRooms = sortedRooms.filter(
    (room) => matches(room.title) || matches(roomPreview(space, room)),
  );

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
  const freshAssistants = space.assistants.filter(
    (assistant) =>
      !dmAssistantIds.has(assistant.id) && (matches(assistant.name) || matches(assistant.tagline)),
  );

  const totalUnread = space.rooms.reduce((sum, room) => sum + room.unread, 0);
  const hasAny = activeRooms.length > 0 || otherRooms.length > 0 || freshAssistants.length > 0;

  return (
    <div className="flex h-dvh min-h-0 flex-1 flex-col bg-background text-foreground">
      <header className="mobile-glass-header sticky top-0 z-20 shrink-0 px-4 pb-2.5">
        <div className="flex h-11 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-xl font-semibold tracking-tight text-foreground">
              <T>Space</T>
            </h1>
            {props.demo ? (
              <span className="rounded-full bg-muted px-2 py-0.5 text-2xs font-medium text-muted-foreground">
                <T>Demo</T>
              </span>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-label={gt`Assistants & settings`}
              onClick={props.onOpenAssistantsSettings}
              className="flex size-9 items-center justify-center rounded-full text-muted-foreground transition-colors active:bg-foreground/[0.06] active:text-foreground"
            >
              <SlidersHorizontalIcon className="size-[18px]" />
            </button>
            <Menu>
              <MenuTrigger
                render={
                  <button
                    type="button"
                    aria-label={gt`New channel or assistant`}
                    className="flex size-9 items-center justify-center rounded-full text-foreground transition-colors active:bg-foreground/[0.06]"
                  >
                    <PlusIcon className="size-5" />
                  </button>
                }
              />
              <MenuPopup align="end" sideOffset={6}>
                <MenuItem onClick={() => setCreatingChannel(true)}>
                  <HashIcon className="size-4" />
                  <span>
                    <T>New channel</T>
                  </span>
                </MenuItem>
                <MenuItem onClick={props.onCreateAssistant}>
                  <BotIcon className="size-4" />
                  <span>
                    <T>New assistant</T>
                  </span>
                </MenuItem>
              </MenuPopup>
            </Menu>
          </div>
        </div>
        <div className="mobile-glass-search mt-1 flex h-9 items-center gap-2 rounded-xl px-3">
          <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
          <input
            type="search"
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
              className="flex size-5 items-center justify-center rounded-full text-muted-foreground"
            >
              <XIcon className="size-3.5" />
            </button>
          ) : null}
        </div>
      </header>

      <div className="mobile-dock-spacer min-h-0 flex-1 overflow-y-auto">
        {!hasAny ? (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-20 text-center">
            <MessageSquareIcon className="size-7 text-muted-foreground/60" />
            <p className="text-sm font-medium text-foreground">
              {needle ? <T>No matching conversations</T> : <T>No conversations yet</T>}
            </p>
            <p className="text-xs text-muted-foreground">
              {needle ? (
                <T>Try a different keyword.</T>
              ) : (
                <T>Start a channel or talk to an assistant to get going.</T>
              )}
            </p>
          </div>
        ) : (
          <div className="pt-2">
            {activeRooms.length > 0 ? (
              <section aria-label={gt`In progress`}>
                <div className="px-4 pt-1 pb-1 text-xs font-medium text-muted-foreground">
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
                    onOpen={() => props.onOpenRoom(room.id)}
                  />
                ))}
              </section>
            ) : null}

            {otherRooms.length > 0 ? (
              <section aria-label={gt`All conversations`}>
                <div
                  className={cn(
                    "px-4 pb-1 text-xs font-medium text-muted-foreground",
                    activeRooms.length > 0 ? "pt-4" : "pt-1",
                  )}
                >
                  <T>All</T>
                </div>
                {otherRooms.map((room, index) => (
                  <MobileSpaceRoomRow
                    key={room.id}
                    space={space}
                    room={room}
                    now={now}
                    status="idle"
                    showSeparator={index > 0}
                    onOpen={() => props.onOpenRoom(room.id)}
                  />
                ))}
              </section>
            ) : null}

            {freshAssistants.length > 0 ? (
              <section aria-label={gt`Assistants`}>
                <div className="px-4 pt-4 pb-1 text-xs font-medium text-muted-foreground">
                  <T>Assistants</T>
                </div>
                {freshAssistants.map((assistant, index) => (
                  <MobileFreshAssistantRow
                    key={assistant.id}
                    assistant={assistant}
                    showSeparator={index > 0}
                    onOpen={() => props.onOpenRoom(`dm-${assistant.id}`)}
                  />
                ))}
              </section>
            ) : null}
          </div>
        )}
      </div>

      <CreateChannelDialog
        open={creatingChannel}
        assistants={space.assistants}
        onClose={() => setCreatingChannel(false)}
        onCreate={(name, memberIds) => {
          setCreatingChannel(false);
          props.onCreateChannel(name, memberIds);
        }}
      />

      <MobileTabDock activeTab="space" spaceBadge={totalUnread} />
    </div>
  );
}
