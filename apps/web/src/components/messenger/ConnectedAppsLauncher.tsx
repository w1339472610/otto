import { useGT } from "gt-react";
import { PlugIcon, ServerIcon } from "lucide-react";
import { memo, useState } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuItem } from "../ui/sidebar";
import { adaptBotAssistants } from "./adaptBotSnapshot";
import {
  CONNECTED_APPS_CATALOG,
  type ConnectedAppItem,
  type CustomMcpServerItem,
} from "./connectedAppsCatalog";
import { type BotAppAccessMap, ConnectedAppsDialog } from "./ConnectedAppsDialog";
import { showUndoToast, useMessengerUiState } from "./messengerUiStore";
import { useBotSpace } from "./useBotSpace";
import { type ConnectedAppsController, useConnectedApps } from "./useConnectedApps";

const CHIP_BADGE_LIMIT = 3;

type ChipBadge = ConnectedAppItem | CustomMcpServerItem;

/** A custom MCP server has no brand colors or glyph and shows a neutral server icon. */
function isCatalogApp(badge: ChipBadge): badge is ConnectedAppItem {
  return "badgeBg" in badge;
}

/** What the chip recommends while nothing is connected yet. */
const PREVIEW_BADGES: ReadonlyArray<ChipBadge> = ["notion", "composio", "fastmail"].flatMap((id) =>
  CONNECTED_APPS_CATALOG.filter((item) => item.id === id),
);

function resolveChipBadges(
  connectedCatalogIds: ReadonlyArray<string>,
  customServers: ReadonlyArray<CustomMcpServerItem>,
): ReadonlyArray<ChipBadge> {
  const connected = [
    ...CONNECTED_APPS_CATALOG.filter((app) => connectedCatalogIds.includes(app.id)),
    ...customServers,
  ];
  return (connected.length === 0 ? PREVIEW_BADGES : connected).slice(0, CHIP_BADGE_LIMIT);
}

function ConnectedAppsChip({
  badges,
  connectedCount,
  onClick,
}: {
  readonly badges: ReadonlyArray<ChipBadge>;
  readonly connectedCount: number;
  readonly onClick: () => void;
}) {
  const gt = useGT();
  const label = gt`Connected apps`;
  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            aria-haspopup="dialog"
            onClick={onClick}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-sidebar-border/85 bg-sidebar-foreground/3 px-2 text-sidebar-muted-foreground outline-hidden transition-colors duration-120 hover:border-sidebar-foreground/18 hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @max-[13rem]/sidebar-utility:gap-1 @max-[13rem]/sidebar-utility:px-1.5"
          >
            <PlugIcon size={13} className="shrink-0" aria-hidden="true" />
            <span className="inline-flex items-center" aria-hidden="true">
              {badges.map((badge, index) => (
                <span
                  key={badge.id}
                  className={cn(
                    "grid size-4 place-items-center rounded-sm text-4xs font-bold outline-1 outline-sidebar",
                    index > 0 && "-ml-0.75",
                    connectedCount > 0 && index === 2 && "@max-[13rem]/sidebar-utility:hidden",
                    !isCatalogApp(badge) &&
                      "bg-sidebar-control-surface text-sidebar-muted-foreground",
                  )}
                  style={
                    !isCatalogApp(badge)
                      ? undefined
                      : { background: badge.badgeBg, color: badge.badgeFg }
                  }
                >
                  {isCatalogApp(badge) ? badge.glyph : <ServerIcon className="size-2.5" />}
                </span>
              ))}
            </span>
            {connectedCount > 0 ? (
              <span
                aria-hidden="true"
                className="text-2xs font-medium tabular-nums text-sidebar-foreground"
              >
                {connectedCount}
              </span>
            ) : null}
          </button>
        }
        label={label}
      />
    </SidebarMenuItem>
  );
}

/** Mounted only while open, so a closed launcher never re-renders on bot snapshots. */
function ConnectedAppsAccessDialog({
  isMock,
  controller,
  mockBotAppAccess,
  onChangeMockBotAppAccess,
  onClose,
}: {
  readonly isMock: boolean;
  readonly controller: ConnectedAppsController;
  readonly mockBotAppAccess: BotAppAccessMap;
  readonly onChangeMockBotAppAccess: (
    update: (current: BotAppAccessMap) => BotAppAccessMap,
  ) => void;
  readonly onClose: () => void;
}) {
  const botSpace = useBotSpace(!isMock);
  const mockAssistants = useMessengerUiState().mockSpace.assistants;
  const handleClose = useStableCallback(onClose);
  const liveSnapshot = isMock ? null : botSpace.snapshot;
  const appIds = [
    ...controller.connectedCatalogIds,
    ...controller.customServers.map((server) => server.id),
  ];
  const botAccess: BotAppAccessMap =
    liveSnapshot !== null
      ? Object.fromEntries(
          appIds.map((appId) => {
            const assistants = liveSnapshot.assistants;
            const allowed = assistants
              .filter((assistant) => !(assistant.disabledMcpServers ?? []).includes(appId))
              .map((assistant) => assistant.id);
            return [appId, allowed.length === assistants.length ? "all" : allowed] as const;
          }),
        )
      : mockBotAppAccess;

  const handleChangeBotAccess = (appId: string, access: "all" | ReadonlyArray<string>) => {
    if (liveSnapshot === null) {
      onChangeMockBotAppAccess((current) => ({ ...current, [appId]: access }));
      return;
    }
    const allowedSet = access === "all" ? null : new Set(access);
    for (const assistant of liveSnapshot.assistants) {
      const currentDisabled = assistant.disabledMcpServers ?? [];
      const shouldDisable = allowedSet !== null && !allowedSet.has(assistant.id);
      const isDisabled = currentDisabled.includes(appId);
      if (shouldDisable === isDisabled) continue;
      const nextDisabled = shouldDisable
        ? [...currentDisabled, appId]
        : currentDisabled.filter((id) => id !== appId);
      const { disabledMcpServers: _prev, ...rest } = assistant;
      void botSpace
        .command({
          type: "saveAssistant",
          assistant: nextDisabled.length > 0 ? { ...rest, disabledMcpServers: nextDisabled } : rest,
        })
        .then((err) => {
          if (err !== null) showUndoToast(`更新权限失败：${err}`);
        });
    }
  };

  return (
    <ConnectedAppsDialog
      open
      onClose={handleClose}
      assistants={
        isMock
          ? mockAssistants
          : liveSnapshot === null
            ? []
            : adaptBotAssistants(liveSnapshot.assistants)
      }
      controller={controller}
      botAccess={botAccess}
      onChangeBotAccess={handleChangeBotAccess}
    />
  );
}

function EnabledConnectedAppsLauncher({ isMock }: { readonly isMock: boolean }) {
  const connectedApps = useConnectedApps(isMock);
  const [appsOpen, setAppsOpen] = useState(false);
  const [mockBotAppAccess, setMockBotAppAccess] = useState<BotAppAccessMap>({});

  return (
    <>
      <ConnectedAppsChip
        badges={resolveChipBadges(connectedApps.connectedCatalogIds, connectedApps.customServers)}
        connectedCount={
          connectedApps.connectedCatalogIds.length + connectedApps.customServers.length
        }
        onClick={() => setAppsOpen(true)}
      />
      {appsOpen ? (
        <ConnectedAppsAccessDialog
          isMock={isMock}
          controller={connectedApps}
          mockBotAppAccess={mockBotAppAccess}
          onChangeMockBotAppAccess={setMockBotAppAccess}
          onClose={() => setAppsOpen(false)}
        />
      ) : null}
    </>
  );
}

/** The connected-apps chip in the bot sidebar footer; off unless its Labs switch is on. */
export const ConnectedAppsLauncher = memo(function ConnectedAppsLauncher({
  isMock,
}: {
  readonly isMock: boolean;
}) {
  const connectedAppsEnabled = useClientSettings((settings) => settings.connectedAppsEnabled);
  return connectedAppsEnabled ? <EnabledConnectedAppsLauncher isMock={isMock} /> : null;
});
