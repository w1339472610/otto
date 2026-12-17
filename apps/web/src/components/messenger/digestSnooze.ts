import type { MxDigestItem } from "./messengerModel";

export interface DigestSnoozePreset {
  readonly id: "later" | "tomorrow" | "monday" | "week";
  readonly label: string;
  readonly hint: string;
  readonly untilIso: string;
}

const MORNING_HOUR = 9;
const EVENING_HOUR = 18;
const LATER_CUTOFF_HOUR = 17;
const LATER_HOURS = 3;
const WEEKDAYS_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

function atLocalHour(day: Date, hour: number): Date {
  const next = new Date(day.getTime());
  next.setHours(hour, 0, 0, 0);
  return next;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function hhmmLocal(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatSnoozeUntilZh(untilIso: string | undefined, nowMs: number): string {
  if (untilIso === undefined) return "稍后";
  const parsed = Date.parse(untilIso);
  if (!Number.isFinite(parsed)) return "稍后";
  const target = new Date(parsed);
  const now = new Date(nowMs);
  const tomorrow = new Date(now.getTime());
  tomorrow.setDate(now.getDate() + 1);

  if (target.toDateString() === now.toDateString()) {
    return `今天 ${hhmmLocal(target)}`;
  }
  if (target.toDateString() === tomorrow.toDateString()) {
    return `明天 ${hhmmLocal(target)}`;
  }
  if (parsed - nowMs < 6 * 24 * 60 * 60_000) {
    return `${WEEKDAYS_ZH[target.getDay()] ?? ""} ${hhmmLocal(target)}`;
  }
  return `${target.getMonth() + 1}/${target.getDate()} ${hhmmLocal(target)}`;
}

/** Local-time snooze presets matching Orca's cadence: later today / in 3h, tomorrow 9:00, Monday 9:00, in a week. */
export function buildSnoozePresets(nowMs: number): ReadonlyArray<DigestSnoozePreset> {
  const today = new Date(nowMs);
  const laterDate =
    today.getHours() < LATER_CUTOFF_HOUR
      ? atLocalHour(today, EVENING_HOUR)
      : atLocalHour(today, today.getHours() + LATER_HOURS + (today.getMinutes() > 0 ? 1 : 0));

  const later: DigestSnoozePreset = {
    id: "later",
    label: today.getHours() < LATER_CUTOFF_HOUR ? "今天稍后" : `${LATER_HOURS} 小时后`,
    hint: hhmmLocal(laterDate),
    untilIso: laterDate.toISOString(),
  };

  const tomorrowDate = new Date(today.getTime());
  tomorrowDate.setDate(today.getDate() + 1);
  const tomorrowAt = atLocalHour(tomorrowDate, MORNING_HOUR);

  const mondayDate = new Date(today.getTime());
  mondayDate.setDate(today.getDate() + ((8 - today.getDay()) % 7 || 7));
  const mondayAt = atLocalHour(mondayDate, MORNING_HOUR);

  const weekDate = new Date(today.getTime());
  weekDate.setDate(today.getDate() + 7);
  const weekAt = atLocalHour(weekDate, MORNING_HOUR);

  const presets: Array<DigestSnoozePreset> = [
    later,
    {
      id: "tomorrow",
      label: "明天上午",
      hint: `明天 ${hhmmLocal(tomorrowAt)}`,
      untilIso: tomorrowAt.toISOString(),
    },
  ];
  if (mondayAt.getTime() !== tomorrowAt.getTime() && mondayAt.getTime() !== weekAt.getTime()) {
    presets.push({
      id: "monday",
      label: "下周一",
      hint: `周一 ${hhmmLocal(mondayAt)}`,
      untilIso: mondayAt.toISOString(),
    });
  }
  presets.push({
    id: "week",
    label: "一周后",
    hint: `${weekAt.getMonth() + 1}/${weekAt.getDate()} ${hhmmLocal(weekAt)}`,
    untilIso: weekAt.toISOString(),
  });
  return presets;
}

/** Orca's never-hide-one rule: avoid folding when only 1 item would be hidden. */
export function shownDigestRowCount(total: number, cap: number): number {
  if (total <= cap + 1) return total;
  return cap;
}

export interface PartitionedDigest {
  readonly needsYou: ReadonlyArray<MxDigestItem>;
  readonly urgent: ReadonlyArray<MxDigestItem>;
  readonly attention: ReadonlyArray<MxDigestItem>;
  readonly autoClosed: ReadonlyArray<MxDigestItem>;
  readonly low: ReadonlyArray<MxDigestItem>;
  readonly handled: ReadonlyArray<MxDigestItem>;
}

export function partitionDigestItems(items: ReadonlyArray<MxDigestItem>): PartitionedDigest {
  const needsYou: Array<MxDigestItem> = [];
  const autoClosed: Array<MxDigestItem> = [];
  const low: Array<MxDigestItem> = [];
  const handled: Array<MxDigestItem> = [];

  for (const item of items) {
    const status = item.status ?? "open";
    const tier = item.tier ?? "needs_you";
    if (status === "done" || status === "snoozed") {
      handled.push(item);
    } else if (tier === "auto_closed" && status === "auto_closed") {
      autoClosed.push(item);
    } else if (tier === "low") {
      low.push(item);
    } else {
      needsYou.push(item);
    }
  }

  needsYou.sort((a, b) => (a.approval === true ? 0 : 1) - (b.approval === true ? 0 : 1));
  const urgent: Array<MxDigestItem> = [];
  const attention: Array<MxDigestItem> = [];
  for (const item of needsYou) {
    if (item.approval === true || item.tone === "error") {
      urgent.push(item);
    } else {
      attention.push(item);
    }
  }
  return { needsYou, urgent, attention, autoClosed, low, handled };
}

export function formatBriefingDateZh(timestampMs: number): string {
  const d = new Date(timestampMs);
  if (!Number.isFinite(d.getTime())) return "";
  const weekday = WEEKDAYS_ZH[d.getDay()] ?? "";
  return `${weekday} · ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

export function briefingGreetingZh(timestampMs: number): string {
  const d = new Date(timestampMs);
  if (!Number.isFinite(d.getTime())) return "你好";
  const hour = d.getHours();
  if (hour < 12) return "早上好";
  if (hour < 18) return "下午好";
  return "晚上好";
}
