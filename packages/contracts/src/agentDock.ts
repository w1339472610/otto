import * as Schema from "effect/Schema";

import { BotSnapshot } from "./bot.ts";

export const AgentDockPlacement = Schema.Literals(["overlay", "window"]);
export type AgentDockPlacement = typeof AgentDockPlacement.Type;
export const DEFAULT_AGENT_DOCK_PLACEMENT: AgentDockPlacement = "overlay";

export const AgentDockEdge = Schema.Literals(["left", "right"]);
export type AgentDockEdge = typeof AgentDockEdge.Type;
export const DEFAULT_AGENT_DOCK_EDGE: AgentDockEdge = "right";

export const AGENT_DOCK_FOLLOW_MAIN_DISPLAY_ID = "follow-main";
export const DEFAULT_AGENT_DOCK_PINNED_ENTRIES: readonly string[] = ["lead"];
export const DEFAULT_AGENT_DOCK_SCALE = 1;
export const MIN_AGENT_DOCK_SCALE = 0.75;
export const MAX_AGENT_DOCK_SCALE = 1.5;
export const DEFAULT_AGENT_DOCK_QUICK_CHAT_SCALE = 1;
export const MIN_AGENT_DOCK_QUICK_CHAT_SCALE = 0.75;
export const MAX_AGENT_DOCK_QUICK_CHAT_SCALE = 1.6;
export const DEFAULT_AGENT_DOCK_VERTICAL_RATIO = 0.5;
export const MIN_AGENT_DOCK_VERTICAL_RATIO = 0.08;
export const MAX_AGENT_DOCK_VERTICAL_RATIO = 0.92;

export const AgentDockScale = Schema.Number.check(
  Schema.isFinite(),
  Schema.isGreaterThanOrEqualTo(MIN_AGENT_DOCK_SCALE),
  Schema.isLessThanOrEqualTo(MAX_AGENT_DOCK_SCALE),
);

export const AgentDockQuickChatScale = Schema.Number.check(
  Schema.isFinite(),
  Schema.isGreaterThanOrEqualTo(MIN_AGENT_DOCK_QUICK_CHAT_SCALE),
  Schema.isLessThanOrEqualTo(MAX_AGENT_DOCK_QUICK_CHAT_SCALE),
);

export const AgentDockVerticalRatio = Schema.Number.check(
  Schema.isFinite(),
  Schema.isGreaterThanOrEqualTo(MIN_AGENT_DOCK_VERTICAL_RATIO),
  Schema.isLessThanOrEqualTo(MAX_AGENT_DOCK_VERTICAL_RATIO),
);

export const AgentDockConfig = Schema.Struct({
  enabled: Schema.Boolean,
  placement: AgentDockPlacement,
  displayId: Schema.String,
  edge: AgentDockEdge,
  scale: AgentDockScale,
  quickChatScale: AgentDockQuickChatScale,
  verticalRatio: AgentDockVerticalRatio,
  autoHide: Schema.Boolean,
  showEdgeStrip: Schema.Boolean,
  showCompletedWork: Schema.Boolean,
  showAgentsWithNewMessages: Schema.Boolean,
});
export type AgentDockConfig = typeof AgentDockConfig.Type;

export const DesktopDisplayBounds = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
});
export type DesktopDisplayBounds = typeof DesktopDisplayBounds.Type;

export const DesktopDisplayInfo = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  primary: Schema.Boolean,
  bounds: DesktopDisplayBounds,
});
export type DesktopDisplayInfo = typeof DesktopDisplayInfo.Type;

export const AgentDockQuickMessage = Schema.Struct({
  seq: Schema.Number,
  by: Schema.String,
  text: Schema.String,
  createdAt: Schema.String,
  working: Schema.optionalKey(Schema.Boolean),
  waiting: Schema.optionalKey(Schema.Boolean),
});
export type AgentDockQuickMessage = typeof AgentDockQuickMessage.Type;

export const AgentDockItemKind = Schema.Literals(["assistant", "channel"]);
export type AgentDockItemKind = typeof AgentDockItemKind.Type;

export const AgentDockAssistantSummary = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  tagline: Schema.String,
});
export type AgentDockAssistantSummary = typeof AgentDockAssistantSummary.Type;

export const AgentDockChannelSummary = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  memberCount: Schema.Number,
});
export type AgentDockChannelSummary = typeof AgentDockChannelSummary.Type;

export const AgentDockItem = Schema.Struct({
  kind: AgentDockItemKind,
  id: Schema.String,
  name: Schema.String,
  tagline: Schema.String,
  pinned: Schema.Boolean,
  working: Schema.Boolean,
  waiting: Schema.Boolean,
  unreadCount: Schema.Number,
  channelId: Schema.NullOr(Schema.String),
  recentMessages: Schema.Array(AgentDockQuickMessage),
});
export type AgentDockItem = typeof AgentDockItem.Type;

export const AgentDockCompletedNotice = Schema.Struct({
  id: Schema.String,
  assistantId: Schema.String,
  assistantName: Schema.String,
  title: Schema.String,
  excerpt: Schema.String,
  channelId: Schema.String,
  taskId: Schema.optionalKey(Schema.String),
  completedAt: Schema.String,
});
export type AgentDockCompletedNotice = typeof AgentDockCompletedNotice.Type;

export const AgentDockProjection = Schema.Struct({
  environmentId: Schema.NullOr(Schema.String),
  settings: AgentDockConfig,
  items: Schema.Array(AgentDockItem),
  allAssistants: Schema.Array(AgentDockAssistantSummary),
  allChannels: Schema.Array(AgentDockChannelSummary),
  hasWaiting: Schema.Boolean,
  completedNotices: Schema.Array(AgentDockCompletedNotice),
  snapshot: Schema.NullOr(BotSnapshot),
  theme: Schema.Literals(["light", "dark"]),
});
export type AgentDockProjection = typeof AgentDockProjection.Type;

export const AgentDockAction = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("openAssistant"),
    assistantId: Schema.String,
    channelId: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("openChannel"),
    channelId: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("openCompletedWork"),
    channelId: Schema.String,
    taskId: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("sendMessage"),
    assistantId: Schema.optionalKey(Schema.String),
    channelId: Schema.NullOr(Schema.String),
    text: Schema.String,
    replyTo: Schema.optionalKey(Schema.Number),
  }),
  Schema.Struct({
    type: Schema.Literal("answerChoice"),
    channelId: Schema.String,
    seq: Schema.Number,
    label: Schema.String,
    value: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("reactMessage"),
    channelId: Schema.String,
    seq: Schema.Number,
    word: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("openThread"),
    channelId: Schema.String,
    seq: Schema.Number,
  }),
  Schema.Struct({
    type: Schema.Literal("pinAssistant"),
    assistantId: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("unpinAssistant"),
    assistantId: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("pinChannel"),
    channelId: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("unpinChannel"),
    channelId: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("markRead"),
    channelId: Schema.String,
    seq: Schema.Number,
  }),
  Schema.Struct({
    type: Schema.Literal("setVerticalRatio"),
    verticalRatio: AgentDockVerticalRatio,
  }),
  Schema.Struct({
    type: Schema.Literal("setQuickChatScale"),
    scale: AgentDockQuickChatScale,
  }),
  Schema.Struct({
    type: Schema.Literal("dismissCompletedNotice"),
    id: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("openSettings"),
  }),
]);
export type AgentDockAction = typeof AgentDockAction.Type;

export const AGENT_DOCK_OVERLAY_WIDTH = 520;

export const AgentDockOverlayExtent = Schema.Struct({
  width: Schema.Number.check(Schema.isFinite(), Schema.isGreaterThan(0)),
  height: Schema.Number.check(Schema.isFinite(), Schema.isGreaterThan(0)),
});
export type AgentDockOverlayExtent = typeof AgentDockOverlayExtent.Type;

export const AgentDockOverlayPointerPolicy = Schema.Struct({
  ignoreMouseEvents: Schema.Boolean,
  focusWindow: Schema.optionalKey(Schema.Boolean),
  keyboardInteractive: Schema.optionalKey(Schema.Boolean),
  extent: Schema.optionalKey(Schema.NullOr(AgentDockOverlayExtent)),
  verticalRatio: Schema.optionalKey(AgentDockVerticalRatio),
});
export type AgentDockOverlayPointerPolicy = typeof AgentDockOverlayPointerPolicy.Type;
