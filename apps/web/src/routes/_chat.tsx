import { Outlet, createFileRoute, redirect, useMatches, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { GlobalRightPanelHost } from "../components/GlobalRightPanelHost";
import {
  MessengerPage,
  parseMessengerSearch,
  parseMessengerSearchFromHref,
  type MessengerSearch,
} from "../components/messenger/MessengerPage";
import { ThreadRouteView } from "../components/ThreadRouteView";
import { GlobalVoiceInputIndicator } from "../components/chat/GlobalVoiceInputIndicator";
import { getAppModalReturnHref, isAppModalPage } from "../components/sidebar/mainAppLocation";
import { SidebarInset } from "../components/ui/sidebar";
import { resolveThreadRouteTarget, type ThreadRouteTarget } from "../threadRoutes";
import { retainThreadFindForRoute } from "../components/chat/threadFindStore";
import { ThreadLinkPrompt } from "../components/promptLinks/ThreadLinkPrompt";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";

function messengerSearchKey(search: MessengerSearch | null): string | null {
  if (!search) return null;
  return JSON.stringify([
    search.channel ?? "",
    search.thread ?? "",
    search.chain ?? "",
    search.tasks ?? "",
    search.settings ?? "",
    search.create ?? "",
    search.mock ?? "",
  ]);
}

function useShownSpaceSearch(modalOpen: boolean): MessengerSearch | null {
  const routeSpaceSearch = useMatches({
    select: (matches) => {
      const spaceMatch = matches.find((match) => match.routeId === "/_chat/space");
      return spaceMatch ? parseMessengerSearch(spaceMatch.search as Record<string, unknown>) : null;
    },
  });
  const [backgroundSpaceSearch, setBackgroundSpaceSearch] = useState<MessengerSearch | null>(() =>
    modalOpen ? parseMessengerSearchFromHref(getAppModalReturnHref()) : routeSpaceSearch,
  );
  if (
    !modalOpen &&
    messengerSearchKey(backgroundSpaceSearch) !== messengerSearchKey(routeSpaceSearch)
  ) {
    setBackgroundSpaceSearch(routeSpaceSearch);
  }
  return modalOpen ? backgroundSpaceSearch : routeSpaceSearch;
}

function ChatRouteLayout() {
  // Render both routes here so draft promotion keeps the same ChatView mounted,
  // and switching between Session and Mira Bot (/space) avoids remounting either view.
  const { shownTarget, modalOpen } = useShownThreadRouteTarget();
  const shownSpaceSearch = useShownSpaceSearch(modalOpen);
  const navigate = useNavigate();

  const [cachedTarget, setCachedTarget] = useState<ThreadRouteTarget | null>(shownTarget);
  if (shownTarget !== null && shownTarget !== cachedTarget) {
    setCachedTarget(shownTarget);
  }
  const [cachedSpaceSearch, setCachedSpaceSearch] = useState<MessengerSearch | null>(
    shownSpaceSearch,
  );
  if (
    shownSpaceSearch !== null &&
    messengerSearchKey(shownSpaceSearch) !== messengerSearchKey(cachedSpaceSearch)
  ) {
    setCachedSpaceSearch(shownSpaceSearch);
  }

  const activeTarget = shownTarget ?? (shownSpaceSearch !== null ? cachedTarget : null);
  const activeSpaceSearch = shownSpaceSearch ?? (shownTarget !== null ? cachedSpaceSearch : null);

  return (
    <>
      {shownTarget?.kind === "server" && !modalOpen ? (
        <ThreadLinkPrompt threadRef={shownTarget.threadRef} />
      ) : null}
      <GlobalRightPanelHost modalOpen={modalOpen}>
        {activeTarget ? (
          <ThreadRouteView
            target={activeTarget}
            background={modalOpen || shownTarget === null}
            hidden={shownTarget === null}
          />
        ) : null}
        {activeSpaceSearch ? (
          <MessengerPage
            search={activeSpaceSearch}
            background={modalOpen || shownSpaceSearch === null}
            hidden={shownSpaceSearch === null}
            onSearch={(next, options) =>
              void navigate({
                to: "/space",
                search: next,
                replace: options?.replace ?? true,
                resetScroll: false,
              })
            }
          />
        ) : null}
        {!shownTarget && !shownSpaceSearch ? (
          modalOpen ? (
            <SidebarInset className="h-dvh" />
          ) : (
            <Outlet />
          )
        ) : null}
      </GlobalRightPanelHost>
      {modalOpen ? <Outlet /> : null}
      <GlobalVoiceInputIndicator hidden={modalOpen} />
    </>
  );
}

export const Route = createFileRoute("/_chat")({
  beforeLoad: async ({ context, location }) => {
    if (
      context.authGateState.status !== "authenticated" &&
      context.authGateState.status !== "hosted-static"
    ) {
      throw redirect({ to: "/pair", replace: true });
    }
    return { appModalPage: isAppModalPage(location.pathname) };
  },
  component: ChatRouteLayout,
  // Every match carries the whole location's params, so this layout sees the thread route's too.
  onEnter: ({ context, params }) => retainThreadFindForRouteMatch(context.appModalPage, params),
  onStay: ({ context, params }) => retainThreadFindForRouteMatch(context.appModalPage, params),
  onLeave: () => retainThreadFindForRoute({ modalPage: false, threadRef: null }),
});

function retainThreadFindForRouteMatch(
  modalPage: boolean,
  params: Partial<Record<"environmentId" | "threadId", string>>,
) {
  const target = resolveThreadRouteTarget(params);
  retainThreadFindForRoute({
    modalPage,
    threadRef: target?.kind === "server" ? target.threadRef : null,
  });
}
