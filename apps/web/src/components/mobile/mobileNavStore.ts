import { useSyncExternalStore } from "react";

export type MobileSettingsView = "list" | "detail";

const PINNED_ROOMS_STORAGE_KEY = "t3code:mobile:pinned-rooms";

interface MobileNavState {
  readonly settingsView: MobileSettingsView;
  readonly pinnedRoomIds: ReadonlyArray<string>;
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

let state: MobileNavState = {
  settingsView: "detail",
  pinnedRoomIds: readStoredPinnedRoomIds(),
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
