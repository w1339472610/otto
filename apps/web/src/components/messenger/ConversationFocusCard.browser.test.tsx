import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import {
  ConversationFocusCard,
  groupFocusTopics,
  type FocusTopicEntry,
} from "./ConversationFocusCard";
import type { MxActions, MxMessage, MxSpace, MxTask } from "./messengerModel";
import "./messenger.css";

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

function makeTopic(
  task: MxTask,
  recordSeq: number,
  extraTasks: ReadonlyArray<MxTask> = [],
): FocusTopicEntry {
  const buckets = groupFocusTopics(SPACE, [
    { task, recordSeq },
    ...extraTasks.map((extra) => ({ task: extra, recordSeq })),
  ]);
  return (
    buckets.waitingTopics[0] ??
    buckets.runningTopics[0] ??
    buckets.queuedTopics[0] ??
    buckets.completedTopics[0] ??
    buckets.settledTopics[0]!
  );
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

it("renders in-progress tasks before completed tasks with status and hover settle", async () => {
  const actions = makeActions();
  const waitingTask = makeTask({ id: "t-wait", title: "OAuth 回调超时修复", status: "waiting" });
  const runningTask = makeTask({
    id: "t-run",
    title: "整理 Notion 发布清单",
    status: "running",
    doerId: "mira",
    step: { index: 2, total: 3, label: "汇总中", since: 1 },
  });
  const completedTask = makeTask({
    id: "t-completed",
    title: "修复登录按钮对齐",
    status: "done",
  });
  const failedTask = makeTask({
    id: "t-failed",
    title: "同步飞书日程",
    status: "failed",
  });
  const settledTask = makeTask({
    id: "t-settled",
    title: "修复头像裁剪",
    status: "done",
    archived: true,
  });

  await using screen = await render(
    <div className="mx-root">
      <ConversationFocusCard
        space={SPACE}
        waitingTopics={[makeTopic(waitingTask, 10)]}
        unansweredChoices={[]}
        runningTopics={[makeTopic(runningTask, 12)]}
        queuedTopics={[]}
        completedTopics={[makeTopic(completedTask, 11), makeTopic(failedTask, 14)]}
        settledTopics={[makeTopic(settledTask, 13)]}
        mode="inline"
        actions={actions}
      />
    </div>,
    { router: false },
  );

  await expect.element(screen.getByText("OAuth 回调超时修复")).toBeVisible();
  await expect.element(screen.getByText("2/3")).toBeVisible();
  await expect.element(screen.getByText("修复登录按钮对齐")).toBeVisible();
  await expect.element(screen.getByText("已完成")).toBeVisible();
  await expect.element(screen.getByText("同步飞书日程")).toBeVisible();
  await expect.element(screen.getByText("没做完")).toBeVisible();
  expect(screen.getByRole("button", { name: /^已完成/ }).query()).toBeNull();
  expect(screen.getByText("修复头像裁剪").query()).toBeNull();

  const labels = [...screen.container.querySelectorAll(".mx-fc-sec:first-child .mx-fc-label")].map(
    (node) => node.textContent,
  );
  expect(labels).toStrictEqual([
    "OAuth 回调超时修复",
    "整理 Notion 发布清单",
    "修复登录按钮对齐",
    "同步飞书日程",
  ]);

  const completedRow = screen.getByText("修复登录按钮对齐").element().closest(".mx-fc-row-wrap")!;
  const completedStatus = completedRow.querySelector<HTMLElement>(".mx-fc-status")!;
  const hoverActs = completedRow.querySelector<HTMLElement>(".mx-fc-hover-acts")!;
  const settleBtn = completedRow.querySelector<HTMLButtonElement>("button[aria-label='收尾']")!;
  await expect.poll(() => getComputedStyle(completedStatus).opacity).toBe("1");
  await expect.poll(() => getComputedStyle(hoverActs).opacity).toBe("0");

  await userEvent.hover(completedRow);
  await expect.poll(() => getComputedStyle(completedStatus).opacity).toBe("0");
  await expect.poll(() => getComputedStyle(hoverActs).opacity).toBe("1");

  await userEvent.click(settleBtn);
  expect(actions.archiveTask).toHaveBeenCalledWith("t-completed", true);
  expect(actions.openThread).not.toHaveBeenCalled();

  await userEvent.click(screen.getByText("修复登录按钮对齐"));
  expect(actions.openThread).toHaveBeenCalledWith("dm-mira", 11);

  await userEvent.click(screen.getByRole("button", { name: /已收尾/ }));
  await expect.element(screen.getByText("修复头像裁剪")).toBeVisible();
  await userEvent.click(screen.getByText("修复头像裁剪"));
  expect(actions.openThread).toHaveBeenCalledWith("dm-mira", 13);
  expect(actions.openThread).toHaveBeenCalledTimes(2);

  const settledRow = screen.getByText("修复头像裁剪").element().closest(".mx-fc-row-wrap")!;
  const restoreBtn = settledRow.querySelector<HTMLButtonElement>("button[aria-label='恢复']")!;
  await userEvent.hover(settledRow);
  await userEvent.click(restoreBtn);
  expect(actions.archiveTask).toHaveBeenCalledWith("t-settled", false);
});

it("keeps a compact card when there are no active tasks", async () => {
  const actions = makeActions();
  const settledTask = makeTask({
    id: "t-done",
    title: "汇总上周周报",
    status: "done",
    archived: true,
  });

  await using screen = await render(
    <div className="mx-root">
      <ConversationFocusCard
        space={SPACE}
        waitingTopics={[]}
        unansweredChoices={[]}
        runningTopics={[]}
        queuedTopics={[]}
        completedTopics={[]}
        settledTopics={[makeTopic(settledTask, 20)]}
        mode="inline"
        actions={actions}
      />
    </div>,
    { router: false },
  );

  await expect.element(screen.getByText("当前无待办")).toBeVisible();
  expect(screen.getByRole("button", { name: /已完成/ }).query()).toBeNull();
  await expect.element(screen.getByRole("button", { name: /已收尾/ })).toBeVisible();
});

it("lazily loads settled and completed tasks on click and scroll, and resets on collapse", async () => {
  const actions = makeActions();
  const completedTopics = Array.from({ length: 20 }, (_, index) =>
    makeTopic(
      makeTask({
        id: `completed-${index + 1}`,
        title: `已完成任务 ${index + 1}`,
        status: "done",
      }),
      100 + index,
    ),
  );
  const settledTopics = Array.from({ length: 25 }, (_, index) =>
    makeTopic(
      makeTask({
        id: `settled-${index + 1}`,
        title: `已收尾任务 ${index + 1}`,
        status: "done",
        archived: true,
      }),
      200 + index,
    ),
  );

  await using screen = await render(
    <div className="mx-root" style={{ height: 240, position: "relative" }}>
      <ConversationFocusCard
        space={SPACE}
        waitingTopics={[]}
        unansweredChoices={[]}
        runningTopics={[]}
        queuedTopics={[]}
        completedTopics={completedTopics}
        settledTopics={settledTopics}
        mode="inline"
        actions={actions}
      />
    </div>,
    { router: false },
  );

  // Initially only the first 15 completed tasks are rendered.
  await expect.element(screen.getByText("已完成任务 15", { exact: true })).toBeVisible();
  expect(screen.getByText("已完成任务 16", { exact: true }).query()).toBeNull();
  const loadMoreCompleted = screen.getByRole("button", { name: "加载更多（还有 5 项）" });
  await expect.element(loadMoreCompleted).toBeVisible();

  await userEvent.click(loadMoreCompleted);
  await expect.element(screen.getByText("已完成任务 20", { exact: true })).toBeVisible();
  expect(screen.getByRole("button", { name: /加载更多/ }).query()).toBeNull();

  // Expand settled section: only first 15 settled tasks mount initially.
  const settledToggle = screen.getByRole("button", { name: "已收尾 25" });
  await userEvent.click(settledToggle);
  await expect.element(screen.getByText("已收尾任务 15", { exact: true })).toBeVisible();
  expect(screen.getByText("已收尾任务 16", { exact: true }).query()).toBeNull();
  await expect
    .element(screen.getByRole("button", { name: "加载更多（还有 10 项）" }))
    .toBeVisible();

  // Scrolling near the bottom of the scroll viewport automatically loads the next batch.
  const viewport = screen.container.querySelector<HTMLElement>(
    "[data-slot='scroll-area-viewport']",
  )!;
  viewport.scrollTop = viewport.scrollHeight;
  viewport.dispatchEvent(new Event("scroll", { bubbles: false }));

  await expect.element(screen.getByText("已收尾任务 25", { exact: true })).toBeVisible();
  expect(screen.getByRole("button", { name: /加载更多/ }).query()).toBeNull();

  // Collapsing and reopening resets the settled batch limit back to 15.
  await userEvent.click(settledToggle);
  await userEvent.click(settledToggle);
  await expect.element(screen.getByText("已收尾任务 15", { exact: true })).toBeVisible();
  expect(screen.getByText("已收尾任务 16", { exact: true }).query()).toBeNull();
});

it("shows a detail hover card for tasks and unanswered choices", async () => {
  const actions = makeActions();
  const detailedTask = makeTask({
    id: "t-detail",
    title: "基于 opc 创建 sea_tw_100 完整环境并验证回滚流程",
    status: "done",
    brief: "拉起 sea_tw_100 测试环境，跑通登录与回滚检查。",
    result: "已完成部署并通过 3 项核心冒烟测试。",
    startedAt: SPACE.now - 125_000,
    endedAt: SPACE.now - 5_000,
  });
  const choiceMessage: MxMessage = {
    seq: 42,
    roomId: "dm-mira",
    by: "mira",
    at: SPACE.now - 60_000,
    text: "请确认目标部署环境",
    kind: "text",
    choice: {
      title: "选择发布环境",
      options: [{ label: "PPE 预发" }, { label: "生产灰度" }],
    },
  };

  await using screen = await render(
    <SharedTooltipProvider>
      <div className="mx-root" style={{ paddingLeft: 360 }}>
        <ConversationFocusCard
          space={SPACE}
          waitingTopics={[]}
          unansweredChoices={[choiceMessage]}
          runningTopics={[]}
          queuedTopics={[]}
          completedTopics={[makeTopic(detailedTask, 30)]}
          settledTopics={[]}
          mode="inline"
          actions={actions}
        />
      </div>
    </SharedTooltipProvider>,
    { router: false },
  );

  const taskRow = screen
    .getByText("基于 opc 创建 sea_tw_100 完整环境并验证回滚流程")
    .element()
    .closest(".mx-fc-row-wrap")!;
  await userEvent.hover(taskRow);

  await expect
    .poll(() => document.querySelector("[data-slot='tooltip-popup']")?.textContent ?? "")
    .toContain("已完成部署并通过 3 项核心冒烟测试。");
  const popupText = document.querySelector("[data-slot='tooltip-popup']")?.textContent ?? "";
  expect(popupText).toContain("基于 opc 创建 sea_tw_100 完整环境并验证回滚流程");
  expect(popupText).toContain("小码");
  expect(popupText).toContain("拉起 sea_tw_100 测试环境，跑通登录与回滚检查。");
  expect(popupText).toContain("耗时 2m");
  expect(popupText).toContain("由 Mira 交办");

  const choiceRow = screen.getByText("选择发布环境").element().closest(".mx-fc-row-wrap")!;
  await userEvent.hover(choiceRow);

  await expect
    .poll(() => document.querySelector("[data-slot='tooltip-popup']")?.textContent ?? "")
    .toContain("PPE 预发");
  const choicePopupText = document.querySelector("[data-slot='tooltip-popup']")?.textContent ?? "";
  expect(choicePopupText).toContain("等你选择");
  expect(choicePopupText).toContain("生产灰度");
});

it("renders pinned messages in a collapsible block that jumps to the original message and supports unpinning", async () => {
  const actions = makeActions();
  const onFocusMessage = vi.fn();
  const onUnpinMessage = vi.fn();
  const onDismissPopover = vi.fn();
  const pinnedMessages: MxMessage[] = [
    {
      seq: 51,
      roomId: "dm-mira",
      by: "mira",
      at: SPACE.now - 120_000,
      text: "最终发布方案：先灰度 10%，观察 30 分钟无异常再全量。",
      kind: "text",
    },
    {
      seq: 52,
      roomId: "dm-mira",
      by: "me",
      at: SPACE.now - 60_000,
      text: "确认，今天晚上 8 点开始执行。",
      kind: "text",
    },
  ];

  const settledTask = makeTask({
    id: "t-settled-for-pin-order",
    title: "整理发布记录",
    status: "done",
    archived: true,
  });

  await using screen = await render(
    <SharedTooltipProvider>
      <div className="mx-root" style={{ width: 280 }}>
        <ConversationFocusCard
          space={SPACE}
          waitingTopics={[]}
          unansweredChoices={[]}
          runningTopics={[]}
          queuedTopics={[]}
          completedTopics={[]}
          settledTopics={[makeTopic(settledTask, 50)]}
          pinnedMessages={pinnedMessages}
          userName="测试用户"
          mode="popover"
          actions={actions}
          onFocusMessage={onFocusMessage}
          onUnpinMessage={onUnpinMessage}
          onDismissPopover={onDismissPopover}
          onToggleTimeline={vi.fn()}
          onToggleSummary={vi.fn()}
          onToggleMedia={vi.fn()}
        />
      </div>
    </SharedTooltipProvider>,
    { router: false },
  );

  // Pinned messages section sits at the very bottom after settled and drawer actions.
  const sectionFirstLabels = [...screen.container.querySelectorAll(".mx-fc-sec")].map(
    (section) => section.querySelector(".mx-fc-label")?.textContent,
  );
  expect(sectionFirstLabels).toStrictEqual(["当前无待办", "已收尾", "话题脉络", "置顶消息"]);

  // Collapsed by default.
  const pinToggle = screen.getByRole("button", { name: "置顶消息 2" });
  await expect.element(pinToggle).toBeVisible();
  expect(screen.getByText(/最终发布方案/).query()).toBeNull();

  // Expand pinned messages.
  await userEvent.click(pinToggle);
  await expect.element(screen.getByText(/最终发布方案/)).toBeVisible();
  await expect.element(screen.getByText(/今天晚上 8 点开始执行/)).toBeVisible();

  // Clicking a pinned message jumps to the original message and dismisses the popover.
  await userEvent.click(screen.getByText(/最终发布方案/));
  expect(onFocusMessage).toHaveBeenCalledWith(51);
  expect(onDismissPopover).toHaveBeenCalledTimes(1);

  // Hovering reveals the unpin button and does not trigger jump when clicked.
  const secondPinRow = screen
    .getByText(/今天晚上 8 点开始执行/)
    .element()
    .closest(".mx-fc-row-wrap")!;
  const unpinBtn = secondPinRow.querySelector<HTMLButtonElement>("button[aria-label='取消置顶']")!;
  await userEvent.hover(secondPinRow);
  await expect
    .poll(() => getComputedStyle(unpinBtn.closest(".mx-fc-hover-acts")!).opacity)
    .toBe("1");
  await userEvent.click(unpinBtn);
  expect(onUnpinMessage).toHaveBeenCalledWith(52);
  expect(onFocusMessage).toHaveBeenCalledTimes(1);
});

it("renders timeline, summary, and media actions and dismisses popover on click", async () => {
  const actions = makeActions();
  const onToggleTimeline = vi.fn();
  const onToggleSummary = vi.fn();
  const onToggleMedia = vi.fn();
  const onDismissPopover = vi.fn();

  await using screen = await render(
    <SharedTooltipProvider>
      <div className="mx-root" style={{ width: 280 }}>
        <ConversationFocusCard
          space={SPACE}
          waitingTopics={[]}
          unansweredChoices={[]}
          runningTopics={[]}
          queuedTopics={[]}
          completedTopics={[]}
          settledTopics={[]}
          mode="popover"
          actions={actions}
          timelineOpen={false}
          summaryOpen={true}
          mediaOpen={false}
          hasSummary={true}
          onToggleTimeline={onToggleTimeline}
          onToggleSummary={onToggleSummary}
          onToggleMedia={onToggleMedia}
          onDismissPopover={onDismissPopover}
        />
      </div>
    </SharedTooltipProvider>,
    { router: false },
  );

  const timelineBtn = screen.getByRole("button", { name: "话题脉络" });
  const summaryBtn = screen.getByRole("button", { name: "频道总结" });
  const mediaBtn = screen.getByRole("button", { name: "图片、文件和链接" });

  await expect.element(timelineBtn).toBeVisible();
  await expect.element(summaryBtn).toBeVisible();
  await expect.element(mediaBtn).toBeVisible();
  expect(summaryBtn.element().getAttribute("data-active")).toBe("true");
  expect(summaryBtn.element().querySelector(".mx-fc-meta-dot")).not.toBeNull();

  await userEvent.click(timelineBtn);
  expect(onToggleTimeline).toHaveBeenCalledTimes(1);
  expect(onDismissPopover).toHaveBeenCalledTimes(1);

  await userEvent.click(summaryBtn);
  expect(onToggleSummary).toHaveBeenCalledTimes(1);
  expect(onDismissPopover).toHaveBeenCalledTimes(2);

  await userEvent.click(mediaBtn);
  expect(onToggleMedia).toHaveBeenCalledTimes(1);
  expect(onDismissPopover).toHaveBeenCalledTimes(3);
});

it("groups multi-assistant tasks in the same topic into one topic row and settles all of them together", async () => {
  const actions = makeActions();
  const createTask = makeTask({
    id: "t-create",
    title: "创建并核对 topic-verify.txt",
    doerId: "mira",
    status: "done",
    startedAt: 1_700_000_001_000,
    endedAt: 1_700_000_010_000,
  });
  const verifyTask = makeTask({
    id: "t-verify",
    title: "独立核对 topic-verify.txt",
    doerId: "code",
    status: "done",
    startedAt: 1_700_000_011_000,
    endedAt: 1_700_000_020_000,
    result: "核对通过",
  });
  const runningCreate = makeTask({
    id: "t-serial-create",
    title: "创建 serial-demo.txt",
    doerId: "mira",
    status: "done",
    startedAt: 1_700_000_030_000,
    endedAt: 1_700_000_040_000,
  });
  const runningVerify = makeTask({
    id: "t-serial-verify",
    title: "串行核对 serial-demo.txt",
    doerId: "code",
    status: "running",
    startedAt: 1_700_000_041_000,
  });

  const buckets = groupFocusTopics(SPACE, [
    { task: verifyTask, recordSeq: 10 },
    { task: createTask, recordSeq: 10 },
    { task: runningVerify, recordSeq: 20 },
    { task: runningCreate, recordSeq: 20 },
  ]);

  expect(buckets.runningTopics).toHaveLength(1);
  expect(buckets.completedTopics).toHaveLength(1);
  expect(buckets.runningTopics[0]?.title).toBe("创建 serial-demo.txt");
  expect(buckets.completedTopics[0]?.title).toBe("创建并核对 topic-verify.txt");

  await using screen = await render(
    <SharedTooltipProvider>
      <div className="mx-root" style={{ paddingLeft: 360 }}>
        <ConversationFocusCard
          space={SPACE}
          waitingTopics={buckets.waitingTopics}
          unansweredChoices={[]}
          runningTopics={buckets.runningTopics}
          queuedTopics={buckets.queuedTopics}
          completedTopics={buckets.completedTopics}
          settledTopics={buckets.settledTopics}
          mode="inline"
          actions={actions}
        />
      </div>
    </SharedTooltipProvider>,
    { router: false },
  );

  // Only 2 topic rows appear (not 4 per-assistant rows), with topic icons instead of assistant faces.
  const labels = [...screen.container.querySelectorAll(".mx-fc-sec:first-child .mx-fc-label")].map(
    (node) => node.textContent,
  );
  expect(labels).toStrictEqual(["创建 serial-demo.txt", "创建并核对 topic-verify.txt"]);
  expect(screen.container.querySelectorAll(".mx-fc-sec:first-child .mx-fc-face")).toHaveLength(0);

  // Hovering a multi-task topic reveals all subtasks in the hover card.
  const completedRow = screen
    .getByText("创建并核对 topic-verify.txt")
    .element()
    .closest(".mx-fc-row-wrap")!;
  await userEvent.hover(completedRow);
  await expect
    .poll(() => document.querySelector("[data-slot='tooltip-popup']")?.textContent ?? "")
    .toContain("独立核对 topic-verify.txt");

  // Settling the topic archives every task belonging to that topic.
  const settleBtn = completedRow.querySelector<HTMLButtonElement>("button[aria-label='收尾']")!;
  await userEvent.click(settleBtn);
  expect(actions.archiveTask).toHaveBeenCalledTimes(2);
  expect(actions.archiveTask).toHaveBeenCalledWith("t-create", true);
  expect(actions.archiveTask).toHaveBeenCalledWith("t-verify", true);
});
