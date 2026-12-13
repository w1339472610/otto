import {
  AGENT_DOCK_FOLLOW_MAIN_DISPLAY_ID,
  MAX_AGENT_DOCK_SCALE,
  MAX_AGENT_DOCK_QUICK_CHAT_SCALE,
  MIN_AGENT_DOCK_SCALE,
  MIN_AGENT_DOCK_QUICK_CHAT_SCALE,
  type AgentDockEdge,
  type AgentDockPlacement,
  type BotAssistant,
  type BotChannel,
  type DesktopDisplayInfo,
} from "@t3tools/contracts";
import { part, plural, T, useGT } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { isElectron } from "~/env";
import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { usePrimaryEnvironmentId } from "~/state/environments";
import {
  clampAgentDockQuickChatScale,
  clampAgentDockScale,
  decodeAgentDockPinKey,
  encodeAgentDockPinKey,
  isGroupBotChannel,
  pinnedAssistantsForEnvironment,
} from "../agentDock/agentDockModel";
import { adaptBotAssistants } from "../messenger/adaptBotSnapshot";
import { AssistantFace, RoomFace } from "../messenger/Faces";
import { ME, type MxRoom } from "../messenger/messengerModel";
import "../messenger/messenger.css";
import { useBotSpace } from "../messenger/useBotSpace";
import { Button } from "../ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { SelectButton } from "../ui/select";
import { Switch } from "../ui/switch";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function AgentDockSettings() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const environmentId = usePrimaryEnvironmentId();
  const settings = useClientSettings((current) => ({
    agentDockEnabled: current.agentDockEnabled,
    agentDockPlacement: current.agentDockPlacement,
    agentDockDisplayId: current.agentDockDisplayId,
    agentDockEdge: current.agentDockEdge,
    agentDockScale: current.agentDockScale,
    agentDockQuickChatScale: current.agentDockQuickChatScale,
    agentDockAutoHide: current.agentDockAutoHide,
    agentDockShowEdgeStrip: current.agentDockShowEdgeStrip,
    agentDockShowCompletedWork: current.agentDockShowCompletedWork,
    agentDockShowAgentsWithNewMessages: current.agentDockShowAgentsWithNewMessages,
    agentDockPinnedAssistantsByEnvironment: current.agentDockPinnedAssistantsByEnvironment,
  }));

  const { snapshot } = useBotSpace(true);
  const [displays, setDisplays] = useState<readonly DesktopDisplayInfo[]>([]);
  const hasDesktopOverlay = isElectron && Boolean(window.desktopBridge?.agentDock);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribes to Electron screen display list changes while Settings is open.
  useEffect(() => {
    const bridge = window.desktopBridge?.agentDock;
    if (!isElectron || !bridge) return;
    let active = true;
    void bridge.listDisplays().then((list) => {
      if (active) setDisplays(list);
    });
    const unsubscribe = bridge.onDisplaysChanged((next) => {
      setDisplays(next);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const effectivePlacement: AgentDockPlacement = hasDesktopOverlay
    ? settings.agentDockPlacement
    : "window";

  const pinnedKeys = pinnedAssistantsForEnvironment(settings, environmentId);
  const pinnedSet = new Set(pinnedKeys);
  const assistants = snapshot?.assistants ?? [];
  const mxAssistants = adaptBotAssistants(assistants);
  const mxAssistantById = new Map(mxAssistants.map((assistant) => [assistant.id, assistant]));
  const assistantById = new Map(assistants.map((assistant) => [assistant.id, assistant]));
  const allAssistantIds = assistants.map((assistant) => assistant.id);
  const groupChannels = (snapshot?.channels ?? []).filter(isGroupBotChannel);
  const channelById = new Map(groupChannels.map((channel) => [channel.id, channel]));

  type DockEntry =
    | {
        readonly kind: "assistant";
        readonly pinKey: string;
        readonly assistant: BotAssistant;
      }
    | {
        readonly kind: "channel";
        readonly pinKey: string;
        readonly channel: BotChannel;
        readonly memberCount: number;
      };

  const toChannelEntry = (channel: BotChannel): DockEntry => ({
    kind: "channel",
    pinKey: encodeAgentDockPinKey("channel", channel.id),
    channel,
    memberCount:
      channel.memberIds !== undefined
        ? channel.memberIds.filter((id) => assistantById.has(id)).length
        : assistants.length,
  });

  const sortedEntries: DockEntry[] = [];
  const includedPinKeys = new Set<string>();
  for (const rawKey of pinnedKeys) {
    const { kind, id } = decodeAgentDockPinKey(rawKey);
    const pinKey = encodeAgentDockPinKey(kind, id);
    if (includedPinKeys.has(pinKey)) continue;
    if (kind === "channel") {
      const channel = channelById.get(id);
      if (channel) {
        sortedEntries.push(toChannelEntry(channel));
        includedPinKeys.add(pinKey);
      }
    } else {
      const assistant = assistantById.get(id);
      if (assistant) {
        sortedEntries.push({ kind: "assistant", pinKey, assistant });
        includedPinKeys.add(pinKey);
      }
    }
  }
  for (const assistant of assistants) {
    const pinKey = encodeAgentDockPinKey("assistant", assistant.id);
    if (includedPinKeys.has(pinKey)) continue;
    sortedEntries.push({ kind: "assistant", pinKey, assistant });
    includedPinKeys.add(pinKey);
  }
  for (const channel of groupChannels) {
    const pinKey = encodeAgentDockPinKey("channel", channel.id);
    if (includedPinKeys.has(pinKey)) continue;
    sortedEntries.push(toChannelEntry(channel));
    includedPinKeys.add(pinKey);
  }

  const updatePinnedKeys = (nextKeys: readonly string[]) => {
    if (!environmentId) return;
    updateClientSettings({
      agentDockPinnedAssistantsByEnvironment: {
        ...settings.agentDockPinnedAssistantsByEnvironment,
        [environmentId]: nextKeys,
      },
    });
  };

  const togglePinned = (pinKey: string, pinned: boolean) => {
    if (pinned) {
      if (pinnedSet.has(pinKey)) return;
      updatePinnedKeys([...pinnedKeys, pinKey]);
    } else {
      updatePinnedKeys(pinnedKeys.filter((id) => id !== pinKey));
    }
  };

  const movePinned = (pinKey: string, delta: -1 | 1) => {
    const index = pinnedKeys.indexOf(pinKey);
    if (index === -1) return;
    const target = index + delta;
    if (target < 0 || target >= pinnedKeys.length) return;
    const next = [...pinnedKeys];
    const [moved] = next.splice(index, 1);
    if (moved === undefined) return;
    next.splice(target, 0, moved);
    updatePinnedKeys(next);
  };

  const placementLabel =
    effectivePlacement === "overlay" ? gt`Above other apps` : gt`In main window`;

  const selectedDisplay = displays.find((display) => display.id === settings.agentDockDisplayId);
  const displayLabel =
    settings.agentDockDisplayId === AGENT_DOCK_FOLLOW_MAIN_DISPLAY_ID || !selectedDisplay
      ? gt`Follow main window`
      : selectedDisplay.primary
        ? `${selectedDisplay.label} (${gt`Primary`})`
        : selectedDisplay.label;

  const edgeLabel = settings.agentDockEdge === "left" ? gt`Left` : gt`Right`;
  const scalePercent = Math.round(clampAgentDockScale(settings.agentDockScale) * 100);
  const quickChatScalePercent = Math.round(
    clampAgentDockQuickChatScale(settings.agentDockQuickChatScale) * 100,
  );

  return (
    <SettingsPageContainer>
      <SettingsSection title={gt`Behavior`}>
        <SettingsRow
          {...setting("agent-dock-enabled")}
          title={gt`Show Agent Dock`}
          description={gt`Show your agents along the edge of the screen for quick chat anytime.`}
          control={
            <Switch
              checked={settings.agentDockEnabled}
              onCheckedChange={(checked) => updateClientSettings({ agentDockEnabled: checked })}
              aria-label={gt`Show Agent Dock`}
            />
          }
        />

        <SettingsRow
          {...setting("agent-dock-placement")}
          title={gt`Position`}
          description={
            hasDesktopOverlay
              ? gt`When set to "Above other apps", the dock stays visible even while the app is in the background.`
              : gt`Desktop overlay requires the desktop app. In browsers, the dock is shown inside the main window.`
          }
          control={
            <Menu>
              <MenuTrigger
                render={
                  <SelectButton size="sm" disabled={!hasDesktopOverlay} aria-label={gt`Position`}>
                    {placementLabel}
                  </SelectButton>
                }
              />
              <MenuPopup align="end">
                <MenuRadioGroup
                  value={effectivePlacement}
                  onValueChange={(value) => {
                    if (value === "overlay" || value === "window") {
                      updateClientSettings({ agentDockPlacement: value });
                    }
                  }}
                >
                  <MenuRadioItem value="overlay">
                    <T>Above other apps</T>
                  </MenuRadioItem>
                  <MenuRadioItem value="window">
                    <T>In main window</T>
                  </MenuRadioItem>
                </MenuRadioGroup>
              </MenuPopup>
            </Menu>
          }
        />

        <SettingsRow
          {...setting("agent-dock-display")}
          title={gt`Display`}
          description={gt`If that display is disconnected, the dock moves to the display with the main window.`}
          control={
            <Menu>
              <MenuTrigger
                render={
                  <SelectButton
                    size="sm"
                    disabled={!hasDesktopOverlay || effectivePlacement !== "overlay"}
                    aria-label={gt`Display`}
                  >
                    {displayLabel}
                  </SelectButton>
                }
              />
              <MenuPopup align="end">
                <MenuRadioGroup
                  value={settings.agentDockDisplayId}
                  onValueChange={(value) =>
                    updateClientSettings({ agentDockDisplayId: String(value) })
                  }
                >
                  <MenuRadioItem value={AGENT_DOCK_FOLLOW_MAIN_DISPLAY_ID}>
                    <T>Follow main window</T>
                  </MenuRadioItem>
                  {displays.map((display) => (
                    <MenuRadioItem key={display.id} value={display.id}>
                      {display.primary ? `${display.label} (${gt`Primary`})` : display.label}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuPopup>
            </Menu>
          }
        />

        <SettingsRow
          {...setting("agent-dock-edge")}
          title={gt`Screen edge`}
          description={gt`Drag the dock up or down to move it along the screen edge.`}
          control={
            <Menu>
              <MenuTrigger
                render={
                  <SelectButton size="sm" aria-label={gt`Screen edge`}>
                    {edgeLabel}
                  </SelectButton>
                }
              />
              <MenuPopup align="end">
                <MenuRadioGroup
                  value={settings.agentDockEdge}
                  onValueChange={(value) => {
                    if (value === "left" || value === "right") {
                      updateClientSettings({ agentDockEdge: value as AgentDockEdge });
                    }
                  }}
                >
                  <MenuRadioItem value="right">
                    <T>Right</T>
                  </MenuRadioItem>
                  <MenuRadioItem value="left">
                    <T>Left</T>
                  </MenuRadioItem>
                </MenuRadioGroup>
              </MenuPopup>
            </Menu>
          }
        />

        <div {...setting("agent-dock-scale")} className="flex flex-col gap-2.5 px-4 py-3.5">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="text-sm font-medium text-foreground">
                <T>Dock size</T>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                <T>
                  Drag to resize the dock shown above other apps. In the main window, the dock
                  follows the interface size.
                </T>
              </p>
            </div>
            <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
              {scalePercent}%
            </span>
          </div>
          <input
            type="range"
            min={Math.round(MIN_AGENT_DOCK_SCALE * 100)}
            max={Math.round(MAX_AGENT_DOCK_SCALE * 100)}
            step={5}
            value={scalePercent}
            aria-label={gt`Dock size`}
            className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-muted accent-primary"
            onChange={(event) => {
              const nextScale = clampAgentDockScale(Number(event.target.value) / 100);
              updateClientSettings({ agentDockScale: nextScale });
            }}
          />
        </div>

        <div
          {...setting("agent-dock-quick-chat-size")}
          className="flex flex-col gap-2.5 px-4 py-3.5"
        >
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="text-sm font-medium text-foreground">
                <T>Quick chat size</T>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                <T>Drag the bottom-right corner in quick chat, or set the default here.</T>
              </p>
            </div>
            <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
              {quickChatScalePercent}%
            </span>
          </div>
          <input
            type="range"
            min={Math.round(MIN_AGENT_DOCK_QUICK_CHAT_SCALE * 100)}
            max={Math.round(MAX_AGENT_DOCK_QUICK_CHAT_SCALE * 100)}
            step={5}
            value={quickChatScalePercent}
            aria-label={gt`Quick chat size`}
            className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-muted accent-primary"
            onChange={(event) => {
              const nextScale = clampAgentDockQuickChatScale(Number(event.target.value) / 100);
              updateClientSettings({ agentDockQuickChatScale: nextScale });
            }}
          />
        </div>

        <SettingsRow
          {...setting("agent-dock-auto-hide")}
          title={gt`Hide when not in use`}
          description={gt`The dock slides into the edge. Move your pointer to the edge to reveal it.`}
          control={
            <Switch
              checked={settings.agentDockAutoHide}
              onCheckedChange={(checked) => updateClientSettings({ agentDockAutoHide: checked })}
              aria-label={gt`Hide when not in use`}
            />
          }
        />

        <SettingsRow
          {...setting("agent-dock-edge-strip")}
          title={gt`Show thin strip at edge`}
          description={gt`Leave a thin strip at the edge while hidden. Move your pointer near it to reveal the dock; a colorful wave passes along it when an agent asks you a question.`}
          control={
            <Switch
              checked={settings.agentDockShowEdgeStrip}
              disabled={!settings.agentDockAutoHide}
              onCheckedChange={(checked) =>
                updateClientSettings({ agentDockShowEdgeStrip: checked })
              }
              aria-label={gt`Show thin strip at edge`}
            />
          }
        />

        <SettingsRow
          {...setting("agent-dock-completed-work")}
          title={gt`Show completed work`}
          description={gt`Finished results from agents appear briefly beside the dock.`}
          control={
            <Switch
              checked={settings.agentDockShowCompletedWork}
              onCheckedChange={(checked) =>
                updateClientSettings({ agentDockShowCompletedWork: checked })
              }
              aria-label={gt`Show completed work`}
            />
          }
        />

        <SettingsRow
          {...setting("agent-dock-new-messages")}
          title={gt`Show agents with new messages`}
          description={gt`Agents or channels not pinned to the dock appear temporarily when they have new messages or are waiting for your reply.`}
          control={
            <Switch
              checked={settings.agentDockShowAgentsWithNewMessages}
              onCheckedChange={(checked) =>
                updateClientSettings({ agentDockShowAgentsWithNewMessages: checked })
              }
              aria-label={gt`Show agents with new messages`}
            />
          }
        />
      </SettingsSection>

      <SettingsSection title={gt`Agents & Channels in Dock`}>
        <div className="px-4 py-2.5 text-xs text-muted-foreground">
          <T>Trima agents and channels. Each server has its own dock.</T>
        </div>
        {sortedEntries.length === 0 ? (
          <div className="px-4 py-4 text-sm text-muted-foreground">
            <T>This server has no agents or channels yet.</T>
          </div>
        ) : (
          sortedEntries.map((entry) => {
            const isPinned = pinnedSet.has(entry.pinKey);
            const pinnedIndex = pinnedKeys.indexOf(entry.pinKey);
            if (entry.kind === "channel") {
              const count = entry.memberCount;
              const room: MxRoom = {
                id: entry.channel.id,
                kind: "channel",
                title: entry.channel.name,
                members: [ME, ...(entry.channel.memberIds ?? allAssistantIds)],
                ...(entry.channel.avatar === undefined ? {} : { avatar: entry.channel.avatar }),
                lastAt: 0,
                unread: 0,
              };
              return (
                <SettingsRow
                  key={entry.pinKey}
                  title={
                    <span className="inline-flex items-center gap-2">
                      <RoomFace size={20} room={room} assistants={mxAssistants} />
                      <span>{entry.channel.name}</span>
                    </span>
                  }
                  description={gt`Channel · ${plural({ count }, { one: part`${{ count }} agent`, other: part`${{ count }} agents` })}`}
                  control={
                    <div className="flex items-center gap-1.5">
                      {isPinned ? (
                        <>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            disabled={pinnedIndex <= 0}
                            aria-label={gt`Move up`}
                            onClick={() => movePinned(entry.pinKey, -1)}
                          >
                            <ArrowUpIcon className="size-3.5" />
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            disabled={pinnedIndex < 0 || pinnedIndex >= pinnedKeys.length - 1}
                            aria-label={gt`Move down`}
                            onClick={() => movePinned(entry.pinKey, 1)}
                          >
                            <ArrowDownIcon className="size-3.5" />
                          </Button>
                        </>
                      ) : null}
                      <Switch
                        checked={isPinned}
                        onCheckedChange={(checked) => togglePinned(entry.pinKey, checked)}
                        aria-label={entry.channel.name}
                      />
                    </div>
                  }
                />
              );
            }
            return (
              <SettingsRow
                key={entry.pinKey}
                title={
                  <span className="inline-flex items-center gap-2">
                    <AssistantFace assistant={mxAssistantById.get(entry.assistant.id)} size={20} />
                    <span>{entry.assistant.name}</span>
                  </span>
                }
                description={entry.assistant.tagline || undefined}
                control={
                  <div className="flex items-center gap-1.5">
                    {isPinned ? (
                      <>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          disabled={pinnedIndex <= 0}
                          aria-label={gt`Move up`}
                          onClick={() => movePinned(entry.pinKey, -1)}
                        >
                          <ArrowUpIcon className="size-3.5" />
                        </Button>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          disabled={pinnedIndex < 0 || pinnedIndex >= pinnedKeys.length - 1}
                          aria-label={gt`Move down`}
                          onClick={() => movePinned(entry.pinKey, 1)}
                        >
                          <ArrowDownIcon className="size-3.5" />
                        </Button>
                      </>
                    ) : null}
                    <Switch
                      checked={isPinned}
                      onCheckedChange={(checked) => togglePinned(entry.pinKey, checked)}
                      aria-label={entry.assistant.name}
                    />
                  </div>
                }
              />
            );
          })
        )}
      </SettingsSection>
    </SettingsPageContainer>
  );
}
