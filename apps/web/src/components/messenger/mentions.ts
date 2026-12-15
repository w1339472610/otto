import { BOT_REF_KEYWORDS, botRefKey, botRefTitle } from "@t3tools/shared/botMentions";
import { formatBytes } from "~/lib/formatBytes";

import { collectChannelMedia } from "./channelMedia";
import {
  TASK_WORDS,
  resolveTopicState,
  type MxAssistant,
  type MxRoom,
  type MxSession,
  type MxSpace,
  type MxTask,
} from "./messengerModel";

/** What someone can `@` in the picker: an assistant, a T3 session, a topic, or a document. */
export type MentionKind = "assistant" | "session" | "topic" | "file";

/** A tab of the picker: everything, or one kind. */
export type MentionScope = "all" | MentionKind;

export const MENTION_KIND_WORDS: Record<MentionScope, string> = {
  all: "全部",
  assistant: "助手",
  session: BOT_REF_KEYWORDS.session,
  topic: BOT_REF_KEYWORDS.topic,
  file: "文档",
};

/** How many of a kind the 全部 view shows before its `全部 N ›` link. */
const SECTION_CAP: Record<MentionKind, number> = {
  assistant: 4,
  session: 3,
  topic: 3,
  file: 4,
};

const KIND_ORDER: ReadonlyArray<MentionKind> = ["assistant", "session", "topic", "file"];

const isMarkdownDocument = (name: string) => /\.(?:md|mdx|markdown|mdown|mkd)$/i.test(name);

export interface MentionItem {
  readonly kind: MentionKind;
  /** What tells items apart: an assistant id, a thread id, or a task id. */
  readonly id: string;
  readonly title: string;
  /** A muted line beside the title. */
  readonly note: string | undefined;
  /** What goes into the input in place of the `@` and what was typed after it. */
  readonly insert: string;
}

export interface MentionSection {
  readonly kind: MentionKind;
  readonly items: ReadonlyArray<MentionItem>;
  /** How many of the kind there are, shown ones included. */
  readonly total: number;
}

/** The `@` someone is typing, if any. */
export interface Mention {
  /** Where the `@` is in the text. */
  readonly from: number;
  readonly query: string;
}

/**
 * The `@` at the caret, if any. It opens after anything but the middle of a handle like
 * `someone@example.com`, and closes on a space, another `@`, or the bracket of a mention
 * already picked.
 */
export function mentionAt(text: string, caret: number): Mention | null {
  const match = /(^|[^\w@＠])[@＠]([^\s@＠[\]]*)$/.exec(text.slice(0, caret));
  if (match === null) return null;
  const query = match[2] ?? "";
  return { from: caret - query.length - 1, query };
}

export function assistantMentions(assistants: ReadonlyArray<MxAssistant>): MentionItem[] {
  return assistants.map((assistant) => ({
    kind: "assistant",
    id: assistant.id,
    title: assistant.name,
    note: assistant.tagline,
    insert: `@${assistant.name}`,
  }));
}

/**
 * Sessions newest first, one per title: the server resolves a `@会话[…]` to the newest thread
 * going by that title, so an older one with the same title is not offered.
 */
export function sessionMentions(sessions: ReadonlyArray<MxSession>): MentionItem[] {
  return sessions.filter(firstPerKey((session) => botRefKey(session.title))).map((session) => ({
    kind: "session" as const,
    id: session.threadId,
    title: session.title,
    note: undefined,
    insert: `@${BOT_REF_KEYWORDS.session}[${botRefTitle(session.title)}]`,
  }));
}

/**
 * The space's work as topics, newest first and one per title, an open one over an archived one:
 * the task the server resolves a `@话题[…]` of that title to.
 */
export function topicMentions(
  tasks: ReadonlyArray<{ readonly task: MxTask; readonly recordSeq?: number | undefined }>,
  space?: MxSpace | undefined,
): MentionItem[] {
  const resolved = tasks.map((entry) => {
    const seq = entry.recordSeq ?? entry.task.recordSeq;
    const topicState =
      space !== undefined && seq !== undefined
        ? resolveTopicState(space, entry.task.roomId, seq, { tasks: [entry.task] })
        : undefined;
    return {
      task: entry.task,
      archived: topicState?.archived ?? entry.task.archived === true,
      status: topicState?.status ?? entry.task.status,
    };
  });
  const byAge = resolved.toSorted((left, right) => Number(left.archived) - Number(right.archived));
  return byAge
    .filter(firstPerKey(({ task }) => botRefKey(task.title)))
    .map(({ task, archived, status }) => ({
      kind: "topic" as const,
      id: task.id,
      title: task.title,
      note: archived ? "已收尾" : TASK_WORDS[status],
      insert: `@${BOT_REF_KEYWORDS.topic}[${botRefTitle(task.title)}]`,
    }));
}

/**
 * Documents someone can `@` here: curated Markdown files placed in this room's dedicated docs
 * directory (`bot/docs/<channelId>/`), plus Markdown attachments explicitly uploaded to this room.
 * Agent internal memory files, arbitrary repo edits, and casual path mentions are excluded.
 */
export function fileMentions(space: MxSpace, room: MxRoom): MentionItem[] {
  const items: MentionItem[] = [];
  const seen = new Set<string>();

  for (const doc of space.docs ?? []) {
    if (doc.channelId !== room.id || !isMarkdownDocument(doc.name)) continue;
    const dedupeKey = `doc:${botRefKey(doc.relativePath)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    items.push({
      kind: "file",
      id: dedupeKey,
      title: doc.name,
      note: doc.relativePath !== doc.name ? doc.relativePath : formatBytes(doc.sizeBytes),
      insert: `@${BOT_REF_KEYWORDS.file}[${botRefTitle(doc.relativePath)}]`,
    });
  }

  for (const file of collectChannelMedia(space, room.id).files) {
    if (file.kind !== "attachment" || !isMarkdownDocument(file.name)) continue;
    const dedupeKey = `att:${file.attachment.id}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    items.push({
      kind: "file",
      id: dedupeKey,
      title: file.name,
      note: formatBytes(file.sizeBytes),
      insert: `@${BOT_REF_KEYWORDS.file}[${botRefTitle(file.name)}]`,
    });
  }

  return items;
}

/** Keeps the first item of each key, in the order given. */
function firstPerKey<T>(keyOf: (item: T) => string): (item: T) => boolean {
  const seen = new Set<string>();
  return (item) => {
    const key = keyOf(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
}

/** The items whose kind word or title has what was typed after the `@`, a title starting with it first. */
export function matchMentions(
  items: ReadonlyArray<MentionItem>,
  query: string,
): ReadonlyArray<MentionItem> {
  const needle = query.trim().toLowerCase();
  if (needle === "") return items;
  return items
    .filter((item) => {
      const kindExtra = item.kind === "file" ? ` ${BOT_REF_KEYWORDS.file}` : "";
      const noteText = item.kind === "file" && item.note !== undefined ? ` ${item.note}` : "";
      return `${MENTION_KIND_WORDS[item.kind]}${kindExtra} ${item.title}${noteText}`
        .toLowerCase()
        .includes(needle);
    })
    .toSorted(
      (left, right) =>
        Number(!left.title.toLowerCase().startsWith(needle)) -
        Number(!right.title.toLowerCase().startsWith(needle)),
    );
}

/** What one view lists: 全部 groups each kind under a cap; a kind's tab lists all of it. */
export function mentionSections(
  items: ReadonlyArray<MentionItem>,
  scope: MentionScope,
): ReadonlyArray<MentionSection> {
  return (scope === "all" ? KIND_ORDER : [scope]).flatMap((kind) => {
    const ofKind = items.filter((item) => item.kind === kind);
    if (ofKind.length === 0) return [];
    const shown = scope === "all" ? ofKind.slice(0, SECTION_CAP[kind]) : ofKind;
    return [{ kind, items: shown, total: ofKind.length }];
  });
}

/** The kinds worth a tab, in picker order. */
export function mentionKinds(items: ReadonlyArray<MentionItem>): ReadonlyArray<MentionKind> {
  return KIND_ORDER.filter((kind) => items.some((item) => item.kind === kind));
}

/** Puts a picked item in place of the `@` and what followed it up to the caret. */
export function insertMention(
  text: string,
  mention: Mention,
  item: MentionItem,
  caret: number,
): { readonly text: string; readonly caret: number } {
  const after = text.slice(caret);
  const inserted = /^\s/.test(after) ? item.insert : `${item.insert} `;
  return {
    text: `${text.slice(0, mention.from)}${inserted}${after}`,
    caret: mention.from + inserted.length,
  };
}
