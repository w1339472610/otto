import * as Schema from "effect/Schema";
import {
  matchesPluginMode,
  resolvePluginContributionMode,
  type InstalledPlugin,
  type PluginCommandContribution,
  type PluginComposerSlashCommandContribution,
  type PluginFooterItemContribution,
  type PluginSidebarRowActionContribution,
  type PluginSidebarSectionContribution,
} from "@t3tools/contracts";

export const PluginVisibilityPreferences = Schema.Struct({
  pinnedFooterItems: Schema.Array(Schema.String),
  unpinnedDefaultFooterItems: Schema.Array(Schema.String),
  hiddenSidebarSections: Schema.Array(Schema.String),
  shownHiddenDefaultSections: Schema.Array(Schema.String),
  collapsedSidebarSections: Schema.Array(Schema.String),
});
export type PluginVisibilityPreferences = typeof PluginVisibilityPreferences.Type;

export const DEFAULT_PLUGIN_VISIBILITY_PREFERENCES: PluginVisibilityPreferences = {
  pinnedFooterItems: [],
  unpinnedDefaultFooterItems: [],
  hiddenSidebarSections: [],
  shownHiddenDefaultSections: [],
  collapsedSidebarSections: [],
};

function makePluginFooterItemKey(pluginId: string, itemId: string): string {
  return `${pluginId}:${itemId}`;
}

function makePluginSidebarSectionKey(pluginId: string, sectionId: string): string {
  return `${pluginId}:${sectionId}`;
}

export function isPluginFooterItemPinned(
  prefs: PluginVisibilityPreferences,
  pluginId: string,
  item: PluginFooterItemContribution,
): boolean {
  const key = makePluginFooterItemKey(pluginId, item.id);
  if (prefs.pinnedFooterItems.includes(key)) return true;
  if (prefs.unpinnedDefaultFooterItems.includes(key)) return false;
  return item.defaultPinned === true;
}

export function togglePluginFooterItemPinned(
  prefs: PluginVisibilityPreferences,
  pluginId: string,
  item: PluginFooterItemContribution,
  pinned: boolean,
): PluginVisibilityPreferences {
  const key = makePluginFooterItemKey(pluginId, item.id);
  return {
    ...prefs,
    pinnedFooterItems: pinned
      ? [...prefs.pinnedFooterItems.filter((k) => k !== key), key]
      : prefs.pinnedFooterItems.filter((k) => k !== key),
    unpinnedDefaultFooterItems: pinned
      ? prefs.unpinnedDefaultFooterItems.filter((k) => k !== key)
      : [...prefs.unpinnedDefaultFooterItems.filter((k) => k !== key), key],
  };
}

export function isPluginSidebarSectionVisible(
  prefs: PluginVisibilityPreferences,
  pluginId: string,
  section: PluginSidebarSectionContribution,
): boolean {
  const key = makePluginSidebarSectionKey(pluginId, section.id);
  if (prefs.hiddenSidebarSections.includes(key)) return false;
  if (prefs.shownHiddenDefaultSections.includes(key)) return true;
  return section.defaultVisible !== false;
}

export function togglePluginSidebarSectionVisible(
  prefs: PluginVisibilityPreferences,
  pluginId: string,
  section: PluginSidebarSectionContribution,
  visible: boolean,
): PluginVisibilityPreferences {
  const key = makePluginSidebarSectionKey(pluginId, section.id);
  return {
    ...prefs,
    hiddenSidebarSections: visible
      ? prefs.hiddenSidebarSections.filter((k) => k !== key)
      : [...prefs.hiddenSidebarSections.filter((k) => k !== key), key],
    shownHiddenDefaultSections: visible
      ? [...prefs.shownHiddenDefaultSections.filter((k) => k !== key), key]
      : prefs.shownHiddenDefaultSections.filter((k) => k !== key),
  };
}

export function togglePluginSidebarSectionCollapsed(
  prefs: PluginVisibilityPreferences,
  pluginId: string,
  sectionId: string,
): PluginVisibilityPreferences {
  const key = makePluginSidebarSectionKey(pluginId, sectionId);
  const collapsed = prefs.collapsedSidebarSections.includes(key);
  return {
    ...prefs,
    collapsedSidebarSections: collapsed
      ? prefs.collapsedSidebarSections.filter((k) => k !== key)
      : [...prefs.collapsedSidebarSections, key],
  };
}

export interface ResolvedPluginFooterItem {
  readonly key: string;
  readonly plugin: InstalledPlugin;
  readonly item: PluginFooterItemContribution;
  readonly pinned: boolean;
}

export interface ResolvedPluginSidebarSection {
  readonly key: string;
  readonly plugin: InstalledPlugin;
  readonly section: PluginSidebarSectionContribution;
  readonly visible: boolean;
  readonly collapsed: boolean;
}

export function resolvePluginFooterItems(
  plugins: ReadonlyArray<InstalledPlugin>,
  prefs: PluginVisibilityPreferences,
  isBotMode: boolean,
): ReadonlyArray<ResolvedPluginFooterItem> {
  const items: ResolvedPluginFooterItem[] = [];
  for (const plugin of plugins) {
    if (!plugin.enabled || plugin.status !== "enabled") continue;
    for (const item of plugin.manifest.contributes?.footerItems ?? []) {
      const mode = resolvePluginContributionMode(plugin.manifest.mode, item.mode);
      if (!matchesPluginMode(mode, isBotMode)) continue;
      items.push({
        key: makePluginFooterItemKey(plugin.id, item.id),
        plugin,
        item,
        pinned: isPluginFooterItemPinned(prefs, plugin.id, item),
      });
    }
  }
  return items;
}

export function resolvePluginSidebarSections(
  plugins: ReadonlyArray<InstalledPlugin>,
  prefs: PluginVisibilityPreferences,
  isBotMode: boolean,
  placement?: "top" | "bottom",
): ReadonlyArray<ResolvedPluginSidebarSection> {
  const sections: ResolvedPluginSidebarSection[] = [];
  for (const plugin of plugins) {
    if (!plugin.enabled || plugin.status !== "enabled") continue;
    for (const section of plugin.manifest.contributes?.sidebarSections ?? []) {
      const mode = resolvePluginContributionMode(plugin.manifest.mode, section.mode);
      if (!matchesPluginMode(mode, isBotMode)) continue;
      const sectionPlacement = section.placement ?? "bottom";
      if (placement && sectionPlacement !== placement) continue;
      const key = makePluginSidebarSectionKey(plugin.id, section.id);
      sections.push({
        key,
        plugin,
        section,
        visible: isPluginSidebarSectionVisible(prefs, plugin.id, section),
        collapsed: prefs.collapsedSidebarSections.includes(key),
      });
    }
  }
  return sections;
}

export function partitionUtilityBarItems<T>(
  items: ReadonlyArray<T>,
  maxVisible: number,
): { readonly visible: ReadonlyArray<T>; readonly overflow: ReadonlyArray<T> } {
  const cap = Math.max(0, maxVisible);
  if (items.length <= cap) {
    return { visible: items, overflow: [] };
  }
  return {
    visible: items.slice(0, cap),
    overflow: items.slice(cap),
  };
}

export interface ResolvedPluginCommand {
  readonly key: string;
  readonly plugin: InstalledPlugin;
  readonly command: PluginCommandContribution;
}

export function resolvePluginCommands(
  plugins: ReadonlyArray<InstalledPlugin>,
  isBotMode: boolean,
): ReadonlyArray<ResolvedPluginCommand> {
  const commands: ResolvedPluginCommand[] = [];
  for (const plugin of plugins) {
    if (!plugin.enabled || plugin.status !== "enabled") continue;
    for (const command of plugin.manifest.contributes?.commands ?? []) {
      const mode = resolvePluginContributionMode(plugin.manifest.mode, command.mode);
      if (!matchesPluginMode(mode, isBotMode)) continue;
      commands.push({
        key: `${plugin.id}:${command.id}`,
        plugin,
        command,
      });
    }
  }
  return commands;
}

export interface ResolvedPluginSidebarRowAction {
  readonly key: string;
  readonly plugin: InstalledPlugin;
  readonly action: PluginSidebarRowActionContribution;
}

export function resolvePluginSidebarRowActions(
  plugins: ReadonlyArray<InstalledPlugin>,
  target: "thread" | "project",
  isBotMode: boolean,
): ReadonlyArray<ResolvedPluginSidebarRowAction> {
  const actions: ResolvedPluginSidebarRowAction[] = [];
  for (const plugin of plugins) {
    if (!plugin.enabled || plugin.status !== "enabled") continue;
    for (const action of plugin.manifest.contributes?.sidebarRowActions ?? []) {
      const mode = resolvePluginContributionMode(plugin.manifest.mode, action.mode);
      if (!matchesPluginMode(mode, isBotMode)) continue;
      const actionTarget = action.target ?? "both";
      if (actionTarget !== "both" && actionTarget !== target) continue;
      actions.push({
        key: `${plugin.id}:${action.id}`,
        plugin,
        action,
      });
    }
  }
  return actions;
}

export interface ResolvedPluginSlashCommand {
  readonly key: string;
  readonly plugin: InstalledPlugin;
  readonly slashCommand: PluginComposerSlashCommandContribution;
}

export function resolvePluginSlashCommands(
  plugins: ReadonlyArray<InstalledPlugin>,
  isBotMode: boolean,
): ReadonlyArray<ResolvedPluginSlashCommand> {
  const result: ResolvedPluginSlashCommand[] = [];
  for (const plugin of plugins) {
    if (!plugin.enabled || plugin.status !== "enabled") continue;
    for (const slashCommand of plugin.manifest.contributes?.composerSlashCommands ?? []) {
      const mode = resolvePluginContributionMode(plugin.manifest.mode, slashCommand.mode);
      if (!matchesPluginMode(mode, isBotMode)) continue;
      result.push({
        key: `${plugin.id}:${slashCommand.id}`,
        plugin,
        slashCommand,
      });
    }
  }
  return result;
}
