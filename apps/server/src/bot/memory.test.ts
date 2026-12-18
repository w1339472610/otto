import { NodeServices } from "@effect/platform-node";
import { it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { expect } from "vite-plus/test";

import {
  evaluateMemoryTidyNeed,
  makeBotMemory,
  parseBotMemoryFacts,
  watermarkToTidyStatus,
} from "./memory.ts";

it.effect("normalizes legacy files on read: headings and Done bookkeeping dropped", () => {
  return Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const platform = yield* HostProcess.Platform;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-memory-" });
      const memory = yield* makeBotMemory({ baseDir, fs, path, platform });
      const memoryDir = path.join(baseDir, "bot", "assistant-memory");
      yield* fs.makeDirectory(memoryDir, { recursive: true });
      const legacy = [
        "# 主管 笔记",
        "",
        "## Done",
        "",
        "- 12-13 派给开发助手：制作网页: 已完成。 · dm-lead#1",
        "",
        "## Lessons",
        "",
        "- 12-06 相关的后续调查优先追加到原任务话题。 · dm-lead#100",
        "",
        "## Background",
        "",
        "- 12-13 生日快乐网页任务已停。",
      ].join("\n");
      yield* fs.writeFileString(memory.fileOf("lead"), `${legacy}\n`);

      const notes = yield* memory.read("lead");
      expect(notes.raw).not.toContain("## ");
      expect(notes.raw).not.toContain("已完成");
      expect(notes.raw).toContain("# Memory");
      expect(notes.facts.map((fact) => fact.text)).toEqual([
        "12-06 相关的后续调查优先追加到原任务话题。 · dm-lead#100",
        "12-13 生日快乐网页任务已停。",
      ]);
      const onDisk = yield* fs.readFileString(memory.fileOf("lead"));
      expect(onDisk).toEqual(notes.raw);
    }),
  ).pipe(Effect.provide(NodeServices.layer));
});

it.effect("append and writeRaw keep the file normalized", () => {
  return Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const platform = yield* HostProcess.Platform;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-memory-" });
      const memory = yield* makeBotMemory({ baseDir, fs, path, platform });
      const memoryDir = path.join(baseDir, "bot", "assistant-memory");
      yield* fs.makeDirectory(memoryDir, { recursive: true });
      yield* fs.writeFileString(
        memory.fileOf("lead"),
        "# Memory\n\n## Done\n\n- 12-13 task done\n\n## Lessons\n\n- 12-06 old lesson\n",
      );

      const updated = yield* memory.append({
        assistantId: "lead",
        kind: "lesson",
        text: "新教训",
        dateIso: "2026-12-14T00:00:00.000Z",
        sourceRef: "dm-lead#9",
      });
      expect(updated.notes.raw).not.toContain("## Done");
      expect(updated.notes.raw).toContain("2026-12-14 Lesson: 新教训 · from: dm-lead#9");
      expect(updated.notes.facts.map((fact) => fact.text)).toEqual(["新教训", "12-06 old lesson"]);

      const written = yield* memory.writeRaw(
        "lead",
        "# Memory\n\n## Done\n\n- 12-13 task done\n\n## Lessons\n\n- 12-06 keep me\n",
      );
      expect(written.raw).not.toContain("## Done");
      expect(written.facts.map((fact) => fact.text)).toEqual(["12-06 keep me"]);
    }),
  ).pipe(Effect.provide(NodeServices.layer));
});

it.effect("ignores entries removed by the memory rewrite", () => {
  return Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const platform = yield* HostProcess.Platform;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-memory-" });
      const memory = yield* makeBotMemory({ baseDir, fs, path, platform });
      const memoryDir = path.join(baseDir, "bot", "assistant-memory");
      yield* fs.makeDirectory(memoryDir, { recursive: true });
      yield* fs.writeFileString(
        memory.historyFileOf("lead"),
        JSON.stringify([
          {
            id: "history:new",
            assistantId: "lead",
            kind: "add",
            summary: "新增一条记忆",
            at: "2026-12-13T00:00:00.000Z",
            previousRaw: "# Memory",
            nextRaw: "# Memory",
          },
          {
            id: "history:legacy-fix",
            assistantId: "lead",
            kind: "fix",
            summary: "修改一条经验",
            at: "2026-12-01T00:00:00.000Z",
            previousRaw: "# Memory",
            nextRaw: "# Memory",
          },
        ]),
      );

      const history = yield* memory.readHistory("lead");
      expect(history.map((entry) => entry.id)).toEqual(["history:new"]);
    }),
  ).pipe(Effect.provide(NodeServices.layer));
});

it("evaluates custom tidy schedule and threshold and converts watermarks to status", () => {
  const raw = Array.from({ length: 25 }, (_, i) => `- 2026-12-01 Fact: item ${i + 1}`).join("\n");
  const facts = parseBotMemoryFacts(raw);
  const nowMs = Date.UTC(2026, 11, 18, 10, 0, 0);

  expect(
    evaluateMemoryTidyNeed({
      memoryEnabled: true,
      raw,
      facts,
      watermark: undefined,
      nowMs,
      schedule: "off",
      threshold: 20,
    }),
  ).toEqual({ shouldTidy: false, reason: "schedule-off" });

  expect(
    evaluateMemoryTidyNeed({
      memoryEnabled: true,
      raw,
      facts,
      watermark: undefined,
      nowMs,
      schedule: "threshold",
      threshold: 20,
    }),
  ).toEqual({ shouldTidy: true, reason: "over-target" });

  expect(
    evaluateMemoryTidyNeed({
      memoryEnabled: true,
      raw,
      facts,
      watermark: { lastTidiedAt: nowMs - 25 * 60 * 60 * 1000, lastHash: "old" },
      nowMs,
      schedule: "daily",
      threshold: 60,
    }),
  ).toEqual({ shouldTidy: true, reason: "daily-due" });

  expect(
    evaluateMemoryTidyNeed({
      memoryEnabled: true,
      raw,
      facts,
      watermark: { lastTidiedAt: nowMs - 3 * 24 * 60 * 60 * 1000, lastHash: "old" },
      nowMs,
      schedule: "weekly",
      threshold: 60,
    }),
  ).toEqual({ shouldTidy: false, reason: "below-threshold" });

  expect(
    watermarkToTidyStatus({
      lastTidiedAt: nowMs,
      lastHash: "abc",
      runCount: 3,
      lastOutcome: "noop",
      lastArchivedCount: 0,
      lastTrigger: "schedule",
      lastModel: "codex · glm-flash",
      lastMessage: "无需删减",
    }),
  ).toEqual({
    runCount: 3,
    lastTidiedAt: nowMs,
    lastOutcome: "noop",
    lastArchivedCount: 0,
    lastTrigger: "schedule",
    lastModel: "codex · glm-flash",
    lastMessage: "无需删减",
  });
});
