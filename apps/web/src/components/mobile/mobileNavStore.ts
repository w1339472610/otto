import { useSyncExternalStore } from "react";

export type MobileSettingsView = "list" | "detail";
export type MobileDockTab = "space" | "tasks" | "sessions";

export interface MobileDockStatus {
  readonly spaceBadge: number;
  readonly tasksBadge: number;
  readonly sessionsWorking: boolean;
}

const PINNED_ROOMS_STORAGE_KEY = "t3code:mobile:pinned-rooms";
const DISMISSED_ROOMS_STORAGE_KEY = "t3code:mobile:dismissed-rooms";

interface MobileNavState {
  readonly settingsView: MobileSettingsView;
  readonly pinnedRoomIds: ReadonlyArray<string>;
  readonly dismissedRooms: Readonly<Record<string, number>>;
  readonly dockStatus: MobileDockStatus;
}

function readStoredPinnedRoomIds(): ReadonlyArray<string> {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(PINNED_ROOMS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.length > 0);
  } catch {
    return [];
  }
}

function writeStoredPinnedRoomIds(ids: ReadonlyArray<string>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PINNED_ROOMS_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

function readStoredDismissedRooms(): Readonly<Record<string, number>> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(DISMISSED_ROOMS_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "number" && Number.isFinite(value)) {
        out[key] = value;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeStoredDismissedRooms(rooms: Readonly<Record<string, number>>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DISMISSED_ROOMS_STORAGE_KEY, JSON.stringify(rooms));
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

let state: MobileNavState = {
  settingsView: "detail",
  pinnedRoomIds: readStoredPinnedRoomIds(),
  dismissedRooms: readStoredDismissedRooms(),
  dockStatus: { spaceBadge: 0, tasksBadge: 0, sessionsWorking: false },
};

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): MobileNavState {
  return state;
}

export function setMobileSettingsView(view: MobileSettingsView): void {
  if (state.settingsView === view) return;
  state = { ...state, settingsView: view };
  emit();
}

export function useMobileSettingsView(): MobileSettingsView {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot).settingsView;
}

export function toggleMobilePinnedRoom(roomId: string): boolean {
  const exists = state.pinnedRoomIds.includes(roomId);
  const next = exists
    ? state.pinnedRoomIds.filter((id) => id !== roomId)
    : [roomId, ...state.pinnedRoomIds];
  state = { ...state, pinnedRoomIds: next };
  writeStoredPinnedRoomIds(next);
  emit();
  return !exists;
}

export function useMobilePinnedRoomIds(): ReadonlyArray<string> {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot).pinnedRoomIds;
}

export function dismissMobileRoom(roomId: string, latestAt: number): void {
  const nextDismissed = { ...state.dismissedRooms, [roomId]: latestAt };
  const nextPinned = state.pinnedRoomIds.filter((id) => id !== roomId);
  state = {
    ...state,
    dismissedRooms: nextDismissed,
    pinnedRoomIds: nextPinned,
  };
  writeStoredDismissedRooms(nextDismissed);
  writeStoredPinnedRoomIds(nextPinned);
  emit();
}

export function restoreMobileRoom(roomId: string): void {
  if (!(roomId in state.dismissedRooms)) return;
  const { [roomId]: _removed, ...rest } = state.dismissedRooms;
  state = { ...state, dismissedRooms: rest };
  writeStoredDismissedRooms(rest);
  emit();
}

export function restoreAllMobileRooms(): void {
  if (Object.keys(state.dismissedRooms).length === 0) return;
  state = { ...state, dismissedRooms: {} };
  writeStoredDismissedRooms({});
  emit();
}

export function useMobileDismissedRooms(): Readonly<Record<string, number>> {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot).dismissedRooms;
}

export function setMobileDockStatus(status: Partial<MobileDockStatus>): void {
  const current = state.dockStatus;
  const next = { ...current, ...status };
  if (
    current.spaceBadge === next.spaceBadge &&
    current.tasksBadge === next.tasksBadge &&
    current.sessionsWorking === next.sessionsWorking
  ) {
    return;
  }
  state = { ...state, dockStatus: next };
  emit();
}

export function useMobileDockStatus(): MobileDockStatus {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot).dockStatus;
}
