import { useSyncExternalStore } from "react";

export type MobileSettingsView = "list" | "detail";

interface MobileNavState {
  readonly settingsView: MobileSettingsView;
}

let state: MobileNavState = {
  settingsView: "detail",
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
