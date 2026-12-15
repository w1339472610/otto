import {
  EventId,
  MessageId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2TurnItem,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  applyDomainEvent,
  createLiveProgress,
  extractFinalProcess,
  resetProgressForSegment,
  snapshotProcess,
  snapshotTrail,
} from "./liveProgress.ts";

const THREAD_ID = ThreadId.make("thread-1");
const RUN_ID = RunId.make("run-1");
const NOW = DateTime.makeUnsafe("2026-12-14T14:00:00.000Z");

function baseItem(id: string, ordinal: number) {
  return {
    id: TurnItemId.make(id),
    threadId: THREAD_ID,
    runId: RUN_ID,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal,
    status: "completed" as const,
    title: null,
    startedAt: NOW,
    completedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function wrapTurnItemEvent(item: OrchestrationV2TurnItem): OrchestrationV2DomainEvent {
  return {
    id: EventId.make(`evt-${item.id}-${item.ordinal}`),
    threadId: THREAD_ID,
    runId: RUN_ID,
    occurredAt: NOW,
    type: "turn-item.updated",
    payload: item,
  };
}

describe("liveProgress process tracking", () => {
  it("tracks chronological steps, reasoning, and streaming intermediate messages and resets on steer", () => {
    const progress = createLiveProgress(RUN_ID);

    const readItem: OrchestrationV2TurnItem = {
      ...baseItem("item-1", 1),
      type: "dynamic_tool",
      toolName: "read_file",
      title: "docs/practice.md",
      input: null,
      status: "completed",
    };
    const thoughtItem: OrchestrationV2TurnItem = {
      ...baseItem("item-2", 2),
      type: "reasoning",
      text: "First line\nChecking full-stack workflow",
      streaming: true,
      status: "running",
    };
    const msgItem: OrchestrationV2TurnItem = {
      ...baseItem("item-3", 3),
      type: "assistant_message",
      messageId: MessageId.make("msg-1"),
      text: "已梳理完仓库结构，准备重写教学版。",
      streaming: true,
      status: "running",
    };

    expect(applyDomainEvent(progress, wrapTurnItemEvent(readItem)).changed).toBe(true);
    expect(applyDomainEvent(progress, wrapTurnItemEvent(thoughtItem)).changed).toBe(true);
    expect(applyDomainEvent(progress, wrapTurnItemEvent(msgItem)).changed).toBe(true);

    expect(snapshotProcess(progress)).toEqual([
      { kind: "step", step: { k: "read", target: "docs/practice.md" } },
      { kind: "thought", text: "Checking full-stack workflow", active: true },
      { kind: "message", text: "已梳理完仓库结构，准备重写教学版。", streaming: true },
    ]);

    resetProgressForSegment(progress);
    expect(snapshotProcess(progress)).toEqual([]);
    expect(snapshotTrail(progress)).toEqual([]);
  });

  it("extracts final process excluding the final conclusion assistant message after the last tool", () => {
    const items: OrchestrationV2TurnItem[] = [
      {
        ...baseItem("i-1", 1),
        type: "reasoning",
        text: "Inspecting docs",
        streaming: false,
        status: "completed",
      },
      {
        ...baseItem("i-2", 2),
        type: "command_execution",
        input: "git status",
        status: "completed",
      },
      {
        ...baseItem("i-3", 3),
        type: "assistant_message",
        messageId: MessageId.make("m-1"),
        text: "已完成目录梳理，接下来改文档。",
        streaming: false,
        status: "completed",
      },
      {
        ...baseItem("i-4", 4),
        type: "file_change",
        fileName: "docs/practice.md",
        status: "completed",
      },
      {
        ...baseItem("i-5", 5),
        type: "assistant_message",
        messageId: MessageId.make("m-2"),
        text: "最终结论：已重写 docs/practice.md。",
        streaming: false,
        status: "completed",
      },
    ];

    expect(extractFinalProcess(items)).toEqual([
      { kind: "thought", text: "Inspecting docs" },
      { kind: "step", step: { k: "git" } },
      { kind: "message", text: "已完成目录梳理，接下来改文档。" },
      { kind: "step", step: { k: "edit", target: "docs/practice.md" } },
    ]);
  });
});
