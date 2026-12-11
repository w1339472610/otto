import type {
  BotAvatarEyes,
  BotAvatarShape,
  BotChannelAvatar,
  BotChannelSummaryConfig,
  BotDigestItemAction,
  BotDigestItemStatus,
  BotDigestItemTier,
  BotMessageDeliveryMode,
  BotModelSelection,
  BotTaskMode,
  ChatAttachment,
  ChatImageAttachment,
  ServerProvider,
} from "@t3tools/contracts";
import type { HtmlRenderReference } from "@t3tools/shared/htmlRender";
import { isImageAttachment } from "~/types";

/**
 * What the messenger shows: rooms (a private chat with an assistant, or a channel), the
 * messages in them, and the work assistants hand to each other. The page reads only this, so
 * the same screens can run on made-up content (`messengerMock`) or on the bot layer's snapshot.
 */
export type MxShape =
  | "orb"
  | "squircle"
  | "capsule"
  | "hexagon"
  | "shield"
  | "clover"
  | "pebble"
  | "diamond"
  | "arch"
  | "drop"
  | "star";

export interface MxAssistant {
  id: string;
  name: string;
  tagline: string;
  /** Hands work to other assistants. */
  canDispatch: boolean;
  /** The colour it is drawn in. */
  ink: string;
  shape: MxShape;
  avatarShape?: BotAvatarShape | undefined;
  avatarEyes?: BotAvatarEyes | undefined;
  avatarEmoji?: string | undefined;
  avatarImage?: string | undefined;
}

export interface MxRoom {
  id: string;
  kind: "dm" | "channel";
  title: string;
  /** The one assistant a private chat is with. */
  assistantId?: string;
  /** Everyone in a channel: assistant ids and `me`. */
  members: string[];
  /** Assistant configured to reply automatically without `@` in this channel. */
  autoReplyAssistantId?: string | undefined;
  /** Whether completed tasks automatically wake the supervisor and `@mentions` hand off (defaults to true). */
  autoFollowUp?: boolean | undefined;
  avatar?: BotChannelAvatar | undefined;
  summary?:
    | {
        readonly text: string;
        readonly lastSummarizedSeq: number;
        readonly updatedAt: number;
        readonly updatedBy?: string;
      }
    | undefined;
  summaryConfig?: BotChannelSummaryConfig | undefined;
  lastAt: number;
  unread: number;
  /** Unread messages in this room that explicitly `@` the user (`mentions.includes("user")`). */
  unreadMentions?: number;
}

export type MxTaskStatus =
  | "queued"
  | "waiting_dependency"
  | "running"
  | "waiting"
  | "done"
  | "failed";

export const TASK_WORDS: Record<MxTaskStatus, string> = {
  queued: "排队中",
  waiting_dependency: "等待前置",
  running: "进行中",
  waiting: "等你回答",
  done: "已完成",
  failed: "没做完",
};

export interface MxTask {
  id: string;
  title: string;
  requesterId: string;
  doerId: string;
  roomId: string;
  status: MxTaskStatus;
  mode?: BotTaskMode;
  dependsOn?: ReadonlyArray<string>;
  parentTaskId?: string;
  blockedReason?: string;
  /** Root request seq that triggered this task. */
  requestSeq?: number;
  /** Depth in an automated supervisor follow-up chain. */
  followUpDepth?: number;
  /** Whether settling this task wakes `requesterId` (defaults to true for `collaborate`). */
  wakeRequester?: boolean;
  /** What the requester told the doer, in the asker's name. */
  brief: string;
  /** Where the doer is, while it works. */
  step?: { index: number; total: number; label: string; since: number };
  result?: string;
  startedAt: number;
  endedAt?: number;
  archived?: boolean;
  /** The doer's own session, to open from the topic. */
  sessionTitle?: string;
  /** The `task` card seq in the channel that roots this task's topic. */
  recordSeq?: number;
  /** The underlying T3 thread id for opening the native thread view. */
  threadId?: string | null;
  /** Optional task-specific working directory overriding the assistant's default workspace. */
  workspaceRoot?: string;
  /** Optional task-specific model override; omitted when using the assistant or project default. */
  modelSelection?: BotModelSelection;
}

/** A Otto session someone can `@` in a message, for an assistant to read it. */
export interface MxSession {
  threadId: string;
  title: string;
}

export interface MxReaction {
  word: string;
  who: string[];
}

export interface MxPicture {
  name: string;
  /** A stand-in colour while the page runs on made-up content. */
  hue?: number;
  /** The picture as the server keeps it, once it is in a message. */
  attachment?: ChatImageAttachment;
  /** A local preview, before the server has a copy and in the demo. */
  previewUrl?: string;
}

/** A file sent with a message, drawn as a chip under the words. */
export interface MxFile {
  attachment: ChatAttachment;
}

/** A workspace or local file created or edited during a turn. */
export interface MxFileRef {
  path: string;
  workspace?: string;
  name?: string;
}

/** What leaves the input with a message: the server's handle on a file, and how to preview it here. */
export interface MxOutgoingAttachment {
  attachment: ChatAttachment;
  previewUrl?: string;
}

export interface MxChoice {
  title: string;
  options: Array<{ label: string; desc?: string; recommended?: boolean }>;
  /** Chosen once answered; the card then folds to one line. */
  answer?: string;
}

export interface MxDigestItem {
  id?: string;
  title: string;
  meta?: string;
  detail?: string;
  reason?: string;
  tier?: BotDigestItemTier;
  approval?: boolean;
  status?: BotDigestItemStatus;
  snoozedUntil?: string;
  tone?: "warn" | "error" | "info";
  assistantId?: string;
  channelId?: string;
  seq?: number;
  taskId?: string;
  inboxId?: string;
}

export interface MxDigest {
  kind: "stall" | "briefing";
  title: string;
  summary?: string;
  items: MxDigestItem[];
}

/** How a message is drawn beyond plain text. */
export type MxMessageKind =
  | "text"
  /** An assistant's answer to what it was asked. */
  | "answer"
  /** The record of work one assistant handed another. */
  | "dispatch"
  /** Mirrored task entry in the doer's DM, linking to the task's topic. */
  | "task-mirror"
  /** Work handed out, now finished: the report. */
  | "report";

export interface MxMessage {
  seq: number;
  roomId: string;
  /** `me`, `host`, or an assistant id. */
  by: string;
  at: number;
  text: string;
  kind: MxMessageKind;
  /** The message this one answers. */
  replyTo?: number;
  /** All request seqs answered together when multiple consecutive messages were batched. */
  replyToSeqs?: number[];
  mentions?: string[];
  /** Set when this is inside a topic: the message the topic hangs under. */
  thread?: number;
  /** An assistant's turn: `working` holds a place under the question until the answer lands. */
  state?: "working" | "done" | "failed";
  queued?: boolean;
  /** Set when a user message was steered directly into an active turn's card seq. */
  joinedInto?: number;
  startedAt?: number;
  /** Progress notes an assistant sent along the way. */
  notes?: string[];
  /** What it did, step by step: `[did it, what]`, the last one being under way. */
  trail?: Array<{ k: string; target?: string; failed?: boolean }>;
  /** Live status line while working, e.g. 「等你回答」 or 「第 2/4 步：…」. */
  statusText?: string;
  /** Stopped on an approval or question and waiting for the person. */
  waiting?: boolean;
  tookMs?: number;
  task?: MxTask;
  reacts?: MxReaction[];
  pictures?: MxPicture[];
  files?: MxFile[];
  fileRefs?: MxFileRef[];
  htmlRenders?: ReadonlyArray<HtmlRenderReference>;
  choice?: MxChoice;
  digest?: MxDigest;
  /** True when a newer main-flow `task-report` for the same task replaced this report. */
  superseded?: boolean;
  /** True on a `dispatch` message once at least one main-flow `task-report` has landed. */
  reported?: boolean;
  /** Sent on someone's behalf. */
  via?: string;
}

export interface MxBinding {
  roomId: string;
  assistantId: string;
  thread?: number;
  threadId: string;
}

export interface MxDoc {
  readonly channelId: string;
  readonly name: string;
  readonly relativePath: string;
  readonly path: string;
  readonly sizeBytes: number;
  readonly updatedAt: number;
}

export interface MxSpace {
  assistants: MxAssistant[];
  rooms: MxRoom[];
  messages: MxMessage[];
  /** Number of older main-flow messages still on the server beyond the loaded window, by room id. */
  olderMessageCounts?: Readonly<Record<string, number>>;
  /** Assistant durable channel threads, so messages can open their backing T3 session. */
  bindings?: MxBinding[];
  /** Per-channel curated Markdown documents stored under `bot/docs/<channelId>/`. */
  docs?: ReadonlyArray<MxDoc>;
  /** Channel ids currently running a background summary update. */
  summarizingChannelIds?: ReadonlyArray<string>;
  /** Milliseconds after the epoch the page treats as now, fixed when it loads. */
  now: number;
}

/** Everything the messenger lets the person do, however it is wired. */
export interface MxActions {
  openRoom(roomId: string): void;
  openThread(roomId: string, seq: number): void;
  openQuoteChain?: (roomId: string, seq: number) => void;
  closePanel(): void;
  openTasks(): void;
  replyTo(roomId: string, seq: number | null): void;
  toggleReaction(roomId: string, seq: number, word: string): void;
  answer(roomId: string, seq: number, label: string): void;
  archiveTask(taskId: string, archived: boolean): void;
  actDigestItem?: (
    roomId: string,
    seq: number,
    itemId: string,
    action: BotDigestItemAction,
    snoozedUntil?: string,
  ) => void;
  renameTask?: (taskId: string, title: string) => void;
  /** Posts a message; resolves to why it was not posted, or null once it was. */
  send(
    roomId: string,
    text: string,
    thread?: number,
    attachments?: ReadonlyArray<MxOutgoingAttachment>,
    delivery?: BotMessageDeliveryMode,
    replyToSeq?: number,
  ): Promise<string | null>;
  openSession(taskId: string): void;
  openThreadSession?: (threadId: string, title: string, subtitle?: string) => void;
  openAssistantSettings?: (assistantId: string) => void;
  sendToSession?: (threadId: string, title: string, text: string) => void;
  recallMessage?: (roomId: string, seq: number) => void;
  deleteMessage?: (roomId: string, seq: number) => void;
  createChannel?: (name: string, memberIds?: ReadonlyArray<string>) => void;
  updateChannelMembers?: (roomId: string, memberIds: ReadonlyArray<string>) => void;
  updateChannel?: (
    roomId: string,
    patch: {
      readonly name?: string;
      readonly avatar?: BotChannelAvatar | null;
      readonly autoReplyAssistantId?: string | null;
      readonly autoFollowUp?: boolean;
      readonly summaryConfig?: BotChannelSummaryConfig | null;
    },
  ) => void;
  deleteChannel?: (roomId: string) => void;
  saveChannelSummary?: (roomId: string, text: string) => Promise<void> | void;
  summarizeChannel?: (roomId: string, postToChannel?: boolean) => Promise<void> | void;
  stopTurn?: (roomId: string, seq: number) => void;
  steerTurn?: (roomId: string, seq: number) => void;
  retryTurn?: (roomId: string, seq: number) => void;
}

export const ME = "me";
export const HOST = "host";

/** What a message shows as pictures and what as file chips. */
export function splitAttachments(attachments: ReadonlyArray<MxOutgoingAttachment>): {
  pictures: MxPicture[];
  files: MxFile[];
} {
  const pictures: MxPicture[] = [];
  const files: MxFile[] = [];
  for (const { attachment, previewUrl } of attachments) {
    if (isImageAttachment(attachment)) {
      pictures.push({
        name: attachment.name,
        attachment,
        ...(previewUrl === undefined ? {} : { previewUrl }),
      });
    } else {
      files.push({ attachment });
    }
  }
  return { pictures, files };
}

/**
 * Keys for a list of strings, without its position: same values get a number after them, so
 * a list that grows keeps the keys of what it already had.
 */
export function stampKeys(values: ReadonlyArray<string>): Array<{ key: string; value: string }> {
  const seen = new Map<string, number>();
  return values.map((value) => {
    const count = (seen.get(value) ?? 0) + 1;
    seen.set(value, count);
    return { key: count === 1 ? value : `${value}#${count}`, value };
  });
}

export function assistantOf(space: MxSpace, id: string | undefined): MxAssistant | undefined {
  return space.assistants.find((assistant) => assistant.id === id);
}

/** Who said it, as a name. */
export function speakerName(space: MxSpace, by: string, userName: string): string {
  if (by === ME) return userName;
  if (by === HOST) return "Mira";
  return assistantOf(space, by)?.name ?? by;
}

export function roomMessage(space: MxSpace, roomId: string, seq: number): MxMessage | undefined {
  return space.messages.find((message) => message.roomId === roomId && message.seq === seq);
}

export function roomMessages(space: MxSpace, roomId: string, thread?: number): MxMessage[] {
  return space.messages
    .filter((message) => message.roomId === roomId && message.superseded !== true)
    .filter((message) =>
      thread === undefined ? message.thread === undefined : message.thread === thread,
    )
    .sort((left, right) => left.seq - right.seq);
}

/** Highest message sequence in a room across main-flow messages and thread replies. */
export function roomLatestSeq(space: MxSpace, roomId: string): number {
  let max = 0;
  for (const message of space.messages) {
    if (message.roomId === roomId && message.seq > max) {
      max = message.seq;
    }
  }
  return max;
}

/** The replies a message has in its topic. */
export function threadReplies(space: MxSpace, root: number, roomId?: string): MxMessage[] {
  return space.messages
    .filter(
      (message) => message.thread === root && (roomId === undefined || message.roomId === roomId),
    )
    .sort((left, right) => left.seq - right.seq);
}

function quotedParentSeqs(message: MxMessage): ReadonlyArray<number> {
  if (message.replyToSeqs !== undefined && message.replyToSeqs.length > 0) {
    return message.replyToSeqs;
  }
  return message.replyTo === undefined ? [] : [message.replyTo];
}

/**
 * Walks upward along main-flow `replyTo` / `replyToSeqs` links to find the earliest root message
 * of a quote chain in `roomId`.
 */
export function quoteChainRootSeq(space: MxSpace, roomId: string, startSeq: number): number {
  const mainBySeq = new Map<number, MxMessage>();
  for (const message of space.messages) {
    if (message.roomId === roomId && message.thread === undefined) {
      mainBySeq.set(message.seq, message);
    }
  }
  let current = startSeq;
  const visited = new Set<number>();
  while (!visited.has(current)) {
    visited.add(current);
    const message = mainBySeq.get(current);
    if (message === undefined) break;
    const parent = quotedParentSeqs(message).find((seq) => seq !== current && mainBySeq.has(seq));
    if (parent === undefined) break;
    current = parent;
  }
  return current;
}

/**
 * Collects all main-flow messages belonging to the quote chain rooted at `rootSeq`, sorted
 * chronologically by `seq`.
 */
export function quoteChainMessages(space: MxSpace, roomId: string, rootSeq: number): MxMessage[] {
  const mainMessages = space.messages
    .filter((message) => message.roomId === roomId && message.thread === undefined)
    .toSorted((left, right) => left.seq - right.seq);
  const mainBySeq = new Map<number, MxMessage>(
    mainMessages.map((message) => [message.seq, message]),
  );
  if (!mainBySeq.has(rootSeq)) return [];

  const included = new Set<number>([rootSeq]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const message of mainMessages) {
      const parents = quotedParentSeqs(message);
      if (parents.length === 0) continue;
      const connects = included.has(message.seq) || parents.some((seq) => included.has(seq));
      if (!connects) continue;
      if (!included.has(message.seq)) {
        included.add(message.seq);
        changed = true;
      }
      for (const parentSeq of parents) {
        if (mainBySeq.has(parentSeq) && !included.has(parentSeq)) {
          included.add(parentSeq);
          changed = true;
        }
      }
    }
  }
  return mainMessages.filter((message) => included.has(message.seq));
}

/**
 * The work on record in the space, newest first: one entry per task, rooted at its topic
 * (`recordSeq`). Includes both top-level dispatch cards and tasks dispatched inside a shared topic.
 */
export function spaceTasks(space: MxSpace): Array<{ task: MxTask; recordSeq: number }> {
  const byId = new Map<string, { task: MxTask; recordSeq: number; fromDispatch: boolean }>();
  for (const message of space.messages) {
    if (message.task === undefined) continue;
    const isDispatch = message.kind === "dispatch";
    const existing = byId.get(message.task.id);
    if (existing !== undefined && (existing.fromDispatch || !isDispatch)) continue;
    byId.set(message.task.id, {
      task: message.task,
      recordSeq: message.task.recordSeq ?? message.thread ?? message.seq,
      fromDispatch: isDispatch,
    });
  }
  return [...byId.values()]
    .map(({ task, recordSeq }) => ({ task, recordSeq }))
    .sort((left, right) => right.task.startedAt - left.task.startedAt);
}

export function hhmm(at: number): string {
  const date = new Date(at);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function dayLabel(at: number, now: number): string {
  const date = new Date(at);
  const today = new Date(now);
  const yesterday = new Date(now - 86_400_000);
  if (date.toDateString() === today.toDateString()) return "今天";
  if (date.toDateString() === yesterday.toDateString()) return "昨天";
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

/** 4200 → `4s`, 372000 → `6m12s`. */
export function tookText(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m${seconds % 60 ? `${seconds % 60}s` : ""}`;
}

export function elapsedText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes} 分${seconds % 60 ? ` ${seconds % 60}s` : ""}`;
}

export function listTime(at: number, now: number): string {
  const day = dayLabel(at, now);
  return day === "今天" ? hhmm(at) : day === "昨天" ? "昨天" : day;
}

/**
 * Whether `message` continues the run `previous` is part of: same sender, under five minutes
 * apart, and nothing special about it. An assistant's answers never join a run.
 */
export function isGrouped(
  message: MxMessage | undefined,
  previous: MxMessage | undefined,
): boolean {
  if (
    message === undefined ||
    previous === undefined ||
    previous.by !== message.by ||
    message.by === HOST
  ) {
    return false;
  }
  if (message.replyTo !== undefined || message.kind !== "text" || message.via !== undefined) {
    return false;
  }
  if (previous.kind !== "text" || previous.via !== undefined) return false;
  if (new Date(message.at).toDateString() !== new Date(previous.at).toDateString()) return false;
  return message.at - previous.at < 5 * 60_000;
}

/** One line of what a step was: 「读了 3 个文件」, 「运行了测试」. */
export function stepDid(step: {
  k: string;
  target?: string;
  failed?: boolean | undefined;
}): string {
  const target = step.target === undefined ? "" : ` ${step.target}`;
  const words: Record<string, string> = {
    think: "想了想",
    read: `读了${target}`,
    find: `找了${target}`,
    edit: `改了${target}`,
    test: "运行了测试",
    check: "检查了一遍",
    shell: `执行了${target}`,
    web: "查了网上的资料",
    shot: "截了图",
    commit: "提交了代码",
    git: "看了代码记录",
    write: "写了回答",
    tool: "动了手",
  };
  return `${words[step.k] ?? "做了一步"}${step.failed ? "，没成" : ""}`;
}

export function stepDoing(step: { k: string; target?: string }): string {
  const target = step.target === undefined ? "" : ` ${step.target}`;
  const words: Record<string, string> = {
    think: "在想",
    read: `在读${target}`,
    find: `在找${target}`,
    edit: `在改${target}`,
    test: "在运行测试",
    check: "在检查",
    shell: `在执行${target}`,
    web: "在查网上的资料",
    shot: "在截图",
    commit: "在提交代码",
    git: "在看代码记录",
    write: "在写回答",
    tool: "在动手",
  };
  return words[step.k] ?? "在动手";
}

/** Counts beside the status line: `步骤 12 改文件 2 命令 5`. */
export function tally(trail: Array<{ k: string }>): Array<{ label: string; count: number }> {
  const labels: Record<string, string> = {
    edit: "改文件",
    shell: "命令",
    read: "读文件",
    web: "查资料",
    test: "测试",
  };
  const counts = new Map<string, number>();
  for (const step of trail) {
    const label = labels[step.k];
    if (label !== undefined) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [
    { label: "步骤", count: trail.length },
    ...[...counts].map(([label, count]) => ({ label, count })),
  ];
}

/** A message's text in one line, for quotes and list previews. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** The newest line of a room for its row in the list. */
export function roomPreview(space: MxSpace, room: MxRoom): string {
  const last = roomMessages(space, room.id).at(-1);
  if (last === undefined) {
    return room.kind === "dm"
      ? (assistantOf(space, room.assistantId)?.tagline ?? "")
      : `${room.members.length} 个助手`;
  }
  if (last.kind === "task-mirror" && last.task !== undefined) {
    const requesterName = assistantOf(space, last.task.requesterId)?.name ?? last.task.requesterId;
    return `${requesterName} 交来：${last.task.title}`;
  }
  const text = oneLine(last.text) || (last.task !== undefined ? last.task.title : "");
  return room.kind === "channel"
    ? `${last.by === ME ? "你" : (assistantOf(space, last.by)?.name ?? last.by)}：${text}`
    : text;
}

export interface TaskModelDisplay {
  readonly provider: ServerProvider | undefined;
  readonly providerLabel: string;
  readonly modelLabel: string;
  readonly shortModelLabel: string;
  readonly fullLabel: string;
  readonly rawLabel: string;
}

/** Resolve display labels and provider metadata for a per-task model override. */
export function resolveTaskModelDisplay(
  modelSelection: BotModelSelection,
  providers?: ReadonlyArray<ServerProvider>,
): TaskModelDisplay {
  const provider = providers?.find(
    (candidate) => candidate.instanceId === modelSelection.instanceId,
  );
  const matched = provider?.models.find((candidate) => candidate.slug === modelSelection.model);
  const providerLabel = provider?.displayName ?? modelSelection.instanceId;
  const modelLabel = matched?.name ?? modelSelection.model;
  const shortModelLabel = matched?.shortName ?? modelLabel;
  return {
    provider,
    providerLabel,
    modelLabel,
    shortModelLabel,
    fullLabel: `${providerLabel} / ${modelLabel}`,
    rawLabel: `${modelSelection.instanceId}/${modelSelection.model}`,
  };
}

function effectiveTaskMode(task: Pick<MxTask, "mode" | "wakeRequester">): BotTaskMode {
  if (task.mode !== undefined) return task.mode;
  return task.wakeRequester === false ? "handoff" : "collaborate";
}

const DEFAULT_DISPATCH_SAY_RE =
  /^这件(?:协作|移交|交)给.+，(?:进度在任务话题里|等待前置任务完成后自动开始)。$/u;

function isDefaultDispatchSay(text: string, taskTitle?: string): boolean {
  const trimmed = text.trim();
  if (trimmed === "") return true;
  if (taskTitle !== undefined && trimmed === taskTitle.trim()) return true;
  return DEFAULT_DISPATCH_SAY_RE.test(trimmed);
}

/** Extracts a concise single-line summary for a settled or blocked task step. */
export interface MxTaskEntry {
  readonly task: MxTask;
  readonly recordSeq: number;
}

export interface MxPipelineStep {
  readonly task: MxTask;
  readonly recordSeq: number;
  readonly dispatchMessage: MxMessage;
  readonly reportMessage?: MxMessage | undefined;
  readonly childTasks: ReadonlyArray<MxTaskEntry>;
}

export type MxPipelineLeadStatus = "idle" | "waiting_step" | "deciding" | "waiting_user";

export type MxTaskFlow =
  | {
      readonly kind: "collaborate";
      readonly anchorSeq: number;
      readonly requesterId: string;
      readonly introText: string;
      readonly steps: ReadonlyArray<MxPipelineStep>;
      readonly leadStatus: MxPipelineLeadStatus;
      readonly hasFinalAnswer: boolean;
      readonly workingWakeSeq?: number | undefined;
    }
  | {
      readonly kind: "handoff";
      readonly anchorSeq: number;
      readonly requesterId: string;
      readonly introText: string;
      readonly task: MxTask;
      readonly recordSeq: number;
      readonly reportMessage?: MxMessage | undefined;
      readonly childTasks: ReadonlyArray<MxTaskEntry>;
    };

export interface MxProjectedMainFlow {
  readonly messages: MxMessage[];
  readonly flowsByAnchorSeq: ReadonlyMap<number, MxTaskFlow>;
  readonly foldedToAnchorSeq: ReadonlyMap<number, number>;
}

/** Direct nested child tasks (`parentTaskId === parentId`) in chronological order. */
/** Projects child tasks, pipelines, folded reports, and handoff updates into a room's main timeline. */
export function projectRoomMainFlow(
  space: MxSpace,
  room: MxRoom,
  rawMain?: ReadonlyArray<MxMessage>,
): MxProjectedMainFlow {
  const main = rawMain ?? roomMessages(space, room.id);
  const messageBySeq = new Map<number, MxMessage>();
  for (const msg of main) {
    messageBySeq.set(msg.seq, msg);
  }

  const dispatchByTaskId = new Map<string, MxMessage>();
  const latestReportByTaskId = new Map<string, MxMessage>();
  const allReportSeqsByTaskId = new Map<string, number[]>();

  for (const msg of main) {
    if (msg.kind === "dispatch" && msg.task !== undefined) {
      dispatchByTaskId.set(msg.task.id, msg);
    } else if (msg.kind === "report" && msg.task !== undefined) {
      const prev = latestReportByTaskId.get(msg.task.id);
      if (prev === undefined || msg.seq > prev.seq) {
        latestReportByTaskId.set(msg.task.id, msg);
      }
      const list = allReportSeqsByTaskId.get(msg.task.id);
      if (list === undefined) allReportSeqsByTaskId.set(msg.task.id, [msg.seq]);
      else list.push(msg.seq);
    }
  }

  const childTasksByParent = new Map<string, MxTaskEntry[]>();
  for (const [taskId, dispatchMsg] of dispatchByTaskId) {
    const task = dispatchMsg.task!;
    if (task.parentTaskId !== undefined && dispatchByTaskId.has(task.parentTaskId)) {
      const list = childTasksByParent.get(task.parentTaskId);
      const entry: MxTaskEntry = { task, recordSeq: dispatchMsg.seq };
      if (list === undefined) childTasksByParent.set(task.parentTaskId, [entry]);
      else list.push(entry);
      void taskId;
    }
  }
  for (const list of childTasksByParent.values()) {
    list.sort((a, b) => a.recordSeq - b.recordSeq);
  }

  const traceRootRequestSeq = (startSeq: number | undefined): number | undefined => {
    let curr = startSeq;
    const visited = new Set<number>();
    while (curr !== undefined && !visited.has(curr)) {
      visited.add(curr);
      const msg = messageBySeq.get(curr);
      if (msg === undefined || msg.by === ME) return curr;
      if (
        msg.task !== undefined &&
        msg.task.requestSeq !== undefined &&
        msg.task.requestSeq !== curr
      ) {
        curr = msg.task.requestSeq;
        continue;
      }
      if (msg.replyTo !== undefined && msg.replyTo !== curr) {
        curr = msg.replyTo;
        continue;
      }
      return curr;
    }
    return curr;
  };

  // Top-level tasks in this room (nested tasks whose parent is in this room are folded into parent).
  const topLevelDispatches: MxMessage[] = [];
  for (const msg of main) {
    if (msg.kind !== "dispatch" || msg.task === undefined) continue;
    if (msg.task.parentTaskId !== undefined && dispatchByTaskId.has(msg.task.parentTaskId)) {
      continue;
    }
    topLevelDispatches.push(msg);
  }

  const foldedSeqs = new Set<number>();
  const foldedToAnchorSeq = new Map<number, number>();
  const flowsByAnchorSeq = new Map<number, MxTaskFlow>();

  // Group top-level `collaborate` tasks by `(requesterId, rootRequestKey)`, unifying `dependsOn` links.
  const collabKeyByTaskId = new Map<string, string>();
  const collabGroups = new Map<string, MxMessage[]>();

  for (const dispatchMsg of topLevelDispatches) {
    const task = dispatchMsg.task!;
    const mode = effectiveTaskMode(task);
    if (mode === "handoff") {
      const reportMsg = latestReportByTaskId.get(task.id);
      const reportSeqs = allReportSeqsByTaskId.get(task.id) ?? [];
      for (const rSeq of reportSeqs) {
        foldedSeqs.add(rSeq);
        foldedToAnchorSeq.set(rSeq, dispatchMsg.seq);
      }
      const children = childTasksByParent.get(task.id) ?? [];
      for (const child of children) {
        foldedSeqs.add(child.recordSeq);
        foldedToAnchorSeq.set(child.recordSeq, dispatchMsg.seq);
        for (const rSeq of allReportSeqsByTaskId.get(child.task.id) ?? []) {
          foldedSeqs.add(rSeq);
          foldedToAnchorSeq.set(rSeq, dispatchMsg.seq);
        }
      }
      flowsByAnchorSeq.set(dispatchMsg.seq, {
        kind: "handoff",
        anchorSeq: dispatchMsg.seq,
        requesterId: task.requesterId,
        introText: isDefaultDispatchSay(dispatchMsg.text, task.title) ? "" : dispatchMsg.text,
        task,
        recordSeq: dispatchMsg.seq,
        reportMessage: reportMsg,
        childTasks: children,
      });
      continue;
    }

    // Collaborate mode: determine group key.
    let key: string | undefined;
    if (task.dependsOn !== undefined) {
      for (const depId of task.dependsOn) {
        const depKey = collabKeyByTaskId.get(depId);
        const depMsg = dispatchByTaskId.get(depId);
        if (depKey !== undefined && depMsg?.task?.requesterId === task.requesterId) {
          key = depKey;
          break;
        }
      }
    }
    if (key === undefined) {
      const rawReq = task.requestSeq ?? dispatchMsg.replyTo;
      const rootSeq = traceRootRequestSeq(rawReq);
      key =
        rootSeq !== undefined
          ? `${task.requesterId}:req:${rootSeq}`
          : `${task.requesterId}:dispatch:${dispatchMsg.seq}`;
    }
    collabKeyByTaskId.set(task.id, key);
    const group = collabGroups.get(key);
    if (group === undefined) collabGroups.set(key, [dispatchMsg]);
    else group.push(dispatchMsg);
  }

  const strippedQuoteAdjustments = new Map<number, ReadonlyArray<number>>();

  for (const groupDispatches of collabGroups.values()) {
    groupDispatches.sort((a, b) => a.seq - b.seq);
    const anchorMsg = groupDispatches[0];
    if (anchorMsg === undefined || anchorMsg.task === undefined) continue;
    const anchorSeq = anchorMsg.seq;
    const requesterId = anchorMsg.task.requesterId;
    const groupReportSeqs = new Set<number>();

    const steps: MxPipelineStep[] = groupDispatches.map((dMsg, index) => {
      const stepTask = dMsg.task!;
      if (index > 0) {
        foldedSeqs.add(dMsg.seq);
        foldedToAnchorSeq.set(dMsg.seq, anchorSeq);
      }
      for (const rSeq of allReportSeqsByTaskId.get(stepTask.id) ?? []) {
        groupReportSeqs.add(rSeq);
        foldedSeqs.add(rSeq);
        foldedToAnchorSeq.set(rSeq, anchorSeq);
      }
      // Recursively fold nested child tasks and their reports under this pipeline anchor.
      const directChildren = childTasksByParent.get(stepTask.id) ?? [];
      const queue = [...directChildren];
      while (queue.length > 0) {
        const child = queue.shift()!;
        foldedSeqs.add(child.recordSeq);
        foldedToAnchorSeq.set(child.recordSeq, anchorSeq);
        for (const rSeq of allReportSeqsByTaskId.get(child.task.id) ?? []) {
          foldedSeqs.add(rSeq);
          foldedToAnchorSeq.set(rSeq, anchorSeq);
        }
        const grandChildren = childTasksByParent.get(child.task.id);
        if (grandChildren !== undefined) queue.push(...grandChildren);
      }
      return {
        task: stepTask,
        recordSeq: dMsg.seq,
        dispatchMessage: dMsg,
        reportMessage: latestReportByTaskId.get(stepTask.id),
        childTasks: directChildren,
      };
    });

    let hasFinalAnswer = false;
    let workingWakeSeq: number | undefined;
    let hasUnansweredChoice = false;

    if (groupReportSeqs.size > 0) {
      for (const msg of main) {
        if (msg.seq <= anchorSeq || msg.by !== requesterId) continue;
        if (msg.kind === "dispatch" || msg.kind === "report" || msg.kind === "task-mirror") {
          continue;
        }
        const targets =
          msg.replyToSeqs !== undefined && msg.replyToSeqs.length > 0
            ? msg.replyToSeqs
            : msg.replyTo !== undefined
              ? [msg.replyTo]
              : [];
        if (!targets.some((seq) => groupReportSeqs.has(seq))) continue;

        const remainingTargets = targets.filter((seq) => !groupReportSeqs.has(seq));
        strippedQuoteAdjustments.set(msg.seq, remainingTargets);

        if (msg.choice !== undefined) {
          if (msg.choice.answer === undefined) {
            hasUnansweredChoice = true;
          }
        } else if (msg.state === "working") {
          foldedSeqs.add(msg.seq);
          foldedToAnchorSeq.set(msg.seq, anchorSeq);
          workingWakeSeq = msg.seq;
        } else {
          hasFinalAnswer = true;
        }
      }
    }

    const anyWaitingUser =
      hasUnansweredChoice || steps.some((step) => step.task.status === "waiting");
    const anyActiveStep = steps.some(
      (step) =>
        step.task.status === "running" ||
        step.task.status === "queued" ||
        step.task.status === "waiting_dependency",
    );
    const autoFollowUpEnabled = room.autoFollowUp !== false;
    const anyWakesRequester = steps.some((step) => step.task.wakeRequester !== false);

    let leadStatus: MxPipelineLeadStatus = "idle";
    if (anyWaitingUser) {
      leadStatus = "waiting_user";
    } else if (workingWakeSeq !== undefined) {
      leadStatus = "deciding";
    } else if (anyActiveStep && autoFollowUpEnabled && anyWakesRequester) {
      leadStatus = "waiting_step";
    }

    flowsByAnchorSeq.set(anchorSeq, {
      kind: "collaborate",
      anchorSeq,
      requesterId,
      introText: isDefaultDispatchSay(anchorMsg.text, anchorMsg.task.title) ? "" : anchorMsg.text,
      steps,
      leadStatus,
      hasFinalAnswer,
      ...(workingWakeSeq === undefined ? {} : { workingWakeSeq }),
    });
  }

  const projectedMessages: MxMessage[] = [];
  for (const msg of main) {
    if (foldedSeqs.has(msg.seq)) continue;
    const adjustedTargets = strippedQuoteAdjustments.get(msg.seq);
    if (adjustedTargets === undefined) {
      projectedMessages.push(msg);
      continue;
    }
    const { replyTo: _oldReplyTo, replyToSeqs: _oldReplyToSeqs, ...rest } = msg;
    projectedMessages.push({
      ...rest,
      ...(adjustedTargets[0] === undefined ? {} : { replyTo: adjustedTargets[0] }),
      ...(adjustedTargets.length > 1 ? { replyToSeqs: [...adjustedTargets] } : {}),
    });
  }

  return {
    messages: projectedMessages,
    flowsByAnchorSeq,
    foldedToAnchorSeq,
  };
}

/** Sibling steps of a multi-step collaboration pipeline when `recordSeq` belongs to one. */
export function pipelineStepsForTopic(
  space: MxSpace,
  room: MxRoom,
  recordSeq: number,
): ReadonlyArray<MxPipelineStep> {
  const projected = projectRoomMainFlow(space, room);
  const direct = projected.flowsByAnchorSeq.get(recordSeq);
  if (direct?.kind === "collaborate") return direct.steps;
  const anchorSeq = projected.foldedToAnchorSeq.get(recordSeq);
  if (anchorSeq === undefined) return [];
  const flow = projected.flowsByAnchorSeq.get(anchorSeq);
  if (flow?.kind !== "collaborate") return [];
  return flow.steps.some((step) => step.recordSeq === recordSeq) ? flow.steps : [];
}
