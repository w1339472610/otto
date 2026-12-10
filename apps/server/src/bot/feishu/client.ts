// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off -- wraps @larksuiteoapi/node-sdk callback timers and Node file streams outside Effect
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type * as NodeStream from "node:stream";
import * as Lark from "@larksuiteoapi/node-sdk";
import type { BotFeishuConnectionStatus, BotFeishuService } from "@t3tools/contracts";

import {
  type FeishuAttachmentRef,
  type ParsedFeishuCardAction,
  parseFeishuCardAction,
  parseIncomingFeishuContent,
} from "./cards.ts";

const FEISHU_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const FEISHU_FILE_MAX_BYTES = 30 * 1024 * 1024;

const FEISHU_WS_PING_TIMEOUT_SECONDS = 30;
const CONFLICT_READY_TIMEOUT_MS = 8_000;
const CONFLICT_RECONNECT_THRESHOLD = 2;
const INBOUND_DEDUPE_TTL_MS = 10 * 60_000;
const INBOUND_DEDUPE_MAX_ENTRIES = 1_000;
const RETRY_BASE_MS = 1_500;
const RETRY_MAX_MS = 30_000;

export interface FeishuCredentials {
  readonly service: BotFeishuService;
  readonly appId: string;
  readonly appSecret: string;
}

export interface FeishuInboundMessage {
  readonly appId: string;
  readonly messageId: string;
  readonly chatId: string;
  readonly senderOpenId: string;
  readonly text: string;
  readonly attachments: ReadonlyArray<FeishuAttachmentRef>;
  readonly unsupportedLabel: string | null;
}

export interface DownloadedFeishuAttachment {
  readonly kind: "image" | "file";
  readonly absPath: string;
  readonly fileName: string;
}

export interface FeishuClientCallbacks {
  readonly getOwnerOpenId: () => string | null;
  readonly onOwnerClaimed: (openId: string) => void;
  readonly onStatusChange: (status: BotFeishuConnectionStatus, error?: string) => void;
  readonly onInboundMessage: (message: FeishuInboundMessage) => void;
  readonly onCardAction?: (action: ParsedFeishuCardAction) => void;
  readonly log?: {
    readonly info: (message: string) => void;
    readonly warn: (message: string) => void;
    readonly error: (message: string) => void;
  };
}

interface RawFeishuMessageEvent {
  readonly sender?: { readonly sender_id?: { readonly open_id?: string } };
  readonly message?: {
    readonly message_id?: string;
    readonly chat_id?: string;
    readonly chat_type?: string;
    readonly message_type?: string;
    readonly content?: string;
  };
}

function isConflictSignal(message: string): boolean {
  const lower = message.toLowerCase();
  return lower.includes("1000040350") || lower.includes("exceed_conn_limit");
}

function isAuthFailureSignal(message: string): boolean {
  const lower = message.toLowerCase();
  return /code\s*[=:]\s*514\b/.test(lower) || lower.includes("auth_failed");
}

function isRetryableSignal(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("system busy") ||
    /code\s*[=:]\s*1\b/.test(lower) ||
    /code\s*[=:]\s*403\b/.test(lower) ||
    lower.includes("socket") ||
    lower.includes("network") ||
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("unable to connect")
  );
}

/** Feishu answers 200 with a non-zero business code on rejection, and the SDK does not throw for it. */
function businessRejectReason(
  response:
    | { readonly code?: number | undefined; readonly msg?: string | undefined }
    | null
    | undefined,
): string | null {
  if (!response || response.code === undefined || response.code === 0) return null;
  return `${response.msg || "feishu rejected the request"} (code=${response.code})`;
}

/**
 * Heuristic detector for "this App ID is already connected on another device":
 * if `onReady` does not fire within `readyTimeoutMs` and we saw >= `reconnectThreshold`
 * reconnect attempts, classify as `conflict`.
 */
export class FeishuConflictDetector {
  private reconnectCount = 0;
  private resolved = false;
  private verdict: "connected" | "conflict" | "error" | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly onResolved: (kind: "connected" | "conflict" | "error", message?: string) => void;

  constructor(
    onResolved: (kind: "connected" | "conflict" | "error", message?: string) => void,
    options?: { readonly readyTimeoutMs?: number; readonly reconnectThreshold?: number },
  ) {
    this.onResolved = onResolved;
    const timeoutMs = options?.readyTimeoutMs ?? CONFLICT_READY_TIMEOUT_MS;
    const threshold = options?.reconnectThreshold ?? CONFLICT_RECONNECT_THRESHOLD;
    this.timer = setTimeout(() => {
      if (this.resolved) return;
      if (this.reconnectCount >= threshold) {
        this.resolve("conflict", "该飞书应用已在其他设备连接");
      } else {
        this.resolve("error", "连接飞书超时，请检查 App ID / App Secret 及长连接配置");
      }
    }, timeoutMs);
  }

  markReady(): void {
    this.resolve("connected");
  }

  markReconnecting(): void {
    if (!this.resolved) this.reconnectCount += 1;
  }

  markConflict(message?: string): void {
    this.resolve("conflict", message ?? "该飞书应用已在其他设备连接");
  }

  markError(message: string): void {
    this.resolve("error", message);
  }

  getVerdict(): "connected" | "conflict" | "error" | null {
    return this.verdict;
  }

  dispose(): void {
    this.resolved = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private resolve(kind: "connected" | "conflict" | "error", message?: string): void {
    if (this.resolved) return;
    this.resolved = true;
    this.verdict = kind;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.onResolved(kind, message);
  }
}

export class FeishuDirectClient {
  private wsClient: Lark.WSClient | null = null;
  private restClient: Lark.Client | null = null;
  private detector: FeishuConflictDetector | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryAttempt = 0;
  private generation = 0;
  private activeAppId: string | null = null;
  private currentStatus: BotFeishuConnectionStatus = "idle";
  private readonly seenMessages = new Map<string, number>();
  private readonly callbacks: FeishuClientCallbacks;

  constructor(callbacks: FeishuClientCallbacks) {
    this.callbacks = callbacks;
  }

  getStatus(): BotFeishuConnectionStatus {
    return this.currentStatus;
  }

  /** Starts a fresh WebSocket + REST client for the given credentials. */
  start(creds: FeishuCredentials): void {
    this.stop({ keepStatus: true });

    const gen = ++this.generation;
    this.activeAppId = creds.appId;
    this.retryAttempt = 0;
    this.setStatus("connecting");

    const domain = creds.service === "lark" ? Lark.Domain.Lark : Lark.Domain.Feishu;
    this.restClient = new Lark.Client({
      appId: creds.appId,
      appSecret: creds.appSecret,
      domain,
    });

    const detector = new FeishuConflictDetector((kind, message) => {
      if (!this.isCurrent(gen, creds.appId)) return;
      if (kind === "connected") {
        this.retryAttempt = 0;
        this.setStatus("connected");
      } else if (kind === "conflict") {
        this.setStatus("conflict", message);
        this.stop({ keepStatus: true });
      } else {
        this.setStatus("error", message);
      }
    });
    this.detector = detector;

    const handleReady = () => {
      if (!this.isCurrent(gen, creds.appId)) return;
      detector.markReady();
      if (detector.getVerdict() !== "conflict" && this.currentStatus !== "connected") {
        this.retryAttempt = 0;
        this.setStatus("connected");
      }
    };

    const handleReconnecting = () => {
      if (!this.isCurrent(gen, creds.appId)) return;
      detector.markReconnecting();
      if (
        detector.getVerdict() !== "conflict" &&
        (this.currentStatus === "connected" || this.currentStatus === "error")
      ) {
        this.setStatus("reconnecting");
      }
    };

    const handleError = (rawError: string) => {
      if (!this.isCurrent(gen, creds.appId)) return;
      if (isConflictSignal(rawError)) {
        detector.markConflict("该飞书应用已在其他设备连接");
        if (this.currentStatus !== "conflict") {
          this.setStatus("conflict", "该飞书应用已在其他设备连接");
          this.stop({ keepStatus: true });
        }
        return;
      }
      const message = isAuthFailureSignal(rawError)
        ? "飞书鉴权失败，请检查 App ID 和 App Secret"
        : rawError;
      detector.markError(message);
      this.setStatus("error", message);
      if (!isAuthFailureSignal(rawError) && isRetryableSignal(rawError)) {
        this.scheduleRetry(gen, creds);
      }
    };

    const sdkLogger = {
      trace: () => {},
      debug: () => {},
      info: (...args: unknown[]) => {
        const msg = args
          .map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg)))
          .join(" ");
        if (!this.isCurrent(gen, creds.appId)) return;
        if (msg.includes("ws client ready")) {
          handleReady();
        } else if (msg.includes("reconnect success")) {
          handleReady();
        } else if (msg.includes("reconnect")) {
          handleReconnecting();
        } else if (msg.includes("unable to connect to the server")) {
          handleError("无法连接到飞书服务器");
        }
      },
      warn: (...args: unknown[]) => {
        const msg = args
          .map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg)))
          .join(" ");
        this.callbacks.log?.warn(`[feishu] ${msg}`);
      },
      error: (...args: unknown[]) => {
        const msg = args
          .map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg)))
          .join(" ");
        this.callbacks.log?.error(`[feishu] ${msg}`);
        if (!this.isCurrent(gen, creds.appId)) return;
        if (isConflictSignal(msg) || isAuthFailureSignal(msg)) {
          handleError(msg);
        }
      },
    };

    const wsClient = new Lark.WSClient({
      appId: creds.appId,
      appSecret: creds.appSecret,
      domain,
      loggerLevel: Lark.LoggerLevel.info,
      autoReconnect: true,
      logger: sdkLogger,
      wsConfig: {
        pingTimeout: FEISHU_WS_PING_TIMEOUT_SECONDS,
      },
    } as ConstructorParameters<typeof Lark.WSClient>[0]);
    this.wsClient = wsClient;

    const eventDispatcher = new Lark.EventDispatcher({}).register({
      "im.message.receive_v1": async (data: unknown) => {
        if (!this.isCurrent(gen, creds.appId)) return;
        this.handleRawMessage(creds.appId, data as RawFeishuMessageEvent);
      },
      "card.action.trigger": (data: unknown) => this.handleRawCardAction(gen, creds.appId, data),
      "card.action.trigger_v1": (data: unknown) => this.handleRawCardAction(gen, creds.appId, data),
    });

    try {
      void Promise.resolve(wsClient.start({ eventDispatcher })).catch((err: unknown) => {
        handleError(err instanceof Error ? err.message : String(err));
      });
    } catch (err) {
      handleError(err instanceof Error ? err.message : String(err));
    }
  }

  stop(options?: { readonly keepStatus?: boolean }): void {
    this.generation += 1;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.detector) {
      this.detector.dispose();
      this.detector = null;
    }
    if (this.wsClient) {
      try {
        this.wsClient.close({ force: true });
      } catch (err) {
        this.callbacks.log?.warn(
          `[feishu] close ws client failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      this.wsClient = null;
    }
    this.restClient = null;
    this.activeAppId = null;
    if (!options?.keepStatus) {
      this.setStatus("idle");
    }
  }

  async sendText(openId: string, text: string): Promise<string | null> {
    const client = this.restClient;
    if (!client) return null;
    const response = await client.im.message.create({
      params: { receive_id_type: "open_id" },
      data: {
        receive_id: openId,
        msg_type: "text",
        content: JSON.stringify({ text }),
      },
    });
    const rejected = businessRejectReason(response);
    if (rejected) {
      this.callbacks.log?.warn(`[feishu] sendText rejected: ${rejected}`);
      return null;
    }
    return response?.data?.message_id ?? null;
  }

  async sendCard(openId: string, card: Record<string, unknown>): Promise<string | null> {
    const client = this.restClient;
    if (!client) return null;
    const response = await client.im.message.create({
      params: { receive_id_type: "open_id" },
      data: {
        receive_id: openId,
        msg_type: "interactive",
        content: JSON.stringify(card),
      },
    });
    const rejected = businessRejectReason(response);
    if (rejected) {
      this.callbacks.log?.warn(`[feishu] sendCard rejected: ${rejected}`);
      return null;
    }
    return response?.data?.message_id ?? null;
  }

  async patchCard(messageId: string, card: Record<string, unknown>): Promise<void> {
    const client = this.restClient;
    if (!client) return;
    const response = await client.im.message.patch({
      path: { message_id: messageId },
      data: {
        content: JSON.stringify(card),
      },
    });
    const rejected = businessRejectReason(response);
    if (rejected) throw new Error(`patchCard rejected: ${rejected}`);
  }

  async downloadMessageResource(
    messageId: string,
    ref: FeishuAttachmentRef,
    destDir: string,
  ): Promise<DownloadedFeishuAttachment | null> {
    const client = this.restClient;
    if (!client) return null;
    try {
      await NodeFSP.mkdir(destDir, { recursive: true });
      const res = (await client.im.v1.messageResource.get({
        path: { message_id: messageId, file_key: ref.fileKey },
        params: { type: ref.kind === "image" ? "image" : "file" },
      })) as {
        readonly getReadableStream?: () => NodeStream.Readable;
        readonly writeFile?: (filePath: string) => Promise<void>;
        readonly headers?: Record<string, string | undefined>;
      };

      const rawName =
        ref.kind === "file"
          ? ref.fileName
          : `image_${ref.fileKey.slice(-12)}.${extFromMime(res.headers?.["content-type"])}`;
      const safeName = sanitizeFileName(rawName);
      const uniqueName = `${Date.now()}_${safeName}`;
      const absPath = NodePath.join(destDir, uniqueName);

      if (typeof res.getReadableStream === "function") {
        const stream = res.getReadableStream();
        const chunks: Array<Buffer> = [];
        let total = 0;
        for await (const chunk of stream) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
          total += buf.byteLength;
          if (total > FEISHU_FILE_MAX_BYTES) return null;
          chunks.push(buf);
        }
        await NodeFSP.writeFile(absPath, Buffer.concat(chunks));
      } else if (typeof res.writeFile === "function") {
        await res.writeFile(absPath);
        const stat = await NodeFSP.stat(absPath);
        if (stat.size > FEISHU_FILE_MAX_BYTES) {
          await NodeFSP.rm(absPath, { force: true }).catch(() => undefined);
          return null;
        }
      } else {
        return null;
      }

      return { kind: ref.kind, absPath, fileName: safeName };
    } catch (err) {
      this.callbacks.log?.warn(
        `[feishu] downloadMessageResource failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }

  async sendImageFile(openId: string, absPath: string): Promise<string | null> {
    const client = this.restClient;
    if (!client) return null;
    try {
      const stat = await NodeFSP.stat(absPath);
      if (!stat.isFile() || stat.size === 0 || stat.size > FEISHU_IMAGE_MAX_BYTES) return null;
      const uploaded = (await client.im.v1.image.create({
        data: {
          image_type: "message",
          image: NodeFS.createReadStream(absPath),
        },
      })) as { readonly image_key?: string } | null;
      const imageKey = uploaded?.image_key;
      if (!imageKey) return null;
      const sent = await client.im.message.create({
        params: { receive_id_type: "open_id" },
        data: {
          receive_id: openId,
          msg_type: "image",
          content: JSON.stringify({ image_key: imageKey }),
        },
      });
      return sent?.data?.message_id ?? null;
    } catch (err) {
      this.callbacks.log?.warn(
        `[feishu] sendImageFile failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }

  async sendFile(openId: string, absPath: string, displayName?: string): Promise<string | null> {
    const client = this.restClient;
    if (!client) return null;
    try {
      const stat = await NodeFSP.stat(absPath);
      if (!stat.isFile() || stat.size === 0 || stat.size > FEISHU_FILE_MAX_BYTES) return null;
      const fileName = sanitizeFileName(displayName || NodePath.basename(absPath));
      const uploaded = (await client.im.v1.file.create({
        data: {
          file_type: inferFeishuFileType(fileName),
          file_name: fileName,
          file: NodeFS.createReadStream(absPath),
        },
      })) as { readonly file_key?: string } | null;
      const fileKey = uploaded?.file_key;
      if (!fileKey) return null;
      const sent = await client.im.message.create({
        params: { receive_id_type: "open_id" },
        data: {
          receive_id: openId,
          msg_type: "file",
          content: JSON.stringify({ file_key: fileKey }),
        },
      });
      return sent?.data?.message_id ?? null;
    } catch (err) {
      this.callbacks.log?.warn(
        `[feishu] sendFile failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }

  private scheduleRetry(gen: number, creds: FeishuCredentials): void {
    if (this.retryTimer) return;
    const delayMs = Math.min(RETRY_BASE_MS * 2 ** this.retryAttempt, RETRY_MAX_MS);
    this.retryAttempt += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.isCurrent(gen, creds.appId)) return;
      this.setStatus("reconnecting");
      this.start(creds);
    }, delayMs);
  }

  private isCurrent(gen: number, appId: string): boolean {
    return this.generation === gen && this.activeAppId === appId;
  }

  private setStatus(status: BotFeishuConnectionStatus, error?: string): void {
    this.currentStatus = status;
    this.callbacks.onStatusChange(status, error);
  }

  /** Synchronous at-least-once dedupe preserved across reconnects. */
  claimMessageId(appId: string, messageId: string): boolean {
    const key = `${appId}:${messageId}`;
    const now = Date.now();
    const seenAt = this.seenMessages.get(key);
    if (seenAt !== undefined && now - seenAt < INBOUND_DEDUPE_TTL_MS) {
      return false;
    }
    this.seenMessages.delete(key);
    this.seenMessages.set(key, now);
    for (const [entryKey, ts] of this.seenMessages) {
      if (
        this.seenMessages.size <= INBOUND_DEDUPE_MAX_ENTRIES &&
        now - ts < INBOUND_DEDUPE_TTL_MS
      ) {
        break;
      }
      if (entryKey === key) continue;
      this.seenMessages.delete(entryKey);
    }
    return true;
  }

  private handleRawMessage(appId: string, data: RawFeishuMessageEvent): void {
    const msg = data.message;
    const senderOpenId = data.sender?.sender_id?.open_id;
    const messageId = msg?.message_id;
    const chatId = msg?.chat_id;
    if (!msg || !senderOpenId || !messageId || !chatId) return;

    // Phase 1: private chat (p2p) only.
    if (msg.chat_type !== "p2p") return;

    if (!this.claimMessageId(appId, messageId)) return;

    const currentOwner = this.callbacks.getOwnerOpenId();
    if (currentOwner === null) {
      this.callbacks.onOwnerClaimed(senderOpenId);
      void this.sendText(senderOpenId, "已绑定为当前机器人主人，接下来可以直接在这里对话。").catch(
        () => undefined,
      );
    } else if (currentOwner !== senderOpenId) {
      return;
    }

    const parsed = parseIncomingFeishuContent(msg.message_type ?? "", msg.content ?? "");
    this.callbacks.onInboundMessage({
      appId,
      messageId,
      chatId,
      senderOpenId,
      text: parsed.text,
      attachments: parsed.attachments,
      unsupportedLabel: parsed.unsupportedLabel,
    });
  }

  private handleRawCardAction(gen: number, appId: string, raw: unknown): Record<string, unknown> {
    if (!this.isCurrent(gen, appId)) return {};
    const parsed = parseFeishuCardAction(raw);
    if (!parsed) return {};
    const owner = this.callbacks.getOwnerOpenId();
    if (!owner || parsed.senderOpenId !== owner) return {};
    setImmediate(() => {
      this.callbacks.onCardAction?.(parsed);
    });
    return {
      toast: {
        type: "success",
        content: "已收到选择",
      },
    };
  }
}

function sanitizeFileName(raw: string): string {
  const cleaned = raw
    .replace(/[/\\:\0<>|"?*]/g, "_")
    .trim()
    .slice(0, 120);
  return cleaned || "attachment";
}

function extFromMime(contentType: string | undefined): string {
  const lower = (contentType ?? "").toLowerCase();
  if (lower.includes("jpeg") || lower.includes("jpg")) return "jpg";
  if (lower.includes("gif")) return "gif";
  if (lower.includes("webp")) return "webp";
  return "png";
}

function inferFeishuFileType(
  fileName: string,
): "opus" | "mp4" | "pdf" | "doc" | "xls" | "ppt" | "stream" {
  const ext = NodePath.extname(fileName).toLowerCase();
  if (ext === ".opus") return "opus";
  if (ext === ".mp4") return "mp4";
  if (ext === ".pdf") return "pdf";
  if (ext === ".doc" || ext === ".docx") return "doc";
  if (ext === ".xls" || ext === ".xlsx") return "xls";
  if (ext === ".ppt" || ext === ".pptx") return "ppt";
  return "stream";
}
