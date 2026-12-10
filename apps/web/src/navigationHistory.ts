import { useSyncExternalStore } from "react";

export type HistoryDirection = "back" | "forward";

function hasNavigationApi(): boolean {
  return (
    typeof window !== "undefined" &&
    "navigation" in window &&
    window.navigation != null &&
    typeof window.navigation.addEventListener === "function"
  );
}

function subscribeToNavigationHistory(onChange: () => void): () => void {
  if (hasNavigationApi()) {
    window.navigation.addEventListener("currententrychange", onChange);
    return () => window.navigation.removeEventListener("currententrychange", onChange);
  }
  window.addEventListener("popstate", onChange);
  return () => window.removeEventListener("popstate", onChange);
}

export function canNavigateHistory(direction: HistoryDirection): boolean {
  if (hasNavigationApi()) {
    return direction === "back" ? window.navigation.canGoBack : window.navigation.canGoForward;
  }
  return direction === "back" ? window.history.length > 1 : false;
}

export function navigateHistory(direction: HistoryDirection) {
  if (direction === "back") window.history.back();
  else window.history.forward();
}

export function useCanNavigateHistory(direction: HistoryDirection): boolean {
  return useSyncExternalStore(
    subscribeToNavigationHistory,
    () => canNavigateHistory(direction),
    () => false,
  );
}
