import { Dialog } from "@base-ui/react/dialog";
import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  type BotAssistant,
  type BotChannel,
  type BotRoutine,
  type BotRoutineScheduleKind,
  type EnvironmentId,
  MIN_SCHEDULED_TASK_INTERVAL_MS,
  type ProjectId,
  type ScheduledTask,
  type ScheduledTaskDelivery,
  type ScheduledTaskDeliveryMode,
  type ScheduledTaskUpsertInput,
  type ScheduledTaskUpsertSchedule,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import {
  BotIcon,
  ChevronLeftIcon,
  Clock3Icon,
  HashIcon,
  InboxIcon,
  MessageSquareIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  SendIcon,
  TerminalIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { useProjects } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import {
  setScheduledTasksCenterOpen,
  useScheduledTasksCenterOpen,
} from "~/state/scheduledTasksCenter";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { useBotSpace } from "../messenger/useBotSpace";
import { scheduledTaskDefaultModel } from "../settings/scheduledTasksSettings.logic";
import { toastManager } from "../ui/toast";

type FilterKind = "all" | "bot" | "normal";
type TaskKind = "bot" | "normal";

interface UnifiedEditorDraft {
  readonly kind: TaskKind;
  readonly existingBotRoutine: BotRoutine | null;
  readonly existingNormalTask: ScheduledTask | null;
  readonly name: string;
  readonly prompt: string;
  readonly assistantId: string;
  readonly projectId: string;
  readonly botScheduleKind: BotRoutineScheduleKind;
  readonly normalScheduleKind: "fixed_time" | "interval" | "once" | "webhook";
  readonly timeOfDay: string;
  readonly weekday: number;
  readonly intervalMinutes: string;
  readonly runAtLocal: string;
  readonly deliveryMode: ScheduledTaskDeliveryMode;
  readonly deliveryAssistantId: string;
  readonly deliveryChannelId: string;
  readonly quiet: boolean;
  readonly syncFeishu: boolean;
}

let routineIdSeq = 0;

function createRoutineId(): string {
  routineIdSeq += 1;
  return `routine-${Date.now().toString(36)}-${routineIdSeq.toString(36)}`;
}

function toLocalDateTimeInput(iso: string | undefined): string {
  const date = iso ? new Date(iso) : new Date(Date.now() + 60 * 60 * 1000);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function toIsoWithLocalOffset(localValue: string): string {
  const date = new Date(localValue);
  if (Number.isNaN(date.getTime())) {
    return new Date(Date.now() + 60 * 60 * 1000).toISOString();
  }
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMinutes);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:00${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

function SoftSwitch(props: {
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly ariaLabel: string;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props.ariaLabel}
      disabled={props.disabled}
      onClick={props.onToggle}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        props.checked ? "border-primary bg-primary" : "border-border/80 bg-foreground/15",
      )}
    >
      <span
        className={cn(
          "pointer-events-none block size-3.5 rounded-full shadow-xs transition-transform",
          props.checked
            ? "translate-x-4.5 bg-primary-foreground"
            : "translate-x-0.5 bg-muted-foreground",
        )}
      />
    </button>
  );
}

export function ScheduledTasksCenterDialog() {
  const open = useScheduledTasksCenterOpen();
  const primaryEnvironmentId = usePrimaryEnvironmentId();

  return (
    <Dialog.Root open={open} onOpenChange={setScheduledTasksCenterOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/30 backdrop-blur-xs transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 dark:bg-black/55" />
        <Dialog.Viewport className="fixed inset-0 z-50 flex items-end justify-center p-0 md:items-center md:p-4">
          <Dialog.Popup className="relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-border/75 bg-card text-foreground shadow-2xl outline-none transition-all duration-200 data-ending-style:translate-y-4 data-ending-style:opacity-0 data-starting-style:translate-y-4 data-starting-style:opacity-0 md:max-h-[85dvh] md:max-w-2xl md:rounded-3xl md:data-ending-style:scale-98 md:data-starting-style:scale-98">
            <Dialog.Title className="sr-only">
              <T>Scheduled tasks</T>
            </Dialog.Title>
            {open && primaryEnvironmentId !== null ? (
              <ScheduledTasksCenterContent
                environmentId={primaryEnvironmentId}
                onClose={() => setScheduledTasksCenterOpen(false)}
              />
            ) : open ? (
              <div className="flex flex-col items-center justify-center gap-2 p-10 text-center">
                <Clock3Icon className="size-8 text-muted-foreground" />
                <div className="text-sm font-medium">
                  <T>No connected environment</T>
                </div>
                <div className="text-xs text-muted-foreground">
                  <T>Connect an environment to manage scheduled tasks.</T>
                </div>
              </div>
            ) : null}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function ScheduledTasksCenterContent(props: {
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { environmentId } = props;
  const { environments } = useEnvironments();
  const environment = environments.find((env) => env.environmentId === environmentId);
  const connected = environment?.connection.phase === "connected";

  const botSpace = useBotSpace(true);
  const assistants: ReadonlyArray<BotAssistant> = botSpace.snapshot?.assistants ?? [];
  const channels: ReadonlyArray<BotChannel> = (botSpace.snapshot?.channels ?? []).filter(
    (channel) => channel.kind !== "dm",
  );
  const routines: ReadonlyArray<BotRoutine> = botSpace.snapshot?.routines ?? [];

  const normalTasksResult = useAtomValue(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  );
  const normalTasks: ReadonlyArray<ScheduledTask> = AsyncResult.isSuccess(normalTasksResult)
    ? normalTasksResult.value.tasks
    : [];

  const allProjects = useProjects();
  const projects = allProjects.filter(
    (project) => project.environmentId === environmentId && project.archivedAt == null,
  );
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;

  const upsertNormal = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "scheduled task upsert",
  });
  const setEnabledNormal = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "scheduled task enabled",
  });
  const runNormal = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "scheduled task run now",
  });
  const deleteNormal = useAtomCommand(serverEnvironment.deleteScheduledTask, {
    label: "scheduled task delete",
  });

  const [filter, setFilter] = useState<FilterKind>("all");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<UnifiedEditorDraft | null>(null);
  const [saving, setSaving] = useState(false);

  const weekdayLabels = [gt`Sun`, gt`Mon`, gt`Tue`, gt`Wed`, gt`Thu`, gt`Fri`, gt`Sat`] as const;

  const activeCount =
    routines.filter((r) => r.enabled).length + normalTasks.filter((t) => t.enabled).length;
  const totalCount = routines.length + normalTasks.length;

  const assistantName = (id: string | undefined) =>
    assistants.find((a) => a.id === id)?.name ?? id ?? gt`Assistant`;
  const channelName = (id: string | undefined) =>
    channels.find((c) => c.id === id)?.name ?? id ?? gt`Channel`;
  const projectName = (id: ProjectId) =>
    allProjects.find((p) => p.id === id)?.title ?? gt`Workspace`;

  const formatBotSchedule = (routine: BotRoutine): string => {
    if (routine.scheduleKind === "once") {
      const when = routine.runAt ? routine.runAt.slice(0, 16).replace("T", " ") : gt`Scheduled`;
      return gt`Once ${{ when }}`;
    }
    if (routine.scheduleKind === "interval") {
      const mins = routine.intervalMinutes ?? 60;
      return mins >= 60 && mins % 60 === 0
        ? gt`Every ${{ hours: mins / 60 }}h`
        : gt`Every ${{ mins }}m`;
    }
    const time = routine.time ?? "09:00";
    if (routine.scheduleKind === "daily") return gt`Daily ${{ time }}`;
    if (routine.scheduleKind === "weekdays") return gt`Weekdays ${{ time }}`;
    const day = weekdayLabels[routine.weekday ?? 1] ?? gt`Mon`;
    return gt`${{ day }} ${{ time }}`;
  };

  const formatNormalSchedule = (task: ScheduledTask): string => {
    const s = task.schedule;
    if (s.type === "webhook") return gt`Webhook`;
    if (s.type === "interval") {
      const mins = Math.max(1, Math.round(s.everyMs / 60_000));
      return mins >= 60 && mins % 60 === 0
        ? gt`Every ${{ hours: mins / 60 }}h`
        : gt`Every ${{ mins }}m`;
    }
    if (s.type === "once") {
      const when = s.runAt.slice(0, 16).replace("T", " ");
      return gt`Once ${{ when }}`;
    }
    if (!s.weekdays || s.weekdays.length === 0 || s.weekdays.length === 7) {
      return gt`Daily ${{ time: s.timeOfDay }}`;
    }
    if (s.weekdays.length === 5 && [1, 2, 3, 4, 5].every((day) => s.weekdays?.includes(day))) {
      return gt`Weekdays ${{ time: s.timeOfDay }}`;
    }
    const days = s.weekdays.map((day) => weekdayLabels[day] ?? "").join(", ");
    return gt`${{ days }} ${{ time: s.timeOfDay }}`;
  };

  const createEmptyDraft = (kind: TaskKind): UnifiedEditorDraft => {
    const defaultAssistantId = assistants[0]?.id ?? "";
    const defaultChannelId = channels[0]?.id ?? "";
    const defaultProjectId = projects[0]?.id ?? "";
    return {
      kind,
      existingBotRoutine: null,
      existingNormalTask: null,
      name: "",
      prompt: "",
      assistantId: defaultAssistantId,
      projectId: defaultProjectId,
      botScheduleKind: "weekdays",
      normalScheduleKind: "fixed_time",
      timeOfDay: "09:00",
      weekday: 1,
      intervalMinutes: "30",
      runAtLocal: toLocalDateTimeInput(undefined),
      deliveryMode: kind === "bot" ? "assistant" : "thread",
      deliveryAssistantId: defaultAssistantId,
      deliveryChannelId: defaultChannelId,
      quiet: kind === "bot",
      syncFeishu: false,
    };
  };

  const openEditBot = (routine: BotRoutine) => {
    setDraft({
      kind: "bot",
      existingBotRoutine: routine,
      existingNormalTask: null,
      name: routine.name,
      prompt: routine.prompt,
      assistantId: routine.assistantId,
      projectId: projects[0]?.id ?? "",
      botScheduleKind: routine.scheduleKind,
      normalScheduleKind: "fixed_time",
      timeOfDay: routine.time ?? "09:00",
      weekday: routine.weekday ?? 1,
      intervalMinutes: String(routine.intervalMinutes ?? 30),
      runAtLocal: toLocalDateTimeInput(routine.runAt),
      deliveryMode: routine.delivery === "channel" ? "channel" : "assistant",
      deliveryAssistantId: routine.assistantId,
      deliveryChannelId: routine.deliveryChannelId ?? channels[0]?.id ?? "",
      quiet: routine.quiet,
      syncFeishu: routine.syncFeishu,
    });
  };

  const openEditNormal = (task: ScheduledTask) => {
    const schedule = task.schedule;
    const delivery = task.delivery ?? null;
    setDraft({
      kind: "normal",
      existingBotRoutine: null,
      existingNormalTask: task,
      name: task.title,
      prompt: task.prompt,
      assistantId: assistants[0]?.id ?? "",
      projectId: task.projectId,
      botScheduleKind: "weekdays",
      normalScheduleKind: schedule.type,
      timeOfDay: schedule.type === "fixed_time" ? schedule.timeOfDay : "09:00",
      weekday:
        schedule.type === "fixed_time" && schedule.weekdays && schedule.weekdays.length === 1
          ? (schedule.weekdays[0] ?? 1)
          : 1,
      intervalMinutes:
        schedule.type === "interval"
          ? String(Math.max(1, Math.round(schedule.everyMs / 60_000)))
          : "30",
      runAtLocal:
        schedule.type === "once"
          ? toLocalDateTimeInput(schedule.runAt)
          : toLocalDateTimeInput(undefined),
      deliveryMode: delivery?.mode ?? "thread",
      deliveryAssistantId: delivery?.assistantId ?? assistants[0]?.id ?? "",
      deliveryChannelId: delivery?.channelId ?? channels[0]?.id ?? "",
      quiet: false,
      syncFeishu: delivery?.syncFeishu ?? false,
    });
  };

  const handleToggleBot = async (routine: BotRoutine) => {
    const err = await botSpace.command({
      type: "saveRoutine",
      routine: { ...routine, enabled: !routine.enabled },
    });
    if (err !== null) {
      toastManager.add({ type: "error", title: gt`Failed to update: ${{ err }}` });
    }
  };

  const handleRunBot = async (routine: BotRoutine) => {
    const err = await botSpace.command({ type: "runRoutineNow", id: routine.id });
    if (err !== null) {
      toastManager.add({ type: "error", title: gt`Failed to run: ${{ err }}` });
    } else {
      toastManager.add({ type: "success", title: gt`Started "${{ name: routine.name }}"` });
    }
  };

  const handleDeleteBot = async (routine: BotRoutine) => {
    const message = `${gt`Delete "${{ name: routine.name }}"?`}\n${gt`This task will stop running on its schedule.`}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    const err = await botSpace.command({ type: "deleteRoutine", id: routine.id });
    if (err !== null) {
      toastManager.add({ type: "error", title: gt`Failed to delete: ${{ err }}` });
    }
  };

  const handleToggleNormal = async (task: ScheduledTask) => {
    const result = await setEnabledNormal({
      environmentId,
      input: { id: task.id, enabled: !task.enabled },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Failed to update: ${{ err: String(squashAtomCommandFailure(result)) }}`,
      });
    }
  };

  const handleRunNormal = async (task: ScheduledTask) => {
    const result = await runNormal({ environmentId, input: { id: task.id } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Failed to run: ${{ err: String(squashAtomCommandFailure(result)) }}`,
      });
      return;
    }
    toastManager.add({ type: "success", title: gt`Triggered "${{ title: task.title }}"` });
  };

  const handleDeleteNormal = async (task: ScheduledTask) => {
    const message = `${gt`Delete "${{ title: task.title }}"?`}\n${gt`This task will stop running. Past run threads will be kept.`}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    const result = await deleteNormal({ environmentId, input: { id: task.id } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Failed to delete: ${{ err: String(squashAtomCommandFailure(result)) }}`,
      });
    }
  };

  const handleSave = async () => {
    if (!draft || saving) return;
    const trimmedName = draft.name.trim();
    const trimmedPrompt = draft.prompt.trim();
    if (!trimmedName || !trimmedPrompt) {
      toastManager.add({ type: "error", title: gt`Please enter a task name and prompt` });
      return;
    }

    setSaving(true);
    try {
      if (draft.kind === "bot") {
        const targetAssistantId =
          draft.deliveryMode === "assistant" && draft.deliveryAssistantId
            ? draft.deliveryAssistantId
            : draft.assistantId || assistants[0]?.id;
        if (!targetAssistantId) {
          toastManager.add({ type: "error", title: gt`Create an assistant in Space first` });
          return;
        }
        const nowIso = new Date().toISOString();
        const mins = Math.max(5, Number.parseInt(draft.intervalMinutes, 10) || 30);
        const existing = draft.existingBotRoutine;
        const nextRoutine: BotRoutine = {
          id: existing?.id ?? createRoutineId(),
          assistantId: targetAssistantId as BotRoutine["assistantId"],
          name: trimmedName,
          prompt: trimmedPrompt,
          scheduleKind: draft.botScheduleKind,
          ...(draft.botScheduleKind === "daily" ||
          draft.botScheduleKind === "weekdays" ||
          draft.botScheduleKind === "weekly"
            ? { time: draft.timeOfDay || "09:00" }
            : {}),
          ...(draft.botScheduleKind === "weekly" ? { weekday: draft.weekday } : {}),
          ...(draft.botScheduleKind === "interval" ? { intervalMinutes: mins } : {}),
          ...(draft.botScheduleKind === "once"
            ? { runAt: toIsoWithLocalOffset(draft.runAtLocal), deleteAfterRun: true }
            : {}),
          quiet: draft.quiet,
          delivery: draft.deliveryMode === "channel" ? "channel" : "dm",
          ...(draft.deliveryMode === "channel" && draft.deliveryChannelId
            ? { deliveryChannelId: draft.deliveryChannelId }
            : {}),
          syncFeishu: draft.syncFeishu,
          enabled: existing?.enabled ?? true,
          ...(existing?.lastRunAt ? { lastRunAt: existing.lastRunAt } : {}),
          ...(existing?.lastStatus ? { lastStatus: existing.lastStatus } : {}),
          ...(existing?.lastSummary ? { lastSummary: existing.lastSummary } : {}),
          createdAt: existing?.createdAt ?? nowIso,
          updatedAt: nowIso,
        };
        const err = await botSpace.command({ type: "saveRoutine", routine: nextRoutine });
        if (err !== null) {
          toastManager.add({ type: "error", title: gt`Failed to save: ${{ err }}` });
          return;
        }
        toastManager.add({ type: "success", title: gt`Saved "${{ name: trimmedName }}"` });
        setDraft(null);
        return;
      }

      const selectedProject = projects.find((p) => p.id === draft.projectId) ?? projects[0] ?? null;
      if (!selectedProject) {
        toastManager.add({ type: "error", title: gt`Add a workspace project first` });
        return;
      }
      const existing = draft.existingNormalTask;
      const instanceEntries = providerInstanceEntriesFor(providers, settings, selectedProject.id);
      const modelSelection =
        existing?.modelSelection ??
        scheduledTaskDefaultModel(settings, selectedProject, instanceEntries);
      if (!modelSelection) {
        toastManager.add({
          type: "error",
          title: gt`No available model found. Configure a provider in Settings first.`,
        });
        return;
      }

      let schedule: ScheduledTaskUpsertSchedule;
      if (draft.normalScheduleKind === "interval") {
        const mins = Math.max(1, Number.parseInt(draft.intervalMinutes, 10) || 30);
        schedule = {
          type: "interval",
          everyMs: Math.max(MIN_SCHEDULED_TASK_INTERVAL_MS, mins * 60_000),
        };
      } else if (draft.normalScheduleKind === "once") {
        schedule = {
          type: "once",
          runAt: toIsoWithLocalOffset(draft.runAtLocal),
        };
      } else if (draft.normalScheduleKind === "webhook") {
        schedule = { type: "webhook" };
      } else {
        schedule = {
          type: "fixed_time",
          timeOfDay: draft.timeOfDay || "09:00",
        };
      }

      const delivery: ScheduledTaskDelivery | null =
        draft.deliveryMode === "thread"
          ? null
          : {
              mode: draft.deliveryMode,
              ...(draft.deliveryMode === "assistant" && draft.deliveryAssistantId
                ? { assistantId: draft.deliveryAssistantId }
                : {}),
              ...(draft.deliveryMode === "channel" && draft.deliveryChannelId
                ? { channelId: draft.deliveryChannelId }
                : {}),
              syncFeishu: draft.syncFeishu,
            };

      const input: ScheduledTaskUpsertInput = {
        ...(existing ? { id: existing.id, requireExisting: true } : {}),
        title: trimmedName,
        prompt: trimmedPrompt,
        enabled: existing?.enabled ?? true,
        schedule,
        projectId: selectedProject.id,
        workspaceStrategy: existing?.workspaceStrategy ?? { type: "root" },
        modelSelection,
        runtimeMode: existing?.runtimeMode ?? "auto",
        interactionMode: existing?.interactionMode ?? "default",
        delivery,
      };
      const result = await upsertNormal({ environmentId, input });
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        toastManager.add({
          type: "error",
          title: gt`Failed to save: ${{ err: String(squashAtomCommandFailure(result)) }}`,
        });
        return;
      }
      toastManager.add({ type: "success", title: gt`Saved "${{ name: trimmedName }}"` });
      setDraft(null);
    } finally {
      setSaving(false);
    }
  };

  const needle = query.trim().toLowerCase();
  const visibleBot =
    filter === "normal"
      ? []
      : routines.filter((r) => {
          if (!needle) return true;
          return (
            r.name.toLowerCase().includes(needle) ||
            r.prompt.toLowerCase().includes(needle) ||
            assistantName(r.assistantId).toLowerCase().includes(needle) ||
            channelName(r.deliveryChannelId).toLowerCase().includes(needle)
          );
        });
  const visibleNormal =
    filter === "bot"
      ? []
      : normalTasks.filter((t) => {
          if (!needle) return true;
          return (
            t.title.toLowerCase().includes(needle) ||
            t.prompt.toLowerCase().includes(needle) ||
            projectName(t.projectId).toLowerCase().includes(needle) ||
            assistantName(t.delivery?.assistantId).toLowerCase().includes(needle) ||
            channelName(t.delivery?.channelId).toLowerCase().includes(needle)
          );
        });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-3 px-5 pt-4 pb-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/14 text-primary">
            <Clock3Icon className="size-4.5" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold tracking-tight text-foreground">
              <T>Scheduled tasks</T>
            </div>
            <div className="truncate text-xs text-muted-foreground">
              {gt`${{ count: activeCount }} active · Workspace & Assistant schedules`}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {draft === null ? (
            <button
              type="button"
              onClick={() => setDraft(createEmptyDraft(assistants.length > 0 ? "bot" : "normal"))}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3.5 text-xs font-medium text-primary-foreground shadow-xs transition-opacity hover:opacity-90 active:scale-98"
            >
              <PlusIcon className="size-3.5" strokeWidth={2.3} />
              <span>
                <T>New task</T>
              </span>
            </button>
          ) : null}
          <button
            type="button"
            aria-label={gt`Close scheduled tasks`}
            onClick={props.onClose}
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full bg-foreground/6 text-muted-foreground transition-colors hover:bg-foreground/12 hover:text-foreground"
          >
            <XIcon className="size-4" />
          </button>
        </div>
      </div>

      {draft === null ? (
        <>
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 px-5 pb-3.5">
            <div className="inline-flex items-center gap-0.5 rounded-full bg-muted/75 p-1">
              {(
                [
                  { id: "all", label: gt`All`, count: totalCount },
                  { id: "bot", label: gt`Assistant`, count: routines.length },
                  { id: "normal", label: gt`Standard`, count: normalTasks.length },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-all",
                    filter === tab.id
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span>{tab.label}</span>
                  <span className="text-2xs opacity-65 tabular-nums">{tab.count}</span>
                </button>
              ))}
            </div>

            <div className="relative min-w-40 flex-1 sm:max-w-56">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={gt`Search tasks, assistants, channels...`}
                className="h-8 w-full rounded-full border border-transparent bg-muted/70 pr-3.5 pl-8 text-xs text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-ring/60 focus:bg-background"
              />
            </div>
          </div>

          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 pb-5">
            {!connected ? (
              <div className="rounded-2xl bg-secondary/50 p-6 text-center text-xs text-muted-foreground">
                <T>Connecting to environment…</T>
              </div>
            ) : visibleBot.length === 0 && visibleNormal.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-2xl bg-secondary/45 px-6 py-10 text-center">
                <div className="flex size-10 items-center justify-center rounded-full bg-primary/12 text-primary">
                  <Clock3Icon className="size-5" />
                </div>
                <div className="text-sm font-medium text-foreground">
                  <T>No scheduled tasks yet</T>
                </div>
                <div className="max-w-xs text-xs text-muted-foreground">
                  <T>
                    Create a standard or assistant scheduled task and route its results to any
                    assistant or channel.
                  </T>
                </div>
              </div>
            ) : (
              <>
                {visibleBot.map((routine) => {
                  const targetLabel =
                    routine.delivery === "channel" && routine.deliveryChannelId
                      ? gt`To #${{ channel: channelName(routine.deliveryChannelId) }}`
                      : gt`To @${{ assistant: assistantName(routine.assistantId) }}`;
                  const statusTone =
                    routine.lastStatus === "delivered"
                      ? "bg-success"
                      : routine.lastStatus === "running"
                        ? "bg-info"
                        : routine.lastStatus === "failed"
                          ? "bg-destructive"
                          : "bg-muted-foreground";
                  const statusLabel =
                    routine.lastStatus === "delivered"
                      ? gt`Delivered`
                      : routine.lastStatus === "running"
                        ? gt`Running`
                        : routine.lastStatus === "failed"
                          ? gt`Failed`
                          : routine.lastStatus === "silent"
                            ? gt`Quiet`
                            : routine.enabled
                              ? gt`Scheduled`
                              : gt`Paused`;

                  return (
                    <div
                      key={`bot-${routine.id}`}
                      className={cn(
                        "flex flex-col gap-2.5 rounded-2xl border border-border/55 bg-secondary/50 px-4 py-3.5 transition-colors hover:border-border hover:bg-secondary/80",
                        !routine.enabled && "opacity-55",
                      )}
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
                            <BotIcon className="size-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-semibold text-foreground">
                                {routine.name}
                              </span>
                              <span className="rounded-full bg-primary/14 px-2 py-0.5 text-2xs font-medium text-primary">
                                <T>Assistant</T>
                              </span>
                              <span className="text-2xs text-muted-foreground">
                                {assistantName(routine.assistantId)}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate text-xs text-muted-foreground">
                              {routine.prompt}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            aria-label={gt`Run now`}
                            onClick={() => void handleRunBot(routine)}
                            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
                          >
                            <PlayIcon className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={gt`Edit`}
                            onClick={() => openEditBot(routine)}
                            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
                          >
                            <PencilIcon className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={gt`Delete`}
                            onClick={() => void handleDeleteBot(routine)}
                            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
                          >
                            <Trash2Icon className="size-3.5" />
                          </button>
                          <div className="ml-1">
                            <SoftSwitch
                              checked={routine.enabled}
                              ariaLabel={gt`Toggle ${{ name: routine.name }}`}
                              onToggle={() => void handleToggleBot(routine)}
                            />
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pl-0 sm:pl-11">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded-full bg-foreground/6 px-2.5 py-0.5 text-2xs text-foreground">
                            <Clock3Icon className="size-3 text-muted-foreground" />
                            {formatBotSchedule(routine)}
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-full bg-info/14 px-2.5 py-0.5 text-2xs text-foreground">
                            <SendIcon className="size-3 text-info" />
                            {targetLabel}
                          </span>
                          {routine.quiet ? (
                            <span className="rounded-full bg-foreground/4 px-2.5 py-0.5 text-2xs text-muted-foreground">
                              <T>Quiet if empty</T>
                            </span>
                          ) : null}
                          {routine.syncFeishu ? (
                            <span className="rounded-full bg-foreground/4 px-2.5 py-0.5 text-2xs text-muted-foreground">
                              <T>Feishu sync</T>
                            </span>
                          ) : null}
                        </div>

                        <span className="inline-flex items-center gap-1.5 text-2xs text-muted-foreground">
                          <span className={cn("size-1.5 rounded-full", statusTone)} />
                          <span>
                            {statusLabel}
                            {routine.lastRunAt
                              ? ` · ${formatRelativeTimeLabel(routine.lastRunAt)}`
                              : ""}
                          </span>
                        </span>
                      </div>
                    </div>
                  );
                })}

                {visibleNormal.map((task) => {
                  const delivery = task.delivery ?? null;
                  const deliveryLabel =
                    delivery?.mode === "channel" && delivery.channelId
                      ? gt`To #${{ channel: channelName(delivery.channelId) }}`
                      : delivery?.mode === "assistant"
                        ? gt`To @${{ assistant: assistantName(delivery.assistantId) }}`
                        : gt`Thread only`;
                  const statusTone =
                    task.lastRunStatus === "succeeded"
                      ? "bg-success"
                      : task.lastRunStatus === "running"
                        ? "bg-info"
                        : task.lastRunStatus === "failed"
                          ? "bg-destructive"
                          : "bg-muted-foreground";
                  const statusLabel =
                    task.lastRunStatus === "succeeded"
                      ? gt`Succeeded`
                      : task.lastRunStatus === "running"
                        ? gt`Running`
                        : task.lastRunStatus === "failed"
                          ? gt`Failed`
                          : task.enabled
                            ? gt`Scheduled`
                            : gt`Paused`;

                  return (
                    <div
                      key={`normal-${task.id}`}
                      className={cn(
                        "flex flex-col gap-2.5 rounded-2xl border border-border/55 bg-secondary/50 px-4 py-3.5 transition-colors hover:border-border hover:bg-secondary/80",
                        !task.enabled && "opacity-55",
                      )}
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground/8 text-muted-foreground">
                            <TerminalIcon className="size-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-semibold text-foreground">
                                {task.title}
                              </span>
                              <span className="rounded-full bg-foreground/8 px-2 py-0.5 text-2xs font-medium text-muted-foreground">
                                <T>Standard</T>
                              </span>
                              <span className="text-2xs text-muted-foreground">
                                {projectName(task.projectId)}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate text-xs text-muted-foreground">
                              {task.prompt}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            aria-label={gt`Run now`}
                            onClick={() => void handleRunNormal(task)}
                            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
                          >
                            <PlayIcon className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={gt`Edit`}
                            onClick={() => openEditNormal(task)}
                            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
                          >
                            <PencilIcon className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={gt`Delete`}
                            onClick={() => void handleDeleteNormal(task)}
                            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
                          >
                            <Trash2Icon className="size-3.5" />
                          </button>
                          <div className="ml-1">
                            <SoftSwitch
                              checked={task.enabled}
                              ariaLabel={gt`Toggle ${{ title: task.title }}`}
                              onToggle={() => void handleToggleNormal(task)}
                            />
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pl-0 sm:pl-11">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded-full bg-foreground/6 px-2.5 py-0.5 text-2xs text-foreground">
                            <Clock3Icon className="size-3 text-muted-foreground" />
                            {formatNormalSchedule(task)}
                          </span>
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-2xs text-foreground",
                              delivery && delivery.mode !== "thread"
                                ? "bg-info/14"
                                : "bg-foreground/6",
                            )}
                          >
                            {delivery && delivery.mode !== "thread" ? (
                              <SendIcon className="size-3 text-info" />
                            ) : (
                              <InboxIcon className="size-3 text-muted-foreground" />
                            )}
                            {deliveryLabel}
                          </span>
                          {delivery?.syncFeishu ? (
                            <span className="rounded-full bg-foreground/4 px-2.5 py-0.5 text-2xs text-muted-foreground">
                              <T>Feishu sync</T>
                            </span>
                          ) : null}
                        </div>

                        <span className="inline-flex items-center gap-1.5 text-2xs text-muted-foreground">
                          <span className={cn("size-1.5 rounded-full", statusTone)} />
                          <span>
                            {statusLabel}
                            {task.lastRunAt ? ` · ${formatRelativeTimeLabel(task.lastRunAt)}` : ""}
                          </span>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </>
      ) : (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setDraft(null)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-foreground/6 py-1.5 pr-3 pl-2 text-xs font-medium text-foreground transition-colors hover:bg-foreground/12"
            >
              <ChevronLeftIcon className="size-3.5" />
              <span>
                <T>Back</T>
              </span>
            </button>
            <span className="text-xs font-semibold text-muted-foreground">
              {draft.existingBotRoutine || draft.existingNormalTask ? (
                <T>Edit scheduled task</T>
              ) : (
                <T>New scheduled task</T>
              )}
            </span>
          </div>

          {!draft.existingBotRoutine && !draft.existingNormalTask ? (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-foreground">
                <T>Task type</T>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      kind: "bot",
                      deliveryMode:
                        draft.deliveryMode === "thread" ? "assistant" : draft.deliveryMode,
                      quiet: true,
                    })
                  }
                  className={cn(
                    "flex cursor-pointer flex-col gap-1 rounded-2xl border p-3 text-left transition-colors",
                    draft.kind === "bot"
                      ? "border-primary bg-primary/10"
                      : "border-border/70 bg-secondary/45 hover:bg-secondary/80",
                  )}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <BotIcon className="size-4 text-primary" />
                    <span>
                      <T>Assistant scheduled task</T>
                    </span>
                  </div>
                  <div className="text-2xs text-muted-foreground">
                    <T>Runs with an assistant, memory, and proactive reporting</T>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      kind: "normal",
                      quiet: false,
                    })
                  }
                  className={cn(
                    "flex cursor-pointer flex-col gap-1 rounded-2xl border p-3 text-left transition-colors",
                    draft.kind === "normal"
                      ? "border-primary bg-primary/10"
                      : "border-border/70 bg-secondary/45 hover:bg-secondary/80",
                  )}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <TerminalIcon className="size-4 text-muted-foreground" />
                    <span>
                      <T>Standard scheduled task</T>
                    </span>
                  </div>
                  <div className="text-2xs text-muted-foreground">
                    <T>Runs a coding thread in a workspace project or via webhook</T>
                  </div>
                </button>
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-foreground" htmlFor="st-name">
                <T>Task name</T>
              </label>
              <input
                id="st-name"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder={gt`e.g. Morning project briefing`}
                className="h-9 w-full rounded-xl border border-border/75 bg-secondary/50 px-3 text-xs text-foreground outline-none focus:border-primary focus:bg-background"
              />
            </div>

            {draft.kind === "bot" ? (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground" htmlFor="st-assistant">
                  <T>Assistant</T>
                </label>
                <select
                  id="st-assistant"
                  value={draft.assistantId}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      assistantId: e.target.value,
                      deliveryAssistantId: e.target.value,
                    })
                  }
                  className="h-9 w-full rounded-xl border border-border/75 bg-secondary/50 px-3 text-xs text-foreground outline-none focus:border-primary focus:bg-background"
                >
                  {assistants.length === 0 ? (
                    <option value="">{gt`No assistants available`}</option>
                  ) : (
                    assistants.map((assistant) => (
                      <option key={assistant.id} value={assistant.id}>
                        {assistant.name}
                      </option>
                    ))
                  )}
                </select>
              </div>
            ) : (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground" htmlFor="st-project">
                  <T>Project</T>
                </label>
                <select
                  id="st-project"
                  value={draft.projectId}
                  onChange={(e) => setDraft({ ...draft, projectId: e.target.value })}
                  className="h-9 w-full rounded-xl border border-border/75 bg-secondary/50 px-3 text-xs text-foreground outline-none focus:border-primary focus:bg-background"
                >
                  {projects.length === 0 ? (
                    <option value="">{gt`No projects available`}</option>
                  ) : (
                    projects.map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.title}
                      </option>
                    ))
                  )}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-foreground" htmlFor="st-freq">
                <T>Schedule</T>
              </label>
              {draft.kind === "bot" ? (
                <select
                  id="st-freq"
                  value={draft.botScheduleKind}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      botScheduleKind: e.target.value as BotRoutineScheduleKind,
                    })
                  }
                  className="h-9 w-full rounded-xl border border-border/75 bg-secondary/50 px-3 text-xs text-foreground outline-none focus:border-primary focus:bg-background"
                >
                  <option value="weekdays">{gt`Weekdays`}</option>
                  <option value="daily">{gt`Every day`}</option>
                  <option value="weekly">{gt`Weekly`}</option>
                  <option value="interval">{gt`Interval`}</option>
                  <option value="once">{gt`One-time`}</option>
                </select>
              ) : (
                <select
                  id="st-freq"
                  value={draft.normalScheduleKind}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      normalScheduleKind: e.target
                        .value as UnifiedEditorDraft["normalScheduleKind"],
                    })
                  }
                  className="h-9 w-full rounded-xl border border-border/75 bg-secondary/50 px-3 text-xs text-foreground outline-none focus:border-primary focus:bg-background"
                >
                  <option value="fixed_time">{gt`Daily fixed time`}</option>
                  <option value="interval">{gt`Interval`}</option>
                  <option value="once">{gt`One-time`}</option>
                  <option value="webhook">{gt`Webhook`}</option>
                </select>
              )}
            </div>

            <div className="space-y-1.5">
              {(draft.kind === "bot" && draft.botScheduleKind === "interval") ||
              (draft.kind === "normal" && draft.normalScheduleKind === "interval") ? (
                <>
                  <label className="text-xs font-semibold text-foreground" htmlFor="st-interval">
                    <T>Interval (minutes)</T>
                  </label>
                  <input
                    id="st-interval"
                    type="number"
                    min={1}
                    value={draft.intervalMinutes}
                    onChange={(e) => setDraft({ ...draft, intervalMinutes: e.target.value })}
                    className="h-9 w-full rounded-xl border border-border/75 bg-secondary/50 px-3 text-xs text-foreground outline-none focus:border-primary focus:bg-background"
                  />
                </>
              ) : (draft.kind === "bot" && draft.botScheduleKind === "once") ||
                (draft.kind === "normal" && draft.normalScheduleKind === "once") ? (
                <>
                  <label className="text-xs font-semibold text-foreground" htmlFor="st-runat">
                    <T>Run at</T>
                  </label>
                  <input
                    id="st-runat"
                    type="datetime-local"
                    value={draft.runAtLocal}
                    onChange={(e) => setDraft({ ...draft, runAtLocal: e.target.value })}
                    className="h-9 w-full rounded-xl border border-border/75 bg-secondary/50 px-3 text-xs text-foreground outline-none focus:border-primary focus:bg-background"
                  />
                </>
              ) : draft.kind === "normal" && draft.normalScheduleKind === "webhook" ? (
                <>
                  <div className="text-xs font-semibold text-foreground">
                    <T>Trigger</T>
                  </div>
                  <div className="flex h-9 items-center rounded-xl bg-secondary/50 px-3 text-xs text-muted-foreground">
                    <T>Webhook URL is generated after saving</T>
                  </div>
                </>
              ) : (
                <>
                  <label className="text-xs font-semibold text-foreground" htmlFor="st-time">
                    <T>Time</T>
                  </label>
                  <div className="flex gap-2">
                    {draft.kind === "bot" && draft.botScheduleKind === "weekly" ? (
                      <select
                        aria-label={gt`Weekday`}
                        value={draft.weekday}
                        onChange={(e) => setDraft({ ...draft, weekday: Number(e.target.value) })}
                        className="h-9 w-24 rounded-xl border border-border/75 bg-secondary/50 px-2.5 text-xs text-foreground outline-none focus:border-primary focus:bg-background"
                      >
                        {weekdayLabels.map((label, idx) => (
                          <option key={label} value={idx}>
                            {label}
                          </option>
                        ))}
                      </select>
                    ) : null}
                    <input
                      id="st-time"
                      type="time"
                      value={draft.timeOfDay}
                      onChange={(e) => setDraft({ ...draft, timeOfDay: e.target.value })}
                      className="h-9 flex-1 rounded-xl border border-border/75 bg-secondary/50 px-3 text-xs text-foreground outline-none focus:border-primary focus:bg-background"
                    />
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-foreground" htmlFor="st-prompt">
              <T>Prompt</T>
            </label>
            <textarea
              id="st-prompt"
              value={draft.prompt}
              onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
              rows={3}
              placeholder={gt`Describe what to check, summarize, or run when triggered...`}
              className="w-full resize-y rounded-xl border border-border/75 bg-secondary/50 px-3 py-2.5 text-xs text-foreground outline-none focus:border-primary focus:bg-background"
            />
          </div>

          <div className="space-y-3 rounded-2xl border border-info/25 bg-info/6 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">
                <T>Send result to</T>
              </span>
              <span className="text-2xs text-muted-foreground">
                <T>Route output to an assistant or channel</T>
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setDraft({ ...draft, deliveryMode: "assistant" })}
                className={cn(
                  "inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full border px-3 py-2 text-xs font-medium transition-colors",
                  draft.deliveryMode === "assistant"
                    ? "border-primary bg-primary/14 text-foreground"
                    : "border-transparent bg-card/85 text-muted-foreground hover:text-foreground",
                )}
              >
                <MessageSquareIcon className="size-3.5" />
                <span>
                  <T>Assistant DM</T>
                </span>
              </button>
              <button
                type="button"
                onClick={() => setDraft({ ...draft, deliveryMode: "channel" })}
                className={cn(
                  "inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full border px-3 py-2 text-xs font-medium transition-colors",
                  draft.deliveryMode === "channel"
                    ? "border-primary bg-primary/14 text-foreground"
                    : "border-transparent bg-card/85 text-muted-foreground hover:text-foreground",
                )}
              >
                <HashIcon className="size-3.5" />
                <span>
                  <T>Channel</T>
                </span>
              </button>
              {draft.kind === "normal" ? (
                <button
                  type="button"
                  onClick={() => setDraft({ ...draft, deliveryMode: "thread" })}
                  className={cn(
                    "inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full border px-3 py-2 text-xs font-medium transition-colors",
                    draft.deliveryMode === "thread"
                      ? "border-primary bg-primary/14 text-foreground"
                      : "border-transparent bg-card/85 text-muted-foreground hover:text-foreground",
                  )}
                >
                  <InboxIcon className="size-3.5" />
                  <span>
                    <T>Thread only</T>
                  </span>
                </button>
              ) : null}
            </div>

            {draft.deliveryMode === "assistant" ? (
              <div className="space-y-1">
                <label
                  className="text-xs font-medium text-foreground"
                  htmlFor="st-delivery-assistant"
                >
                  <T>Target assistant</T>
                </label>
                <select
                  id="st-delivery-assistant"
                  value={draft.deliveryAssistantId}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      deliveryAssistantId: e.target.value,
                      ...(draft.kind === "bot" ? { assistantId: e.target.value } : {}),
                    })
                  }
                  className="h-9 w-full rounded-xl border border-border/75 bg-card px-3 text-xs text-foreground outline-none focus:border-primary"
                >
                  {assistants.length === 0 ? (
                    <option value="">{gt`No assistants available`}</option>
                  ) : (
                    assistants.map((assistant) => (
                      <option key={assistant.id} value={assistant.id}>
                        @{assistant.name}
                      </option>
                    ))
                  )}
                </select>
              </div>
            ) : null}

            {draft.deliveryMode === "channel" ? (
              <div className="space-y-1">
                <label
                  className="text-xs font-medium text-foreground"
                  htmlFor="st-delivery-channel"
                >
                  <T>Target channel</T>
                </label>
                <select
                  id="st-delivery-channel"
                  value={draft.deliveryChannelId}
                  onChange={(e) => setDraft({ ...draft, deliveryChannelId: e.target.value })}
                  className="h-9 w-full rounded-xl border border-border/75 bg-card px-3 text-xs text-foreground outline-none focus:border-primary"
                >
                  {channels.length === 0 ? (
                    <option value="">{gt`No channels available`}</option>
                  ) : (
                    channels.map((channel) => (
                      <option key={channel.id} value={channel.id}>
                        #{channel.name}
                      </option>
                    ))
                  )}
                </select>
              </div>
            ) : null}

            {draft.kind === "bot" ? (
              <div className="flex items-center justify-between gap-3 border-t border-border/45 pt-2.5">
                <div>
                  <div className="text-xs font-medium text-foreground">
                    <T>Stay quiet when there is nothing new</T>
                  </div>
                  <div className="text-2xs text-muted-foreground">
                    <T>Skip sending a message when no updates or issues are found</T>
                  </div>
                </div>
                <SoftSwitch
                  checked={draft.quiet}
                  ariaLabel={gt`Stay quiet when there is nothing new`}
                  onToggle={() => setDraft({ ...draft, quiet: !draft.quiet })}
                />
              </div>
            ) : null}

            {draft.deliveryMode !== "thread" ? (
              <div className="flex items-center justify-between gap-3 border-t border-border/45 pt-2.5">
                <div>
                  <div className="text-xs font-medium text-foreground">
                    <T>Also send to Feishu</T>
                  </div>
                  <div className="text-2xs text-muted-foreground">
                    <T>Forward the result to the bound Feishu conversation</T>
                  </div>
                </div>
                <SoftSwitch
                  checked={draft.syncFeishu}
                  ariaLabel={gt`Also send to Feishu`}
                  onToggle={() => setDraft({ ...draft, syncFeishu: !draft.syncFeishu })}
                />
              </div>
            ) : null}
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setDraft(null)}
              className="inline-flex h-9 cursor-pointer items-center rounded-full bg-foreground/7 px-4 text-xs font-medium text-foreground transition-colors hover:bg-foreground/12"
            >
              <T>Cancel</T>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex h-9 cursor-pointer items-center rounded-full bg-primary px-5 text-xs font-medium text-primary-foreground shadow-xs transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {saving ? <T>Saving…</T> : <T>Save task</T>}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
