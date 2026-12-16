import {
  ProjectId,
  ScheduledTaskId,
  type BotRoutine,
  type ScheduledTask,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import {
  ConversationFocusCard,
  collectRoomScheduledEntries,
  groupFocusTopics,
  type FocusTopicEntry,
} from "./ConversationFocusCard";
import type { MxActions, MxMessage, MxRoom, MxSpace, MxTask } from "./messengerModel";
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

it("renders unified inbox header with only active needs_you and in_progress items and jumps to inbox drawer", async () => {
  const actions = makeActions();
  const onOpenInbox = vi.fn();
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
        completedTopics={[makeTopic(completedTask, 11)]}
        settledTopics={[makeTopic(settledTask, 13)]}
        mode="inline"
        actions={actions}
        onOpenInbox={onOpenInbox}
      />
    </div>,
    { router: false },
  );

  await expect.element(screen.getByRole("button", { name: "收件箱 2 归档" })).toBeVisible();
  const labels = [...screen.container.querySelectorAll(".mx-fc-sec:first-child .mx-fc-label")].map(
    (node) => node.textContent,
  );
  expect(labels).toStrictEqual([
    "收件箱",
    "整理 Notion 发布清单",
    "修复头像裁剪",
    "修复登录按钮对齐",
    "OAuth 回调超时修复",
  ]);
  await expect.element(screen.getByText("需要你")).toBeVisible();
  await expect.element(screen.getByText("2/3")).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "收件箱 2 归档" }));
  expect(onOpenInbox).toHaveBeenCalledTimes(1);

  const moreButton = screen.getByRole("button", { name: "更多" });
  expect(moreButton.element().querySelector("svg")).toBeNull();
  await userEvent.click(moreButton);
  expect(onOpenInbox).toHaveBeenCalledTimes(2);

  const collapseToggle = screen.getByRole("button", { name: "收起收件箱" });
  await expect.element(collapseToggle).toHaveAttribute("aria-expanded", "true");
  await userEvent.click(collapseToggle);
  expect(onOpenInbox).toHaveBeenCalledTimes(2);
  expect(screen.getByText("OAuth 回调超时修复").query()).toBeNull();
  expect(screen.getByRole("button", { name: "更多" }).query()).toBeNull();
  await expect
    .element(screen.getByRole("button", { name: "收件箱 2 待办 · 2 归档" }))
    .toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "收件箱 2 待办 · 2 归档" }));
  expect(onOpenInbox).toHaveBeenCalledTimes(3);

  const expandToggle = screen.getByRole("button", { name: "展开收件箱" });
  await expect.element(expandToggle).toHaveAttribute("aria-expanded", "false");
  await userEvent.click(expandToggle);
  await expect.element(screen.getByText("OAuth 回调超时修复")).toBeVisible();

  await userEvent.click(screen.getByText("OAuth 回调超时修复"));
  expect(actions.openThread).toHaveBeenCalledWith("dm-mira", 10);
});

it("limits inbox preview to the 5 most recent items with running items first", async () => {
  const actions = makeActions();
  const runningOlder = makeTask({
    id: "t-run-old",
    title: "进行中-较早",
    status: "running",
    startedAt: SPACE.now - 500_000,
  });
  const runningNewer = makeTask({
    id: "t-run-new",
    title: "进行中-较新",
    status: "running",
    startedAt: SPACE.now - 400_000,
  });
  const doneNewest = makeTask({
    id: "t-done-1",
    title: "已完成-最新",
    status: "done",
    startedAt: SPACE.now - 10_000,
  });
  const waitingMid = makeTask({
    id: "t-wait-1",
    title: "需要你-次新",
    status: "waiting",
    startedAt: SPACE.now - 20_000,
  });
  const settledThird = makeTask({
    id: "t-settled-1",
    title: "已归档-第三",
    status: "done",
    archived: true,
    startedAt: SPACE.now - 30_000,
  });
  const doneOverflow = makeTask({
    id: "t-done-overflow",
    title: "超出不显示-1",
    status: "done",
    startedAt: SPACE.now - 40_000,
  });
  const waitingOverflow = makeTask({
    id: "t-wait-overflow",
    title: "超出不显示-2",
    status: "waiting",
    startedAt: SPACE.now - 50_000,
  });

  await using screen = await render(
    <div className="mx-root">
      <ConversationFocusCard
        space={SPACE}
        waitingTopics={[makeTopic(waitingMid, 20), makeTopic(waitingOverflow, 10)]}
        unansweredChoices={[]}
        runningTopics={[makeTopic(runningOlder, 1), makeTopic(runningNewer, 2)]}
        queuedTopics={[]}
        completedTopics={[makeTopic(doneNewest, 30), makeTopic(doneOverflow, 15)]}
        settledTopics={[makeTopic(settledThird, 18)]}
        mode="inline"
        actions={actions}
      />
    </div>,
    { router: false },
  );

  const labels = [...screen.container.querySelectorAll(".mx-fc-sec:first-child .mx-fc-label")].map(
    (node) => node.textContent,
  );
  expect(labels).toStrictEqual([
    "收件箱",
    "进行中-较新",
    "进行中-较早",
    "已完成-最新",
    "需要你-次新",
    "已归档-第三",
  ]);
  expect(screen.getByText("超出不显示-1").query()).toBeNull();
  expect(screen.getByText("超出不显示-2").query()).toBeNull();
});

it("keeps a compact card when there are no tasks", async () => {
  const actions = makeActions();
  const onOpenInbox = vi.fn();

  await using screen = await render(
    <div className="mx-root">
      <ConversationFocusCard
        space={SPACE}
        waitingTopics={[]}
        unansweredChoices={[]}
        runningTopics={[]}
        queuedTopics={[]}
        completedTopics={[]}
        settledTopics={[]}
        mode="inline"
        actions={actions}
        onOpenInbox={onOpenInbox}
      />
    </div>,
    { router: false },
  );

  await expect.element(screen.getByRole("button", { name: "收件箱 无待办" })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "展开收件箱" }))
    .toHaveAttribute("aria-expanded", "false");
  expect(screen.getByRole("button", { name: "更多" }).query()).toBeNull();
  expect(screen.getByRole("button", { name: /已收尾/ }).query()).toBeNull();

  expect(screen.getByText("当前无待办").query()).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "展开收件箱" }));
  await expect.element(screen.getByText("当前无待办")).toBeVisible();
});

it("shows a detail hover card for active tasks and unanswered choices", async () => {
  const actions = makeActions();
  const detailedTask = makeTask({
    id: "t-detail",
    title: "基于 opc 创建 sea_tw_100 完整环境并验证回滚流程",
    status: "waiting",
    needsYou: true,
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
          waitingTopics={[makeTopic(detailedTask, 30)]}
          unansweredChoices={[choiceMessage]}
          runningTopics={[]}
          queuedTopics={[]}
          completedTopics={[]}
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
  const onToggleNotice = vi.fn();
  const onDismissPopover = vi.fn();

  const settledTask = makeTask({
    id: "t-settled-for-notice-order",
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
          mode="popover"
          actions={actions}
          onDismissPopover={onDismissPopover}
          onToggleTimeline={vi.fn()}
          onToggleMedia={vi.fn()}
          hasNotice
          onToggleNotice={onToggleNotice}
        />
      </div>
    </SharedTooltipProvider>,
    { router: false },
  );

  // Channel notice section sits at the very bottom after inbox and drawer actions.
  const sectionFirstLabels = [...screen.container.querySelectorAll(".mx-fc-sec")].map(
    (section) => section.querySelector(".mx-fc-label")?.textContent,
  );
  expect(sectionFirstLabels).toStrictEqual(["收件箱", "话题脉络", "群公告"]);

  const noticeToggle = screen.getByRole("button", { name: "群公告 已设置" });
  await expect.element(noticeToggle).toBeVisible();

  await userEvent.click(noticeToggle);
  expect(onToggleNotice).toHaveBeenCalledTimes(1);
  expect(onDismissPopover).toHaveBeenCalledTimes(1);
});

it("renders timeline and media actions and dismisses popover on click", async () => {
  const actions = makeActions();
  const onToggleTimeline = vi.fn();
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
          mediaOpen={false}
          onToggleTimeline={onToggleTimeline}
          onToggleMedia={onToggleMedia}
          onDismissPopover={onDismissPopover}
        />
      </div>
    </SharedTooltipProvider>,
    { router: false },
  );

  const timelineBtn = screen.getByRole("button", { name: "话题脉络" });
  const mediaBtn = screen.getByRole("button", { name: "图片、文件和链接" });

  await expect.element(timelineBtn).toBeVisible();
  await expect.element(mediaBtn).toBeVisible();

  await userEvent.click(timelineBtn);
  expect(onToggleTimeline).toHaveBeenCalledTimes(1);
  expect(onDismissPopover).toHaveBeenCalledTimes(1);

  await userEvent.click(mediaBtn);
  expect(onToggleMedia).toHaveBeenCalledTimes(1);
  expect(onDismissPopover).toHaveBeenCalledTimes(2);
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

  // Running topics appear first, followed by recent completed topics, then the more row.
  const labels = [...screen.container.querySelectorAll(".mx-fc-sec:first-child .mx-fc-label")].map(
    (node) => node.textContent,
  );
  expect(labels).toStrictEqual(["收件箱", "创建 serial-demo.txt", "创建并核对 topic-verify.txt"]);
  expect(screen.container.querySelectorAll(".mx-fc-sec:first-child .mx-fc-face")).toHaveLength(0);
  await expect.element(screen.getByRole("button", { name: "收件箱 1 归档" })).toBeVisible();

  // Hovering a multi-task topic reveals all subtasks in the hover card.
  const runningRow = screen.getByText("创建 serial-demo.txt").element().closest("button")!;
  await userEvent.hover(runningRow);
  await expect
    .poll(() => document.querySelector("[data-slot='tooltip-popup']")?.textContent ?? "")
    .toContain("串行核对 serial-demo.txt");
});

function makeRoutine(
  partial: Partial<BotRoutine> & Pick<BotRoutine, "id" | "assistantId" | "name">,
): BotRoutine {
  return {
    prompt: "检查服务状态并汇报",
    scheduleKind: "daily",
    time: "09:00",
    quiet: true,
    delivery: "dm",
    syncFeishu: false,
    enabled: true,
    createdAt: "2026-04-01T00:00:00.000Z",
    updatedAt: "2026-04-01T00:00:00.000Z",
    ...partial,
  };
}

function makeScheduledTask(
  partial: Partial<ScheduledTask> & Pick<ScheduledTask, "id" | "title">,
): ScheduledTask {
  return {
    prompt: "生成每日巡检摘要",
    enabled: true,
    schedule: { type: "interval", everyMinutes: 60 },
    projectId: ProjectId.make("proj-1"),
    threadId: null,
    workspaceStrategy: { mode: "project" },
    modelSelection: { provider: "codex", model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    createdBy: { kind: "human" },
    creationSource: "ui",
    createdAt: "2026-04-01T00:00:00.000Z",
    updatedAt: "2026-04-01T00:00:00.000Z",
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
    ...partial,
  } as ScheduledTask;
}

it("collects channel-bound and bot-bound routines and scheduled tasks accurately", () => {
  const channelRoom: MxRoom = {
    id: "ch-bax",
    kind: "channel",
    title: "bax 工作台",
    members: ["me", "mira", "code"],
    lastAt: 1,
    unread: 0,
  };
  const miraDm: MxRoom = {
    id: "dm-mira",
    kind: "dm",
    title: "Mira",
    assistantId: "mira",
    members: ["me", "mira"],
    lastAt: 1,
    unread: 0,
  };
  const spaceWithRooms: MxSpace = {
    ...SPACE,
    rooms: [channelRoom, miraDm],
  };
  const routines: BotRoutine[] = [
    makeRoutine({
      id: "r-ch",
      assistantId: "code",
      name: "频道日报",
      delivery: "channel",
      deliveryChannelId: "ch-bax",
      scheduleKind: "weekdays",
      time: "18:00",
    }),
    makeRoutine({
      id: "r-other-ch",
      assistantId: "code",
      name: "其他频道巡检",
      delivery: "channel",
      deliveryChannelId: "ch-other",
    }),
    makeRoutine({
      id: "r-mira-dm",
      assistantId: "mira",
      name: "主管早报",
      delivery: "dm",
      scheduleKind: "daily",
      time: "09:00",
    }),
  ];
  const scheduledTasks: ScheduledTask[] = [
    makeScheduledTask({
      id: ScheduledTaskId.make("st-ch"),
      title: "BAX 告警汇总",
      delivery: { mode: "channel", channelId: "ch-bax", assistantId: "mira" },
    }),
    makeScheduledTask({
      id: ScheduledTaskId.make("st-dm-default"),
      title: "默认主助手巡检",
      delivery: { mode: "assistant" },
    }),
    makeScheduledTask({
      id: ScheduledTaskId.make("st-thread"),
      title: "普通线程任务",
      delivery: { mode: "thread" },
    }),
  ];

  const channelEntries = collectRoomScheduledEntries({
    space: spaceWithRooms,
    room: channelRoom,
    routines,
    scheduledTasks,
    formatScheduledTask: () => "每 1 小时",
  });
  expect(channelEntries.map((entry) => entry.title)).toStrictEqual(["频道日报", "BAX 告警汇总"]);

  const dmEntries = collectRoomScheduledEntries({
    space: spaceWithRooms,
    room: miraDm,
    routines,
    scheduledTasks,
    formatScheduledTask: () => "每 1 小时",
  });
  expect(dmEntries.map((entry) => entry.title)).toStrictEqual([
    "默认主助手巡检",
    "主管早报",
    "BAX 告警汇总",
  ]);
});

it("renders scheduled tasks in the focus card with hover details and quick run/toggle actions", async () => {
  const actions = makeActions();
  const onOpenScheduled = vi.fn();
  const onRunScheduledNow = vi.fn();
  const onToggleScheduledEnabled = vi.fn();
  const onDismissPopover = vi.fn();

  const channelRoom: MxRoom = {
    id: "ch-bax",
    kind: "channel",
    title: "bax 工作台",
    members: ["me", "mira", "code"],
    lastAt: 1,
    unread: 0,
  };
  const spaceWithRoom: MxSpace = { ...SPACE, rooms: [channelRoom] };
  const scheduledEntries = collectRoomScheduledEntries({
    space: spaceWithRoom,
    room: channelRoom,
    routines: [
      makeRoutine({
        id: "r-active",
        assistantId: "code",
        name: "每日发布巡检",
        delivery: "channel",
        deliveryChannelId: "ch-bax",
        scheduleKind: "daily",
        time: "09:30",
        enabled: true,
      }),
      makeRoutine({
        id: "r-paused",
        assistantId: "mira",
        name: "周末清理任务",
        delivery: "channel",
        deliveryChannelId: "ch-bax",
        scheduleKind: "weekly",
        weekday: 6,
        time: "22:00",
        enabled: false,
      }),
    ],
    scheduledTasks: [],
    formatScheduledTask: () => "每 1 小时",
  });

  await using screen = await render(
    <SharedTooltipProvider>
      <div className="mx-root" style={{ paddingLeft: 360, width: 640 }}>
        <ConversationFocusCard
          space={spaceWithRoom}
          waitingTopics={[]}
          unansweredChoices={[]}
          runningTopics={[]}
          queuedTopics={[]}
          completedTopics={[]}
          settledTopics={[]}
          scheduledEntries={scheduledEntries}
          mode="popover"
          actions={actions}
          onDismissPopover={onDismissPopover}
          onOpenScheduled={onOpenScheduled}
          onRunScheduledNow={onRunScheduledNow}
          onToggleScheduledEnabled={onToggleScheduledEnabled}
          onToggleTimeline={vi.fn()}
          onToggleNotice={vi.fn()}
        />
      </div>
    </SharedTooltipProvider>,
    { router: false },
  );

  const sectionFirstLabels = [...screen.container.querySelectorAll(".mx-fc-sec")].map(
    (section) => section.querySelector(".mx-fc-label")?.textContent,
  );
  expect(sectionFirstLabels).toStrictEqual(["收件箱", "定时任务", "话题脉络", "群公告"]);

  await expect.element(screen.getByText("每日发布巡检", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("每天 09:30", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("周末清理任务", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("已暂停", { exact: true })).toBeVisible();

  const activeRow = screen
    .getByText("每日发布巡检", { exact: true })
    .element()
    .closest(".mx-fc-row-wrap")!;
  await userEvent.hover(activeRow);
  await expect
    .poll(() => document.querySelector("[data-slot='tooltip-popup']")?.textContent ?? "")
    .toContain("检查服务状态并汇报");

  const runBtn = activeRow.querySelector<HTMLButtonElement>(
    "button[aria-label='立即运行 每日发布巡检']",
  )!;
  await userEvent.click(runBtn);
  expect(onRunScheduledNow).toHaveBeenCalledTimes(1);
  expect(onRunScheduledNow.mock.calls[0]?.[0]?.id).toBe("r-active");

  const pauseBtn = activeRow.querySelector<HTMLButtonElement>(
    "button[aria-label='暂停 每日发布巡检']",
  )!;
  await userEvent.click(pauseBtn);
  expect(onToggleScheduledEnabled).toHaveBeenCalledTimes(1);
  expect(onToggleScheduledEnabled.mock.calls[0]?.[0]?.id).toBe("r-active");
  expect(onToggleScheduledEnabled.mock.calls[0]?.[1]).toBe(false);

  await userEvent.click(screen.getByText("每日发布巡检", { exact: true }));
  expect(onOpenScheduled).toHaveBeenCalledTimes(1);
  expect(onDismissPopover).toHaveBeenCalledTimes(1);

  await userEvent.click(screen.getByRole("button", { name: "定时任务 2" }));
  expect(screen.getByText("每日发布巡检", { exact: true }).query()).toBeNull();
});
