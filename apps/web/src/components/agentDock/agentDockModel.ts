import {
  DEFAULT_AGENT_DOCK_SCALE,
  DEFAULT_AGENT_DOCK_QUICK_CHAT_SCALE,
  DEFAULT_AGENT_DOCK_VERTICAL_RATIO,
  MAX_AGENT_DOCK_SCALE,
  MAX_AGENT_DOCK_QUICK_CHAT_SCALE,
  MAX_AGENT_DOCK_VERTICAL_RATIO,
  MIN_AGENT_DOCK_SCALE,
  MIN_AGENT_DOCK_QUICK_CHAT_SCALE,
  MIN_AGENT_DOCK_VERTICAL_RATIO,
  type AgentDockAssistantItem,
  type AgentDockCompletedNotice,
  type AgentDockConfig,
  type AgentDockProjection,
  type AgentDockQuickMessage,
  type BotChannel,
  type BotMessage,
  type BotSnapshot,
  type ClientSettings,
} from "@t3tools/contracts";

export const AGENT_DOCK_ROUTE_PATH = "/agent-dock";
export const AGENT_DOCK_COMPLETED_NOTICE_TTL_MS = 6_000;
const MAX_QUICK_MESSAGES = 14;

export function clampAgentDockScale(scale: number): number {
  if (!Number.isFinite(scale)) return DEFAULT_AGENT_DOCK_SCALE;
  return Math.min(
    MAX_AGENT_DOCK_SCALE,
    Math.max(MIN_AGENT_DOCK_SCALE, Math.round(scale * 100) / 100),
  );
}

export function clampAgentDockQuickChatScale(scale: number): number {
  if (!Number.isFinite(scale)) return DEFAULT_AGENT_DOCK_QUICK_CHAT_SCALE;
  return Math.min(
    MAX_AGENT_DOCK_QUICK_CHAT_SCALE,
    Math.max(MIN_AGENT_DOCK_QUICK_CHAT_SCALE, Math.round(scale * 100) / 100),
  );
}

export function clampAgentDockVerticalRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return DEFAULT_AGENT_DOCK_VERTICAL_RATIO;
  return Math.min(
    MAX_AGENT_DOCK_VERTICAL_RATIO,
    Math.max(MIN_AGENT_DOCK_VERTICAL_RATIO, Math.round(ratio * 1000) / 1000),
  );
}

function agentDockConfigFromClientSettings(settings: ClientSettings): AgentDockConfig {
  return {
    enabled: settings.agentDockEnabled,
    placement: settings.agentDockPlacement,
    displayId: settings.agentDockDisplayId,
    edge: settings.agentDockEdge,
    scale: clampAgentDockScale(settings.agentDockScale),
    quickChatScale: clampAgentDockQuickChatScale(settings.agentDockQuickChatScale),
    verticalRatio: clampAgentDockVerticalRatio(settings.agentDockVerticalRatio),
    autoHide: settings.agentDockAutoHide,
    showEdgeStrip: settings.agentDockShowEdgeStrip,
    showCompletedWork: settings.agentDockShowCompletedWork,
    showAgentsWithNewMessages: settings.agentDockShowAgentsWithNewMessages,
  };
}

export function pinnedAssistantsForEnvironment(
  settings: Pick<ClientSettings, "agentDockPinnedAssistantsByEnvironment">,
  environmentId: string | null,
): readonly string[] {
  if (!environmentId) return [];
  return settings.agentDockPinnedAssistantsByEnvironment[environmentId] ?? [];
}

function findDmChannel(
  channels: readonly BotChannel[],
  assistantId: string,
): BotChannel | undefined {
  return channels.find((channel) => channel.kind === "dm" && channel.assistantId === assistantId);
}

function isMessageWaiting(message: BotMessage): boolean {
  if (message.card?.waiting === true) return true;
  if (message.choice !== undefined && message.choice.answer === undefined) return true;
  return false;
}

function isMessageWorking(message: BotMessage): boolean {
  return message.card?.state === "working";
}

function toQuickMessage(message: BotMessage): AgentDockQuickMessage {
  return {
    seq: message.seq,
    by: message.by,
    text: message.text || message.card?.title || message.choice?.title || "",
    createdAt: message.createdAt,
    ...(isMessageWorking(message) ? { working: true } : {}),
    ...(isMessageWaiting(message) ? { waiting: true } : {}),
  };
}

export function buildAgentDockProjection(input: {
  readonly environmentId: string | null;
  readonly settings: ClientSettings;
  readonly snapshot: BotSnapshot | null;
  readonly completedNotices: readonly AgentDockCompletedNotice[];
  readonly theme: "light" | "dark";
}): AgentDockProjection {
  const config = agentDockConfigFromClientSettings(input.settings);
  const snapshot = input.snapshot;
  if (!snapshot) {
    return {
      environmentId: input.environmentId,
      settings: config,
      items: [],
      allAssistants: [],
      hasWaiting: false,
      completedNotices: config.showCompletedWork ? input.completedNotices : [],
      snapshot: null,
      theme: input.theme,
    };
  }

  const pinnedIds = pinnedAssistantsForEnvironment(input.settings, input.environmentId);

  const assistantById = new Map(snapshot.assistants.map((assistant) => [assistant.id, assistant]));
  const allAssistants = snapshot.assistants.map((assistant) => ({
    id: assistant.id,
    name: assistant.name,
    tagline: assistant.tagline,
  }));

  const messagesByChannel = new Map<string, BotMessage[]>();
  for (const message of snapshot.messages) {
    if (message.thread !== undefined) continue;
    let bucket = messagesByChannel.get(message.channelId);
    if (!bucket) {
      bucket = [];
      messagesByChannel.set(message.channelId, bucket);
    }
    bucket.push(message);
  }

  const workingAssistantIds = new Set<string>();
  const waitingAssistantIds = new Set<string>();
  for (const task of snapshot.tasks) {
    if (task.status === "running") workingAssistantIds.add(task.doerId);
    if (task.status === "waiting") waitingAssistantIds.add(task.doerId);
  }
  for (const message of snapshot.messages) {
    if (isMessageWorking(message)) workingAssistantIds.add(message.by);
    if (isMessageWaiting(message)) waitingAssistantIds.add(message.by);
  }

  const buildItem = (assistantId: string, pinned: boolean): AgentDockAssistantItem | null => {
    const assistant = assistantById.get(assistantId);
    if (!assistant) return null;
    const dm = findDmChannel(snapshot.channels, assistant.id);
    const channelMessages = dm ? (messagesByChannel.get(dm.id) ?? []) : [];
    const readSeq = dm?.readSeq ?? 0;
    const unreadCount = dm
      ? channelMessages.filter((message) => message.by !== "user" && message.seq > readSeq).length
      : 0;
    const recentMessages = channelMessages.slice(-MAX_QUICK_MESSAGES).map(toQuickMessage);

    return {
      id: assistant.id,
      name: assistant.name,
      tagline: assistant.tagline,
      pinned,
      working: workingAssistantIds.has(assistant.id),
      waiting: waitingAssistantIds.has(assistant.id),
      unreadCount,
      dmChannelId: dm?.id ?? null,
      recentMessages,
    };
  };

  const items: AgentDockAssistantItem[] = [];
  const includedIds = new Set<string>();

  for (const pinnedId of pinnedIds) {
    const item = buildItem(pinnedId, true);
    if (item) {
      items.push(item);
      includedIds.add(item.id);
    }
  }

  if (config.showAgentsWithNewMessages) {
    for (const assistant of snapshot.assistants) {
      if (includedIds.has(assistant.id)) continue;
      const item = buildItem(assistant.id, false);
      if (item && (item.unreadCount > 0 || item.waiting)) {
        items.push(item);
        includedIds.add(item.id);
      }
    }
  }

  const hasWaiting = waitingAssistantIds.size > 0 || items.some((item) => item.waiting);

  return {
    environmentId: input.environmentId,
    settings: config,
    items,
    allAssistants,
    hasWaiting,
    completedNotices: config.showCompletedWork ? input.completedNotices : [],
    snapshot,
    theme: input.theme,
  };
}

export function detectNewCompletedNotices(input: {
  readonly previous: BotSnapshot | null;
  readonly current: BotSnapshot;
}): readonly AgentDockCompletedNotice[] {
  if (!input.previous) return [];

  const assistantNames = new Map(
    input.current.assistants.map((assistant) => [assistant.id, assistant.name]),
  );
  const previousTaskStatus = new Map(input.previous.tasks.map((task) => [task.id, task.status]));
  const previousInboxIds = new Set(input.previous.inbox.map((item) => item.id));

  const notices: AgentDockCompletedNotice[] = [];
  const coveredTaskIds = new Set<string>();

  for (const item of input.current.inbox) {
    if (previousInboxIds.has(item.id) || item.state !== "pending") continue;
    const task = input.current.tasks.find((candidate) => candidate.id === item.taskId);
    const assistantId = task?.doerId ?? "lead";
    notices.push({
      id: `inbox:${item.id}`,
      assistantId,
      assistantName: assistantNames.get(assistantId) ?? assistantId,
      title: item.title,
      excerpt: item.excerpt,
      channelId: item.channelId,
      taskId: item.taskId,
      completedAt: item.createdAt,
    });
    coveredTaskIds.add(item.taskId);
  }

  for (const task of input.current.tasks) {
    if (coveredTaskIds.has(task.id)) continue;
    const prev = previousTaskStatus.get(task.id);
    if (prev !== undefined && prev !== "done" && task.status === "done") {
      notices.push({
        id: `task:${task.id}`,
        assistantId: task.doerId,
        assistantName: assistantNames.get(task.doerId) ?? task.doerId,
        title: task.title,
        excerpt: task.result?.trim().slice(0, 140) || "",
        channelId: task.channelId,
        taskId: task.id,
        completedAt: task.endedAt ?? new Date().toISOString(),
      });
    }
  }

  return notices;
}
