import { createFileRoute } from "@tanstack/react-router";

import { PluginsHubView } from "../components/plugins/PluginsHubView";

function SettingsPluginsRoute() {
  return <PluginsHubView />;
}

export const Route = createFileRoute("/_chat/settings/plugins")({
  component: SettingsPluginsRoute,
});
