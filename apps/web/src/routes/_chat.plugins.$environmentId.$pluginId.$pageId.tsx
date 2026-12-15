import type { EnvironmentId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { PluginSurfaceContent } from "../components/plugins/PluginPageView";

function PluginPageRoute() {
  const { environmentId, pluginId, pageId } = Route.useParams();
  return (
    <PluginSurfaceContent
      environmentId={environmentId as EnvironmentId}
      pluginId={pluginId}
      targetKind="page"
      targetId={pageId}
    />
  );
}

export const Route = createFileRoute("/_chat/plugins/$environmentId/$pluginId/$pageId")({
  component: PluginPageRoute,
});
