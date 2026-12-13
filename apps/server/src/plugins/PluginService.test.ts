// @effect-diagnostics nodeBuiltinImport:off -- Uses node:fs/promises and node:os for isolated temp stateDir in tests.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ServerConfig } from "../config.ts";
import { ProcessRunner } from "../processRunner.ts";
import * as PluginService from "./PluginService.ts";

function runWithTestPluginService<A, E>(
  run: (service: PluginService.PluginServiceShape) => Effect.Effect<A, E>,
) {
  return Effect.acquireUseRelease(
    Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "trima-plugins-test-"))),
    (tempDir) => {
      const testLayer = PluginService.layer.pipe(
        Layer.provide(
          Layer.mergeAll(ServerConfig.layerTest(tempDir, tempDir), Layer.mock(ProcessRunner)({})),
        ),
        Layer.provide(NodeServices.layer),
      );
      return Effect.gen(function* () {
        const service = yield* PluginService.PluginService;
        return yield* run(service);
      }).pipe(Effect.scoped, Effect.provide(testLayer));
    },
    (tempDir) => Effect.promise(() => NodeFSP.rm(tempDir, { recursive: true, force: true })),
  );
}

describe("PluginService", () => {
  it.effect("lists bundled plugins and executes quick-notes declarative UI & actions", () =>
    runWithTestPluginService((service) =>
      Effect.gen(function* () {
        const listed = yield* service.list();
        expect(listed.plugins.map((p) => p.id).toSorted()).toEqual([
          "trima.quick-notes",
          "trima.workspace-overview",
        ]);

        const added = yield* service.invokeAction({
          pluginId: "trima.quick-notes",
          targetKind: "sidebarSection",
          targetId: "notes",
          actionId: "notes.add",
          payload: { value: "Ship plugin system" },
        });
        expect(added.ok).toBe(true);
        expect(added.snapshot?.badge).toBe(1);

        const pinned = yield* service.invokeAction({
          pluginId: "trima.quick-notes",
          targetKind: "sidebarSection",
          targetId: "notes",
          actionId: "notes.pinThread",
          payload: { threadId: "t-1", title: "Review PR #42" },
        });
        expect(pinned.snapshot?.badge).toBe(2);

        const snapshot = yield* service.getUiSnapshot({
          pluginId: "trima.quick-notes",
          targetKind: "sidebarSection",
          targetId: "notes",
        });
        expect(snapshot.badge).toBe(2);
      }),
    ),
  );

  it.effect("exposes and executes plugin agent tools and webhooks", () =>
    runWithTestPluginService((service) =>
      Effect.gen(function* () {
        const tools = yield* service.listAgentTools();
        expect(tools.map((t) => t.tool.name)).toContain("quick_notes_add");
        expect(tools.map((t) => t.tool.name)).toContain("quick_notes_list");

        const toolResult = yield* service.invokeAgentTool({
          pluginId: "trima.quick-notes",
          toolName: "quick_notes_add",
          args: { text: "Added by agent" },
        });
        expect((toolResult as { ok: boolean }).ok).toBe(true);

        const webhookRes = yield* service.handleWebhook({
          pluginId: "trima.quick-notes",
          path: "ingest",
          method: "POST",
          body: { text: "Added by webhook" },
        });
        expect(webhookRes.status).toBe(200);

        const listResult = (yield* service.invokeAgentTool({
          pluginId: "trima.quick-notes",
          toolName: "quick_notes_list",
          args: {},
        })) as { notes: Array<{ text: string }> };
        expect(listResult.notes.map((n) => n.text)).toEqual(["Added by webhook", "Added by agent"]);
      }),
    ),
  );

  it.effect("persists plugin settings and serves sandboxed HTML assets safely", () =>
    runWithTestPluginService((service) =>
      Effect.gen(function* () {
        const updated = yield* service.setSetting({
          pluginId: "trima.quick-notes",
          key: "placeholder",
          value: "Write a thought...",
        });
        expect(updated.values.placeholder).toBe("Write a thought...");

        const asset = yield* service.readAsset("trima.workspace-overview", "overview.html");
        expect(asset.contentType).toContain("text/html");
        expect(asset.csp).toContain("connect-src 'none'");

        const escaped = yield* service
          .readAsset("trima.workspace-overview", "../secret.txt")
          .pipe(Effect.flip);
        expect(escaped.reason).toBe("invalid-source");
      }),
    ),
  );

  it.effect(
    "runs an out-of-process server-worker plugin through consent, UI, hooks, and uninstall",
    () =>
      Effect.acquireUseRelease(
        Effect.promise(() =>
          NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "trima-worker-plugin-")),
        ),
        (pluginDir) =>
          Effect.gen(function* () {
            yield* Effect.promise(async () => {
              await NodeFSP.writeFile(
                NodePath.join(pluginDir, "trima-plugin.json"),
                JSON.stringify({
                  manifestVersion: 1,
                  id: "acme.demo-worker",
                  name: "Demo Worker",
                  version: "1.0.0",
                  execution: "server-worker",
                  main: "worker.mjs",
                  capabilities: ["storage:own"],
                  contributes: {
                    sidebarSections: [{ id: "main", title: "Demo", ui: "declarative" }],
                    hooks: [{ event: "turn.beforeSend", onError: "pass" }],
                  },
                }),
                "utf8",
              );
              await NodeFSP.writeFile(
                NodePath.join(pluginDir, "worker.mjs"),
                `export default {
                async renderUi({ host }) {
                  const count = (await host.storage.get("count")) ?? 0;
                  return { badge: count, nodes: [{ type: "text", text: "Count: " + count }] };
                },
                async invokeAction({ actionId, host }) {
                  if (actionId === "inc") {
                    const next = ((await host.storage.get("count")) ?? 0) + 1;
                    await host.storage.set("count", next);
                    return { ok: true, snapshot: { badge: next, nodes: [{ type: "text", text: "Count: " + next }] } };
                  }
                  return { ok: false };
                },
                async onHook({ payload }) {
                  if (payload.prompt === "BLOCK") {
                    return { allow: false, reason: "Blocked by demo worker" };
                  }
                  return { allow: true, transform: { tagged: true } };
                },
              };`,
                "utf8",
              );
            });

            return yield* runWithTestPluginService((service) =>
              Effect.gen(function* () {
                const installed = yield* service.install({ kind: "local", path: pluginDir });
                expect(installed.status).toBe("pending-consent");
                expect(installed.enabled).toBe(false);

                const blocked = yield* service
                  .getUiSnapshot({
                    pluginId: "acme.demo-worker",
                    targetKind: "sidebarSection",
                    targetId: "main",
                  })
                  .pipe(Effect.flip);
                expect(blocked.reason).toBe("consent-required");

                const approved = yield* service.consent({
                  pluginId: "acme.demo-worker",
                  capabilitiesDigest: installed.capabilitiesDigest,
                });
                expect(approved.status).toBe("enabled");
                expect(approved.enabled).toBe(true);

                const initial = yield* service.getUiSnapshot({
                  pluginId: "acme.demo-worker",
                  targetKind: "sidebarSection",
                  targetId: "main",
                });
                expect(initial.badge).toBe(0);

                const incremented = yield* service.invokeAction({
                  pluginId: "acme.demo-worker",
                  targetKind: "sidebarSection",
                  targetId: "main",
                  actionId: "inc",
                });
                expect(incremented.snapshot?.badge).toBe(1);

                const allowedHook = yield* service.runHook("turn.beforeSend", { prompt: "hello" });
                expect(allowedHook.allow).toBe(true);
                expect(allowedHook.payload.tagged).toBe(true);

                const deniedHook = yield* service.runHook("turn.beforeSend", { prompt: "BLOCK" });
                expect(deniedHook.allow).toBe(false);
                expect(deniedHook.reason).toBe("Blocked by demo worker");

                yield* service.uninstall({ pluginId: "acme.demo-worker" });
                const afterUninstall = yield* service.list();
                expect(afterUninstall.plugins.some((p) => p.id === "acme.demo-worker")).toBe(false);
              }),
            );
          }),
        (pluginDir) =>
          Effect.promise(() => NodeFSP.rm(pluginDir, { recursive: true, force: true })),
      ),
  );
});
