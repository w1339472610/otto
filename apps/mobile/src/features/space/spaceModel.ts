import type {
  BotAssistant,
  BotAvatarShape,
  BotChannel,
  BotChoiceCard,
  BotMessage,
  BotSnapshot,
  BotTask,
  BotWorkStep,
} from "@t3tools/contracts";

export type SpaceRoomStatus = "working" | "waiting" | "idle";

export interface SpaceRoomItem {
  readonly id: string;
  readonly kind: "dm" | "channel";
  readonly title: string;
  readonly assistantId: string | null;
  readonly avatarShape: BotAvatarShape | null;
  readonly status: SpaceRoomStatus;
  readonly preview: string;
  readonly lastAtMs: number;
  readonly unread: number;
  readonly unreadMentions: number;
  readonly activeTaskCount: number;
  readonly autoFollowUp: boolean;
  readonly memberCount: number;
}

export interface SpaceRoomShelves {
  readonly active: readonly SpaceRoomItem[];
  readonly all: readonly SpaceRoomItem[];
}

export interface SpaceMessageItem {
  readonly seq: number;
  readonly channelId: string;
  readonly isUser: boolean;
  readonly senderId: string;
  readonly senderName: string;
  readonly senderShape: BotAvatarShape | null;
  readonly text: string;
  readonly mentionsUser: boolean;
  readonly createdAtMs: number;
  readonly working: boolean;
  readonly waiting: boolean;
  readonly failed: boolean;
  readonly statusText: string | null;
  readonly task: {
    readonly id: string;
    readonly title: string;
    readonly routeLabel: string;
    readonly status: BotTask["status"];
    readonly stepIndex: number | null;
    readonly stepTotal: number | null;
    readonly stepLabel: string | null;
    readonly threadId: string | null;
    readonly lastTrailText: string | null;
  } | null;
  readonly choice: BotChoiceCard | null;
}

function parseTimeMs(iso: string | undefined): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatWorkStep(step: BotWorkStep): string {
  return step.target ? `${step.k} ${step.target}` : step.k;
}

function summarizeText(raw: string): string {
  const collapsed = raw.replace(/\s+/g, " ").trim();
  return collapsed.length > 110 ? `${collapsed.slice(0, 109)}…` : collapsed;
}

export function resolveChannelKind(channel: BotChannel): "dm" | "channel" {
  return channel.kind === "dm" || channel.assistantId !== undefined ? "dm" : "channel";
}

export function mergeEarlierMessages(
  snapshot: BotSnapshot,
  earlierByChannel: Readonly<
    Record<string, { readonly messages: readonly BotMessage[]; readonly remaining: number }>
  >,
): BotSnapshot {
  const entries = Object.entries(earlierByChannel);
  if (entries.length === 0) return snapshot;

  const seen = new Set<string>();
  const merged: BotMessage[] = [];
  for (const [, entry] of entries) {
    for (const message of entry.messages) {
      const key = `${message.channelId}:${message.seq}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(message);
    }
  }
  for (const message of snapshot.messages) {
    const key = `${message.channelId}:${message.seq}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(message);
  }
  merged.sort((left, right) => left.seq - right.seq);

  const nextCounts: Record<string, number> = { ...snapshot.olderMessageCounts };
  for (const [channelId, entry] of entries) {
    if (entry.remaining > 0) {
      nextCounts[channelId] = entry.remaining;
    } else {
      delete nextCounts[channelId];
    }
  }

  return {
    ...snapshot,
    messages: merged,
    ...(Object.keys(nextCounts).length > 0 ? { olderMessageCounts: nextCounts } : {}),
  };
}

export function deriveSpaceRooms(snapshot: BotSnapshot, query = ""): SpaceRoomShelves {
  const assistantById = new Map<string, BotAssistant>(
    snapshot.assistants.map((assistant) => [assistant.id, assistant]),
  );

  const messagesByChannel = new Map<string, BotMessage[]>();
  for (const message of snapshot.messages) {
    if (message.thread !== undefined) continue;
    const list = messagesByChannel.get(message.channelId);
    if (list) list.push(message);
    else messagesByChannel.set(message.channelId, [message]);
  }

  const tasksByChannel = new Map<string, BotTask[]>();
  for (const task of snapshot.tasks) {
    if (task.archived) continue;
    const list = tasksByChannel.get(task.channelId);
    if (list) list.push(task);
    else tasksByChannel.set(task.channelId, [task]);
  }

  const normalizedQuery = query.trim().toLowerCase();
  const items: SpaceRoomItem[] = [];

  for (const channel of snapshot.channels) {
    const kind = resolveChannelKind(channel);
    const assistant =
      kind === "dm" && channel.assistantId ? assistantById.get(channel.assistantId) : undefined;
    const title = assistant?.name ?? channel.name;
    const channelMessages = messagesByChannel.get(channel.id) ?? [];
    const channelTasks = tasksByChannel.get(channel.id) ?? [];

    const runningTasks = channelTasks.filter((task) => task.status === "running");
    const waitingTasks = channelTasks.filter((task) => task.status === "waiting");
    const workingMessage = channelMessages.findLast((message) => message.card?.state === "working");
    const waitingMessage = channelMessages.findLast(
      (message) =>
        message.card?.waiting === true ||
        (message.choice !== undefined && message.choice.answer === undefined),
    );

    const status: SpaceRoomStatus =
      waitingMessage || waitingTasks.length > 0
        ? "waiting"
        : workingMessage || runningTasks.length > 0
          ? "working"
          : "idle";

    const latestMessage = channelMessages[channelMessages.length - 1];
    const readSeq = channel.readSeq ?? 0;
    const unreadMessages = channelMessages.filter(
      (message) => message.seq > readSeq && message.by !== "user" && message.by !== "host",
    );
    const unread = unreadMessages.length;
    const unreadMentions = unreadMessages.filter((message) =>
      message.mentions.includes("user"),
    ).length;

    let preview = "";
    const activeTask = waitingTasks[0] ?? runningTasks[0];
    if (activeTask) {
      const doerName = assistantById.get(activeTask.doerId)?.name ?? activeTask.doerId;
      if (activeTask.step) {
        preview = `${doerName} · ${activeTask.step.index}/${activeTask.step.total} · ${activeTask.step.label}`;
      } else {
        preview = `${doerName} · ${activeTask.title}`;
      }
    } else if (workingMessage?.card?.statusText) {
      const senderName = assistantById.get(workingMessage.by)?.name ?? workingMessage.by;
      preview = `${senderName} · ${workingMessage.card.statusText}`;
    } else if (latestMessage) {
      const baseText =
        latestMessage.text.trim() ||
        latestMessage.choice?.title ||
        latestMessage.card?.title ||
        latestMessage.digest?.title ||
        "";
      if (kind === "channel" && latestMessage.by !== "user" && latestMessage.by !== "host") {
        const senderName = assistantById.get(latestMessage.by)?.name ?? latestMessage.by;
        preview = baseText ? `${senderName}: ${summarizeText(baseText)}` : senderName;
      } else {
        preview = summarizeText(baseText);
      }
    } else if (assistant?.tagline) {
      preview = assistant.tagline;
    }

    const lastAtMs = Math.max(
      parseTimeMs(channel.createdAt),
      latestMessage ? parseTimeMs(latestMessage.createdAt) : 0,
      ...channelTasks.map((task) => parseTimeMs(task.endedAt ?? task.createdAt)),
    );

    const item: SpaceRoomItem = {
      id: channel.id,
      kind,
      title,
      assistantId: assistant?.id ?? channel.assistantId ?? null,
      avatarShape: assistant?.avatarShape ?? null,
      status,
      preview,
      lastAtMs,
      unread,
      unreadMentions,
      activeTaskCount: runningTasks.length + waitingTasks.length,
      autoFollowUp: channel.autoFollowUp !== false,
      memberCount: kind === "dm" ? 1 : (channel.memberIds?.length ?? snapshot.assistants.length),
    };

    if (normalizedQuery) {
      const haystack = `${item.title} ${item.preview} ${assistant?.tagline ?? ""}`.toLowerCase();
      if (!haystack.includes(normalizedQuery)) continue;
    }

    items.push(item);
  }

  items.sort((left, right) => right.lastAtMs - left.lastAtMs);

  const active = items.filter((item) => item.status !== "idle");
  const all = items.filter((item) => item.status === "idle");

  return { active, all };
}

export function deriveSpaceMessages(
  snapshot: BotSnapshot,
  channelId: string,
): readonly SpaceMessageItem[] {
  const assistantById = new Map<string, BotAssistant>(
    snapshot.assistants.map((assistant) => [assistant.id, assistant]),
  );
  const taskById = new Map<string, BotTask>(snapshot.tasks.map((task) => [task.id, task]));

  return snapshot.messages
    .filter((message) => message.channelId === channelId && message.thread === undefined)
    .sort((left, right) => left.seq - right.seq)
    .map((message) => {
      const isUser = message.by === "user" || message.by === "host";
      const sender = isUser ? undefined : assistantById.get(message.by);
      const linkedTask = message.card?.taskId ? taskById.get(message.card.taskId) : undefined;
      const trail = message.card?.trail;
      const lastTrail = trail && trail.length > 0 ? trail[trail.length - 1] : undefined;

      const task = linkedTask
        ? {
            id: linkedTask.id,
            title: linkedTask.title,
            routeLabel: `${assistantById.get(linkedTask.requesterId)?.name ?? linkedTask.requesterId} → ${assistantById.get(linkedTask.doerId)?.name ?? linkedTask.doerId}`,
            status: linkedTask.status,
            stepIndex: linkedTask.step?.index ?? null,
            stepTotal: linkedTask.step?.total ?? null,
            stepLabel: linkedTask.step?.label ?? null,
            threadId: linkedTask.threadId,
            lastTrailText: lastTrail ? formatWorkStep(lastTrail) : null,
          }
        : null;

      return {
        seq: message.seq,
        channelId: message.channelId,
        isUser,
        senderId: message.by,
        senderName: isUser ? "You" : (sender?.name ?? message.by),
        senderShape: sender?.avatarShape ?? null,
        text: message.text,
        mentionsUser: !isUser && message.mentions.includes("user"),
        createdAtMs: parseTimeMs(message.createdAt),
        working: message.card?.state === "working",
        waiting: message.card?.waiting === true,
        failed: message.card?.state === "failed",
        statusText: message.card?.statusText ?? null,
        task,
        choice: message.choice ?? null,
      };
    });
}

export function latestChannelSeq(snapshot: BotSnapshot, channelId: string): number {
  let latest = 0;
  for (const message of snapshot.messages) {
    if (message.channelId === channelId && message.seq > latest) {
      latest = message.seq;
    }
  }
  return latest;
}

export function formatSpaceRelativeTime(timestampMs: number, nowMs = Date.now()): string {
  if (timestampMs <= 0) return "";
  const deltaSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (deltaSec < 60) return "now";
  const deltaMin = Math.floor(deltaSec / 60);
  if (deltaMin < 60) return `${deltaMin}m`;
  const deltaHr = Math.floor(deltaMin / 60);
  if (deltaHr < 24) return `${deltaHr}h`;
  const deltaDay = Math.floor(deltaHr / 24);
  if (deltaDay < 7) return `${deltaDay}d`;
  const date = new Date(timestampMs);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}
