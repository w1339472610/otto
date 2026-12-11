import {
  DEFAULT_SIDEBAR_ROW_LAYOUT,
  findSidebarRowToken,
  moveSidebarRowToken,
  type SidebarRowItemId,
  type SidebarRowLayout,
} from "./sidebarRowLayout";

export type SidebarBotFilter = "all" | "hide-bot";

export const SIDEBAR_BOT_FILTER_STORAGE_KEY = "t3code:sidebar-bot-filter:v1";

export function parseSidebarBotFilter(value: string): SidebarBotFilter {
  return value === "hide-bot" ? "hide-bot" : "all";
}

export type SidebarBotWorkspacesFilter = "all" | "hide-bot";

export const SIDEBAR_BOT_WORKSPACES_FILTER_STORAGE_KEY = "t3code:sidebar-bot-workspaces-filter:v1";

export function parseSidebarBotWorkspacesFilter(value: string): SidebarBotWorkspacesFilter {
  return value === "all" ? "all" : "hide-bot";
}

export interface SidebarBotThread {
  readonly id: string;
  readonly botOrigin?: { readonly assistantId: string } | null | undefined;
}

/** Threads from before `botOrigin` are known to be a bot's only by the id the bot layer gave them. */
export function resolveThreadBotAssistantId(thread: SidebarBotThread): string | null {
  if (thread.botOrigin?.assistantId) return thread.botOrigin.assistantId;
  if (thread.id.startsWith("bot:task:")) return "dev";
  if (thread.id.startsWith("bot:")) {
    return thread.id.split(":").at(-1) || null;
  }
  return null;
}

/** `"hide-bot"` keeps the threads with no assistant behind them. */
export function filterSidebarBotThreads<T extends SidebarBotThread>(
  threads: readonly T[],
  filter: SidebarBotFilter,
): readonly T[] {
  if (filter === "all") return threads;
  return threads.filter((thread) => resolveThreadBotAssistantId(thread) === null);
}

// The title is every row's anchor and spacers only hold room, so neither is
// something to show or hide.
export const SIDEBAR_DISPLAY_ITEM_IDS = [
  "projectIcon",
  "projectName",
  "agents",
  "environment",
  "time",
  "branch",
  "terminals",
  "subagents",
  "pullRequest",
  "issues",
] as const satisfies ReadonlyArray<Exclude<SidebarRowItemId, "title" | "spacer">>;

export type SidebarDisplayItemId = (typeof SIDEBAR_DISPLAY_ITEM_IDS)[number];

export function isSidebarRowItemVisible(
  layout: SidebarRowLayout,
  itemId: SidebarDisplayItemId,
): boolean {
  const found = findSidebarRowToken(layout, itemId);
  return found !== null && found.line !== "hidden";
}

/** An item shown again returns to where the default layout keeps it. */
export function setSidebarRowItemShown(
  layout: SidebarRowLayout,
  itemId: SidebarDisplayItemId,
  shown: boolean,
): SidebarRowLayout {
  const found = findSidebarRowToken(layout, itemId);
  if (found === null || (found.line !== "hidden") === shown) return layout;
  if (!shown) return moveSidebarRowToken(layout, itemId, "hidden", layout.hidden.length);

  const home = findSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, itemId);
  if (home !== null && home.line !== "hidden") {
    return moveSidebarRowToken(
      layout,
      itemId,
      home.line,
      Math.min(home.index, layout[home.line].length),
    );
  }
  // An item the default hides, such as the branch, joins the bottom line ahead of its spacer.
  const spacerIndex = layout.bottom.findIndex((token) => token.id === "spacer");
  return moveSidebarRowToken(
    layout,
    itemId,
    "bottom",
    spacerIndex < 0 ? layout.bottom.length : spacerIndex,
  );
}
