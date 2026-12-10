import { DEFAULT_CLIENT_SETTINGS, type BotSnapshot, type ClientSettings } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildAgentDockProjection,
  clampAgentDockScale,
  clampAgentDockVerticalRatio,
  detectNewCompletedNotices,
} from "./agentDockModel";

function makeSnapshot(overrides?: Partial<BotSnapshot>): BotSnapshot {
  return {
    seq: 10,
    assistants: [
      {
        id: "lead",
        name: "Mira",
        tagline: "Team lead",
        job: "Coordinate work",
        canDispatch: true,
        workspaceRoot: "",
        modelSelection: null,
        runtimeMode: "full-access",
      },
      {
        id: "dev",
        name: "Dev",
        tagline: "Engineer",
        job: "Write code",
        canDispatch: false,
        workspaceRoot: "",
        modelSelection: null,
        runtimeMode: "full-access",
      },
    ],
    channels: [
      {
        id: "dm-lead",
        name: "Mira",
        kind: "dm",
        assistantId: "lead",
        readSeq: 1,
        createdAt: "2026-12-06T00:00:00.000Z",
      },
      {
        id: "dm-dev",
        name: "Dev",
        kind: "dm",
        assistantId: "dev",
        readSeq: 0,
        createdAt: "2026-12-06T00:00:00.000Z",
      },
    ],
    messages: [
      {
        seq: 1,
        channelId: "dm-lead",
        by: "user",
        text: "Hi",
        mentions: [],
        createdAt: "2026-12-06T00:00:01.000Z",
      },
      {
        seq: 2,
        channelId: "dm-lead",
        by: "lead",
        text: "Hello!",
        mentions: [],
        createdAt: "2026-12-06T00:00:02.000Z",
      },
      {
        seq: 3,
        channelId: "dm-dev",
        by: "dev",
        text: "Should I deploy?",
        mentions: [],
        card: {
          kind: "answer",
          state: "working",
          notes: [],
          waiting: true,
        },
        createdAt: "2026-12-06T00:00:03.000Z",
      },
    ],
    tasks: [],
    inbox: [],
    bindings: [],
    ...overrides,
  };
}

describe("agentDockModel clamps", () => {
  it("clamps dock scale within [0.75, 1.5]", () => {
    expect(clampAgentDockScale(0.2)).toBe(0.75);
    expect(clampAgentDockScale(2.5)).toBe(1.5);
    expect(clampAgentDockScale(1.15)).toBe(1.15);
  });

  it("clamps vertical ratio within [0.08, 0.92]", () => {
    expect(clampAgentDockVerticalRatio(-1)).toBe(0.08);
    expect(clampAgentDockVerticalRatio(1.5)).toBe(0.92);
    expect(clampAgentDockVerticalRatio(0.42)).toBe(0.42);
  });
});

describe("buildAgentDockProjection", () => {
  it("projects pinned assistants per environment with unread counts", () => {
    const settings: ClientSettings = {
      ...DEFAULT_CLIENT_SETTINGS,
      agentDockEnabled: true,
      agentDockPinnedAssistantsByEnvironment: { "env-1": ["lead"] },
      agentDockShowAgentsWithNewMessages: false,
    };

    const projection = buildAgentDockProjection({
      environmentId: "env-1",
      settings,
      snapshot: makeSnapshot(),
      completedNotices: [],
      theme: "dark",
    });

    expect(projection.items).toHaveLength(1);
    expect(projection.items[0]?.id).toBe("lead");
    expect(projection.items[0]?.pinned).toBe(true);
    expect(projection.items[0]?.unreadCount).toBe(1);
    expect(projection.hasWaiting).toBe(true);
  });

  it("includes unpinned agents with unread or waiting state when showAgentsWithNewMessages is enabled", () => {
    const settings: ClientSettings = {
      ...DEFAULT_CLIENT_SETTINGS,
      agentDockEnabled: true,
      agentDockPinnedAssistantsByEnvironment: { "env-1": ["lead"] },
      agentDockShowAgentsWithNewMessages: true,
    };

    const projection = buildAgentDockProjection({
      environmentId: "env-1",
      settings,
      snapshot: makeSnapshot(),
      completedNotices: [],
      theme: "dark",
    });

    expect(projection.items.map((item) => item.id)).toEqual(["lead", "dev"]);
    expect(projection.items[1]?.pinned).toBe(false);
    expect(projection.items[1]?.waiting).toBe(true);
    expect(projection.items[1]?.unreadCount).toBe(1);
  });
});

describe("detectNewCompletedNotices", () => {
  it("detects tasks transitioning to done and avoids duplicates when inbox also records them", () => {
    const previous = makeSnapshot({
      tasks: [
        {
          id: "t1",
          title: "Build Agent Dock",
          brief: "Implement dock",
          requesterId: "lead",
          doerId: "dev",
          channelId: "dm-dev",
          requestSeq: 1,
          recordSeq: 2,
          threadId: null,
          projectId: null,
          status: "running",
          createdAt: "2026-12-06T00:00:00.000Z",
        },
      ],
    });
    const current = makeSnapshot({
      tasks: [
        {
          id: "t1",
          title: "Build Agent Dock",
          brief: "Implement dock",
          requesterId: "lead",
          doerId: "dev",
          channelId: "dm-dev",
          requestSeq: 1,
          recordSeq: 2,
          threadId: null,
          projectId: null,
          status: "done",
          result: "Done and verified.",
          createdAt: "2026-12-06T00:00:00.000Z",
          endedAt: "2026-12-06T00:05:00.000Z",
        },
      ],
      inbox: [
        {
          id: "in-1",
          taskId: "t1",
          title: "Build Agent Dock",
          excerpt: "Done and verified.",
          channelId: "dm-dev",
          state: "pending",
          createdAt: "2026-12-06T00:05:00.000Z",
        },
      ],
    });

    const notices = detectNewCompletedNotices({ previous, current });
    expect(notices).toHaveLength(1);
    expect(notices[0]?.id).toBe("inbox:in-1");
    expect(notices[0]?.assistantId).toBe("dev");
  });
});
