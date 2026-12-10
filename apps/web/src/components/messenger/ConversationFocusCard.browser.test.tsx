import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ConversationFocusCard } from "./ConversationFocusCard";
import type { MxActions, MxSpace, MxTask } from "./messengerModel";

const SPACE: MxSpace = {
  now: 1_700_000_000_000,
  assistants: [
    {
      id: "mira",
      name: "Mira",
      tagline: "总调度",
      canDispatch: true,
      ink: "#e87b35",
      shape: "orb",
    },
    {
      id: "code",
      name: "小码",
      tagline: "开发",
      canDispatch: false,
      ink: "#4da3ff",
      shape: "squircle",
    },
  ],
  rooms: [
    {
      id: "dm-mira",
      kind: "dm",
      title: "Mira",
      assistantId: "mira",
      members: ["me", "mira"],
      lastAt: 1,
      unread: 0,
    },
  ],
  messages: [],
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

it("renders active items and collapsible completed tasks", async () => {
  const actions = makeActions();
  const waitingTask = makeTask({ id: "t-wait", title: "OAuth 回调超时修复", status: "waiting" });
  const runningTask = makeTask({
    id: "t-run",
    title: "整理 Notion 发布清单",
    status: "running",
    doerId: "mira",
    step: { index: 2, total: 3, label: "汇总中", since: 1 },
  });
  const doneTask = makeTask({
    id: "t-done",
    title: "修复头像裁剪",
    status: "done",
    archived: true,
  });

  await using screen = await render(
    <div className="mx-root">
      <ConversationFocusCard
        space={SPACE}
        waitingTasks={[{ task: waitingTask, recordSeq: 10 }]}
        unansweredChoices={[]}
        runningTasks={[{ task: runningTask, recordSeq: 12 }]}
        queuedTasks={[]}
        completedTasks={[{ task: doneTask, recordSeq: 13 }]}
        mode="inline"
        actions={actions}
      />
    </div>,
    { router: false },
  );

  await expect.element(screen.getByText("OAuth 回调超时修复")).toBeVisible();
  await expect.element(screen.getByText("2/3")).toBeVisible();
  expect(screen.getByText("修复头像裁剪").query()).toBeNull();

  await userEvent.click(screen.getByRole("button", { name: /已收尾/ }));
  await expect.element(screen.getByText("修复头像裁剪")).toBeVisible();
  await userEvent.click(screen.getByText("修复头像裁剪"));
  expect(actions.openThread).toHaveBeenCalledExactlyOnceWith("dm-mira", 13);
});

it("keeps a compact card when there are no active tasks", async () => {
  const actions = makeActions();
  const doneTask = makeTask({
    id: "t-done",
    title: "汇总上周周报",
    status: "done",
    archived: true,
  });

  await using screen = await render(
    <div className="mx-root">
      <ConversationFocusCard
        space={SPACE}
        waitingTasks={[]}
        unansweredChoices={[]}
        runningTasks={[]}
        queuedTasks={[]}
        completedTasks={[{ task: doneTask, recordSeq: 20 }]}
        mode="inline"
        actions={actions}
      />
    </div>,
    { router: false },
  );

  await expect.element(screen.getByText("当前无待办")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /已收尾/ })).toBeVisible();
});
