import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";

import { usePrimaryEnvironmentId } from "~/state/environments";
import { buildThreadRouteParams } from "~/threadRoutes";

/** Opens a thread of this environment in the app's own thread view, where its whole run shows. */
export function useOpenThread(): (threadId: string) => void {
  const navigate = useNavigate();
  const environmentId = usePrimaryEnvironmentId();
  return (threadId: string) => {
    if (environmentId === null || threadId === "") return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, ThreadId.make(threadId))),
    });
  };
}
