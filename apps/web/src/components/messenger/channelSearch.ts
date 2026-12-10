import type { BotMessage } from "@t3tools/contracts";

import { ME, oneLine, type MxMessage, type MxSpace } from "./messengerModel";

export type ChatSearchScope = "room" | "all";

export interface ChatSearchHit {
  readonly key: string;
  readonly roomId: string;
  readonly seq: number;
  readonly thread?: number | undefined;
  readonly by: string;
  readonly at: number;
  readonly previewText: string;
}

export interface SearchSnippetSegment {
  readonly key: string;
  readonly text: string;
  readonly match: boolean;
}

export function tokenizeSearchQuery(query: string): ReadonlyArray<string> {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

function collectMxMessageParts(message: MxMessage): ReadonlyArray<string> {
  const parts: string[] = [];
  if (message.text.trim() !== "") parts.push(message.text);
  if (message.task?.title) parts.push(message.task.title);
  if (message.task?.result) parts.push(message.task.result);
  if (message.choice?.title) parts.push(message.choice.title);
  if (message.digest?.title) parts.push(message.digest.title);
  if (message.digest?.summary) parts.push(message.digest.summary);
  if (message.files) {
    for (const file of message.files) {
      if (file.attachment.name) parts.push(file.attachment.name);
    }
  }
  if (message.fileRefs) {
    for (const ref of message.fileRefs) {
      if (ref.name) parts.push(ref.name);
      if (ref.path) parts.push(ref.path);
    }
  }
  return parts;
}

function pickPreviewText(parts: ReadonlyArray<string>, tokens: ReadonlyArray<string>): string {
  const normalized = parts.map((part) => oneLine(part)).filter((part) => part.length > 0);
  if (normalized.length === 0) return "";
  if (tokens.length > 0) {
    const firstDirect = normalized.find((part) => {
      const lower = part.toLowerCase();
      return tokens.some((token) => lower.includes(token));
    });
    if (firstDirect !== undefined) return firstDirect;
  }
  return normalized[0] ?? "";
}

export function searchSpaceMessages(
  space: MxSpace,
  options: {
    readonly query: string;
    readonly roomId?: string | undefined;
    readonly limit?: number | undefined;
  },
): { readonly hits: ReadonlyArray<ChatSearchHit>; readonly total: number } {
  const tokens = tokenizeSearchQuery(options.query);
  if (tokens.length === 0) return { hits: [], total: 0 };
  const limit = options.limit ?? 80;

  const matched: ChatSearchHit[] = [];
  for (let i = space.messages.length - 1; i >= 0; i -= 1) {
    const message = space.messages[i];
    if (message === undefined) continue;
    if (options.roomId !== undefined && message.roomId !== options.roomId) continue;
    const parts = collectMxMessageParts(message);
    if (parts.length === 0) continue;
    const haystack = parts.join("\n").toLowerCase();
    if (!tokens.every((token) => haystack.includes(token))) continue;
    matched.push({
      key: `${message.roomId}:${message.seq}`,
      roomId: message.roomId,
      seq: message.seq,
      ...(message.thread === undefined ? {} : { thread: message.thread }),
      by: message.by,
      at: message.at,
      previewText: pickPreviewText(parts, tokens),
    });
  }

  matched.sort((left, right) => right.at - left.at || right.seq - left.seq);
  return {
    hits: matched.slice(0, limit),
    total: matched.length,
  };
}

export function adaptBotSearchMessages(
  space: MxSpace,
  messages: ReadonlyArray<BotMessage>,
  query: string,
): ReadonlyArray<ChatSearchHit> {
  const tokens = tokenizeSearchQuery(query);
  const taskTitleBySeq = new Map<string, { title: string; result?: string | undefined }>();
  for (const msg of space.messages) {
    if (msg.task !== undefined) {
      taskTitleBySeq.set(`${msg.roomId}:${msg.seq}`, {
        title: msg.task.title,
        result: msg.task.result,
      });
    }
  }

  return messages.map((message) => {
    const parts: string[] = [];
    if (message.text.trim() !== "") parts.push(message.text);
    const linked = taskTitleBySeq.get(`${message.channelId}:${message.seq}`);
    if (linked?.title) parts.push(linked.title);
    if (linked?.result) parts.push(linked.result);
    if (message.choice?.title) parts.push(message.choice.title);
    if (message.digest?.title) parts.push(message.digest.title);
    if (message.digest?.summary) parts.push(message.digest.summary);
    if (message.attachments) {
      for (const att of message.attachments) {
        if (att.name) parts.push(att.name);
      }
    }
    if (message.files) {
      for (const file of message.files) {
        if (file.name) parts.push(file.name);
        if (file.path) parts.push(file.path);
      }
    }
    const parsedAt = Date.parse(message.createdAt);
    return {
      key: `${message.channelId}:${message.seq}`,
      roomId: message.channelId,
      seq: message.seq,
      ...(message.thread === undefined ? {} : { thread: message.thread }),
      by: message.by === "user" ? ME : message.by,
      at: Number.isNaN(parsedAt) ? space.now : parsedAt,
      previewText: pickPreviewText(parts, tokens),
    };
  });
}

export function buildSearchSnippet(
  text: string,
  tokens: ReadonlyArray<string>,
  maxChars = 120,
): ReadonlyArray<SearchSnippetSegment> {
  const clean = oneLine(text);
  if (clean.length === 0) return [];
  if (tokens.length === 0) {
    return [
      {
        key: "0",
        text: clean.length > maxChars ? `${clean.slice(0, maxChars)}…` : clean,
        match: false,
      },
    ];
  }

  const lower = clean.toLowerCase();
  let firstIndex = -1;
  for (const token of tokens) {
    const idx = lower.indexOf(token);
    if (idx !== -1 && (firstIndex === -1 || idx < firstIndex)) {
      firstIndex = idx;
    }
  }

  let start = 0;
  let end = clean.length;
  if (clean.length > maxChars) {
    const lead = 28;
    start = firstIndex === -1 ? 0 : Math.max(0, firstIndex - lead);
    end = Math.min(clean.length, start + maxChars);
    if (end - start < maxChars && start > 0) {
      start = Math.max(0, end - maxChars);
    }
  }

  const windowed = `${start > 0 ? "…" : ""}${clean.slice(start, end)}${end < clean.length ? "…" : ""}`;
  const windowedLower = windowed.toLowerCase();

  const ranges: Array<{ start: number; end: number }> = [];
  for (const token of tokens) {
    let cursor = 0;
    while (cursor < windowedLower.length) {
      const found = windowedLower.indexOf(token, cursor);
      if (found === -1) break;
      ranges.push({ start: found, end: found + token.length });
      cursor = found + token.length;
    }
  }
  if (ranges.length === 0) {
    return [{ key: "0", text: windowed, match: false }];
  }

  ranges.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const range of ranges) {
    const prev = merged.at(-1);
    if (prev !== undefined && range.start <= prev.end) {
      prev.end = Math.max(prev.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }

  const segments: SearchSnippetSegment[] = [];
  let cursor = 0;
  for (const range of merged) {
    if (range.start > cursor) {
      segments.push({
        key: `${cursor}-${range.start}`,
        text: windowed.slice(cursor, range.start),
        match: false,
      });
    }
    segments.push({
      key: `${range.start}-${range.end}`,
      text: windowed.slice(range.start, range.end),
      match: true,
    });
    cursor = range.end;
  }
  if (cursor < windowed.length) {
    segments.push({
      key: `${cursor}-${windowed.length}`,
      text: windowed.slice(cursor),
      match: false,
    });
  }
  return segments;
}
