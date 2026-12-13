// @effect-diagnostics nodeBuiltinImport:off -- Tests standalone zero-dependency Node helper.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  cleanLaunchEnv,
  findExtractedAppBundle,
  isDeveloperIdSigned,
  resolveAppBundlePath,
  runColdSwapJob,
  swapAppBundleAtomically,
  waitForPidExit,
} from "./MacColdSwapHelper.ts";

const tempDirs: Array<string> = [];

function makeTempDir(prefix: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createFakeAppBundle(rootDir: string, appName: string, versionMarker: string): string {
  const appPath = NodePath.join(rootDir, appName);
  NodeFS.mkdirSync(NodePath.join(appPath, "Contents", "MacOS"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(appPath, "Contents", "Resources"), { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(appPath, "Contents", "Info.plist"),
    `<plist>${versionMarker}</plist>`,
  );
  NodeFS.writeFileSync(NodePath.join(appPath, "Contents", "Resources", "app.asar"), versionMarker);
  NodeFS.writeFileSync(NodePath.join(appPath, "Contents", "MacOS", "Trima"), "#!/bin/sh\n");
  return appPath;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

describe("MacColdSwapHelper", () => {
  it("resolves .app bundle paths from macOS executable paths", () => {
    expect(resolveAppBundlePath("/Applications/Trima (Beta).app/Contents/MacOS/Trima (Beta)")).toBe(
      "/Applications/Trima (Beta).app",
    );
    expect(resolveAppBundlePath("/usr/local/bin/node")).toBeNull();
  });

  it("distinguishes Developer ID signed apps from ad-hoc signed apps", () => {
    const devIdSpawn = vi.fn().mockReturnValue({
      status: 0,
      stdout: "",
      stderr:
        "Executable=/Applications/Trima.app/Contents/MacOS/Trima\nAuthority=Developer ID Application: Example Inc (TEAM123456)\n",
    });
    expect(isDeveloperIdSigned("/Applications/Trima.app", devIdSpawn)).toBe(true);

    const adHocSpawn = vi.fn().mockReturnValue({
      status: 0,
      stdout: "",
      stderr: "Executable=/Applications/Trima.app/Contents/MacOS/Trima\nSignature=adhoc\n",
    });
    expect(isDeveloperIdSigned("/Applications/Trima.app", adHocSpawn)).toBe(false);
  });

  it("finds and validates an extracted .app bundle", () => {
    const extractDir = makeTempDir("trima-extract-");
    const appPath = createFakeAppBundle(extractDir, "Trima (Beta).app", "0.1.14");
    expect(findExtractedAppBundle(extractDir)).toBe(appPath);

    const emptyDir = makeTempDir("trima-empty-");
    expect(() => findExtractedAppBundle(emptyDir)).toThrow(/No \.app bundle found/);
  });

  it("strips Electron/Node launch env variables before relaunching", () => {
    const cleaned = cleanLaunchEnv({
      PATH: "/usr/bin",
      ELECTRON_RUN_AS_NODE: "1",
      NODE_OPTIONS: "--inspect",
      NODE_INSPECT: "1",
      ELECTRON_NO_ATTACH_CONSOLE: "1",
      HOME: "/Users/test",
    });
    expect(cleaned.PATH).toBe("/usr/bin");
    expect(cleaned.HOME).toBe("/Users/test");
    expect(cleaned.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(cleaned.NODE_OPTIONS).toBeUndefined();
    expect(cleaned.NODE_INSPECT).toBeUndefined();
    expect(cleaned.ELECTRON_NO_ATTACH_CONSOLE).toBeUndefined();
  });

  it("atomically swaps the staged bundle into place and cleans up staging", () => {
    const appsDir = makeTempDir("trima-apps-");
    const stageRoot = makeTempDir("trima-stage-");
    const targetAppPath = createFakeAppBundle(appsDir, "Trima (Beta).app", "0.1.13");
    const stagedAppPath = createFakeAppBundle(stageRoot, "Trima (Beta).app", "0.1.14");

    const result = swapAppBundleAtomically(
      { targetAppPath, stagedAppPath, stageRoot },
      { skipMacRegistration: true },
    );

    expect(result).toEqual({ targetAppPath, cleanedPrev: true });
    expect(
      NodeFS.readFileSync(
        NodePath.join(targetAppPath, "Contents", "Resources", "app.asar"),
        "utf8",
      ),
    ).toBe("0.1.14");
    expect(NodeFS.existsSync(stageRoot)).toBe(false);
    expect(NodeFS.readdirSync(appsDir)).toEqual(["Trima (Beta).app"]);
  });

  it("rolls back the previous .app bundle if renaming the new bundle fails", () => {
    const appsDir = makeTempDir("trima-rollback-apps-");
    const stageRoot = makeTempDir("trima-rollback-stage-");
    const targetAppPath = createFakeAppBundle(appsDir, "Trima (Beta).app", "0.1.13");
    const stagedAppPath = createFakeAppBundle(stageRoot, "Trima (Beta).app", "0.1.14");

    let calls = 0;
    const failingRename: typeof NodeFS.renameSync = (from, to) => {
      calls += 1;
      if (calls === 2) {
        throw new Error("simulated rename failure");
      }
      return NodeFS.renameSync(from, to);
    };

    expect(() =>
      swapAppBundleAtomically(
        { targetAppPath, stagedAppPath, stageRoot },
        { renameSync: failingRename, skipMacRegistration: true },
      ),
    ).toThrow(/rolled back previous version/);

    expect(
      NodeFS.readFileSync(
        NodePath.join(targetAppPath, "Contents", "Resources", "app.asar"),
        "utf8",
      ),
    ).toBe("0.1.13");
  });

  it("waits for parent PID exit, swaps the bundle, and relaunches via open -n", async () => {
    const appsDir = makeTempDir("trima-job-apps-");
    const stageRoot = makeTempDir("trima-job-stage-");
    const targetAppPath = createFakeAppBundle(appsDir, "Trima (Beta).app", "0.1.13");
    const stagedAppPath = createFakeAppBundle(stageRoot, "Trima (Beta).app", "0.1.14");

    let polls = 0;
    const killMock = vi.fn((_pid: number, signal?: NodeJS.Signals | number) => {
      if (signal === 0) {
        polls += 1;
        if (polls >= 2) {
          const err = new Error("ESRCH") as NodeJS.ErrnoException;
          err.code = "ESRCH";
          throw err;
        }
      }
      return true;
    });
    const unref = vi.fn();
    const spawnMock = vi.fn().mockReturnValue({ unref });

    await runColdSwapJob(
      {
        parentPid: 99999,
        targetAppPath,
        stagedAppPath,
        stageRoot,
        relaunch: true,
      },
      {
        kill: killMock,
        sleep: async () => undefined,
        spawn: spawnMock as unknown as typeof import("node:child_process").spawn,
        skipMacRegistration: true,
        log: () => undefined,
      },
    );

    expect(
      NodeFS.readFileSync(
        NodePath.join(targetAppPath, "Contents", "Resources", "app.asar"),
        "utf8",
      ),
    ).toBe("0.1.14");
    expect(spawnMock).toHaveBeenCalledWith(
      "/usr/bin/open",
      ["-n", targetAppPath],
      expect.objectContaining({ detached: true, stdio: "ignore" }),
    );
    expect(unref).toHaveBeenCalledTimes(1);
  });

  it("returns false when waitForPidExit times out", async () => {
    let fakeNow = 0;
    const killMock = vi.fn(() => true);
    const exited = await waitForPidExit(424242, {
      timeoutMs: 10,
      sigtermAfterMs: 5,
      pollIntervalMs: 5,
      kill: killMock,
      now: () => fakeNow,
      sleep: async (ms) => {
        fakeNow += ms;
      },
      log: () => undefined,
    });
    expect(exited).toBe(false);
    expect(killMock).toHaveBeenCalledWith(424242, "SIGTERM");
  });
});
