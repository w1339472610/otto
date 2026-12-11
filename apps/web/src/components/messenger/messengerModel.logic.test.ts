import { describe, expect, it } from "vite-plus/test";

import {
  ME,
  pipelineStepsForTopic,
  projectRoomMainFlow,
  quoteChainMessages,
  quoteChainRootSeq,
  resolveTaskModelDisplay,
  roomLatestSeq,
  roomMessage,
  spaceTasks,
  type MxSpace,
  type MxTask,
} from "./messengerModel";
import type { ServerProvider } from "@t3tools/contracts";

describe("roomMessage", () => {
  it("resolves a quote in its room when message sequences overlap", () => {
    const other = {
      seq: 1,
      roomId: "other",
      by: ME,
      at: 0,
      text: "另一会话",
      kind: "text",
    } as const;
    const selected = { ...other, roomId: "selected", text: "实际引用" };
    const space: MxSpace = {
      assistants: [],
      rooms: [],
      messages: [other, selected],
      now: 0,
    };

    expect(roomMessage(space, selected.roomId, selected.seq)).toBe(selected);
    expect(roomMessage(space, other.roomId, other.seq)).toBe(other);
    expect(roomMessage(space, "unloaded", selected.seq)).toBeUndefined();
    expect(roomMessage(space, selected.roomId, 2)).toBeUndefined();
  });
});

describe("spaceTasks", () => {
  it("roots a task at its dispatch card, not at the report echoed to the main flow", () => {
    const task: MxTask = {
      id: "t-1",
      title: "查一下",
      brief: "检查状态",
      requesterId: "lead",
      doerId: "dev",
      roomId: "dm-lead",
      status: "failed",
      startedAt: 0,
      recordSeq: 2,
    };
    // As the server records a finished task: the card its topic hangs under, the delivery inside
    // the topic, and a summary of it posted at the bottom of the main flow.
    const space: MxSpace = {
      assistants: [],
      rooms: [
        { id: "dm-lead", kind: "dm", title: "主管", members: [ME, "lead"], lastAt: 0, unread: 0 },
      ],
      messages: [
        { seq: 1, roomId: "dm-lead", by: ME, at: 0, text: "帮忙查一下", kind: "text" },
        {
          seq: 2,
          roomId: "dm-lead",
          by: "lead",
          at: 0,
          text: "交给开发助手",
          kind: "dispatch",
          replyTo: 1,
          task,
        },
        {
          seq: 3,
          roomId: "dm-lead",
          by: "dev",
          at: 0,
          text: "查完了，一切正常。",
          kind: "answer",
          thread: 2,
          replyTo: 2,
          task,
        },
        {
          seq: 4,
          roomId: "dm-lead",
          by: "lead",
          at: 0,
          text: "查完了，一切正常。",
          kind: "report",
          replyTo: 1,
          task,
        },
      ],
      now: 0,
    };

    expect(spaceTasks(space)).toEqual([{ task, recordSeq: 2 }]);
  });

  it("includes tasks dispatched inside a shared topic and roots them at the topic recordSeq", () => {
    const devTask: MxTask = {
      id: "t-dev",
      title: "制作一个网页",
      brief: "写网页",
      requesterId: "lead",
      doerId: "dev",
      roomId: "general",
      status: "done",
      startedAt: 100,
      recordSeq: 10,
      threadId: "bot:task:dev",
      sessionTitle: "制作一个网页",
    };
    const reviewTask: MxTask = {
      id: "t-review",
      title: "审阅网页代码",
      brief: "审阅代码",
      requesterId: "lead",
      doerId: "research",
      roomId: "general",
      status: "done",
      startedAt: 200,
      recordSeq: 10,
      threadId: "bot:task:review",
      sessionTitle: "审阅网页代码",
    };
    const space: MxSpace = {
      assistants: [],
      rooms: [
        {
          id: "general",
          kind: "channel",
          title: "大厅",
          members: [ME, "lead", "dev", "research"],
          lastAt: 0,
          unread: 0,
        },
      ],
      messages: [
        { seq: 10, roomId: "general", by: "lead", at: 90, text: "先制作再审阅", kind: "answer" },
        {
          seq: 11,
          roomId: "general",
          by: "lead",
          at: 100,
          text: "交给开发助手",
          kind: "dispatch",
          thread: 10,
          task: devTask,
        },
        {
          seq: 12,
          roomId: "general",
          by: "dev",
          at: 150,
          text: "网页写好了",
          kind: "answer",
          thread: 10,
          task: devTask,
        },
        {
          seq: 13,
          roomId: "general",
          by: "lead",
          at: 200,
          text: "交给调研助手",
          kind: "dispatch",
          thread: 10,
          task: reviewTask,
        },
        {
          seq: 14,
          roomId: "general",
          by: "research",
          at: 250,
          text: "审阅完成",
          kind: "answer",
          thread: 10,
          task: reviewTask,
        },
      ],
      now: 300,
    };

    expect(spaceTasks(space)).toEqual([
      { task: reviewTask, recordSeq: 10 },
      { task: devTask, recordSeq: 10 },
    ]);
  });
});

describe("roomLatestSeq", () => {
  it("includes thread replies newer than the latest top-level message in the room", () => {
    const space: MxSpace = {
      assistants: [],
      rooms: [
        { id: "c-1", kind: "channel", title: "哈哈", members: [ME, "lead"], lastAt: 0, unread: 1 },
      ],
      messages: [
        { seq: 10, roomId: "c-1", by: ME, at: 0, text: "@主管 你好", kind: "text" },
        { seq: 11, roomId: "c-1", by: "lead", at: 0, text: "你好！", kind: "text" },
        { seq: 12, roomId: "c-1", by: "lead", at: 0, text: "补充回复", kind: "text", thread: 11 },
        { seq: 99, roomId: "c-2", by: "lead", at: 0, text: "其他频道", kind: "text" },
      ],
      now: 0,
    };

    expect(roomLatestSeq(space, "c-1")).toBe(12);
    expect(roomLatestSeq(space, "c-empty")).toBe(0);
  });
});

describe("resolveTaskModelDisplay", () => {
  it("resolves provider displayName and model shortName/name, falling back to raw ids", () => {
    const providers = [
      {
        instanceId: "claudeAgent",
        displayName: "Claude",
        models: [
          {
            slug: "claude-opus-4-6",
            name: "Claude Opus 4.6",
            shortName: "Opus 4.6",
            isCustom: false,
            capabilities: null,
          },
        ],
      },
    ] as unknown as ReadonlyArray<ServerProvider>;

    expect(
      resolveTaskModelDisplay({ instanceId: "claudeAgent", model: "claude-opus-4-6" }, providers),
    ).toMatchObject({
      providerLabel: "Claude",
      modelLabel: "Claude Opus 4.6",
      shortModelLabel: "Opus 4.6",
      fullLabel: "Claude / Claude Opus 4.6",
      rawLabel: "claudeAgent/claude-opus-4-6",
    });

    expect(
      resolveTaskModelDisplay({ instanceId: "custom", model: "foo" }, providers),
    ).toMatchObject({
      provider: undefined,
      providerLabel: "custom",
      modelLabel: "foo",
      shortModelLabel: "foo",
      fullLabel: "custom / foo",
      rawLabel: "custom/foo",
    });
  });
});

describe("projectRoomMainFlow", () => {
  it("returns an empty projection when the room has no task pipeline", () => {
    const space: MxSpace = {
      assistants: [],
      rooms: [
        { id: "c-1", kind: "channel", title: "大厅", members: [ME, "lead"], lastAt: 0, unread: 0 },
      ],
      messages: [{ seq: 1, roomId: "c-1", by: ME, at: 0, text: "普通消息", kind: "text" }],
      now: 0,
    };
    const room = space.rooms[0]!;

    expect(projectRoomMainFlow(space, room)).toEqual({
      messages: space.messages,
      flowsByAnchorSeq: new Map(),
      foldedToAnchorSeq: new Map(),
    });
    expect(pipelineStepsForTopic(space, room, 1)).toEqual([]);
  });
});

describe("quoteChainRootSeq / quoteChainMessages", () => {
  it("traces to the earliest root and collects the full branching main-flow quote chain", () => {
    const space: MxSpace = {
      assistants: [],
      rooms: [
        { id: "c-1", kind: "channel", title: "大厅", members: [ME, "lead"], lastAt: 0, unread: 0 },
      ],
      messages: [
        { seq: 1, roomId: "c-1", by: ME, at: 1, text: "创建 handoff-live-test.txt", kind: "text" },
        {
          seq: 2,
          roomId: "c-1",
          by: "lead",
          at: 2,
          text: "开发助手先创建",
          kind: "answer",
          replyTo: 1,
        },
        {
          seq: 3,
          roomId: "c-1",
          by: "lead",
          at: 3,
          text: "已创建并读回核对",
          kind: "report",
          replyTo: 1,
        },
        {
          seq: 4,
          roomId: "c-1",
          by: "lead",
          at: 4,
          text: "开发阶段已完成",
          kind: "answer",
          replyTo: 3,
        },
        { seq: 5, roomId: "c-1", by: ME, at: 5, text: "不相关的另一条", kind: "text" },
        { seq: 6, roomId: "c-1", by: ME, at: 6, text: "话题里的回复", kind: "text", thread: 1 },
      ],
      now: 10,
    };

    expect(quoteChainRootSeq(space, "c-1", 4)).toBe(1);
    expect(quoteChainRootSeq(space, "c-1", 3)).toBe(1);
    expect(quoteChainRootSeq(space, "c-1", 1)).toBe(1);
    expect(quoteChainMessages(space, "c-1", 1).map((m) => m.seq)).toEqual([1, 2, 3, 4]);
    expect(quoteChainMessages(space, "c-1", 5).map((m) => m.seq)).toEqual([5]);
  });
});
