import { T, useGT } from "gt-react";
import {
  ArchiveIcon,
  ArrowUpRightIcon,
  BellIcon,
  BellOffIcon,
  CheckIcon,
  ChevronDownIcon,
  Clock3Icon,
  ClockIcon,
  EllipsisIcon,
  ListChecksIcon,
  ListFilterIcon,
  MenuIcon,
  RotateCcwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useLayoutEffect, useState } from "react";

import { cn } from "~/lib/utils";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { useNavigate } from "@tanstack/react-router";
import { useActiveScheduledTasksCount } from "../scheduledTasks/SidebarScheduledTasksButton";
import { groupFocusTopics, type FocusTopicEntry } from "../messenger/ConversationFocusCard";
import { CreateChannelDialog } from "../messenger/CreateChannelDialog";
import { buildSnoozePresets, formatSnoozeUntilZh } from "../messenger/digestSnooze";
import { AssistantFace, IdentityFace } from "../messenger/Faces";
import {
  assistantOf,
  elapsedText,
  isTaskSnoozedAt,
  listTime,
  ME,
  spaceTasks,
  type MxActions,
  type MxMessage,
  type MxSpace,
} from "../messenger/messengerModel";
import {
  snoozeTask,
  unsnoozeTask,
  useMessengerUiState,
  type SnoozedTaskEntry,
} from "../messenger/messengerUiStore";
import {
  MobileBottomSheet,
  MobileBottomSheetItem,
  MobileBottomSheetSeparator,
} from "./MobileBottomSheet";
import { MobileLeftDrawer } from "./MobileLeftDrawer";
import { type MobileSwipeAction, MobileSwipeableRow } from "./MobileSwipeableRow";
import { setMobileDockStatus } from "./mobileNavStore";

type MobileTaskFilter = "all" | "waiting" | "running" | "settled";

export function countSpaceWaitingItems(
  space: MxSpace,
  options?: {
    readonly now?: number;
    readonly localSnoozedTasks?: Readonly<Record<string, SnoozedTaskEntry>>;
  },
): number {
  const { waitingTopics, completedTopics } = groupFocusTopics(space, spaceTasks(space), options);
  const unansweredChoices = space.messages.filter(
    (msg) =>
      msg.by !== ME &&
      msg.thread === undefined &&
      msg.choice !== undefined &&
      msg.choice.answer === undefined,
  );
  return waitingTopics.length + completedTopics.length + unansweredChoices.length;
}

function longestElapsedMs(topics: ReadonlyArray<FocusTopicEntry>, now: number): number {
  let max = 0;
  for (const topic of topics) {
    const duration = Math.max(0, now - topic.startedAt);
    if (duration > max) max = duration;
  }
  return max;
}

function roomTitle(space: MxSpace, roomId: string): string {
  return space.rooms.find((room) => room.id === roomId)?.title ?? roomId;
}

export function MobileTasksTab(props: {
  readonly space: MxSpace;
  readonly now: number;
  readonly userName: string;
  readonly actions: MxActions;
  readonly onOpenRoom: (roomId: string) => void;
  readonly onOpenAssistantsSettings: () => void;
  readonly onCreateChannel: (name: string, memberIds: ReadonlyArray<string>) => void;
}) {
  const { space, now, actions } = props;
  const gt = useGT();
  const ui = useMessengerUiState();
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const activeScheduledCount = useActiveScheduledTasksCount();
  const primaryEnv =
    environments.find((env) => env.environmentId === primaryEnvironmentId) ?? environments[0];

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [creatingChannel, setCreatingChannel] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<MobileTaskFilter>("all");
  const [assistantFilterId, setAssistantFilterId] = useState<string | null>(null);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [actionTopic, setActionTopic] = useState<FocusTopicEntry | null>(null);
  const [openSwipeKey, setOpenSwipeKey] = useState<string | null>(null);
  const [settledExpandedOverride, setSettledExpandedOverride] = useState<boolean | null>(null);
  const [snoozedExpanded, setSnoozedExpanded] = useState(false);

  const needle = query.trim().toLowerCase();
  const buckets = groupFocusTopics(space, spaceTasks(space), {
    now,
    localSnoozedTasks: ui.snoozedTasks,
  });

  const isTopicSnoozed = (topic: FocusTopicEntry) => {
    if (topic.archived) return false;
    return topic.tasks.some((task) => isTaskSnoozedAt(task, now, ui.snoozedTasks));
  };

  const snoozeLabelOf = (topic: FocusTopicEntry): string | undefined => {
    for (const task of topic.tasks) {
      const entry = ui.snoozedTasks[task.id];
      if (entry !== undefined && entry.until > now) return entry.label;
      if (task.snoozedUntil !== undefined && task.snoozedUntil > now) {
        return formatSnoozeUntilZh(new Date(task.snoozedUntil).toISOString(), now);
      }
    }
    return undefined;
  };

  const matchesTopic = (topic: FocusTopicEntry) => {
    if (
      assistantFilterId !== null &&
      !topic.tasks.some((task) => task.doerId === assistantFilterId)
    ) {
      return false;
    }
    if (needle === "") return true;
    const roomName = roomTitle(space, topic.roomId).toLowerCase();
    const doerName = (assistantOf(space, topic.primaryTask.doerId)?.name ?? "").toLowerCase();
    return (
      topic.title.toLowerCase().includes(needle) ||
      roomName.includes(needle) ||
      doerName.includes(needle)
    );
  };

  const unansweredChoices = space.messages.filter((msg) => {
    if (msg.by === ME || msg.thread !== undefined) return false;
    if (msg.choice === undefined || msg.choice.answer !== undefined) return false;
    if (assistantFilterId !== null && msg.by !== assistantFilterId) return false;
    if (needle === "") return true;
    return (
      msg.choice.title.toLowerCase().includes(needle) ||
      roomTitle(space, msg.roomId).toLowerCase().includes(needle)
    );
  });

  const attentionTopics = [...buckets.waitingTopics, ...buckets.completedTopics].filter(
    matchesTopic,
  );
  const activeRunTopics = [...buckets.runningTopics, ...buckets.queuedTopics].filter(matchesTopic);
  const snoozedTopics = buckets.snoozedTopics.filter(matchesTopic);
  const settledTopics = buckets.settledTopics.filter(matchesTopic);

  const attentionTotal = attentionTopics.length + unansweredChoices.length;
  const runningTotal = activeRunTopics.length;
  const snoozedTotal = snoozedTopics.length;
  const settledTotal = settledTopics.length;
  const allTotal = attentionTotal + runningTotal + snoozedTotal + settledTotal;

  const settledExpanded =
    filter === "settled"
      ? true
      : settledExpandedOverride !== null
        ? settledExpandedOverride
        : false;

  const showAttention = (filter === "all" || filter === "waiting") && attentionTotal > 0;
  const showRunning = (filter === "all" || filter === "running") && runningTotal > 0;
  const showSnoozed = filter === "all" && snoozedTotal > 0;
  const showSettled = (filter === "all" || filter === "settled") && settledTotal > 0;
  const hasVisible = showAttention || showRunning || showSnoozed || showSettled;

  const totalUnread = space.rooms.reduce((sum, room) => sum + room.unread, 0);
  const globalWaitingBadge = countSpaceWaitingItems(space, {
    now,
    localSnoozedTasks: ui.snoozedTasks,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the layout-owned dock badges in step with the visible tab
  useLayoutEffect(() => {
    setMobileDockStatus({
      spaceBadge: totalUnread,
      tasksBadge: globalWaitingBadge,
    });
  }, [globalWaitingBadge, totalUnread]);

  const setTopicArchived = (topic: FocusTopicEntry, archived: boolean) => {
    for (const task of topic.tasks) {
      if ((task.archived === true) !== archived) {
        actions.archiveTask(task.id, archived);
      }
    }
  };

  const archiveAllCompleted = () => {
    for (const topic of attentionTopics) {
      if (topic.status === "done" || topic.status === "failed") {
        setTopicArchived(topic, true);
      }
    }
  };

  const hasArchivableAttention = attentionTopics.some(
    (topic) => topic.status === "done" || topic.status === "failed",
  );

  const renderTopicRow = (
    topic: FocusTopicEntry,
    index: number,
    tone: "waiting" | "running" | "snoozed" | "settled",
  ) => {
    const doer = assistantOf(space, topic.primaryTask.doerId);
    const roomLabel = roomTitle(space, topic.roomId);
    const snoozeLabel = tone === "snoozed" ? snoozeLabelOf(topic) : undefined;
    const rowKey = topic.key;
    const statusText =
      tone === "settled"
        ? gt`Settled`
        : tone === "snoozed"
          ? snoozeLabel
            ? gt`Snoozed · ${{ until: snoozeLabel }}`
            : gt`Snoozed`
          : topic.status === "waiting"
            ? topic.primaryTask.needsYouReason?.trim() || gt`Waiting for you`
            : topic.status === "running"
              ? topic.primaryTask.step
                ? gt`Step ${{ index: topic.primaryTask.step.index }}/${{ total: topic.primaryTask.step.total }} · ${{ elapsed: elapsedText(now - topic.startedAt) }}`
                : gt`Running · ${{ elapsed: elapsedText(now - topic.startedAt) }}`
              : topic.status === "waiting_dependency"
                ? gt`Waiting on dependency`
                : topic.status === "queued"
                  ? gt`Queued`
                  : topic.status === "failed"
                    ? gt`Needs attention`
                    : topic.primaryTask.needsYouReason?.trim() || gt`Has result`;

    const primaryAction: MobileSwipeAction = topic.archived
      ? {
          key: "restore",
          label: gt`Restore`,
          accessibilityLabel: gt`Restore ${{ title: topic.title }}`,
          tone: "primary",
          icon: <RotateCcwIcon className="size-4" strokeWidth={2.1} />,
          onPress: () => setTopicArchived(topic, false),
        }
      : {
          key: "settle",
          label: gt`Settle`,
          accessibilityLabel: gt`Settle ${{ title: topic.title }}`,
          tone: "primary",
          icon: <CheckIcon className="size-4" strokeWidth={2.2} />,
          onPress: () => setTopicArchived(topic, true),
        };
    const secondaryAction: MobileSwipeAction = {
      key: "more",
      label: gt`More`,
      accessibilityLabel: gt`More actions for ${{ title: topic.title }}`,
      tone: "secondary",
      icon: <EllipsisIcon className="size-4" />,
      onPress: () => setActionTopic(topic),
    };

    return (
      <MobileSwipeableRow
        key={rowKey}
        isOpen={openSwipeKey === rowKey}
        surfaceClassName="mobile-subtle-card-surface"
        onOpenChange={(open) => {
          setOpenSwipeKey((current) => (open ? rowKey : current === rowKey ? null : current));
        }}
        onSwipeStart={() => {
          setOpenSwipeKey((current) => (current !== null && current !== rowKey ? null : current));
        }}
        primaryAction={primaryAction}
        secondaryAction={secondaryAction}
      >
        {({ close }) => (
          <div className="relative">
            {index > 0 ? (
              <div className="mr-3.5 ml-[52px] h-px bg-border/60" aria-hidden="true" />
            ) : null}
            <div className="flex items-start gap-2.5 px-3.5 py-3.5 transition-colors active:bg-foreground/[0.04]">
              <button
                type="button"
                onClick={() => {
                  close();
                  actions.openThread(topic.roomId, topic.recordSeq);
                }}
                className="flex min-w-0 flex-1 items-start gap-3 text-left"
              >
                <div className={cn("mt-0.5 shrink-0", tone === "settled" && "opacity-70")}>
                  <IdentityFace
                    id={topic.primaryTask.doerId}
                    size={28}
                    assistants={space.assistants}
                    userName={props.userName}
                    working={topic.status === "running" && !topic.archived}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div
                    className={cn(
                      "line-clamp-2 text-base font-medium leading-snug",
                      tone === "settled" ? "text-muted-foreground" : "text-foreground",
                    )}
                  >
                    {topic.title}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <span
                      className={
                        tone === "settled" || tone === "snoozed"
                          ? "font-medium text-muted-foreground"
                          : topic.status === "waiting" || topic.status === "failed"
                            ? "font-semibold text-warning-foreground"
                            : tone === "running"
                              ? "font-semibold text-primary"
                              : "font-semibold text-success-foreground"
                      }
                    >
                      {statusText}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">{doer?.name ?? roomLabel}</span>
                    {doer && roomLabel !== doer.name ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{roomLabel}</span>
                      </>
                    ) : null}
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {listTime(topic.endedAt ?? topic.latestAt, now)}
                    </span>
                  </div>
                </div>
              </button>
              <button
                type="button"
                aria-label={gt`Task actions`}
                onClick={() => {
                  close();
                  setActionTopic(topic);
                }}
                className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors active:bg-foreground/[0.08] active:text-foreground"
              >
                <EllipsisIcon className="size-4.5" />
              </button>
            </div>
          </div>
        )}
      </MobileSwipeableRow>
    );
  };

  const renderChoiceRow = (msg: MxMessage, index: number) => {
    const sender = assistantOf(space, msg.by);
    const roomLabel = roomTitle(space, msg.roomId);
    return (
      <div key={`choice-${msg.roomId}-${msg.seq}`} className="relative">
        {index > 0 ? (
          <div className="mr-3.5 ml-[52px] h-px bg-border/60" aria-hidden="true" />
        ) : null}
        <button
          type="button"
          onClick={() => props.onOpenRoom(msg.roomId)}
          className="flex w-full items-start gap-3 px-3.5 py-3.5 text-left transition-colors active:bg-foreground/[0.04]"
        >
          <div className="mt-0.5 shrink-0">
            <AssistantFace assistant={sender} size={28} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="line-clamp-2 text-base font-medium leading-snug text-foreground">
              {msg.choice?.title}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <span className="font-semibold text-warning-foreground">
                <T>Decision needed</T>
              </span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{roomLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{listTime(msg.at, now)}</span>
            </div>
          </div>
        </button>
      </div>
    );
  };

  const longestWait = longestElapsedMs(
    attentionTopics.filter((topic) => topic.status === "waiting"),
    now,
  );
  const longestRun = longestElapsedMs(activeRunTopics, now);

  return (
    <div className="relative flex h-dvh min-h-0 flex-1 flex-col bg-background text-foreground">
      <header className="mobile-floating-top pointer-events-none sticky top-0 z-20 shrink-0 px-4 pb-2">
        <div className="pointer-events-auto flex items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              aria-label={gt`Open navigation menu`}
              onClick={() => setDrawerOpen(true)}
              className="mobile-glass-circle flex size-11 shrink-0 items-center justify-center rounded-full text-foreground transition-transform active:scale-95"
            >
              <MenuIcon className="size-5" strokeWidth={1.9} />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-xl font-semibold tracking-tight text-foreground">
                <T>Tasks</T>
              </h1>
              {primaryEnv ? (
                <div className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                  <span
                    className={
                      primaryEnv.connection.phase === "connected"
                        ? "size-1.5 shrink-0 rounded-full bg-success"
                        : "size-1.5 shrink-0 rounded-full bg-muted-foreground/45"
                    }
                    aria-hidden="true"
                  />
                  <span className="truncate">{primaryEnv.label}</span>
                </div>
              ) : null}
            </div>
          </div>

          <div className="mobile-glass-capsule flex h-11 shrink-0 items-center gap-0.5 rounded-full px-1">
            <button
              type="button"
              aria-label={gt`Scheduled tasks`}
              onClick={() => void navigate({ to: "/settings/scheduled-tasks" })}
              className="relative flex size-9 items-center justify-center rounded-full text-foreground transition-colors active:bg-foreground/[0.06]"
            >
              <Clock3Icon className="size-[19px]" strokeWidth={1.9} />
              {activeScheduledCount > 0 ? (
                <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary" />
              ) : null}
            </button>
            <span className="h-4 w-px bg-border/70" aria-hidden="true" />
            <button
              type="button"
              aria-label={searchOpen ? gt`Close search` : gt`Search tasks`}
              aria-expanded={searchOpen}
              onClick={() => {
                if (searchOpen) {
                  setQuery("");
                  setSearchOpen(false);
                } else {
                  setSearchOpen(true);
                }
              }}
              className="flex size-9 items-center justify-center rounded-full text-foreground transition-colors active:bg-foreground/[0.06]"
            >
              {searchOpen ? (
                <XIcon className="size-[19px]" strokeWidth={1.9} />
              ) : (
                <SearchIcon className="size-[19px]" strokeWidth={1.9} />
              )}
            </button>
            <span className="h-4 w-px bg-border/70" aria-hidden="true" />
            <button
              type="button"
              aria-label={gt`Filter tasks`}
              onClick={() => setFilterSheetOpen(true)}
              className="relative flex size-9 items-center justify-center rounded-full text-foreground transition-colors active:bg-foreground/[0.06]"
            >
              <ListFilterIcon className="size-[19px]" strokeWidth={1.9} />
              {assistantFilterId !== null ? (
                <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary" />
              ) : null}
            </button>
          </div>
        </div>

        {searchOpen || query.length > 0 ? (
          <div className="mobile-glass-search pointer-events-auto mt-2.5 flex h-11 items-center gap-2.5 rounded-full px-4">
            <SearchIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              type="search"
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              placeholder={gt`Search tasks`}
              aria-label={gt`Search tasks`}
              className="min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            {query.length > 0 ? (
              <button
                type="button"
                aria-label={gt`Clear search`}
                onClick={() => setQuery("")}
                className="-mr-1.5 flex size-9 items-center justify-center rounded-full text-muted-foreground"
              >
                <XIcon className="size-4" />
              </button>
            ) : null}
          </div>
        ) : null}
      </header>

      <div
        className="mobile-dock-spacer min-h-0 flex-1 overflow-y-auto px-4 pt-1"
        onScroll={() => {
          if (openSwipeKey !== null) setOpenSwipeKey(null);
        }}
      >
        <div className="mobile-sticky-filter-tabs flex items-center gap-2 overflow-x-auto pb-3.5">
          <button
            type="button"
            data-active={filter === "all" ? "true" : undefined}
            onClick={() => setFilter("all")}
            className="mobile-filter-pill inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors"
          >
            <span>
              <T>All</T>
            </span>
            <span className="tabular-nums opacity-75">{allTotal}</span>
          </button>
          <button
            type="button"
            data-active={filter === "waiting" ? "true" : undefined}
            onClick={() => setFilter("waiting")}
            className="mobile-filter-pill inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors"
          >
            {attentionTotal > 0 ? (
              <span className="size-1.5 rounded-full bg-warning-foreground" aria-hidden="true" />
            ) : null}
            <span>
              <T>Needs you</T>
            </span>
            <span className="tabular-nums opacity-75">{attentionTotal}</span>
          </button>
          <button
            type="button"
            data-active={filter === "running" ? "true" : undefined}
            onClick={() => setFilter("running")}
            className="mobile-filter-pill inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors"
          >
            <span>
              <T>In progress</T>
            </span>
            <span className="tabular-nums opacity-75">{runningTotal}</span>
          </button>
          {settledTotal > 0 ? (
            <button
              type="button"
              data-active={filter === "settled" ? "true" : undefined}
              onClick={() => setFilter("settled")}
              className="mobile-filter-pill inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors"
            >
              <span>
                <T>Settled</T>
              </span>
              <span className="tabular-nums opacity-75">{settledTotal}</span>
            </button>
          ) : null}
        </div>

        {!hasVisible ? (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-20 text-center">
            <ListChecksIcon className="size-7 text-muted-foreground/60" />
            <p className="text-sm font-medium text-foreground">
              {needle || assistantFilterId !== null ? (
                <T>No matching tasks</T>
              ) : (
                <T>All caught up</T>
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {needle || assistantFilterId !== null ? (
                <T>Try clearing your filter or search query.</T>
              ) : (
                <T>Assistant tasks and approvals will show up here.</T>
              )}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {showAttention ? (
              <section aria-label={gt`Needs you`}>
                <div className="flex items-center justify-between px-1 pb-2 text-xs font-semibold text-muted-foreground">
                  <span>
                    <T>Needs you</T> · {attentionTotal}
                  </span>
                  <div className="flex items-center gap-3">
                    {longestWait > 0 ? (
                      <span className="text-warning-foreground tabular-nums">
                        {gt`Longest ${{ elapsed: elapsedText(longestWait) }}`}
                      </span>
                    ) : null}
                    {hasArchivableAttention ? (
                      <button
                        type="button"
                        onClick={archiveAllCompleted}
                        className="-my-1.5 rounded-full px-1.5 py-1.5 text-xs font-semibold text-primary active:opacity-70"
                      >
                        <T>Archive all</T>
                      </button>
                    ) : null}
                  </div>
                </div>
                <div className="mobile-subtle-card overflow-hidden rounded-3xl">
                  {attentionTopics.map((topic, index) => renderTopicRow(topic, index, "waiting"))}
                  {unansweredChoices.map((msg, index) =>
                    renderChoiceRow(msg, attentionTopics.length + index),
                  )}
                </div>
              </section>
            ) : null}

            {showRunning ? (
              <section aria-label={gt`In progress`}>
                <div className="flex items-center justify-between px-1 pb-2 text-xs font-semibold text-muted-foreground">
                  <span>
                    <T>In progress</T> · {runningTotal}
                  </span>
                  {longestRun > 0 ? (
                    <span className="tabular-nums">
                      {gt`Longest ${{ elapsed: elapsedText(longestRun) }}`}
                    </span>
                  ) : null}
                </div>
                <div className="mobile-subtle-card overflow-hidden rounded-3xl">
                  {activeRunTopics.map((topic, index) => renderTopicRow(topic, index, "running"))}
                </div>
              </section>
            ) : null}

            {showSnoozed ? (
              <section aria-label={gt`Snoozed`}>
                <button
                  type="button"
                  aria-expanded={snoozedExpanded}
                  onClick={() => setSnoozedExpanded((value) => !value)}
                  className="flex min-h-10 w-full items-center justify-between px-1 text-xs font-semibold text-muted-foreground"
                >
                  <span>
                    <T>Snoozed</T> · {snoozedTotal}
                  </span>
                  <ChevronDownIcon
                    className={cn(
                      "size-4 transition-transform duration-150",
                      !snoozedExpanded && "-rotate-90",
                    )}
                  />
                </button>
                {snoozedExpanded ? (
                  <div className="mobile-subtle-card overflow-hidden rounded-3xl">
                    {snoozedTopics.map((topic, index) => renderTopicRow(topic, index, "snoozed"))}
                  </div>
                ) : null}
              </section>
            ) : null}

            {showSettled ? (
              <section aria-label={gt`Settled`}>
                <button
                  type="button"
                  aria-expanded={settledExpanded}
                  onClick={() => setSettledExpandedOverride(!settledExpanded)}
                  className="flex min-h-10 w-full items-center justify-between px-1 text-xs font-semibold text-muted-foreground"
                >
                  <span>
                    <T>Settled</T> · {settledTotal}
                  </span>
                  <ChevronDownIcon
                    className={cn(
                      "size-4 transition-transform duration-150",
                      !settledExpanded && "-rotate-90",
                    )}
                  />
                </button>
                {settledExpanded ? (
                  <div className="mobile-subtle-card overflow-hidden rounded-3xl">
                    {settledTopics.map((topic, index) => renderTopicRow(topic, index, "settled"))}
                  </div>
                ) : null}
              </section>
            ) : null}
          </div>
        )}
      </div>

      <MobileLeftDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        assistants={space.assistants}
        onOpenAssistantRoom={(assistantId) => props.onOpenRoom(`dm-${assistantId}`)}
        onOpenAssistantsSettings={props.onOpenAssistantsSettings}
        onPrimaryCreate={() => setCreatingChannel(true)}
        primaryCreateLabel={gt`New channel`}
      />

      <MobileBottomSheet
        open={filterSheetOpen}
        onOpenChange={setFilterSheetOpen}
        title={gt`Filter by assistant`}
      >
        <MobileBottomSheetItem
          label={<T>All assistants</T>}
          selected={assistantFilterId === null}
          trailing={
            assistantFilterId === null ? <CheckIcon className="size-4 text-primary" /> : null
          }
          onClick={() => {
            setAssistantFilterId(null);
            setFilterSheetOpen(false);
          }}
        />
        {space.assistants.map((assistant) => {
          const active = assistantFilterId === assistant.id;
          return (
            <MobileBottomSheetItem
              key={assistant.id}
              icon={<AssistantFace assistant={assistant} size={24} />}
              label={assistant.name}
              selected={active}
              trailing={active ? <CheckIcon className="size-4 text-primary" /> : null}
              onClick={() => {
                setAssistantFilterId(assistant.id);
                setFilterSheetOpen(false);
              }}
            />
          );
        })}
      </MobileBottomSheet>

      <MobileBottomSheet
        open={actionTopic !== null}
        onOpenChange={(open) => {
          if (!open) setActionTopic(null);
        }}
        title={actionTopic?.title ?? gt`Task actions`}
      >
        {actionTopic ? (
          <>
            <MobileBottomSheetItem
              icon={<ArrowUpRightIcon className="size-5" />}
              label={<T>Open conversation</T>}
              onClick={() => {
                const target = actionTopic;
                setActionTopic(null);
                actions.openThread(target.roomId, target.recordSeq);
              }}
            />
            {actionTopic.archived ? (
              <MobileBottomSheetItem
                icon={<RotateCcwIcon className="size-5" />}
                label={<T>Restore task</T>}
                onClick={() => {
                  const target = actionTopic;
                  setActionTopic(null);
                  setTopicArchived(target, false);
                }}
              />
            ) : (
              <>
                <MobileBottomSheetItem
                  icon={<ArchiveIcon className="size-5" />}
                  label={<T>Archive task</T>}
                  onClick={() => {
                    const target = actionTopic;
                    setActionTopic(null);
                    setTopicArchived(target, true);
                  }}
                />
                {actions.setTaskAttention ? (
                  <MobileBottomSheetItem
                    icon={
                      actionTopic.primaryTask.needsYou ? (
                        <BellOffIcon className="size-5" />
                      ) : (
                        <BellIcon className="size-5" />
                      )
                    }
                    label={
                      actionTopic.primaryTask.needsYou ? (
                        <T>Clear needs you</T>
                      ) : (
                        <T>Mark needs you</T>
                      )
                    }
                    onClick={() => {
                      const target = actionTopic;
                      const nextNeedsYou = !target.primaryTask.needsYou;
                      setActionTopic(null);
                      for (const task of target.tasks) {
                        actions.setTaskAttention?.(task.id, nextNeedsYou);
                      }
                    }}
                  />
                ) : null}
                <MobileBottomSheetSeparator />
                {isTopicSnoozed(actionTopic) ? (
                  <MobileBottomSheetItem
                    icon={<ClockIcon className="size-5" />}
                    label={<T>Wake task</T>}
                    onClick={() => {
                      const target = actionTopic;
                      setActionTopic(null);
                      for (const task of target.tasks) {
                        unsnoozeTask(task.id);
                        actions.snoozeTask?.(task.id, null);
                      }
                    }}
                  />
                ) : (
                  buildSnoozePresets(now).map((preset) => (
                    <MobileBottomSheetItem
                      key={preset.id}
                      icon={<ClockIcon className="size-5" />}
                      label={preset.label}
                      description={preset.hint}
                      onClick={() => {
                        const target = actionTopic;
                        const untilMs = Date.parse(preset.untilIso);
                        setActionTopic(null);
                        for (const task of target.tasks) {
                          if (actions.snoozeTask) {
                            actions.snoozeTask(task.id, preset.untilIso, preset.label);
                          } else if (Number.isFinite(untilMs)) {
                            snoozeTask(task.id, { until: untilMs, label: preset.label });
                          }
                        }
                      }}
                    />
                  ))
                )}
              </>
            )}
          </>
        ) : null}
      </MobileBottomSheet>

      <CreateChannelDialog
        open={creatingChannel}
        assistants={space.assistants}
        onClose={() => setCreatingChannel(false)}
        onCreate={(name, memberIds) => {
          setCreatingChannel(false);
          props.onCreateChannel(name, memberIds);
        }}
      />
    </div>
  );
}
