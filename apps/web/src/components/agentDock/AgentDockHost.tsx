import type { AgentDockAction, AgentDockCompletedNotice, BotSnapshot } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { isElectron } from "~/env";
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
} from "./agentDockModel";

export function AgentDockHost() {
  const settings = useClientSettings();
  const environmentId = usePrimaryEnvironmentId();
  const { resolvedTheme } = useTheme();
  const navigate = useNavigate();

  const { snapshot, command } = useBotSpace(settings.agentDockEnabled);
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
    if (!settings.agentDockEnabled || !snapshot) {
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
  }, [settings.agentDockEnabled, settings.agentDockShowCompletedWork, snapshot]);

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
      case "openCompletedWork": {
        void navigate({ to: "/space", search: { channel: action.channelId } });
        return;
      }
      case "sendMessage": {
        const sendToChannel = async () => {
          let targetChannelId = action.channelId;
          if (!targetChannelId) {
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
        const current = settings.agentDockPinnedAssistantsByEnvironment[environmentId] ?? [];
        if (current.includes(action.assistantId)) return;
        updateClientSettings({
          agentDockPinnedAssistantsByEnvironment: {
            ...settings.agentDockPinnedAssistantsByEnvironment,
            [environmentId]: [...current, action.assistantId],
          },
        });
        return;
      }
      case "unpinAssistant": {
        if (!environmentId) return;
        const current = settings.agentDockPinnedAssistantsByEnvironment[environmentId] ?? [];
        if (!current.includes(action.assistantId)) return;
        updateClientSettings({
          agentDockPinnedAssistantsByEnvironment: {
            ...settings.agentDockPinnedAssistantsByEnvironment,
            [environmentId]: current.filter((id) => id !== action.assistantId),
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
    void bridge.pushProjection(projection);
  }, [projection]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribes to Agent Dock actions forwarded over Electron IPC from the overlay window.
  useEffect(() => {
    const bridge = window.desktopBridge?.agentDock;
    if (!isElectron || !bridge) return;
    return bridge.onAction((action) => {
      handleAction(action);
    });
  }, []);

  if (!settings.agentDockEnabled) return null;

  // On Desktop with "overlay" placement, the floating BrowserWindow renders the dock instead.
  const renderedInDesktopOverlay =
    isElectron &&
    Boolean(window.desktopBridge?.agentDock) &&
    settings.agentDockPlacement === "overlay";
  if (renderedInDesktopOverlay) return null;

  return <AgentDockSurface projection={projection} overlay={false} onAction={handleAction} />;
}
