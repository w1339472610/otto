import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { FlashContext } from "./messengerContext";
import type { MxActions, MxSpace } from "./messengerModel";
import { TasksDrawer } from "./TasksDrawer";
import "./messenger.css";

const NOW = 1_700_000_000_000;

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
    setTaskAttention: vi.fn(),
    snoozeTask: vi.fn(),
    send: vi.fn(async () => null),
    openSession: vi.fn(),
  };
}

const SPACE: MxSpace = {
  now: NOW,
  assistants: [
    {
      id: "lead",
      name: "主管",
      tagline: "总调度",
      canDispatch: true,
      ink: "#8b5cf6",
      shape: "orb",
    },
    {
      id: "dev",
      name: "开发助手",
      tagline: "工程实现",
      canDispatch: false,
      ink: "#22c55e",
      shape: "squircle",
    },
  ],
  rooms: [
    {
      id: "dm-lead",
      kind: "dm",
      title: "主管",
      assistantId: "lead",
      members: ["me", "lead"],
      lastAt: NOW,
      unread: 0,
    },
    {
      id: "ch-ops",
      kind: "channel",
      title: "运营频道",
      members: ["me", "lead", "dev"],
      lastAt: NOW - 1_000,
      unread: 0,
    },
  ],
  messages: [
    {
      seq: 1,
      roomId: "dm-lead",
      by: "lead",
      at: NOW - 60_000,
      kind: "dispatch",
      text: "需要你确认迁移方案",
      task: {
        id: "t-needs",
        title: "迁移工作空间到外置硬盘",
        brief: "盘点并迁移工作空间",
        requesterId: "lead",
        doerId: "dev",
        roomId: "dm-lead",
        mode: "collaborate",
        status: "done",
        needsYou: true,
        needsYouReason: "需要你确认是否迁移 fde-kit 到外置盘",
        result: "盘点完成，外置盘剩余 267G。",
        startedAt: NOW - 120_000,
        endedAt: NOW - 60_000,
        recordSeq: 1,
      },
    },
    {
      seq: 2,
      roomId: "dm-lead",
      by: "lead",
      at: NOW - 30_000,
      kind: "dispatch",
      text: "正在修复登录超时",
      task: {
        id: "t-prog",
        title: "修复登录换 token 超时",
        brief: "补齐刷新重试与超时单测",
        requesterId: "lead",
        doerId: "dev",
        roomId: "dm-lead",
        mode: "collaborate",
        status: "running",
        startedAt: NOW - 30_000,
        recordSeq: 2,
      },
    },
    {
      seq: 3,
      roomId: "ch-ops",
      by: "lead",
      at: NOW - 90_000,
      kind: "dispatch",
      text: "预算复核",
      task: {
        id: "t-snoozed",
        title: "Q1 算力配额预算复核",
        brief: "确认下月限额",
        requesterId: "lead",
        doerId: "lead",
        roomId: "ch-ops",
        mode: "collaborate",
        status: "done",
        needsYou: true,
        snoozedUntil: NOW + 3_600_000,
        startedAt: NOW - 90_000,
        endedAt: NOW - 80_000,
        recordSeq: 3,
      },
    },
    {
      seq: 4,
      roomId: "dm-lead",
      by: "lead",
      at: NOW - 200_000,
      kind: "dispatch",
      text: "等待批量收尾",
      task: {
        id: "t-done",
        title: "修复话题面板重叠",
        brief: "排查重叠根因",
        requesterId: "lead",
        doerId: "dev",
        roomId: "dm-lead",
        mode: "collaborate",
        status: "done",
        result: "已修复并通过本地验证。",
        startedAt: NOW - 200_000,
        endedAt: NOW - 150_000,
        recordSeq: 4,
      },
    },
    {
      seq: 5,
      roomId: "ch-ops",
      by: "lead",
      at: NOW - 300_000,
      kind: "dispatch",
      text: "移交完成自动收尾",
      task: {
        id: "t-settled",
        title: "生成新年快乐静态页",
        brief: "独立静态页面",
        requesterId: "lead",
        doerId: "dev",
        roomId: "ch-ops",
        mode: "handoff",
        status: "done",
        archived: true,
        startedAt: NOW - 300_000,
        endedAt: NOW - 250_000,
        recordSeq: 5,
      },
    },
  ],
};

it("partitions matters into 5 status tabs, supports scope switching, snooze, bulk settle, and detail drilldown", async () => {
  const actions = makeActions();
  const flash = vi.fn();

  await using screen = await render(
    <FlashContext.Provider value={flash}>
      <div className="mx-root" style={{ width: 420, height: 640 }}>
        <TasksDrawer
          space={SPACE}
          now={NOW}
          userName="你"
          roomId="dm-lead"
          initialScope="all"
          openRecord={undefined}
          actions={actions}
        />
      </div>
    </FlashContext.Provider>,
    { router: false },
  );

  // Default tab is 需要你 (with 已完成 shown below).
  await expect.element(screen.getByText("迁移工作空间到外置硬盘")).toBeVisible();
  await expect.element(screen.getByText("需要你确认是否迁移 fde-kit 到外置盘")).toBeVisible();
  await expect.element(screen.getByText("修复话题面板重叠")).toBeVisible();

  // Bulk settle done items.
  await userEvent.click(screen.getByRole("button", { name: "批量收尾" }));
  expect(actions.archiveTask).toHaveBeenCalledWith("t-done", true);

  // Switch to 进行中.
  await userEvent.click(screen.getByRole("tab", { name: /进行中/ }));
  await expect.element(screen.getByText("修复登录换 token 超时")).toBeVisible();

  // Switch to 已延后, hover row, and unsnooze.
  await userEvent.click(screen.getByRole("tab", { name: /已延后/ }));
  await expect.element(screen.getByText("Q1 算力配额预算复核")).toBeVisible();
  await userEvent.hover(screen.getByText("Q1 算力配额预算复核"));
  await userEvent.click(screen.getByRole("button", { name: "立即恢复" }));
  expect(actions.snoozeTask).toHaveBeenCalledWith("t-snoozed", null);

  // Switch scope to 当前 (dm-lead): Q1 算力配额预算复核 belongs to ch-ops, so it disappears.
  await userEvent.click(screen.getByRole("button", { name: "当前" }));
  await expect.element(screen.getByText("当前分组暂无事项")).toBeVisible();

  // Switch back to 需要你 and drill into detail view.
  await userEvent.click(screen.getByRole("tab", { name: /需要你/ }));
  await userEvent.click(screen.getByText("迁移工作空间到外置硬盘"));
  await expect.element(screen.getByText("盘点完成，外置盘剩余 267G。")).toBeVisible();

  // Open snooze menu from detail view and snooze 1 hour.
  await userEvent.click(screen.getByRole("button", { name: "稍后处理" }));
  await userEvent.click(screen.getByRole("menuitem", { name: /1 小时后/ }));
  expect(actions.snoozeTask).toHaveBeenCalledWith("t-needs", expect.any(String), "1 小时后");

  // Jump to full topic thread from the needs-you action card.
  await userEvent.click(screen.getByRole("button", { name: "去话题处理" }));
  expect(actions.openThread).toHaveBeenCalledWith("dm-lead", 1);
});
