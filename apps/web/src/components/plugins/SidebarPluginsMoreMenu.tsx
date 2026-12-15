import {
  NAVIGATION_ENTRY_LABELS,
  OPTIONAL_NAVIGATION_ENTRIES,
} from "@t3tools/client-runtime/navigation-entries";
import {
  resolvePluginFooterItems,
  resolvePluginSidebarSections,
  togglePluginFooterItemPinned,
  togglePluginSidebarSectionVisible,
  type ResolvedPluginFooterItem,
} from "@t3tools/client-runtime/plugins/visibility";
import type { EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { EllipsisIcon, PuzzleIcon, SlidersHorizontalIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { Separator } from "~/components/ui/separator";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem } from "~/components/ui/sidebar";
import { useHiddenNavigationEntries } from "~/hooks/useHiddenNavigationEntries";
import { usePluginVisibility, usePrimaryEnvironmentPlugins } from "~/hooks/usePluginVisibility";
import { useRightPanelStore } from "~/rightPanelStore";
import { pluginEnvironment } from "~/state/plugins";
import { useAtomCommand } from "~/state/use-atom-command";
import { PluginIcon } from "./PluginIcon";

export function useRunPluginFooterAction(closeMobileSidebar?: () => void) {
  const navigate = useNavigate();
  const openPlugin = useRightPanelStore((state) => state.openPlugin);
  const invokeAction = useAtomCommand(pluginEnvironment.invokeAction);

  return (environmentId: EnvironmentId, entry: ResolvedPluginFooterItem) => {
    closeMobileSidebar?.();
    const { action } = entry.item;
    if (action.type === "openPage") {
      void navigate({
        to: "/plugins/$environmentId/$pluginId/$pageId",
        params: {
          environmentId,
          pluginId: entry.plugin.id,
          pageId: action.pageId,
        },
      });
      return;
    }
    if (action.type === "openRightPanel") {
      openPlugin({
        environmentId,
        pluginId: entry.plugin.id,
        panelId: action.panelId,
        title: entry.item.title,
      });
      return;
    }
    void invokeAction({
      environmentId,
      input: {
        pluginId: entry.plugin.id,
        actionId: action.actionId,
      },
    });
  };
}

export function SidebarPluginsMoreMenu({
  isBotMode,
  overflowItems,
  closeMobileSidebar,
}: {
  readonly isBotMode: boolean;
  readonly overflowItems: ReadonlyArray<ResolvedPluginFooterItem>;
  readonly closeMobileSidebar: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const { environmentId, plugins } = usePrimaryEnvironmentPlugins();
  const [visibility, setVisibility] = usePluginVisibility();
  const [hiddenNav, setHiddenNav] = useHiddenNavigationEntries();
  const runFooterAction = useRunPluginFooterAction(closeMobileSidebar);

  const allFooterItems = resolvePluginFooterItems(plugins, visibility, isBotMode);
  const allSidebarSections = resolvePluginSidebarSections(plugins, visibility, isBotMode);
  const unpinnedItems = allFooterItems.filter((item) => !item.pinned);
  const menuPluginItems = [
    ...overflowItems,
    ...unpinnedItems.filter((item) => !overflowItems.some((o) => o.key === item.key)),
  ];

  const handleOpenPluginsHub = () => {
    setOpen(false);
    closeMobileSidebar();
    void navigate({ to: "/settings/plugins" });
  };

  if (overflowItems.length === 0) {
    return null;
  }

  return (
    <SidebarMenuItem className="shrink-0">
      <Popover
        open={open}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen);
          if (!nextOpen) setCustomizing(false);
        }}
      >
        <SharedTooltipTrigger
          render={
            <PopoverTrigger
              render={
                <SidebarMenuButton aria-label={gt`Plugins & more`} size="icon">
                  <EllipsisIcon />
                </SidebarMenuButton>
              }
            />
          }
          label={gt`Plugins & more`}
        />
        <PopoverPopup align="start" side="top" className="w-64">
          <div className="flex items-center justify-between px-1.5 pb-1.5">
            <span className="text-xs font-medium text-foreground">
              {customizing ? <T>Customize display</T> : <T>Plugins & more</T>}
            </span>
            <Button
              type="button"
              size="xs"
              variant={customizing ? "secondary" : "ghost"}
              onClick={() => setCustomizing((v) => !v)}
            >
              <SlidersHorizontalIcon className="size-3" />
              <span>{customizing ? <T>Done</T> : <T>Customize</T>}</span>
            </Button>
          </div>

          <Separator className="my-1" />

          {customizing ? (
            <div className="flex max-h-72 flex-col gap-2 overflow-y-auto px-1 py-1">
              <div className="text-2xs font-medium text-muted-foreground">
                <T>Footer bar</T>
              </div>
              {OPTIONAL_NAVIGATION_ENTRIES.map((entry) => {
                const checked = !hiddenNav.includes(entry);
                return (
                  <label
                    key={entry}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-0.5 text-xs hover:bg-accent/50"
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(next) =>
                        setHiddenNav((current) =>
                          next ? current.filter((v) => v !== entry) : [...current, entry],
                        )
                      }
                    />
                    <span className="truncate">{m(NAVIGATION_ENTRY_LABELS[entry])}</span>
                  </label>
                );
              })}

              {allFooterItems.map((entry) => (
                <label
                  key={entry.key}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-0.5 text-xs hover:bg-accent/50"
                >
                  <Checkbox
                    checked={entry.pinned}
                    onCheckedChange={(next) =>
                      setVisibility((current) =>
                        togglePluginFooterItemPinned(
                          current,
                          entry.plugin.id,
                          entry.item,
                          Boolean(next),
                        ),
                      )
                    }
                  />
                  <PluginIcon
                    name={entry.item.icon ?? entry.plugin.manifest.icon}
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                  <span className="truncate">{entry.item.title}</span>
                </label>
              ))}

              {allSidebarSections.length > 0 ? (
                <>
                  <Separator className="my-1" />
                  <div className="text-2xs font-medium text-muted-foreground">
                    <T>Sidebar sections</T>
                  </div>
                  {allSidebarSections.map((entry) => (
                    <label
                      key={entry.key}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-0.5 text-xs hover:bg-accent/50"
                    >
                      <Checkbox
                        checked={entry.visible}
                        onCheckedChange={(next) =>
                          setVisibility((current) =>
                            togglePluginSidebarSectionVisible(
                              current,
                              entry.plugin.id,
                              entry.section,
                              Boolean(next),
                            ),
                          )
                        }
                      />
                      <PluginIcon
                        name={entry.section.icon ?? entry.plugin.manifest.icon}
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                      <span className="truncate">{entry.section.title}</span>
                    </label>
                  ))}
                </>
              ) : null}
            </div>
          ) : (
            <div className="flex max-h-64 flex-col gap-0.5 overflow-y-auto py-1">
              {menuPluginItems.length > 0 && environmentId ? (
                menuPluginItems.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      runFooterAction(environmentId, entry);
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground hover:bg-accent"
                  >
                    <PluginIcon
                      name={entry.item.icon ?? entry.plugin.manifest.icon}
                      className="size-3.5 shrink-0 text-muted-foreground"
                    />
                    <span className="min-w-0 flex-1 truncate">{entry.item.title}</span>
                  </button>
                ))
              ) : (
                <div className="px-2 py-2 text-xs text-muted-foreground">
                  <T>All enabled plugin shortcuts are pinned or none installed.</T>
                </div>
              )}
            </div>
          )}

          <Separator className="my-1" />

          <button
            type="button"
            onClick={handleOpenPluginsHub}
            className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-foreground hover:bg-accent"
          >
            <PuzzleIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span>
              <T>Manage plugins &amp; more...</T>
            </span>
          </button>
        </PopoverPopup>
      </Popover>
    </SidebarMenuItem>
  );
}
