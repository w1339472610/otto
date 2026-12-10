import type {
  AgentDockAction,
  AgentDockOverlayPointerPolicy,
  AgentDockProjection,
} from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { AgentDockSurface } from "../components/agentDock/AgentDockSurface";

function handleAgentDockAction(action: AgentDockAction) {
  void window.desktopBridge?.agentDock?.dispatchAction(action);
}

function handleAgentDockOverlayPointerPolicy(policy: AgentDockOverlayPointerPolicy) {
  void window.desktopBridge?.agentDock?.setOverlayPointerPolicy(policy);
}

function AgentDockOverlayPage() {
  const [projection, setProjection] = useState<AgentDockProjection | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps the Electron overlay document root transparent while mounted.
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const prevSurface = html.dataset.surface;
    const prevHtmlBg = html.style.background;
    const prevHtmlBgColor = html.style.backgroundColor;
    const prevBodyBg = body.style.background;
    html.dataset.surface = "agent-dock";
    html.style.background = "transparent";
    html.style.backgroundColor = "transparent";
    body.style.background = "transparent";
    return () => {
      if (prevSurface === undefined) delete html.dataset.surface;
      else html.dataset.surface = prevSurface;
      html.style.background = prevHtmlBg;
      html.style.backgroundColor = prevHtmlBgColor;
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

  if (!projection || !projection.settings.enabled || projection.settings.placement !== "overlay") {
    return null;
  }

  return (
    <AgentDockSurface
      projection={projection}
      overlay={true}
      onAction={handleAgentDockAction}
      onOverlayPointerPolicy={handleAgentDockOverlayPointerPolicy}
    />
  );
}

export const Route = createFileRoute("/agent-dock")({
  component: AgentDockOverlayPage,
});
