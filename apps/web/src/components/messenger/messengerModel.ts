import type {
  BotAvatarEyes,
  BotAvatarShape,
  BotChannelAvatar,
  ChatAttachment,
  ChatImageAttachment,
} from "@t3tools/contracts";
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
  avatar?: BotChannelAvatar | undefined;
  lastAt: number;
  unread: number;
}

export type MxTaskStatus = "queued" | "running" | "waiting" | "done" | "failed";

export const TASK_WORDS: Record<MxTaskStatus, string> = {
  queued: "排队中",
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
  title: string;
  meta?: string;
  detail?: string;
  tone?: "warn" | "error" | "info";
  assistantId?: string;
  channelId?: string;
  seq?: number;
  taskId?: string;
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

export interface MxSpace {
  assistants: MxAssistant[];
  rooms: MxRoom[];
  messages: MxMessage[];
  /** Assistant durable channel threads, so messages can open their backing T3 session. */
  bindings?: MxBinding[];
  /** Milliseconds after the epoch the page treats as now, fixed when it loads. */
  now: number;
}

/** Everything the messenger lets the person do, however it is wired. */
export interface MxActions {
  openRoom(roomId: string): void;
  openThread(roomId: string, seq: number): void;
  closePanel(): void;
  openTasks(): void;
  replyTo(roomId: string, seq: number | null): void;
  toggleReaction(roomId: string, seq: number, word: string): void;
  answer(roomId: string, seq: number, label: string): void;
  archiveTask(taskId: string, archived: boolean): void;
  renameTask?: (taskId: string, title: string) => void;
  /** Posts a message; resolves to why it was not posted, or null once it was. */
  send(
    roomId: string,
    text: string,
    thread?: number,
    attachments?: ReadonlyArray<MxOutgoingAttachment>,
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
    },
  ) => void;
  stopTurn?: (roomId: string, seq: number) => void;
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

/**
 * The work on record in the space, newest first: one entry per task, at its `task` card, which is
 * what the topic's replies hang under. The report a finished task leaves in the main flow carries
 * the task too, but nothing hangs under it.
 */
export function spaceTasks(space: MxSpace): Array<{ task: MxTask; recordSeq: number }> {
  return space.messages
    .filter(
      (message) =>
        message.kind === "dispatch" && message.task !== undefined && message.thread === undefined,
    )
    .map((message) => ({ task: message.task as MxTask, recordSeq: message.seq }))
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
