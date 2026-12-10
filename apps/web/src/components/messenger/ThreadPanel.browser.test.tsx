import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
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
  title: "otto 开发",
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
  await expect.element(screen.getByText("# otto 开发")).toBeVisible();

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
  await expect.element(screen.getByText("# otto 开发")).toBeVisible();
  await expect
    .element(screen.getByText("今天下午的发版要不要等 iOS 审核结果再一起发？"))
    .toBeVisible();
  expect(document.querySelector(".mx-brief")).toBeNull();
});
