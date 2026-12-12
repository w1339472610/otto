import { NodeServices } from "@effect/platform-node";
import { it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { expect } from "vite-plus/test";

import { makeBotMemory } from "./memory.ts";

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
