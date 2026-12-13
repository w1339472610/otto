import { describe, expect, it } from "vite-plus/test";
import type { InstalledPlugin } from "@t3tools/contracts";
import {
  DEFAULT_PLUGIN_VISIBILITY_PREFERENCES,
  partitionUtilityBarItems,
  resolvePluginCommands,
  resolvePluginFooterItems,
  resolvePluginSidebarRowActions,
  resolvePluginSidebarSections,
  resolvePluginSlashCommands,
  togglePluginFooterItemPinned,
  togglePluginSidebarSectionCollapsed,
  togglePluginSidebarSectionVisible,
} from "./visibility.ts";

const samplePlugin: InstalledPlugin = {
  id: "acme.sample",
  manifest: {
    manifestVersion: 1,
    id: "acme.sample",
    name: "Sample Plugin",
    version: "1.0.0",
    mode: "both",
    execution: "declarative",
    contributes: {
      sidebarSections: [
        {
          id: "sessions-only",
          title: "Sessions Widget",
          mode: "sessions",
          placement: "bottom",
          defaultVisible: true,
        },
        {
          id: "bot-only",
          title: "Bot Widget",
          mode: "bot",
          placement: "top",
          defaultVisible: true,
        },
      ],
      footerItems: [
        {
          id: "pinned-default",
          title: "Pinned Entry",
          action: { type: "openPage", pageId: "main" },
          defaultPinned: true,
        },
        {
          id: "unpinned-default",
          title: "More Entry",
          action: { type: "openPage", pageId: "extra" },
          defaultPinned: false,
        },
      ],
      commands: [
        {
          id: "sessions-cmd",
          title: "Sessions Only Cmd",
          mode: "sessions",
          action: { type: "invokeAction", actionId: "do.sessions" },
        },
        {
          id: "both-cmd",
          title: "Universal Cmd",
          action: { type: "openPage", pageId: "main" },
        },
      ],
      sidebarRowActions: [
        {
          id: "pin-thread",
          title: "Pin thread",
          target: "thread",
          actionId: "notes.pin",
        },
        {
          id: "project-action",
          title: "Sync project",
          target: "project",
          actionId: "project.sync",
        },
      ],
      composerSlashCommands: [
        {
          id: "note",
          command: "note",
          title: "Quick Note",
          actionId: "notes.add",
        },
      ],
    },
  },
  source: { kind: "bundled" },
  status: "enabled",
  enabled: true,
  capabilitiesDigest: "abc",
  installedAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("plugin visibility", () => {
  it("filters sidebar sections by mode and placement", () => {
    const sessionsSections = resolvePluginSidebarSections(
      [samplePlugin],
      DEFAULT_PLUGIN_VISIBILITY_PREFERENCES,
      false,
    );
    expect(sessionsSections.map((s) => s.section.id)).toEqual(["sessions-only"]);

    const botSections = resolvePluginSidebarSections(
      [samplePlugin],
      DEFAULT_PLUGIN_VISIBILITY_PREFERENCES,
      true,
      "top",
    );
    expect(botSections.map((s) => s.section.id)).toEqual(["bot-only"]);
  });

  it("toggles footer pinning, sidebar visibility, and collapsed state", () => {
    const footerItems = samplePlugin.manifest.contributes!.footerItems!;
    const section = samplePlugin.manifest.contributes!.sidebarSections![0]!;

    let prefs = togglePluginFooterItemPinned(
      DEFAULT_PLUGIN_VISIBILITY_PREFERENCES,
      samplePlugin.id,
      footerItems[0]!,
      false,
    );
    prefs = togglePluginFooterItemPinned(prefs, samplePlugin.id, footerItems[1]!, true);
    const resolvedFooter = resolvePluginFooterItems([samplePlugin], prefs, false);
    expect(resolvedFooter.map((item) => [item.item.id, item.pinned])).toEqual([
      ["pinned-default", false],
      ["unpinned-default", true],
    ]);

    prefs = togglePluginSidebarSectionVisible(prefs, samplePlugin.id, section, false);
    prefs = togglePluginSidebarSectionCollapsed(prefs, samplePlugin.id, section.id);
    const resolvedSections = resolvePluginSidebarSections([samplePlugin], prefs, false);
    expect(resolvedSections[0]?.visible).toBe(false);
    expect(resolvedSections[0]?.collapsed).toBe(true);
  });

  it("partitions utility bar items cleanly into visible and overflow", () => {
    expect(partitionUtilityBarItems(["a", "b", "c", "d"], 2)).toEqual({
      visible: ["a", "b"],
      overflow: ["c", "d"],
    });
    expect(partitionUtilityBarItems(["a"], 2)).toEqual({
      visible: ["a"],
      overflow: [],
    });
  });

  it("resolves plugin commands, row actions, and slash commands by mode and target", () => {
    expect(resolvePluginCommands([samplePlugin], false).map((c) => c.command.id)).toEqual([
      "sessions-cmd",
      "both-cmd",
    ]);
    expect(resolvePluginCommands([samplePlugin], true).map((c) => c.command.id)).toEqual([
      "both-cmd",
    ]);

    expect(
      resolvePluginSidebarRowActions([samplePlugin], "thread", false).map((a) => a.action.id),
    ).toEqual(["pin-thread"]);
    expect(
      resolvePluginSidebarRowActions([samplePlugin], "project", false).map((a) => a.action.id),
    ).toEqual(["project-action"]);

    expect(
      resolvePluginSlashCommands([samplePlugin], true).map((s) => s.slashCommand.command),
    ).toEqual(["note"]);
  });
});
