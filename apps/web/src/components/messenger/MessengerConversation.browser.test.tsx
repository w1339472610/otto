import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { MessengerConversation } from "./MessengerConversation";
import type { MxActions, MxRoom, MxSpace, MxTask } from "./messengerModel";
import type { BotSpaceConnection } from "./useBotSpace";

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
      screen.getByRole("complementary", { name: "对话事项" }).getByText("制作生日快乐祝福网页"),
    )
    .toBeVisible();
  const openedToggle = screen.container.querySelector<HTMLButtonElement>(
    "[data-focus-card-toggle]",
  );
  expect(openedToggle?.classList.contains("mx-head-pill")).toBe(false);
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

  const focusCard = screen.getByRole("complementary", { name: "对话事项" });
  await expect.element(focusCard.getByText("当前无待办")).toBeVisible();
  const doneToggle = focusCard.getByRole("button", { name: /已收尾/ });
  await expect.element(doneToggle).toBeVisible();

  await userEvent.click(doneToggle);
  const taskButton = focusCard.getByRole("button", { name: /评审 Mermaid 点餐流程技术方案/ });
  await expect.element(taskButton).toBeVisible();

  await userEvent.click(taskButton);
  expect(actions.openThread).toHaveBeenCalledExactlyOnceWith("dm-mira", 1);
});
