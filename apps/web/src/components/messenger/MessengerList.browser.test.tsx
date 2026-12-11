import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import "./messenger.css";
import { MessengerList } from "./MessengerList";
import { ME, type MxAssistant, type MxRoom, type MxSpace } from "./messengerModel";
import {
  dismissUndoToast,
  getMessengerUiState,
  solveRoom,
  togglePinRoom,
  unsolveRoom,
} from "./messengerUiStore";

const assistant: MxAssistant = {
  id: "research",
  name: "调研助手",
  tagline: "查资料、读论文",
  canDispatch: false,
  ink: "#8b5cf6",
  shape: "orb",
};
const room: MxRoom = {
  id: "general",
  kind: "channel",
  title: "大厅",
  members: [ME],
  lastAt: 0,
  unread: 0,
};
const space: MxSpace = {
  assistants: [assistant],
  rooms: [room],
  messages: [],
  now: 0,
};

it("starts a chat with the assistant picked from the new menu", async () => {
  const onOpenRoom = vi.fn();
  await using screen = await render(
    <MessengerList
      space={space}
      now={0}
      roomId={room.id}
      onOpenRoom={onOpenRoom}
      onOpenThread={vi.fn()}
      onOpenSettings={vi.fn()}
      onCreateChannel={vi.fn()}
      onCreateAssistant={vi.fn()}
      onArchiveTask={vi.fn()}
      onDeleteRoom={vi.fn()}
    />,
    // The list renders no links and reads no route.
    { router: false },
  );

  await userEvent.click(screen.getByRole("button", { name: "新建" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "发起聊天" }));

  const pick = screen.getByRole("menuitem", { name: new RegExp(assistant.name) });
  await expect.element(pick).toBeVisible();
  await userEvent.click(pick);
  expect(onOpenRoom).toHaveBeenCalledExactlyOnceWith(`dm-${assistant.id}`);
  await expect.element(screen.getByRole("menu")).not.toBeInTheDocument();
});

it("keeps collapsing and pinning a room independent", async () => {
  togglePinRoom(room.id);
  using _unpin = {
    [Symbol.dispose]: () => {
      dismissUndoToast();
      if (getMessengerUiState().pinnedRoomIds.includes(room.id)) togglePinRoom(room.id);
      unsolveRoom(room.id);
    },
  };

  await using screen = await render(
    <MessengerList
      space={space}
      now={0}
      roomId={room.id}
      onOpenRoom={vi.fn()}
      onOpenThread={vi.fn()}
      onOpenSettings={vi.fn()}
      onCreateChannel={vi.fn()}
      onCreateAssistant={vi.fn()}
      onArchiveTask={vi.fn()}
      onDeleteRoom={vi.fn()}
    />,
    { router: false },
  );

  await expect.element(screen.getByRole("button", { name: room.title })).toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "收尾会话" })).toBeInTheDocument();

  const row = screen.container.querySelector(".mx-v2-row");
  expect(row).toBeInstanceOf(HTMLElement);
  row!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await userEvent.click(page.getByRole("menu").getByRole("button", { name: "完成并收起" }));

  await expect.element(screen.getByRole("button", { name: "完成并收起" })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: room.title })).toBeInTheDocument();
  expect(getMessengerUiState().pinnedRoomIds).toContain(room.id);

  const tile = screen.container.querySelector(".mx-v2-pinned-tile");
  expect(tile).toBeInstanceOf(HTMLElement);
  tile!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await userEvent.click(page.getByRole("menu").getByRole("button", { name: "重新打开" }));
  await expect.element(screen.getByRole("button", { name: "收尾会话" })).toBeInTheDocument();

  solveRoom(room.id);
  togglePinRoom(room.id);
  expect(getMessengerUiState().solvedRoomIds).toContain(room.id);
  expect(getMessengerUiState().pinnedRoomIds).not.toContain(room.id);
});

it("creates a channel with the default assistant and picked assistants from the modal", async () => {
  const lead: MxAssistant = {
    id: "lead",
    name: "Mira Bot",
    tagline: "总助理",
    canDispatch: true,
    ink: "#3b82f6",
    shape: "orb",
  };
  const dev: MxAssistant = {
    id: "dev",
    name: "产品研发",
    tagline: "写代码",
    canDispatch: false,
    ink: "#f59e0b",
    shape: "star",
  };
  const ops: MxAssistant = {
    id: "ops",
    name: "问题排查",
    tagline: "排障",
    canDispatch: false,
    ink: "#10b981",
    shape: "capsule",
  };
  const multiSpace: MxSpace = {
    assistants: [lead, dev, ops],
    rooms: [room],
    messages: [],
    now: 0,
  };
  const onCreateChannel = vi.fn();

  await using screen = await render(
    <MessengerList
      space={multiSpace}
      now={0}
      roomId={room.id}
      onOpenRoom={vi.fn()}
      onOpenThread={vi.fn()}
      onOpenSettings={vi.fn()}
      onCreateChannel={onCreateChannel}
      onCreateAssistant={vi.fn()}
      onArchiveTask={vi.fn()}
      onDeleteRoom={vi.fn()}
    />,
    { router: false },
  );

  await userEvent.click(screen.getByRole("button", { name: "新建" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "创建频道" }));

  const dialog = page.getByRole("dialog", { name: "新建频道" });
  await expect.element(dialog).toBeVisible();
  await expect.element(dialog.getByText("助手 · Mira Bot 默认在")).toBeVisible();

  await userEvent.fill(dialog.getByRole("textbox", { name: "频道名称" }), "增长项目");
  await userEvent.click(dialog.getByRole("checkbox", { name: "产品研发" }));
  await userEvent.click(dialog.getByRole("button", { name: "创建频道" }));

  expect(onCreateChannel).toHaveBeenCalledExactlyOnceWith("增长项目", ["lead", "dev"]);
  await expect.element(dialog).not.toBeInTheDocument();
});

it("mutes settled session avatars to grayscale until hovered", async () => {
  const settledSpace: MxSpace = {
    assistants: [assistant],
    rooms: [room],
    messages: [
      {
        seq: 1,
        roomId: room.id,
        by: assistant.id,
        at: 1_000,
        kind: "dispatch",
        text: "已完成的任务",
        task: {
          id: "task-settled-1",
          roomId: room.id,
          title: "核对派活流程",
          brief: "核对派活流程",
          requesterId: ME,
          doerId: assistant.id,
          status: "done",
          startedAt: 1_000,
          endedAt: 2_000,
          archived: true,
        },
      },
    ],
    now: 3_000,
  };

  await using screen = await render(
    <MessengerList
      space={settledSpace}
      now={3_000}
      roomId={room.id}
      onOpenRoom={vi.fn()}
      onOpenThread={vi.fn()}
      onOpenSettings={vi.fn()}
      onCreateChannel={vi.fn()}
      onCreateAssistant={vi.fn()}
      onArchiveTask={vi.fn()}
      onDeleteRoom={vi.fn()}
    />,
    { router: false },
  );

  await userEvent.click(screen.getByRole("tab", { name: "收件箱" }));
  await userEvent.click(screen.getByRole("button", { name: /已结尾/ }));

  const settledRow = screen.container.querySelector('.mx-v2-settled-row[data-settled="true"]');
  expect(settledRow).toBeInstanceOf(HTMLElement);
  const avatar = settledRow!.querySelector(".mx-face");
  expect(avatar).toBeInstanceOf(HTMLElement);

  await expect.poll(() => getComputedStyle(avatar!).filter).toBe("grayscale(1)");
  await expect.poll(() => getComputedStyle(avatar!).opacity).toBe("0.4");

  await userEvent.hover(settledRow!);

  await expect.poll(() => getComputedStyle(avatar!).filter).toBe("grayscale(0)");
  await expect.poll(() => getComputedStyle(avatar!).opacity).toBe("1");
});

it("positions the new button tooltip below and hides it while the menu is open", async () => {
  await using screen = await render(
    <div className="mx-bot-sidebar">
      <MessengerList
        space={space}
        now={0}
        roomId={room.id}
        onOpenRoom={vi.fn()}
        onOpenThread={vi.fn()}
        onOpenSettings={vi.fn()}
        onCreateChannel={vi.fn()}
        onCreateAssistant={vi.fn()}
        onArchiveTask={vi.fn()}
        onDeleteRoom={vi.fn()}
      />
    </div>,
    { router: false },
  );

  const newButton = screen.getByRole("button", { name: "新建" }).element();
  expect(newButton).toBeInstanceOf(HTMLElement);
  expect(newButton.getAttribute("data-tip")).toBe("新建");
  expect(newButton.getAttribute("data-tip-pos")).toBe("below");
  expect(getComputedStyle(newButton).position).toBe("relative");
  expect(Number.parseFloat(getComputedStyle(newButton, "::after").top)).toBeGreaterThanOrEqual(
    newButton.getBoundingClientRect().height,
  );

  await userEvent.click(newButton);
  expect(newButton.getAttribute("aria-expanded")).toBe("true");
  expect(newButton.getAttribute("data-tip")).toBeNull();
});

it("renders running task cards with assistant avatar, title, time, and room name", async () => {
  const runningSpace: MxSpace = {
    ...space,
    messages: [
      {
        seq: 1,
        roomId: room.id,
        by: assistant.id,
        at: 1_000,
        kind: "dispatch",
        text: "正在执行",
        task: {
          id: "task-running-1",
          roomId: room.id,
          title: "修复触达记录字段缺失导致 Workspace 异常",
          brief: "修复触达记录字段缺失",
          requesterId: ME,
          doerId: assistant.id,
          status: "running",
          startedAt: 1_000,
        },
      },
    ],
    now: 61_000,
  };
  const onOpenThread = vi.fn();

  await using screen = await render(
    <MessengerList
      space={runningSpace}
      now={61_000}
      roomId={room.id}
      onOpenRoom={vi.fn()}
      onOpenThread={onOpenThread}
      onOpenSettings={vi.fn()}
      onCreateChannel={vi.fn()}
      onCreateAssistant={vi.fn()}
      onArchiveTask={vi.fn()}
      onDeleteRoom={vi.fn()}
    />,
    { router: false },
  );

  await userEvent.click(screen.getByRole("tab", { name: "收件箱" }));

  const runningSection = screen.container.querySelector('section[aria-label="运行中"]');
  expect(runningSection).toBeInstanceOf(HTMLElement);
  const runningCard = runningSection!.querySelector(".mx-v2-att-card");
  expect(runningCard).toBeInstanceOf(HTMLElement);
  expect(runningCard!.querySelector(".mx-face")).toBeInstanceOf(HTMLElement);
  expect(runningCard!.querySelector(".mx-v2-att-who")?.textContent).toBe(assistant.name);
  expect(runningCard!.querySelector(".mx-v2-running-status")?.textContent).toContain("工作中");
  expect(runningCard!.querySelector(".mx-v2-att-title")?.textContent).toBe(
    "修复触达记录字段缺失导致 Workspace 异常",
  );
  const foot = runningCard!.querySelector(".mx-v2-att-foot");
  expect(foot).toBeInstanceOf(HTMLElement);
  expect(foot!.textContent).toContain(room.title);
  expect(runningCard!.querySelector(".mx-v2-att-room")?.textContent).toBe(room.title);

  await userEvent.click(runningCard!);
  expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(room.id, 1);
});

it("shows delete action in context menu for custom channels but not for lobby", async () => {
  const customRoom: MxRoom = { ...room, id: "c-custom", title: "自定义频道" };
  const onDeleteRoom = vi.fn();

  await using screen = await render(
    <MessengerList
      space={{ ...space, rooms: [room, customRoom] }}
      now={61_000}
      roomId={customRoom.id}
      onOpenRoom={vi.fn()}
      onOpenThread={vi.fn()}
      onOpenSettings={vi.fn()}
      onCreateChannel={vi.fn()}
      onCreateAssistant={vi.fn()}
      onArchiveTask={vi.fn()}
      onDeleteRoom={onDeleteRoom}
    />,
    { router: false },
  );

  const customRow = screen.getByRole("button", { name: new RegExp(customRoom.title) }).element();
  customRow.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await expect.element(screen.getByRole("button", { name: "删除" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "删除" }));
  expect(onDeleteRoom).toHaveBeenCalledExactlyOnceWith(customRoom);

  const lobbyRow = screen.getByRole("button", { name: /大厅/ }).element();
  lobbyRow.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await expect.element(screen.getByRole("button", { name: "编辑" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "删除" })).not.toBeInTheDocument();
});

it("shows [有人@我] prefix and mention badge when a room has unread user mentions", async () => {
  const mentionedRoom: MxRoom = {
    ...room,
    id: "c-alert",
    title: "发布频道",
    unread: 2,
    unreadMentions: 1,
  };
  const quietRoom: MxRoom = {
    ...room,
    id: "c-quiet",
    title: "普通频道",
    unread: 1,
  };

  await using screen = await render(
    <MessengerList
      space={{ ...space, rooms: [mentionedRoom, quietRoom] }}
      now={61_000}
      roomId={quietRoom.id}
      onOpenRoom={vi.fn()}
      onOpenThread={vi.fn()}
      onOpenSettings={vi.fn()}
      onCreateChannel={vi.fn()}
      onCreateAssistant={vi.fn()}
      onArchiveTask={vi.fn()}
      onDeleteRoom={vi.fn()}
    />,
    { router: false },
  );

  const alertRow = screen.getByRole("button", { name: /发布频道/ }).element();
  expect(alertRow.hasAttribute("data-mention-me")).toBe(true);
  expect(alertRow.querySelector(".mx-v2-mention-me")?.textContent).toBe("[有人@我]");
  expect(alertRow.querySelector(".mx-felt-unread")?.hasAttribute("data-mention-me")).toBe(true);

  const quietRow = screen.getByRole("button", { name: /普通频道/ }).element();
  expect(quietRow.hasAttribute("data-mention-me")).toBe(false);
  expect(quietRow.querySelector(".mx-v2-mention-me")).toBeNull();
});
