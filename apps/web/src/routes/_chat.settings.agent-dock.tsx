import { createFileRoute } from "@tanstack/react-router";

import { AgentDockSettings } from "../components/settings/AgentDockSettings";

function SettingsAgentDockRoute() {
  return <AgentDockSettings />;
}

export const Route = createFileRoute("/_chat/settings/agent-dock")({
  component: SettingsAgentDockRoute,
});
