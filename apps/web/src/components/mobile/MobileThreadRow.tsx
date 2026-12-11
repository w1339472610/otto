import { toServerClock } from "@t3tools/client-runtime/clock";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  formatWorkingDurationLabel,
  resolveThreadProviderStack,
  resolveThreadWorkingStartedAt,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  canSnooze,
  snoozeWakeLabel,
  type SnoozePreset,
} from "@t3tools/client-runtime/state/thread-settled";
import {
  resolveSettledThreadTimestamp,
  resolveThreadActivityTimestamp,
} from "@t3tools/client-runtime/state/thread-sort";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  resolveThreadListStatus,
  shouldRecedeThreadListRow,
} from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentThreadSearchMatch } from "@t3tools/client-runtime/state/thread-search";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type EnvironmentMachineKind,
} from "@t3tools/contracts";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { msg, useGT, useMessages } from "gt-react";
import {
  AlarmClockIcon,
  ArchiveIcon,
  CheckIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotDashedIcon,
  ClockIcon,
  MessageCircleQuestionIcon,
  PinIcon,
  ShieldQuestionIcon,
  Undo2Icon,
  UserRoundIcon,
  WifiOffIcon,
} from "lucide-react";
import { useState, type MouseEvent as ReactMouseEvent } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useNowSecond } from "~/hooks/useNowSecond";
import type { MessageResolver } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { shouldShowInstanceBadge } from "~/providerInstances";
import { useEnvironmentScope, useEnvironmentScopeDenied } from "~/state/session";
import { formatRelativeTime, parseTimestampDate } from "~/timestampFormat";
import { useUiStateStore } from "~/uiStateStore";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { requestCustomSnooze } from "../CustomSnoozeDialog";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { ProjectFavicon, type ProjectFaviconProject } from "../ProjectFavicon";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { pickSnoozePreset, resolveSnoozePresets } from "../Sidebar.snooze";
import type { SidebarProviderEntry } from "../sidebar/SidebarThreadRow";
import { ThreadSearchMatchExcerpt } from "../ThreadSearchMatch";
import { Menu, MenuItem, MenuItemDetail, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { MobileSwipeableRow, type MobileSwipeAction } from "./MobileSwipeableRow";

function compactTimeLabel(
  timestamp: string | null,
  nowMs: number,
  resolve: MessageResolver,
): string {
  if (timestamp === null) return "";
  const parts = formatRelativeTime(timestamp, nowMs, resolve);
  if (parts === null) return "";
  return parts.suffix === null ? resolve(msg({ context: "relative time" })`now`) : parts.value;
}

function MobileWorkingDuration(props: {
  readonly environmentId: EnvironmentId;
  readonly startedAt: string | null;
}) {
  const startedMs = props.startedAt !== null ? Date.parse(props.startedAt) : Number.NaN;
  const nowMs = useNowSecond();
  const messages = useMessages();
  if (Number.isNaN(startedMs)) return null;
  return (
    <span className="tabular-nums">
      {formatWorkingDurationLabel(toServerClock(props.environmentId, nowMs) - startedMs, messages)}
    </span>
  );
}

function MobileProviderStack(props: {
  readonly thread: EnvironmentThreadShell;
  readonly providerEntryByInstanceId: ReadonlyMap<string, SidebarProviderEntry>;
}) {
  const stack = resolveThreadProviderStack(props.thread);
  const currentInstanceId = stack[stack.length - 1];
  if (currentInstanceId === undefined) return null;
  const currentEntry = props.providerEntryByInstanceId.get(currentInstanceId) ?? null;
  if (currentEntry === null) return null;
  const showInstanceBadge = shouldShowInstanceBadge(
    currentEntry,
    props.providerEntryByInstanceId.values(),
  );
  const current = (
    <ProviderInstanceIcon
      driverKind={currentEntry.driverKind}
      displayName={currentEntry.displayName}
      accentColor={currentEntry.accentColor}
      acpRegistryAgentId={currentEntry.acpRegistryAgentId}
      acpRegistryIconUrl={currentEntry.acpRegistryIconUrl}
      showBadge={showInstanceBadge}
      size="compact"
      iconClassName="size-3.5 opacity-65"
    />
  );
  if (stack.length === 1) {
    return <span className="inline-flex shrink-0 items-center">{current}</span>;
  }
  return (
    <span className="inline-flex shrink-0 items-center">
      {stack.slice(0, -1).map((instanceId) => {
        const entry = props.providerEntryByInstanceId.get(instanceId);
        if (entry === undefined) return null;
        return (
          <ProviderInstanceIcon
            key={instanceId}
            className="-mr-1.5 [mask-image:radial-gradient(circle_at_0.78125rem_50%,transparent_0.5625rem,black_0.59375rem)]"
            driverKind={entry.driverKind}
            displayName={entry.displayName}
            acpRegistryAgentId={entry.acpRegistryAgentId}
            acpRegistryIconUrl={entry.acpRegistryIconUrl}
            iconClassName="size-3 opacity-35 grayscale"
          />
        );
      })}
      {current}
    </span>
  );
}

export function MobileThreadRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly variant: "card" | "slim";
  readonly snoozed?: boolean;
  readonly pinned?: boolean;
  readonly wokeAt: string | null;
  readonly nowIso: string;
  readonly timestampFormat: TimestampFormat;
  readonly project: ProjectFaviconProject | null;
  readonly projectIconFallbacks?: ReadonlyArray<ProjectFaviconProject>;
  readonly projectTitle: string | null;
  readonly environmentLabel: string | null;
  readonly environmentMachine: EnvironmentMachineKind;
  readonly providerEntryByInstanceId: ReadonlyMap<string, SidebarProviderEntry>;
  readonly searchMatch?: EnvironmentThreadSearchMatch;
  readonly searchQuery?: string;
  readonly showSeparator: boolean;
  readonly settlementSupported: boolean;
  readonly snoozeSupported: boolean;
  readonly isSwipeOpen: boolean;
  readonly onSwipeOpenChange: (open: boolean) => void;
  readonly onSwipeStart: () => void;
  readonly onOpen: () => void;
  readonly onSettle: () => void;
  readonly onUnsettle: () => void;
  readonly onSnooze: (snoozedUntil: string) => void;
  readonly onUnsnooze: () => void;
  readonly onArchive: () => void;
  readonly onAcknowledgeWoke: (wokeAt: string) => void;
}) {
  const { thread, variant, project } = props;
  const gt = useGT();
  const messages = useMessages();
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00.000Z`);
  const [snoozePresets, setSnoozePresets] = useState<ReadonlyArray<SnoozePreset>>([]);

  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const threadKey = scopedThreadKey(threadRef);
  const localLastVisitedAt = useUiStateStore((state) => state.threadLastVisitedAtById[threadKey]);
  const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt);

  const canOperateThread = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const canTriageThread = !useEnvironmentScopeDenied(
    thread.environmentId,
    AuthOrchestrationOperateScope,
  );

  const snoozedRow = props.snoozed === true;
  const pinnedRow = props.pinned === true;
  const isRegeneratingTitle = thread.titleRegeneration != null;

  const rawStatus = resolveThreadListStatus(thread);
  const status = resolveThreadListRowStatus({ ...thread, lastVisitedAt });
  const isUnread = status === "ready" && hasUnseenCompletion({ ...thread, lastVisitedAt });
  const lastVisitedDate = lastVisitedAt === undefined ? null : parseTimestampDate(lastVisitedAt);
  const wokeAtDate = props.wokeAt === null ? null : parseTimestampDate(props.wokeAt);
  const isWoke =
    status === "ready" &&
    wokeAtDate !== null &&
    (lastVisitedDate === null || lastVisitedDate < wokeAtDate) &&
    thread.settledOverride !== "settled";
  const shouldRecede = shouldRecedeThreadListRow({
    status,
    isUnread,
    isWoke,
    isActive: false,
    isSelected: false,
  });

  const settledTimestamp =
    variant === "slim" && !snoozedRow ? resolveSettledThreadTimestamp(thread) : null;
  const timeLabel = compactTimeLabel(
    settledTimestamp ?? resolveThreadActivityTimestamp(thread) ?? thread.createdAt,
    nowMs,
    messages,
  );
  const snoozeWakeText =
    snoozedRow && thread.snoozedUntil != null
      ? snoozeWakeLabel(thread.snoozedUntil, { now: props.nowIso }, messages)
      : null;

  const statusPresentation =
    status === "connecting" || status === "reconnecting" || status === "offline"
      ? {
          kind: "connection" as const,
          label:
            status === "connecting"
              ? gt`Connecting`
              : status === "reconnecting"
                ? gt`Reconnecting`
                : gt`Offline`,
          className: "text-muted-foreground",
          timerStartedAt: null,
        }
      : status === "preparing" || status === "working"
        ? {
            kind: "working" as const,
            label:
              status === "preparing"
                ? gt`Setting up`
                : thread.goal?.status === "active"
                  ? gt({ context: "thread status: working on a goal" })`Goal`
                  : gt({ context: "thread status" })`Working`,
            className: "text-info-foreground",
            timerStartedAt: resolveThreadWorkingStartedAt(thread),
          }
        : status === "waiting"
          ? {
              kind: "waiting" as const,
              label: gt({ context: "thread status" })`Waiting`,
              className: "text-muted-foreground",
              timerStartedAt: thread.latestRun?.completedAt ?? null,
            }
          : status === "approval"
            ? {
                kind: "approval" as const,
                label: gt({ context: "thread status: needs approval" })`Approval`,
                className: "text-warning-foreground",
                timerStartedAt: null,
              }
            : status === "input"
              ? {
                  kind: "input" as const,
                  label: gt({ context: "thread status: needs user input" })`Input`,
                  className: "text-indigo-600 dark:text-indigo-300",
                  timerStartedAt: null,
                }
              : status === "request"
                ? {
                    kind: "request" as const,
                    label: gt({ context: "thread status: guest request" })`Request`,
                    className: "text-guest-foreground",
                    timerStartedAt: null,
                  }
                : status === "limited"
                  ? {
                      kind: "failed" as const,
                      label: gt({ context: "thread status: usage limited" })`Limited`,
                      className: "text-warning-foreground",
                      timerStartedAt: null,
                    }
                  : status === "failed"
                    ? {
                        kind: "failed" as const,
                        label: gt({ context: "thread status" })`Failed`,
                        className: "text-error-foreground",
                        timerStartedAt: null,
                      }
                    : isWoke
                      ? {
                          kind: "woke" as const,
                          label: gt({ context: "thread status: woke from snooze" })`Woke`,
                          className: "text-warning-foreground",
                          timerStartedAt: null,
                        }
                      : isUnread
                        ? {
                            kind: "done" as const,
                            label: gt({ context: "thread status" })`Done`,
                            className: "text-success-foreground",
                            timerStartedAt: null,
                          }
                        : null;

  const showsError =
    (rawStatus === "failed" || rawStatus === "limited") && Boolean(thread.runtime?.lastError);

  const primaryKind = snoozedRow
    ? "unsnooze"
    : !props.settlementSupported
      ? "archive"
      : variant === "slim"
        ? "unsettle"
        : "settle";
  const canShowSnooze =
    props.snoozeSupported && !snoozedRow && canSnooze(thread, { now: props.nowIso });
  const canSwipe = canOperateThread || (canTriageThread && primaryKind !== "archive");

  const titleText = thread.title || gt`Untitled thread`;
  const iconSizeClass = variant === "slim" ? "size-3.5" : "size-4";

  const primaryAction: MobileSwipeAction =
    primaryKind === "unsnooze"
      ? {
          key: "unsnooze",
          label: gt({ context: "verb, thread action" })`Wake`,
          accessibilityLabel: gt`Wake ${{ title: titleText }} now`,
          tone: "primary",
          icon: <ClockIcon className={iconSizeClass} strokeWidth={2.1} />,
          onPress: props.onUnsnooze,
        }
      : primaryKind === "archive"
        ? {
            key: "archive",
            label: gt({ context: "verb, thread action" })`Archive`,
            accessibilityLabel: gt`Archive ${{ title: titleText }}`,
            tone: "primary",
            icon: <ArchiveIcon className={iconSizeClass} strokeWidth={2.1} />,
            onPress: props.onArchive,
          }
        : primaryKind === "unsettle"
          ? {
              key: "unsettle",
              label: gt({ context: "verb, thread action" })`Un-settle`,
              accessibilityLabel: gt`Un-settle ${{ title: titleText }}`,
              tone: "primary",
              icon: <Undo2Icon className={iconSizeClass} strokeWidth={2.1} />,
              onPress: props.onUnsettle,
            }
          : {
              key: "settle",
              label: gt({ context: "verb, thread action" })`Settle`,
              accessibilityLabel: gt`Settle ${{ title: titleText }}`,
              tone: "primary",
              icon: <CheckIcon className={iconSizeClass} strokeWidth={2.2} />,
              onPress: props.onSettle,
            };

  const secondaryAction: MobileSwipeAction | null = canShowSnooze
    ? {
        key: "snooze",
        label: gt({ context: "verb, thread action" })`Snooze`,
        accessibilityLabel: gt`Choose when to snooze ${{ title: titleText }}`,
        tone: "secondary",
        icon: <ClockIcon className={iconSizeClass} strokeWidth={2} />,
        renderTrigger: (trigger, close) => (
          <Menu
            onOpenChange={(open) => {
              if (open) {
                setSnoozePresets(
                  resolveSnoozePresets(
                    new Date(),
                    props.timestampFormat,
                    thread.environmentId,
                    messages,
                  ),
                );
              }
            }}
          >
            <MenuTrigger render={trigger} />
            <MenuPopup align="end" sideOffset={6}>
              {snoozePresets.map((preset) => (
                <MenuItem
                  key={preset.id}
                  density="touch"
                  onClick={() => {
                    close();
                    const picked = pickSnoozePreset(
                      snoozePresets,
                      preset.id,
                      props.timestampFormat,
                      thread.environmentId,
                      messages,
                    );
                    if (picked) props.onSnooze(picked.snoozedUntil);
                  }}
                >
                  <span>{preset.label}</span>
                  <MenuItemDetail>{preset.whenLabel}</MenuItemDetail>
                </MenuItem>
              ))}
              <MenuSeparator />
              <MenuItem
                density="touch"
                onClick={() => {
                  close();
                  void requestCustomSnooze().then((choice) => {
                    if (choice) props.onSnooze(choice.snoozedUntil);
                  });
                }}
              >
                {gt({ context: "custom snooze time" })`Custom…`}
              </MenuItem>
            </MenuPopup>
          </Menu>
        ),
      }
    : null;

  const handleAcknowledgeWokeClick = (event: ReactMouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (props.wokeAt !== null) props.onAcknowledgeWoke(props.wokeAt);
  };

  const renderStatusIcon = () => {
    if (!statusPresentation) return null;
    switch (statusPresentation.kind) {
      case "connection":
        return <WifiOffIcon className="size-3.5 shrink-0" />;
      case "working":
        return <CircleDashedIcon className="size-3.5 shrink-0" />;
      case "waiting":
        return <CircleDotDashedIcon className="size-3.5 shrink-0" />;
      case "approval":
        return <ShieldQuestionIcon className="size-3.5 shrink-0" />;
      case "input":
        return <MessageCircleQuestionIcon className="size-3.5 shrink-0" />;
      case "request":
        return <UserRoundIcon className="size-3.5 shrink-0" />;
      case "failed":
        return <CircleAlertIcon className="size-3.5 shrink-0" />;
      case "woke":
        return <AlarmClockIcon className="size-3.5 shrink-0" />;
      case "done":
        return <CircleCheckIcon className="size-3.5 shrink-0" />;
    }
  };

  const rowInner =
    variant === "card" ? (
      <div className="bg-background">
        <div
          role="button"
          tabIndex={0}
          onClick={props.onOpen}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              props.onOpen();
            }
          }}
          className="w-full cursor-pointer px-4 py-2.5 text-left transition-colors active:bg-foreground/[0.04]"
        >
          <div className="flex items-start gap-2.5">
            {project ? (
              <span className="flex h-5.5 shrink-0 items-center">
                <ProjectFavicon
                  project={project}
                  fallbackProjects={props.projectIconFallbacks ?? []}
                  className="size-5"
                />
              </span>
            ) : null}
            <span
              className={cn(
                "min-w-0 flex-1 line-clamp-2 text-base leading-5.5 text-foreground",
                !shouldRecede && "font-medium",
                isRegeneratingTitle && "opacity-55",
              )}
            >
              {titleText}
            </span>
            <span className="ml-auto flex h-5.5 shrink-0 items-center gap-1.5">
              {pinnedRow ? (
                <PinIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              ) : null}
              {statusPresentation ? (
                statusPresentation.kind === "woke" ? (
                  <button
                    type="button"
                    aria-label={gt`Dismiss Woke notification`}
                    onClick={handleAcknowledgeWokeClick}
                    className={cn(
                      "inline-flex items-center gap-1 text-xs font-semibold active:opacity-60",
                      statusPresentation.className,
                    )}
                  >
                    {renderStatusIcon()}
                    <span>{statusPresentation.label}</span>
                  </button>
                ) : (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 text-xs font-semibold whitespace-nowrap",
                      statusPresentation.className,
                    )}
                  >
                    {renderStatusIcon()}
                    <span>
                      {statusPresentation.label}
                      {statusPresentation.timerStartedAt !== null ? (
                        <>
                          {" "}
                          <MobileWorkingDuration
                            environmentId={thread.environmentId}
                            startedAt={statusPresentation.timerStartedAt}
                          />
                        </>
                      ) : null}
                    </span>
                  </span>
                )
              ) : timeLabel ? (
                <span className="text-xs text-muted-foreground tabular-nums">{timeLabel}</span>
              ) : null}
            </span>
          </div>

          {props.searchMatch ? (
            <div className={cn("mt-1 flex min-w-0", project && "pl-7.5")}>
              <ThreadSearchMatchExcerpt
                match={{
                  source: props.searchMatch.source,
                  snippet: props.searchMatch.snippet,
                  query: props.searchQuery ?? "",
                }}
              />
            </div>
          ) : null}

          {showsError ? (
            <p
              className={cn(
                "mt-1 truncate text-xs",
                project && "pl-7.5",
                status === "limited" ? "text-warning-foreground" : "text-error-foreground",
              )}
            >
              {thread.runtime?.lastError}
            </p>
          ) : null}

          <div
            className={cn(
              "mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground",
              project && "pl-7.5",
            )}
          >
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              {props.environmentLabel ? (
                <>
                  <EnvironmentMachineIcon
                    kind={props.environmentMachine}
                    className="size-3.5 shrink-0 opacity-75"
                    aria-hidden="true"
                  />
                  <span className="truncate">{props.environmentLabel}</span>
                </>
              ) : props.projectTitle ? (
                <span className="truncate">{props.projectTitle}</span>
              ) : thread.branch ? (
                <span className="truncate font-mono">{thread.branch}</span>
              ) : null}
            </div>
            <MobileProviderStack
              thread={thread}
              providerEntryByInstanceId={props.providerEntryByInstanceId}
            />
          </div>
        </div>
        {props.showSeparator ? <div className="ml-4 h-px bg-border/60" aria-hidden="true" /> : null}
      </div>
    ) : (
      <div className="bg-background">
        <div
          role="button"
          tabIndex={0}
          onClick={props.onOpen}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              props.onOpen();
            }
          }}
          className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 px-4 py-2 text-left transition-colors active:bg-foreground/[0.04]"
        >
          {project ? (
            <span className="shrink-0 opacity-45">
              <ProjectFavicon
                project={project}
                fallbackProjects={props.projectIconFallbacks ?? []}
                className="size-5"
              />
            </span>
          ) : null}
          <div className="min-w-0 flex-1">
            <span
              className={cn(
                "block truncate text-sm text-muted-foreground",
                isRegeneratingTitle && "opacity-55",
              )}
            >
              {titleText}
            </span>
            {props.searchMatch ? (
              <div className="mt-0.5 flex min-w-0">
                <ThreadSearchMatchExcerpt
                  match={{
                    source: props.searchMatch.source,
                    snippet: props.searchMatch.snippet,
                    query: props.searchQuery ?? "",
                  }}
                />
              </div>
            ) : null}
          </div>
          {pinnedRow ? (
            <PinIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          ) : null}
          {snoozedRow && snoozeWakeText !== null ? (
            <span className="inline-flex shrink-0 items-center gap-1 font-mono text-xs text-info-foreground tabular-nums">
              <AlarmClockIcon className="size-3 shrink-0" aria-hidden="true" />
              {snoozeWakeText}
            </span>
          ) : timeLabel ? (
            <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
              {timeLabel}
            </span>
          ) : null}
        </div>
        {props.showSeparator ? <div className="ml-4 h-px bg-border/60" aria-hidden="true" /> : null}
      </div>
    );

  return (
    <MobileSwipeableRow
      enabled={canSwipe}
      compact={variant === "slim"}
      isOpen={props.isSwipeOpen}
      onOpenChange={props.onSwipeOpenChange}
      onSwipeStart={props.onSwipeStart}
      primaryAction={primaryAction}
      secondaryAction={secondaryAction}
    >
      {() => rowInner}
    </MobileSwipeableRow>
  );
}
