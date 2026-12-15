// @effect-diagnostics nodeBuiltinImport:off -- Isolated plugin worker subprocess uses node:child_process and node:readline.
// @effect-diagnostics globalTimers:off -- Worker lifecycle timers live outside the Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";
import { PluginRequestError, type PluginCapability } from "@t3tools/contracts";

export interface PluginWorkerHostBridge {
  readonly storageGet: (key: string) => Promise<unknown>;
  readonly storageSet: (key: string, value: unknown) => Promise<void>;
  readonly storageDelete: (key: string) => Promise<void>;
  readonly storageKeys: () => Promise<ReadonlyArray<string>>;
  readonly settingsGetAll: () => Promise<Readonly<Record<string, unknown>>>;
}

interface PendingCall {
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

interface WorkerInstance {
  readonly pluginId: string;
  readonly entryPath: string;
  readonly child: NodeChildProcess.ChildProcessWithoutNullStreams;
  readonly pending: Map<number, PendingCall>;
  nextId: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
}

const REQUEST_TIMEOUT_MS = 10_000;
const IDLE_SHUTDOWN_MS = 5 * 60_000;

const ALLOWED_ENV_KEYS = new Set([
  "PATH",
  "HOME",
  "USER",
  "SHELL",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TMPDIR",
  "TEMP",
  "TMP",
  "NODE_ENV",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
]);

function buildWorkerEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    GIT_TERMINAL_PROMPT: "0",
  };
  for (const key of ALLOWED_ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) {
      env[key] = value;
    }
  }
  return env;
}

const WORKER_BOOTSTRAP_SCRIPT = `
import * as readline from "node:readline";

const entryUrl = process.env.TRIMA_PLUGIN_ENTRY_URL;
if (!entryUrl) {
  process.stderr.write("Missing TRIMA_PLUGIN_ENTRY_URL\\n");
  process.exit(1);
}

let nextHostId = 1;
const hostPending = new Map();

function writeMessage(msg) {
  process.stdout.write(JSON.stringify(msg) + "\\n");
}

function callHost(method, params) {
  const id = nextHostId++;
  return new Promise((resolve, reject) => {
    hostPending.set(id, { resolve, reject });
    writeMessage({ type: "host-request", id, method, params });
  });
}

const host = {
  storage: {
    get: (key) => callHost("storage.get", { key }),
    set: (key, value) => callHost("storage.set", { key, value }),
    delete: (key) => callHost("storage.delete", { key }),
    keys: () => callHost("storage.keys", {}),
  },
  settings: {
    getAll: () => callHost("settings.getAll", {}),
  },
};

const mod = await import(entryUrl);
const plugin = mod.default ?? mod;

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.type === "host-response") {
    const pending = hostPending.get(msg.id);
    if (!pending) return;
    hostPending.delete(msg.id);
    if (msg.error) pending.reject(new Error(msg.error));
    else pending.resolve(msg.result);
    return;
  }
  if (msg.type === "request") {
    try {
      let result;
      if (msg.method === "renderUi" && typeof plugin.renderUi === "function") {
        result = await plugin.renderUi({ ...msg.params, host });
      } else if (msg.method === "invokeAction" && typeof plugin.invokeAction === "function") {
        result = await plugin.invokeAction({ ...msg.params, host });
      } else if (msg.method === "call" && typeof plugin.call === "function") {
        result = await plugin.call({ ...msg.params, host });
      } else if (msg.method === "onEvent" && typeof plugin.onEvent === "function") {
        result = await plugin.onEvent({ ...msg.params, host });
      } else if (msg.method === "onHook" && typeof plugin.onHook === "function") {
        result = await plugin.onHook({ ...msg.params, host });
      } else if (msg.method === "invokeTool" && typeof plugin.invokeTool === "function") {
        result = await plugin.invokeTool({ ...msg.params, host });
      } else if (msg.method === "handleWebhook" && typeof plugin.handleWebhook === "function") {
        result = await plugin.handleWebhook({ ...msg.params, host });
      } else {
        throw new Error("Plugin does not implement method: " + msg.method);
      }
      writeMessage({ type: "response", id: msg.id, result });
    } catch (err) {
      writeMessage({
        type: "response",
        id: msg.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
});
`;

export class PluginWorkerHost {
  private readonly workers = new Map<string, WorkerInstance>();

  async invoke(input: {
    readonly pluginId: string;
    readonly entryPath: string;
    readonly capabilities: ReadonlySet<PluginCapability>;
    readonly bridge: PluginWorkerHostBridge;
    readonly method:
      | "renderUi"
      | "invokeAction"
      | "call"
      | "onEvent"
      | "onHook"
      | "invokeTool"
      | "handleWebhook";
    readonly params: Readonly<Record<string, unknown>>;
  }): Promise<unknown> {
    const worker = this.ensureWorker(
      input.pluginId,
      input.entryPath,
      input.capabilities,
      input.bridge,
    );
    this.bumpIdleTimer(worker);

    const id = worker.nextId++;
    return await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        worker.pending.delete(id);
        reject(
          new PluginRequestError({
            reason: "timeout",
            pluginId: input.pluginId,
            detail: `Plugin "${input.pluginId}" timed out handling "${input.method}".`,
          }),
        );
      }, REQUEST_TIMEOUT_MS);

      worker.pending.set(id, { resolve, reject, timer });
      try {
        worker.child.stdin.write(
          `${JSON.stringify({ type: "request", id, method: input.method, params: input.params })}\n`,
        );
      } catch (error) {
        clearTimeout(timer);
        worker.pending.delete(id);
        reject(
          new PluginRequestError({
            reason: "worker-failed",
            pluginId: input.pluginId,
            detail: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    });
  }

  stop(pluginId: string): void {
    const worker = this.workers.get(pluginId);
    if (!worker) return;
    this.workers.delete(pluginId);
    if (worker.idleTimer) {
      clearTimeout(worker.idleTimer);
    }
    for (const pending of worker.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(
        new PluginRequestError({
          reason: "worker-failed",
          pluginId,
          detail: "Plugin worker stopped.",
        }),
      );
    }
    worker.pending.clear();
    worker.child.kill("SIGTERM");
  }

  stopAll(): void {
    for (const pluginId of this.workers.keys()) {
      this.stop(pluginId);
    }
  }

  private bumpIdleTimer(worker: WorkerInstance): void {
    if (worker.idleTimer) {
      clearTimeout(worker.idleTimer);
    }
    worker.idleTimer = setTimeout(() => {
      this.stop(worker.pluginId);
    }, IDLE_SHUTDOWN_MS);
  }

  private ensureWorker(
    pluginId: string,
    entryPath: string,
    capabilities: ReadonlySet<PluginCapability>,
    bridge: PluginWorkerHostBridge,
  ): WorkerInstance {
    const existing = this.workers.get(pluginId);
    if (existing && existing.entryPath === entryPath && !existing.child.killed) {
      return existing;
    }
    if (existing) {
      this.stop(pluginId);
    }

    const entryUrl = NodeURL.pathToFileURL(entryPath).href;
    const child = NodeChildProcess.spawn(
      process.execPath,
      ["--input-type=module", "-e", WORKER_BOOTSTRAP_SCRIPT],
      {
        stdio: ["pipe", "pipe", "pipe"],
        env: {
          ...buildWorkerEnv(),
          TRIMA_PLUGIN_ENTRY_URL: entryUrl,
        },
      },
    );

    const instance: WorkerInstance = {
      pluginId,
      entryPath,
      child,
      pending: new Map(),
      nextId: 1,
      idleTimer: null,
    };

    const rl = NodeReadline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on("line", (line) => {
      if (!line.trim()) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === "response" && typeof msg.id === "number") {
        const pending = instance.pending.get(msg.id);
        if (!pending) return;
        instance.pending.delete(msg.id);
        clearTimeout(pending.timer);
        if (typeof msg.error === "string") {
          pending.reject(
            new PluginRequestError({
              reason: "worker-failed",
              pluginId,
              detail: msg.error,
            }),
          );
        } else {
          pending.resolve(msg.result);
        }
        return;
      }

      if (
        msg.type === "host-request" &&
        typeof msg.id === "number" &&
        typeof msg.method === "string"
      ) {
        const requestId = msg.id;
        const params =
          typeof msg.params === "object" && msg.params !== null
            ? (msg.params as Record<string, unknown>)
            : {};
        void this.handleHostRequest(pluginId, msg.method, params, capabilities, bridge).then(
          (result) => {
            if (!child.killed) {
              child.stdin.write(
                `${JSON.stringify({ type: "host-response", id: requestId, result })}\n`,
              );
            }
          },
          (error) => {
            if (!child.killed) {
              child.stdin.write(
                `${JSON.stringify({
                  type: "host-response",
                  id: requestId,
                  error: error instanceof Error ? error.message : String(error),
                })}\n`,
              );
            }
          },
        );
      }
    });

    child.on("exit", () => {
      if (this.workers.get(pluginId) === instance) {
        this.workers.delete(pluginId);
      }
      if (instance.idleTimer) {
        clearTimeout(instance.idleTimer);
      }
      for (const pending of instance.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(
          new PluginRequestError({
            reason: "worker-failed",
            pluginId,
            detail: `Plugin worker "${pluginId}" exited unexpectedly.`,
          }),
        );
      }
      instance.pending.clear();
    });

    this.workers.set(pluginId, instance);
    return instance;
  }

  private async handleHostRequest(
    pluginId: string,
    method: string,
    params: Record<string, unknown>,
    capabilities: ReadonlySet<PluginCapability>,
    bridge: PluginWorkerHostBridge,
  ): Promise<unknown> {
    if (method.startsWith("storage.")) {
      if (!capabilities.has("storage:own")) {
        throw new PluginRequestError({
          reason: "capability-denied",
          pluginId,
          detail: `Plugin "${pluginId}" lacks capability "storage:own".`,
        });
      }
      const key = typeof params.key === "string" ? params.key : "";
      if (method === "storage.get") return await bridge.storageGet(key);
      if (method === "storage.set") {
        await bridge.storageSet(key, params.value);
        return { ok: true };
      }
      if (method === "storage.delete") {
        await bridge.storageDelete(key);
        return { ok: true };
      }
      if (method === "storage.keys") return await bridge.storageKeys();
    }

    if (method === "settings.getAll") {
      if (!capabilities.has("settings:own")) {
        throw new PluginRequestError({
          reason: "capability-denied",
          pluginId,
          detail: `Plugin "${pluginId}" lacks capability "settings:own".`,
        });
      }
      return await bridge.settingsGetAll();
    }

    throw new PluginRequestError({
      reason: "unsupported",
      pluginId,
      detail: `Unsupported host method "${method}".`,
    });
  }
}
