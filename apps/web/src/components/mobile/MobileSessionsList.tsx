import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  buildHomeProjectScopes,
  findHomeProjectScope,
  homeProjectIconFallbacksByKey,
  sortHomeProjectScopes,
} from "@t3tools/client-runtime/state/home-project-scopes";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  createInboxReturnTracker,
  isThreadWorking,
} from "@t3tools/client-runtime/state/thread-inbox";
import {
  deriveThreadListShelves,
  partitionThreadList,
  resolveOlderSettledScopes,
  searchThreadList,
  THREAD_LIST_SETTLED_INITIAL_COUNT,
  THREAD_LIST_SETTLED_PAGE_COUNT,
} from "@t3tools/client-runtime/state/thread-list";
import {
  threadSearchMatchKey,
  type EnvironmentThreadSearchMatch,
} from "@t3tools/client-runtime/state/thread-search";
import { threadWokeAt } from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentId } from "@t3tools/contracts";
import { foldSearchQuery } from "@t3tools/shared/paletteSearch";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { part, plural, T, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  MessageSquareTextIcon,
  SearchIcon,
  WifiOffIcon,
  XIcon,
} from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useClientSettings } from "~/hooks/useSettings";
import { useAcknowledgeThreadWoke, useThreadActions } from "~/hooks/useThreadActions";
import { cn } from "~/lib/utils";
import {
  useAllEnvironmentShellsBootstrapped,
  useDelegatedUnderParent,
  useProjects,
  useServerConfigs,
  useVisibleThreadShells,
} from "~/state/entities";
import { useEnvironmentMachines, useEnvironments } from "~/state/environments";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "~/state/olderSettledShelf";
import { useThreadSearch } from "~/state/queries";
import { sidebarProviderEntriesAtom } from "../Sidebar";
import { useSnoozeWakeClock } from "../Sidebar.logic";
import type { SidebarProviderEntry } from "../sidebar/SidebarThreadRow";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SidebarInset } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { MobileTabDock } from "./MobileTabDock";
import { MobileThreadRow } from "./MobileThreadRow";
import { MobileThreadUndoNotice } from "./MobileThreadUndoNotice";

const SETTLED_SHELF_EXPANDED_KEY = "t3code:sidebar:settled-expanded";
const SNOOZED_SHELF_EXPANDED_KEY = "t3code:sidebar:snoozed-expanded";
const WORKING_SHELF_EXPANDED_KEY = "t3code:sidebar:working-expanded";
const EMPTY_PROVIDER_ENTRIES: ReadonlyMap<string, SidebarProviderEntry> = new Map();

const mobileInboxReturns = createInboxReturnTracker();

function MobileShelfHeader(props: {
  readonly label: string;
  readonly count: number;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-expanded={props.expanded}
      onClick={props.onToggle}
      className="flex min-h-10 w-full items-center gap-2 px-4 pt-3 pb-1.5 text-left transition-opacity active:opacity-65"
    >
      <span className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">
        {props.label}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{props.count}</span>
      <ChevronDownIcon
        aria-hidden="true"
        className={cn(
          "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150",
          !props.expanded && "-rotate-90",
        )}
      />
    </button>
  );
}

export function MobileSessionsList() {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const serverConfigs = useServerConfigs();
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  const { environments, networkStatus } = useEnvironments();
  const machineByEnvironmentId = useEnvironmentMachines();
  const providerEntriesByEnvironment = useAtomValue(sidebarProviderEntriesAtom);
  const handleNewThread = useNewThreadHandler();
  const threadActions = useThreadActions();
  const acknowledgeThreadWoke = useAcknowledgeThreadWoke();

  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const workingShelfEnabled = useClientSettings((settings) => settings.sidebarWorkingShelfEnabled);
  const projectGroupingMode = useClientSettings((settings) => settings.sidebarProjectGroupingMode);

  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const [selectedProjectKey, setSelectedProjectKey] = useState<string | null>(null);
  const [openSwipeKey, setOpenSwipeKey] = useState<string | null>(null);

  const [settledShelfExpanded, setSettledShelfExpanded] = useLocalStorage(
    SETTLED_SHELF_EXPANDED_KEY,
    false,
    Schema.Boolean,
  );
  const [snoozedShelfExpanded, setSnoozedShelfExpanded] = useLocalStorage(
    SNOOZED_SHELF_EXPANDED_KEY,
    false,
    Schema.Boolean,
  );
  const [workingShelfExpanded, setWorkingShelfExpanded] = useLocalStorage(
    WORKING_SHELF_EXPANDED_KEY,
    true,
    Schema.Boolean,
  );

  const scopeResetKey = `${selectedEnvironmentId ?? "all"}:${selectedProjectKey ?? "all"}:${query.trim()}`;
  const [settledTail, setSettledTail] = useState({
    scopeKey: scopeResetKey,
    count: THREAD_LIST_SETTLED_INITIAL_COUNT,
  });
  if (settledTail.scopeKey !== scopeResetKey) {
    setSettledTail({ scopeKey: scopeResetKey, count: THREAD_LIST_SETTLED_INITIAL_COUNT });
  }
  const settledVisibleCount =
    settledTail.scopeKey === scopeResetKey ? settledTail.count : THREAD_LIST_SETTLED_INITIAL_COUNT;

  const enabledEnvironments = environments.filter((environment) => environment.entry.enabled);
  const environmentLabelById = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );
  const selectedEnvironment =
    selectedEnvironmentId === null
      ? null
      : (enabledEnvironments.find(
          (environment) => environment.environmentId === selectedEnvironmentId,
        ) ?? null);
  const effectiveEnvironmentId = selectedEnvironment?.environmentId ?? null;

  const projectScopes = buildHomeProjectScopes(
    {
      projects,
      environmentId: effectiveEnvironmentId,
      projectGroupingMode,
    },
    messages,
  );
  const projectIconFallbacksByKey = homeProjectIconFallbacksByKey(projectScopes);
  const sortedProjectScopes = pickableProjectGroups(
    sortHomeProjectScopes({
      scopes: projectScopes,
      threads,
      pendingTasks: [],
      projectSortOrder: "updated_at",
    }),
  );
  const selectedProjectScope = findHomeProjectScope(sortedProjectScopes, selectedProjectKey);
  const scopedProjectKeys =
    selectedProjectScope === null
      ? null
      : new Set(
          selectedProjectScope.projectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`),
        );

  const projectByKey = new Map<string, (typeof projects)[number]>(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project] as const),
  );
  const projectTitleByKey = new Map<string, string>(
    projectScopes.flatMap((scope) =>
      scope.projectRefs.map(
        (ref) => [`${ref.environmentId}:${ref.projectId}`, scope.title] as const,
      ),
    ),
  );

  const searchEnvironmentIds =
    effectiveEnvironmentId === null
      ? enabledEnvironments
          .filter((environment) => environment.connection.phase === "connected")
          .map((environment) => environment.environmentId)
      : enabledEnvironments.some(
            (environment) =>
              environment.environmentId === effectiveEnvironmentId &&
              environment.connection.phase === "connected",
          )
        ? [effectiveEnvironmentId]
        : [];
  const threadSearch = useThreadSearch(
    searchEnvironmentIds,
    query,
    selectedProjectScope === null
      ? {}
      : { projectIds: selectedProjectScope.projectRefs.map((ref) => ref.projectId) },
  );
  const searchMatchByKey = new Map<string, EnvironmentThreadSearchMatch>(
    threadSearch.matches.map((match) => [threadSearchMatchKey(match), match] as const),
  );

  const nowMinute = useNowMinute();
  const snoozeWakeClock = useSnoozeWakeClock(threads);
  const inboxReturnsVersion = useSyncExternalStore(
    mobileInboxReturns.subscribe,
    mobileInboxReturns.getSnapshot,
  );
  // Keep inbox return version read so React Compiler re-evaluates partition when exit grace expires.
  void inboxReturnsVersion;
  const nowMinuteMs = Date.parse(`${nowMinute}:00.000Z`);
  const nowIso = new Date(
    Number.isFinite(nowMinuteMs) ? Math.max(nowMinuteMs, snoozeWakeClock) : snoozeWakeClock,
  ).toISOString();
  const inboxObservation = mobileInboxReturns.observe(workingShelfEnabled ? threads : null);

  const partition = partitionThreadList({
    threads: threads.filter((thread) => thread.archivedAt === null),
    now: nowIso,
    environmentId: effectiveEnvironmentId,
    scopedProjectKeys,
    delegatedUnderParent,
    settlementEnvironmentIds: serverConfigs,
    snoozeEnvironmentIds: serverConfigs,
    workingShelfEnabled,
    isWorking: inboxObservation.isWorking,
    inboxReturnAt: inboxObservation.returnedAt,
  });

  const olderSettledScopes = resolveOlderSettledScopes({
    environmentIds:
      effectiveEnvironmentId === null ? [...serverConfigs.keys()] : [effectiveEnvironmentId],
    scopedProjectKeys,
  });
  const olderSettledShelf = useOlderSettledShelf({
    scopes: olderSettledScopes,
    expanded: settledShelfExpanded,
    visibleCount: query.trim().length === 0 ? settledVisibleCount : 0,
  });
  const shelves = deriveThreadListShelves({
    workingThreads: partition.workingThreads,
    snoozedThreads: partition.snoozedThreads,
    settledThreads: partition.settledThreads,
    workingShelfExpanded,
    snoozedShelfExpanded,
    settledShelfExpanded,
    workingRouteThreadKey: null,
    parkedRouteThreadKey: null,
    settledLimit: settledVisibleCount,
    isListedSettled: olderSettledShelf.isListed,
    unloadedSettledCount: olderSettledShelf.unloadedCount(partition.visibleThreads),
  });
  useOlderSettledShelfGrowth(olderSettledShelf, shelves.listedSettledThreads);

  const isSearching = foldSearchQuery(query).length > 0;
  const searchResult = isSearching
    ? searchThreadList(
        partition.searchableThreads,
        query,
        new Set(searchMatchByKey.keys()),
        Date.parse(nowIso),
      )
    : null;
  const contentOnlyMatchKeys = new Set(
    (searchResult?.contentMatches ?? []).map((thread) =>
      threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id }),
    ),
  );
  const slimThreadSet = new Set([...partition.snoozedThreads, ...partition.settledThreads]);
  const snoozedThreadSet = new Set(partition.snoozedThreads);
  const pinnedThreadSet = new Set(partition.pinnedThreads);
  const searchRows = searchResult
    ? [...searchResult.titleMatches, ...searchResult.contentMatches]
    : [];

  const connectingEnvironments = enabledEnvironments.filter(
    (environment) =>
      environment.connection.phase === "connecting" ||
      environment.connection.phase === "reconnecting",
  );
  const hasConnectedEnvironment = enabledEnvironments.some(
    (environment) => environment.connection.phase === "connected",
  );
  const connectionBannerLabel =
    networkStatus === "offline"
      ? gt`You are offline`
      : !hasConnectedEnvironment && connectingEnvironments.length === 1
        ? gt`Reconnecting to ${{ environment: connectingEnvironments[0]!.label }}`
        : !hasConnectedEnvironment && connectingEnvironments.length > 1
          ? gt`${plural(
              { count: connectingEnvironments.length },
              {
                one: part`Reconnecting ${{ count: connectingEnvironments.length }} environment`,
                other: part`Reconnecting ${{ count: connectingEnvironments.length }} environments`,
              },
            )}`
          : null;

  const composeProject =
    selectedProjectScope?.representative ?? sortedProjectScopes[0]?.representative ?? null;
  const handleCompose =
    composeProject !== null
      ? () => {
          void handleNewThread(scopeProjectRef(composeProject.environmentId, composeProject.id), {
            replace: false,
          });
        }
      : undefined;

  const openThread = (thread: EnvironmentThreadShell) => {
    setOpenSwipeKey(null);
    void navigate({
      to: "/$environmentId/$threadId",
      params: {
        environmentId: thread.environmentId,
        threadId: thread.id,
      },
    });
  };

  const reportFailure = (title: string, error: unknown) => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
      }),
    );
  };

  const handleSettle = (thread: EnvironmentThreadShell) => {
    void threadActions
      .settleThread(scopeThreadRef(thread.environmentId, thread.id))
      .then((result) => {
        if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
          reportFailure(gt`Failed to settle thread`, squashAtomCommandFailure(result));
        }
      });
  };

  const handleUnsettle = (thread: EnvironmentThreadShell) => {
    void threadActions
      .unsettleThread(scopeThreadRef(thread.environmentId, thread.id))
      .then((result) => {
        if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
          reportFailure(gt`Failed to un-settle thread`, squashAtomCommandFailure(result));
        }
      });
  };

  const handleSnooze = (thread: EnvironmentThreadShell, snoozedUntil: string) => {
    void threadActions
      .snoozeThread(scopeThreadRef(thread.environmentId, thread.id), snoozedUntil)
      .then((result) => {
        if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
          reportFailure(gt`Failed to snooze thread`, squashAtomCommandFailure(result));
        }
      });
  };

  const handleUnsnooze = (thread: EnvironmentThreadShell) => {
    void threadActions
      .unsnoozeThread(scopeThreadRef(thread.environmentId, thread.id))
      .then((result) => {
        if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
          reportFailure(gt`Failed to wake thread`, squashAtomCommandFailure(result));
        }
      });
  };

  const handleArchive = (thread: EnvironmentThreadShell) => {
    void threadActions
      .archiveThread(scopeThreadRef(thread.environmentId, thread.id))
      .then((result) => {
        if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
          reportFailure(gt`Failed to archive thread`, squashAtomCommandFailure(result));
        }
      });
  };

  const renderThreadRow = (input: {
    readonly thread: EnvironmentThreadShell;
    readonly variant: "card" | "slim";
    readonly snoozed: boolean;
    readonly pinned: boolean;
    readonly showSeparator: boolean;
    readonly searchMatch?: EnvironmentThreadSearchMatch;
  }) => {
    const { thread, variant, snoozed, pinned, showSeparator } = input;
    const rowKey = `${thread.environmentId}:${thread.id}`;
    const projectKey = `${thread.environmentId}:${thread.projectId}`;
    const project = projectByKey.get(projectKey) ?? null;
    const wokeAt =
      variant === "slim" || thread.settledOverride === "settled"
        ? null
        : threadWokeAt(thread, { now: nowIso });
    const settlementSupported = serverConfigs.has(thread.environmentId);
    const snoozeSupported = serverConfigs.has(thread.environmentId);

    return (
      <MobileThreadRow
        key={rowKey}
        thread={thread}
        variant={variant}
        snoozed={snoozed}
        pinned={pinned}
        wokeAt={wokeAt}
        nowIso={nowIso}
        timestampFormat={timestampFormat}
        project={project}
        projectIconFallbacks={projectIconFallbacksByKey.get(projectKey) ?? []}
        projectTitle={projectTitleByKey.get(projectKey) ?? null}
        environmentLabel={environmentLabelById.get(thread.environmentId) ?? null}
        environmentMachine={machineByEnvironmentId.get(thread.environmentId) ?? "desktop"}
        providerEntryByInstanceId={
          providerEntriesByEnvironment.get(thread.environmentId) ?? EMPTY_PROVIDER_ENTRIES
        }
        {...(input.searchMatch !== undefined
          ? { searchMatch: input.searchMatch, searchQuery: threadSearch.query || query }
          : {})}
        showSeparator={showSeparator}
        settlementSupported={settlementSupported}
        snoozeSupported={snoozeSupported}
        isSwipeOpen={openSwipeKey === rowKey}
        onSwipeOpenChange={(open) => {
          setOpenSwipeKey((current) => (open ? rowKey : current === rowKey ? null : current));
        }}
        onSwipeStart={() => {
          setOpenSwipeKey((current) => (current !== null && current !== rowKey ? null : current));
        }}
        onOpen={() => openThread(thread)}
        onSettle={() => handleSettle(thread)}
        onUnsettle={() => handleUnsettle(thread)}
        onSnooze={(until) => handleSnooze(thread, until)}
        onUnsnooze={() => handleUnsnooze(thread)}
        onArchive={() => handleArchive(thread)}
        onAcknowledgeWoke={(at) =>
          acknowledgeThreadWoke(scopeThreadRef(thread.environmentId, thread.id), at)
        }
      />
    );
  };

  const primaryRows = [
    ...partition.pinnedThreads.map((thread) => ({ thread, pinned: true })),
    ...partition.activeThreads.map((thread) => ({ thread, pinned: false })),
  ];
  const hasAnyVisibleSection =
    primaryRows.length > 0 ||
    shelves.workingCount > 0 ||
    shelves.snoozedCount > 0 ||
    shelves.settledCount > 0;
  const hasFilters = effectiveEnvironmentId !== null || selectedProjectScope !== null;
  const hasWorking = threads.some((thread) => isThreadWorking(thread));

  return (
    <SidebarInset className="h-dvh! min-h-0! overflow-hidden">
      <div className="flex h-dvh min-h-0 flex-1 flex-col bg-background text-foreground">
        <header className="mobile-glass-header sticky top-0 z-20 shrink-0 px-4 pb-2.5">
          <div className="flex h-12 items-center justify-between gap-2">
            {connectionBannerLabel ? (
              <div className="flex min-w-0 flex-1 items-center gap-2 text-muted-foreground">
                <WifiOffIcon className="size-4 shrink-0" aria-hidden="true" />
                <span className="truncate text-base font-semibold tracking-tight">
                  {connectionBannerLabel}
                </span>
              </div>
            ) : (
              <h1 className="truncate text-xl font-semibold tracking-tight text-foreground">
                <T>Chats</T>
              </h1>
            )}
            <button
              type="button"
              aria-label={searchOpen ? gt`Close search` : gt`Search chats`}
              aria-expanded={searchOpen}
              onClick={() => {
                setOpenSwipeKey(null);
                if (searchOpen) {
                  setQuery("");
                  setSearchOpen(false);
                } else {
                  setSearchOpen(true);
                }
              }}
              className={cn(
                "flex size-9 shrink-0 items-center justify-center rounded-full transition-colors active:scale-95",
                searchOpen
                  ? "bg-primary text-primary-foreground"
                  : "mobile-glass-search text-foreground",
              )}
            >
              {searchOpen ? (
                <XIcon className="size-4.5" strokeWidth={2} />
              ) : (
                <SearchIcon className="size-4.5" strokeWidth={2} />
              )}
            </button>
          </div>

          {searchOpen || query.length > 0 ? (
            <div className="mobile-glass-search mt-1 mb-2 flex h-9 items-center gap-2 rounded-xl px-3">
              <SearchIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <input
                type="search"
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                placeholder={gt`Search chats`}
                aria-label={gt`Search chats`}
                className="min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
              {query.length > 0 ? (
                <button
                  type="button"
                  aria-label={gt`Clear search`}
                  onClick={() => setQuery("")}
                  className="flex size-5 items-center justify-center rounded-full text-muted-foreground"
                >
                  <XIcon className="size-3.5" />
                </button>
              ) : null}
            </div>
          ) : null}

          {enabledEnvironments.length > 0 || sortedProjectScopes.length > 0 ? (
            <div className="-mx-4 mt-0.5 flex items-center gap-2 overflow-x-auto px-4 pb-0.5">
              {enabledEnvironments.length > 0 ? (
                <Menu>
                  <MenuTrigger
                    render={
                      <button
                        type="button"
                        aria-label={gt`Filter threads by environment`}
                        className={cn(
                          "inline-flex h-8 max-w-48 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-medium transition-colors active:opacity-80",
                          selectedEnvironment !== null
                            ? "bg-primary text-primary-foreground"
                            : "mobile-glass-search text-muted-foreground",
                        )}
                      >
                        <span className="truncate">
                          {selectedEnvironment?.label ?? gt`All environments`}
                        </span>
                        <ChevronDownIcon className="size-3.5 shrink-0 opacity-80" />
                      </button>
                    }
                  />
                  <MenuPopup align="start" sideOffset={6}>
                    <MenuItem
                      density="touch"
                      onClick={() => {
                        setSelectedEnvironmentId(null);
                      }}
                    >
                      <span className="min-w-0 flex-1 truncate">{gt`All environments`}</span>
                      {effectiveEnvironmentId === null ? (
                        <CheckIcon className="size-4 shrink-0 text-foreground" />
                      ) : null}
                    </MenuItem>
                    {enabledEnvironments.map((environment) => {
                      const active = environment.environmentId === effectiveEnvironmentId;
                      return (
                        <MenuItem
                          key={environment.environmentId}
                          density="touch"
                          onClick={() => {
                            setSelectedEnvironmentId(environment.environmentId);
                            setSelectedProjectKey(null);
                          }}
                        >
                          <span className="min-w-0 flex-1 truncate">{environment.label}</span>
                          {active ? (
                            <CheckIcon className="size-4 shrink-0 text-foreground" />
                          ) : null}
                        </MenuItem>
                      );
                    })}
                  </MenuPopup>
                </Menu>
              ) : null}

              {sortedProjectScopes.length > 0 ? (
                <Menu>
                  <MenuTrigger
                    render={
                      <button
                        type="button"
                        aria-label={gt`Filter threads by project`}
                        className={cn(
                          "inline-flex h-8 max-w-48 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-medium transition-colors active:opacity-80",
                          selectedProjectScope !== null
                            ? "bg-primary text-primary-foreground"
                            : "mobile-glass-search text-muted-foreground",
                        )}
                      >
                        <span className="truncate">
                          {selectedProjectScope?.title ?? gt`All projects`}
                        </span>
                        <ChevronDownIcon className="size-3.5 shrink-0 opacity-80" />
                      </button>
                    }
                  />
                  <MenuPopup align="start" sideOffset={6}>
                    <MenuItem
                      density="touch"
                      onClick={() => {
                        setSelectedProjectKey(null);
                      }}
                    >
                      <span className="min-w-0 flex-1 truncate">{gt`All projects`}</span>
                      {selectedProjectScope === null ? (
                        <CheckIcon className="size-4 shrink-0 text-foreground" />
                      ) : null}
                    </MenuItem>
                    {sortedProjectScopes.map((scope) => {
                      const active = scope.key === selectedProjectScope?.key;
                      return (
                        <MenuItem
                          key={scope.key}
                          density="touch"
                          onClick={() => {
                            setSelectedProjectKey(scope.key);
                          }}
                        >
                          <span className="min-w-0 flex-1 truncate">{scope.title}</span>
                          {active ? (
                            <CheckIcon className="size-4 shrink-0 text-foreground" />
                          ) : null}
                        </MenuItem>
                      );
                    })}
                  </MenuPopup>
                </Menu>
              ) : null}

              {hasFilters ? (
                <button
                  type="button"
                  aria-label={gt`Reset thread filters`}
                  onClick={() => {
                    setSelectedEnvironmentId(null);
                    setSelectedProjectKey(null);
                  }}
                  className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground transition-opacity active:opacity-65"
                >
                  <XIcon className="size-3.5" />
                </button>
              ) : null}
            </div>
          ) : null}
        </header>

        <div
          className="mobile-dock-spacer min-h-0 flex-1 overflow-y-auto"
          onScroll={() => {
            if (openSwipeKey !== null) setOpenSwipeKey(null);
          }}
        >
          {isSearching ? (
            searchRows.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 px-6 py-20 text-center">
                <MessageSquareTextIcon className="size-7 text-muted-foreground/60" />
                <p className="text-sm font-medium text-foreground">
                  {threadSearch.isPending ? (
                    <T>Searching thread messages…</T>
                  ) : (
                    <T>No matching chats</T>
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  <T>Try a different keyword.</T>
                </p>
              </div>
            ) : (
              <div>
                {searchRows.map((thread, index) => {
                  const matchKey = threadSearchMatchKey({
                    environmentId: thread.environmentId,
                    threadId: thread.id,
                  });
                  const searchMatch = contentOnlyMatchKeys.has(matchKey)
                    ? searchMatchByKey.get(matchKey)
                    : undefined;
                  return renderThreadRow({
                    thread,
                    variant: slimThreadSet.has(thread) ? "slim" : "card",
                    snoozed: snoozedThreadSet.has(thread),
                    pinned: pinnedThreadSet.has(thread),
                    showSeparator: index < searchRows.length - 1,
                    ...(searchMatch !== undefined ? { searchMatch } : {}),
                  });
                })}
              </div>
            )
          ) : !hasAnyVisibleSection ? (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-20 text-center">
              <MessageSquareTextIcon className="size-7 text-muted-foreground/60" />
              <p className="text-sm font-medium text-foreground">
                {!bootstrapped ? <T>Loading chats…</T> : <T>No chats yet</T>}
              </p>
              <p className="text-xs text-muted-foreground">
                {hasFilters ? (
                  <T>Choose another filter or start a new thread.</T>
                ) : composeProject ? (
                  <T>Tap the compose button below to start a new thread.</T>
                ) : (
                  <T>Add a project on desktop to start coding threads.</T>
                )}
              </p>
            </div>
          ) : (
            <div>
              {primaryRows.map(({ thread, pinned }, index) =>
                renderThreadRow({
                  thread,
                  variant: "card",
                  snoozed: false,
                  pinned,
                  showSeparator: index < primaryRows.length - 1,
                }),
              )}

              {shelves.workingCount > 0 ? (
                <section aria-label={gt({ context: "thread list section" })`Working`}>
                  <MobileShelfHeader
                    label={gt({ context: "thread list section" })`Working`}
                    count={shelves.workingCount}
                    expanded={workingShelfExpanded}
                    onToggle={() => setWorkingShelfExpanded((value) => !value)}
                  />
                  {workingShelfExpanded
                    ? shelves.visibleWorkingThreads.map((thread, index) =>
                        renderThreadRow({
                          thread,
                          variant: "card",
                          snoozed: false,
                          pinned: false,
                          showSeparator: index < shelves.visibleWorkingThreads.length - 1,
                        }),
                      )
                    : null}
                </section>
              ) : null}

              {shelves.snoozedCount > 0 ? (
                <section aria-label={gt({ context: "thread list section" })`Snoozed`}>
                  <MobileShelfHeader
                    label={gt({ context: "thread list section" })`Snoozed`}
                    count={shelves.snoozedCount}
                    expanded={snoozedShelfExpanded}
                    onToggle={() => setSnoozedShelfExpanded((value) => !value)}
                  />
                  {snoozedShelfExpanded
                    ? shelves.visibleSnoozedThreads.map((thread, index) =>
                        renderThreadRow({
                          thread,
                          variant: "slim",
                          snoozed: true,
                          pinned: false,
                          showSeparator: index < shelves.visibleSnoozedThreads.length - 1,
                        }),
                      )
                    : null}
                </section>
              ) : null}

              {shelves.settledCount > 0 ? (
                <section aria-label={gt({ context: "thread list section" })`Settled`}>
                  <MobileShelfHeader
                    label={gt({ context: "thread list section" })`Settled`}
                    count={shelves.settledCount}
                    expanded={settledShelfExpanded}
                    onToggle={() => setSettledShelfExpanded((value) => !value)}
                  />
                  {settledShelfExpanded ? (
                    <>
                      {shelves.renderedSettledThreads.map((thread, index) =>
                        renderThreadRow({
                          thread,
                          variant: "slim",
                          snoozed: false,
                          pinned: thread.pinnedAt != null,
                          showSeparator: index < shelves.renderedSettledThreads.length - 1,
                        }),
                      )}
                      {shelves.hiddenSettledCount > 0 ? (
                        <button
                          type="button"
                          disabled={olderSettledShelf.loading}
                          onClick={() => {
                            if (olderSettledShelf.loading) return;
                            olderSettledShelf.retry();
                            if (!olderSettledShelf.failed) {
                              setSettledTail((current) => ({
                                scopeKey: current.scopeKey,
                                count: current.count + THREAD_LIST_SETTLED_PAGE_COUNT,
                              }));
                            }
                          }}
                          className="flex min-h-10 w-full items-center gap-2 px-4 py-2 text-left text-sm text-muted-foreground transition-opacity active:opacity-65 disabled:opacity-50"
                        >
                          <ChevronDownIcon className="size-4 shrink-0" aria-hidden="true" />
                          <span>
                            {olderSettledShelf.loading
                              ? gt`Loading`
                              : olderSettledShelf.failed
                                ? gt`Could not load older threads. Retry`
                                : gt`${plural(
                                    {
                                      count: Math.min(
                                        shelves.hiddenSettledCount,
                                        THREAD_LIST_SETTLED_PAGE_COUNT,
                                      ),
                                    },
                                    {
                                      one: part`Show ${{ count: Math.min(shelves.hiddenSettledCount, THREAD_LIST_SETTLED_PAGE_COUNT) }} more`,
                                      other: part`Show ${{ count: Math.min(shelves.hiddenSettledCount, THREAD_LIST_SETTLED_PAGE_COUNT) }} more`,
                                    },
                                  )}`}
                          </span>
                        </button>
                      ) : null}
                    </>
                  ) : null}
                </section>
              ) : null}
            </div>
          )}
        </div>

        <MobileThreadUndoNotice />

        <MobileTabDock
          activeTab="sessions"
          sessionsWorking={hasWorking}
          {...(handleCompose !== undefined ? { onCompose: handleCompose } : {})}
        />
      </div>
    </SidebarInset>
  );
}
