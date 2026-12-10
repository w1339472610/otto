import type { ChatAttachment } from "@t3tools/contracts";

import type { MxPicture, MxSpace } from "./messengerModel";

export type ChannelMediaKind = "file" | "image" | "link";

export interface ChannelMediaBase {
  readonly key: string;
  readonly seq: number;
  readonly thread?: number | undefined;
  readonly by: string;
  readonly at: number;
}

export interface ChannelAttachmentFileItem extends ChannelMediaBase {
  readonly kind: "attachment";
  readonly name: string;
  readonly extension: string | null;
  readonly sizeBytes: number;
  readonly attachment: ChatAttachment;
}

export interface ChannelLocalFileItem extends ChannelMediaBase {
  readonly kind: "local";
  readonly name: string;
  readonly extension: string | null;
  readonly path: string;
  readonly displayPath: string;
  readonly sizeBytes: number;
  readonly source: "doc";
}

export type ChannelFileItem = ChannelAttachmentFileItem | ChannelLocalFileItem;

export interface ChannelImageItem extends ChannelMediaBase {
  readonly name: string;
  readonly picture: MxPicture;
}

export interface ChannelLinkItem extends ChannelMediaBase {
  readonly url: string;
  readonly label: string;
  readonly host: string;
}

export interface ChannelMediaCollection {
  readonly files: ReadonlyArray<ChannelFileItem>;
  readonly images: ReadonlyArray<ChannelImageItem>;
  readonly links: ReadonlyArray<ChannelLinkItem>;
}

export interface ChannelMediaMonthGroup<T> {
  readonly key: string;
  readonly label: string;
  readonly items: ReadonlyArray<T>;
}

const MARKDOWN_LINK_RE = /\[([^\]\n]+)\]\(([^)\s]+)\)/g;
const RAW_URL_RE = /https?:\/\/[^\s<>"'`]+/g;
const CJK_OR_STOP_RE = /[\u00b7\u2010-\u206f\u2E80-\u9FFF\u8C48-\uFAFF\u3000-\u303F\uFF00-\uFFEF]/;
const TRAILING_URL_PUNCT_RE = /[([{<,.;:!?'"`)\]}]+$/;
const VALID_URL_RE = /^https?:\/\/[^/]/;

export function fileExtensionBadge(name: string): string | null {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot >= base.length - 1) return null;
  const ext = base.slice(dot + 1).toUpperCase();
  if (!/^[A-Z0-9]{1,5}$/.test(ext)) return null;
  return ext.length <= 4 ? ext : ext.slice(0, 4);
}

function cleanUrl(raw: string): string | null {
  const stop = CJK_OR_STOP_RE.exec(raw);
  const sliced = (stop ? raw.slice(0, stop.index) : raw).replace(TRAILING_URL_PUNCT_RE, "");
  if (!VALID_URL_RE.test(sliced)) return null;
  try {
    const parsed = new URL(sliced);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return sliced;
  } catch {
    return null;
  }
}

function hostOfUrl(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function extractLinks(text: string): Array<{ url: string; label: string; host: string }> {
  if (!text.includes("http")) return [];
  const results: Array<{ url: string; label: string; host: string }> = [];
  const seen = new Set<string>();

  MARKDOWN_LINK_RE.lastIndex = 0;
  for (
    let match = MARKDOWN_LINK_RE.exec(text);
    match !== null;
    match = MARKDOWN_LINK_RE.exec(text)
  ) {
    const label = match[1]?.trim() ?? "";
    const href = match[2];
    if (href === undefined) continue;
    const url = cleanUrl(href);
    if (url === null || seen.has(url)) continue;
    seen.add(url);
    results.push({ url, label: label || url, host: hostOfUrl(url) });
  }

  RAW_URL_RE.lastIndex = 0;
  for (let match = RAW_URL_RE.exec(text); match !== null; match = RAW_URL_RE.exec(text)) {
    const url = cleanUrl(match[0]);
    if (url === null || seen.has(url)) continue;
    seen.add(url);
    results.push({ url, label: url, host: hostOfUrl(url) });
  }

  return results;
}

/**
 * Aggregates files (documents written into this room's dedicated docs space `bot/docs/<channelId>/`
 * plus uploaded attachments), images, and links across a room's main flow and sub-threads, newest first.
 */
export function collectChannelMedia(space: MxSpace, roomId: string): ChannelMediaCollection {
  const roomAll = space.messages
    .filter((message) => message.roomId === roomId)
    .toSorted((left, right) => right.seq - left.seq);

  const files: ChannelFileItem[] = [];
  const images: ChannelImageItem[] = [];
  const links: ChannelLinkItem[] = [];

  for (const doc of space.docs ?? []) {
    if (doc.channelId !== roomId) continue;
    files.push({
      key: `doc:${doc.channelId}:${doc.relativePath}`,
      seq: 0,
      by: "",
      at: doc.updatedAt,
      kind: "local",
      name: doc.name,
      extension: fileExtensionBadge(doc.name),
      path: doc.path,
      displayPath: doc.relativePath,
      sizeBytes: doc.sizeBytes,
      source: "doc",
    });
  }

  const seenAttachments = new Set<string>();
  for (const message of roomAll) {
    const base = {
      seq: message.seq,
      ...(message.thread === undefined ? {} : { thread: message.thread }),
      by: message.by,
      at: message.at,
    };

    for (const file of message.files ?? []) {
      if (seenAttachments.has(file.attachment.id)) continue;
      seenAttachments.add(file.attachment.id);
      files.push({
        ...base,
        key: `${message.seq}:att:${file.attachment.id}`,
        kind: "attachment",
        name: file.attachment.name,
        extension: fileExtensionBadge(file.attachment.name),
        sizeBytes: file.attachment.sizeBytes,
        attachment: file.attachment,
      });
    }

    const seenPictures = new Set<string>();
    for (const [index, picture] of (message.pictures ?? []).entries()) {
      const picKey = picture.attachment?.id ?? `${picture.name}:${index}`;
      if (seenPictures.has(picKey)) continue;
      seenPictures.add(picKey);
      images.push({
        ...base,
        key: `${message.seq}:img:${picKey}`,
        name: picture.name,
        picture,
      });
    }

    for (const [index, link] of extractLinks(message.text).entries()) {
      links.push({
        ...base,
        key: `${message.seq}:lnk:${index}:${link.url}`,
        url: link.url,
        label: link.label,
        host: link.host,
      });
    }
  }

  files.sort((left, right) => right.at - left.at);

  return { files, images, links };
}

export function groupChannelMediaByMonth<T extends { readonly at: number }>(
  items: ReadonlyArray<T>,
  locale = "zh-CN",
): ReadonlyArray<ChannelMediaMonthGroup<T>> {
  const formatter = new Intl.DateTimeFormat(locale, { year: "numeric", month: "long" });
  const groups: Array<{ key: string; label: string; items: T[] }> = [];
  for (const item of items) {
    const date = new Date(item.at);
    const key = Number.isNaN(date.getTime())
      ? "unknown"
      : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    const label = Number.isNaN(date.getTime()) ? "更早" : formatter.format(date);
    const last = groups[groups.length - 1];
    if (last !== undefined && last.key === key) {
      last.items.push(item);
    } else {
      groups.push({ key, label, items: [item] });
    }
  }
  return groups;
}
