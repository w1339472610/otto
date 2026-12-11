import { describe, expect, it } from "vite-plus/test";

import {
  buildChannelTimeline,
  collectConnectedTopicIds,
  timelineFilterActors,
} from "./channelTimeline";
import type { MxMessage, MxSpace, MxTask } from "./messengerModel";

const NOW = 1_770_000_000_000;

function makeTask(partial: Partial<MxTask> & { id: string; title: string }): MxTask {
  return {
    requesterId: "lead",
    doerId: "dev",
    roomId: "ch-1",
    status: "running",
    brief: "task brief",
    startedAt: NOW - 60_000,
    ...partial,
  };
}

function makeSpace(messages: MxMessage[]): MxSpace {
  return {
    now: NOW,
    assistants: [
      { id: "lead", name: "Mira", tagline: "", canDispatch: true, ink: "#9a74f7", shape: "orb" },
      {
        id: "dev",
        name: "Codex",
        tagline: "",
        canDispatch: false,
        ink: "#3b82f6",
        shape: "capsule",
      },
      {
        id: "qa",
        name: "Claude",
        tagline: "",
        canDispatch: false,
        ink: "#d97706",
        shape: "squircle",
      },
    ],
    rooms: [
      {
        id: "ch-1",
        kind: "channel",
        title: "v2.4 发版群",
        members: ["me", "lead", "dev", "qa"],
        lastAt: NOW,
        unread: 0,
      },
    ],
    messages,
  };
}

describe("buildChannelTimeline", () => {
  it("projects tasks, thread steps newest-first, statuses, and quote forks from older topics", () => {
    const payTask = makeTask({
      id: "t-pay",
      title: "支付回调幂等修复",
      doerId: "dev",
      status: "waiting",
      requestSeq: 10,
    });
    const reconcileTask = makeTask({
      id: "t-reconcile",
      title: "3 笔错账自动冲正",
      doerId: "lead",
      status: "running",
      requestSeq: 20,
    });
    const authTask = makeTask({
      id: "t-auth",
      title: "登录态刷新 401 修复",
      doerId: "dev",
      status: "done",
      archived: true,
      requestSeq: 1,
      result: "已改成单飞锁并通过压测",
    });

    const space = makeSpace([
      { seq: 1, roomId: "ch-1", by: "me", at: NOW - 300_000, text: "查一下 401", kind: "text" },
      {
        seq: 2,
        roomId: "ch-1",
        by: "lead",
        at: NOW - 290_000,
        text: "交给 Codex",
        kind: "dispatch",
        task: authTask,
      },
      {
        seq: 3,
        roomId: "ch-1",
        by: "dev",
        at: NOW - 200_000,
        text: "压测通过",
        kind: "answer",
        thread: 2,
        state: "done",
      },
      {
        seq: 10,
        roomId: "ch-1",
        by: "me",
        at: NOW - 120_000,
        text: "查支付回调重复入账",
        kind: "text",
      },
      {
        seq: 11,
        roomId: "ch-1",
        by: "lead",
        at: NOW - 115_000,
        text: "交给 Codex 查支付回调",
        kind: "dispatch",
        task: payTask,
      },
      {
        seq: 15,
        roomId: "ch-1",
        by: "dev",
        at: NOW - 90_000,
        text: "发现 3 笔错账，等你拍板灰度策略",
        kind: "report",
        task: payTask,
        waiting: true,
      },
      {
        seq: 20,
        roomId: "ch-1",
        by: "me",
        at: NOW - 60_000,
        text: "基于这 3 笔错账做自动冲正",
        kind: "text",
        replyTo: 15,
      },
      {
        seq: 21,
        roomId: "ch-1",
        by: "lead",
        at: NOW - 55_000,
        text: "拉话题写冲正脚本",
        kind: "dispatch",
        task: reconcileTask,
      },
      {
        seq: 22,
        roomId: "ch-1",
        by: "qa",
        at: NOW - 30_000,
        text: "正在核对 3 笔订单流水",
        kind: "answer",
        thread: 21,
        state: "working",
      },
    ]);

    const topics = buildChannelTimeline(space, "ch-1");
    expect(topics.map((t) => t.id)).toEqual(["task:t-reconcile", "task:t-pay", "task:t-auth"]);

    const [reconcile, pay, auth] = topics;
    expect(reconcile?.status).toBe("progress");
    expect(reconcile?.quotedFromTopicId).toBe("task:t-pay");
    expect(reconcile?.quotedSeq).toBe(15);
    expect(reconcile?.quotedLabel).toContain("#15");
    expect(reconcile?.steps.map((s) => s.seq)).toEqual([22, 21, 20]);
    expect(reconcile?.actors).toEqual(["lead", "qa", "me"]);

    expect(pay?.status).toBe("waiting");
    expect(pay?.steps.map((s) => s.seq)).toEqual([15, 11, 10]);

    expect(auth?.status).toBe("done");
    expect(auth?.isArchived).toBe(true);
    expect(auth?.summary).toContain("单飞锁");

    expect(timelineFilterActors(topics)).toEqual(["lead", "qa", "dev"]);
  });

  it("includes non-task threaded discussions and links parentTaskId fallback", () => {
    const parentTask = makeTask({ id: "t-parent", title: "发版准备", status: "running" });
    const childTask = makeTask({
      id: "t-child",
      title: "补齐灰度名单",
      parentTaskId: "t-parent",
      doerId: "qa",
      status: "running",
    });

    const space = makeSpace([
      {
        seq: 5,
        roomId: "ch-1",
        by: "me",
        at: NOW - 500_000,
        text: "讨论一下发布节奏",
        kind: "text",
      },
      {
        seq: 6,
        roomId: "ch-1",
        by: "lead",
        at: NOW - 490_000,
        text: "建议周四晚发",
        kind: "answer",
        thread: 5,
        state: "done",
      },
      {
        seq: 10,
        roomId: "ch-1",
        by: "lead",
        at: NOW - 200_000,
        text: "发版准备",
        kind: "dispatch",
        task: parentTask,
      },
      {
        seq: 12,
        roomId: "ch-1",
        by: "lead",
        at: NOW - 100_000,
        text: "补齐灰度名单",
        kind: "dispatch",
        task: childTask,
      },
    ]);

    const topics = buildChannelTimeline(space, "ch-1");
    expect(topics.map((t) => t.id)).toEqual(["task:t-child", "task:t-parent", "thread:5"]);
    expect(topics[0]?.quotedFromTopicId).toBe("task:t-parent");
    expect(topics[2]?.status).toBe("done");
    expect(topics[2]?.steps.map((s) => s.seq)).toEqual([6, 5]);
    expect([...collectConnectedTopicIds(topics, "task:t-child")]).toEqual([
      "task:t-child",
      "task:t-parent",
    ]);
    expect([...collectConnectedTopicIds(topics, "thread:5")]).toEqual(["thread:5"]);
  });
});
