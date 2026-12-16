import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { QuoteChainPanel } from "./QuoteChainPanel";
import { ThreadPanel } from "./ThreadPanel";
import {
  ME,
  type MxActions,
  type MxAssistant,
  type MxMessage,
  type MxRoom,
  type MxSpace,
} from "./messengerModel";
import "./messenger.css";

const LEAD: MxAssistant = {
  id: "lead",
  name: "主管",
  tagline: "总调度",
  canDispatch: true,
  ink: "#8b5cf6",
  shape: "orb",
};

const CODER: MxAssistant = {
  id: "coder",
  name: "开发助手",
  tagline: "写代码",
  canDispatch: false,
  ink: "#f08a2c",
  shape: "squircle",
};

const ROOM: MxRoom = {
  id: "ch-dev",
  kind: "channel",
  title: "trima 开发",
  members: [ME, "lead", "coder"],
  lastAt: 2_000,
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
    renameTask: vi.fn(),
    send: vi.fn(async () => null),
    openSession: vi.fn(),
  };
}

it("places task title, model, folder, and handoff inside the brief card and supports expand & rename", async () => {
  const actions = makeActions();
  const root: MxMessage = {
    seq: 1,
    roomId: ROOM.id,
    by: "lead",
    at: 1_000,
    text: "请帮我做一个 demo",
    kind: "dispatch",
    task: {
      id: "task-1",
      title: "GLM-5.4 简单网页 demo",
      requesterId: "lead",
      doerId: "coder",
      roomId: ROOM.id,
      status: "running",
      brief: "使用 GLM-5.4 做一个简单的单页网页 demo。",
      startedAt: 1_000,
      modelSelection: {
        instanceId: "codex",
        model: "GLM-5.4",
      },
      workspaceRoot: "/Users/wcl/work/t3-mira-bot",
    },
  };
  const space: MxSpace = {
    now: 2_000,
    assistants: [LEAD, CODER],
    rooms: [ROOM],
    messages: [root],
  };

  await using screen = await render(
    <div className="mx-root" style={{ width: 640, height: 600 }}>
      <ThreadPanel
        space={space}
        room={ROOM}
        sessions={[]}
        root={root}
        now={2_000}
        userName="你"
        actions={actions}
      />
    </div>,
    { router: false },
  );

  await expect.element(screen.getByRole("heading", { name: "话题" })).toBeVisible();
  await expect.element(screen.getByText("# trima 开发")).toBeVisible();

  const toggle = screen.getByRole("button", { name: /GLM-5\.4 简单网页 demo/ });
  await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  await expect.element(screen.getByText("codex / GLM-5.4")).not.toBeInTheDocument();
  await expect.element(screen.getByText("t3-mira-bot")).not.toBeInTheDocument();
  await expect.element(screen.getByText(/主管.*交给.*开发助手/)).toBeVisible();

  const titleEl = document.querySelector(".mx-brief-title");
  const handoffEl = document.querySelector(".mx-brief-handoff");
  expect(titleEl).not.toBeNull();
  expect(handoffEl).not.toBeNull();
  const titleRect = titleEl!.getBoundingClientRect();
  const handoffRect = handoffEl!.getBoundingClientRect();
  expect(
    Math.abs(titleRect.top + titleRect.height / 2 - (handoffRect.top + handoffRect.height / 2)),
  ).toBeLessThan(4);
  expect(handoffRect.left).toBeGreaterThanOrEqual(titleRect.right - 1);
  expect(handoffEl!.querySelectorAll(".mx-face")).toHaveLength(2);

  await userEvent.click(toggle);
  await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
  await expect.element(screen.getByText("codex / GLM-5.4")).toBeVisible();
  await expect.element(screen.getByText("t3-mira-bot")).toBeVisible();
  await expect.element(screen.getByText("主管的说明：")).toBeVisible();
  await expect.element(screen.getByText(/使用 GLM-5\.4 做一个简单的单页网页 demo。/)).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "更多" }));
  await userEvent.click(page.getByRole("menuitem", { name: "重命名" }));
  const input = screen.getByRole("textbox", { name: "重命名话题" });
  await expect.element(input).toHaveValue("GLM-5.4 简单网页 demo");
  await userEvent.clear(input);
  await userEvent.type(input, "新版网页 demo{Enter}");
  expect(actions.renameTask).toHaveBeenCalledExactlyOnceWith("task-1", "新版网页 demo");
});

it("renders human-started topics directly without a brief card", async () => {
  const actions = makeActions();
  const root: MxMessage = {
    seq: 10,
    roomId: ROOM.id,
    by: ME,
    at: 1_000,
    text: "今天下午的发版要不要等 iOS 审核结果再一起发？",
    kind: "text",
  };
  const space: MxSpace = {
    now: 2_000,
    assistants: [LEAD, CODER],
    rooms: [ROOM],
    messages: [root],
  };

  await using screen = await render(
    <div className="mx-root" style={{ width: 420, height: 600 }}>
      <ThreadPanel
        space={space}
        room={ROOM}
        sessions={[]}
        root={root}
        now={2_000}
        userName="你"
        actions={actions}
      />
    </div>,
    { router: false },
  );

  await expect.element(screen.getByRole("heading", { name: "话题" })).toBeVisible();
  await expect.element(screen.getByText("# trima 开发")).toBeVisible();
  await expect
    .element(screen.getByText("今天下午的发版要不要等 iOS 审核结果再一起发？"))
    .toBeVisible();
  expect(document.querySelector(".mx-brief")).toBeNull();
});

it("follows the last replying or mentioned assistant in topics and hints how to switch back", async () => {
  const actions = makeActions();
  const dmRoom: MxRoom = {
    id: "dm-lead",
    kind: "dm",
    title: "主管",
    assistantId: "lead",
    members: [ME, "lead"],
    lastAt: 3_000,
    unread: 0,
  };
  const dmRoot: MxMessage = {
    seq: 1,
    roomId: dmRoom.id,
    by: ME,
    at: 1_000,
    text: "帮我查一下日志",
    kind: "text",
  };
  const dmGuestReply: MxMessage = {
    seq: 2,
    roomId: dmRoom.id,
    thread: 1,
    by: "coder",
    at: 2_000,
    text: "发现端口冲突",
    kind: "text",
  };
  const dmSpace: MxSpace = {
    now: 3_000,
    assistants: [LEAD, CODER],
    rooms: [dmRoom],
    messages: [dmRoot, dmGuestReply],
  };

  {
    await using screen = await render(
      <div className="mx-root" style={{ width: 420, height: 600 }}>
        <ThreadPanel
          space={dmSpace}
          room={dmRoom}
          sessions={[]}
          root={dmRoot}
          now={3_000}
          userName="你"
          actions={actions}
        />
      </div>,
      { router: false },
    );

    await expect
      .element(screen.getByText("Keep going, 开发助手 will receive it (@主管 to switch back)…"))
      .toBeVisible();
  }

  const autoChannel: MxRoom = {
    ...ROOM,
    autoReplyAssistantId: "lead",
  };
  const channelRoot: MxMessage = {
    seq: 10,
    roomId: autoChannel.id,
    by: ME,
    at: 1_000,
    text: "讨论发版节奏",
    kind: "text",
  };
  const channelDevReply: MxMessage = {
    seq: 11,
    roomId: autoChannel.id,
    thread: 10,
    by: "coder",
    at: 2_000,
    text: "构建要 5 分钟",
    kind: "text",
  };
  const channelSpace: MxSpace = {
    now: 3_000,
    assistants: [LEAD, CODER],
    rooms: [autoChannel],
    messages: [channelRoot, channelDevReply],
  };

  {
    await using screen = await render(
      <div className="mx-root" style={{ width: 420, height: 600 }}>
        <ThreadPanel
          space={channelSpace}
          room={autoChannel}
          sessions={[]}
          root={channelRoot}
          now={3_000}
          userName="你"
          actions={actions}
        />
      </div>,
      { router: false },
    );

    await expect
      .element(screen.getByText("Keep going, 开发助手 will receive it (@主管 to switch back)…"))
      .toBeVisible();
  }

  // Dispatched task topic defaults to the task's doer even after completion, and switches immediately on `@lead`.
  const taskRoot: MxMessage = {
    seq: 20,
    roomId: autoChannel.id,
    by: ME,
    at: 1_000,
    text: "封装邮箱发送工具",
    kind: "text",
  };
  const taskDispatch: MxMessage = {
    seq: 21,
    roomId: autoChannel.id,
    thread: 20,
    by: "coder",
    at: 2_000,
    text: "已完成封装",
    kind: "dispatch",
    task: {
      id: "t-mail",
      title: "简单封装邮箱发送 BAX Tool",
      requesterId: "lead",
      doerId: "coder",
      roomId: autoChannel.id,
      status: "done",
      brief: "封装邮箱发送工具",
      startedAt: 1_000,
      endedAt: 2_000,
      recordSeq: 20,
    },
  };
  {
    const taskSpace: MxSpace = {
      now: 3_000,
      assistants: [LEAD, CODER],
      rooms: [autoChannel],
      messages: [taskRoot, taskDispatch],
    };
    await using screen = await render(
      <div className="mx-root" style={{ width: 420, height: 600 }}>
        <ThreadPanel
          space={taskSpace}
          room={autoChannel}
          sessions={[]}
          root={taskRoot}
          now={3_000}
          userName="你"
          actions={actions}
        />
      </div>,
      { router: false },
    );

    await expect.element(screen.getByText("Keep going, 开发助手 will receive it…")).toBeVisible();
  }

  {
    const switchedUserMsg: MxMessage = {
      seq: 22,
      roomId: autoChannel.id,
      thread: 20,
      by: ME,
      at: 2_500,
      text: "@主管 帮我看下进度",
      kind: "text",
      mentions: ["lead"],
    };
    const switchedSpace: MxSpace = {
      now: 3_000,
      assistants: [LEAD, CODER],
      rooms: [autoChannel],
      messages: [taskRoot, taskDispatch, switchedUserMsg],
    };
    await using screen = await render(
      <div className="mx-root" style={{ width: 420, height: 600 }}>
        <ThreadPanel
          space={switchedSpace}
          room={autoChannel}
          sessions={[]}
          root={taskRoot}
          now={3_000}
          userName="你"
          actions={actions}
        />
      </div>,
      { router: false },
    );

    await expect
      .element(screen.getByText("Keep going, 主管 will receive it (@开发助手 to switch back)…"))
      .toBeVisible();
  }
});

it("stitches a multi-message quote chain in QuoteChainPanel and sends main-flow replies quoting the last message", async () => {
  const send = vi.fn(async () => null);
  const actions = { ...makeActions(), send };
  const root: MxMessage = {
    seq: 1,
    roomId: ROOM.id,
    by: ME,
    at: 1_000,
    text: "请先派开发助手创建文件",
    kind: "text",
  };
  const step1: MxMessage = {
    seq: 2,
    roomId: ROOM.id,
    by: "lead",
    at: 2_000,
    text: "已创建并读回核对",
    kind: "answer",
    replyTo: 1,
  };
  const step2: MxMessage = {
    seq: 3,
    roomId: ROOM.id,
    by: "lead",
    at: 3_000,
    text: "开发阶段已完成，测试助手接手",
    kind: "answer",
    replyTo: 2,
  };
  const space: MxSpace = {
    now: 4_000,
    assistants: [LEAD, CODER],
    rooms: [ROOM],
    messages: [root, step1, step2],
  };

  await using screen = await render(
    <div className="mx-root" style={{ width: 420, height: 600 }}>
      <QuoteChainPanel
        space={space}
        room={ROOM}
        sessions={[]}
        root={root}
        now={4_000}
        userName="你"
        actions={actions}
      />
    </div>,
    { router: false },
  );

  await expect.element(screen.getByRole("heading", { name: "引用链" })).toBeVisible();
  await expect.element(screen.getByText("3 条")).toBeVisible();
  await expect.element(screen.getByText("请先派开发助手创建文件").first()).toBeVisible();
  await expect.element(screen.getByText("已创建并读回核对").first()).toBeVisible();
  await expect.element(screen.getByText("开发阶段已完成，测试助手接手").first()).toBeVisible();
  expect(document.querySelectorAll('button[aria-label="回复"]').length).toBe(0);
  expect(document.querySelectorAll(".mx-quote-btn").length).toBe(0);

  const textbox = screen.getByRole("combobox");
  await userEvent.click(textbox);
  await userEvent.keyboard("把测试结果也贴出来{Enter}");
  expect(send).toHaveBeenCalledWith(
    ROOM.id,
    "把测试结果也贴出来",
    undefined,
    undefined,
    undefined,
    step2.seq,
  );
});

it("hides the reopen/archive action while an assistant is actively replying in a finished/archived task topic", async () => {
  const actions = makeActions();
  const root: MxMessage = {
    seq: 10,
    roomId: ROOM.id,
    by: "lead",
    at: 1_000,
    text: "已派开发助手录制演示。",
    kind: "answer",
  };
  const taskMessage: MxMessage = {
    seq: 11,
    roomId: ROOM.id,
    by: "coder",
    at: 2_000,
    text: "环境就绪，请补登账号。",
    kind: "dispatch",
    thread: 10,
    task: {
      id: "t-archived-live",
      title: "录制 E2E 操作演示",
      requesterId: "lead",
      doerId: "coder",
      roomId: ROOM.id,
      status: "done",
      archived: true,
      brief: "录制操作演示",
      startedAt: 1_000,
      endedAt: 2_000,
      recordSeq: 10,
    },
  };
  const liveLeadReply: MxMessage = {
    seq: 12,
    roomId: ROOM.id,
    by: "lead",
    at: 3_000,
    text: "",
    kind: "answer",
    thread: 10,
    state: "working",
  };
  const space: MxSpace = {
    now: 4_000,
    assistants: [LEAD, CODER],
    rooms: [ROOM],
    messages: [root, taskMessage, liveLeadReply],
  };

  await using screen = await render(
    <div className="mx-root" style={{ width: 420, height: 600 }}>
      <ThreadPanel
        space={space}
        room={ROOM}
        sessions={[]}
        root={root}
        now={4_000}
        userName="你"
        actions={actions}
      />
    </div>,
    { router: false },
  );

  await expect.element(screen.getByRole("img", { name: "进行中" })).toBeVisible();
  expect(screen.getByRole("button", { name: "重新打开" }).query()).toBeNull();
  expect(screen.getByRole("button", { name: "收尾" }).query()).toBeNull();
});
