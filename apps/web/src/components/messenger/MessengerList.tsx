import { formatWorkingDurationLabel } from "@t3tools/client-runtime/state/models";
import { useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  BellOffIcon,
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleDashedIcon,
  ClockIcon,
  EyeIcon,
  EyeOffIcon,
  HashIcon,
  MessageCircleIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";

import { Button } from "../ui/button";
import { SidebarInput } from "../ui/sidebar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarSearchField } from "../sidebar/SidebarSearchField";
import { CreateChannelDialog } from "./CreateChannelDialog";
import { AssistantFace, isLobbyRoom, RoomFace } from "./Faces";
import {
  TASK_WORDS,
  assistantOf,
  listTime,
  oneLine,
  roomMessages,
  roomPreview,
  spaceTasks,
  threadReplies,
  type MxAssistant,
  type MxRoom,
  type MxSpace,
  type MxTask,
} from "./messengerModel";
import {
  computeSnoozePresets,
  solveRoom,
  snoozeTask,
  toggleMarkUnreadRoom,
  toggleMuteRoom,
  togglePinRoom,
  toggleVisibleTab,
  unsnoozeTask,
  unsolveRoom,
  useMessengerUiState,
  type BotSidebarTabKey,
} from "./messengerUiStore";

type ScopeTab = "all" | BotSidebarTabKey;

interface ContextMenuState {
  readonly x: number;
  readonly y: number;
  readonly room: MxRoom;
}

interface SnoozeMenuState {
  readonly x: number;
  readonly y: number;
  readonly taskId: string;
}

const CUSTOMIZABLE_TABS: ReadonlyArray<{ readonly key: BotSidebarTabKey; readonly label: string }> =
  [
    { key: "attention", label: "收件箱" },
    { key: "dm", label: "助手" },
    { key: "channel", label: "频道" },
    { key: "topic", label: "话题" },
  ];

const ATTENTION_WORDS = {
  waiting: { mark: "◔", word: "待拍板" },
  failed: { mark: "✕", word: "没做完" },
  done: { mark: "✓", word: "完成" },
} as const;

export function MessengerList(props: {
  readonly space: MxSpace;
  readonly now: number;
  readonly roomId: string | undefined;
  readonly onOpenRoom: (roomId: string) => void;
  readonly onOpenThread: (roomId: string, seq: number) => void;
  readonly onOpenSettings: (roomId: string) => void;
  readonly onCreateChannel: (name: string, memberIds: ReadonlyArray<string>) => void;
  readonly onCreateAssistant: () => void;
  readonly onArchiveTask: (taskId: string, archived: boolean) => void;
  readonly onDeleteRoom: (room: MxRoom) => void;
}) {
  const { space, now } = props;
  const ui = useMessengerUiState();
  const messages = useMessages();
  const [scope, setScope] = useState<ScopeTab>("all");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [tabFilterOpen, setTabFilterOpen] = useState(false);
  const [newMenu, setNewMenu] = useState<"root" | "chat" | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [snoozeMenu, setSnoozeMenu] = useState<SnoozeMenuState | null>(null);

  const [runningOpen, setRunningOpen] = useState(true);
  const [snoozedOpen, setSnoozedOpen] = useState(false);
  const [settledOpen, setSettledOpen] = useState(false);

  const searchRef = useRef<HTMLInputElement>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keydown listener for Cmd+K search focus and Escape dismissal
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setContextMenu(null);
        setSnoozeMenu(null);
        setTabFilterOpen(false);
        setNewMenu((current) => (current === "chat" ? "root" : null));
        return;
      }
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k" || event.isComposing)
        return;
      const editable =
        event.target instanceof HTMLElement &&
        event.target.closest("input, textarea, [contenteditable]");
      if (editable) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes floating popovers on outside click
  useEffect(() => {
    if (!contextMenu && !snoozeMenu && !tabFilterOpen && newMenu === null) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.closest("[data-mx-popover]")) return;
      setContextMenu(null);
      setSnoozeMenu(null);
      setTabFilterOpen(false);
      setNewMenu(null);
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [contextMenu, snoozeMenu, tabFilterOpen, newMenu]);

  const effectiveScope: ScopeTab = scope !== "all" && !ui.visibleTabs[scope] ? "all" : scope;

  const createChannel = () => {
    setNewMenu(null);
    setCreating(true);
  };

  const createAssistant = () => {
    setNewMenu(null);
    props.onCreateAssistant();
  };

  const workingInRoom = (roomId: string) =>
    space.messages.some(
      (message) =>
        message.roomId === roomId &&
        ((message.state === "working" && message.by !== "me") ||
          (message.task !== undefined &&
            message.task.archived !== true &&
            (message.task.status === "running" || message.task.status === "queued"))),
    );
  const liveWaitingInRoom = (roomId: string) =>
    space.messages.some(
      (message) =>
        message.roomId === roomId &&
        (message.waiting === true ||
          (message.task !== undefined &&
            message.task.archived !== true &&
            message.task.status === "waiting")),
    );
  const needle = query.trim().toLowerCase();
  const matches = (haystack: string) => needle === "" || haystack.toLowerCase().includes(needle);
  const latest = (room: MxRoom) => roomMessages(space, room.id).at(-1)?.at ?? room.lastAt;

  const pinnedRooms = ui.pinnedRoomIds
    .map((id) => space.rooms.find((room) => room.id === id))
    .filter((room): room is MxRoom => room !== undefined);

  const sortedRooms = [...space.rooms].toSorted((left, right) => latest(right) - latest(left));

  const allActiveRooms = sortedRooms.filter((room) => {
    const isSolved = ui.solvedRoomIds.includes(room.id);
    if (needle === "") {
      return !isSolved;
    }
    return matches(room.title) || matches(roomPreview(space, room));
  });

  const talkedTo = new Set(
    space.rooms.filter((room) => room.kind === "dm").map((room) => room.assistantId),
  );
  const freshAssistants = space.assistants.filter((assistant) => !talkedTo.has(assistant.id));

  const dmRooms = sortedRooms.filter(
    (room) => room.kind === "dm" && (matches(room.title) || matches(roomPreview(space, room))),
  );
  const dmFresh = freshAssistants.filter(
    (assistant) => matches(assistant.name) || matches(assistant.tagline),
  );

  const channelRooms = sortedRooms.filter(
    (room) => room.kind === "channel" && (matches(room.title) || matches(roomPreview(space, room))),
  );

  const rawTasks = spaceTasks(space);
  const allTasksMap = new Map<string, (typeof rawTasks)[number]>();
  for (const entry of rawTasks) {
    const existing = allTasksMap.get(entry.task.id);
    if (!existing || entry.recordSeq > existing.recordSeq) {
      allTasksMap.set(entry.task.id, entry);
    }
  }
  const allTasks = [...allTasksMap.values()];
  const topics = allTasks
    .filter(({ task }) => task.archived !== true)
    .filter(
      ({ task, recordSeq }) =>
        threadReplies(space, recordSeq, task.roomId).length > 0 || task.status === "running",
    )
    .filter(({ task }) => matches(task.title));

  // Attention tab 3-tier partition
  const isSnoozedActive = (task: MxTask) => {
    const entry = ui.snoozedTasks[task.id];
    return entry !== undefined && entry.until > now;
  };

  const attentionItems = allTasks.filter(({ task }) => {
    if (task.archived === true) return false;
    if (isSnoozedActive(task)) return false;
    if (
      task.status === "running" ||
      task.status === "queued" ||
      task.status === "waiting_dependency"
    )
      return false;
    return matches(task.title) || matches(task.brief);
  });

  const runningItems = allTasks.filter(
    ({ task }) =>
      task.archived !== true &&
      (task.status === "running" ||
        task.status === "queued" ||
        task.status === "waiting_dependency"),
  );

  const snoozedItems = allTasks.filter(
    ({ task }) => task.archived !== true && isSnoozedActive(task),
  );

  const settledItems = allTasks.filter(({ task }) => task.archived === true);

  const attentionCount = allTasks.filter(
    ({ task }) =>
      task.archived !== true &&
      !isSnoozedActive(task) &&
      task.status !== "running" &&
      task.status !== "queued" &&
      task.status !== "waiting_dependency",
  ).length;

  const openRoomContextMenu = (event: ReactMouseEvent, room: MxRoom) => {
    event.preventDefault();
    event.stopPropagation();
    const x = Math.min(event.clientX, window.innerWidth - 196);
    const y = Math.min(event.clientY, window.innerHeight - 250);
    setSnoozeMenu(null);
    setContextMenu({ x, y, room });
  };

  const openSnoozeMenu = (event: ReactMouseEvent, taskId: string) => {
    event.preventDefault();
    event.stopPropagation();
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const x = Math.min(rect.right - 160, window.innerWidth - 176);
    const y = Math.min(rect.bottom + 6, window.innerHeight - 190);
    setContextMenu(null);
    setSnoozeMenu({ x: Math.max(8, x), y, taskId });
  };

  const renderRoomRow = (room: MxRoom, options: { readonly allowSolve: boolean }) => {
    const isSelected = room.id === props.roomId;
    const isSolved = ui.solvedRoomIds.includes(room.id);
    const isMuted = ui.mutedRoomIds.includes(room.id);
    const isMarkedUnread = ui.markedUnreadRoomIds.includes(room.id);
    const unreadCount = room.unread > 0 ? room.unread : isMarkedUnread ? 1 : 0;
    const hasUnreadMentionMe = (room.unreadMentions ?? 0) > 0;
    const assistant = room.kind === "dm" ? assistantOf(space, room.assistantId) : undefined;

    const isWorking = workingInRoom(room.id);
    const isWaiting = !isWorking && liveWaitingInRoom(room.id);

    return (
      <div
        key={room.id}
        className="mx-v2-row group"
        data-on={isSelected || undefined}
        data-unread={unreadCount > 0 || undefined}
        data-mention-me={hasUnreadMentionMe || undefined}
        data-muted={isMuted || undefined}
        onClick={() => props.onOpenRoom(room.id)}
        onContextMenu={(event) => openRoomContextMenu(event, room)}
        role="button"
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            props.onOpenRoom(room.id);
          }
        }}
      >
        <div className="mx-v2-row-avatar">
          {room.kind === "dm" ? (
            <AssistantFace assistant={assistant} size={36} working={isWorking} animate />
          ) : (
            <RoomFace size={36} room={room} assistants={space.assistants} />
          )}
          {isWorking ? (
            <span className="mx-felt-badge mx-felt-working" aria-label="后台执行中">
              <i />
              <i />
              <i />
            </span>
          ) : isWaiting ? (
            <span className="mx-felt-badge mx-felt-waiting" aria-label="等你拍板">
              !
            </span>
          ) : unreadCount > 0 ? (
            <span
              className="mx-felt-badge mx-felt-unread"
              data-muted={isMuted || undefined}
              data-mention-me={hasUnreadMentionMe || undefined}
            >
              {isMuted && !hasUnreadMentionMe ? "" : unreadCount > 99 ? "99+" : unreadCount}
            </span>
          ) : null}
        </div>
        <div className="mx-v2-row-main">
          <div className="mx-v2-row-top">
            <span className="mx-v2-row-title">
              {room.title}
              {isSolved && <span className="mx-v2-solved-tag">已收起</span>}
              {isMuted && <BellOffIcon className="mx-v2-muted-ico" aria-label="免打扰" />}
            </span>
            <span className="mx-v2-row-time">{listTime(latest(room), now)}</span>
            {options.allowSolve && !isSolved && (
              <SharedTooltipTrigger
                side="right"
                label="收尾会话"
                render={
                  <button
                    type="button"
                    className="mx-v2-solve-btn"
                    aria-label="收尾会话"
                    onClick={(event) => {
                      event.stopPropagation();
                      solveRoom(room.id);
                    }}
                  >
                    <CheckIcon className="size-3.5" />
                    <span>收尾</span>
                  </button>
                }
              />
            )}
          </div>
          <div className="mx-v2-row-preview">
            {hasUnreadMentionMe && <span className="mx-v2-mention-me">[有人@我]</span>}
            {roomPreview(space, room)}
          </div>
        </div>
      </div>
    );
  };

  const renderFreshAssistantRow = (assistant: MxAssistant) => (
    <div
      key={`fresh-${assistant.id}`}
      className="mx-v2-row"
      onClick={() => props.onOpenRoom(`dm-${assistant.id}`)}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          props.onOpenRoom(`dm-${assistant.id}`);
        }
      }}
    >
      <div className="mx-v2-row-avatar">
        <AssistantFace assistant={assistant} size={36} animate />
      </div>
      <div className="mx-v2-row-main">
        <div className="mx-v2-row-top">
          <span className="mx-v2-row-title">{assistant.name}</span>
        </div>
        <div className="mx-v2-row-preview">{assistant.tagline}</div>
      </div>
    </div>
  );

  const hasBottomDock =
    effectiveScope === "attention" &&
    (runningItems.length > 0 || snoozedItems.length > 0 || settledItems.length > 0);

  return (
    <aside className="mx-v2-side" aria-label="Trima 列表">
      <div className="mx-v2-fixed-top">
        <div className="mx-v2-search-row">
          <SidebarSearchField>
            <SidebarInput
              ref={searchRef}
              nativeInput
              type="search"
              value={query}
              placeholder="搜索"
              aria-label="搜索"
              onChange={(event) => setQuery(event.currentTarget.value)}
              className="min-w-0 flex-1"
            />
            {query !== "" ? (
              <Button
                type="button"
                size="icon-micro"
                variant="ghost-muted"
                className="shrink-0"
                aria-label="清空搜索"
                onClick={() => {
                  setQuery("");
                  searchRef.current?.focus();
                }}
              >
                <XIcon className="size-3" />
              </Button>
            ) : (
              <kbd className="mx-v2-kbd">⌘K</kbd>
            )}
          </SidebarSearchField>
          <div className="mx-v2-popover-anchor" data-mx-popover="">
            <button
              type="button"
              className="mx-v2-icon-btn"
              data-tip={newMenu === null ? "新建" : undefined}
              data-tip-pos="below"
              aria-label="新建"
              aria-haspopup="menu"
              aria-expanded={newMenu !== null || undefined}
              onClick={() => setNewMenu((current) => (current === null ? "root" : null))}
            >
              <PlusIcon className="size-4" />
            </button>
            {newMenu === "root" && (
              <div className="mx-v2-menu-popover" role="menu" aria-label="新建">
                <button
                  type="button"
                  role="menuitem"
                  className="mx-v2-menu-item"
                  onClick={() => setNewMenu("chat")}
                >
                  <span className="mx-v2-menu-ico">
                    <MessageCircleIcon className="size-3.5" />
                  </span>
                  <span className="mx-v2-menu-text">发起聊天</span>
                  <ChevronRightIcon className="mx-v2-menu-more" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="mx-v2-menu-item"
                  onClick={createAssistant}
                >
                  <span className="mx-v2-menu-ico">
                    <BotIcon className="size-3.5" />
                  </span>
                  <span className="mx-v2-menu-text">创建助手</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="mx-v2-menu-item"
                  onClick={createChannel}
                >
                  <span className="mx-v2-menu-ico">
                    <HashIcon className="size-3.5" />
                  </span>
                  <span className="mx-v2-menu-text">创建频道</span>
                </button>
              </div>
            )}
            {newMenu === "chat" && (
              <div className="mx-v2-menu-popover mx-v2-new-menu" role="menu" aria-label="发起聊天">
                <div className="mx-v2-new-head">
                  <button
                    type="button"
                    className="mx-v2-icon-btn"
                    aria-label="返回"
                    onClick={() => setNewMenu("root")}
                  >
                    <ArrowLeftIcon className="size-3.5" />
                  </button>
                  <span className="mx-v2-menu-title">发起聊天</span>
                </div>
                <div className="mx-v2-new-list">
                  {space.assistants.map((assistant) => (
                    <button
                      key={assistant.id}
                      type="button"
                      role="menuitem"
                      className="mx-v2-new-pick"
                      onClick={() => {
                        setNewMenu(null);
                        props.onOpenRoom(`dm-${assistant.id}`);
                      }}
                    >
                      <AssistantFace assistant={assistant} size={28} />
                      <span className="mx-v2-new-pick-main">
                        <span className="mx-v2-new-pick-name">{assistant.name}</span>
                        <span className="mx-v2-new-pick-tagline">{assistant.tagline}</span>
                      </span>
                    </button>
                  ))}
                  {space.assistants.length === 0 && (
                    <>
                      <div className="mx-v2-menu-title">还没有助手</div>
                      <button
                        type="button"
                        role="menuitem"
                        className="mx-v2-menu-item"
                        onClick={createAssistant}
                      >
                        <span className="mx-v2-menu-ico">
                          <BotIcon className="size-3.5" />
                        </span>
                        <span className="mx-v2-menu-text">创建助手</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <CreateChannelDialog
          open={creating}
          assistants={space.assistants}
          onClose={() => setCreating(false)}
          onCreate={(name, memberIds) => props.onCreateChannel(name, memberIds)}
        />

        {pinnedRooms.length > 0 && (
          <section className="mx-v2-pinned" aria-label="置顶">
            <div className="mx-v2-pinned-label">置顶</div>
            <div className="mx-v2-pinned-grid">
              {pinnedRooms.map((room) => {
                const assistant =
                  room.kind === "dm" ? assistantOf(space, room.assistantId) : undefined;
                const isSelected = room.id === props.roomId;
                return (
                  <button
                    key={room.id}
                    type="button"
                    className="mx-v2-pinned-tile"
                    data-on={isSelected || undefined}
                    onClick={() => props.onOpenRoom(room.id)}
                    onContextMenu={(event) => openRoomContextMenu(event, room)}
                    aria-label={room.title}
                  >
                    <span className="mx-v2-pinned-avatar">
                      {room.kind === "dm" ? (
                        <AssistantFace
                          assistant={assistant}
                          size={30}
                          working={workingInRoom(room.id)}
                          animate
                        />
                      ) : (
                        <RoomFace size={30} room={room} assistants={space.assistants} />
                      )}
                    </span>
                    <span className="mx-v2-pinned-name">{room.title}</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        <div className="mx-v2-scope-bar">
          <div className="mx-v2-scope-tabs" role="tablist" aria-label="列表分类">
            <button
              type="button"
              role="tab"
              aria-selected={effectiveScope === "all"}
              className="mx-v2-scope-tab"
              data-on={effectiveScope === "all" || undefined}
              onClick={() => setScope("all")}
            >
              全部
            </button>
            {ui.visibleTabs.attention && (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveScope === "attention"}
                className="mx-v2-scope-tab"
                data-on={effectiveScope === "attention" || undefined}
                onClick={() => setScope("attention")}
              >
                <span>收件箱</span>
                {attentionCount > 0 && <span className="mx-v2-scope-badge">{attentionCount}</span>}
              </button>
            )}
            {ui.visibleTabs.dm && (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveScope === "dm"}
                className="mx-v2-scope-tab"
                data-on={effectiveScope === "dm" || undefined}
                onClick={() => setScope("dm")}
              >
                助手
              </button>
            )}
            {ui.visibleTabs.channel && (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveScope === "channel"}
                className="mx-v2-scope-tab"
                data-on={effectiveScope === "channel" || undefined}
                onClick={() => setScope("channel")}
              >
                频道
              </button>
            )}
            {ui.visibleTabs.topic && (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveScope === "topic"}
                className="mx-v2-scope-tab"
                data-on={effectiveScope === "topic" || undefined}
                onClick={() => setScope("topic")}
              >
                话题
              </button>
            )}
          </div>

          <div className="mx-v2-popover-anchor" data-mx-popover="">
            <button
              type="button"
              className="mx-v2-icon-btn"
              data-tip={tabFilterOpen ? undefined : "自定义显示的 Tab 页"}
              data-tip-pos="below"
              aria-label="自定义显示的 Tab 页"
              aria-haspopup="menu"
              aria-expanded={tabFilterOpen || undefined}
              onClick={() => setTabFilterOpen((open) => !open)}
            >
              <SlidersHorizontalIcon className="size-3.5" />
            </button>
            {tabFilterOpen && (
              <div className="mx-v2-menu-popover" role="menu">
                <div className="mx-v2-menu-title">显示的 Tab 页</div>
                {CUSTOMIZABLE_TABS.map((tab) => {
                  const checked = ui.visibleTabs[tab.key];
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      className="mx-v2-menu-item"
                      data-on={checked || undefined}
                      onClick={() => toggleVisibleTab(tab.key)}
                    >
                      <span className="mx-v2-menu-box">{checked ? "✓" : ""}</span>
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="mx-v2-scroll">
        {effectiveScope === "all" && (
          <>
            {allActiveRooms.map((room) => renderRoomRow(room, { allowSolve: true }))}
            {allActiveRooms.length === 0 && (
              <div className="mx-v2-empty-hint">
                {needle !== "" ? "没有匹配的对话" : "当前活跃对话已全部收起"}
              </div>
            )}
            {freshAssistants.length > 0 && needle === "" && (
              <>
                <div className="mx-v2-section-label">还没聊过</div>
                {freshAssistants.map(renderFreshAssistantRow)}
              </>
            )}
          </>
        )}

        {effectiveScope === "dm" && (
          <>
            {dmRooms.map((room) => renderRoomRow(room, { allowSolve: false }))}
            {dmFresh.map(renderFreshAssistantRow)}
            {dmRooms.length === 0 && dmFresh.length === 0 && (
              <div className="mx-v2-empty-hint">没有匹配的助手</div>
            )}
          </>
        )}

        {effectiveScope === "channel" && (
          <>
            {channelRooms.map((room) => renderRoomRow(room, { allowSolve: false }))}
            {channelRooms.length === 0 && <div className="mx-v2-empty-hint">没有匹配的频道</div>}
          </>
        )}

        {effectiveScope === "topic" && (
          <>
            {topics.map(({ task, recordSeq }) => {
              const doer = assistantOf(space, task.doerId);
              const last = threadReplies(space, recordSeq, task.roomId).at(-1);
              return (
                <div
                  key={task.id}
                  className="mx-v2-row"
                  onClick={() => props.onOpenThread(task.roomId, recordSeq)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      props.onOpenThread(task.roomId, recordSeq);
                    }
                  }}
                >
                  <div className="mx-v2-row-avatar">
                    <AssistantFace
                      assistant={doer}
                      size={32}
                      working={task.status === "running"}
                      animate
                    />
                  </div>
                  <div className="mx-v2-row-main">
                    <div className="mx-v2-row-top">
                      <span className="mx-v2-row-title">{task.title}</span>
                      <span className="mx-v2-row-time">
                        {listTime(last?.at ?? task.startedAt, now)}
                      </span>
                    </div>
                    <div className="mx-v2-row-preview">
                      {doer?.name}：
                      {oneLine(last?.text ?? (task.status === "running" ? "工作中" : ""))}
                    </div>
                  </div>
                </div>
              );
            })}
            {topics.length === 0 && <div className="mx-v2-empty-hint">暂无活跃话题</div>}
          </>
        )}

        {effectiveScope === "attention" && (
          <>
            <div className="mx-v2-att-list">
              {attentionItems.map(({ task, recordSeq }) => {
                const doer = assistantOf(space, task.doerId);
                const room = space.rooms.find((r) => r.id === task.roomId);
                const attentionKind =
                  task.status === "waiting" || task.status === "failed" ? task.status : "done";
                const attention = ATTENTION_WORDS[attentionKind];
                return (
                  <div
                    key={task.id}
                    className="mx-v2-att-card group"
                    onClick={() => props.onOpenThread(task.roomId, recordSeq)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        props.onOpenThread(task.roomId, recordSeq);
                      }
                    }}
                  >
                    <div className="mx-v2-att-top">
                      <span className="mx-v2-att-source">
                        <AssistantFace assistant={doer} size={16} />
                        <span className="mx-v2-att-who">{doer?.name ?? "助手"}</span>
                      </span>
                      <span className="mx-v2-att-status-slot">
                        <span className="mx-v2-att-status" data-kind={attentionKind}>
                          <span aria-hidden="true">{attention.mark}</span>
                          <span>{attention.word}</span>
                        </span>
                        <span className="mx-v2-att-hover-acts">
                          <SharedTooltipTrigger
                            side="right"
                            label="稍后查看"
                            render={
                              <button
                                type="button"
                                className="mx-v2-att-act"
                                aria-label="稍后查看"
                                onClick={(event) => openSnoozeMenu(event, task.id)}
                              >
                                <ClockIcon className="size-3.5" />
                              </button>
                            }
                          />
                          <SharedTooltipTrigger
                            side="right"
                            label="收尾会话"
                            render={
                              <button
                                type="button"
                                className="mx-v2-att-act mx-v2-att-act-label"
                                aria-label="收尾会话"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  props.onArchiveTask(task.id, true);
                                }}
                              >
                                <CheckIcon className="size-3.5" />
                                <span>收尾</span>
                              </button>
                            }
                          />
                        </span>
                      </span>
                    </div>
                    <div className="mx-v2-att-title">{task.title}</div>
                    <div className="mx-v2-att-foot">
                      <span>{listTime(task.endedAt ?? task.startedAt, now)}</span>
                      {room && <span className="mx-v2-att-room">{room.title}</span>}
                    </div>
                  </div>
                );
              })}
              {attentionItems.length === 0 && (
                <div className="mx-v2-empty-hint">收件箱暂无事项</div>
              )}
            </div>

            {hasBottomDock && (
              <>
                {runningItems.length > 0 && (
                  <section className="mx-v2-dock mt-auto" aria-label="运行中">
                    <button
                      type="button"
                      className="mx-v2-dock-head"
                      onClick={() => setRunningOpen((v) => !v)}
                    >
                      <span>运行中</span>
                      <span className="mx-v2-dock-right">
                        <span>{runningItems.length}</span>
                        {runningOpen ? (
                          <ChevronDownIcon className="size-3.5" />
                        ) : (
                          <ChevronRightIcon className="size-3.5" />
                        )}
                      </span>
                    </button>
                    {runningOpen && (
                      <div className="mx-v2-dock-body">
                        {runningItems.map(({ task, recordSeq }) => {
                          const doer = assistantOf(space, task.doerId);
                          const room = space.rooms.find((r) => r.id === task.roomId);
                          return (
                            <button
                              key={task.id}
                              type="button"
                              className="mx-v2-att-card"
                              onClick={() => props.onOpenThread(task.roomId, recordSeq)}
                            >
                              <div className="mx-v2-att-top">
                                <span className="mx-v2-att-source">
                                  <AssistantFace
                                    assistant={doer}
                                    size={16}
                                    working={task.status === "running"}
                                  />
                                  <span className="mx-v2-att-who">{doer?.name ?? "助手"}</span>
                                </span>
                                <span className="mx-v2-running-status">
                                  <CircleDashedIcon aria-hidden className="size-3.5" />
                                  {task.status === "running" ? "工作中" : TASK_WORDS[task.status]}
                                  <span aria-hidden="true">
                                    {formatWorkingDurationLabel(now - task.startedAt, messages)}
                                  </span>
                                </span>
                              </div>
                              <div className="mx-v2-att-title">{task.title}</div>
                              <div className="mx-v2-att-foot">
                                <span>{listTime(task.startedAt, now)}</span>
                                {room && <span className="mx-v2-att-room">{room.title}</span>}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}

                {snoozedItems.length > 0 && (
                  <section
                    className={`mx-v2-dock ${runningItems.length === 0 ? "mt-auto" : ""}`}
                    aria-label="已暂缓"
                  >
                    <button
                      type="button"
                      className="mx-v2-dock-head"
                      onClick={() => setSnoozedOpen((v) => !v)}
                    >
                      <span>已暂缓</span>
                      <span className="mx-v2-dock-right">
                        <span>{snoozedItems.length}</span>
                        {snoozedOpen ? (
                          <ChevronDownIcon className="size-3.5" />
                        ) : (
                          <ChevronRightIcon className="size-3.5" />
                        )}
                      </span>
                    </button>
                    {snoozedOpen && (
                      <div className="mx-v2-dock-body">
                        {snoozedItems.map(({ task, recordSeq }) => {
                          const entry = ui.snoozedTasks[task.id];
                          const doer = assistantOf(space, task.doerId);
                          return (
                            <div
                              key={task.id}
                              className="mx-v2-settled-row group"
                              onClick={() => props.onOpenThread(task.roomId, recordSeq)}
                              role="button"
                              tabIndex={0}
                            >
                              <AssistantFace assistant={doer} size={18} />
                              <span className="mx-v2-settled-title">{task.title}</span>
                              <span className="mx-v2-settled-time">{entry?.label ?? ""}</span>
                              <button
                                type="button"
                                className="mx-v2-settled-restore"
                                data-tip="取消暂缓"
                                data-tip-pos="above"
                                aria-label="取消暂缓"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  unsnoozeTask(task.id);
                                }}
                              >
                                <RotateCcwIcon className="size-3" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}

                {settledItems.length > 0 && (
                  <section
                    className={`mx-v2-dock ${
                      runningItems.length + snoozedItems.length === 0 ? "mt-auto" : ""
                    }`}
                    aria-label="已结尾"
                  >
                    <button
                      type="button"
                      className="mx-v2-dock-head"
                      onClick={() => setSettledOpen((v) => !v)}
                    >
                      <span>已结尾</span>
                      <span className="mx-v2-dock-right">
                        <span>{settledItems.length}</span>
                        {settledOpen ? (
                          <ChevronDownIcon className="size-3.5" />
                        ) : (
                          <ChevronRightIcon className="size-3.5" />
                        )}
                      </span>
                    </button>
                    {settledOpen && (
                      <div className="mx-v2-dock-body">
                        {settledItems.map(({ task, recordSeq }) => {
                          const doer = assistantOf(space, task.doerId);
                          return (
                            <div
                              key={task.id}
                              className="mx-v2-settled-row group"
                              data-settled="true"
                              onClick={() => props.onOpenThread(task.roomId, recordSeq)}
                              role="button"
                              tabIndex={0}
                            >
                              <AssistantFace assistant={doer} size={18} />
                              <span className="mx-v2-settled-title">{task.title}</span>
                              <span className="mx-v2-settled-time">
                                {listTime(task.endedAt ?? task.startedAt, now)}
                              </span>
                              <button
                                type="button"
                                className="mx-v2-settled-restore"
                                data-tip="恢复"
                                data-tip-pos="above"
                                aria-label="恢复"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  props.onArchiveTask(task.id, false);
                                }}
                              >
                                <RotateCcwIcon className="size-3" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}
              </>
            )}
          </>
        )}
      </div>

      {contextMenu &&
        createPortal(
          <div
            className="mx-popover-portal mx-v2-ctx-menu"
            data-mx-popover=""
            style={{ left: contextMenu.x, top: contextMenu.y }}
            role="menu"
          >
            {(() => {
              const r = contextMenu.room;
              const isPinned = ui.pinnedRoomIds.includes(r.id);
              const isSolved = ui.solvedRoomIds.includes(r.id);
              const isMuted = ui.mutedRoomIds.includes(r.id);
              const isUnread = r.unread > 0 || ui.markedUnreadRoomIds.includes(r.id);
              return (
                <>
                  <button
                    type="button"
                    className="mx-v2-ctx-item"
                    onClick={() => {
                      togglePinRoom(r.id);
                      setContextMenu(null);
                    }}
                  >
                    {isPinned ? (
                      <PinOffIcon className="size-3.5" />
                    ) : (
                      <PinIcon className="size-3.5" />
                    )}
                    <span>{isPinned ? "取消置顶" : "置顶"}</span>
                  </button>
                  <button
                    type="button"
                    className="mx-v2-ctx-item"
                    onClick={() => {
                      if (isSolved) unsolveRoom(r.id);
                      else solveRoom(r.id);
                      setContextMenu(null);
                    }}
                  >
                    {isSolved ? (
                      <RotateCcwIcon className="size-3.5" />
                    ) : (
                      <CheckIcon className="size-3.5" />
                    )}
                    <span>{isSolved ? "重新打开" : "完成并收起"}</span>
                  </button>
                  <button
                    type="button"
                    className="mx-v2-ctx-item"
                    onClick={() => {
                      toggleMarkUnreadRoom(r.id, !isUnread);
                      setContextMenu(null);
                    }}
                  >
                    {isUnread ? (
                      <EyeIcon className="size-3.5" />
                    ) : (
                      <EyeOffIcon className="size-3.5" />
                    )}
                    <span>{isUnread ? "标为已读" : "标为未读"}</span>
                  </button>
                  <button
                    type="button"
                    className="mx-v2-ctx-item"
                    onClick={() => {
                      toggleMuteRoom(r.id);
                      setContextMenu(null);
                    }}
                  >
                    <BellOffIcon className="size-3.5" />
                    <span>{isMuted ? "取消免打扰" : "免打扰"}</span>
                  </button>
                  <div className="mx-v2-ctx-sep" />
                  <button
                    type="button"
                    className="mx-v2-ctx-item"
                    onClick={() => {
                      props.onOpenSettings(r.id);
                      setContextMenu(null);
                    }}
                  >
                    <PencilIcon className="size-3.5" />
                    <span>编辑</span>
                  </button>
                  {(r.kind === "dm" || (r.kind === "channel" && !isLobbyRoom(r))) && (
                    <button
                      type="button"
                      className="mx-v2-ctx-item danger"
                      onClick={() => {
                        props.onDeleteRoom(r);
                        setContextMenu(null);
                      }}
                    >
                      <Trash2Icon className="size-3.5" />
                      <span>删除</span>
                    </button>
                  )}
                </>
              );
            })()}
          </div>,
          document.body,
        )}

      {snoozeMenu &&
        createPortal(
          <div
            className="mx-popover-portal mx-v2-ctx-menu"
            data-mx-popover=""
            style={{ left: snoozeMenu.x, top: snoozeMenu.y }}
            role="menu"
          >
            <div className="mx-v2-menu-title">稍后提醒</div>
            {computeSnoozePresets(now).map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="mx-v2-ctx-item"
                onClick={() => {
                  snoozeTask(snoozeMenu.taskId, { until: preset.until, label: preset.tag });
                  setSnoozeMenu(null);
                }}
              >
                <ClockIcon className="size-3.5" />
                <span>{preset.label}</span>
              </button>
            ))}
          </div>,
          document.body,
        )}
    </aside>
  );
}
