// @effect-diagnostics nodeBuiltinImport:off -- Tests macOS cold-swap interception on MacUpdater.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { autoUpdater } from "electron-updater";
import { vi } from "vite-plus/test";

const quitSpy = vi.fn();

vi.hoisted(() => {
  const NodeModule = process.getBuiltinModule("node:module");
  const NodeEvents = process.getBuiltinModule("node:events");
  const require = NodeModule.createRequire(import.meta.url);
  const electronPath = NodeModule.createRequire(require.resolve("electron-updater")).resolve(
    "electron",
  );
  const electronModule = new NodeModule.Module(electronPath);
  electronModule.filename = electronPath;
  electronModule.loaded = true;
  const nativeUpdater = new NodeEvents.EventEmitter();
  Object.assign(nativeUpdater, {
    setFeedURL: () => {
      throw new Error("Squirrel.Mac should not be called on unsigned macOS builds");
    },
    checkForUpdates: () => {
      throw new Error("Squirrel.Mac checkForUpdates should not be called");
    },
    quitAndInstall: () => {
      throw new Error("Squirrel.Mac quitAndInstall should not be called");
    },
  });
  electronModule.exports = {
    app: {
      getVersion: () => "0.1.13",
      getName: () => "Trima (Beta)",
      isPackaged: true,
      quit: () => undefined,
      once: () => undefined,
    },
    autoUpdater: nativeUpdater,
  };
  require.cache[electronPath] = electronModule;
});

import * as ElectronUpdater from "./ElectronUpdater.ts";

describe.skipIf(HostProcess.Platform.defaultValue() !== "darwin")(
  "ElectronUpdater macOS unsigned cold-swap",
  () => {
    it.live(
      "bypasses Squirrel.Mac on downloadUpdate and spawns the detached cold-swap helper on quitAndInstall",
      () =>
        Effect.gen(function* () {
          const tempRoot = NodeFS.mkdtempSync(
            NodePath.join(NodeOS.tmpdir(), "trima-mac-updater-test-"),
          );
          const appsDir = NodePath.join(tempRoot, "Applications");
          const currentApp = NodePath.join(appsDir, "Trima (Beta).app");
          const currentExec = NodePath.join(currentApp, "Contents", "MacOS", "Trima (Beta)");
          NodeFS.mkdirSync(NodePath.dirname(currentExec), { recursive: true });
          NodeFS.writeFileSync(currentExec, "#!/bin/sh\n");

          // Build a real macOS zip archive containing a valid staged .app bundle.
          const zipSrcDir = NodePath.join(tempRoot, "zip-src");
          const stagedApp = NodePath.join(zipSrcDir, "Trima (Beta).app");
          NodeFS.mkdirSync(NodePath.join(stagedApp, "Contents", "MacOS"), { recursive: true });
          NodeFS.mkdirSync(NodePath.join(stagedApp, "Contents", "Resources"), { recursive: true });
          NodeFS.writeFileSync(
            NodePath.join(stagedApp, "Contents", "Info.plist"),
            "<plist>0.1.14</plist>",
          );
          NodeFS.writeFileSync(
            NodePath.join(stagedApp, "Contents", "Resources", "app.asar"),
            "0.1.14",
          );
          NodeFS.writeFileSync(
            NodePath.join(stagedApp, "Contents", "MacOS", "Trima (Beta)"),
            "#!/bin/sh\n",
          );
          const zipPath = NodePath.join(tempRoot, "Trima-0.1.14-arm64.zip");
          NodeChildProcess.execFileSync("/usr/bin/ditto", [
            "-c",
            "-k",
            "--keepParent",
            stagedApp,
            zipPath,
          ]);

          // Ensure MacColdSwapHelper.cjs exists in dist-electron for the test.
          const distElectronDir = NodePath.resolve(import.meta.dirname, "../../dist-electron");
          const helperPath = NodePath.join(distElectronDir, "MacColdSwapHelper.cjs");
          const createdHelperStub = !NodeFS.existsSync(helperPath);
          if (createdHelperStub) {
            NodeFS.mkdirSync(distElectronDir, { recursive: true });
            NodeFS.writeFileSync(helperPath, "module.exports = {};\n");
          }

          const originalExecPath = process.execPath;
          const spawnedCalls: Array<{
            readonly command: string;
            readonly args: ReadonlyArray<string>;
            readonly options: NodeChildProcess.SpawnOptions;
          }> = [];

          const childProcessCjs = NodeModule.createRequire(import.meta.url)(
            "node:child_process",
          ) as {
            spawn: typeof NodeChildProcess.spawn;
          };
          const realSpawn = childProcessCjs.spawn;

          yield* Effect.acquireRelease(
            Effect.sync(() => {
              vi.stubEnv("T3CODE_MAC_COLD_SWAP", "1");
              Object.defineProperty(process, "execPath", {
                value: currentExec,
                configurable: true,
              });
              quitSpy.mockReset();
              Object.assign(autoUpdater as unknown as { app: { quit: () => void } }, {
                app: { quit: quitSpy },
              });
              childProcessCjs.spawn = ((
                command: string,
                args: ReadonlyArray<string> = [],
                options: NodeChildProcess.SpawnOptions = {},
              ) => {
                if (command === "/usr/bin/ditto") {
                  return realSpawn(command, args, options);
                }
                spawnedCalls.push({ command, args, options });
                return { unref: vi.fn() } as unknown as NodeChildProcess.ChildProcess;
              }) as typeof NodeChildProcess.spawn;
              NodeModule.syncBuiltinESMExports();
            }),
            () =>
              Effect.sync(() => {
                vi.unstubAllEnvs();
                Object.defineProperty(process, "execPath", {
                  value: originalExecPath,
                  configurable: true,
                });
                childProcessCjs.spawn = realSpawn;
                NodeModule.syncBuiltinESMExports();
                if (createdHelperStub) {
                  NodeFS.rmSync(helperPath, { force: true });
                }
                NodeFS.rmSync(tempRoot, { recursive: true, force: true });
              }),
          );

          const macUpdater = autoUpdater as unknown as {
            downloadUpdate: () => Promise<Array<string>>;
            updateDownloaded: (
              zipInfo: unknown,
              event: { downloadedFile: string },
            ) => Promise<Array<string>>;
          };
          const downloadedEvents: Array<unknown> = [];
          autoUpdater.once("update-downloaded", (info) => downloadedEvents.push(info));

          // Simulate MacUpdater.downloadUpdate invoking updateDownloaded after downloading & verifying sha512.
          const originalDownloadUpdate = macUpdater.downloadUpdate;
          macUpdater.downloadUpdate = async () =>
            macUpdater.updateDownloaded({}, { downloadedFile: zipPath });

          try {
            const electronUpdater = yield* ElectronUpdater.ElectronUpdater;
            yield* electronUpdater.downloadUpdate;
            assert.equal(downloadedEvents.length, 1);

            yield* electronUpdater.quitAndInstall({ isSilent: true, isForceRunAfter: true });

            assert.equal(quitSpy.mock.calls.length, 1);
            assert.equal(spawnedCalls.length, 1);
            const spawned = spawnedCalls[0]!;
            assert.equal(spawned.command, currentExec);
            assert.equal(spawned.args[1], "--job");
            assert.equal(spawned.options.detached, true);
            assert.equal(spawned.options.env?.ELECTRON_RUN_AS_NODE, "1");

            const job = JSON.parse(NodeFS.readFileSync(spawned.args[2]!, "utf8")) as {
              targetAppPath: string;
              stagedAppPath: string;
              stageRoot: string;
              relaunch: boolean;
            };
            assert.equal(job.targetAppPath, currentApp);
            assert.equal(job.relaunch, true);
            assert.isTrue(NodeFS.existsSync(job.stagedAppPath));
            NodeFS.rmSync(job.stageRoot, { recursive: true, force: true });
          } finally {
            macUpdater.downloadUpdate = originalDownloadUpdate;
          }
        }).pipe(Effect.provide(ElectronUpdater.layer)),
    );
  },
);
