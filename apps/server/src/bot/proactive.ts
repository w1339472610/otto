import * as DateTime from "effect/DateTime";
import type {
  BotAssistant,
  BotAssistantId,
  BotDigestCard,
  BotDigestItem,
  BotInboxItem,
  BotMessage,
  BotProactiveConfig,
  BotRoutine,
  BotRoutineDelivery,
  BotRoutineRunStatus,
  BotRoutineScheduleKind,
  BotTask,
} from "@t3tools/contracts";

export const ROUTINE_NO_UPDATE_MARKER = "[[no-update]]";
const SILENT_MARKER = "[silent]";
const FILLER_ANSWERS = new Set([
  "",
  "empty",
  "no update",
  "no updates",
  "no output",
  "no reply",
  "no_reply",
  "no response",
  "no text",
  "无事",
  "无更新",
  "暂无更新",
]);

export const DEFAULT_BOT_PROACTIVE_CONFIG: BotProactiveConfig = {
  enabled: true,
  briefingEnabled: true,
  briefingTime: "09:00",
  briefingDays: "weekdays",
  onInterrupted: "auto_resume",
  onStall: "notify",
  stallMinutes: 60,
  systemAlerts: true,
  quietEnabled: true,
  quietStart: "22:00",
  quietEnd: "09:00",
  syncFeishu: true,
  backgroundModel: null,
  dailyRunLimit: 20,
};

export function normalizeProactiveConfig(raw: BotProactiveConfig | undefined): BotProactiveConfig {
  if (raw === undefined) return { ...DEFAULT_BOT_PROACTIVE_CONFIG };
  return {
    ...DEFAULT_BOT_PROACTIVE_CONFIG,
    ...raw,
    stallMinutes: Math.max(5, Math.min(24 * 60, Math.round(raw.stallMinutes || 60))),
    dailyRunLimit: Math.max(1, Math.min(500, Math.round(raw.dailyRunLimit || 20))),
  };
}

function localParts(now: DateTime.DateTime): DateTime.DateTime.PartsWithWeekday {
  return DateTime.toParts(DateTime.setZone(now, DateTime.zoneMakeLocal()));
}

export function localDateKey(now: DateTime.DateTime): string {
  const parts = localParts(now);
  const year = parts.year;
  const month = String(parts.month).padStart(2, "0");
  const day = String(parts.day).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseHhMm(value: string | undefined, fallbackMinutes: number): number {
  if (value === undefined) return fallbackMinutes;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (match === null) return fallbackMinutes;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours > 23 || minutes > 59) {
    return fallbackMinutes;
  }
  return hours * 60 + minutes;
}

function localMinutesOfDay(now: DateTime.DateTime): number {
  const parts = localParts(now);
  return parts.hour * 60 + parts.minute;
}

export function isInQuietHours(now: DateTime.DateTime, config: BotProactiveConfig): boolean {
  if (!config.quietEnabled) return false;
  const start = parseHhMm(config.quietStart, 22 * 60);
  const end = parseHhMm(config.quietEnd, 9 * 60);
  if (start === end) return false;
  const current = localMinutesOfDay(now);
  if (start < end) {
    return current >= start && current < end;
  }
  return current >= start || current < end;
}

export function isBriefingDue(
  config: BotProactiveConfig,
  lastBriefingDate: string | null,
  now: DateTime.DateTime,
): boolean {
  if (!config.enabled || !config.briefingEnabled) return false;
  const today = localDateKey(now);
  if (lastBriefingDate === today) return false;
  const day = localParts(now).weekDay;
  if (config.briefingDays === "weekdays" && (day === 0 || day === 6)) {
    return false;
  }
  const target = parseHhMm(config.briefingTime, 9 * 60);
  return localMinutesOfDay(now) >= target;
}

export function isRoutineDue(routine: BotRoutine, now: DateTime.DateTime): boolean {
  if (!routine.enabled || routine.lastStatus === "running") return false;
  const nowMs = DateTime.toEpochMillis(now);
  const lastRunMs = routine.lastRunAt !== undefined ? Date.parse(routine.lastRunAt) : Number.NaN;

  if (routine.scheduleKind === "interval") {
    const minutes = Math.max(15, routine.intervalMinutes ?? 60);
    if (!Number.isFinite(lastRunMs)) {
      const createdMs = Date.parse(routine.createdAt);
      return Number.isFinite(createdMs) ? nowMs - createdMs >= minutes * 60_000 : true;
    }
    return nowMs - lastRunMs >= minutes * 60_000;
  }

  const day = localParts(now).weekDay;
  if (routine.scheduleKind === "weekdays" && (day === 0 || day === 6)) {
    return false;
  }
  if (routine.scheduleKind === "weekly") {
    const targetDay = routine.weekday ?? 1;
    if (day !== targetDay) return false;
  }

  const targetMinutes = parseHhMm(routine.time, 9 * 60);
  if (localMinutesOfDay(now) < targetMinutes) return false;

  const today = localDateKey(now);
  if (Number.isFinite(lastRunMs) && localDateKey(DateTime.makeUnsafe(lastRunMs)) === today) {
    return false;
  }
  return true;
}

export function isQuietNoUpdateAnswer(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed === ROUTINE_NO_UPDATE_MARKER || trimmed.toLowerCase() === SILENT_MARKER) {
    return true;
  }
  if (trimmed.includes(ROUTINE_NO_UPDATE_MARKER)) {
    return true;
  }
  const normalized = trimmed
    .replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
  return FILLER_ANSWERS.has(normalized);
}

export function buildRoutinePrompt(routine: BotRoutine): string {
  const quietInstruction = routine.quiet
    ? `\n\n静默规则（无事不发）：如果检查后没有需要汇报的新情况或异常，请只回复 ${ROUTINE_NO_UPDATE_MARKER}，不要输出任何客套话。只有在确实有值得关注的进展、结论或异常时，才给出精简总结。`
    : "\n\n请给出精简、结构化的结论，方便用户一眼看完。";
  return `【例行任务：${routine.name}】\n${routine.prompt.trim()}${quietInstruction}`;
}

export function isRecoverableInterruption(reason: string): boolean {
  const text = reason.toLowerCase();
  return (
    text.includes("重启") ||
    text.includes("被打断") ||
    text.includes("timeout") ||
    text.includes("timed out") ||
    text.includes("超时") ||
    text.includes("network") ||
    text.includes("网络") ||
    text.includes("econn") ||
    text.includes("fetch failed") ||
    text.includes("rate limit") ||
    text.includes("429") ||
    text.includes("quota") ||
    text.includes("额度") ||
    text.includes("502") ||
    text.includes("503") ||
    text.includes("504")
  );
}

export interface StallAlert {
  readonly key: string;
  readonly kind: "waiting" | "queued" | "running" | "unanswered";
  readonly title: string;
  readonly detail: string;
  readonly meta: string;
  readonly subtitle?: string;
  readonly assistantId?: string;
  readonly channelId?: string;
  readonly seq?: number;
  readonly taskId?: string;
}

export function formatDurationZh(rawMinutes: number): string {
  const minutes = Math.max(1, Math.round(rawMinutes));
  if (minutes < 60) return `${minutes} 分钟`;
  const totalHours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  if (totalHours < 24) {
    return remMinutes === 0 ? `${totalHours} 小时` : `${totalHours} 小时 ${remMinutes} 分钟`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours === 0 ? `${days} 天` : `${days} 天 ${remHours} 小时`;
}

function truncateText(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** Turns raw shell-approval titles like `/bin/zsh -lc 'df -h' cwd /path/...` into concise labels. */
export function summarizeChoiceTitle(rawTitle: string): string {
  const compact = rawTitle.replace(/\s+/g, " ").trim();
  if (compact === "") return "待确认事项";
  const withoutCwd = compact.replace(/\s+cwd\s+\S.*$/i, "").trim();
  const shellMatch = /^\/(?:usr\/)?bin\/(?:zsh|bash|sh)\s+-[a-z]*c\s+(.+)$/i.exec(withoutCwd);
  if (shellMatch !== null && shellMatch[1] !== undefined) {
    let cmd = shellMatch[1].trim();
    if ((cmd.startsWith("'") && cmd.endsWith("'")) || (cmd.startsWith('"') && cmd.endsWith('"'))) {
      cmd = cmd.slice(1, -1).trim();
    }
    return `命令确认：${truncateText(cmd, 56)}`;
  }
  return truncateText(withoutCwd, 68);
}

const TERMINAL_TASK_STATUSES = new Set<BotTask["status"]>(["done", "failed", "stopped"]);

export function detectStalledItems(input: {
  readonly tasks: ReadonlyArray<BotTask>;
  readonly inbox: ReadonlyArray<BotInboxItem>;
  readonly messages: ReadonlyArray<BotMessage>;
  readonly assistants: ReadonlyArray<BotAssistant>;
  readonly nowMs: number;
  readonly stallMinutes: number;
  /** Live turn thread ids; runtime choice cards whose thread is no longer active are skipped. */
  readonly activeRuntimeThreadIds?: ReadonlySet<string>;
}): ReadonlyArray<StallAlert> {
  const thresholdMs = Math.max(5, input.stallMinutes) * 60_000;
  const queuedThresholdMs = Math.max(15, Math.round(input.stallMinutes / 2)) * 60_000;
  const alerts: Array<StallAlert> = [];
  const assistantById = new Map(input.assistants.map((assistant) => [assistant.id, assistant]));
  const tasksByThreadKey = new Map<string, BotTask>();
  for (const task of input.tasks) {
    tasksByThreadKey.set(`${task.channelId}:${task.recordSeq}`, task);
  }

  for (const task of input.tasks) {
    if (task.archived === true) continue;
    const createdMs = Date.parse(task.createdAt);
    if (!Number.isFinite(createdMs)) continue;
    const ageMs = input.nowMs - createdMs;
    const doerId = assistantById.has(task.doerId) ? task.doerId : undefined;

    if (task.status === "waiting" && ageMs >= thresholdMs) {
      const waited = formatDurationZh(ageMs / 60_000);
      alerts.push({
        key: `stall:waiting:${task.id}`,
        kind: "waiting",
        title: task.title,
        meta: `已等 ${waited}`,
        subtitle: "任务等你拍板",
        detail: `任务「${task.title}」正在等你拍板，已等待 ${waited}。`,
        ...(doerId === undefined ? {} : { assistantId: doerId }),
        channelId: task.channelId,
        seq: task.recordSeq,
        taskId: task.id,
      });
    } else if (task.status === "queued" && ageMs >= queuedThresholdMs) {
      const waited = formatDurationZh(ageMs / 60_000);
      alerts.push({
        key: `stall:queued:${task.id}`,
        kind: "queued",
        title: task.title,
        meta: `排队 ${waited}`,
        subtitle: "派出去后尚未开工",
        detail: `任务「${task.title}」派出去已排队 ${waited} 还未开工。`,
        ...(doerId === undefined ? {} : { assistantId: doerId }),
        channelId: task.channelId,
        seq: task.recordSeq,
        taskId: task.id,
      });
    } else if (task.status === "running") {
      const stepMs = task.step !== undefined ? Date.parse(task.step.since) : createdMs;
      const stalledMs = input.nowMs - (Number.isFinite(stepMs) ? stepMs : createdMs);
      if (stalledMs >= thresholdMs) {
        const waited = formatDurationZh(stalledMs / 60_000);
        alerts.push({
          key: `stall:running:${task.id}`,
          kind: "running",
          title: task.title,
          meta: `运行 ${waited}`,
          subtitle: "本轮运行较久尚未收尾",
          detail: `任务「${task.title}」本轮已运行 ${waited} 尚未收尾。`,
          ...(doerId === undefined ? {} : { assistantId: doerId }),
          channelId: task.channelId,
          seq: task.recordSeq,
          taskId: task.id,
        });
      }
    }
  }

  for (const item of input.inbox) {
    if (item.state !== "pending") continue;
    const createdMs = Date.parse(item.createdAt);
    if (!Number.isFinite(createdMs)) continue;
    const ageMs = input.nowMs - createdMs;
    if (ageMs >= thresholdMs * 2) {
      const waited = formatDurationZh(ageMs / 60_000);
      const owningTask = input.tasks.find((candidate) => candidate.id === item.taskId);
      const doerId =
        owningTask !== undefined && assistantById.has(owningTask.doerId)
          ? owningTask.doerId
          : undefined;
      alerts.push({
        key: `stall:inbox:${item.id}`,
        kind: "waiting",
        title: item.title,
        meta: `停留 ${waited}`,
        subtitle: "待拍板事项",
        detail: `待拍板事项「${item.title}」已停留 ${waited}。`,
        ...(doerId === undefined ? {} : { assistantId: doerId }),
        channelId: item.channelId,
        ...(owningTask === undefined ? {} : { seq: owningTask.recordSeq }),
        taskId: item.taskId,
      });
    }
  }

  // Unanswered choice cards waiting on the user.
  for (const message of input.messages) {
    if (message.choice === undefined || message.choice.answer !== undefined) continue;
    if (
      message.choice.runtimeThreadId !== undefined &&
      input.activeRuntimeThreadIds !== undefined &&
      !input.activeRuntimeThreadIds.has(message.choice.runtimeThreadId)
    ) {
      continue;
    }
    const owningTask =
      message.thread === undefined
        ? undefined
        : tasksByThreadKey.get(`${message.channelId}:${message.thread}`);
    if (
      owningTask !== undefined &&
      (owningTask.archived === true || TERMINAL_TASK_STATUSES.has(owningTask.status))
    ) {
      continue;
    }
    const createdMs = Date.parse(message.createdAt);
    if (!Number.isFinite(createdMs)) continue;
    const ageMs = input.nowMs - createdMs;
    if (ageMs >= thresholdMs) {
      const assistant = assistantById.get(message.by);
      const cleanTitle = summarizeChoiceTitle(message.choice.title);
      const waited = formatDurationZh(ageMs / 60_000);
      const prefix = assistant !== undefined ? `${assistant.name} 发起的确认卡` : "待确认卡片";
      alerts.push({
        key: `stall:choice:${message.channelId}:${message.seq}`,
        kind: "unanswered",
        title: cleanTitle,
        meta: `已等 ${waited}`,
        subtitle: assistant !== undefined ? `${assistant.name} 等待确认` : "等待你的确认",
        detail: `${prefix}「${cleanTitle}」已等待 ${waited}。`,
        ...(assistant === undefined ? {} : { assistantId: assistant.id }),
        channelId: message.channelId,
        seq: message.thread ?? message.seq,
        ...(owningTask === undefined ? {} : { taskId: owningTask.id }),
      });
    }
  }

  return alerts;
}

export function buildStallDigestCard(alerts: ReadonlyArray<StallAlert>): BotDigestCard {
  const items: Array<BotDigestItem> = alerts.map((alert) => ({
    title: alert.title,
    meta: alert.meta,
    ...(alert.subtitle === undefined ? {} : { detail: alert.subtitle }),
    tone: "warn",
    ...(alert.assistantId === undefined ? {} : { assistantId: alert.assistantId }),
    ...(alert.channelId === undefined ? {} : { channelId: alert.channelId }),
    ...(alert.seq === undefined ? {} : { seq: alert.seq }),
    ...(alert.taskId === undefined ? {} : { taskId: alert.taskId }),
  }));
  return {
    kind: "stall",
    title: "停顿提醒",
    summary: alerts.length === 1 ? "有 1 项事项等待处理" : `有 ${alerts.length} 项事项等待处理`,
    items,
  };
}

export function formatStallDigestText(alerts: ReadonlyArray<StallAlert>): string {
  if (alerts.length === 0) return "";
  if (alerts.length === 1) {
    return `【停顿提醒】${alerts[0]!.detail}`;
  }
  const visible = alerts.slice(0, 8).map((alert) => `- ${alert.detail}`);
  const extra = alerts.length > 8 ? `\n- 其余 ${alerts.length - 8} 项请在客户端卡片中查看` : "";
  return `【停顿提醒】以下 ${alerts.length} 项事项需要留意：\n${visible.join("\n")}${extra}`;
}

export function buildBriefingDigestCard(input: {
  readonly pendingInbox: ReadonlyArray<BotInboxItem>;
  readonly stalled: ReadonlyArray<StallAlert>;
  readonly failedTasks: ReadonlyArray<BotTask>;
  readonly deferredNotes: ReadonlyArray<string>;
}): BotDigestCard | null {
  const items: Array<BotDigestItem> = [];

  for (const item of input.pendingInbox.slice(0, 8)) {
    items.push({
      title: item.title,
      meta: "待拍板",
      ...(item.excerpt.trim() === "" ? {} : { detail: truncateText(item.excerpt.trim(), 72) }),
      tone: "warn",
      channelId: item.channelId,
      taskId: item.taskId,
    });
  }

  for (const alert of input.stalled.slice(0, 6)) {
    items.push({
      title: alert.title,
      meta: alert.meta,
      ...(alert.subtitle === undefined ? {} : { detail: alert.subtitle }),
      tone: "warn",
      ...(alert.assistantId === undefined ? {} : { assistantId: alert.assistantId }),
      ...(alert.channelId === undefined ? {} : { channelId: alert.channelId }),
      ...(alert.seq === undefined ? {} : { seq: alert.seq }),
      ...(alert.taskId === undefined ? {} : { taskId: alert.taskId }),
    });
  }

  for (const task of input.failedTasks.slice(0, 5)) {
    items.push({
      title: task.title,
      meta: "未完成",
      detail: truncateText((task.result ?? "执行失败").trim(), 72),
      tone: "error",
      assistantId: task.doerId,
      channelId: task.channelId,
      seq: task.recordSeq,
      taskId: task.id,
    });
  }

  for (const note of input.deferredNotes.slice(0, 6)) {
    items.push({
      title: truncateText(note, 72),
      meta: "免打扰期间",
      tone: "info",
    });
  }

  if (items.length === 0) return null;
  return {
    kind: "briefing",
    title: "每日简报",
    summary: `共 ${items.length} 项需要关注`,
    items,
  };
}

export function formatBriefingMessage(input: {
  readonly pendingInbox: ReadonlyArray<BotInboxItem>;
  readonly stalled: ReadonlyArray<StallAlert>;
  readonly failedTasks: ReadonlyArray<BotTask>;
  readonly deferredNotes: ReadonlyArray<string>;
}): string | null {
  const sections: Array<string> = [];

  if (input.pendingInbox.length > 0) {
    const lines = input.pendingInbox
      .slice(0, 8)
      .map((item) => `- **${item.title}**：${item.excerpt.slice(0, 90)}`);
    sections.push(`**待拍板（${input.pendingInbox.length} 项）**\n${lines.join("\n")}`);
  }

  if (input.stalled.length > 0) {
    const lines = input.stalled.slice(0, 6).map((alert) => `- ${alert.detail}`);
    sections.push(`**停顿提醒（${input.stalled.length} 项）**\n${lines.join("\n")}`);
  }

  if (input.failedTasks.length > 0) {
    const lines = input.failedTasks
      .slice(0, 5)
      .map((task) => `- **${task.title}**：${(task.result ?? "执行失败").slice(0, 80)}`);
    sections.push(`**未完成任务（${input.failedTasks.length} 项）**\n${lines.join("\n")}`);
  }

  if (input.deferredNotes.length > 0) {
    const lines = input.deferredNotes.slice(0, 6).map((note) => `- ${note}`);
    sections.push(`**免打扰期间汇总**\n${lines.join("\n")}`);
  }

  if (sections.length === 0) return null;
  return `【每日简报】以下是当前需要你关注的事项：\n\n${sections.join("\n\n")}`;
}

const ROUTINE_WEEKDAY_LABELS = ["日", "一", "二", "三", "四", "五", "六"] as const;

export const ROUTINE_STATUS_WORD: Record<BotRoutineRunStatus, string> = {
  running: "正在运行",
  delivered: "已送达",
  silent: "无更新",
  failed: "执行失败",
};

export function formatRoutineSchedule(routine: BotRoutine): string {
  if (routine.scheduleKind === "interval") {
    const minutes = Math.max(15, routine.intervalMinutes ?? 60);
    return `每 ${minutes} 分钟`;
  }
  const time = routine.time ?? "09:00";
  if (routine.scheduleKind === "daily") return `每天 ${time}`;
  if (routine.scheduleKind === "weekdays") return `工作日 ${time}`;
  const weekday = ROUTINE_WEEKDAY_LABELS[routine.weekday ?? 1] ?? "周一";
  return `每周${weekday} ${time}`;
}

export interface RoutineDraftInput {
  readonly id?: string | undefined;
  readonly name: string;
  readonly prompt: string;
  readonly scheduleKind: BotRoutineScheduleKind;
  readonly time?: string | undefined;
  readonly weekday?: number | undefined;
  readonly intervalMinutes?: number | undefined;
  readonly quiet?: boolean | undefined;
  readonly delivery?: BotRoutineDelivery | undefined;
  readonly deliveryChannelId?: string | undefined;
  readonly syncFeishu?: boolean | undefined;
  readonly enabled?: boolean | undefined;
}

export function routineFromInput(
  input: RoutineDraftInput,
  options: {
    readonly assistantId: BotAssistantId;
    readonly id: string;
    readonly nowIso: string;
    readonly channelIds: ReadonlySet<string>;
    readonly existing?: BotRoutine | undefined;
  },
): { ok: true; routine: BotRoutine } | { ok: false; error: string } {
  const name = input.name.trim();
  const prompt = input.prompt.trim();
  if (name === "") return { ok: false, error: "名字是空的。" };
  if (prompt === "") return { ok: false, error: "提示词是空的。" };

  let time: string | undefined;
  let weekday: number | undefined;
  let intervalMinutes: number | undefined;
  if (input.scheduleKind === "interval") {
    const minutes = input.intervalMinutes;
    if (minutes === undefined || !Number.isInteger(minutes) || minutes < 15) {
      return { ok: false, error: "间隔至少 15 分钟（整数分钟）。" };
    }
    intervalMinutes = minutes;
  } else {
    const sameKind = options.existing?.scheduleKind === input.scheduleKind;
    const rawTime = (
      input.time ??
      (sameKind ? options.existing?.time : undefined) ??
      "09:00"
    ).trim();
    const parsed = /^(\d{1,2}):(\d{2})$/.exec(rawTime);
    if (parsed === null) return { ok: false, error: "时间格式是 HH:MM，例如 09:30。" };
    const hours = Number(parsed[1]);
    const minutes = Number(parsed[2]);
    if (hours > 23 || minutes > 59) return { ok: false, error: "时间格式是 HH:MM，例如 09:30。" };
    time = `${String(hours).padStart(2, "0")}:${parsed[2]}`;
    if (input.scheduleKind === "weekly") {
      const day = Math.round(input.weekday ?? (sameKind ? (options.existing?.weekday ?? 1) : 1));
      if (day < 0 || day > 6) return { ok: false, error: "weekday 是 0=周日 到 6=周六。" };
      weekday = day;
    }
  }

  const delivery = input.delivery ?? options.existing?.delivery ?? "dm";
  let deliveryChannelId: string | undefined;
  if (delivery === "channel") {
    const channelId = input.deliveryChannelId ?? options.existing?.deliveryChannelId;
    if (channelId === undefined || !options.channelIds.has(channelId)) {
      return { ok: false, error: "发到频道时需要有效的 deliveryChannelId。" };
    }
    deliveryChannelId = channelId;
  }

  const existing = options.existing;
  return {
    ok: true,
    routine: {
      id: existing?.id ?? options.id,
      assistantId: existing?.assistantId ?? options.assistantId,
      name,
      prompt,
      scheduleKind: input.scheduleKind,
      ...(time !== undefined ? { time } : {}),
      ...(weekday !== undefined ? { weekday } : {}),
      ...(intervalMinutes !== undefined ? { intervalMinutes } : {}),
      quiet: input.quiet ?? existing?.quiet ?? true,
      delivery,
      ...(deliveryChannelId !== undefined ? { deliveryChannelId } : {}),
      syncFeishu: input.syncFeishu ?? existing?.syncFeishu ?? true,
      enabled: input.enabled ?? existing?.enabled ?? true,
      ...(existing?.lastRunAt !== undefined ? { lastRunAt: existing.lastRunAt } : {}),
      ...(existing?.lastStatus !== undefined ? { lastStatus: existing.lastStatus } : {}),
      ...(existing?.lastSummary !== undefined ? { lastSummary: existing.lastSummary } : {}),
      createdAt: existing?.createdAt ?? options.nowIso,
      updatedAt: options.nowIso,
    },
  };
}
