import type {
  AgentDockAction,
  AgentDockOverlayPointerPolicy,
  AgentDockProjection,
} from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { AgentDockSurface } from "../components/agentDock/AgentDockSurface";

function AgentDockOverlayPage() {
  const [projection, setProjection] = useState<AgentDockProjection | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps the Electron overlay document root transparent while mounted.
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlBg = html.style.background;
    const prevBodyBg = body.style.background;
    html.style.background = "transparent";
    body.style.background = "transparent";
    return () => {
      html.style.background = prevHtmlBg;
      body.style.background = prevBodyBg;
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribes to Electron IPC projections pushed by the main window.
  useEffect(() => {
    const bridge = window.desktopBridge?.agentDock;
    if (!bridge) return;
    let active = true;
    void bridge.getProjection().then((initial) => {
      if (active && initial) setProjection(initial);
    });
    const unsubscribe = bridge.onProjection((next) => {
      setProjection(next);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const handleAction = (action: AgentDockAction) => {
    void window.desktopBridge?.agentDock?.dispatchAction(action);
  };

  const handleOverlayPointerPolicy = (policy: AgentDockOverlayPointerPolicy) => {
    void window.desktopBridge?.agentDock?.setOverlayPointerPolicy(policy);
  };

  if (!projection || !projection.settings.enabled) return null;

  return (
    <AgentDockSurface
      projection={projection}
      overlay={true}
      onAction={handleAction}
      onOverlayPointerPolicy={handleOverlayPointerPolicy}
    />
  );
}

export const Route = createFileRoute("/agent-dock")({
  component: AgentDockOverlayPage,
});
