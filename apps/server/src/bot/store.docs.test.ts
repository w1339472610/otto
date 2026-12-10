import { NodeServices } from "@effect/platform-node";
import { it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { IsoDateTime, type BotChannel } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { describe, expect } from "vite-plus/test";

import { makeBotStore } from "./store.ts";

describe("BotStore channel docs space", () => {
  it.effect(
    "lists per-channel markdown docs under bot/docs/<channelId>/ and ignores non-markdown or hidden files",
    () => {
      return Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const platform = yield* HostProcess.Platform;
          const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-docs-" });

          const channels: ReadonlyArray<BotChannel> = [
            {
              id: "ch-alpha",
              name: "Alpha",
              createdAt: IsoDateTime.make("2026-12-01T00:00:00.000Z"),
            },
            {
              id: "dm-dev",
              name: "Dev",
              kind: "dm",
              createdAt: IsoDateTime.make("2026-12-01T00:00:00.000Z"),
            },
          ];

          const alphaDocs = path.join(baseDir, "bot", "docs", "ch-alpha");
          const alphaSpecs = path.join(alphaDocs, "specs");
          const dmDocs = path.join(baseDir, "bot", "docs", "dm-dev");
          const memoryDir = path.join(baseDir, "bot", "assistant-memory");

          yield* fs.makeDirectory(alphaSpecs, { recursive: true });
          yield* fs.makeDirectory(dmDocs, { recursive: true });
          yield* fs.makeDirectory(memoryDir, { recursive: true });

          yield* fs.writeFileString(path.join(alphaDocs, "plan.md"), "# Plan\n");
          yield* fs.writeFileString(path.join(alphaSpecs, "api.md"), "# API\n");
          yield* fs.writeFileString(path.join(alphaDocs, ".hidden.md"), "hidden\n");
          yield* fs.writeFileString(path.join(alphaDocs, "script.ts"), "export {};\n");
          yield* fs.writeFileString(path.join(dmDocs, "notes.md"), "# DM Notes\n");
          yield* fs.writeFileString(path.join(memoryDir, "dev.md"), "# Internal Memory\n");

          const store = makeBotStore({ baseDir, fs, path, platform });
          const docs = yield* store.listChannelDocs(channels);

          yield* Effect.sync(() => {
            expect(
              docs.map((doc) => ({
                channelId: doc.channelId,
                name: doc.name,
                relativePath: doc.relativePath,
              })),
            ).toEqual(
              expect.arrayContaining([
                { channelId: "ch-alpha", name: "plan.md", relativePath: "plan.md" },
                { channelId: "ch-alpha", name: "api.md", relativePath: "specs/api.md" },
                { channelId: "dm-dev", name: "notes.md", relativePath: "notes.md" },
              ]),
            );
            expect(docs).toHaveLength(3);
          });
        }),
      ).pipe(Effect.provide(NodeServices.layer));
    },
  );
});
