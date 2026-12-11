import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  resolveProjectDisplayTitle,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ChevronRightIcon,
  FolderIcon,
  GitBranchIcon,
  MessageSquareTextIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import {
  useAllEnvironmentShellsBootstrapped,
  useProjects,
  useVisibleThreadShells,
} from "~/state/entities";
import { sortScopedProjectsForSidebar } from "../Sidebar.logic";
import { SidebarInset } from "../ui/sidebar";
import { MobileTabDock } from "./MobileTabDock";

function formatShortTime(iso: string, gt: ReturnType<typeof useGT>): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return gt`now`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return gt`${{ count: diffMin }}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return gt`${{ count: diffHr }}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return gt`${{ count: diffDay }}d`;
  const date = new Date(ms);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function threadNeedsAttention(thread: EnvironmentThreadShell): boolean {
  return (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.hasActionableProposedPlan ||
    (thread.pendingGuestMessageCount ?? 0) > 0
  );
}

function threadUpdatedMs(thread: EnvironmentThreadShell): number {
  const updated = Date.parse(thread.updatedAt);
  return Number.isFinite(updated) ? updated : 0;
}

function MobileThreadRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly projectTitle: string | null;
  readonly showSeparator: boolean;
  readonly status: "attention" | "working" | "idle";
  readonly onOpen: () => void;
}) {
  const { thread, projectTitle, status } = props;
  const gt = useGT();
  const timeLabel = formatShortTime(thread.updatedAt, gt);

  return (
    <div>
      {props.showSeparator ? <div className="mx-4 h-px bg-border/60" aria-hidden="true" /> : null}
      <button
        type="button"
        onClick={props.onOpen}
        className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors active:bg-foreground/[0.04]"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {status === "attention" ? (
                <span
                  className="size-2 shrink-0 rounded-full bg-warning-foreground"
                  aria-hidden="true"
                />
              ) : status === "working" ? (
                <span className="size-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />
              ) : null}
              <span className="truncate text-sm font-medium text-foreground">
                {thread.title || gt`Untitled thread`}
              </span>
            </div>
            {timeLabel ? (
              <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                {timeLabel}
              </span>
            ) : null}
          </div>
          <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
            {projectTitle ? (
              <span className="inline-flex min-w-0 items-center gap-1 truncate">
                <FolderIcon className="size-3 shrink-0 opacity-70" />
                <span className="truncate">{projectTitle}</span>
              </span>
            ) : null}
            {thread.branch ? (
              <span className="inline-flex min-w-0 items-center gap-1 truncate opacity-80">
                <GitBranchIcon className="size-3 shrink-0 opacity-70" />
                <span className="truncate">{thread.branch}</span>
              </span>
            ) : null}
          </div>
        </div>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground/50" />
      </button>
    </div>
  );
}

export function MobileSessionsList() {
  const gt = useGT();
  const navigate = useNavigate();
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  const handleNewThread = useNewThreadHandler();
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);

  const [query, setQuery] = useState("");
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);

  const activeProjects = sortScopedProjectsForSidebar(
    projects.filter((project) => project.archivedAt == null),
    threads,
    "updated_at",
  );
  const projectByKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project]),
  );
  const projectTitleFor = (thread: EnvironmentThreadShell): string | null => {
    const project = projectByKey.get(`${thread.environmentId}:${thread.projectId}`);
    if (!project) return null;
    if (project.isScratch) return gt`No project`;
    return resolveProjectDisplayTitle(project, projects, projectGroupingSettings);
  };

  const needle = query.trim().toLowerCase();
  const visibleThreads = threads
    .filter((thread) => {
      if (selectedProjectId !== null) {
        if (`${thread.environmentId}:${thread.projectId}` !== selectedProjectId) return false;
      }
      if (needle === "") return true;
      const titleMatch = thread.title.toLowerCase().includes(needle);
      const branchMatch = (thread.branch ?? "").toLowerCase().includes(needle);
      const projectMatch = (projectTitleFor(thread) ?? "").toLowerCase().includes(needle);
      return titleMatch || branchMatch || projectMatch;
    })
    .toSorted((left, right) => threadUpdatedMs(right) - threadUpdatedMs(left));

  const activeItems: Array<{
    readonly thread: EnvironmentThreadShell;
    readonly status: "attention" | "working";
  }> = [];
  const recentItems: EnvironmentThreadShell[] = [];

  for (const thread of visibleThreads) {
    if (threadNeedsAttention(thread)) {
      activeItems.push({ thread, status: "attention" });
    } else if (isThreadWorking(thread)) {
      activeItems.push({ thread, status: "working" });
    } else {
      recentItems.push(thread);
    }
  }

  const composeProject =
    (selectedProjectId !== null
      ? activeProjects.find(
          (project) => `${project.environmentId}:${project.id}` === selectedProjectId,
        )
      : undefined) ??
    activeProjects[0] ??
    null;

  const handleCompose =
    composeProject !== null
      ? () => {
          void handleNewThread(scopeProjectRef(composeProject.environmentId, composeProject.id), {
            replace: false,
          });
        }
      : undefined;

  const openThread = (thread: EnvironmentThreadShell) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: {
        environmentId: thread.environmentId,
        threadId: thread.id,
      },
    });
  };

  const hasWorking = threads.some((thread) => isThreadWorking(thread));

  return (
    <SidebarInset className="h-dvh! min-h-0! overflow-hidden">
      <div className="flex h-dvh min-h-0 flex-1 flex-col bg-background text-foreground">
        <header className="mobile-glass-header sticky top-0 z-20 shrink-0 px-4 pb-2.5">
          <div className="flex h-11 items-center justify-between gap-2">
            <h1 className="truncate text-xl font-semibold tracking-tight text-foreground">
              <T>Chats</T>
            </h1>
          </div>
          <div className="mobile-glass-search mt-1 flex h-9 items-center gap-2 rounded-xl px-3">
            <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
            <input
              type="search"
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
          {activeProjects.length > 1 ? (
            <div className="-mx-4 mt-2.5 flex gap-1.5 overflow-x-auto px-4 pb-0.5">
              <button
                type="button"
                onClick={() => setSelectedProjectId(null)}
                className={cn(
                  "shrink-0 rounded-full px-3 py-1 text-xs font-medium transition-colors",
                  selectedProjectId === null
                    ? "bg-foreground text-background"
                    : "mobile-glass-search text-muted-foreground",
                )}
              >
                <T>All</T>
              </button>
              {activeProjects.map((project) => {
                const key = `${project.environmentId}:${project.id}`;
                const selected = selectedProjectId === key;
                const label = project.isScratch
                  ? gt`No project`
                  : resolveProjectDisplayTitle(project, projects, projectGroupingSettings);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSelectedProjectId(selected ? null : key)}
                    className={cn(
                      "max-w-44 shrink-0 truncate rounded-full px-3 py-1 text-xs font-medium transition-colors",
                      selected
                        ? "bg-foreground text-background"
                        : "mobile-glass-search text-muted-foreground",
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          ) : null}
        </header>

        <div className="mobile-dock-spacer min-h-0 flex-1 overflow-y-auto">
          {visibleThreads.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-20 text-center">
              <MessageSquareTextIcon className="size-7 text-muted-foreground/60" />
              <p className="text-sm font-medium text-foreground">
                {needle ? (
                  <T>No matching chats</T>
                ) : !bootstrapped ? (
                  <T>Loading chats…</T>
                ) : (
                  <T>No chats yet</T>
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                {needle ? (
                  <T>Try a different keyword.</T>
                ) : composeProject ? (
                  <T>Tap the compose button below to start a new thread.</T>
                ) : (
                  <T>Add a project on desktop to start coding threads.</T>
                )}
              </p>
            </div>
          ) : (
            <div className="pt-2">
              {activeItems.length > 0 ? (
                <section aria-label={gt`Active chats`}>
                  <div className="px-4 pt-1 pb-1 text-xs font-medium text-muted-foreground">
                    <T>In progress</T>
                  </div>
                  {activeItems.map(({ thread, status }, index) => (
                    <MobileThreadRow
                      key={`${thread.environmentId}:${thread.id}`}
                      thread={thread}
                      projectTitle={projectTitleFor(thread)}
                      status={status}
                      showSeparator={index > 0}
                      onOpen={() => openThread(thread)}
                    />
                  ))}
                </section>
              ) : null}

              {recentItems.length > 0 ? (
                <section aria-label={gt`Recent chats`}>
                  <div
                    className={cn(
                      "px-4 pb-1 text-xs font-medium text-muted-foreground",
                      activeItems.length > 0 ? "pt-4" : "pt-1",
                    )}
                  >
                    <T>Recent</T>
                  </div>
                  {recentItems.map((thread, index) => (
                    <MobileThreadRow
                      key={`${thread.environmentId}:${thread.id}`}
                      thread={thread}
                      projectTitle={projectTitleFor(thread)}
                      status="idle"
                      showSeparator={index > 0}
                      onOpen={() => openThread(thread)}
                    />
                  ))}
                </section>
              ) : null}
            </div>
          )}
        </div>

        <MobileTabDock
          activeTab="sessions"
          sessionsWorking={hasWorking}
          {...(handleCompose !== undefined ? { onCompose: handleCompose } : {})}
        />
      </div>
    </SidebarInset>
  );
}
