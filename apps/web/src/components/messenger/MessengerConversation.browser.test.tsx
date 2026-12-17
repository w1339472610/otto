import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { MessengerConversation } from "./MessengerConversation";
import type { MxActions, MxRoom, MxSpace, MxTask } from "./messengerModel";
import type { BotSpaceConnection } from "./useBotSpace";
import "./messenger.css";

const ROOM: MxRoom = {
  id: "dm-mira",
  kind: "dm",
  title: "主管",
  assistantId: "mira",
  members: ["me", "mira"],
  lastAt: 1,
  unread: 0,
};

function makeTask(partial: Partial<MxTask> & Pick<MxTask, "id" | "title" | "status">): MxTask {
  return {
    requesterId: "mira",
    doerId: "code",
    roomId: "dm-mira",
    brief: "",
    startedAt: 1_700_000_000_000,
    ...partial,
  };
}

function makeSpace(tasks: ReadonlyArray<MxTask>): MxSpace {
  return {
    now: 1_700_000_000_000,
    assistants: [
      {
        id: "mira",
        name: "主管",
        tagline: "总调度",
        canDispatch: true,
        ink: "#8b6ff5",
        shape: "orb",
      },
      {
        id: "code",
        name: "开发助手",
        tagline: "开发",
        canDispatch: false,
        ink: "#e87b35",
        shape: "squircle",
      },
    ],
    rooms: [ROOM],
    messages: tasks.map((task, index) => ({
      seq: index + 1,
      roomId: ROOM.id,
      by: "mira",
      at: 1_700_000_000_000 + index,
      kind: "dispatch" as const,
      text: task.title,
      task,
    })),
  };
}

function makeActions(): MxActions {
  return {
    openRoom: vi.fn(),
    openThread: vi.fn(),
    closePanel: vi.fn(),
    openTasks: vi.fn(),
    replyTo: vi.fn(),
    toggleReaction: vi.fn(),
    answer: vi.fn(),
    archiveTask: vi.fn(),
    send: vi.fn(async () => null),
    openSession: vi.fn(),
  };
}

const BOT_SPACE: BotSpaceConnection = {
  snapshot: null,
  error: null,
  command: vi.fn(async () => null),
};

it("places the focus entry first and shows a running status pill when collapsed", async () => {
  const space = makeSpace([
    makeTask({ id: "t-run", title: "制作生日快乐祝福网页", status: "running" }),
  ]);

  await using screen = await render(
    <div className="mx-root" style={{ width: 900, height: 600 }}>
      <MessengerConversation
        space={space}
        room={ROOM}
        sessions={[]}
        now={space.now}
        userName="你"
        actions={makeActions()}
        replyTo={null}
        tasksOpen={false}
        settingsOpen={false}
        mediaOpen={false}
        hasDrawer
        rightPanelOpen={false}
        showRightPanelToggle
        rightPanelShortcutLabel={null}
        botSpace={BOT_SPACE}
        providers={[]}
        onToggleSettings={vi.fn()}
        onToggleMedia={vi.fn()}
        onToggleRightPanel={vi.fn()}
        demo={false}
      />
    </div>,
    { router: false },
  );

  const actionsEl = screen.container.querySelector(".mx-head-actions");
  expect(actionsEl?.firstElementChild?.querySelector("[data-focus-card-toggle]")).not.toBeNull();

  const toggle = screen.container.querySelector<HTMLButtonElement>("[data-focus-card-toggle]");
  expect(toggle).not.toBeNull();
  expect(toggle?.classList.contains("mx-head-pill")).toBe(true);
  expect(toggle?.textContent?.trim()).toBe("进行中");
  expect(toggle?.querySelectorAll(".mx-head-dots i").length).toBe(3);
  expect(toggle?.querySelectorAll(".mx-head-pill-face").length).toBe(1);

  await userEvent.click(toggle!);

  await expect
    .element(
      page.getByRole("complementary", { name: "对话事项" }).getByText("制作生日快乐祝福网页"),
    )
    .toBeVisible();
  const openedToggle = screen.container.querySelector<HTMLButtonElement>(
    "[data-focus-card-toggle]",
  );
  expect(openedToggle?.classList.contains("mx-head-pill")).toBe(false);
});

it("keeps the centered title clear of the header actions when the conversation is narrow", async () => {
  const space = makeSpace([
    makeTask({ id: "t-run", title: "支持填写入驻表单后邀约", status: "running" }),
  ]);
  const room: MxRoom = { ...ROOM, title: "支持填写入驻表单后邀约商家并发送通知" };

  await using screen = await render(
    <div className="mx-root" style={{ display: "flex", width: 620, height: 600 }}>
      <MessengerConversation
        space={space}
        room={room}
        sessions={[]}
        now={space.now}
        userName="你"
        actions={makeActions()}
        replyTo={null}
        tasksOpen={false}
        settingsOpen={false}
        mediaOpen={false}
        hasDrawer
        rightPanelOpen={false}
        showRightPanelToggle
        rightPanelShortcutLabel={null}
        botSpace={BOT_SPACE}
        providers={[]}
        onToggleSettings={vi.fn()}
        onToggleMedia={vi.fn()}
        onToggleRightPanel={vi.fn()}
        demo={false}
      />
    </div>,
    { router: false },
  );

  const title = screen.container.querySelector(".mx-head-agent-btn")!.getBoundingClientRect();
  const actions = screen.container.querySelector(".mx-head-actions")!.getBoundingClientRect();
  expect(title.width).toBeGreaterThan(0);
  expect(title.right).toBeLessThanOrEqual(actions.left);
});

it("keeps compact focus pills circular/horizontal and header bounds clean when very narrow", async () => {
  const space = makeSpace([
    makeTask({ id: "t-wait", title: "确认政策下发逻辑", status: "waiting", doerId: "unknown" }),
  ]);
  const room: MxRoom = { ...ROOM, title: "经营管理新政策讨论频道很长很长的名字" };

  await using screen = await render(
    <div
      className="mx-root"
      data-sidebar-collapsed="true"
      style={{ display: "flex", width: 340, height: 600 }}
    >
      <MessengerConversation
        space={space}
        room={room}
        sessions={[]}
        now={space.now}
        userName="你"
        actions={makeActions()}
        replyTo={null}
        tasksOpen={false}
        settingsOpen={false}
        mediaOpen={false}
        hasDrawer
        rightPanelOpen={false}
        showRightPanelToggle
        rightPanelShortcutLabel={null}
        botSpace={BOT_SPACE}
        providers={[]}
        onToggleSettings={vi.fn()}
        onToggleMedia={vi.fn()}
        onToggleSearch={vi.fn()}
        onToggleRightPanel={vi.fn()}
        demo={false}
      />
    </div>,
    { router: false },
  );

  const head = screen.container.querySelector(".mx-head")!.getBoundingClientRect();
  const title = screen.container.querySelector(".mx-head-agent-btn")!.getBoundingClientRect();
  const actions = screen.container.querySelector(".mx-head-actions")!.getBoundingClientRect();
  const pill = screen.container
    .querySelector<HTMLButtonElement>(".mx-head-pill")!
    .getBoundingClientRect();

  expect(pill.width).toBeGreaterThanOrEqual(pill.height);
  expect(title.width).toBeGreaterThan(0);
  expect(title.left).toBeGreaterThanOrEqual(head.left + 40);
  expect(title.right).toBeLessThanOrEqual(actions.left);
  expect(actions.right).toBeLessThanOrEqual(head.right);
});

it("renders a status dot inside a compact queued pill when no assistant faces are present", async () => {
  const space = makeSpace([
    makeTask({ id: "t-queued", title: "排队中的任务", status: "queued", doerId: "unknown" }),
  ]);

  await using screen = await render(
    <div className="mx-root" style={{ display: "flex", width: 360, height: 600 }}>
      <MessengerConversation
        space={space}
        room={ROOM}
        sessions={[]}
        now={space.now}
        userName="你"
        actions={makeActions()}
        replyTo={null}
        tasksOpen={false}
        settingsOpen={false}
        mediaOpen={false}
        hasDrawer
        rightPanelOpen={false}
        showRightPanelToggle
        rightPanelShortcutLabel={null}
        botSpace={BOT_SPACE}
        providers={[]}
        onToggleSettings={vi.fn()}
        onToggleMedia={vi.fn()}
        onToggleSearch={vi.fn()}
        onToggleRightPanel={vi.fn()}
        demo={false}
      />
    </div>,
    { router: false },
  );

  const pillEl = screen.container.querySelector<HTMLButtonElement>(".mx-head-pill");
  expect(pillEl?.dataset.tone).toBe("queued");
  expect(pillEl?.dataset.compact).toBe("true");
  expect(pillEl?.querySelector('.mx-head-pill-dot[data-tone="queued"]')).not.toBeNull();
  const pillRect = pillEl!.getBoundingClientRect();
  expect(pillRect.width).toBeGreaterThanOrEqual(pillRect.height);
});

it("shows only the highest-priority pending state without counts when both waiting and running tasks exist", async () => {
  const space = makeSpace([
    makeTask({ id: "t-wait", title: "确认部署配置", status: "waiting" }),
    makeTask({ id: "t-run", title: "构建产物", status: "running", doerId: "mira" }),
  ]);

  await using screen = await render(
    <div className="mx-root" style={{ width: 900, height: 600 }}>
      <MessengerConversation
        space={space}
        room={ROOM}
        sessions={[]}
        now={space.now}
        userName="你"
        actions={makeActions()}
        replyTo={null}
        tasksOpen={false}
        settingsOpen={false}
        mediaOpen={false}
        hasDrawer
        rightPanelOpen={false}
        showRightPanelToggle
        rightPanelShortcutLabel={null}
        botSpace={BOT_SPACE}
        providers={[]}
        onToggleSettings={vi.fn()}
        onToggleMedia={vi.fn()}
        onToggleRightPanel={vi.fn()}
        demo={false}
      />
    </div>,
    { router: false },
  );

  const toggle = screen.container.querySelector<HTMLButtonElement>("[data-focus-card-toggle]");
  expect(toggle?.classList.contains("mx-head-pill")).toBe(true);
  expect(toggle?.dataset.tone).toBe("warn");
  expect(toggle?.textContent?.trim()).toBe("待处理");
  expect(toggle?.querySelector(".mx-head-dots")).toBeNull();
});

it("shows completed tasks in a dispatcher DM focus card just like assistant DMs", async () => {
  const actions = makeActions();
  const space = makeSpace([
    makeTask({
      id: "t-done",
      title: "评审 Mermaid 点餐流程技术方案",
      status: "done",
      archived: true,
    }),
  ]);

  await using screen = await render(
    <div className="mx-root" style={{ width: 900, height: 600 }}>
      <MessengerConversation
        space={space}
        room={ROOM}
        sessions={[]}
        now={space.now}
        userName="你"
        actions={actions}
        replyTo={null}
        tasksOpen={false}
        settingsOpen={false}
        mediaOpen={false}
        hasDrawer
        rightPanelOpen={false}
        showRightPanelToggle
        rightPanelShortcutLabel={null}
        botSpace={BOT_SPACE}
        providers={[]}
        onToggleSettings={vi.fn()}
        onToggleMedia={vi.fn()}
        onToggleRightPanel={vi.fn()}
        demo={false}
      />
    </div>,
    { router: false },
  );

  const toggle = screen.container.querySelector<HTMLButtonElement>("[data-focus-card-toggle]");
  expect(toggle).not.toBeNull();
  await userEvent.click(toggle!);

  const focusCard = page.getByRole("complementary", { name: "对话事项" });
  expect(focusCard.element().classList.contains("dropdown-glass")).toBe(true);
  expect(focusCard.element().closest(".mx-head")).toBeNull();
  expect(focusCard.getByRole("button", { name: /收件箱/ }).query()).toBeNull();
  const settledToggle = focusCard.getByRole("button", { name: "已收尾 1" });
  await expect.element(settledToggle).toBeVisible();
  await userEvent.click(settledToggle);
  await expect.element(focusCard.getByText("评审 Mermaid 点餐流程技术方案")).toBeVisible();
});

function makeLongSpace(count: number, room: MxRoom = ROOM): MxSpace {
  const base = 1_700_000_000_000;
  return {
    now: base + count * 60_000,
    assistants: [
      {
        id: "mira",
        name: "主管",
        tagline: "总调度",
        canDispatch: true,
        ink: "#8b6ff5",
        shape: "orb",
      },
    ],
    rooms: [room],
    messages: Array.from({ length: count }, (_, index) => ({
      seq: index + 1,
      roomId: room.id,
      by: index % 2 === 0 ? "me" : "mira",
      at: base + index * 60_000,
      kind: "text" as const,
      text: `历史消息 [${index + 1}]`,
    })),
  };
}

it("lazily renders only the newest messages and loads earlier batches on click while preserving scroll", async () => {
  const space = makeLongSpace(300);

  await using screen = await render(
    <div className="mx-root" style={{ width: 900, height: 600 }}>
      <MessengerConversation
        space={space}
        room={ROOM}
        sessions={[]}
        now={space.now}
        userName="你"
        actions={makeActions()}
        replyTo={null}
        tasksOpen={false}
        settingsOpen={false}
        mediaOpen={false}
        hasDrawer
        rightPanelOpen={false}
        showRightPanelToggle
        rightPanelShortcutLabel={null}
        botSpace={BOT_SPACE}
        providers={[]}
        onToggleSettings={vi.fn()}
        onToggleMedia={vi.fn()}
        onToggleRightPanel={vi.fn()}
        demo={false}
      />
    </div>,
    { router: false },
  );

  // Initially only the latest 75 messages (226..300) are rendered.
  expect(screen.container.textContent).toContain("历史消息 [300]");
  expect(screen.container.textContent).toContain("历史消息 [226]");
  expect(screen.container.textContent).not.toContain("历史消息 [225]");

  const loadBtn = screen.container.querySelector<HTMLButtonElement>(".mx-load-earlier");
  expect(loadBtn).not.toBeNull();
  expect(loadBtn?.textContent).toContain("加载更早消息");
  expect(loadBtn?.textContent).toContain("还有 225 条");

  const scrollEl = screen.container.querySelector<HTMLDivElement>(".mx-scroll")!;
  // Scroll up to the top to click the button.
  scrollEl.scrollTop = 0;
  scrollEl.dispatchEvent(new Event("scroll"));
  const heightBefore = scrollEl.scrollHeight;

  await userEvent.click(loadBtn!);

  // Now messages 26..300 are rendered (275 total), 25 remain hidden.
  await vi.waitFor(() => {
    expect(screen.container.textContent).toContain("历史消息 [26]");
  });
  expect(screen.container.textContent).not.toContain("历史消息 [25]");
  expect(scrollEl.scrollHeight).toBeGreaterThan(heightBefore);
  expect(scrollEl.scrollTop).toBeGreaterThan(0);

  const secondBtn = screen.container.querySelector<HTMLButtonElement>(".mx-load-earlier");
  expect(secondBtn).not.toBeNull();
  expect(secondBtn?.textContent).toContain("加载全部更早消息");
  expect(secondBtn?.textContent).toContain("还有 25 条");

  await userEvent.click(secondBtn!);

  await vi.waitFor(() => {
    expect(screen.container.textContent).toContain("历史消息 [1]");
  });
  expect(screen.container.querySelector(".mx-load-earlier")).toBeNull();
});

it("fetches older pages from the server once local messages are exhausted", async () => {
  const base = 1_700_000_000_000;
  const initialSpace: MxSpace = {
    ...makeLongSpace(20),
    messages: Array.from({ length: 20 }, (_, index) => ({
      seq: 101 + index,
      roomId: ROOM.id,
      by: index % 2 === 0 ? "me" : "mira",
      at: base + (101 + index) * 60_000,
      kind: "text" as const,
      text: `历史消息 [${101 + index}]`,
    })),
    olderMessageCounts: { [ROOM.id]: 10 },
  };

  const loadEarlierMessages = vi.fn(async () => ({
    messages: Array.from({ length: 10 }, (_, index) => ({
      seq: 91 + index,
      channelId: ROOM.id,
      by: "user",
      text: `历史消息 [${91 + index}]`,
      mentions: [],
      createdAt: new Date(base + (91 + index) * 60_000).toISOString(),
    })),
    remaining: 0,
  }));

  const botSpace: BotSpaceConnection = {
    ...BOT_SPACE,
    loadEarlierMessages,
  };

  await using screen = await render(
    <div className="mx-root" style={{ width: 900, height: 600 }}>
      <MessengerConversation
        space={initialSpace}
        room={ROOM}
        sessions={[]}
        now={initialSpace.now}
        userName="你"
        actions={makeActions()}
        replyTo={null}
        tasksOpen={false}
        settingsOpen={false}
        mediaOpen={false}
        hasDrawer
        rightPanelOpen={false}
        showRightPanelToggle
        rightPanelShortcutLabel={null}
        botSpace={botSpace}
        providers={[]}
        onToggleSettings={vi.fn()}
        onToggleMedia={vi.fn()}
        onToggleRightPanel={vi.fn()}
        demo={false}
      />
    </div>,
    { router: false },
  );

  const loadBtn = screen.container.querySelector<HTMLButtonElement>(".mx-load-earlier");
  expect(loadBtn).not.toBeNull();
  expect(loadBtn?.textContent).toContain("还有 10 条");

  await userEvent.click(loadBtn!);
  expect(loadEarlierMessages).toHaveBeenCalledExactlyOnceWith({
    channelId: ROOM.id,
    beforeSeq: 101,
    limit: 200,
  });

  const mergedSpace: MxSpace = {
    ...initialSpace,
    messages: [
      ...Array.from({ length: 10 }, (_, index) => ({
        seq: 91 + index,
        roomId: ROOM.id,
        by: "me",
        at: base + (91 + index) * 60_000,
        kind: "text" as const,
        text: `历史消息 [${91 + index}]`,
      })),
      ...initialSpace.messages,
    ],
    olderMessageCounts: {},
  };

  await screen.rerender(
    <div className="mx-root" style={{ width: 900, height: 600 }}>
      <MessengerConversation
        space={mergedSpace}
        room={ROOM}
        sessions={[]}
        now={mergedSpace.now}
        userName="你"
        actions={makeActions()}
        replyTo={null}
        tasksOpen={false}
        settingsOpen={false}
        mediaOpen={false}
        hasDrawer
        rightPanelOpen={false}
        showRightPanelToggle
        rightPanelShortcutLabel={null}
        botSpace={botSpace}
        providers={[]}
        onToggleSettings={vi.fn()}
        onToggleMedia={vi.fn()}
        onToggleRightPanel={vi.fn()}
        demo={false}
      />
    </div>,
  );

  await vi.waitFor(() => {
    expect(screen.container.textContent).toContain("历史消息 [91]");
  });
  expect(screen.container.querySelector(".mx-load-earlier")).toBeNull();
});

it("renders the top-right search icon button and triggers onToggleSearch", async () => {
  await page.viewport(1024, 720);
  const onToggleSearch = vi.fn();
  const space = makeSpace([]);

  await using screen = await render(
    <div className="mx-root" style={{ width: 900, height: 600 }}>
      <MessengerConversation
        space={space}
        room={ROOM}
        sessions={[]}
        now={space.now}
        userName="你"
        actions={makeActions()}
        replyTo={null}
        tasksOpen={false}
        settingsOpen={false}
        mediaOpen={false}
        searchOpen={false}
        hasDrawer={false}
        rightPanelOpen={false}
        showRightPanelToggle
        rightPanelShortcutLabel={null}
        botSpace={BOT_SPACE}
        providers={[]}
        onToggleSettings={vi.fn()}
        onToggleMedia={vi.fn()}
        onToggleSearch={onToggleSearch}
        onToggleRightPanel={vi.fn()}
        demo={false}
      />
    </div>,
    { router: false },
  );

  const searchBtn = screen.getByRole("button", { name: "搜索聊天记录" });
  await expect.element(searchBtn).toBeVisible();
  await userEvent.click(searchBtn);
  expect(onToggleSearch).toHaveBeenCalledTimes(1);
});

it("clears previous jump highlight when jumping to another message and auto-clears after timeout", async () => {
  await page.viewport(1024, 720);
  const space: MxSpace = {
    ...makeSpace([]),
    messages: [
      {
        seq: 1,
        roomId: ROOM.id,
        by: "me",
        at: 1_700_000_001_000,
        kind: "text",
        text: "第一条消息",
      },
      {
        seq: 2,
        roomId: ROOM.id,
        by: "mira",
        at: 1_700_000_002_000,
        kind: "answer",
        text: "第二条消息",
      },
    ],
  };

  let focusMessage: ((seq: number) => void) | null = null;
  await using screen = await render(
    <div className="mx-root" style={{ width: 900, height: 600 }}>
      <MessengerConversation
        space={space}
        room={ROOM}
        sessions={[]}
        now={space.now}
        userName="你"
        actions={makeActions()}
        replyTo={null}
        tasksOpen={false}
        settingsOpen={false}
        mediaOpen={false}
        searchOpen
        hasDrawer
        rightPanelOpen={false}
        showRightPanelToggle
        rightPanelShortcutLabel={null}
        botSpace={BOT_SPACE}
        providers={[]}
        onToggleSettings={vi.fn()}
        onToggleMedia={vi.fn()}
        onToggleSearch={vi.fn()}
        onToggleRightPanel={vi.fn()}
        onFocusMessageRef={(fn) => {
          focusMessage = fn;
        }}
        demo={false}
      />
    </div>,
    { router: false },
  );

  await vi.waitFor(() => {
    expect(focusMessage).not.toBeNull();
  });

  const msg1 = screen.container.querySelector<HTMLElement>('[data-chat-msg="1"]');
  const msg2 = screen.container.querySelector<HTMLElement>('[data-chat-msg="2"]');
  expect(msg1).not.toBeNull();
  expect(msg2).not.toBeNull();

  focusMessage!(1);
  expect(msg1?.dataset.jumpFlash).toBe("true");

  focusMessage!(2);
  expect(msg1?.dataset.jumpFlash).toBeUndefined();
  expect(msg2?.dataset.jumpFlash).toBe("true");

  await vi.waitFor(
    () => {
      expect(msg2?.dataset.jumpFlash).toBeUndefined();
    },
    { timeout: 3000 },
  );
});

it("shows pinned messages inside the focus card popover and jumps to the original message on click", async () => {
  const space: MxSpace = {
    ...makeSpace([]),
    messages: [
      {
        seq: 1,
        roomId: ROOM.id,
        by: "mira",
        at: 1_700_000_000_000 - 120_000,
        text: "重要结论：下周二统一升级数据库索引",
        kind: "text",
      },
      {
        seq: 2,
        roomId: ROOM.id,
        by: "me",
        at: 1_700_000_000_000 - 60_000,
        text: "收到，已经安排好了",
        kind: "text",
      },
    ],
  };

  const channelRoom: MxRoom = {
    ...ROOM,
    id: "ch-dev",
    kind: "channel",
    title: "研发群",
    notice: "## 项目目录\n- `/Volumes/work/t3-mira-bot`",
  };
  const channelSpace: MxSpace = {
    ...space,
    rooms: [channelRoom],
  };
  const onToggleNotice = vi.fn();

  await using screen = await render(
    <div className="mx-root" style={{ width: 900, height: 600 }}>
      <MessengerConversation
        space={channelSpace}
        room={channelRoom}
        sessions={[]}
        now={channelSpace.now}
        userName="你"
        actions={makeActions()}
        replyTo={null}
        tasksOpen={false}
        settingsOpen={false}
        mediaOpen={false}
        noticeOpen={false}
        rightPanelOpen={false}
        showRightPanelToggle
        rightPanelShortcutLabel={null}
        botSpace={BOT_SPACE}
        providers={[]}
        onToggleSettings={vi.fn()}
        onToggleMedia={vi.fn()}
        onToggleNotice={onToggleNotice}
        onToggleSearch={vi.fn()}
        onToggleRightPanel={vi.fn()}
        demo={false}
      />
    </div>,
    { router: false },
  );

  // Header omits pinned messages, channel notice, and inbox toggle buttons.
  expect(screen.container.querySelector('header button[aria-label="置顶消息"]')).toBeNull();
  expect(screen.container.querySelector('header button[aria-label="群公告"]')).toBeNull();
  expect(screen.container.querySelector("header button[data-inbox-header-toggle]")).toBeNull();
  expect(screen.container.querySelector("header button[data-right-panel-toggle]")).not.toBeNull();

  // Focus card popover still exposes the channel notice entry.
  const toggle = screen.container.querySelector<HTMLButtonElement>("[data-focus-card-toggle]")!;
  await userEvent.click(toggle);

  const focusCard = page.getByRole("complementary", { name: "对话事项" });
  const noticeRow = focusCard.getByRole("button", { name: "群公告 已设置" });
  await expect.element(noticeRow).toBeVisible();

  await userEvent.click(noticeRow);
  expect(onToggleNotice).toHaveBeenCalledTimes(1);
  await expect.poll(() => focusCard.query()).toBeNull();
});

it("unmounts the previous room scroll container when switching rooms with inline focus card open", async () => {
  await page.viewport(1280, 720);
  const codeRoom: MxRoom = {
    id: "dm-code",
    kind: "dm",
    title: "开发助手",
    assistantId: "code",
    members: ["me", "code"],
    lastAt: 2,
    unread: 0,
  };
  const lobbyRoom: MxRoom = {
    id: "lobby",
    kind: "channel",
    title: "大厅",
    members: ["me", "mira", "code"],
    lastAt: 3,
    unread: 0,
  };
  const space: MxSpace = {
    ...makeSpace([]),
    rooms: [ROOM, codeRoom, lobbyRoom],
    messages: [
      {
        seq: 1,
        roomId: ROOM.id,
        by: "mira",
        at: 1_700_000_001_000,
        kind: "text",
        text: "主管房间独有消息",
      },
      {
        seq: 2,
        roomId: codeRoom.id,
        by: "code",
        at: 1_700_000_002_000,
        kind: "text",
        text: "开发助手房间独有消息",
      },
      {
        seq: 3,
        roomId: lobbyRoom.id,
        by: "mira",
        at: 1_700_000_003_000,
        kind: "text",
        text: "大厅房间独有消息",
      },
    ],
  };

  const renderForRoom = (room: MxRoom) => (
    <div className="mx-root" style={{ width: 1120, height: 600 }}>
      <MessengerConversation
        space={space}
        room={room}
        sessions={[]}
        now={space.now}
        userName="你"
        actions={makeActions()}
        replyTo={null}
        tasksOpen={false}
        settingsOpen={false}
        mediaOpen={false}
        hasDrawer={false}
        rightPanelOpen={false}
        showRightPanelToggle
        rightPanelShortcutLabel={null}
        botSpace={BOT_SPACE}
        providers={[]}
        onToggleSettings={vi.fn()}
        onToggleMedia={vi.fn()}
        onToggleRightPanel={vi.fn()}
        demo={false}
      />
    </div>
  );

  await using screen = await render(renderForRoom(ROOM), { router: false });

  const convMain = screen.container.querySelector<HTMLElement>(".mx-conv-main")!;
  if (convMain.dataset.focusInline !== "true") {
    const toggle = screen.container.querySelector<HTMLButtonElement>("[data-focus-card-toggle]")!;
    await userEvent.click(toggle);
  }
  await vi.waitFor(() => {
    expect(convMain.dataset.focusInline).toBe("true");
  });

  await screen.rerender(renderForRoom(codeRoom));
  await vi.waitFor(() => {
    expect(screen.container.textContent).toContain("开发助手房间独有消息");
  });
  expect(screen.container.querySelectorAll(".mx-scroll")).toHaveLength(1);
  expect(screen.container.textContent).not.toContain("主管房间独有消息");

  await screen.rerender(renderForRoom(lobbyRoom));
  await vi.waitFor(() => {
    expect(screen.container.textContent).toContain("大厅房间独有消息");
  });
  expect(screen.container.querySelectorAll(".mx-scroll")).toHaveLength(1);
  expect(screen.container.textContent).not.toContain("开发助手房间独有消息");
});

it("houses media action inside the focus card instead of the header", async () => {
  await page.viewport(1280, 720);
  const channelRoom: MxRoom = {
    id: "ch-lobby",
    kind: "channel",
    title: "大厅",
    members: ["me", "mira"],
    lastAt: 1,
    unread: 0,
  };
  const space: MxSpace = {
    ...makeSpace([]),
    rooms: [ROOM, channelRoom],
    messages: [],
  };
  const onToggleMedia = vi.fn();

  await using screen = await render(
    <div className="mx-root" style={{ width: 1120, height: 600 }}>
      <MessengerConversation
        space={space}
        room={channelRoom}
        sessions={[]}
        now={space.now}
        userName="你"
        actions={makeActions()}
        replyTo={null}
        tasksOpen={false}
        settingsOpen={false}
        mediaOpen={false}
        searchOpen={false}
        hasDrawer={false}
        rightPanelOpen={false}
        showRightPanelToggle
        rightPanelShortcutLabel={null}
        botSpace={BOT_SPACE}
        providers={[]}
        onToggleSettings={vi.fn()}
        onToggleMedia={onToggleMedia}
        onToggleSearch={vi.fn()}
        onToggleRightPanel={vi.fn()}
        demo={false}
      />
    </div>,
    { router: false },
  );

  const convMain = screen.container.querySelector<HTMLElement>(".mx-conv-main")!;
  if (convMain.dataset.focusInline !== "true") {
    const toggle = screen.container.querySelector<HTMLButtonElement>("[data-focus-card-toggle]")!;
    await userEvent.click(toggle);
  }
  await vi.waitFor(() => {
    expect(convMain.dataset.focusInline).toBe("true");
  });

  const header = screen.container.querySelector("header.mx-head")!;
  expect(header.querySelector("[data-media-drawer-toggle]")).toBeNull();
  expect(header.querySelector("[data-search-drawer-toggle]")).not.toBeNull();

  const focusCard = screen.container.querySelector(".mx-focus-card")!;
  const mediaBtn = focusCard.querySelector<HTMLButtonElement>("[data-media-drawer-toggle]")!;
  expect(mediaBtn).not.toBeNull();

  await userEvent.click(mediaBtn);
  expect(onToggleMedia).toHaveBeenCalledTimes(1);
});

it("displays channel-bound routines in the focus card and dispatches open and command actions", async () => {
  const channelRoom: MxRoom = {
    id: "ch-bax",
    kind: "channel",
    title: "bax 工作台",
    members: ["me", "mira", "code"],
    lastAt: 1,
    unread: 0,
  };
  const space: MxSpace = {
    ...makeSpace([]),
    rooms: [ROOM, channelRoom],
    messages: [],
  };
  const command = vi.fn(async () => null);
  const onOpenRoutine = vi.fn();
  const routine = {
    id: "r-bax-daily",
    assistantId: "mira",
    name: "BAX 每日同步",
    prompt: "同步 BAX 公会创建进展",
    scheduleKind: "weekdays" as const,
    time: "10:00",
    quiet: true,
    delivery: "channel" as const,
    deliveryChannelId: "ch-bax",
    syncFeishu: false,
    enabled: true,
    createdAt: "2026-04-01T00:00:00.000Z",
    updatedAt: "2026-04-01T00:00:00.000Z",
  };
  const botSpace: BotSpaceConnection = {
    snapshot: {
      assistants: [],
      channels: [],
      bindings: [],
      routines: [routine],
    } as unknown as BotSpaceConnection["snapshot"],
    error: null,
    command,
  };

  await using screen = await render(
    <div className="mx-root" style={{ width: 900, height: 600 }}>
      <MessengerConversation
        space={space}
        room={channelRoom}
        sessions={[]}
        now={space.now}
        userName="你"
        actions={makeActions()}
        replyTo={null}
        tasksOpen={false}
        settingsOpen={false}
        mediaOpen={false}
        hasDrawer
        rightPanelOpen={false}
        showRightPanelToggle
        rightPanelShortcutLabel={null}
        botSpace={botSpace}
        providers={[]}
        onToggleSettings={vi.fn()}
        onToggleMedia={vi.fn()}
        onOpenRoutine={onOpenRoutine}
        onToggleRightPanel={vi.fn()}
        demo={false}
      />
    </div>,
    { router: false },
  );

  const toggle = screen.container.querySelector<HTMLButtonElement>("[data-focus-card-toggle]")!;
  await userEvent.click(toggle);

  const focusCard = page.getByRole("complementary", { name: "对话事项" });
  await userEvent.click(focusCard.getByText("定时任务", { exact: true }));
  await expect.element(focusCard.getByText("BAX 每日同步", { exact: true })).toBeVisible();
  await expect.element(focusCard.getByText("BAX 每日同步", { exact: true })).toBeVisible();
  await expect.element(focusCard.getByText("工作日 10:00", { exact: true })).toBeVisible();

  const row = focusCard
    .getByText("BAX 每日同步", { exact: true })
    .element()
    .closest(".mx-fc-row-wrap")!;
  await userEvent.hover(row);
  const pauseBtn = row.querySelector<HTMLButtonElement>("button[aria-label='暂停 BAX 每日同步']")!;
  await userEvent.click(pauseBtn);
  expect(command).toHaveBeenCalledWith({
    type: "saveRoutine",
    routine: { ...routine, enabled: false },
  });

  await userEvent.click(focusCard.getByText("BAX 每日同步", { exact: true }));
  expect(onOpenRoutine).toHaveBeenCalledWith(routine);
});
