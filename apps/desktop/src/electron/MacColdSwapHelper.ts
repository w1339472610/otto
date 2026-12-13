// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off globalConsole:off -- Standalone zero-dependency helper invoked via ELECTRON_RUN_AS_NODE=1 after the app exits.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const LSREGISTER_BIN =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
const DEFAULT_WAIT_TIMEOUT_MS = 30_000;
const DEFAULT_SIGTERM_AFTER_MS = 18_000;
const DEFAULT_POLL_INTERVAL_MS = 100;

export interface MacColdSwapJob {
  readonly parentPid: number;
  readonly targetAppPath: string;
  readonly stagedAppPath: string;
  readonly stageRoot?: string;
  readonly relaunch: boolean;
}

export interface SwapAppBundleOptions {
  readonly execFileSync?: typeof NodeChildProcess.execFileSync;
  readonly renameSync?: typeof NodeFS.renameSync;
  readonly skipMacRegistration?: boolean;
}

export interface RunColdSwapOptions extends SwapAppBundleOptions {
  readonly spawn?: typeof NodeChildProcess.spawn;
  readonly kill?: (pid: number, signal?: NodeJS.Signals | number) => boolean;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly waitTimeoutMs?: number;
  readonly sigtermAfterMs?: number;
  readonly pollIntervalMs?: number;
  readonly log?: (message: string) => void;
}

/**
 * Resolves `/path/to/App.app` from a macOS executable path such as
 * `/Applications/Trima (Beta).app/Contents/MacOS/Trima (Beta)`.
 */
export function resolveAppBundlePath(execPath: string): string | null {
  const resolved = NodePath.resolve(execPath);
  const marker = ".app/Contents/MacOS/";
  const idx = resolved.indexOf(marker);
  if (idx === -1) return null;
  return resolved.slice(0, idx + ".app".length);
}

/**
 * Returns true only when the macOS `.app` bundle carries an Apple Developer ID Application
 * signature that Squirrel.Mac can validate during native in-place updates.
 */
export function isDeveloperIdSigned(
  appBundlePath: string,
  spawnSyncImpl: typeof NodeChildProcess.spawnSync = NodeChildProcess.spawnSync,
): boolean {
  const result = spawnSyncImpl("/usr/bin/codesign", ["-dv", "--verbose=2", appBundlePath], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) return false;
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  return /Authority=Developer ID Application:/i.test(output);
}

function verifyStagedAppBundle(stagedAppPath: string): void {
  if (!stagedAppPath || !NodeFS.existsSync(stagedAppPath)) {
    throw new Error(`Staged app bundle not found: ${stagedAppPath || "(empty)"}`);
  }
  const required = [
    NodePath.join(stagedAppPath, "Contents", "Info.plist"),
    NodePath.join(stagedAppPath, "Contents", "Resources", "app.asar"),
    NodePath.join(stagedAppPath, "Contents", "MacOS"),
  ];
  for (const reqPath of required) {
    if (!NodeFS.existsSync(reqPath)) {
      throw new Error(
        `Staged app bundle is incomplete; missing ${NodePath.relative(stagedAppPath, reqPath)}`,
      );
    }
  }
  const macOsEntries = NodeFS.readdirSync(NodePath.join(stagedAppPath, "Contents", "MacOS"));
  if (macOsEntries.length === 0) {
    throw new Error("Staged app bundle has no executable in Contents/MacOS");
  }
}

export function findExtractedAppBundle(extractDir: string): string {
  const entries = NodeFS.readdirSync(extractDir, { withFileTypes: true });
  const appEntries = entries.filter(
    (entry) => entry.isDirectory() && entry.name.endsWith(".app") && !entry.name.startsWith("."),
  );
  if (appEntries.length === 0) {
    throw new Error(`No .app bundle found in extracted update archive (${extractDir})`);
  }
  const appPath = NodePath.join(extractDir, appEntries[0]!.name);
  verifyStagedAppBundle(appPath);
  return appPath;
}

export function cleanLaunchEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const cleaned: NodeJS.ProcessEnv = { ...env };
  delete cleaned.ELECTRON_RUN_AS_NODE;
  delete cleaned.NODE_OPTIONS;
  delete cleaned.NODE_INSPECT;
  delete cleaned.ELECTRON_NO_ATTACH_CONSOLE;
  return cleaned;
}

function rmDirSafe(targetPath: string): void {
  try {
    NodeFS.rmSync(targetPath, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup of temp/backup directories.
  }
}

function isPidAlive(
  pid: number,
  killImpl: (pid: number, signal?: NodeJS.Signals | number) => boolean = process.kill.bind(process),
): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    killImpl(pid, 0);
    return true;
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    // EPERM means the process still exists even if signalling it is restricted.
    return code === "EPERM";
  }
}

export async function waitForPidExit(
  pid: number,
  options: {
    readonly timeoutMs?: number;
    readonly sigtermAfterMs?: number;
    readonly pollIntervalMs?: number;
    readonly kill?: (pid: number, signal?: NodeJS.Signals | number) => boolean;
    readonly sleep?: (ms: number) => Promise<void>;
    readonly now?: () => number;
    readonly log?: (message: string) => void;
  } = {},
): Promise<boolean> {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  const timeoutMs = options.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS;
  const sigtermAfterMs = options.sigtermAfterMs ?? DEFAULT_SIGTERM_AFTER_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const killImpl = options.kill ?? process.kill.bind(process);
  const nowImpl = options.now ?? Date.now;
  const sleepImpl =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const start = nowImpl();
  let sentSigterm = false;

  while (isPidAlive(pid, killImpl)) {
    const elapsed = nowImpl() - start;
    if (elapsed >= timeoutMs) {
      return false;
    }
    if (!sentSigterm && elapsed >= sigtermAfterMs) {
      sentSigterm = true;
      options.log?.(`Parent PID ${pid} still running after ${elapsed}ms; sending SIGTERM`);
      try {
        killImpl(pid, "SIGTERM");
      } catch {
        // Process may have exited between checks.
      }
    }
    await sleepImpl(pollIntervalMs);
  }
  return true;
}

/**
 * Atomically swaps `stagedAppPath` into `targetAppPath` on the same filesystem,
 * automatically rolling back to `.prev` if any step fails.
 */
export function swapAppBundleAtomically(
  params: {
    readonly targetAppPath: string;
    readonly stagedAppPath: string;
    readonly stageRoot?: string;
  },
  options: SwapAppBundleOptions = {},
): { readonly targetAppPath: string; readonly cleanedPrev: boolean } {
  const execImpl = options.execFileSync ?? NodeChildProcess.execFileSync;
  const renameImpl = options.renameSync ?? NodeFS.renameSync;
  const targetAbs = NodePath.resolve(params.targetAppPath);
  const stagedAbs = NodePath.resolve(params.stagedAppPath);
  const targetDir = NodePath.dirname(targetAbs);
  const baseName = NodePath.basename(targetAbs);
  const prevAbs = NodePath.join(targetDir, `.${baseName}.prev.${process.pid}`);
  const incomingAbs = NodePath.join(targetDir, `.${baseName}.incoming.${process.pid}`);

  verifyStagedAppBundle(stagedAbs);

  if (NodeFS.existsSync(prevAbs)) rmDirSafe(prevAbs);
  if (NodeFS.existsSync(incomingAbs)) rmDirSafe(incomingAbs);

  // Move staged bundle onto the target volume first while the existing app is still intact.
  let readyToRenamePath = stagedAbs;
  try {
    const targetDirStat = NodeFS.statSync(targetDir);
    const stagedStat = NodeFS.statSync(stagedAbs);
    if (targetDirStat.dev !== stagedStat.dev) {
      execImpl("/usr/bin/ditto", [stagedAbs, incomingAbs], { stdio: "pipe" });
      readyToRenamePath = incomingAbs;
    }
  } catch {
    // Fall through to renameSync with EXDEV fallback.
  }

  let movedTargetToPrev = false;
  const hadExistingTarget = NodeFS.existsSync(targetAbs);
  try {
    if (hadExistingTarget) {
      renameImpl(targetAbs, prevAbs);
      movedTargetToPrev = true;
    }
    try {
      renameImpl(readyToRenamePath, targetAbs);
    } catch (renameErr) {
      const code =
        renameErr && typeof renameErr === "object" && "code" in renameErr
          ? renameErr.code
          : undefined;
      if (code === "EXDEV" && readyToRenamePath !== incomingAbs) {
        if (movedTargetToPrev && NodeFS.existsSync(prevAbs) && !NodeFS.existsSync(targetAbs)) {
          renameImpl(prevAbs, targetAbs);
          movedTargetToPrev = false;
        }
        execImpl("/usr/bin/ditto", [stagedAbs, incomingAbs], { stdio: "pipe" });
        readyToRenamePath = incomingAbs;
        if (hadExistingTarget) {
          renameImpl(targetAbs, prevAbs);
          movedTargetToPrev = true;
        }
        renameImpl(incomingAbs, targetAbs);
      } else {
        throw renameErr;
      }
    }
  } catch (swapErr) {
    let rolledBack = false;
    if (movedTargetToPrev && NodeFS.existsSync(prevAbs) && !NodeFS.existsSync(targetAbs)) {
      try {
        renameImpl(prevAbs, targetAbs);
        rolledBack = true;
      } catch {
        // Best-effort rollback.
      }
    }
    if (NodeFS.existsSync(incomingAbs)) rmDirSafe(incomingAbs);
    const detail = swapErr instanceof Error ? swapErr.message : String(swapErr);
    throw new Error(
      `Failed to swap macOS app bundle${rolledBack ? " (rolled back previous version)" : ""}: ${detail}`,
      { cause: swapErr },
    );
  }

  if (movedTargetToPrev && NodeFS.existsSync(prevAbs)) {
    rmDirSafe(prevAbs);
  }
  if (NodeFS.existsSync(incomingAbs)) {
    rmDirSafe(incomingAbs);
  }
  if (params.stageRoot) {
    rmDirSafe(NodePath.resolve(params.stageRoot));
  } else if (readyToRenamePath === incomingAbs && NodeFS.existsSync(stagedAbs)) {
    rmDirSafe(stagedAbs);
  }

  // oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone detached helper has no Effect runtime.
  if (options.skipMacRegistration !== true && NodeOS.platform() === "darwin") {
    try {
      execImpl("/usr/bin/xattr", ["-dr", "com.apple.quarantine", targetAbs], { stdio: "ignore" });
    } catch {
      // Quarantine attribute may not be present.
    }
    try {
      const now = new Date();
      NodeFS.utimesSync(targetAbs, now, now);
    } catch {
      // Best-effort Finder/Dock cache refresh.
    }
    try {
      if (NodeFS.existsSync(LSREGISTER_BIN)) {
        execImpl(LSREGISTER_BIN, ["-f", targetAbs], { stdio: "ignore" });
      }
    } catch {
      // Best-effort LaunchServices registration.
    }
  }

  return { targetAppPath: targetAbs, cleanedPrev: movedTargetToPrev };
}

export async function runColdSwapJob(
  job: MacColdSwapJob,
  options: RunColdSwapOptions = {},
): Promise<void> {
  const log = options.log ?? ((message: string) => console.log(`[mac-cold-swap] ${message}`));
  log(`Waiting for parent PID ${job.parentPid} to exit...`);

  const exited = await waitForPidExit(job.parentPid, {
    ...(options.waitTimeoutMs !== undefined ? { timeoutMs: options.waitTimeoutMs } : {}),
    ...(options.sigtermAfterMs !== undefined ? { sigtermAfterMs: options.sigtermAfterMs } : {}),
    ...(options.pollIntervalMs !== undefined ? { pollIntervalMs: options.pollIntervalMs } : {}),
    ...(options.kill !== undefined ? { kill: options.kill } : {}),
    ...(options.sleep !== undefined ? { sleep: options.sleep } : {}),
    log,
  });
  if (!exited) {
    throw new Error(`Parent process ${job.parentPid} did not exit in time; aborting update swap.`);
  }

  log(`Swapping ${job.stagedAppPath} -> ${job.targetAppPath}`);
  swapAppBundleAtomically(
    {
      targetAppPath: job.targetAppPath,
      stagedAppPath: job.stagedAppPath,
      ...(job.stageRoot !== undefined ? { stageRoot: job.stageRoot } : {}),
    },
    options,
  );
  log("App bundle swap completed.");

  if (job.relaunch) {
    const spawnImpl = options.spawn ?? NodeChildProcess.spawn;
    log(`Relaunching ${job.targetAppPath}`);
    const child = spawnImpl("/usr/bin/open", ["-n", job.targetAppPath], {
      detached: true,
      stdio: "ignore",
      env: cleanLaunchEnv(),
    });
    child.unref();
  }
}

function parseJobArg(argv: ReadonlyArray<string>): string | null {
  const idx = argv.indexOf("--job");
  if (idx === -1 || idx + 1 >= argv.length) return null;
  return argv[idx + 1] ?? null;
}

const jobFilePath = parseJobArg(process.argv);
if (jobFilePath) {
  void (async () => {
    try {
      const raw = NodeFS.readFileSync(jobFilePath, "utf8");
      const job = JSON.parse(raw) as MacColdSwapJob;
      await runColdSwapJob(job);
    } catch (error) {
      const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
      console.error(`[mac-cold-swap] ${message}`);
      process.exitCode = 1;
    }
  })();
}
