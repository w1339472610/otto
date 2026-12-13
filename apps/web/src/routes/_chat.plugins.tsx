import { createFileRoute } from "@tanstack/react-router";
import { PluginsHubView } from "../components/plugins/PluginsHubView";

export const Route = createFileRoute("/_chat/plugins")({
  component: PluginsHubView,
});
