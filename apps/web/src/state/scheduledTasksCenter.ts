import { useSyncExternalStore } from "react";

type Listener = () => void;

let openState = false;
const listeners = new Set<Listener>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function setScheduledTasksCenterOpen(open: boolean): void {
  if (openState === open) return;
  openState = open;
  emit();
}

export function openScheduledTasksCenter(): void {
  setScheduledTasksCenterOpen(true);
}

export function toggleScheduledTasksCenter(): void {
  setScheduledTasksCenterOpen(!openState);
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): boolean {
  return openState;
}

export function useScheduledTasksCenterOpen(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
