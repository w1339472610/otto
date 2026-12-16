import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { Clock3Icon } from "lucide-react";

import { cn } from "~/lib/utils";
import { environmentAtomList, environmentIdsKey } from "~/state/environmentAtomList";
import { useEnvironments } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { SidebarMenuItem } from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

const globalScheduledTasksListAtom = environmentAtomList(
  "global-scheduled-tasks-count",
  (environmentId) => serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
);

const globalBotSnapshotsListAtom = environmentAtomList(
  "global-bot-routines-count",
  (environmentId) => serverEnvironment.botLive({ environmentId, input: {} }),
);

export function useActiveScheduledTasksCount(): number {
  const { environments } = useEnvironments();
  const connectedIds = environments
    .filter((env) => env.connection.phase === "connected")
    .map((env) => env.environmentId);
  const connectedKey = environmentIdsKey(connectedIds);
  const queries = useAtomValue(globalScheduledTasksListAtom(connectedKey));
  const botQueries = useAtomValue(globalBotSnapshotsListAtom(connectedKey));

  let normalActive = 0;
  for (const result of queries) {
    if (AsyncResult.isSuccess(result)) {
      for (const task of result.value.tasks) {
        if (task.enabled) normalActive += 1;
      }
    }
  }
  let botActive = 0;
  for (const result of botQueries) {
    if (AsyncResult.isSuccess(result)) {
      for (const routine of result.value.routines ?? []) {
        if (routine.enabled) botActive += 1;
      }
    }
  }
  return normalActive + botActive;
}

export function SidebarScheduledTasksButton() {
  const gt = useGT();
  const pathname = useLocation({ select: (location) => location.pathname });
  const navigate = useNavigate();
  const open = pathname === "/settings/scheduled-tasks";
  const activeCount = useActiveScheduledTasksCount();
  const label =
    activeCount > 0 ? gt`Scheduled tasks (${{ count: activeCount }} active)` : gt`Scheduled tasks`;

  return (
    <SidebarMenuItem className="shrink-0">
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label={label}
              aria-pressed={open}
              onClick={() => void navigate({ to: "/settings/scheduled-tasks" })}
              className={cn(
                "relative inline-flex h-8 items-center justify-center gap-1.5 rounded-full outline-hidden ring-ring transition-all focus-visible:ring-2 focus-visible:ring-inset cursor-pointer",
                activeCount > 0 ? "px-2.5" : "size-8",
                open
                  ? "bg-primary/15 text-primary ring-1 ring-primary/30"
                  : activeCount > 0
                    ? "bg-sidebar-control-surface/90 text-sidebar-foreground hover:bg-sidebar-row-hover"
                    : "text-(--sidebar-icon-color) hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
              )}
            >
              <Clock3Icon className={cn("size-4 shrink-0", open && "text-primary")} />
              {activeCount > 0 ? (
                <span className="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary px-1 text-3xs font-semibold text-primary-foreground tabular-nums">
                  {activeCount}
                </span>
              ) : null}
            </button>
          }
        />
        <TooltipPopup side="top" align="end">
          {label}
        </TooltipPopup>
      </Tooltip>
    </SidebarMenuItem>
  );
}
