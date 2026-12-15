// @effect-diagnostics nodeBuiltinImport:off -- Uses node:fs/promises and node:path for atomic plugin staging and asset reads.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import {
  InstalledPlugin,
  PluginRequestError,
  PluginUiNodeSchema,
  type PluginAgentToolContribution,
  type PluginEventName,
  type PluginHookEventName,
  type PluginManifest,
  type PluginSource,
  type PluginUiSnapshot,
  type PluginsCallInput,
  type PluginsCallResult,
  type PluginsConsentInput,
  type PluginsGetSettingsResult,
  type PluginsGetUiSnapshotInput,
  type PluginsInstallInput,
  type PluginsInvokeActionInput,
  type PluginsInvokeActionResult,
  type PluginsListResult,
  type PluginsPluginIdInput,
  type PluginsSetEnabledInput,
  type PluginsSetSettingInput,
} from "@t3tools/contracts";
import { ServerConfig } from "../config.ts";
import { ProcessRunner } from "../processRunner.ts";
import { BUNDLED_PLUGINS, BUNDLED_PLUGIN_MAP } from "./BundledPlugins.ts";
import {
  computeCapabilitiesDigest,
  isSafeRelativePluginPath,
  parseGitPluginSource,
  validatePluginManifest,
} from "./PluginManifest.ts";
import { PluginWorkerHost, type PluginWorkerHostBridge } from "./PluginWorkerHost.ts";

interface PersistedPluginRecord {
  readonly id: string;
  readonly source: PluginSource;
  readonly enabled: boolean;
  readonly consentedDigest?: string | undefined;
  readonly installedAt: string;
  readonly updatedAt: string;
}

interface PersistedRegistryFile {
  readonly version: 1;
  readonly plugins: Record<string, PersistedPluginRecord>;
}

export interface PluginAssetResponse {
  readonly contentType: string;
  readonly body: Uint8Array;
  readonly csp: string;
}

export interface PluginHookRunResult {
  readonly allow: boolean;
  readonly reason?: string | undefined;
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface PluginRegisteredAgentTool {
  readonly pluginId: string;
  readonly tool: PluginAgentToolContribution;
}

export interface PluginWebhookResponse {
  readonly status: number;
  readonly body: unknown;
}

export interface PluginServiceShape {
  readonly list: () => Effect.Effect<PluginsListResult, PluginRequestError>;
  readonly install: (
    input: PluginsInstallInput,
  ) => Effect.Effect<InstalledPlugin, PluginRequestError>;
  readonly update: (
    input: PluginsPluginIdInput,
  ) => Effect.Effect<InstalledPlugin, PluginRequestError>;
  readonly uninstall: (input: PluginsPluginIdInput) => Effect.Effect<void, PluginRequestError>;
  readonly setEnabled: (
    input: PluginsSetEnabledInput,
  ) => Effect.Effect<InstalledPlugin, PluginRequestError>;
  readonly consent: (
    input: PluginsConsentInput,
  ) => Effect.Effect<InstalledPlugin, PluginRequestError>;
  readonly getUiSnapshot: (
    input: PluginsGetUiSnapshotInput,
  ) => Effect.Effect<PluginUiSnapshot, PluginRequestError>;
  readonly invokeAction: (
    input: PluginsInvokeActionInput,
  ) => Effect.Effect<PluginsInvokeActionResult, PluginRequestError>;
  readonly call: (input: PluginsCallInput) => Effect.Effect<PluginsCallResult, PluginRequestError>;
  readonly getSettings: (
    input: PluginsPluginIdInput,
  ) => Effect.Effect<PluginsGetSettingsResult, PluginRequestError>;
  readonly setSetting: (
    input: PluginsSetSettingInput,
  ) => Effect.Effect<PluginsGetSettingsResult, PluginRequestError>;
  readonly readAsset: (
    pluginId: string,
    relativePath: string,
  ) => Effect.Effect<PluginAssetResponse, PluginRequestError>;
  readonly emitEvent: (
    event: PluginEventName,
    payload: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<void, never>;
  readonly runHook: (
    event: PluginHookEventName,
    payload: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<PluginHookRunResult, never>;
  readonly listAgentTools: () => Effect.Effect<
    ReadonlyArray<PluginRegisteredAgentTool>,
    PluginRequestError
  >;
  readonly invokeAgentTool: (input: {
    readonly pluginId: string;
    readonly toolName: string;
    readonly args: Readonly<Record<string, unknown>>;
  }) => Effect.Effect<unknown, PluginRequestError>;
  readonly handleWebhook: (input: {
    readonly pluginId: string;
    readonly path: string;
    readonly method: "GET" | "POST";
    readonly body: unknown;
  }) => Effect.Effect<PluginWebhookResponse, PluginRequestError>;
}

export class PluginService extends Context.Service<PluginService, PluginServiceShape>()(
  "t3/plugins/PluginService",
) {}

const decodeUiNodes = Schema.decodeUnknownSync(Schema.Array(PluginUiNodeSchema));
const isPluginRequestError = Schema.is(PluginRequestError);
const nowIsoString = () => DateTime.formatIso(DateTime.nowUnsafe());

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

function guessContentType(relativePath: string): string {
  const ext = NodePath.extname(relativePath).toLowerCase();
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

function buildPluginCsp(manifest: PluginManifest): string {
  const connectSrc = (manifest.capabilities ?? []).includes("network:outbound")
    ? "connect-src https: http:"
    : "connect-src 'none'";
  return `default-src 'self' 'unsafe-inline' data: blob:; ${connectSrc}; frame-ancestors 'self'`;
}

function toPluginError(
  error: unknown,
  fallbackReason: PluginRequestError["reason"],
  pluginId?: string,
): PluginRequestError {
  if (isPluginRequestError(error)) return error;
  return new PluginRequestError({
    reason: fallbackReason,
    ...(pluginId ? { pluginId } : {}),
    detail: error instanceof Error ? error.message : String(error),
    cause: error,
  });
}

async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await NodeFSP.readFile(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJsonFileAtomic(filePath: string, value: unknown): Promise<void> {
  await NodeFSP.mkdir(NodePath.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${NodeCrypto.randomUUID()}.tmp`;
  await NodeFSP.writeFile(tempPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await NodeFSP.rename(tempPath, filePath);
}

async function readManifestFromDir(pluginDir: string): Promise<PluginManifest> {
  const manifestPath = NodePath.join(pluginDir, "trima-plugin.json");
  let rawText: string;
  try {
    rawText = await NodeFSP.readFile(manifestPath, "utf8");
  } catch {
    throw new PluginRequestError({
      reason: "invalid-manifest",
      detail: `Missing trima-plugin.json in "${pluginDir}".`,
    });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    throw new PluginRequestError({
      reason: "invalid-manifest",
      detail: `Invalid JSON in trima-plugin.json: ${error instanceof Error ? error.message : String(error)}`,
    });
  }
  return validatePluginManifest(parsed);
}

const make = Effect.fn("PluginService.make")(function* () {
  const config = yield* ServerConfig;
  const processRunner = yield* ProcessRunner;
  const workerHost = new PluginWorkerHost();

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      workerHost.stopAll();
    }),
  );

  const pluginsRootDir = NodePath.join(config.stateDir, "plugins");
  const installedDir = NodePath.join(pluginsRootDir, "installed");
  const stagingDir = NodePath.join(pluginsRootDir, ".staging");
  const storageDir = NodePath.join(pluginsRootDir, "storage");
  const settingsDir = NodePath.join(pluginsRootDir, "settings");
  const registryPath = NodePath.join(pluginsRootDir, "registry.json");

  const loadRegistry = async (): Promise<PersistedRegistryFile> => {
    const file = await readJsonFile<PersistedRegistryFile>(registryPath, {
      version: 1,
      plugins: {},
    });
    const nextPlugins = { ...file.plugins };
    let changed = false;
    const now = nowIsoString();
    for (const [pluginId, record] of Object.entries(nextPlugins)) {
      if (record.source.kind !== "bundled" || BUNDLED_PLUGIN_MAP.has(pluginId)) continue;
      delete nextPlugins[pluginId];
      changed = true;
    }
    for (const bundled of BUNDLED_PLUGINS) {
      if (!nextPlugins[bundled.manifest.id]) {
        const digest = computeCapabilitiesDigest(bundled.manifest);
        nextPlugins[bundled.manifest.id] = {
          id: bundled.manifest.id,
          source: { kind: "bundled" },
          enabled: bundled.defaultEnabled,
          consentedDigest: digest,
          installedAt: now,
          updatedAt: now,
        };
        changed = true;
      }
    }
    const registry: PersistedRegistryFile = { version: 1, plugins: nextPlugins };
    if (changed) {
      await writeJsonFileAtomic(registryPath, registry);
    }
    return registry;
  };

  const resolvePluginRootDir = (record: PersistedPluginRecord): string | null => {
    if (record.source.kind === "bundled") return null;
    if (record.source.kind === "local") return record.source.path;
    const base = NodePath.join(installedDir, record.id);
    return record.source.subdir ? NodePath.join(base, record.source.subdir) : base;
  };

  const resolveInstalledPlugin = async (
    record: PersistedPluginRecord,
  ): Promise<InstalledPlugin> => {
    const bundled = BUNDLED_PLUGIN_MAP.get(record.id);
    if (record.source.kind === "bundled" && bundled) {
      const capabilitiesDigest = computeCapabilitiesDigest(bundled.manifest);
      return {
        id: record.id,
        manifest: bundled.manifest,
        source: record.source,
        status: record.enabled ? "enabled" : "disabled",
        enabled: record.enabled,
        capabilitiesDigest,
        ...(record.consentedDigest ? { consentedDigest: record.consentedDigest } : {}),
        installedAt: record.installedAt,
        updatedAt: record.updatedAt,
      };
    }

    const rootDir = resolvePluginRootDir(record);
    if (!rootDir) {
      throw new PluginRequestError({
        reason: "not-found",
        pluginId: record.id,
        detail: `Plugin "${record.id}" source could not be resolved.`,
      });
    }

    try {
      const manifest = await readManifestFromDir(rootDir);
      const capabilitiesDigest = computeCapabilitiesDigest(manifest);
      const needsConsent =
        manifest.execution === "server-worker" && record.consentedDigest !== capabilitiesDigest;
      const status = needsConsent ? "pending-consent" : record.enabled ? "enabled" : "disabled";
      return {
        id: record.id,
        manifest,
        source: record.source,
        status,
        enabled: record.enabled && !needsConsent,
        capabilitiesDigest,
        ...(record.consentedDigest ? { consentedDigest: record.consentedDigest } : {}),
        installedAt: record.installedAt,
        updatedAt: record.updatedAt,
      };
    } catch (error) {
      const fallbackManifest: PluginManifest = {
        manifestVersion: 1,
        id: record.id,
        name: record.id,
        version: "0.0.0",
        execution: "declarative",
      };
      return {
        id: record.id,
        manifest: fallbackManifest,
        source: record.source,
        status: "error",
        enabled: false,
        capabilitiesDigest: "",
        installedAt: record.installedAt,
        updatedAt: record.updatedAt,
        lastError: error instanceof Error ? error.message : String(error),
      };
    }
  };

  const storagePathFor = (pluginId: string) => NodePath.join(storageDir, `${pluginId}.json`);
  const settingsPathFor = (pluginId: string) => NodePath.join(settingsDir, `${pluginId}.json`);

  const readPluginStorage = async (pluginId: string): Promise<Record<string, unknown>> =>
    await readJsonFile<Record<string, unknown>>(storagePathFor(pluginId), {});

  const writePluginStorage = async (
    pluginId: string,
    data: Record<string, unknown>,
  ): Promise<void> => await writeJsonFileAtomic(storagePathFor(pluginId), data);

  const readPluginSettings = async (plugin: InstalledPlugin): Promise<Record<string, unknown>> => {
    const saved = await readJsonFile<Record<string, unknown>>(settingsPathFor(plugin.id), {});
    const result: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(plugin.manifest.contributes?.settings ?? {})) {
      if (key in saved) {
        result[key] = saved[key];
      } else if (field.default !== undefined) {
        result[key] = field.default;
      }
    }
    return result;
  };

  const createHostBridge = (plugin: InstalledPlugin): PluginWorkerHostBridge => ({
    storageGet: async (key) => {
      const data = await readPluginStorage(plugin.id);
      return data[key];
    },
    storageSet: async (key, value) => {
      const data = await readPluginStorage(plugin.id);
      data[key] = value;
      await writePluginStorage(plugin.id, data);
    },
    storageDelete: async (key) => {
      const data = await readPluginStorage(plugin.id);
      delete data[key];
      await writePluginStorage(plugin.id, data);
    },
    storageKeys: async () => {
      const data = await readPluginStorage(plugin.id);
      return Object.keys(data);
    },
    settingsGetAll: async () => await readPluginSettings(plugin),
  });

  const cloneGitRepo = Effect.fn("PluginService.cloneGitRepo")(function* (
    url: string,
    ref: string | undefined,
    targetDir: string,
  ) {
    const args = [
      "clone",
      "--depth",
      "1",
      "-c",
      "core.hooksPath=/dev/null",
      ...(ref ? ["--branch", ref] : []),
      "--",
      url,
      targetDir,
    ];
    const cloneResult = yield* processRunner
      .run({
        command: "git",
        args,
        timeout: Duration.seconds(60),
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: "0",
        },
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new PluginRequestError({
              reason: "install-failed",
              detail: `Failed to run git clone: ${cause.message}`,
              cause,
            }),
        ),
      );

    if (cloneResult.code !== 0) {
      return yield* new PluginRequestError({
        reason: "install-failed",
        detail:
          cloneResult.stderr.trim() ||
          `git clone failed with exit code ${String(cloneResult.code)}.`,
      });
    }

    const revResult = yield* processRunner
      .run({
        command: "git",
        args: ["rev-parse", "HEAD"],
        cwd: targetDir,
        timeout: Duration.seconds(10),
      })
      .pipe(Effect.option);

    if (revResult._tag === "Some" && revResult.value.code === 0) {
      const sha = revResult.value.stdout.trim();
      return sha.length > 0 ? sha : undefined;
    }
    return undefined;
  });

  const listAllResolved = async (): Promise<InstalledPlugin[]> => {
    const registry = await loadRegistry();
    const records = Object.values(registry.plugins);
    const resolved = await Promise.all(records.map((record) => resolveInstalledPlugin(record)));
    return resolved.toSorted((a, b) => a.manifest.name.localeCompare(b.manifest.name));
  };

  const getEnabledPluginOrFail = async (
    pluginId: string,
  ): Promise<{ readonly record: PersistedPluginRecord; readonly plugin: InstalledPlugin }> => {
    const registry = await loadRegistry();
    const record = registry.plugins[pluginId];
    if (!record) {
      throw new PluginRequestError({
        reason: "not-found",
        pluginId,
        detail: `Plugin "${pluginId}" is not installed.`,
      });
    }
    const plugin = await resolveInstalledPlugin(record);
    if (plugin.status === "pending-consent") {
      throw new PluginRequestError({
        reason: "consent-required",
        pluginId,
        detail: `Plugin "${pluginId}" requires permission approval before running.`,
      });
    }
    if (!plugin.enabled || plugin.status !== "enabled") {
      throw new PluginRequestError({
        reason: "disabled",
        pluginId,
        detail: `Plugin "${pluginId}" is disabled.`,
      });
    }
    return { record, plugin };
  };

  const list: PluginServiceShape["list"] = Effect.fn("PluginService.list")(function* () {
    const plugins = yield* Effect.tryPromise({
      try: () => listAllResolved(),
      catch: (error) => toPluginError(error, "worker-failed"),
    });
    return { plugins };
  });

  const install: PluginServiceShape["install"] = Effect.fn("PluginService.install")(
    function* (input) {
      if (input.kind === "local") {
        return yield* Effect.tryPromise({
          try: async () => {
            const resolvedPath = NodePath.resolve(input.path);
            const manifest = await readManifestFromDir(resolvedPath);
            if (BUNDLED_PLUGIN_MAP.has(manifest.id)) {
              throw new PluginRequestError({
                reason: "invalid-manifest",
                pluginId: manifest.id,
                detail: `Cannot overwrite bundled plugin "${manifest.id}".`,
              });
            }
            const registry = await loadRegistry();
            const now = nowIsoString();
            const digest = computeCapabilitiesDigest(manifest);
            const autoEnable = manifest.execution !== "server-worker";
            const record: PersistedPluginRecord = {
              id: manifest.id,
              source: { kind: "local", path: resolvedPath },
              enabled: autoEnable,
              ...(autoEnable ? { consentedDigest: digest } : {}),
              installedAt: registry.plugins[manifest.id]?.installedAt ?? now,
              updatedAt: now,
            };
            registry.plugins[manifest.id] = record;
            await writeJsonFileAtomic(registryPath, registry);
            workerHost.stop(manifest.id);
            return await resolveInstalledPlugin(record);
          },
          catch: (error) => toPluginError(error, "install-failed"),
        });
      }

      const parsed = yield* Effect.try({
        try: () => parseGitPluginSource(input),
        catch: (error) => toPluginError(error, "invalid-source"),
      });

      const stagePath = NodePath.join(stagingDir, `git-${NodeCrypto.randomUUID()}`);

      const finalize = Effect.ensuring(
        Effect.gen(function* () {
          yield* Effect.tryPromise({
            try: () => NodeFSP.mkdir(stagingDir, { recursive: true }),
            catch: (error) => toPluginError(error, "install-failed"),
          });

          const commitSha = yield* cloneGitRepo(parsed.url, parsed.ref, stagePath);

          return yield* Effect.tryPromise({
            try: async () => {
              const manifestDir = parsed.subdir
                ? NodePath.join(stagePath, parsed.subdir)
                : stagePath;
              const manifest = await readManifestFromDir(manifestDir);
              if (BUNDLED_PLUGIN_MAP.has(manifest.id)) {
                throw new PluginRequestError({
                  reason: "invalid-manifest",
                  pluginId: manifest.id,
                  detail: `Cannot overwrite bundled plugin "${manifest.id}".`,
                });
              }

              workerHost.stop(manifest.id);
              await NodeFSP.mkdir(installedDir, { recursive: true });
              const destDir = NodePath.join(installedDir, manifest.id);
              await NodeFSP.rm(destDir, { recursive: true, force: true });
              await NodeFSP.rename(stagePath, destDir);

              const registry = await loadRegistry();
              const existing = registry.plugins[manifest.id];
              const now = nowIsoString();
              const digest = computeCapabilitiesDigest(manifest);
              const autoEnable = manifest.execution !== "server-worker";
              const keepConsent = existing?.consentedDigest === digest;

              const record: PersistedPluginRecord = {
                id: manifest.id,
                source: {
                  kind: "git",
                  url: parsed.url,
                  ...(parsed.ref ? { ref: parsed.ref } : {}),
                  ...(parsed.subdir ? { subdir: parsed.subdir } : {}),
                  ...(commitSha ? { commitSha } : {}),
                },
                enabled: autoEnable || (Boolean(existing?.enabled) && keepConsent),
                ...(autoEnable || keepConsent ? { consentedDigest: digest } : {}),
                installedAt: existing?.installedAt ?? now,
                updatedAt: now,
              };
              registry.plugins[manifest.id] = record;
              await writeJsonFileAtomic(registryPath, registry);
              return await resolveInstalledPlugin(record);
            },
            catch: (error) => toPluginError(error, "install-failed"),
          });
        }),
        Effect.promise(() =>
          NodeFSP.rm(stagePath, { recursive: true, force: true }).catch(() => undefined),
        ),
      );

      return yield* finalize;
    },
  );

  const update: PluginServiceShape["update"] = Effect.fn("PluginService.update")(function* (input) {
    const registry = yield* Effect.tryPromise({
      try: () => loadRegistry(),
      catch: (error) => toPluginError(error, "install-failed", input.pluginId),
    });
    const record = registry.plugins[input.pluginId];
    if (!record) {
      return yield* new PluginRequestError({
        reason: "not-found",
        pluginId: input.pluginId,
        detail: `Plugin "${input.pluginId}" is not installed.`,
      });
    }
    if (record.source.kind === "git") {
      return yield* install({
        kind: "git",
        url: record.source.url,
        ...(record.source.ref ? { ref: record.source.ref } : {}),
        ...(record.source.subdir ? { subdir: record.source.subdir } : {}),
      });
    }
    if (record.source.kind === "local") {
      workerHost.stop(input.pluginId);
      return yield* Effect.tryPromise({
        try: () => resolveInstalledPlugin(record),
        catch: (error) => toPluginError(error, "install-failed", input.pluginId),
      });
    }
    return yield* Effect.tryPromise({
      try: () => resolveInstalledPlugin(record),
      catch: (error) => toPluginError(error, "install-failed", input.pluginId),
    });
  });

  const uninstall: PluginServiceShape["uninstall"] = Effect.fn("PluginService.uninstall")(
    function* (input) {
      yield* Effect.tryPromise({
        try: async () => {
          const registry = await loadRegistry();
          const record = registry.plugins[input.pluginId];
          if (!record) {
            throw new PluginRequestError({
              reason: "not-found",
              pluginId: input.pluginId,
              detail: `Plugin "${input.pluginId}" is not installed.`,
            });
          }
          if (record.source.kind === "bundled") {
            throw new PluginRequestError({
              reason: "unsupported",
              pluginId: input.pluginId,
              detail: `Bundled plugin "${input.pluginId}" cannot be uninstalled; disable it instead.`,
            });
          }
          workerHost.stop(input.pluginId);
          if (record.source.kind === "git") {
            await NodeFSP.rm(NodePath.join(installedDir, input.pluginId), {
              recursive: true,
              force: true,
            });
          }
          delete registry.plugins[input.pluginId];
          await writeJsonFileAtomic(registryPath, registry);
        },
        catch: (error) => toPluginError(error, "install-failed", input.pluginId),
      });
    },
  );

  const setEnabled: PluginServiceShape["setEnabled"] = Effect.fn("PluginService.setEnabled")(
    function* (input) {
      return yield* Effect.tryPromise({
        try: async () => {
          const registry = await loadRegistry();
          const record = registry.plugins[input.pluginId];
          if (!record) {
            throw new PluginRequestError({
              reason: "not-found",
              pluginId: input.pluginId,
              detail: `Plugin "${input.pluginId}" is not installed.`,
            });
          }
          const resolved = await resolveInstalledPlugin(record);
          if (
            input.enabled &&
            resolved.manifest.execution === "server-worker" &&
            record.consentedDigest !== resolved.capabilitiesDigest
          ) {
            throw new PluginRequestError({
              reason: "consent-required",
              pluginId: input.pluginId,
              detail: `Plugin "${input.pluginId}" requires permission consent before enabling.`,
            });
          }
          if (!input.enabled) {
            workerHost.stop(input.pluginId);
          }
          const updated: PersistedPluginRecord = {
            ...record,
            enabled: input.enabled,
            updatedAt: nowIsoString(),
          };
          registry.plugins[input.pluginId] = updated;
          await writeJsonFileAtomic(registryPath, registry);
          return await resolveInstalledPlugin(updated);
        },
        catch: (error) => toPluginError(error, "worker-failed", input.pluginId),
      });
    },
  );

  const consent: PluginServiceShape["consent"] = Effect.fn("PluginService.consent")(
    function* (input) {
      return yield* Effect.tryPromise({
        try: async () => {
          const registry = await loadRegistry();
          const record = registry.plugins[input.pluginId];
          if (!record) {
            throw new PluginRequestError({
              reason: "not-found",
              pluginId: input.pluginId,
              detail: `Plugin "${input.pluginId}" is not installed.`,
            });
          }
          const resolved = await resolveInstalledPlugin(record);
          if (resolved.capabilitiesDigest !== input.capabilitiesDigest) {
            throw new PluginRequestError({
              reason: "consent-required",
              pluginId: input.pluginId,
              detail: "Plugin capabilities changed; refresh and review permissions again.",
            });
          }
          const updated: PersistedPluginRecord = {
            ...record,
            consentedDigest: input.capabilitiesDigest,
            enabled: true,
            updatedAt: nowIsoString(),
          };
          registry.plugins[input.pluginId] = updated;
          await writeJsonFileAtomic(registryPath, registry);
          return await resolveInstalledPlugin(updated);
        },
        catch: (error) => toPluginError(error, "worker-failed", input.pluginId),
      });
    },
  );

  const makeBundledContext = async (plugin: InstalledPlugin) => {
    const settings = await readPluginSettings(plugin);
    return {
      storage: {
        get: async (key: string) => {
          const data = await readPluginStorage(plugin.id);
          return data[key];
        },
        set: async (key: string, value: unknown) => {
          const data = await readPluginStorage(plugin.id);
          data[key] = value;
          await writePluginStorage(plugin.id, data);
        },
      },
      settings,
      nowIso: () => nowIsoString(),
      getWorkspaceStats: async () => {
        const all = await listAllResolved();
        return {
          pluginCount: all.length,
          enabledPluginCount: all.filter((p) => p.enabled).length,
        };
      },
    };
  };

  const getUiSnapshot: PluginServiceShape["getUiSnapshot"] = Effect.fn(
    "PluginService.getUiSnapshot",
  )(function* (input) {
    return yield* Effect.tryPromise({
      try: async (): Promise<PluginUiSnapshot> => {
        const { record, plugin } = await getEnabledPluginOrFail(input.pluginId);
        const bundled = BUNDLED_PLUGIN_MAP.get(plugin.id);
        if (bundled?.renderUi) {
          return await bundled.renderUi(
            input.targetKind,
            input.targetId,
            await makeBundledContext(plugin),
          );
        }

        if (plugin.manifest.execution === "server-worker" && plugin.manifest.main) {
          const rootDir = resolvePluginRootDir(record);
          if (!rootDir) {
            throw new PluginRequestError({
              reason: "worker-failed",
              pluginId: plugin.id,
              detail: "Plugin root directory unavailable.",
            });
          }
          const raw = await workerHost.invoke({
            pluginId: plugin.id,
            entryPath: NodePath.join(rootDir, plugin.manifest.main),
            capabilities: new Set(plugin.manifest.capabilities ?? []),
            bridge: createHostBridge(plugin),
            method: "renderUi",
            params: {
              targetKind: input.targetKind,
              targetId: input.targetId,
            },
          });
          const rawObj = (typeof raw === "object" && raw !== null ? raw : {}) as Record<
            string,
            unknown
          >;
          const nodes = decodeUiNodes(rawObj.nodes ?? []);
          return {
            pluginId: plugin.id,
            targetKind: input.targetKind,
            targetId: input.targetId,
            ...(typeof rawObj.title === "string" ? { title: rawObj.title } : {}),
            ...(typeof rawObj.badge === "string" || typeof rawObj.badge === "number"
              ? { badge: rawObj.badge }
              : {}),
            nodes,
            updatedAt: nowIsoString(),
          };
        }

        return {
          pluginId: plugin.id,
          targetKind: input.targetKind,
          targetId: input.targetId,
          nodes: [
            {
              type: "empty",
              title: plugin.manifest.name,
              description: plugin.manifest.description ?? "No declarative UI provided.",
            },
          ],
          updatedAt: nowIsoString(),
        };
      },
      catch: (error) => toPluginError(error, "worker-failed", input.pluginId),
    });
  });

  const invokeAction: PluginServiceShape["invokeAction"] = Effect.fn("PluginService.invokeAction")(
    function* (input) {
      return yield* Effect.tryPromise({
        try: async () => {
          const { record, plugin } = await getEnabledPluginOrFail(input.pluginId);
          const bundled = BUNDLED_PLUGIN_MAP.get(plugin.id);
          if (bundled?.invokeAction) {
            return await bundled.invokeAction(
              input.actionId,
              input.payload ?? {},
              input.targetKind,
              input.targetId,
              await makeBundledContext(plugin),
            );
          }

          if (plugin.manifest.execution === "server-worker" && plugin.manifest.main) {
            const rootDir = resolvePluginRootDir(record);
            if (!rootDir) {
              throw new PluginRequestError({
                reason: "worker-failed",
                pluginId: plugin.id,
                detail: "Plugin root directory unavailable.",
              });
            }
            const raw = await workerHost.invoke({
              pluginId: plugin.id,
              entryPath: NodePath.join(rootDir, plugin.manifest.main),
              capabilities: new Set(plugin.manifest.capabilities ?? []),
              bridge: createHostBridge(plugin),
              method: "invokeAction",
              params: {
                actionId: input.actionId,
                payload: input.payload ?? {},
                targetKind: input.targetKind,
                targetId: input.targetId,
              },
            });
            const obj = (typeof raw === "object" && raw !== null ? raw : {}) as Record<
              string,
              unknown
            >;
            let snapshot: PluginUiSnapshot | undefined;
            if (obj.snapshot && typeof obj.snapshot === "object") {
              const snapObj = obj.snapshot as Record<string, unknown>;
              const nodes = decodeUiNodes(snapObj.nodes ?? []);
              snapshot = {
                pluginId: plugin.id,
                targetKind: input.targetKind ?? "sidebarSection",
                targetId: input.targetId ?? "",
                ...(typeof snapObj.title === "string" ? { title: snapObj.title } : {}),
                ...(typeof snapObj.badge === "string" || typeof snapObj.badge === "number"
                  ? { badge: snapObj.badge }
                  : {}),
                nodes,
                updatedAt: nowIsoString(),
              };
            }
            return {
              ok: obj.ok !== false,
              ...(typeof obj.message === "string" ? { message: obj.message } : {}),
              ...(snapshot ? { snapshot } : {}),
            };
          }

          return { ok: false, message: "Plugin does not handle actions." };
        },
        catch: (error) => toPluginError(error, "worker-failed", input.pluginId),
      });
    },
  );

  const call: PluginServiceShape["call"] = Effect.fn("PluginService.call")(function* (input) {
    return yield* Effect.tryPromise({
      try: async () => {
        const { record, plugin } = await getEnabledPluginOrFail(input.pluginId);
        const bundled = BUNDLED_PLUGIN_MAP.get(plugin.id);
        if (bundled?.call) {
          const result = await bundled.call(
            input.method,
            input.params ?? {},
            await makeBundledContext(plugin),
          );
          return { result };
        }
        if (plugin.manifest.execution === "server-worker" && plugin.manifest.main) {
          const rootDir = resolvePluginRootDir(record);
          if (!rootDir) {
            throw new PluginRequestError({
              reason: "worker-failed",
              pluginId: plugin.id,
              detail: "Plugin root directory unavailable.",
            });
          }
          const result = await workerHost.invoke({
            pluginId: plugin.id,
            entryPath: NodePath.join(rootDir, plugin.manifest.main),
            capabilities: new Set(plugin.manifest.capabilities ?? []),
            bridge: createHostBridge(plugin),
            method: "call",
            params: {
              method: input.method,
              params: input.params ?? {},
            },
          });
          return { result };
        }
        throw new PluginRequestError({
          reason: "unsupported",
          pluginId: plugin.id,
          detail: `Plugin "${plugin.id}" does not expose RPC methods.`,
        });
      },
      catch: (error) => toPluginError(error, "worker-failed", input.pluginId),
    });
  });

  const getSettings: PluginServiceShape["getSettings"] = Effect.fn("PluginService.getSettings")(
    function* (input) {
      return yield* Effect.tryPromise({
        try: async () => {
          const registry = await loadRegistry();
          const record = registry.plugins[input.pluginId];
          if (!record) {
            throw new PluginRequestError({
              reason: "not-found",
              pluginId: input.pluginId,
              detail: `Plugin "${input.pluginId}" is not installed.`,
            });
          }
          const plugin = await resolveInstalledPlugin(record);
          return { values: await readPluginSettings(plugin) };
        },
        catch: (error) => toPluginError(error, "worker-failed", input.pluginId),
      });
    },
  );

  const setSetting: PluginServiceShape["setSetting"] = Effect.fn("PluginService.setSetting")(
    function* (input) {
      return yield* Effect.tryPromise({
        try: async () => {
          const registry = await loadRegistry();
          const record = registry.plugins[input.pluginId];
          if (!record) {
            throw new PluginRequestError({
              reason: "not-found",
              pluginId: input.pluginId,
              detail: `Plugin "${input.pluginId}" is not installed.`,
            });
          }
          const plugin = await resolveInstalledPlugin(record);
          const declared = plugin.manifest.contributes?.settings ?? {};
          if (!(input.key in declared)) {
            throw new PluginRequestError({
              reason: "invalid-manifest",
              pluginId: input.pluginId,
              detail: `Unknown setting "${input.key}" for plugin "${input.pluginId}".`,
            });
          }
          const saved = await readJsonFile<Record<string, unknown>>(settingsPathFor(plugin.id), {});
          saved[input.key] = input.value;
          await writeJsonFileAtomic(settingsPathFor(plugin.id), saved);
          return { values: await readPluginSettings(plugin) };
        },
        catch: (error) => toPluginError(error, "worker-failed", input.pluginId),
      });
    },
  );

  const readAsset: PluginServiceShape["readAsset"] = Effect.fn("PluginService.readAsset")(
    function* (pluginId, relativePath) {
      return yield* Effect.tryPromise({
        try: async () => {
          if (!isSafeRelativePluginPath(relativePath)) {
            throw new PluginRequestError({
              reason: "invalid-source",
              pluginId,
              detail: `Invalid plugin asset path "${relativePath}".`,
            });
          }
          const { record, plugin } = await getEnabledPluginOrFail(pluginId);
          const csp = buildPluginCsp(plugin.manifest);
          const bundled = BUNDLED_PLUGIN_MAP.get(pluginId);
          if (bundled?.assets) {
            const asset = bundled.assets[relativePath];
            if (!asset) {
              throw new PluginRequestError({
                reason: "not-found",
                pluginId,
                detail: `Asset "${relativePath}" not found in plugin "${pluginId}".`,
              });
            }
            return {
              contentType: asset.contentType,
              body: new TextEncoder().encode(asset.body),
              csp,
            };
          }

          const rootDir = resolvePluginRootDir(record);
          if (!rootDir) {
            throw new PluginRequestError({
              reason: "not-found",
              pluginId,
              detail: `Plugin "${pluginId}" has no asset directory.`,
            });
          }
          const fullPath = NodePath.resolve(rootDir, relativePath);
          const resolvedRoot = NodePath.resolve(rootDir);
          if (!fullPath.startsWith(`${resolvedRoot}${NodePath.sep}`)) {
            throw new PluginRequestError({
              reason: "invalid-source",
              pluginId,
              detail: "Plugin asset path escapes plugin directory.",
            });
          }
          const bytes = await NodeFSP.readFile(fullPath);
          return {
            contentType: guessContentType(relativePath),
            body: new Uint8Array(bytes),
            csp,
          };
        },
        catch: (error) => toPluginError(error, "not-found", pluginId),
      });
    },
  );

  const emitEvent: PluginServiceShape["emitEvent"] = Effect.fn("PluginService.emitEvent")(
    function* (event, payload) {
      yield* Effect.promise(async () => {
        const registry = await loadRegistry();
        const records = Object.values(registry.plugins);
        await Promise.all(
          records.map(async (record) => {
            try {
              const plugin = await resolveInstalledPlugin(record);
              if (!plugin.enabled || plugin.status !== "enabled") return;
              if (!(plugin.manifest.contributes?.events ?? []).includes(event)) return;
              const bundled = BUNDLED_PLUGIN_MAP.get(plugin.id);
              if (bundled?.onEvent) {
                await bundled.onEvent(event, payload, await makeBundledContext(plugin));
                return;
              }
              if (plugin.manifest.execution === "server-worker" && plugin.manifest.main) {
                const rootDir = resolvePluginRootDir(record);
                if (!rootDir) return;
                await workerHost.invoke({
                  pluginId: plugin.id,
                  entryPath: NodePath.join(rootDir, plugin.manifest.main),
                  capabilities: new Set(plugin.manifest.capabilities ?? []),
                  bridge: createHostBridge(plugin),
                  method: "onEvent",
                  params: { event, payload },
                });
              }
            } catch {
              // Event observers are isolated and must not disrupt the main flow.
            }
          }),
        );
      });
    },
  );

  const runHook: PluginServiceShape["runHook"] = Effect.fn("PluginService.runHook")(
    function* (event, initialPayload) {
      return yield* Effect.promise(async (): Promise<PluginHookRunResult> => {
        const registry = await loadRegistry();
        let currentPayload: Record<string, unknown> = { ...initialPayload };

        for (const record of Object.values(registry.plugins)) {
          const plugin = await resolveInstalledPlugin(record);
          if (!plugin.enabled || plugin.status !== "enabled") continue;
          const hook = (plugin.manifest.contributes?.hooks ?? []).find((h) => h.event === event);
          if (!hook) continue;

          try {
            let outcome:
              | {
                  readonly allow?: boolean | undefined;
                  readonly reason?: string | undefined;
                  readonly transform?: Readonly<Record<string, unknown>> | undefined;
                }
              | undefined;

            const bundled = BUNDLED_PLUGIN_MAP.get(plugin.id);
            if (bundled?.onHook) {
              outcome = await bundled.onHook(
                event,
                currentPayload,
                await makeBundledContext(plugin),
              );
            } else if (plugin.manifest.execution === "server-worker" && plugin.manifest.main) {
              const rootDir = resolvePluginRootDir(record);
              if (rootDir) {
                const raw = await workerHost.invoke({
                  pluginId: plugin.id,
                  entryPath: NodePath.join(rootDir, plugin.manifest.main),
                  capabilities: new Set(plugin.manifest.capabilities ?? []),
                  bridge: createHostBridge(plugin),
                  method: "onHook",
                  params: { event, payload: currentPayload },
                });
                if (typeof raw === "object" && raw !== null) {
                  outcome = raw as typeof outcome;
                }
              }
            }

            if (outcome?.transform && typeof outcome.transform === "object") {
              Object.assign(currentPayload, outcome.transform);
            }
            if (outcome?.allow === false) {
              return {
                allow: false,
                reason: outcome.reason ?? `Blocked by plugin "${plugin.manifest.name}".`,
                payload: currentPayload,
              };
            }
          } catch (error) {
            if (hook.onError === "deny") {
              return {
                allow: false,
                reason:
                  error instanceof Error
                    ? error.message
                    : `Hook failed in plugin "${plugin.manifest.name}".`,
                payload: currentPayload,
              };
            }
          }
        }

        return { allow: true, payload: currentPayload };
      });
    },
  );

  const listAgentTools: PluginServiceShape["listAgentTools"] = Effect.fn(
    "PluginService.listAgentTools",
  )(function* () {
    return yield* Effect.tryPromise({
      try: async () => {
        const plugins = await listAllResolved();
        const tools: PluginRegisteredAgentTool[] = [];
        for (const plugin of plugins) {
          if (!plugin.enabled || plugin.status !== "enabled") continue;
          for (const tool of plugin.manifest.contributes?.agentTools ?? []) {
            tools.push({ pluginId: plugin.id, tool });
          }
        }
        return tools;
      },
      catch: (error) => toPluginError(error, "worker-failed"),
    });
  });

  const invokeAgentTool: PluginServiceShape["invokeAgentTool"] = Effect.fn(
    "PluginService.invokeAgentTool",
  )(function* (input) {
    return yield* Effect.tryPromise({
      try: async () => {
        const { record, plugin } = await getEnabledPluginOrFail(input.pluginId);
        const declared = (plugin.manifest.contributes?.agentTools ?? []).some(
          (tool) => tool.name === input.toolName,
        );
        if (!declared) {
          throw new PluginRequestError({
            reason: "not-found",
            pluginId: plugin.id,
            detail: `Tool "${input.toolName}" is not declared by plugin "${plugin.id}".`,
          });
        }
        const bundled = BUNDLED_PLUGIN_MAP.get(plugin.id);
        if (bundled?.invokeTool) {
          return await bundled.invokeTool(
            input.toolName,
            input.args,
            await makeBundledContext(plugin),
          );
        }
        if (plugin.manifest.execution === "server-worker" && plugin.manifest.main) {
          const rootDir = resolvePluginRootDir(record);
          if (!rootDir) {
            throw new PluginRequestError({
              reason: "worker-failed",
              pluginId: plugin.id,
              detail: "Plugin root directory unavailable.",
            });
          }
          return await workerHost.invoke({
            pluginId: plugin.id,
            entryPath: NodePath.join(rootDir, plugin.manifest.main),
            capabilities: new Set(plugin.manifest.capabilities ?? []),
            bridge: createHostBridge(plugin),
            method: "invokeTool",
            params: { toolName: input.toolName, args: input.args },
          });
        }
        throw new PluginRequestError({
          reason: "unsupported",
          pluginId: plugin.id,
          detail: `Plugin "${plugin.id}" does not implement tool execution.`,
        });
      },
      catch: (error) => toPluginError(error, "worker-failed", input.pluginId),
    });
  });

  const handleWebhook: PluginServiceShape["handleWebhook"] = Effect.fn(
    "PluginService.handleWebhook",
  )(function* (input) {
    return yield* Effect.tryPromise({
      try: async (): Promise<PluginWebhookResponse> => {
        const { record, plugin } = await getEnabledPluginOrFail(input.pluginId);
        const webhook = (plugin.manifest.contributes?.webhooks ?? []).find(
          (candidate) => candidate.path === input.path,
        );
        if (!webhook) {
          throw new PluginRequestError({
            reason: "not-found",
            pluginId: plugin.id,
            detail: `Webhook "${input.path}" is not declared by plugin "${plugin.id}".`,
          });
        }
        const allowedMethods = webhook.methods ?? ["POST"];
        if (!allowedMethods.includes(input.method)) {
          throw new PluginRequestError({
            reason: "unsupported",
            pluginId: plugin.id,
            detail: `Method ${input.method} is not allowed for webhook "${input.path}".`,
          });
        }
        const bundled = BUNDLED_PLUGIN_MAP.get(plugin.id);
        if (bundled?.handleWebhook) {
          const res = await bundled.handleWebhook(
            input.path,
            { method: input.method, body: input.body },
            await makeBundledContext(plugin),
          );
          return { status: res.status ?? 200, body: res.body };
        }
        if (plugin.manifest.execution === "server-worker" && plugin.manifest.main) {
          const rootDir = resolvePluginRootDir(record);
          if (!rootDir) {
            throw new PluginRequestError({
              reason: "worker-failed",
              pluginId: plugin.id,
              detail: "Plugin root directory unavailable.",
            });
          }
          const raw = await workerHost.invoke({
            pluginId: plugin.id,
            entryPath: NodePath.join(rootDir, plugin.manifest.main),
            capabilities: new Set(plugin.manifest.capabilities ?? []),
            bridge: createHostBridge(plugin),
            method: "handleWebhook",
            params: { path: input.path, method: input.method, body: input.body },
          });
          if (typeof raw === "object" && raw !== null && "body" in raw) {
            const obj = raw as { status?: unknown; body: unknown };
            return {
              status: typeof obj.status === "number" ? obj.status : 200,
              body: obj.body,
            };
          }
          return { status: 200, body: raw };
        }
        throw new PluginRequestError({
          reason: "unsupported",
          pluginId: plugin.id,
          detail: `Plugin "${plugin.id}" does not implement webhooks.`,
        });
      },
      catch: (error) => toPluginError(error, "worker-failed", input.pluginId),
    });
  });

  return PluginService.of({
    list,
    install,
    update,
    uninstall,
    setEnabled,
    consent,
    getUiSnapshot,
    invokeAction,
    call,
    getSettings,
    setSetting,
    readAsset,
    emitEvent,
    runHook,
    listAgentTools,
    invokeAgentTool,
    handleWebhook,
  });
});

export const layer = Layer.effect(PluginService, make());
