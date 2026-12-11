import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ChannelTimelineDrawer } from "./ChannelTimelineDrawer";
import { ME, type MxActions, type MxRoom, type MxSpace, type MxTask } from "./messengerModel";
import "./messenger.css";

const NOW = Date.parse("2026-12-11T12:00:00+08:00");

const ROOM: MxRoom = {
  id: "ch-release",
  kind: "channel",
  title: "v2.4 发版协作群",
  members: [ME, "mira", "codex", "claude"],
  lastAt: NOW,
  unread: 0,
};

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

const PAY_TASK: MxTask = {
  id: "t-pay",
  title: "支付回调幂等修复",
  requesterId: "mira",
  doerId: "codex",
  roomId: ROOM.id,
  status: "waiting",
  requestSeq: 10,
  brief: "排查支付回调重复入账",
  startedAt: NOW - 120_000,
};

const RECONCILE_TASK: MxTask = {
  id: "t-reconcile",
  title: "3 笔错账自动冲正",
  requesterId: "mira",
  doerId: "claude",
  roomId: ROOM.id,
  status: "running",
  requestSeq: 20,
  brief: "基于 3 笔错账写自动冲正脚本",
  startedAt: NOW - 60_000,
};

const AUTH_TASK: MxTask = {
  id: "t-auth",
  title: "登录态刷新 401 修复",
  requesterId: "mira",
  doerId: "codex",
  roomId: ROOM.id,
  status: "done",
  archived: true,
  requestSeq: 1,
  brief: "修复弱网刷新 401",
  result: "已改成单飞锁并通过压测",
  startedAt: NOW - 300_000,
};

const SPACE: MxSpace = {
  now: NOW,
  assistants: [
    { id: "mira", name: "Mira", tagline: "", canDispatch: true, ink: "#7c3aed", shape: "orb" },
    {
      id: "codex",
      name: "Codex",
      tagline: "",
      canDispatch: false,
      ink: "#3b82f6",
      shape: "capsule",
    },
    {
      id: "claude",
      name: "Claude",
      tagline: "",
      canDispatch: false,
      ink: "#d97706",
      shape: "squircle",
    },
  ],
  rooms: [ROOM],
  messages: [
    { seq: 1, roomId: ROOM.id, by: ME, at: NOW - 300_000, text: "查一下弱网 401", kind: "text" },
    {
      seq: 2,
      roomId: ROOM.id,
      by: "mira",
      at: NOW - 295_000,
      text: "交给 Codex",
      kind: "dispatch",
      task: AUTH_TASK,
    },
    {
      seq: 3,
      roomId: ROOM.id,
      by: "codex",
      at: NOW - 240_000,
      text: "单飞锁压测通过",
      kind: "answer",
      thread: 2,
      state: "done",
    },
    {
      seq: 10,
      roomId: ROOM.id,
      by: ME,
      at: NOW - 120_000,
      text: "查支付回调重复入账",
      kind: "text",
    },
    {
      seq: 11,
      roomId: ROOM.id,
      by: "mira",
      at: NOW - 115_000,
      text: "交给 Codex",
      kind: "dispatch",
      task: PAY_TASK,
    },
    {
      seq: 15,
      roomId: ROOM.id,
      by: "codex",
      at: NOW - 90_000,
      text: "等你拍板 10% 灰度",
      kind: "report",
      task: PAY_TASK,
      waiting: true,
    },
    {
      seq: 20,
      roomId: ROOM.id,
      by: ME,
      at: NOW - 60_000,
      text: "基于错账写冲正脚本",
      kind: "text",
      replyTo: 15,
    },
    {
      seq: 21,
      roomId: ROOM.id,
      by: "mira",
      at: NOW - 55_000,
      text: "交给 Claude 写冲正",
      kind: "dispatch",
      task: RECONCILE_TASK,
    },
    {
      seq: 22,
      roomId: ROOM.id,
      by: "claude",
      at: NOW - 30_000,
      text: "正在核对 3 笔订单流水",
      kind: "answer",
      thread: 21,
      state: "working",
    },
  ],
};

it("renders topics, filters by status and actor, expands steps upward, and jumps to messages", async () => {
  const onJumpToMessage = vi.fn();
  const actions = makeActions();

  await using screen = await render(
    <div className="mx-root" style={{ width: 1000, height: 600, display: "flex" }}>
      <ChannelTimelineDrawer
        space={SPACE}
        room={ROOM}
        now={NOW}
        userName="你"
        actions={actions}
        onJumpToMessage={onJumpToMessage}
        onClose={vi.fn()}
      />
    </div>,
    { router: false },
  );

  await expect.element(screen.getByText("支付回调幂等修复")).toBeVisible();
  await expect.element(screen.getByText("3 笔错账自动冲正")).toBeVisible();
  await expect.element(screen.getByText("登录态刷新 401 修复")).toBeVisible();
  await expect.element(screen.getByText("↩ 引用 #15 · 支付回调幂等修复")).toBeVisible();

  // Filter by waiting status.
  await userEvent.click(screen.getByRole("button", { name: "1 待拍板" }));
  await expect.element(screen.getByText("支付回调幂等修复")).toBeVisible();
  await expect.element(screen.getByText("3 笔错账自动冲正")).not.toBeInTheDocument();

  // Combine with actor filter (Claude is not in t-pay -> shows empty filter tip).
  await userEvent.click(screen.getByRole("button", { name: "只看 Claude 参与的话题" }));
  await expect.element(screen.getByText("当前筛选下暂无话题")).toBeVisible();

  // Reset filters.
  await userEvent.click(screen.getByRole("button", { name: "查看全部" }));
  const reconcileTopic = screen.getByRole("button", { name: /3 笔错账自动冲正.*3 步/ });
  await expect.element(reconcileTopic).toBeVisible();

  // Expand a topic and click one of its steps to jump.
  await userEvent.click(reconcileTopic);
  const stepBtn = screen.getByRole("button", { name: /正在核对 3 笔订单流水/ });
  await expect.element(stepBtn).toBeVisible();
  await userEvent.click(stepBtn);
  expect(onJumpToMessage).toHaveBeenCalledWith(22, 21);

  // Switch to expandAll mode.
  await userEvent.click(screen.getByRole("tab", { name: "展开全部" }));
  await expect.element(screen.getByRole("button", { name: /单飞锁压测通过/ })).toBeVisible();

  // Focus a quoted topic: keeps its connected chain (t-reconcile + t-pay) and hides unrelated t-auth.
  await userEvent.click(screen.getByRole("button", { name: "聚焦线路 3 笔错账自动冲正" }));
  await expect.element(screen.getByText(/聚焦：3 笔错账自动冲正/)).toBeVisible();
  await expect.element(screen.getByText("支付回调幂等修复")).toBeVisible();
  await expect.element(screen.getByText("登录态刷新 401 修复")).not.toBeInTheDocument();

  // Exit focus restores all topics.
  await userEvent.click(screen.getByRole("status").getByRole("button", { name: "退出聚焦" }));
  await expect.element(screen.getByText("登录态刷新 401 修复")).toBeVisible();
});

it("opens the hover card only after the pointer rests on a row", async () => {
  await using screen = await render(
    <div className="mx-root" style={{ width: 1000, height: 600, display: "flex" }}>
      <ChannelTimelineDrawer
        space={SPACE}
        room={ROOM}
        now={NOW}
        userName="你"
        actions={makeActions()}
        onJumpToMessage={vi.fn()}
        onClose={vi.fn()}
      />
    </div>,
    { router: false },
  );

  const topic = screen.getByRole("button", { name: /支付回调幂等修复 待拍板/ });
  await expect.element(topic).toBeVisible();

  await userEvent.hover(topic);
  expect(screen.getByRole("tooltip").query()).toBeNull();
  await expect.element(screen.getByRole("tooltip")).toBeVisible();

  await userEvent.unhover(topic);
  await expect.element(screen.getByRole("tooltip")).not.toBeInTheDocument();
});

it("shows empty state when the room has no topics", async () => {
  const emptySpace: MxSpace = { ...SPACE, messages: [] };

  await using screen = await render(
    <ChannelTimelineDrawer
      space={emptySpace}
      room={ROOM}
      now={NOW}
      userName="你"
      actions={makeActions()}
      onJumpToMessage={vi.fn()}
      onClose={vi.fn()}
    />,
    { router: false },
  );

  await expect.element(screen.getByText("还没有话题脉络")).toBeVisible();
});

it("does not horizontally overflow the timeline scroll container", async () => {
  await using screen = await render(
    <div className="mx-root" style={{ width: 1000, height: 600, display: "flex" }}>
      <ChannelTimelineDrawer
        space={SPACE}
        room={ROOM}
        now={NOW}
        userName="你"
        actions={makeActions()}
        onJumpToMessage={vi.fn()}
        onClose={vi.fn()}
      />
    </div>,
    { router: false },
  );

  await expect.element(screen.getByText("支付回调幂等修复")).toBeVisible();

  const scrollEl = screen.container.querySelector(".mx-tl-scroll");
  expect(scrollEl).toBeInstanceOf(HTMLElement);
  if (scrollEl instanceof HTMLElement) {
    expect(scrollEl.scrollWidth).toBeLessThanOrEqual(scrollEl.clientWidth);
  }
});
