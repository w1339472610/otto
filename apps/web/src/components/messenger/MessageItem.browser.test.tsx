import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { makeThreadFixture } from "../../test-fixtures";
import {
  globalRightPanelRef,
  selectActiveRightPanelSurface,
  useRightPanelStore,
} from "../../rightPanelStore";
import { readThreadShell, useProjects, useQuietThreadShell } from "../../state/entities";
import type { Project, Thread } from "../../types";
import appStyles from "~/index.css?inline";
import { MessageItem } from "./MessageItem";
import { useAutoScroll } from "./messengerHooks";
import {
  ME,
  type MxActions,
  type MxAssistant,
  type MxMessage,
  type MxRoom,
  type MxSpace,
} from "./messengerModel";
import "./messenger.css";

vi.mock("../../state/entities", { spy: true });

const assistant: MxAssistant = {
  id: "lead",
  name: "主管",
  tagline: "总助理",
  canDispatch: true,
  ink: "#8b5cf6",
  shape: "orb",
};

const room: MxRoom = {
  id: "dm-lead",
  kind: "dm",
  title: "主管",
  assistantId: "lead",
  members: [ME, "lead"],
  lastAt: 1_000,
  unread: 0,
};

const message: MxMessage = {
  seq: 12,
  roomId: "dm-lead",
  by: "lead",
  at: 1_000,
  text: "你好，有什么可以帮你？",
  kind: "answer",
};

const space: MxSpace = {
  assistants: [assistant],
  rooms: [room],
  messages: [message],
  bindings: [{ roomId: "dm-lead", assistantId: "lead", threadId: "bot:dm-lead:lead" }],
  now: 1_000,
};

const channel: MxRoom = {
  id: "general",
  kind: "channel",
  title: "大厅",
  members: [ME, assistant.id],
  lastAt: 1_000,
  unread: 0,
};

it("quotes the queued topic message and opens the topic's session", async () => {
  const request: MxMessage = {
    seq: 13,
    thread: 8,
    roomId: room.id,
    by: ME,
    at: 1_000,
    text: "再核对一遍",
    kind: "text",
  };
  const reply: MxMessage = {
    ...message,
    seq: 14,
    thread: 8,
    replyTo: request.seq,
    state: "working",
    queued: true,
    text: "",
  };
  const actions = makeActions();
  await using screen = await render(
    <div className="mx-root" style={{ width: 680 }}>
      <style>{appStyles}</style>
      <div className="mx-scroll-inner">
        <MessageItem
          space={{
            ...space,
            messages: [request, reply],
            bindings: [
              ...(space.bindings ?? []),
              { roomId: room.id, assistantId: assistant.id, thread: 8, threadId: "topic-8" },
            ],
          }}
          message={reply}
          now={1_000}
          userName="你"
          actions={actions}
          inThread
          onOpenThread={vi.fn()}
        />
      </div>
    </div>,
  );
  await expect.element(screen.getByRole("status").filter({ hasText: "Queued" })).toBeVisible();
  await expect.element(screen.getByText("再核对一遍")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Open session", exact: true }));
  expect(actions.openThreadSession).toHaveBeenCalledExactlyOnceWith(
    "topic-8",
    assistant.name,
    room.title,
  );
});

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
    send: vi.fn(),
    openSession: vi.fn(),
    openThreadSession: vi.fn(),
    openAssistantSettings: vi.fn(),
    sendToSession: vi.fn(),
    recallMessage: vi.fn(),
    deleteMessage: vi.fn(),
  };
}

function MessageScrollFixture({ longMessage }: { readonly longMessage: MxMessage }) {
  const { attach, pauseFollowing } = useAutoScroll();
  const actions = makeActions();
  return (
    <div className="mx-root" style={{ width: 680 }}>
      <style>{appStyles}</style>
      <div ref={attach} style={{ width: "100%", height: 420, overflowY: "auto" }}>
        <div className="mx-scroll-inner">
          {[message, longMessage].map((item) => (
            <MessageItem
              key={item.seq}
              space={space}
              message={item}
              now={2_000}
              userName="你"
              actions={actions}
              onOpenThread={vi.fn()}
              onExpandBody={pauseFollowing}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

it("fades a long Markdown message and expands in place while keeping its choice visible below", async () => {
  const longMessage: MxMessage = {
    ...message,
    seq: 13,
    text: [
      "## 今日进展",
      ...Array.from({ length: 18 }, (_, index) => `> 第 ${index + 1} 项，已经处理完毕。`),
      "**正文最后一段**",
    ].join("\n\n"),
    choice: { title: "下一步", options: [{ label: "继续" }] },
  };
  await using screen = await render(<MessageScrollFixture longMessage={longMessage} />, {
    locale: "zh",
  });
  const expand = screen.getByRole("button", { name: "展开全文" });
  await expect.element(expand).toHaveAttribute("aria-expanded", "false");
  const control = expand.element();
  const body = document.getElementById(control.getAttribute("aria-controls")!)!;
  const scroll = screen.container.querySelector<HTMLElement>(".mx-root > div")!;
  const choice = screen.getByRole("button", { name: "继续" });
  await expect.element(choice).toBeVisible();
  expect(body.scrollHeight).toBeGreaterThan(body.clientHeight);
  expect(getComputedStyle(body).maskImage).toContain("linear-gradient");
  const position = scroll.scrollTop;

  await userEvent.click(expand);
  const collapse = screen.getByRole("button", { name: "收起" });
  await expect.element(collapse).toHaveAttribute("aria-expanded", "true");
  expect(body.scrollHeight).toBe(body.clientHeight);
  expect(scroll.scrollTop).toBeCloseTo(position, 0);

  await userEvent.click(collapse);
  await expect.element(expand).toHaveAttribute("aria-expanded", "false");
  expect(body.scrollHeight).toBeGreaterThan(body.clientHeight);
});

it("shows new topic button and Mira-aligned vertical more menu", async () => {
  const actions = makeActions();
  const onOpenThread = vi.fn();
  await using screen = await render(
    <MessageItem
      space={space}
      sessions={[{ threadId: "thread-1", title: "测试会话" }]}
      message={message}
      now={1_000}
      userName="你"
      actions={actions}
      onOpenThread={onOpenThread}
    />,
    { router: false },
  );

  await userEvent.hover(screen.getByText("你好，有什么可以帮你？"));
  const newTopicBtn = screen.getByRole("button", { name: "新建话题" });
  await userEvent.click(newTopicBtn);
  expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(message.seq);

  await userEvent.hover(screen.getByText("你好，有什么可以帮你？"));
  await userEvent.click(screen.getByRole("button", { name: "更多" }));

  const copyItem = page.getByRole("menuitem", { name: "复制文字" });
  await expect.element(copyItem).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "转发" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "打开会话" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "发给会话" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "更多" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "撤回" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "彻底删除" })).toBeVisible();

  const rect = copyItem.element().getBoundingClientRect();
  expect(rect.width).toBeGreaterThan(100);

  await userEvent.click(page.getByRole("menuitem", { name: "打开会话" }));
  expect(actions.openThreadSession).toHaveBeenCalledExactlyOnceWith("bot:dm-lead:lead", "主管");

  await userEvent.hover(screen.getByText("你好，有什么可以帮你？"));
  await userEvent.click(screen.getByRole("button", { name: "更多" }));
  await userEvent.click(page.getByRole("menuitem", { name: "撤回" }));
  expect(actions.recallMessage).toHaveBeenCalledExactlyOnceWith("dm-lead", 12);

  await userEvent.hover(screen.getByText("你好，有什么可以帮你？"));
  await userEvent.click(screen.getByRole("button", { name: "更多" }));
  await userEvent.click(page.getByRole("menuitem", { name: "彻底删除" }));
  expect(actions.deleteMessage).toHaveBeenCalledExactlyOnceWith("dm-lead", 12);
});

it("opens assistant settings on left-click and mentions on right-click in channels only", async () => {
  const actions = makeActions();
  const onMentionAssistant = vi.fn(() => true);
  const channelSpace: MxSpace = { ...space, rooms: [...space.rooms, channel] };
  const channelMessage: MxMessage = { ...message, roomId: channel.id };
  const channelContainer = document.createElement("div");
  channelContainer.className = "mx-root";
  await using channelScreen = await render(
    <MessageItem
      space={channelSpace}
      sessions={[]}
      message={channelMessage}
      now={1_000}
      userName="你"
      actions={actions}
      onOpenThread={vi.fn()}
      onMentionAssistant={onMentionAssistant}
    />,
    { router: false, container: channelContainer },
  );

  const channelAvatar = channelScreen.container.querySelector(".mx-avatar-btn")!;
  expect(channelAvatar.getAttribute("data-tip")).toBe("左键设置 · 右键 @主管");

  await userEvent.click(channelAvatar);
  expect(actions.openAssistantSettings).toHaveBeenCalledExactlyOnceWith(assistant.id);
  expect(onMentionAssistant).not.toHaveBeenCalled();

  channelAvatar.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  expect(onMentionAssistant).toHaveBeenCalledExactlyOnceWith(assistant.id);

  await userEvent.click(channelScreen.getByRole("button", { name: "回复" }));
  expect(actions.replyTo).toHaveBeenCalledExactlyOnceWith(channel.id, channelMessage.seq);
  expect(onMentionAssistant).toHaveBeenCalledTimes(2);
  expect(onMentionAssistant).toHaveBeenLastCalledWith(assistant.id);

  // In DM rooms, left-click opens settings and neither right-click nor reply inserts @mention.
  const dmActions = makeActions();
  const dmMention = vi.fn(() => true);
  const dmContainer = document.createElement("div");
  dmContainer.className = "mx-root";
  await using dmScreen = await render(
    <MessageItem
      space={space}
      sessions={[]}
      message={message}
      now={1_000}
      userName="你"
      actions={dmActions}
      onOpenThread={vi.fn()}
      onMentionAssistant={dmMention}
    />,
    { router: false, container: dmContainer },
  );

  const dmAvatar = dmScreen.container.querySelector(".mx-avatar-btn")!;
  expect(dmAvatar.getAttribute("data-tip")).toBe("点击打开 主管 设置");

  await userEvent.click(dmAvatar);
  expect(dmActions.openAssistantSettings).toHaveBeenCalledExactlyOnceWith(assistant.id);

  dmAvatar.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await userEvent.click(dmScreen.getByRole("button", { name: "回复" }));
  expect(dmActions.replyTo).toHaveBeenCalledExactlyOnceWith("dm-lead", message.seq);
  expect(dmMention).not.toHaveBeenCalled();
});

const ENVIRONMENT_ID = EnvironmentId.make("env-bot");
const SESSION_THREAD_ID = ThreadId.make("session-1");

function project(): Project {
  return {
    id: ProjectId.make("project-1"),
    environmentId: ENVIRONMENT_ID,
    title: "站点",
    workspaceRoot: "/repo",
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
  };
}

/** An empty right panel for one test, emptied again when it ends. */
function emptyRightPanel(): Disposable {
  const empty = () => useRightPanelStore.setState({ byThreadKey: {} });
  empty();
  return { [Symbol.dispose]: empty };
}

/** The session a message is bound to, and the project its files are read from. */
function stubSession(session: Thread, project: Project): Disposable {
  vi.mocked(useQuietThreadShell).mockImplementation((ref) =>
    ref?.threadId === SESSION_THREAD_ID ? session : null,
  );
  vi.mocked(readThreadShell).mockImplementation((ref) =>
    ref.threadId === SESSION_THREAD_ID ? session : null,
  );
  vi.mocked(useProjects).mockReturnValue([project]);
  return {
    [Symbol.dispose]() {
      vi.mocked(useQuietThreadShell).mockReset();
      vi.mocked(readThreadShell).mockReset();
      vi.mocked(useProjects).mockReset();
    },
  };
}

it("opens a file linked in an assistant's message in the global right panel, under its session's project", async () => {
  using _panel = emptyRightPanel();
  using _session = stubSession(
    makeThreadFixture({
      environmentId: ENVIRONMENT_ID,
      id: SESSION_THREAD_ID,
      projectId: ProjectId.make("project-1"),
    }),
    project(),
  );
  const linked: MxMessage = {
    ...message,
    seq: 13,
    text: "改好了，看 [notes.md](/repo/docs/notes.md:3)。",
  };
  await using screen = await render(
    <MessageItem
      space={{
        assistants: [assistant],
        rooms: [room],
        messages: [linked],
        bindings: [{ roomId: "dm-lead", assistantId: "lead", threadId: SESSION_THREAD_ID }],
        now: 1_000,
      }}
      environmentId={ENVIRONMENT_ID}
      message={linked}
      now={1_000}
      userName="你"
      actions={makeActions()}
      onOpenThread={vi.fn()}
    />,
  );

  await userEvent.click(screen.getByRole("link", { name: /notes\.md/ }));

  const { byThreadKey } = useRightPanelStore.getState();
  expect(
    selectActiveRightPanelSurface(byThreadKey, globalRightPanelRef(ENVIRONMENT_ID)),
  ).toMatchObject({
    kind: "file",
    relativePath: "docs/notes.md",
    revealLine: 3,
    workspaceRoot: "/repo",
    projectName: "站点",
    projectId: "project-1",
  });
  expect(
    selectActiveRightPanelSurface(byThreadKey, scopeThreadRef(ENVIRONMENT_ID, SESSION_THREAD_ID)),
  ).toBeNull();
});

it("opens an absolute link in the global right panel when the message has no session", async () => {
  using _panel = emptyRightPanel();
  const hall: MxRoom = {
    id: "hall",
    kind: "channel",
    title: "大厅",
    members: [ME, "lead"],
    lastAt: 1_000,
    unread: 0,
  };
  const shout: MxMessage = {
    seq: 21,
    roomId: "hall",
    by: "lead",
    at: 1_000,
    text: "首页在 [index.html](/site/public/index.html)。",
    kind: "answer",
  };
  await using screen = await render(
    <MessageItem
      space={{
        assistants: [assistant],
        rooms: [hall],
        messages: [shout],
        bindings: [],
        now: 1_000,
      }}
      environmentId={ENVIRONMENT_ID}
      message={shout}
      now={1_000}
      userName="你"
      actions={makeActions()}
      onOpenThread={vi.fn()}
    />,
  );

  await userEvent.click(screen.getByRole("link", { name: /index\.html/ }));

  expect(
    selectActiveRightPanelSurface(
      useRightPanelStore.getState().byThreadKey,
      globalRightPanelRef(ENVIRONMENT_ID),
    ),
  ).toMatchObject({ kind: "file", relativePath: "/site/public/index.html" });
});

it("keeps own-message avatar to the right of the bubble without overlapping when focus rail is inline", async () => {
  const ownMessage: MxMessage = {
    seq: 14,
    roomId: "dm-lead",
    by: ME,
    at: 2_000,
    text: "你好",
    kind: "text",
  };
  const actions = makeActions();

  await using screen = await render(
    <div className="mx-root" style={{ width: 1200, height: 600 }}>
      <div className="mx-conv-main" data-focus-inline="true" style={{ width: 1200, height: 600 }}>
        <div className="mx-scroll-wrap">
          <div className="mx-scroll">
            <div className="mx-scroll-inner">
              <MessageItem
                space={space}
                message={message}
                now={2_000}
                userName="你"
                actions={actions}
                onOpenThread={vi.fn()}
              />
              <MessageItem
                space={space}
                message={ownMessage}
                now={2_000}
                userName="你"
                actions={actions}
                onOpenThread={vi.fn()}
              />
            </div>
          </div>
        </div>
      </div>
    </div>,
    { router: false },
  );

  const convMain = screen.container.querySelector(".mx-conv-main")!;
  const otherMsg = screen.container.querySelector('[data-chat-msg="12"]')!;
  const ownMsg = screen.container.querySelector('[data-chat-msg="14"]')!;

  const convRect = convMain.getBoundingClientRect();
  const otherGutter = otherMsg.querySelector(".mx-gutter")!.getBoundingClientRect();
  const otherBody = otherMsg.querySelector(".mx-body")!.getBoundingClientRect();
  const ownGutter = ownMsg.querySelector(".mx-gutter")!.getBoundingClientRect();
  const ownBody = ownMsg.querySelector(".mx-body")!.getBoundingClientRect();
  const ownBubble = ownMsg.querySelector(".mx-bubble")!.getBoundingClientRect();

  expect(otherGutter.left).toBeGreaterThanOrEqual(convRect.left);
  expect(otherGutter.right).toBeLessThan(otherBody.left);

  expect(ownBody.right).toBeLessThan(ownGutter.left);
  expect(ownBubble.right).toBeLessThan(ownGutter.left);
  expect(ownGutter.right).toBeLessThan(convRect.right - 292);
});

it("lets bubbles fill narrow streams and floats hover actions over the top-right corner", async () => {
  const longMessage: MxMessage = {
    seq: 15,
    roomId: "dm-lead",
    by: "lead",
    at: 2_000,
    text: "这是一段足够长的回复内容，在窄面板里不应该为了右侧悬浮操作栏而把气泡挤压得很窄，而是应该占满可用宽度。",
    kind: "answer",
  };
  const actions = makeActions();

  await using screen = await render(
    <div className="mx-root" style={{ width: 420, height: 600 }}>
      <aside className="mx-drawer" data-kind="thread" style={{ width: "100%", maxWidth: "100%" }}>
        <div className="mx-scroll-wrap">
          <div className="mx-scroll">
            <div className="mx-scroll-inner">
              <MessageItem
                space={space}
                message={longMessage}
                now={2_000}
                userName="你"
                actions={actions}
                inThread
                onOpenThread={vi.fn()}
              />
            </div>
          </div>
        </div>
      </aside>
    </div>,
    { router: false },
  );

  const scrollRect = screen.container.querySelector(".mx-scroll")!.getBoundingClientRect();
  const msg = screen.container.querySelector('[data-chat-msg="15"]')!;
  const bodyRect = msg.querySelector(".mx-body")!.getBoundingClientRect();
  const bubbleRect = msg.querySelector(".mx-bubble")!.getBoundingClientRect();
  const actsRect = msg.querySelector(".mx-acts")!.getBoundingClientRect();

  // Bubble uses nearly the full body width instead of reserving 132px for the hover bar.
  expect(bubbleRect.width).toBeGreaterThan(bodyRect.width - 4);
  // Hover bar floats over the top-right corner of the message instead of sitting beside the bubble.
  expect(actsRect.right).toBeLessThanOrEqual(scrollRect.right);
  expect(Math.abs(actsRect.right - bodyRect.right)).toBeLessThanOrEqual(2);
  expect(actsRect.top).toBeLessThan(bubbleRect.top);
});

it("renders aggregated stall digest messages as a single interactive card", async () => {
  const actions = makeActions();
  const digestMessage: MxMessage = {
    seq: 30,
    roomId: "dm-lead",
    by: "lead",
    at: 2_000,
    text: "【停顿提醒】以下 2 项事项需要留意",
    kind: "text",
    digest: {
      kind: "stall",
      title: "停顿提醒",
      summary: "有 2 项事项等待处理",
      items: [
        {
          title: "命令确认：df -h",
          detail: "小主 等待确认",
          meta: "已等 2 小时",
          tone: "warn",
          assistantId: "lead",
          channelId: "dm-lead",
          seq: 12,
        },
        {
          title: "发布评审",
          detail: "任务等你拍板",
          meta: "已等 3 小时",
          tone: "warn",
          channelId: "dm-lead",
        },
      ],
    },
  };

  await using screen = await render(
    <MessageItem
      space={space}
      message={digestMessage}
      now={2_000}
      userName="你"
      actions={actions}
      onOpenThread={vi.fn()}
    />,
    { router: false },
  );

  expect(screen.container.querySelector(".mx-digest")).not.toBeNull();
  expect(screen.container.querySelector(".mx-bubble")).toBeNull();
  expect(screen.getByText("停顿提醒")).toBeTruthy();
  expect(screen.getByText("2 项")).toBeTruthy();
  expect(screen.getByText("命令确认：df -h")).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: /命令确认：df -h/ }));
  expect(actions.openRoom).toHaveBeenCalledWith("dm-lead");
});
