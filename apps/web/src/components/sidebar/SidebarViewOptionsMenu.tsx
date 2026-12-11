import { T, useGT, useMessages } from "gt-react";
import {
  BotOffIcon,
  EyeIcon,
  FolderIcon,
  FolderXIcon,
  Rows3Icon,
  SlidersHorizontalIcon,
  UsersIcon,
} from "lucide-react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { TooltipScrollDismissArea } from "../ui/tooltip";
import {
  DEFAULT_SIDEBAR_ROW_LAYOUT,
  isDefaultSidebarRowLayout,
  resolveSidebarRowLayout,
  SIDEBAR_ROW_ITEMS,
  storedSidebarRowLayout,
  type SidebarRowItemId,
} from "./sidebarRowLayout";
import {
  isSidebarRowItemVisible,
  parseSidebarBotFilter,
  parseSidebarBotWorkspacesFilter,
  setSidebarRowItemShown,
  SIDEBAR_DISPLAY_ITEM_IDS,
  type SidebarBotFilter,
  type SidebarBotWorkspacesFilter,
} from "./sidebarViewOptions";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

export interface SidebarViewOptionsMenuProps {
  readonly botFilter: SidebarBotFilter;
  readonly onBotFilterChange: (filter: SidebarBotFilter) => void;
  readonly botWorkspacesFilter: SidebarBotWorkspacesFilter;
  readonly onBotWorkspacesFilterChange: (filter: SidebarBotWorkspacesFilter) => void;
}

const ITEM_BY_ID = new Map<SidebarRowItemId, (typeof SIDEBAR_ROW_ITEMS)[number]>(
  SIDEBAR_ROW_ITEMS.map((item) => [item.id, item]),
);

export function SidebarViewOptionsMenu({
  botFilter,
  onBotFilterChange,
  botWorkspacesFilter,
  onBotWorkspacesFilterChange,
}: SidebarViewOptionsMenuProps) {
  const gt = useGT();
  const m = useMessages();
  const storedRowLayout = useClientSettings((settings) => settings.sidebarRowLayout);
  const compactSidebarEnabled = useClientSettings((settings) => settings.compactSidebarEnabled);
  const rowLayout = resolveSidebarRowLayout(storedRowLayout);
  const activeFilterLabel = botFilter === "hide-bot" ? gt`Hide assistant threads` : null;

  return (
    <Menu>
      <MenuTrigger
        render={
          <SidebarHeaderIconButton
            label={
              activeFilterLabel === null
                ? gt`Filter & display`
                : gt`Filter & display: ${{ filter: activeFilterLabel }}`
            }
          />
        }
      >
        <SlidersHorizontalIcon />
        {activeFilterLabel === null ? null : (
          <span
            aria-hidden
            className="pointer-events-none absolute top-0.5 right-0.5 size-1.5 rounded-full bg-primary"
          />
        )}
      </MenuTrigger>
      <MenuPopup
        align="end"
        collisionAvoidance={{ side: "flip", align: "shift" }}
        className="w-[min(16rem,var(--available-width))]"
        finalFocus={(closeType) => closeType === "keyboard"}
        render={<TooltipScrollDismissArea holdPositionOnExit />}
      >
        <MenuRadioGroup
          value={botFilter}
          onValueChange={(value) => onBotFilterChange(parseSidebarBotFilter(String(value)))}
        >
          <MenuRadioItem value="all" closeOnClick>
            <span className="flex items-center gap-2">
              <UsersIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">
                <T>All threads</T>
              </span>
              <span className="flex size-3.5 shrink-0">
                <MenuRadioItemIndicator />
              </span>
            </span>
          </MenuRadioItem>
          <MenuRadioItem value="hide-bot" closeOnClick>
            <span className="flex items-start gap-2">
              <BotOffIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{gt`Hide assistant threads`}</span>
                <span className="block text-xs text-muted-foreground">
                  <T>Tasks and routines from assistants</T>
                </span>
              </span>
              <span className="mt-0.5 flex size-3.5 shrink-0">
                <MenuRadioItemIndicator />
              </span>
            </span>
          </MenuRadioItem>
        </MenuRadioGroup>

        <MenuRadioGroup
          value={botWorkspacesFilter}
          onValueChange={(value) =>
            onBotWorkspacesFilterChange(parseSidebarBotWorkspacesFilter(String(value)))
          }
        >
          <MenuRadioItem value="all" closeOnClick>
            <span className="flex items-center gap-2">
              <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">
                <T>All workspaces</T>
              </span>
              <span className="flex size-3.5 shrink-0">
                <MenuRadioItemIndicator />
              </span>
            </span>
          </MenuRadioItem>
          <MenuRadioItem value="hide-bot" closeOnClick>
            <span className="flex items-start gap-2">
              <FolderXIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{gt`Hide assistant workspaces`}</span>
                <span className="block text-xs text-muted-foreground">
                  <T>Working folders assistants create</T>
                </span>
              </span>
              <span className="mt-0.5 flex size-3.5 shrink-0">
                <MenuRadioItemIndicator />
              </span>
            </span>
          </MenuRadioItem>
        </MenuRadioGroup>

        <MenuSeparator />

        <MenuCheckboxItem
          variant="switch"
          checked={compactSidebarEnabled}
          closeOnClick={false}
          onCheckedChange={(checked) => updateClientSettings({ compactSidebarEnabled: checked })}
        >
          <span className="flex items-center gap-2">
            <Rows3Icon className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">
              <T>Compact sidebar</T>
            </span>
          </span>
        </MenuCheckboxItem>

        <MenuSub>
          <MenuSubTrigger>
            <EyeIcon />
            <MenuItemLabel>
              <T context="sidebar menu submenu for what each thread row shows">Display</T>
            </MenuItemLabel>
          </MenuSubTrigger>
          <MenuSubPopup className="w-[min(14.5rem,var(--available-width))]">
            <MenuGroup>
              <MenuGroupLabel>
                <T>Show in each row</T>
              </MenuGroupLabel>
              {SIDEBAR_DISPLAY_ITEM_IDS.map((itemId) => (
                <MenuCheckboxItem
                  key={itemId}
                  checked={isSidebarRowItemVisible(rowLayout, itemId)}
                  closeOnClick={false}
                  onCheckedChange={(checked) =>
                    updateClientSettings({
                      sidebarRowLayout: storedSidebarRowLayout(
                        setSidebarRowItemShown(rowLayout, itemId, checked),
                      ),
                    })
                  }
                >
                  {m(ITEM_BY_ID.get(itemId)?.label ?? itemId)}
                </MenuCheckboxItem>
              ))}
            </MenuGroup>
            <MenuSeparator />
            <MenuItem
              disabled={isDefaultSidebarRowLayout(rowLayout)}
              onClick={() =>
                updateClientSettings({
                  sidebarRowLayout: storedSidebarRowLayout(DEFAULT_SIDEBAR_ROW_LAYOUT),
                })
              }
            >
              <MenuItemLabel>
                <T>Reset to default</T>
              </MenuItemLabel>
            </MenuItem>
          </MenuSubPopup>
        </MenuSub>
      </MenuPopup>
    </Menu>
  );
}
