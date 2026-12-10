import { defaultParseSearch, useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { getAppModalReturnSearchStr, isAppModalPage } from "../sidebar/mainAppLocation";
import { SidebarChromeFooter } from "../sidebar/SidebarChrome";
import { adaptBotSnapshot } from "./adaptBotSnapshot";
import { ConnectedAppsLauncher } from "./ConnectedAppsLauncher";
import { MessengerList } from "./MessengerList";
import { useNow } from "./messengerHooks";
import { ME, type MxRoom, type MxSpace } from "./messengerModel";
import {
  clearMarkUnreadRoom,
  dismissUndoToast,
  getLoadedAt,
  getMessengerUiState,
  setLastRoomId,
  showUndoToast,
  triggerModeSlide,
  unsolveRoom,
  updateMockSpace,
  useMessengerUiState,
} from "./messengerUiStore";
import { useBotSpace } from "./useBotSpace";

function parseSpaceSearch(searchStr: string): {
  readonly channel?: string;
  readonly mock?: "1";
} {
  const params = new URLSearchParams(searchStr);
  const channel = params.get("channel") ?? undefined;
  const { mock } = defaultParseSearch(searchStr);
  return {
    ...(channel ? { channel } : {}),
    ...(mock === "1" || mock === 1 ? { mock: "1" } : {}),
  };
}

export function BotSidebar(props: { readonly isElectron: boolean; readonly hidden?: boolean }) {
  const hidden = props.hidden === true;
  const navigate = useNavigate();
  const router = useRouter();
  const location = useLocation({
    select: (loc) => ({ pathname: loc.pathname, searchStr: loc.searchStr }),
  });
  const modalOpen = isAppModalPage(location.pathname);
  const [lastSpaceSearchStr, setLastSpaceSearchStr] = useState(() =>
    modalOpen ? getAppModalReturnSearchStr() : location.searchStr,
  );
  if (!modalOpen && lastSpaceSearchStr !== location.searchStr) {
    setLastSpaceSearchStr(location.searchStr);
  }
  const searchStr = modalOpen ? lastSpaceSearchStr : location.searchStr;
  const parsed = parseSpaceSearch(searchStr);
  const isMock = parsed.mock === "1";

  const botSpace = useBotSpace(!isMock);
  const ui = useMessengerUiState();

  const liveTicking = isMock
    ? ui.mockSpace.messages.some((message) => message.state === "working")
    : botSpace.snapshot !== null &&
      (botSpace.snapshot.messages.some((message) => message.card?.state === "working") ||
        botSpace.snapshot.tasks.some(
          (task) => task.status === "running" || task.status === "waiting",
        ));

  const now = useNow(getLoadedAt(), liveTicking);

  const space: MxSpace | null = isMock
    ? ui.mockSpace
    : botSpace.snapshot === null
      ? null
      : adaptBotSnapshot(botSpace.snapshot, now);

  const savedRoomId = parsed.channel ?? ui.lastRoomId;
  const mostRecentRoom =
    space === null
      ? undefined
      : [...space.rooms].toSorted((left, right) => right.lastAt - left.lastAt)[0];
  const activeRoom: MxRoom | undefined =
    space === null
      ? undefined
      : (space.rooms.find((item) => item.id === savedRoomId) ?? mostRecentRoom ?? space.rooms[0]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-reopens solved rooms when new unread messages arrive
  useEffect(() => {
    if (space === null) return;
    for (const room of space.rooms) {
      if (room.unread > 0 && ui.solvedRoomIds.includes(room.id)) {
        unsolveRoom(room.id);
      }
    }
  }, [space, ui.solvedRoomIds]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds Cmd+1/Cmd+2 mode switch shortcuts while in Bot mode
  useEffect(() => {
    if (hidden) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isAppModalPage(router.state.location.pathname)) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.isComposing)
        return;
      if (event.key !== "1" && event.key !== "2") return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest("input, textarea, select, [contenteditable]")
      ) {
        return;
      }
      if (event.key === "2") {
        event.preventDefault();
        const currentUi = getMessengerUiState();
        triggerModeSlide("to-sessions");
        if (currentUi.lastSessionPath && !currentUi.lastSessionPath.startsWith("/space")) {
          void router.navigate({ href: currentUi.lastSessionPath });
        } else {
          void navigate({ to: "/" });
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hidden, navigate, router]);

  const navigateSpace = (next: {
    channel?: string;
    thread?: number;
    settings?: "1";
    create?: "assistant";
    edit?: string;
  }) => {
    if (next.channel) {
      setLastRoomId(next.channel);
      clearMarkUnreadRoom(next.channel);
    }
    void navigate({
      to: "/space",
      search: {
        ...(isMock ? { mock: "1" as const } : {}),
        ...next,
      },
      resetScroll: false,
    });
  };

  const handleOpenRoom = (roomId: string) => {
    if (space !== null && !space.rooms.some((candidate) => candidate.id === roomId)) {
      const assistant = space.assistants.find((item) => `dm-${item.id}` === roomId);
      if (assistant !== undefined) {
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
                lastAt: Date.now(),
                unread: 0,
              },
              ...current.rooms,
            ],
          }));
        } else {
          void botSpace.command({ type: "openDm", assistantId: assistant.id }).then((err) => {
            if (err !== null) showUndoToast(err);
          });
        }
      }
    }
    unsolveRoom(roomId);
    navigateSpace({ channel: roomId });
  };

  const handleOpenThread = (roomId: string, seq: number) => {
    unsolveRoom(roomId);
    navigateSpace({ channel: roomId, thread: seq });
  };

  const handleOpenSettingsForRoom = (roomId: string) => {
    unsolveRoom(roomId);
    navigateSpace({ channel: roomId, settings: "1" });
  };

  const handleCreateAssistant = () => {
    navigateSpace({
      ...(activeRoom !== undefined ? { channel: activeRoom.id } : {}),
      settings: "1",
      create: "assistant",
    });
  };

  const handleCreateChannel = (name: string, memberIds: ReadonlyArray<string>) => {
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
      navigateSpace({ channel: id });
      showUndoToast(`已创建频道「${name}」`);
      return;
    }
    void botSpace.command({ type: "createChannel", name, memberIds }).then((err) => {
      if (err !== null) showUndoToast(err);
      else showUndoToast(`已创建频道「${name}」`);
    });
  };

  const handleArchiveTask = (taskId: string, archived: boolean) => {
    if (isMock) {
      updateMockSpace((current) => ({
        ...current,
        messages: current.messages.map((message) =>
          message.task?.id === taskId
            ? { ...message, task: { ...message.task, archived } }
            : message,
        ),
      }));
      showUndoToast(archived ? "已收尾" : "已恢复到收件箱", () => {
        updateMockSpace((current) => ({
          ...current,
          messages: current.messages.map((message) =>
            message.task?.id === taskId
              ? { ...message, task: { ...message.task, archived: !archived } }
              : message,
          ),
        }));
      });
      return;
    }
    void botSpace.command({ type: "archiveTask", taskId, archived }).then((err) => {
      if (err !== null) showUndoToast(err);
      else {
        showUndoToast(archived ? "已收尾" : "已恢复到收件箱", () => {
          void botSpace.command({ type: "archiveTask", taskId, archived: !archived });
        });
      }
    });
  };

  const handleDeleteRoom = (room: MxRoom) => {
    if (room.kind === "dm" && room.assistantId) {
      if (isMock) {
        updateMockSpace((current) => ({
          ...current,
          assistants: current.assistants.filter((a) => a.id !== room.assistantId),
          rooms: current.rooms.filter((r) => r.id !== room.id),
        }));
        showUndoToast(`已删除「${room.title}」`);
        return;
      }
      void botSpace.command({ type: "deleteAssistant", id: room.assistantId }).then((err) => {
        if (err !== null) showUndoToast(err);
        else showUndoToast(`已删除「${room.title}」`);
      });
      return;
    }
    showUndoToast("频道暂不支持删除");
  };

  return (
    <div className="mx-bot-sidebar flex min-h-0 flex-1 flex-col">
      {space === null ? (
        <div className="flex flex-1 items-center justify-center px-4 text-xs text-muted-foreground">
          {botSpace.error !== null ? `连接失败：${botSpace.error}` : "正在连接空间…"}
        </div>
      ) : (
        <MessengerList
          space={space}
          now={now}
          roomId={activeRoom?.id}
          onOpenRoom={handleOpenRoom}
          onOpenThread={handleOpenThread}
          onOpenSettings={handleOpenSettingsForRoom}
          onCreateChannel={handleCreateChannel}
          onCreateAssistant={handleCreateAssistant}
          onArchiveTask={handleArchiveTask}
          onDeleteRoom={handleDeleteRoom}
        />
      )}
      <SidebarChromeFooter
        extraUtility={hidden ? null : <ConnectedAppsLauncher isMock={isMock} />}
      />
      {ui.undoToast !== null && (
        <div className="mx-undo-toast" key={ui.undoToast.at} role="status">
          <span>{ui.undoToast.text}</span>
          {ui.undoToast.onUndo && (
            <button
              type="button"
              className="mx-undo-btn"
              onClick={() => {
                ui.undoToast?.onUndo?.();
                dismissUndoToast();
              }}
            >
              撤销
            </button>
          )}
        </div>
      )}
    </div>
  );
}
