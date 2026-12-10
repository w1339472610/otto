import {
  type BotMessage,
  type ChatAttachment,
  getProviderAttachmentLimitError,
} from "@t3tools/contracts";

import { attachmentIsPendingUpload } from "../orchestration-v2/AttachmentClaims.ts";

/** Why what someone attached cannot go to an assistant, or null when it can. */
export function postAttachmentProblem(attachments: ReadonlyArray<ChatAttachment>): string | null {
  // A pending upload is swept after a day; a copy another thread already claimed is not this one's to send.
  if (attachments.some((attachment) => !attachmentIsPendingUpload(attachment))) {
    return "附件不是刚上传的，请移除后重新添加。";
  }
  const limit = getProviderAttachmentLimitError(attachments);
  return limit === undefined ? null : `附件发不了：${limit}`;
}

/**
 * Everything a turn carries to the assistant: what the batch's messages hold, then what the
 * quoted one does, so a reply about an earlier picture reaches an assistant that has not seen it.
 */
export function turnAttachments(
  messages: ReadonlyArray<BotMessage>,
  quoted: BotMessage | undefined,
): ChatAttachment[] {
  const seen = new Set<string>();
  const attachments: ChatAttachment[] = [];
  for (const message of quoted === undefined ? messages : [...messages, quoted]) {
    for (const attachment of message.attachments ?? []) {
      if (seen.has(attachment.id)) continue;
      seen.add(attachment.id);
      attachments.push(attachment);
    }
  }
  return attachments;
}

/** The names of what a message carried, e.g. `a.png、b.pdf`; empty when it carried nothing. */
export function attachmentNames(message: Pick<BotMessage, "attachments">): string {
  return (message.attachments ?? []).map((attachment) => attachment.name).join("、");
}

/**
 * The thread's copy of each upload, by upload id. The thread answers with one attachment per one
 * sent, in the same order; when it does not, nothing is known and the map stays empty.
 */
export function attachmentClaimMap(
  sent: ReadonlyArray<ChatAttachment> | undefined,
  uploaded: ReadonlyArray<ChatAttachment>,
): ReadonlyMap<string, ChatAttachment> {
  const claims = new Map<string, ChatAttachment>();
  if (sent === undefined || sent.length !== uploaded.length) return claims;
  for (const [index, attachment] of uploaded.entries()) {
    const claimed = sent[index];
    if (claimed !== undefined && claimed.id !== attachment.id) claims.set(attachment.id, claimed);
  }
  return claims;
}

export function withClaimedAttachments(
  message: BotMessage,
  claims: ReadonlyMap<string, ChatAttachment>,
): BotMessage {
  let changed = false;
  const attachments = (message.attachments ?? []).map((attachment) => {
    const claimed = claims.get(attachment.id);
    if (claimed === undefined) return attachment;
    changed = true;
    return claimed;
  });
  return changed ? { ...message, attachments } : message;
}
