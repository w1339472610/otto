import type { BotChoiceCard, BotMessage, BotWorkStep } from "@t3tools/contracts";

/** Feishu caps serialized interactive card request bodies at 30 KB. */
export const FEISHU_CARD_MAX_BYTES = 30 * 1024;
/** Feishu v2 markdown cards allow at most 4 tables per card. */
const FEISHU_CARD_MAX_TABLES = 4;
/** A v1 card's `action` module holds at most 5 interactive components. */
const FEISHU_ACTION_MAX_BUTTONS = 5;
/** `update_multi` makes patches persist for everyone instead of only the person who clicked. */
const CARD_SHARED_CONFIG = { wide_screen_mode: true, update_multi: true } as const;
const FEISHU_CARD_ACTION_KIND = "bot_choice";

export type FeishuAttachmentRef =
  | { readonly kind: "image"; readonly fileKey: string }
  | { readonly kind: "file"; readonly fileKey: string; readonly fileName: string };

export interface ParsedIncomingFeishuMessage {
  readonly text: string;
  readonly attachments: ReadonlyArray<FeishuAttachmentRef>;
  readonly unsupportedLabel: string | null;
}

const UNSUPPORTED_TYPE_LABELS: Readonly<Record<string, string>> = {
  audio: "语音消息",
  media: "视频消息",
  sticker: "表情消息",
  merge_forward: "合并转发消息",
  interactive: "卡片消息",
};

/** Extracts plain text and image/file attachment refs from Feishu message payloads. */
export function parseIncomingFeishuContent(
  messageType: string,
  rawContent: string,
): ParsedIncomingFeishuMessage {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawContent);
  } catch {
    return {
      text: "",
      attachments: [],
      unsupportedLabel: UNSUPPORTED_TYPE_LABELS[messageType] ?? null,
    };
  }

  if (messageType === "text" && typeof parsed === "object" && parsed !== null) {
    const text = (parsed as { readonly text?: unknown }).text;
    return {
      text: typeof text === "string" ? text.trim() : "",
      attachments: [],
      unsupportedLabel: null,
    };
  }

  if (messageType === "image" && typeof parsed === "object" && parsed !== null) {
    const imageKey = (parsed as { readonly image_key?: unknown }).image_key;
    if (typeof imageKey === "string" && imageKey.trim() !== "") {
      return {
        text: "",
        attachments: [{ kind: "image", fileKey: imageKey.trim() }],
        unsupportedLabel: null,
      };
    }
    return { text: "", attachments: [], unsupportedLabel: "图片消息" };
  }

  if (messageType === "file" && typeof parsed === "object" && parsed !== null) {
    const rec = parsed as { readonly file_key?: unknown; readonly file_name?: unknown };
    if (typeof rec.file_key === "string" && rec.file_key.trim() !== "") {
      const fileName =
        typeof rec.file_name === "string" && rec.file_name.trim() !== ""
          ? rec.file_name.trim()
          : "attachment";
      return {
        text: "",
        attachments: [{ kind: "file", fileKey: rec.file_key.trim(), fileName }],
        unsupportedLabel: null,
      };
    }
    return { text: "", attachments: [], unsupportedLabel: "文件消息" };
  }

  if (messageType === "post" && typeof parsed === "object" && parsed !== null) {
    const { text, attachments } = extractPostContent(parsed as Record<string, unknown>);
    return {
      text,
      attachments,
      unsupportedLabel: text === "" && attachments.length === 0 ? "富文本消息" : null,
    };
  }

  return {
    text: "",
    attachments: [],
    unsupportedLabel:
      UNSUPPORTED_TYPE_LABELS[messageType] ?? `暂不支持的消息类型（${messageType}）`,
  };
}

function extractPostContent(record: Record<string, unknown>): {
  readonly text: string;
  readonly attachments: ReadonlyArray<FeishuAttachmentRef>;
} {
  const locale =
    (record.zh_cn as Record<string, unknown> | undefined) ??
    (record.en_us as Record<string, unknown> | undefined) ??
    record;
  const parts: Array<string> = [];
  const attachments: Array<FeishuAttachmentRef> = [];
  if (typeof locale.title === "string" && locale.title.trim() !== "") {
    parts.push(locale.title.trim());
  }
  const content = locale.content;
  if (Array.isArray(content)) {
    for (const line of content) {
      if (!Array.isArray(line)) continue;
      const lineParts: Array<string> = [];
      for (const node of line) {
        if (typeof node !== "object" || node === null) continue;
        const item = node as Record<string, unknown>;
        if (item.tag === "text" && typeof item.text === "string") {
          lineParts.push(item.text);
        } else if (item.tag === "a" && typeof item.text === "string") {
          const href = typeof item.href === "string" ? item.href : "";
          lineParts.push(href ? `[${item.text}](${href})` : item.text);
        } else if (item.tag === "at" && typeof item.user_name === "string") {
          lineParts.push(`@${item.user_name}`);
        } else if (item.tag === "code_block" && typeof item.text === "string") {
          const lang = typeof item.language === "string" ? item.language : "";
          lineParts.push(`\n\`\`\`${lang}\n${item.text}\n\`\`\`\n`);
        } else if (
          item.tag === "img" &&
          typeof item.image_key === "string" &&
          item.image_key.trim() !== ""
        ) {
          attachments.push({ kind: "image", fileKey: item.image_key.trim() });
        }
      }
      const joined = lineParts.join("").trim();
      if (joined !== "") parts.push(joined);
    }
  }
  return { text: parts.join("\n").trim(), attachments };
}

export function buildMarkdownCardV2(
  markdown: string,
  options?: {
    readonly headerTitle?: string;
    readonly headerTemplate?: "blue" | "green" | "orange" | "red" | "grey";
    readonly footerNote?: string;
  },
): Record<string, unknown> {
  const elements: Array<Record<string, unknown>> = [
    {
      tag: "markdown",
      content: markdown.trim() === "" ? "…" : markdown,
    },
  ];
  if (options?.footerNote) {
    elements.push({
      tag: "markdown",
      content: `<font color="grey">${options.footerNote}</font>`,
    });
  }
  return {
    schema: "2.0",
    config: {
      wide_screen_mode: true,
      update_multi: true,
    },
    ...(options?.headerTitle
      ? {
          header: {
            title: { tag: "plain_text", content: options.headerTitle },
            template: options.headerTemplate ?? "blue",
          },
        }
      : {}),
    body: {
      elements,
    },
  };
}

export function cardRequestBytes(card: unknown): number {
  return Buffer.byteLength(JSON.stringify({ content: JSON.stringify(card) }), "utf8");
}

export function countMarkdownTables(markdown: string): number {
  const lines = markdown.split("\n");
  let inFence = false;
  let count = 0;
  let inTable = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      inTable = false;
      continue;
    }
    if (inFence) continue;
    const next = lines[i + 1] ?? "";
    if (!inTable && line.includes("|") && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(next)) {
      count++;
      inTable = true;
    } else if (inTable && !line.includes("|")) {
      inTable = false;
    }
  }
  return count;
}

function fitsSingleCard(markdown: string, footerNote?: string): boolean {
  const card = buildMarkdownCardV2(markdown, footerNote ? { footerNote } : undefined);
  return (
    cardRequestBytes(card) <= FEISHU_CARD_MAX_BYTES &&
    countMarkdownTables(markdown) <= FEISHU_CARD_MAX_TABLES
  );
}

/**
 * Splits long markdown into Feishu-safe chunks without breaking fenced code blocks
 * or exceeding the 30 KB / 4-table card limits.
 */
export function splitMarkdownForCards(markdown: string): ReadonlyArray<string> {
  const trimmed = markdown.trim();
  if (trimmed === "" || fitsSingleCard(trimmed)) return [trimmed || "…"];

  const blocks = splitIntoAtomicBlocks(trimmed);
  const chunks: Array<string> = [];
  let current = "";

  const pushCurrent = () => {
    if (current.trim() !== "") chunks.push(current.trim());
    current = "";
  };

  for (const block of blocks) {
    const candidate = current === "" ? block : `${current}\n\n${block}`;
    if (fitsSingleCard(candidate, "99/99")) {
      current = candidate;
      continue;
    }
    if (current !== "") {
      pushCurrent();
      if (fitsSingleCard(block, "99/99")) {
        current = block;
        continue;
      }
    }
    // Single block itself exceeds limit: split by lines.
    for (const piece of splitOversizedBlock(block)) {
      if (current === "") {
        current = piece;
      } else if (fitsSingleCard(`${current}\n${piece}`, "99/99")) {
        current = `${current}\n${piece}`;
      } else {
        pushCurrent();
        current = piece;
      }
    }
  }
  pushCurrent();
  return chunks.length > 0 ? chunks : ["…"];
}

function splitIntoAtomicBlocks(markdown: string): ReadonlyArray<string> {
  const lines = markdown.split("\n");
  const blocks: Array<string> = [];
  let buffer: Array<string> = [];
  let inFence = false;

  const flush = () => {
    const joined = buffer.join("\n").trim();
    if (joined !== "") blocks.push(joined);
    buffer = [];
  };

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      if (!inFence && buffer.length > 0) flush();
      buffer.push(line);
      inFence = !inFence;
      if (!inFence) flush();
      continue;
    }
    if (!inFence && line.trim() === "") {
      flush();
      continue;
    }
    buffer.push(line);
  }
  flush();
  return blocks;
}

function splitOversizedBlock(block: string): ReadonlyArray<string> {
  const lines = block.split("\n");
  const pieces: Array<string> = [];
  let current = "";
  for (const line of lines) {
    const candidate = current === "" ? line : `${current}\n${line}`;
    if (fitsSingleCard(candidate, "99/99")) {
      current = candidate;
    } else {
      if (current !== "") pieces.push(current);
      if (fitsSingleCard(line, "99/99")) {
        current = line;
      } else {
        // Extremely long single line: hard slice by UTF-8 safe character chunks.
        let rest = line;
        while (rest.length > 0) {
          let take = Math.min(rest.length, 4000);
          while (take > 200 && !fitsSingleCard(rest.slice(0, take), "99/99")) {
            take = Math.floor(take / 2);
          }
          pieces.push(rest.slice(0, take));
          rest = rest.slice(take);
        }
        current = "";
      }
    }
  }
  if (current !== "") pieces.push(current);
  return pieces;
}

function formatStepSummary(trail: ReadonlyArray<BotWorkStep>, tookMs?: number): string {
  const secs = tookMs !== undefined ? `${Math.max(1, Math.round(tookMs / 1000))}s` : "";
  const suffix = secs ? ` · ${secs}` : "";
  return `过程记录 · ${trail.length} 项${suffix}`;
}

export function buildWorkingCard(
  message: BotMessage,
  assistantName: string,
): Record<string, unknown> {
  const card = message.card;
  const statusLine = card?.statusText?.trim() || "正在思考…";
  const notes = card?.notes ?? [];
  const sections: Array<string> = [`**${assistantName}** · ${statusLine}`];
  if (notes.length > 0) {
    sections.push(
      notes
        .slice(-3)
        .map((note) => `> ${note}`)
        .join("\n"),
    );
  }
  const body = message.text.trim();
  if (body !== "") {
    if (fitsSingleCard(`${sections.join("\n\n")}\n\n${body}`)) {
      sections.push(body);
    } else {
      const preview = body.slice(0, 6000);
      sections.push(`${preview}\n\n*（内容较长，完成后将分条完整发送…）*`);
    }
  }
  return buildMarkdownCardV2(sections.join("\n\n"));
}

/** For a working card whose message left the log without a final text, so it stops saying it thinks. */
export function buildSettledCard(
  message: BotMessage,
  assistantName: string,
): Record<string, unknown> {
  return buildWorkingCard(
    {
      ...message,
      ...(message.card === undefined ? {} : { card: { ...message.card, statusText: "已结束" } }),
    },
    assistantName,
  );
}

export function buildFinalCards(
  message: BotMessage,
  assistantName: string,
): ReadonlyArray<Record<string, unknown>> {
  const card = message.card;
  const body = message.text.trim() || (card?.state === "failed" ? "这一轮未能完成。" : "已完成。");
  const prefixParts: Array<string> = [];
  if (card?.kind === "task-report") {
    prefixParts.push(`**📋 任务汇报${card.title ? `：${card.title}` : ""}**`);
  } else if (card?.kind === "task") {
    prefixParts.push(`**📌 已派发任务${card.title ? `：${card.title}` : ""}**`);
  }
  if (card?.trail && card.trail.length > 0) {
    prefixParts.push(`*${formatStepSummary(card.trail, card.tookMs)}*`);
  }
  const fullMarkdown = prefixParts.length > 0 ? `${prefixParts.join("\n")}\n\n${body}` : body;
  const chunks = splitMarkdownForCards(fullMarkdown);
  const headerTemplate = card?.state === "failed" ? "red" : undefined;

  return chunks.map((chunk, index) => {
    const footerNote =
      chunks.length > 1 ? `${assistantName} · ${index + 1}/${chunks.length}` : undefined;
    return buildMarkdownCardV2(chunk, {
      ...(headerTemplate ? { headerTitle: `${assistantName} · 执行异常`, headerTemplate } : {}),
      ...(footerNote ? { footerNote } : {}),
    });
  });
}

/**
 * Choice cards stay on the v1 schema: v2 cards reject interactive elements on the
 * long connection (230099 / 200861), so buttons only work inside v1 `action` modules.
 */
export function buildChoiceCard(
  choice: BotChoiceCard,
  assistantName: string,
  actionMeta?: { readonly channelId: string; readonly seq: number },
): Record<string, unknown> {
  const lines: Array<string> = [`**${choice.title}**`, ""];
  choice.options.forEach((option, index) => {
    const rec = option.recommended ? "（推荐）" : "";
    const desc = option.desc ? `：${option.desc}` : "";
    lines.push(`${index + 1}. **${option.label}**${rec}${desc}`);
  });
  lines.push("", "点击下方按钮，或直接回复数字编号（例如 1）。");

  const elements: Array<Record<string, unknown>> = [
    { tag: "div", text: { tag: "lark_md", content: lines.join("\n") } },
  ];

  if (actionMeta !== undefined && choice.options.length > 0) {
    const buttons = choice.options.map((option) => ({
      tag: "button",
      text: {
        tag: "plain_text",
        content: option.recommended ? `${option.label}（推荐）` : option.label,
      },
      type: option.recommended ? "primary" : "default",
      width: "fill",
      value: {
        kind: FEISHU_CARD_ACTION_KIND,
        channelId: actionMeta.channelId,
        seq: actionMeta.seq,
        answer: option.value ?? option.label,
      },
    }));
    for (let start = 0; start < buttons.length; start += FEISHU_ACTION_MAX_BUTTONS) {
      elements.push({
        tag: "action",
        layout: "flow",
        actions: buttons.slice(start, start + FEISHU_ACTION_MAX_BUTTONS),
      });
    }
  }

  return {
    config: CARD_SHARED_CONFIG,
    header: {
      title: { tag: "plain_text", content: `${assistantName} · 需要你确认` },
      template: "orange",
    },
    elements,
  };
}

export function buildAnsweredChoiceCard(
  choice: BotChoiceCard,
  assistantName: string,
  answer: string,
): Record<string, unknown> {
  const matched = choice.options.find((opt) => opt.label === answer || opt.value === answer);
  const label = matched?.label ?? answer;
  return {
    config: CARD_SHARED_CONFIG,
    header: {
      title: { tag: "plain_text", content: `${assistantName} · 已确认` },
      template: "green",
    },
    elements: [
      {
        tag: "div",
        text: { tag: "lark_md", content: `**${choice.title}**\n\n已确认：**${label}**` },
      },
    ],
  };
}

export interface ParsedFeishuCardAction {
  readonly senderOpenId: string;
  readonly messageId: string;
  readonly chatId: string;
  readonly channelId: string;
  readonly seq: number;
  readonly answer: string;
}

/** Parses Feishu `card.action.trigger` (both v2 `context.*` and legacy v1 shapes). */
export function parseFeishuCardAction(raw: unknown): ParsedFeishuCardAction | null {
  if (typeof raw !== "object" || raw === null) return null;
  const data = raw as {
    readonly operator?: { readonly open_id?: unknown };
    readonly open_message_id?: unknown;
    readonly open_chat_id?: unknown;
    readonly context?: {
      readonly open_message_id?: unknown;
      readonly open_chat_id?: unknown;
    };
    readonly action?: { readonly value?: unknown };
  };

  const senderOpenId = typeof data.operator?.open_id === "string" ? data.operator.open_id : "";
  const messageId =
    typeof data.context?.open_message_id === "string"
      ? data.context.open_message_id
      : typeof data.open_message_id === "string"
        ? data.open_message_id
        : "";
  const chatId =
    typeof data.context?.open_chat_id === "string"
      ? data.context.open_chat_id
      : typeof data.open_chat_id === "string"
        ? data.open_chat_id
        : "";
  if (!senderOpenId || !messageId || !chatId) return null;

  const value = data.action?.value;
  if (typeof value !== "object" || value === null) return null;
  const rec = value as Record<string, unknown>;
  if (rec.kind !== FEISHU_CARD_ACTION_KIND) return null;
  if (typeof rec.channelId !== "string" || typeof rec.answer !== "string") return null;
  const seq = typeof rec.seq === "number" ? rec.seq : Number(rec.seq);
  if (!Number.isFinite(seq)) return null;

  return {
    senderOpenId,
    messageId,
    chatId,
    channelId: rec.channelId,
    seq,
    answer: rec.answer,
  };
}

export interface OutboundAttachment {
  readonly kind: "image" | "file";
  readonly absPath: string;
  readonly displayName: string;
}

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"]);
/**
 * Non-image files worth sending as attachments. Source, config and notes stay links in the
 * card: assistants link those whenever they edit them, and the person did not ask for the file.
 */
const ATTACHMENT_FILE_EXTENSIONS = new Set([
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".ppt",
  ".pptx",
  ".csv",
  ".zip",
  ".tar",
  ".gz",
  ".tgz",
  ".7z",
  ".rar",
  ".mp4",
  ".mov",
  ".mp3",
  ".wav",
  ".m4a",
]);
const LOCAL_LINK_SOURCE = /(!?)\[([^\]]*)\]\(((?:file:\/\/)?\/[^)\s]+)\)/g;

/** Local image and document links in a reply, in order and deduped by path. */
export function extractOutboundAttachments(markdown: string): ReadonlyArray<OutboundAttachment> {
  const seen = new Set<string>();
  const attachments: Array<OutboundAttachment> = [];
  for (const match of markdown.matchAll(LOCAL_LINK_SOURCE)) {
    const label = (match[2] ?? "").trim();
    const absPath = localLinkPath(match[3] ?? "");
    if (absPath === null || seen.has(absPath)) continue;

    const baseName = baseNameOf(absPath);
    const extension = extensionOf(baseName);
    const kind = IMAGE_EXTENSIONS.has(extension)
      ? "image"
      : ATTACHMENT_FILE_EXTENSIONS.has(extension)
        ? "file"
        : null;
    if (kind === null) continue;
    seen.add(absPath);
    attachments.push({
      kind,
      absPath,
      displayName: label.includes("/") || !label.endsWith(extension) ? baseName : label,
    });
  }
  return attachments;
}

/** Replaces the links of attachments sent as separate messages with their visible label. */
export function stripAttachmentLinks(
  markdown: string,
  attachments: ReadonlyArray<OutboundAttachment>,
): string {
  if (attachments.length === 0) return markdown;
  const sent = new Set(attachments.map((attachment) => attachment.absPath));
  return markdown.replace(
    LOCAL_LINK_SOURCE,
    (whole: string, _bang: string, label: string, target: string) => {
      const absPath = localLinkPath(target);
      if (absPath === null || !sent.has(absPath)) return whole;
      return label.trim() || baseNameOf(absPath);
    },
  );
}

/** Appended to the person's message so the assistant can open what they sent from Feishu. */
export function formatInboundAttachments(
  files: ReadonlyArray<{
    readonly kind: "image" | "file";
    readonly absPath: string;
    readonly fileName: string;
  }>,
  failedCount: number,
): string {
  const lines: Array<string> = files.map((file) =>
    file.kind === "image"
      ? `- 图片：${file.absPath}`
      : `- 文件（${file.fileName}）：${file.absPath}`,
  );
  if (failedCount > 0) lines.push(`- 另有 ${failedCount} 个附件下载失败`);
  const header =
    files.length > 0
      ? "[飞书附件 · 已保存到本机，可直接读取或查看]"
      : "[飞书附件 · 下载失败，没能读取，请告诉对方重发或换个方式提供]";
  lines.unshift(header);
  return lines.join("\n");
}

function localLinkPath(target: string): string | null {
  const withoutScheme = target.startsWith("file://") ? target.slice(7) : target;
  const withoutHash = withoutScheme.split("#")[0] ?? withoutScheme;
  let absPath: string;
  try {
    absPath = decodeURIComponent(withoutHash);
  } catch {
    absPath = withoutHash;
  }
  return absPath.startsWith("/") ? absPath : null;
}

function baseNameOf(absPath: string): string {
  return absPath.slice(absPath.lastIndexOf("/") + 1) || "file";
}

function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot >= 0 ? fileName.slice(dot).toLowerCase() : "";
}

/** Matches a user's plain-text reply ("1", "2", or exact option label) to an open choice card. */
export function matchChoiceReply(text: string, choice: BotChoiceCard): string | null {
  const trimmed = text.trim();
  if (/^\d+$/.test(trimmed)) {
    const index = Number.parseInt(trimmed, 10) - 1;
    const option = choice.options[index];
    if (option !== undefined) return option.value ?? option.label;
  }
  const exact = choice.options.find(
    (option) =>
      option.label.trim().toLowerCase() === trimmed.toLowerCase() ||
      option.value?.trim().toLowerCase() === trimmed.toLowerCase(),
  );
  return exact ? (exact.value ?? exact.label) : null;
}
