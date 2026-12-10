import type { ChatAttachment } from "@t3tools/contracts";

import type { MxFileRef, MxPicture, MxSpace } from "./messengerModel";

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
  readonly source: "turn" | "markdown";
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

const KNOWN_FILE_EXT_RE =
  /\.(?:md|markdown|txt|pdf|docx?|xlsx?|pptx?|csv|tsv|json|ya?ml|toml|xml|html?|css|scss|less|js|mjs|cjs|jsx|ts|tsx|py|rb|go|rs|java|kt|swift|c|cc|cpp|h|hpp|sh|zsh|bash|sql|svg|png|jpe?g|webp|gif|bmp|ico|mp4|mov|webm|mp3|wav|m4a|zip|tar|gz|tgz|7z|rar|rtf|epub|log|ini|env|conf|cfg)$/i;

const MARKDOWN_LINK_RE = /\[([^\]\n]+)\]\(([^)\s]+)\)/g;
const INLINE_CODE_PATH_RE = /`((?:\/|~\/|[a-zA-Z]:[\\/])[^`\n]+)`/g;
const RAW_URL_RE = /https?:\/\/[^\s<>"'`]+/g;
const CJK_OR_STOP_RE = /[\u00b7\u2010-\u206f\u2E80-\u9FFF\u8C48-\uFAFF\u3000-\u303F\uFF00-\uFFEF]/;
const TRAILING_URL_PUNCT_RE = /[([{<,.;:!?'"`)\]}]+$/;
const VALID_URL_RE = /^https?:\/\/[^/]/;

export function shortenDisplayPath(rawPath: string): string {
  return rawPath.replace(/^\/(?:Users|home)\/[^/]+\//, "~/");
}

export function fileExtensionBadge(name: string): string | null {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot >= base.length - 1) return null;
  const ext = base.slice(dot + 1).toUpperCase();
  if (!/^[A-Z0-9]{1,5}$/.test(ext)) return null;
  return ext.length <= 4 ? ext : ext.slice(0, 4);
}

function fileNameFromPath(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const last = trimmed.split(/[\\/]/).pop();
  return last && last.length > 0 ? last : path;
}

function resolveFileRefPath(ref: MxFileRef): string {
  if (
    ref.workspace !== undefined &&
    ref.workspace !== "" &&
    !ref.path.startsWith("/") &&
    !ref.path.startsWith("~/") &&
    !/^[a-zA-Z]:[\\/]/.test(ref.path)
  ) {
    return `${ref.workspace.replace(/[\\/]+$/, "")}/${ref.path.replace(/^[\\/]+/, "")}`;
  }
  return ref.path;
}

function normalizeLocalFileTarget(raw: string): string | null {
  let target = raw.trim();
  if (target === "" || /^https?:\/\//i.test(target) || /^mailto:/i.test(target)) return null;
  if (/^file:\/\//i.test(target)) {
    try {
      target = decodeURIComponent(new URL(target).pathname);
    } catch {
      target = target.replace(/^file:\/\//i, "");
    }
  }
  // Strip line anchors like `#L10-L20` or `:42` / `:42:10`
  target = target.replace(/#L\d+(?:-L?\d+)?$/i, "").replace(/:\d+(?::\d+)?$/, "");
  if (!target.startsWith("/") && !target.startsWith("~/") && !/^[a-zA-Z]:[\\/]/.test(target)) {
    return null;
  }
  // Reject obvious URL fragments or directories without a file extension
  if (target.endsWith("/") || target.endsWith("\\")) return null;
  if (!KNOWN_FILE_EXT_RE.test(target)) return null;
  return target;
}

function extractMarkdownFiles(text: string): Array<{ path: string; name: string }> {
  if (text === "" || (!text.includes("/") && !text.includes("\\"))) return [];
  const results: Array<{ path: string; name: string }> = [];
  const seen = new Set<string>();

  MARKDOWN_LINK_RE.lastIndex = 0;
  for (
    let match = MARKDOWN_LINK_RE.exec(text);
    match !== null;
    match = MARKDOWN_LINK_RE.exec(text)
  ) {
    const href = match[2];
    if (href === undefined) continue;
    const normalized = normalizeLocalFileTarget(href);
    if (normalized === null || seen.has(normalized)) continue;
    seen.add(normalized);
    results.push({ path: normalized, name: fileNameFromPath(normalized) });
  }

  INLINE_CODE_PATH_RE.lastIndex = 0;
  for (
    let match = INLINE_CODE_PATH_RE.exec(text);
    match !== null;
    match = INLINE_CODE_PATH_RE.exec(text)
  ) {
    const candidate = match[1];
    if (candidate === undefined) continue;
    const normalized = normalizeLocalFileTarget(candidate);
    if (normalized === null || seen.has(normalized)) continue;
    seen.add(normalized);
    results.push({ path: normalized, name: fileNameFromPath(normalized) });
  }

  return results;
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
 * Aggregates all files (uploaded attachments, turn-created workspace files, and markdown file
 * references), images, and links across a room's main flow and every sub-thread, newest first.
 */
export function collectChannelMedia(space: MxSpace, roomId: string): ChannelMediaCollection {
  const roomAll = space.messages
    .filter((message) => message.roomId === roomId)
    .toSorted((left, right) => right.seq - left.seq);

  const files: ChannelFileItem[] = [];
  const images: ChannelImageItem[] = [];
  const links: ChannelLinkItem[] = [];

  for (const message of roomAll) {
    const base = {
      seq: message.seq,
      ...(message.thread === undefined ? {} : { thread: message.thread }),
      by: message.by,
      at: message.at,
    };

    const seenAttachments = new Set<string>();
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

    const seenLocalPaths = new Set<string>();
    for (const ref of message.fileRefs ?? []) {
      const resolved = resolveFileRefPath(ref);
      if (seenLocalPaths.has(resolved)) continue;
      seenLocalPaths.add(resolved);
      const name = ref.name ?? fileNameFromPath(resolved);
      files.push({
        ...base,
        key: `${message.seq}:ref:${resolved}`,
        kind: "local",
        name,
        extension: fileExtensionBadge(name),
        path: resolved,
        displayPath: shortenDisplayPath(resolved),
        source: "turn",
      });
    }

    for (const mdFile of extractMarkdownFiles(message.text)) {
      if (seenLocalPaths.has(mdFile.path)) continue;
      seenLocalPaths.add(mdFile.path);
      files.push({
        ...base,
        key: `${message.seq}:md:${mdFile.path}`,
        kind: "local",
        name: mdFile.name,
        extension: fileExtensionBadge(mdFile.name),
        path: mdFile.path,
        displayPath: shortenDisplayPath(mdFile.path),
        source: "markdown",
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
