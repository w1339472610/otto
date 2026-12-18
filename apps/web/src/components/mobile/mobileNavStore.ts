import { useSyncExternalStore } from "react";

export type MobileSettingsView = "list" | "detail";
export type MobileDockTab = "space" | "tasks" | "sessions";

export interface MobileDockStatus {
  readonly spaceBadge: number;
  readonly tasksBadge: number;
  readonly sessionsWorking: boolean;
}

interface MobileNavState {
  readonly settingsView: MobileSettingsView;
  readonly dockStatus: MobileDockStatus;
}

let state: MobileNavState = {
  settingsView: "detail",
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
