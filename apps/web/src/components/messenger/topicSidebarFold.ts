/** Below this the conversation drops to its compact header; beside a topic that is too tight. */
export const TOPIC_MIN_MAIN_WIDTH = 560;

/** `idle`: no topic in view. `kept`: one is, and the sidebar is the person's call. `folded`: this hid it. */
export type TopicSidebarFold = "idle" | "kept" | "folded";

export interface TopicSidebarFoldInput {
  /** A topic shows, on a page the person can see, in a layout that has a sidebar. */
  readonly topicVisible: boolean;
  readonly sidebarOpen: boolean;
  /** The conversation beside the topic keeps a comfortable width. */
  readonly roomForBoth: boolean;
}

export interface TopicSidebarFoldStep {
  readonly fold: TopicSidebarFold;
  /** `fold` hides the sidebar until the topic closes; `restore` brings back one this hid. */
  readonly sidebar: "fold" | "restore" | null;
}

/**
 * A topic puts two conversations side by side. One that opens without room for both hides the
 * sidebar until it closes. That is decided as the topic opens, so a window resized or a sidebar
 * reopened meanwhile is left alone.
 */
export function stepTopicSidebarFold(
  fold: TopicSidebarFold,
  input: TopicSidebarFoldInput,
): TopicSidebarFoldStep {
  if (!input.topicVisible) {
    return fold === "folded"
      ? { fold: "idle", sidebar: "restore" }
      : { fold: "idle", sidebar: null };
  }
  if (fold === "idle") {
    return input.sidebarOpen && !input.roomForBoth
      ? { fold: "folded", sidebar: "fold" }
      : { fold: "kept", sidebar: null };
  }
  return { fold: input.sidebarOpen ? "kept" : fold, sidebar: null };
}
