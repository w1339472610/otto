import { createFileRoute } from "@tanstack/react-router";
import { validateScheduledTasksSearch } from "../components/settings/scheduledTasksSettings.logic";

import { ScheduledTasksCenterPage } from "../components/scheduledTasks/ScheduledTasksCenterPage";

function SettingsScheduledTasksRoute() {
  return <ScheduledTasksCenterPage />;
}

export const Route = createFileRoute("/_chat/settings/scheduled-tasks")({
  validateSearch: validateScheduledTasksSearch,
  component: SettingsScheduledTasksRoute,
});
