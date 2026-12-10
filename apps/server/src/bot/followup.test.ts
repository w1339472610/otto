import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import type { BotAssistant, BotTask } from "@t3tools/contracts";
import {
  blankMarkdownCodeAndQuotes,
  findReplyMentionTargets,
  formatRequesterWakeText,
  isSilentWakeReply,
  MAX_FOLLOW_UP_DEPTH,
} from "./followup.ts";

const makeAssistant = (id: string, name: string, canDispatch = false): BotAssistant => ({
  id,
  name,
  job: name,
  tagline: name,
  canDispatch,
  workspaceRoot: "/tmp/ws",
  modelSelection: null,
  runtimeMode: "full-access",
});

const makeTask = (overrides: Partial<BotTask> = {}): BotTask => ({
  id: "t-12345678",
  title: "实现登录接口",
  brief: "补全 OAuth 登录逻辑",
  requesterId: "lead",
  doerId: "dev",
  channelId: "eng",
  requestSeq: 1,
  recordSeq: 2,
  threadId: "bot:task:t-12345678",
  projectId: "proj-1",
  status: "done",
  createdAt: "2026-12-09T12:00:00.000Z",
  ...overrides,
});

describe("followup helpers", () => {
  it("recognizes [silent] wake replies case-insensitively", () => {
    expect(isSilentWakeReply("[silent]")).toBe(true);
    expect(isSilentWakeReply("  [SILENT]\n")).toBe(true);
    expect(isSilentWakeReply("[silent] 正在等待")).toBe(false);
  });

  it("blanks @mentions inside fenced code blocks, inline code, and blockquotes", () => {
    const text = [
      "请 @测试助手 帮忙回归。",
      "> 引用：@开发助手 之前说过",
      "示例 `@产品助手` 忽略。",
      "```ts",
      "// @运维助手 这里也不该触发",
      "```",
    ].join("\n");
    const masked = blankMarkdownCodeAndQuotes(text);
    expect(masked).toContain("@测试助手");
    expect(masked).not.toContain("@开发助手");
    expect(masked).not.toContain("@产品助手");
    expect(masked).not.toContain("@运维助手");
  });

  it("finds ordered mention targets excluding speaker and already-dispatched assistants", () => {
    const lead = makeAssistant("lead", "主管", true);
    const dev = makeAssistant("dev", "开发助手");
    const qa = makeAssistant("qa", "测试助手");
    const text = "先请 @测试助手 看一下，如果不行再找 @开发助手；` @主管 ` 忽略。";
    const targets = findReplyMentionTargets(text, [lead, dev, qa], "lead", new Set(["dev"]));
    expect(targets.map((item) => item.id)).toEqual(["qa"]);
  });

  it("formats coalesced wake-up text with active siblings and depth limit notice", () => {
    const devTask = makeTask();
    const docTask = makeTask({
      id: "t-22222222",
      title: "更新文档",
      doerId: "doc",
      status: "running",
    });
    const normalWake = formatRequesterWakeText({
      settled: [
        { task: devTask, doerName: "开发助手", outcome: "done", excerpt: "已完成登录逻辑" },
      ],
      activeSiblings: [{ task: docTask, doerName: "文档助手" }],
      nextDepth: 1,
    });
    expect(normalWake).toContain("开发助手");
    expect(normalWake).toContain("已完成登录逻辑");
    expect(normalWake).toContain("更新文档");
    expect(normalWake).toContain("chat_start_task");
    expect(normalWake).toContain("[silent]");

    const cappedWake = formatRequesterWakeText({
      settled: [{ task: devTask, doerName: "开发助手", outcome: "done", excerpt: "已完成" }],
      activeSiblings: [],
      nextDepth: MAX_FOLLOW_UP_DEPTH,
    });
    expect(cappedWake).toContain(`最大深度上限（${MAX_FOLLOW_UP_DEPTH} 轮）`);
    expect(cappedWake).toContain("不要继续自动派发新任务");
  });
});
