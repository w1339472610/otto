import type { AgentDockAction, AgentDockCompletedNotice, BotSnapshot } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { isElectron } from "~/env";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { useTheme } from "~/hooks/useTheme";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { useBotSpace } from "../messenger/useBotSpace";
import { AgentDockSurface } from "./AgentDockSurface";
import {
  AGENT_DOCK_COMPLETED_NOTICE_TTL_MS,
  buildAgentDockProjection,
  clampAgentDockQuickChatScale,
  clampAgentDockVerticalRatio,
  detectNewCompletedNotices,
  encodeAgentDockPinKey,
  pinnedAssistantsForEnvironment,
} from "./agentDockModel";

const MOBILE_WEB_DOCK_HIDE_QUERY = "(max-width: 767px), (pointer: coarse) and (max-height: 500px)";

export function AgentDockHost() {
  const settings = useClientSettings();
  const environmentId = usePrimaryEnvironmentId();
  const { resolvedTheme } = useTheme();
  const navigate = useNavigate();
  const isMobileViewport = useMediaQuery(MOBILE_WEB_DOCK_HIDE_QUERY);
  const hiddenOnMobileWeb = !isElectron && isMobileViewport;
  const dockActive = settings.agentDockEnabled && !hiddenOnMobileWeb;

  const { snapshot, command } = useBotSpace(dockActive);
  const [completedNotices, setCompletedNotices] = useState<readonly AgentDockCompletedNotice[]>([]);
  const previousSnapshotRef = useRef<BotSnapshot | null>(null);
  const noticeTimersRef = useRef(new Map<string, number>());

  const clearNoticeTimer = (id: string) => {
    const timer = noticeTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      noticeTimersRef.current.delete(id);
    }
  };

  const dismissNotice = (id: string) => {
    clearNoticeTimer(id);
    setCompletedNotices((current) => current.filter((notice) => notice.id !== id));
  };

  // Detect newly completed tasks / inbox items from live BotSnapshot transitions and schedule auto-dismiss timers.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Tracks cross-snapshot server completion transitions and manages external auto-dismiss timers.
  useEffect(() => {
    if (!dockActive || !snapshot) {
      previousSnapshotRef.current = snapshot;
      return;
    }
    const previous = previousSnapshotRef.current;
    previousSnapshotRef.current = snapshot;
    if (!settings.agentDockShowCompletedWork) return;
    const fresh = detectNewCompletedNotices({ previous, current: snapshot });
    if (fresh.length === 0) return;

    setCompletedNotices((current) => {
      const existingIds = new Set(current.map((notice) => notice.id));
      const added = fresh.filter((notice) => !existingIds.has(notice.id));
      if (added.length === 0) return current;
      for (const notice of added) {
        const timer = window.setTimeout(() => {
          noticeTimersRef.current.delete(notice.id);
          setCompletedNotices((items) => items.filter((item) => item.id !== notice.id));
        }, AGENT_DOCK_COMPLETED_NOTICE_TTL_MS);
        noticeTimersRef.current.set(notice.id, timer);
      }
      return [...current, ...added].slice(-3);
    });
  }, [dockActive, settings.agentDockShowCompletedWork, snapshot]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clears pending auto-dismiss timers on unmount.
  useEffect(() => {
    return () => {
      for (const timer of noticeTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      noticeTimersRef.current.clear();
    };
  }, []);

  const projection = buildAgentDockProjection({
    environmentId,
    settings,
    snapshot,
    completedNotices,
    theme: resolvedTheme,
  });
  const lastPushedInputsRef = useRef<{
    readonly environmentId: string | null;
    readonly enabled: boolean;
    readonly placement: typeof settings.agentDockPlacement;
    readonly displayId: string;
    readonly edge: typeof settings.agentDockEdge;
    readonly scale: number;
    readonly quickChatScale: number;
    readonly verticalRatio: number;
    readonly autoHide: boolean;
    readonly showEdgeStrip: boolean;
    readonly showCompletedWork: boolean;
    readonly showAgentsWithNewMessages: boolean;
    readonly pinnedByEnv: typeof settings.agentDockPinnedAssistantsByEnvironment;
    readonly snapshot: BotSnapshot | null;
    readonly completedNotices: readonly AgentDockCompletedNotice[];
    readonly theme: typeof resolvedTheme;
  } | null>(null);

  const handleAction = useEffectEvent((action: AgentDockAction) => {
    switch (action.type) {
      case "openAssistant": {
        if (action.channelId) {
          void navigate({ to: "/space", search: { channel: action.channelId } });
        } else {
          void command({ type: "openDm", assistantId: action.assistantId }).then(() => {
            void navigate({ to: "/space" });
          });
        }
        return;
      }
      case "openChannel": {
        void navigate({ to: "/space", search: { channel: action.channelId } });
        return;
      }
      case "openCompletedWork": {
        void navigate({ to: "/space", search: { channel: action.channelId } });
        return;
      }
      case "sendMessage": {
        const sendToChannel = async () => {
          let targetChannelId = action.channelId;
          if (!targetChannelId) {
            if (!action.assistantId) return;
            await command({ type: "openDm", assistantId: action.assistantId });
            targetChannelId = `dm-${action.assistantId}`;
          }
          await command({
            type: "postMessage",
            channelId: targetChannelId,
            text: action.text,
            ...(action.replyTo !== undefined ? { replyTo: action.replyTo } : {}),
          });
        };
        void sendToChannel();
        return;
      }
      case "answerChoice": {
        void command({
          type: "answerCard",
          channelId: action.channelId,
          seq: action.seq,
          answer: action.value ?? action.label,
        });
        return;
      }
      case "reactMessage": {
        void command({
          type: "toggleReaction",
          channelId: action.channelId,
          seq: action.seq,
          word: action.word,
        });
        return;
      }
      case "openThread": {
        void navigate({
          to: "/space",
          search: { channel: action.channelId, thread: action.seq },
        });
        return;
      }
      case "pinAssistant": {
        if (!environmentId) return;
        const pinKey = encodeAgentDockPinKey("assistant", action.assistantId);
        const current = pinnedAssistantsForEnvironment(settings, environmentId);
        if (current.includes(pinKey)) return;
        updateClientSettings({
          agentDockPinnedAssistantsByEnvironment: {
            ...settings.agentDockPinnedAssistantsByEnvironment,
            [environmentId]: [...current, pinKey],
          },
        });
        return;
      }
      case "unpinAssistant": {
        if (!environmentId) return;
        const pinKey = encodeAgentDockPinKey("assistant", action.assistantId);
        const current = pinnedAssistantsForEnvironment(settings, environmentId);
        if (!current.includes(pinKey)) return;
        updateClientSettings({
          agentDockPinnedAssistantsByEnvironment: {
            ...settings.agentDockPinnedAssistantsByEnvironment,
            [environmentId]: current.filter((id) => id !== pinKey),
          },
        });
        return;
      }
      case "pinChannel": {
        if (!environmentId) return;
        const pinKey = encodeAgentDockPinKey("channel", action.channelId);
        const current = pinnedAssistantsForEnvironment(settings, environmentId);
        if (current.includes(pinKey)) return;
        updateClientSettings({
          agentDockPinnedAssistantsByEnvironment: {
            ...settings.agentDockPinnedAssistantsByEnvironment,
            [environmentId]: [...current, pinKey],
          },
        });
        return;
      }
      case "unpinChannel": {
        if (!environmentId) return;
        const pinKey = encodeAgentDockPinKey("channel", action.channelId);
        const current = pinnedAssistantsForEnvironment(settings, environmentId);
        if (!current.includes(pinKey)) return;
        updateClientSettings({
          agentDockPinnedAssistantsByEnvironment: {
            ...settings.agentDockPinnedAssistantsByEnvironment,
            [environmentId]: current.filter((id) => id !== pinKey),
          },
        });
        return;
      }
      case "markRead": {
        void command({
          type: "markRead",
          channelId: action.channelId,
          seq: action.seq,
        });
        return;
      }
      case "setVerticalRatio": {
        updateClientSettings({
          agentDockVerticalRatio: clampAgentDockVerticalRatio(action.verticalRatio),
        });
        return;
      }
      case "setQuickChatScale": {
        updateClientSettings({
          agentDockQuickChatScale: clampAgentDockQuickChatScale(action.scale),
        });
        return;
      }
      case "dismissCompletedNotice": {
        dismissNotice(action.id);
        return;
      }
      case "openSettings": {
        void navigate({ to: "/settings/agent-dock" });
        return;
      }
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Pushes Agent Dock projection snapshots over Electron IPC to the overlay window.
  useEffect(() => {
    const bridge = window.desktopBridge?.agentDock;
    if (!isElectron || !bridge) return;
    const prev = lastPushedInputsRef.current;
    if (
      prev !== null &&
      prev.environmentId === environmentId &&
      prev.enabled === settings.agentDockEnabled &&
      prev.placement === settings.agentDockPlacement &&
      prev.displayId === settings.agentDockDisplayId &&
      prev.edge === settings.agentDockEdge &&
      prev.scale === settings.agentDockScale &&
      prev.quickChatScale === settings.agentDockQuickChatScale &&
      prev.verticalRatio === settings.agentDockVerticalRatio &&
      prev.autoHide === settings.agentDockAutoHide &&
      prev.showEdgeStrip === settings.agentDockShowEdgeStrip &&
      prev.showCompletedWork === settings.agentDockShowCompletedWork &&
      prev.showAgentsWithNewMessages === settings.agentDockShowAgentsWithNewMessages &&
      prev.pinnedByEnv === settings.agentDockPinnedAssistantsByEnvironment &&
      prev.snapshot === snapshot &&
      prev.completedNotices === completedNotices &&
      prev.theme === resolvedTheme
    ) {
      return;
    }
    lastPushedInputsRef.current = {
      environmentId,
      enabled: settings.agentDockEnabled,
      placement: settings.agentDockPlacement,
      displayId: settings.agentDockDisplayId,
      edge: settings.agentDockEdge,
      scale: settings.agentDockScale,
      quickChatScale: settings.agentDockQuickChatScale,
      verticalRatio: settings.agentDockVerticalRatio,
      autoHide: settings.agentDockAutoHide,
      showEdgeStrip: settings.agentDockShowEdgeStrip,
      showCompletedWork: settings.agentDockShowCompletedWork,
      showAgentsWithNewMessages: settings.agentDockShowAgentsWithNewMessages,
      pinnedByEnv: settings.agentDockPinnedAssistantsByEnvironment,
      snapshot,
      completedNotices,
      theme: resolvedTheme,
    };
    void bridge.pushProjection(projection);
  }, [
    projection,
    environmentId,
    settings.agentDockEnabled,
    settings.agentDockPlacement,
    settings.agentDockDisplayId,
    settings.agentDockEdge,
    settings.agentDockScale,
    settings.agentDockQuickChatScale,
    settings.agentDockVerticalRatio,
    settings.agentDockAutoHide,
    settings.agentDockShowEdgeStrip,
    settings.agentDockShowCompletedWork,
    settings.agentDockShowAgentsWithNewMessages,
    settings.agentDockPinnedAssistantsByEnvironment,
    snapshot,
    completedNotices,
    resolvedTheme,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribes to Agent Dock actions forwarded over Electron IPC from the overlay window.
  useEffect(() => {
    const bridge = window.desktopBridge?.agentDock;
    if (!isElectron || !bridge) return;
    return bridge.onAction((action) => {
      handleAction(action);
    });
  }, []);

  if (!dockActive) return null;

  // On Desktop with "overlay" placement, the floating BrowserWindow renders the dock instead.
  const renderedInDesktopOverlay =
    isElectron &&
    Boolean(window.desktopBridge?.agentDock) &&
    settings.agentDockPlacement === "overlay";
  if (renderedInDesktopOverlay) return null;

  return <AgentDockSurface projection={projection} overlay={false} onAction={handleAction} />;
}
