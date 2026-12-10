import { Equal } from "effect";
import { T, useGT, useMessages } from "gt-react";
import { BotOffIcon, EyeIcon, SlidersHorizontalIcon, UsersIcon } from "lucide-react";
import { useState } from "react";

import type { BotAssistant } from "@t3tools/contracts";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { BotFace } from "../messenger/Faces";
import { useBotSpace } from "../messenger/useBotSpace";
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
  collectSidebarBotAssistants,
  isSidebarRowItemVisible,
  parseSidebarBotFilter,
  setSidebarRowItemShown,
  SIDEBAR_DISPLAY_ITEM_IDS,
  type SidebarBotFilter,
  type SidebarBotThread,
  sidebarBotFilterAssistantId,
} from "./sidebarViewOptions";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

export interface SidebarViewOptionsMenuProps {
  readonly botFilter: SidebarBotFilter;
  readonly onBotFilterChange: (filter: SidebarBotFilter) => void;
  readonly threads: ReadonlyArray<SidebarBotThread>;
}

const ITEM_BY_ID = new Map<SidebarRowItemId, (typeof SIDEBAR_ROW_ITEMS)[number]>(
  SIDEBAR_ROW_ITEMS.map((item) => [item.id, item]),
);

export function SidebarViewOptionsMenu({
  botFilter,
  onBotFilterChange,
  threads,
}: SidebarViewOptionsMenuProps) {
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const storedRowLayout = useClientSettings((settings) => settings.sidebarRowLayout);
  const rowLayout = resolveSidebarRowLayout(storedRowLayout);
  // The bot space streams whole snapshots, so the sidebar reads it only while this menu is open.
  const botSpace = useBotSpace(open);
  // What was read outlasts the subscription, so the trigger keeps naming a filtered assistant.
  const [knownAssistants, setKnownAssistants] = useState<readonly BotAssistant[] | null>(null);
  const snapshotAssistants = botSpace.snapshot?.assistants ?? null;
  if (snapshotAssistants !== null && !Equal.equals(knownAssistants, snapshotAssistants)) {
    setKnownAssistants(snapshotAssistants);
  }
  const assistants = collectSidebarBotAssistants(knownAssistants, threads, botFilter);

  const activeAssistantId = sidebarBotFilterAssistantId(botFilter);
  const activeFilterLabel =
    botFilter === "hide-bot"
      ? gt`Hide assistant threads`
      : activeAssistantId === null
        ? null
        : (assistants.find((assistant) => assistant.id === activeAssistantId)?.name ??
          activeAssistantId);

  return (
    <Menu open={open} onOpenChange={setOpen}>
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
          {assistants.length > 0 ? (
            <>
              <MenuSeparator />
              <MenuGroup>
                <MenuGroupLabel>
                  <T>Assistants</T>
                </MenuGroupLabel>
                {assistants.map((assistant) => (
                  <MenuRadioItem
                    key={assistant.id}
                    value={`assistant:${assistant.id}`}
                    closeOnClick
                  >
                    <span className="flex items-center gap-2">
                      <BotFace
                        seed={assistant.id}
                        ink={assistant.avatarInk}
                        shape={assistant.avatarShape}
                        eyes={assistant.avatarEyes}
                        emoji={assistant.avatarEmoji}
                        image={assistant.avatarImage}
                        size={16}
                      />
                      <span className="min-w-0 flex-1 truncate">{assistant.name}</span>
                      <span className="flex size-3.5 shrink-0">
                        <MenuRadioItemIndicator />
                      </span>
                    </span>
                  </MenuRadioItem>
                ))}
              </MenuGroup>
            </>
          ) : null}
        </MenuRadioGroup>

        <MenuSeparator />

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
