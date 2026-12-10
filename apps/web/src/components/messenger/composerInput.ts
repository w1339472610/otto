import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@t3tools/contracts";

import type { ComposerFileAttachment, ComposerImageAttachment } from "~/composerDraftStore";
import {
  classifyComposerAttachmentFile,
  composerFileAttachmentMimeType,
  normalizeComposerImageFileMimeType,
} from "~/components/chat/composerAttachmentFiles";
import { formatBytes } from "~/lib/formatBytes";
import { prepareImageForAttachment } from "~/lib/imageCompression";
import { randomUUID } from "~/lib/utils";

/** `text` with `insertion` where its `start`..`end` selection was, and where the caret lands after. */
export function insertAtCaret(
  text: string,
  start: number,
  end: number,
  insertion: string,
): { readonly text: string; readonly caret: number } {
  return {
    text: `${text.slice(0, start)}${insertion}${text.slice(end)}`,
    caret: start + insertion.length,
  };
}

export interface SortedAttachmentFiles {
  readonly images: File[];
  readonly files: File[];
  /** Why the last file that could not be taken was left out; null when all were. */
  readonly problem: string | null;
}

/** Sorts what someone picked, pasted or dropped into the images and the other files the input can take. */
export function sortAttachmentFiles(
  files: ReadonlyArray<File>,
  options: { readonly taken: number; readonly fileStagingLimit: number | null },
): SortedAttachmentFiles {
  const images: File[] = [];
  const other: File[] = [];
  let taken = options.taken;
  let problem: string | null = null;
  for (const file of files) {
    const kind = classifyComposerAttachmentFile(file);
    const name = file.name || "image";
    if (kind === "image" && file.size === 0) {
      problem = `「${name}」读不出来，不是一张能打开的图片。`;
    } else if (taken >= PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      problem = `一条消息最多带 ${PROVIDER_SEND_TURN_MAX_ATTACHMENTS} 个附件。`;
    } else if (kind === "unsupported-image") {
      problem = `「${name}」不是支持的图片格式，请用 GIF、HEIC、HEIF、JPEG、PNG 或 WebP。`;
    } else if (kind === "image") {
      images.push(normalizeComposerImageFileMimeType(file));
      taken += 1;
    } else if (options.fileStagingLimit === null) {
      problem = "这个服务不支持传文件。";
    } else if (file.size <= 0) {
      problem = `「${name}」是空的，读不出来。`;
    } else if (file.size > options.fileStagingLimit) {
      problem = `「${name}」太大了，最多 ${formatBytes(options.fileStagingLimit)}。`;
    } else {
      other.push(file);
      taken += 1;
    }
  }
  return { images, files: other, problem };
}

/** An other file as the input holds it, ready to upload. */
export function toFileAttachment(file: File): ComposerFileAttachment {
  const mimeType = composerFileAttachmentMimeType(file);
  const typed = file.type === mimeType ? file : new File([file], file.name, { type: mimeType });
  return {
    type: "file",
    id: randomUUID(),
    name: typed.name || "file",
    mimeType,
    sizeBytes: typed.size,
    file: typed,
  };
}

/** Compresses picked images to what a message may carry, and gives each a preview. */
export async function prepareImages(
  files: ReadonlyArray<File>,
): Promise<{ readonly images: ComposerImageAttachment[]; readonly problem: string | null }> {
  const images: ComposerImageAttachment[] = [];
  let problem: string | null = null;
  for (const file of files) {
    const result = await prepareImageForAttachment(file, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES).catch(
      () => ({ ok: false as const, reason: "unreadable" as const }),
    );
    if (!result.ok) {
      problem =
        result.reason === "unreadable"
          ? `「${file.name}」读不出来，不是一张能打开的图片。`
          : `「${file.name}」压缩后还是太大，发不了。`;
      continue;
    }
    images.push({
      type: "image",
      id: randomUUID(),
      name: result.file.name || "image",
      mimeType: result.file.type,
      sizeBytes: result.file.size,
      previewUrl: URL.createObjectURL(result.file),
      file: result.file,
    });
  }
  return { images, problem };
}
