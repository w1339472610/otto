import type { BotSnapshot } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { collectNewUserMentions } from "./SpaceMentionNotificationCoordinator";

function makeSnapshot(overrides: Partial<BotSnapshot> = {}): BotSnapshot {
  return {
    seq: 1,
    assistants: [
      {
        id: "lead",
        name: "主管",
        job: "协调",
        tagline: "负责推进",
        canDispatch: true,
        workspaceRoot: "/tmp/ws",
        modelSelection: null,
        runtimeMode: "full-access",
      },
    ],
    channels: [
      {
        id: "eng",
        name: "研发大厅",
        kind: "channel",
        readSeq: 1,
        createdAt: "2026-12-11T08:00:00.000Z",
      },
      {
        id: "dm-lead",
        name: "主管",
        kind: "dm",
        assistantId: "lead",
        readSeq: 0,
        createdAt: "2026-12-11T08:00:00.000Z",
      },
    ],
    messages: [
      {
        seq: 1,
        channelId: "eng",
        by: "lead",
        text: "@我 历史消息",
        mentions: ["user"],
        createdAt: "2026-12-11T08:01:00.000Z",
      },
    ],
    tasks: [],
    inbox: [],
    bindings: [],
    ...overrides,
  };
}

describe("collectNewUserMentions", () => {
  it("seeds initial snapshot without emitting notifications, then emits newly arrived unread @我 messages", () => {
    const seen = new Set<string>();
    const initial = makeSnapshot();

    expect(collectNewUserMentions(initial, seen, false)).toEqual([]);
    expect(seen.has("eng:1")).toBe(true);

    // Working card is skipped until done.
    const workingSnapshot = makeSnapshot({
      messages: [
        ...initial.messages,
        {
          seq: 2,
          channelId: "eng",
          by: "lead",
          text: "",
          mentions: [],
          card: { kind: "answer", state: "working", notes: [] },
          createdAt: "2026-12-11T08:02:00.000Z",
        },
      ],
    });
    expect(collectNewUserMentions(workingSnapshot, seen, true)).toEqual([]);

    // Card finishes mentioning user -> emits once.
    const doneSnapshot = makeSnapshot({
      messages: [
        ...initial.messages,
        {
          seq: 2,
          channelId: "eng",
          by: "lead",
          text: "@我 需要你审批部署",
          mentions: ["user"],
          card: { kind: "answer", state: "done", notes: [] },
          createdAt: "2026-12-11T08:02:10.000Z",
        },
        {
          seq: 3,
          channelId: "eng",
          by: "lead",
          text: "普通汇报不提醒",
          mentions: [],
          createdAt: "2026-12-11T08:02:20.000Z",
        },
      ],
    });
    const hits = collectNewUserMentions(doneSnapshot, seen, true);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.message.seq).toBe(2);
    expect(hits[0]?.channelName).toBe("研发大厅");
    expect(hits[0]?.speakerName).toBe("主管");
    expect(hits[0]?.isDm).toBe(false);

    // Re-observing the same snapshot does not emit again.
    expect(collectNewUserMentions(doneSnapshot, seen, true)).toEqual([]);
  });

  it("skips messages already marked read on the channel", () => {
    const seen = new Set<string>();
    const snap = makeSnapshot({
      channels: [
        {
          id: "eng",
          name: "研发大厅",
          kind: "channel",
          readSeq: 5,
          createdAt: "2026-12-11T08:00:00.000Z",
        },
      ],
      messages: [
        {
          seq: 5,
          channelId: "eng",
          by: "lead",
          text: "@我 已读",
          mentions: ["user"],
          createdAt: "2026-12-11T08:05:00.000Z",
        },
      ],
    });
    expect(collectNewUserMentions(snap, seen, true)).toEqual([]);
  });
});
