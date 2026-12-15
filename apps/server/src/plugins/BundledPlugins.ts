import type {
  PluginManifest,
  PluginUiSnapshot,
  PluginUiTargetKind,
  PluginsInvokeActionResult,
} from "@t3tools/contracts";

export interface BundledPluginStorage {
  readonly get: (key: string) => Promise<unknown>;
  readonly set: (key: string, value: unknown) => Promise<void>;
}

export interface BundledPluginContext {
  readonly storage: BundledPluginStorage;
  readonly settings: Readonly<Record<string, unknown>>;
  readonly nowIso: () => string;
  readonly getWorkspaceStats: () => Promise<{
    readonly pluginCount: number;
    readonly enabledPluginCount: number;
  }>;
}

export interface BundledPluginDefinition {
  readonly manifest: PluginManifest;
  readonly defaultEnabled: boolean;
  readonly renderUi?: (
    targetKind: PluginUiTargetKind,
    targetId: string,
    ctx: BundledPluginContext,
  ) => Promise<PluginUiSnapshot>;
  readonly invokeAction?: (
    actionId: string,
    payload: Readonly<Record<string, unknown>>,
    targetKind: PluginUiTargetKind | undefined,
    targetId: string | undefined,
    ctx: BundledPluginContext,
  ) => Promise<PluginsInvokeActionResult>;
  readonly call?: (
    method: string,
    params: Readonly<Record<string, unknown>>,
    ctx: BundledPluginContext,
  ) => Promise<unknown>;
  readonly invokeTool?: (
    toolName: string,
    args: Readonly<Record<string, unknown>>,
    ctx: BundledPluginContext,
  ) => Promise<unknown>;
  readonly onEvent?: (
    event: string,
    payload: Readonly<Record<string, unknown>>,
    ctx: BundledPluginContext,
  ) => Promise<void>;
  readonly onHook?: (
    event: string,
    payload: Readonly<Record<string, unknown>>,
    ctx: BundledPluginContext,
  ) => Promise<{
    readonly allow?: boolean | undefined;
    readonly reason?: string | undefined;
    readonly transform?: Readonly<Record<string, unknown>> | undefined;
  }>;
  readonly handleWebhook?: (
    path: string,
    req: { readonly method: string; readonly body: unknown },
    ctx: BundledPluginContext,
  ) => Promise<{ readonly status?: number | undefined; readonly body: unknown }>;
  readonly assets?: Readonly<
    Record<string, { readonly contentType: string; readonly body: string }>
  >;
}

export const BUNDLED_PLUGINS: ReadonlyArray<BundledPluginDefinition> = [];

export const BUNDLED_PLUGIN_MAP = new Map(
  BUNDLED_PLUGINS.map((plugin) => [plugin.manifest.id, plugin]),
);
