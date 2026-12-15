import * as Schema from "effect/Schema";
import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const PluginMode = Schema.Literals(["sessions", "bot", "both"]);
export type PluginMode = typeof PluginMode.Type;

export const PluginExecutionProfile = Schema.Literals([
  "declarative",
  "sandboxed-ui",
  "server-worker",
]);
export type PluginExecutionProfile = typeof PluginExecutionProfile.Type;

export const PluginCapability = Schema.Literals([
  "projects:read",
  "threads:read",
  "threads:write",
  "storage:own",
  "secrets:own",
  "settings:own",
  "notifications:show",
  "network:outbound",
]);
export type PluginCapability = typeof PluginCapability.Type;

export const PluginIconName = Schema.Literals([
  "puzzle",
  "sticky-note",
  "layers",
  "kanban",
  "layout-grid",
  "terminal",
  "bot",
  "bookmark",
  "check-square",
  "folder",
  "globe",
  "wrench",
  "activity",
  "bell",
  "file-text",
  "git-branch",
  "code",
  "zap",
  "plus",
  "trash",
  "refresh",
  "external-link",
]);
export type PluginIconName = typeof PluginIconName.Type;

export const PluginUiMode = Schema.Literals(["declarative", "html"]);
export type PluginUiMode = typeof PluginUiMode.Type;

export const PluginSidebarSectionContribution = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  icon: Schema.optional(PluginIconName),
  placement: Schema.optional(Schema.Literals(["top", "bottom"])),
  mode: Schema.optional(PluginMode),
  ui: Schema.optional(Schema.Literals(["declarative"])),
  defaultVisible: Schema.optional(Schema.Boolean),
});
export type PluginSidebarSectionContribution = typeof PluginSidebarSectionContribution.Type;

export const PluginFooterItemAction = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("openPage"),
    pageId: TrimmedNonEmptyString,
  }),
  Schema.Struct({
    type: Schema.Literal("openRightPanel"),
    panelId: TrimmedNonEmptyString,
  }),
  Schema.Struct({
    type: Schema.Literal("invokeAction"),
    actionId: TrimmedNonEmptyString,
  }),
]);
export type PluginFooterItemAction = typeof PluginFooterItemAction.Type;

export const PluginFooterItemContribution = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  icon: Schema.optional(PluginIconName),
  mode: Schema.optional(PluginMode),
  action: PluginFooterItemAction,
  defaultPinned: Schema.optional(Schema.Boolean),
});
export type PluginFooterItemContribution = typeof PluginFooterItemContribution.Type;

export const PluginPageContribution = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  icon: Schema.optional(PluginIconName),
  mode: Schema.optional(PluginMode),
  display: Schema.optional(Schema.Literals(["page", "modal"])),
  ui: PluginUiMode,
  entry: Schema.optional(TrimmedNonEmptyString),
});
export type PluginPageContribution = typeof PluginPageContribution.Type;

export const PluginRightPanelContribution = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  icon: Schema.optional(PluginIconName),
  mode: Schema.optional(PluginMode),
  ui: PluginUiMode,
  entry: Schema.optional(TrimmedNonEmptyString),
});
export type PluginRightPanelContribution = typeof PluginRightPanelContribution.Type;

export const PluginSettingField = Schema.Struct({
  type: Schema.Literals(["string", "number", "boolean", "enum", "secret"]),
  title: TrimmedNonEmptyString,
  description: Schema.optional(Schema.String),
  default: Schema.optional(Schema.Union([Schema.String, Schema.Number, Schema.Boolean])),
  enumValues: Schema.optional(Schema.Array(Schema.String)),
  placeholder: Schema.optional(Schema.String),
});
export type PluginSettingField = typeof PluginSettingField.Type;

export const PluginCommandContribution = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  description: Schema.optional(Schema.String),
  icon: Schema.optional(PluginIconName),
  mode: Schema.optional(PluginMode),
  action: PluginFooterItemAction,
});
export type PluginCommandContribution = typeof PluginCommandContribution.Type;

export const PluginSidebarRowActionContribution = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  icon: Schema.optional(PluginIconName),
  target: Schema.optional(Schema.Literals(["thread", "project", "both"])),
  mode: Schema.optional(PluginMode),
  actionId: TrimmedNonEmptyString,
});
export type PluginSidebarRowActionContribution = typeof PluginSidebarRowActionContribution.Type;

export const PluginComposerSlashCommandContribution = Schema.Struct({
  id: TrimmedNonEmptyString,
  command: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  description: Schema.optional(Schema.String),
  icon: Schema.optional(PluginIconName),
  mode: Schema.optional(PluginMode),
  actionId: TrimmedNonEmptyString,
});
export type PluginComposerSlashCommandContribution =
  typeof PluginComposerSlashCommandContribution.Type;

export const PluginEventName = Schema.Literals([
  "thread.created",
  "turn.started",
  "turn.completed",
  "plugin.installed",
  "plugin.enabled",
]);
export type PluginEventName = typeof PluginEventName.Type;

export const PluginHookEventName = Schema.Literals(["turn.beforeSend", "action.beforeInvoke"]);
export type PluginHookEventName = typeof PluginHookEventName.Type;

export const PluginHookContribution = Schema.Struct({
  event: PluginHookEventName,
  onError: Schema.optional(Schema.Literals(["pass", "deny"])),
});
export type PluginHookContribution = typeof PluginHookContribution.Type;

export const PluginAgentToolContribution = Schema.Struct({
  name: TrimmedNonEmptyString,
  description: Schema.String,
  inputSchema: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
});
export type PluginAgentToolContribution = typeof PluginAgentToolContribution.Type;

export const PluginWebhookContribution = Schema.Struct({
  id: TrimmedNonEmptyString,
  path: TrimmedNonEmptyString,
  methods: Schema.optional(Schema.Array(Schema.Literals(["GET", "POST"]))),
});
export type PluginWebhookContribution = typeof PluginWebhookContribution.Type;

export const PluginContributes = Schema.Struct({
  sidebarSections: Schema.optional(Schema.Array(PluginSidebarSectionContribution)),
  footerItems: Schema.optional(Schema.Array(PluginFooterItemContribution)),
  pages: Schema.optional(Schema.Array(PluginPageContribution)),
  rightPanels: Schema.optional(Schema.Array(PluginRightPanelContribution)),
  commands: Schema.optional(Schema.Array(PluginCommandContribution)),
  sidebarRowActions: Schema.optional(Schema.Array(PluginSidebarRowActionContribution)),
  composerSlashCommands: Schema.optional(Schema.Array(PluginComposerSlashCommandContribution)),
  events: Schema.optional(Schema.Array(PluginEventName)),
  hooks: Schema.optional(Schema.Array(PluginHookContribution)),
  agentTools: Schema.optional(Schema.Array(PluginAgentToolContribution)),
  webhooks: Schema.optional(Schema.Array(PluginWebhookContribution)),
  settings: Schema.optional(Schema.Record(Schema.String, PluginSettingField)),
});
export type PluginContributes = typeof PluginContributes.Type;

export const PluginManifest = Schema.Struct({
  manifestVersion: Schema.Literal(1),
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  version: TrimmedNonEmptyString,
  description: Schema.optional(Schema.String),
  author: Schema.optional(Schema.String),
  homepage: Schema.optional(Schema.String),
  icon: Schema.optional(PluginIconName),
  mode: Schema.optional(PluginMode),
  execution: PluginExecutionProfile,
  main: Schema.optional(TrimmedNonEmptyString),
  capabilities: Schema.optional(Schema.Array(PluginCapability)),
  contributes: Schema.optional(PluginContributes),
});
export type PluginManifest = typeof PluginManifest.Type;

export const PluginSource = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("bundled"),
  }),
  Schema.Struct({
    kind: Schema.Literal("local"),
    path: TrimmedNonEmptyString,
  }),
  Schema.Struct({
    kind: Schema.Literal("git"),
    url: TrimmedNonEmptyString,
    ref: Schema.optional(TrimmedNonEmptyString),
    subdir: Schema.optional(TrimmedNonEmptyString),
    commitSha: Schema.optional(TrimmedNonEmptyString),
  }),
]);
export type PluginSource = typeof PluginSource.Type;

export const PluginStatus = Schema.Literals(["enabled", "disabled", "pending-consent", "error"]);
export type PluginStatus = typeof PluginStatus.Type;

export const InstalledPlugin = Schema.Struct({
  id: TrimmedNonEmptyString,
  manifest: PluginManifest,
  source: PluginSource,
  status: PluginStatus,
  enabled: Schema.Boolean,
  capabilitiesDigest: Schema.String,
  consentedDigest: Schema.optional(Schema.String),
  installedAt: IsoDateTime,
  updatedAt: IsoDateTime,
  lastError: Schema.optional(Schema.String),
});
export type InstalledPlugin = typeof InstalledPlugin.Type;

export const PluginUiTone = Schema.Literals([
  "default",
  "muted",
  "accent",
  "success",
  "warning",
  "danger",
]);
export type PluginUiTone = typeof PluginUiTone.Type;

export const PluginUiListItem = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: Schema.String,
  subtitle: Schema.optional(Schema.String),
  icon: Schema.optional(PluginIconName),
  badge: Schema.optional(Schema.String),
  badgeTone: Schema.optional(PluginUiTone),
  checked: Schema.optional(Schema.Boolean),
  toggleActionId: Schema.optional(TrimmedNonEmptyString),
  actionId: Schema.optional(TrimmedNonEmptyString),
  payload: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  secondaryAction: Schema.optional(
    Schema.Struct({
      icon: PluginIconName,
      label: TrimmedNonEmptyString,
      actionId: TrimmedNonEmptyString,
      payload: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
    }),
  ),
});
export type PluginUiListItem = typeof PluginUiListItem.Type;

export interface PluginUiStackNode {
  readonly type: "stack";
  readonly direction?: "vertical" | "horizontal" | undefined;
  readonly gap?: "xs" | "sm" | "md" | undefined;
  readonly align?: "start" | "center" | "end" | "stretch" | undefined;
  readonly justify?: "start" | "between" | "end" | undefined;
  readonly children: ReadonlyArray<PluginUiNode>;
}

export interface PluginUiCardNode {
  readonly type: "card";
  readonly title?: string | undefined;
  readonly subtitle?: string | undefined;
  readonly children: ReadonlyArray<PluginUiNode>;
}

export interface PluginUiTextNode {
  readonly type: "text";
  readonly text: string;
  readonly tone?: PluginUiTone | undefined;
  readonly size?: "xs" | "sm" | "md" | undefined;
  readonly weight?: "normal" | "medium" | "semibold" | undefined;
  readonly truncate?: boolean | undefined;
}

export interface PluginUiBadgeNode {
  readonly type: "badge";
  readonly label: string;
  readonly tone?: PluginUiTone | undefined;
}

export interface PluginUiButtonNode {
  readonly type: "button";
  readonly label: string;
  readonly icon?: PluginIconName | undefined;
  readonly variant?: "default" | "secondary" | "ghost" | "destructive" | undefined;
  readonly size?: "xs" | "sm" | undefined;
  readonly actionId: string;
  readonly payload?: Readonly<Record<string, unknown>> | undefined;
  readonly disabled?: boolean | undefined;
}

export interface PluginUiListNode {
  readonly type: "list";
  readonly emptyText?: string | undefined;
  readonly items: ReadonlyArray<PluginUiListItem>;
}

export interface PluginUiInputNode {
  readonly type: "input";
  readonly name: string;
  readonly placeholder?: string | undefined;
  readonly value?: string | undefined;
  readonly submitActionId: string;
  readonly submitLabel?: string | undefined;
}

export interface PluginUiProgressNode {
  readonly type: "progress";
  readonly value: number;
  readonly max?: number | undefined;
  readonly label?: string | undefined;
}

export interface PluginUiDividerNode {
  readonly type: "divider";
}

export interface PluginUiEmptyNode {
  readonly type: "empty";
  readonly title: string;
  readonly description?: string | undefined;
  readonly action?:
    | {
        readonly label: string;
        readonly actionId: string;
        readonly payload?: Readonly<Record<string, unknown>> | undefined;
      }
    | undefined;
}

export type PluginUiNode =
  | PluginUiStackNode
  | PluginUiCardNode
  | PluginUiTextNode
  | PluginUiBadgeNode
  | PluginUiButtonNode
  | PluginUiListNode
  | PluginUiInputNode
  | PluginUiProgressNode
  | PluginUiDividerNode
  | PluginUiEmptyNode;

const PluginUiNodeRef = Schema.suspend((): Schema.Codec<PluginUiNode> => PluginUiNodeSchema);

export const PluginUiNodeSchema: Schema.Codec<PluginUiNode> = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("stack"),
    direction: Schema.optional(Schema.Literals(["vertical", "horizontal"])),
    gap: Schema.optional(Schema.Literals(["xs", "sm", "md"])),
    align: Schema.optional(Schema.Literals(["start", "center", "end", "stretch"])),
    justify: Schema.optional(Schema.Literals(["start", "between", "end"])),
    children: Schema.Array(PluginUiNodeRef),
  }),
  Schema.Struct({
    type: Schema.Literal("card"),
    title: Schema.optional(Schema.String),
    subtitle: Schema.optional(Schema.String),
    children: Schema.Array(PluginUiNodeRef),
  }),
  Schema.Struct({
    type: Schema.Literal("text"),
    text: Schema.String,
    tone: Schema.optional(PluginUiTone),
    size: Schema.optional(Schema.Literals(["xs", "sm", "md"])),
    weight: Schema.optional(Schema.Literals(["normal", "medium", "semibold"])),
    truncate: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    type: Schema.Literal("badge"),
    label: Schema.String,
    tone: Schema.optional(PluginUiTone),
  }),
  Schema.Struct({
    type: Schema.Literal("button"),
    label: Schema.String,
    icon: Schema.optional(PluginIconName),
    variant: Schema.optional(Schema.Literals(["default", "secondary", "ghost", "destructive"])),
    size: Schema.optional(Schema.Literals(["xs", "sm"])),
    actionId: TrimmedNonEmptyString,
    payload: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
    disabled: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    type: Schema.Literal("list"),
    emptyText: Schema.optional(Schema.String),
    items: Schema.Array(PluginUiListItem),
  }),
  Schema.Struct({
    type: Schema.Literal("input"),
    name: TrimmedNonEmptyString,
    placeholder: Schema.optional(Schema.String),
    value: Schema.optional(Schema.String),
    submitActionId: TrimmedNonEmptyString,
    submitLabel: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("progress"),
    value: Schema.Number,
    max: Schema.optional(Schema.Number),
    label: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("divider"),
  }),
  Schema.Struct({
    type: Schema.Literal("empty"),
    title: Schema.String,
    description: Schema.optional(Schema.String),
    action: Schema.optional(
      Schema.Struct({
        label: Schema.String,
        actionId: TrimmedNonEmptyString,
        payload: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
      }),
    ),
  }),
]);

export const PluginUiTargetKind = Schema.Literals(["sidebarSection", "page", "rightPanel"]);
export type PluginUiTargetKind = typeof PluginUiTargetKind.Type;

export const PluginUiSnapshot = Schema.Struct({
  pluginId: TrimmedNonEmptyString,
  targetKind: PluginUiTargetKind,
  targetId: TrimmedNonEmptyString,
  title: Schema.optional(Schema.String),
  badge: Schema.optional(Schema.Union([Schema.String, Schema.Number])),
  nodes: Schema.Array(PluginUiNodeSchema),
  updatedAt: IsoDateTime,
});
export type PluginUiSnapshot = typeof PluginUiSnapshot.Type;

export const PluginsListResult = Schema.Struct({
  plugins: Schema.Array(InstalledPlugin),
});
export type PluginsListResult = typeof PluginsListResult.Type;

export const PluginsInstallInput = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("git"),
    url: TrimmedNonEmptyString,
    ref: Schema.optional(TrimmedNonEmptyString),
    subdir: Schema.optional(TrimmedNonEmptyString),
  }),
  Schema.Struct({
    kind: Schema.Literal("local"),
    path: TrimmedNonEmptyString,
  }),
]);
export type PluginsInstallInput = typeof PluginsInstallInput.Type;

export const PluginsPluginIdInput = Schema.Struct({
  pluginId: TrimmedNonEmptyString,
});
export type PluginsPluginIdInput = typeof PluginsPluginIdInput.Type;

export const PluginsSetEnabledInput = Schema.Struct({
  pluginId: TrimmedNonEmptyString,
  enabled: Schema.Boolean,
});
export type PluginsSetEnabledInput = typeof PluginsSetEnabledInput.Type;

export const PluginsConsentInput = Schema.Struct({
  pluginId: TrimmedNonEmptyString,
  capabilitiesDigest: TrimmedNonEmptyString,
});
export type PluginsConsentInput = typeof PluginsConsentInput.Type;

export const PluginsGetUiSnapshotInput = Schema.Struct({
  pluginId: TrimmedNonEmptyString,
  targetKind: PluginUiTargetKind,
  targetId: TrimmedNonEmptyString,
});
export type PluginsGetUiSnapshotInput = typeof PluginsGetUiSnapshotInput.Type;

export const PluginsInvokeActionInput = Schema.Struct({
  pluginId: TrimmedNonEmptyString,
  targetKind: Schema.optional(PluginUiTargetKind),
  targetId: Schema.optional(TrimmedNonEmptyString),
  actionId: TrimmedNonEmptyString,
  payload: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
});
export type PluginsInvokeActionInput = typeof PluginsInvokeActionInput.Type;

export const PluginsInvokeActionResult = Schema.Struct({
  ok: Schema.Boolean,
  message: Schema.optional(Schema.String),
  snapshot: Schema.optional(PluginUiSnapshot),
  openPage: Schema.optional(
    Schema.Struct({
      pluginId: TrimmedNonEmptyString,
      pageId: TrimmedNonEmptyString,
    }),
  ),
  openRightPanel: Schema.optional(
    Schema.Struct({
      pluginId: TrimmedNonEmptyString,
      panelId: TrimmedNonEmptyString,
    }),
  ),
});
export type PluginsInvokeActionResult = typeof PluginsInvokeActionResult.Type;

export const PluginsCallInput = Schema.Struct({
  pluginId: TrimmedNonEmptyString,
  method: TrimmedNonEmptyString,
  params: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
});
export type PluginsCallInput = typeof PluginsCallInput.Type;

export const PluginsCallResult = Schema.Struct({
  result: Schema.Unknown,
});
export type PluginsCallResult = typeof PluginsCallResult.Type;

export const PluginsGetSettingsResult = Schema.Struct({
  values: Schema.Record(Schema.String, Schema.Unknown),
});
export type PluginsGetSettingsResult = typeof PluginsGetSettingsResult.Type;

export const PluginsSetSettingInput = Schema.Struct({
  pluginId: TrimmedNonEmptyString,
  key: TrimmedNonEmptyString,
  value: Schema.Unknown,
});
export type PluginsSetSettingInput = typeof PluginsSetSettingInput.Type;

export const PluginRequestErrorReason = Schema.Literals([
  "not-found",
  "invalid-manifest",
  "invalid-source",
  "install-failed",
  "consent-required",
  "disabled",
  "capability-denied",
  "worker-failed",
  "timeout",
  "unsupported",
]);
export type PluginRequestErrorReason = typeof PluginRequestErrorReason.Type;

export class PluginRequestError extends Schema.TaggedError<PluginRequestError>()(
  "PluginRequestError",
  {
    reason: PluginRequestErrorReason,
    detail: Schema.optional(Schema.String),
    pluginId: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.detail ?? `Plugin request failed (${this.reason}).`;
  }
}

export function resolvePluginContributionMode(
  pluginMode: PluginMode | undefined,
  contributionMode: PluginMode | undefined,
): PluginMode {
  return contributionMode ?? pluginMode ?? "both";
}

export function matchesPluginMode(mode: PluginMode, isBotMode: boolean): boolean {
  if (mode === "both") return true;
  return isBotMode ? mode === "bot" : mode === "sessions";
}
