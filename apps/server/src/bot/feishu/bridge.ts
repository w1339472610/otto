// @effect-diagnostics globalTimers:off globalDate:off -- outbound Feishu card patch throttling runs on synchronous snapshot callbacks
import {
  type BotAssistantId,
  type BotCommand,
  BotError,
  type BotFeishuConnectionStatus,
  type BotFeishuRegistrationState,
  type BotFeishuService,
  type BotFeishuState,
  type BotMessage,
  type BotSnapshot,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { ServerSecretStore } from "../../auth/ServerSecretStore.ts";
import {
  type FeishuAttachmentRef,
  buildAnsweredChoiceCard,
  buildChoiceCard,
  buildFinalCards,
  buildSettledCard,
  buildWorkingCard,
  extractOutboundAttachments,
  formatInboundAttachments,
  matchChoiceReply,
  type ParsedFeishuCardAction,
  stripAttachmentLinks,
} from "./cards.ts";
import {
  type DownloadedFeishuAttachment,
  FeishuDirectClient,
  type FeishuInboundMessage,
} from "./client.ts";
import {
  type FeishuRegistrationBeginResult,
  type FeishuRegistrationClient,
  type FeishuRegistrationPollResult,
  type FeishuRegistrationSuccess,
  httpFeishuRegistration,
} from "./registration.ts";

const FEISHU_SECRET_KEY = "bot-feishu-app-secret";
const FEISHU_CLIENT_REF_PREFIX = "feishu:";
const DEFAULT_ASSISTANT_ID = "lead" as BotAssistantId;
const PATCH_THROTTLE_MS = 1500;
/** Keeps a reply that links a whole directory of images from flooding the chat. */
const MAX_OUTBOUND_ATTACHMENTS = 10;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const decodeUnknownJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));
const encodePrettyJson = (value: unknown): string => JSON.stringify(value, null, 2);

interface StoredFeishuConfig {
  readonly service: BotFeishuService;
  readonly appId: string;
  readonly ownerOpenId: string | null;
  readonly assistantId: BotAssistantId;
}

interface OutboundCardState {
  feishuMessageId: string | null;
  lastSentPayload: string;
  settledCard: Record<string, unknown>;
  lastPatchedAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  finalized: boolean;
  chain: Promise<void>;
}

interface ChoiceDelivery {
  readonly feishuMessageId: Promise<string | null>;
  answered: boolean;
}

export type FeishuTransport = Pick<
  FeishuDirectClient,
  | "start"
  | "stop"
  | "sendText"
  | "sendCard"
  | "patchCard"
  | "downloadMessageResource"
  | "sendImageFile"
  | "sendFile"
>;

export interface FeishuBridgeDeps {
  readonly baseDir: string;
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly platform: (typeof HostProcess.Platform)["Service"];
  readonly secretStore: ServerSecretStore["Service"] | undefined;
  readonly getSnapshot: () => Effect.Effect<BotSnapshot>;
  readonly runCommand: (command: BotCommand) => Effect.Effect<BotSnapshot, BotError>;
  readonly onStateChanged: () => void;
  readonly runFork: (effect: Effect.Effect<void>) => void;
  /** Test seam for injecting a fake transport client. */
  readonly createClient?: (
    callbacks: ConstructorParameters<typeof FeishuDirectClient>[0],
  ) => FeishuTransport;
  /** Test seam for the device-code registration endpoints. */
  readonly registration?: FeishuRegistrationClient;
}

export interface FeishuBridge {
  readonly loadAndAutoConnect: () => Effect.Effect<void>;
  readonly getState: () => BotFeishuState;
  readonly connect: (input: {
    readonly service: BotFeishuService;
    readonly appId: string;
    readonly appSecret: string;
    readonly assistantId?: BotAssistantId;
  }) => Effect.Effect<void, string>;
  readonly disconnect: () => Effect.Effect<void>;
  readonly reconnect: () => Effect.Effect<void, string>;
  readonly setAssistant: (assistantId: BotAssistantId) => Effect.Effect<void>;
  readonly startRegistration: (input: {
    readonly service: BotFeishuService;
    readonly assistantId?: BotAssistantId;
  }) => Effect.Effect<void, string>;
  readonly cancelRegistration: () => Effect.Effect<void>;
  readonly onBotSnapshot: (snapshot: BotSnapshot) => void;
  readonly notifyOwner: (text: string) => Effect.Effect<void>;
  readonly dispose: () => void;
}

export function dmChannelIdOf(assistantId: BotAssistantId): string {
  return `dm-${assistantId}`;
}

export function feishuClientRefOf(messageId: string): string {
  return `${FEISHU_CLIENT_REF_PREFIX}${messageId}`;
}

/**
 * Seqs of one channel that belong to conversations the person started from Feishu. A Feishu
 * message is the root and bot messages join through what they answer. A message sent elsewhere
 * starts its own conversation even when it quotes a Feishu one, so it never joins.
 */
export function feishuConversationSeqs(messages: ReadonlyArray<BotMessage>): ReadonlySet<number> {
  const seqs = new Set<number>();
  for (const message of [...messages].sort((left, right) => left.seq - right.seq)) {
    if (message.by === "user") {
      if (message.clientRef?.startsWith(FEISHU_CLIENT_REF_PREFIX) === true) seqs.add(message.seq);
      continue;
    }
    const answers = [message.replyTo, ...(message.replyToSeqs ?? [])];
    if (answers.some((seq) => seq !== undefined && seqs.has(seq))) seqs.add(message.seq);
  }
  return seqs;
}

function highWaterOf(snapshot: BotSnapshot, channelId: string): number {
  return snapshot.messages.reduce(
    (max, message) =>
      message.channelId === channelId && message.thread === undefined && message.seq > max
        ? message.seq
        : max,
    0,
  );
}

export function makeFeishuBridge(deps: FeishuBridgeDeps): FeishuBridge {
  const botDir = deps.path.join(deps.baseDir, "bot");
  const configFile = deps.path.join(botDir, "feishu.json");
  const attachmentsDir = deps.path.join(botDir, "feishu-attachments");

  let config: StoredFeishuConfig | null = null;
  let cachedSecret: string | null = null;
  let status: BotFeishuConnectionStatus = "idle";
  let lastError: string | undefined;
  let registration: BotFeishuRegistrationState | null = null;
  let registrationFiber: Fiber.Fiber<void> | null = null;
  let registrationRun = 0;

  const lastSyncedSeqByChannel = new Map<string, number>();
  /** Working cards only; an entry leaves once its final cards are queued. */
  const activeCards = new Map<string, OutboundCardState>();
  const sentChoiceKeys = new Set<string>();
  const choiceCards = new Map<string, ChoiceDelivery>();

  const logWarning = (message: string) => deps.runFork(Effect.logWarning(message));

  const persistConfig = Effect.fn("FeishuBridge.persistConfig")(function* (
    next: StoredFeishuConfig | null,
  ) {
    if (next === null) {
      yield* deps.fs.remove(configFile).pipe(Effect.ignore);
      return;
    }
    yield* deps.fs.makeDirectory(botDir, { recursive: true }).pipe(Effect.ignore);
    yield* writeFileStringAtomically({
      filePath: configFile,
      contents: encodePrettyJson(next),
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, deps.fs),
      Effect.provideService(Path.Path, deps.path),
      Effect.provideService(HostProcess.Platform, deps.platform),
      Effect.ignore,
    );
  });

  const readSecret = (): Effect.Effect<string | null> => {
    if (!deps.secretStore) return Effect.succeed(cachedSecret);
    return deps.secretStore.get(FEISHU_SECRET_KEY).pipe(
      Effect.map((opt) => (Option.isSome(opt) ? decoder.decode(opt.value) : null)),
      Effect.orElseSucceed(() => null),
    );
  };

  const writeSecret = (secret: string): Effect.Effect<void, string> => {
    cachedSecret = secret;
    if (!deps.secretStore) return Effect.void;
    return deps.secretStore
      .set(FEISHU_SECRET_KEY, encoder.encode(secret))
      .pipe(Effect.mapError((err) => err.message));
  };

  const removeSecret = (): Effect.Effect<void> => {
    cachedSecret = null;
    if (!deps.secretStore) return Effect.void;
    return deps.secretStore.remove(FEISHU_SECRET_KEY).pipe(Effect.ignore);
  };

  const resetOutboundTrackers = () => {
    for (const card of activeCards.values()) {
      if (card.timer) clearTimeout(card.timer);
    }
    activeCards.clear();
    sentChoiceKeys.clear();
    choiceCards.clear();
    lastSyncedSeqByChannel.clear();
  };

  /** Forwards only what arrives after this point, so history is never replayed. */
  const markHistorySynced = (snapshot: BotSnapshot, channelId: string) => {
    lastSyncedSeqByChannel.set(channelId, highWaterOf(snapshot, channelId));
  };

  const cancelRegistration = Effect.fn("FeishuBridge.cancelRegistration")(function* () {
    const wasActive = registration !== null;
    // Invalidate first: a poll loop that wakes later sees the new run and exits.
    registrationRun += 1;
    registration = null;
    const fiber = registrationFiber;
    registrationFiber = null;
    if (fiber !== null) yield* Fiber.interrupt(fiber);
    if (wasActive) deps.onStateChanged();
  });

  const clientFactory = deps.createClient ?? ((cb) => new FeishuDirectClient(cb));
  const client = clientFactory({
    getOwnerOpenId: () => config?.ownerOpenId ?? null,
    onOwnerClaimed: (openId) => {
      if (!config) return;
      config = { ...config, ownerOpenId: openId };
      deps.runFork(persistConfig(config));
      deps.onStateChanged();
    },
    onStatusChange: (nextStatus, error) => {
      status = nextStatus;
      lastError = error;
      deps.onStateChanged();
    },
    onInboundMessage: (inbound) => {
      deps.runFork(handleInboundMessage(inbound));
    },
    onCardAction: (action) => {
      deps.runFork(handleCardAction(action));
    },
    log: {
      info: (msg) => deps.runFork(Effect.logInfo(msg)),
      warn: (msg) => deps.runFork(Effect.logWarning(msg)),
      error: (msg) => deps.runFork(Effect.logError(msg)),
    },
  });

  const sendTextSafe = (openId: string, text: string): Effect.Effect<void> =>
    Effect.tryPromise({
      try: () => client.sendText(openId, text),
      catch: (cause) => new BotError({ message: String(cause) }),
    }).pipe(Effect.ignore);

  const downloadAttachment = (inbound: FeishuInboundMessage, ref: FeishuAttachmentRef) =>
    Effect.tryPromise({
      try: () => client.downloadMessageResource(inbound.messageId, ref, attachmentsDir),
      catch: (cause) => new BotError({ message: String(cause) }),
    }).pipe(Effect.orElseSucceed(() => null));

  const answerChoice = (channelId: string, seq: number, answer: string, feishuMessageId: string) =>
    deps
      .runCommand({
        type: "answerCard",
        channelId,
        seq,
        answer,
        clientRef: feishuClientRefOf(feishuMessageId),
      })
      .pipe(Effect.ignore);

  const handleCardAction = Effect.fn("FeishuBridge.handleCardAction")(function* (
    action: ParsedFeishuCardAction,
  ) {
    const channelId = dmChannelIdOf(config?.assistantId ?? DEFAULT_ASSISTANT_ID);
    if (action.channelId !== channelId) return;
    // The card may be stale, or carry an answer this choice never offered.
    const choice = (yield* deps.getSnapshot()).messages.find(
      (message) => message.channelId === channelId && message.seq === action.seq,
    )?.choice;
    if (choice === undefined || choice.answer !== undefined) return;
    const matched = matchChoiceReply(action.answer, choice);
    if (matched === null) return;
    yield* answerChoice(channelId, action.seq, matched, action.messageId);
  });

  const handleInboundMessage = Effect.fn("FeishuBridge.handleInboundMessage")(function* (
    inbound: FeishuInboundMessage,
  ) {
    const assistantId = config?.assistantId ?? DEFAULT_ASSISTANT_ID;
    const channelId = dmChannelIdOf(assistantId);
    const text = inbound.text.trim();

    if (text === "" && inbound.attachments.length === 0) {
      if (inbound.unsupportedLabel) {
        yield* sendTextSafe(
          inbound.senderOpenId,
          `暂不支持${inbound.unsupportedLabel}，请发送文字、图片或文件。`,
        );
      }
      return;
    }

    const channelMessages = (yield* deps.getSnapshot()).messages.filter(
      (message) => message.channelId === channelId,
    );
    const feishuSeqs = feishuConversationSeqs(channelMessages);

    // Handle !stop / /stop command, for the turns this Feishu chat can see.
    if (text === "!stop" || text === "/stop") {
      const working = [...channelMessages]
        .reverse()
        .find(
          (message) =>
            message.by !== "user" &&
            message.card?.state === "working" &&
            feishuSeqs.has(message.seq),
        );
      if (!working) {
        yield* sendTextSafe(inbound.senderOpenId, "当前没有正在运行的任务。");
        return;
      }
      yield* deps.runCommand({ type: "stopTurn", channelId, seq: working.seq }).pipe(Effect.ignore);
      yield* sendTextSafe(inbound.senderOpenId, "已请求停止当前轮次。");
      return;
    }

    // Check if replying to an open choice card by index or exact label.
    const openChoice = [...channelMessages]
      .reverse()
      .find(
        (message) =>
          message.choice !== undefined &&
          message.choice.answer === undefined &&
          feishuSeqs.has(message.seq),
      );
    if (openChoice?.choice !== undefined) {
      const matched = matchChoiceReply(text, openChoice.choice);
      if (matched !== null) {
        // The card shows the result itself when it reached Feishu; otherwise confirm in text.
        const shownAsCard = choiceCards.has(`${channelId}:${openChoice.seq}`);
        yield* answerChoice(channelId, openChoice.seq, matched, inbound.messageId);
        if (!shownAsCard) {
          const picked = openChoice.choice.options.find(
            (option) => (option.value ?? option.label) === matched,
          );
          yield* sendTextSafe(inbound.senderOpenId, `已确认：${picked?.label ?? matched}`);
        }
        return;
      }
    }

    // Ensure the DM channel for the bound assistant exists, then post the message.
    yield* deps.runCommand({ type: "openDm", assistantId }).pipe(Effect.ignore);
    let outgoing = text;
    if (inbound.attachments.length > 0) {
      const downloaded = yield* Effect.forEach(inbound.attachments, (ref) =>
        downloadAttachment(inbound, ref),
      );
      const files = downloaded.filter((file): file is DownloadedFeishuAttachment => file !== null);
      const note = formatInboundAttachments(files, inbound.attachments.length - files.length);
      outgoing = outgoing === "" ? note : `${outgoing}\n\n${note}`;
    }
    yield* deps
      .runCommand({
        type: "postMessage",
        channelId,
        text: outgoing,
        clientRef: feishuClientRefOf(inbound.messageId),
      })
      .pipe(
        Effect.catchCause((cause) =>
          Effect.gen(function* () {
            yield* Effect.logWarning("[feishu] postMessage failed", cause);
            yield* sendTextSafe(inbound.senderOpenId, "发送消息到助手失败，请稍后重试。");
          }),
        ),
      );
  });

  const enqueueCardOp = (
    cardKey: string,
    cardState: OutboundCardState,
    op: () => Promise<void>,
  ) => {
    cardState.chain = cardState.chain.then(op).catch((err) => {
      logWarning(
        `[feishu] outbound card op failed (${cardKey}): ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  };

  const syncChoiceCard = (
    ownerOpenId: string,
    cardKey: string,
    message: BotMessage,
    assistantName: string,
  ) => {
    const choice = message.choice;
    if (choice === undefined) return;
    let delivery = choiceCards.get(cardKey);
    if (delivery === undefined) {
      if (sentChoiceKeys.has(cardKey) || choice.answer !== undefined) return;
      sentChoiceKeys.add(cardKey);
      choiceCards.set(cardKey, {
        answered: false,
        feishuMessageId: client
          .sendCard(
            ownerOpenId,
            buildChoiceCard(choice, assistantName, {
              channelId: message.channelId,
              seq: message.seq,
            }),
          )
          .catch(() => null),
      });
      return;
    }
    if (choice.answer === undefined || delivery.answered) return;
    // Remove the buttons however the choice was answered: here, in T3, or by number reply.
    delivery.answered = true;
    choiceCards.delete(cardKey);
    const card = buildAnsweredChoiceCard(choice, assistantName, choice.answer);
    void delivery.feishuMessageId
      .then((feishuMessageId) =>
        feishuMessageId === null ? undefined : client.patchCard(feishuMessageId, card),
      )
      .catch((err: unknown) => {
        logWarning(
          `[feishu] patch answered choice failed (${cardKey}): ${err instanceof Error ? err.message : String(err)}`,
        );
      });
  };

  const syncMessageToFeishu = (ownerOpenId: string, message: BotMessage, assistantName: string) => {
    const key = `${message.channelId}:${message.seq}`;
    if (message.choice !== undefined) syncChoiceCard(ownerOpenId, key, message, assistantName);
    if (message.choice !== undefined && message.card === undefined) return;

    const isWorking = message.card?.state === "working";
    let cardState = activeCards.get(key);

    if (isWorking) {
      const workingCard = buildWorkingCard(message, assistantName);
      const serialized = JSON.stringify(workingCard);
      const settledCard = buildSettledCard(message, assistantName);
      if (!cardState) {
        cardState = {
          feishuMessageId: null,
          lastSentPayload: serialized,
          settledCard,
          lastPatchedAt: Date.now(),
          timer: null,
          finalized: false,
          chain: Promise.resolve(),
        };
        activeCards.set(key, cardState);
        enqueueCardOp(key, cardState, async () => {
          const sentId = await client.sendCard(ownerOpenId, workingCard);
          if (sentId) cardState!.feishuMessageId = sentId;
        });
        return;
      }

      if (cardState.finalized || cardState.lastSentPayload === serialized) return;

      const elapsed = Date.now() - cardState.lastPatchedAt;
      const runPatch = () => {
        if (!cardState || cardState.finalized) return;
        cardState.timer = null;
        cardState.lastPatchedAt = Date.now();
        cardState.lastSentPayload = serialized;
        cardState.settledCard = settledCard;
        enqueueCardOp(key, cardState, async () => {
          if (cardState!.feishuMessageId) {
            await client.patchCard(cardState!.feishuMessageId, workingCard);
          } else {
            const sentId = await client.sendCard(ownerOpenId, workingCard);
            if (sentId) cardState!.feishuMessageId = sentId;
          }
        });
      };

      if (elapsed >= PATCH_THROTTLE_MS) {
        if (cardState.timer) {
          clearTimeout(cardState.timer);
          cardState.timer = null;
        }
        runPatch();
      } else if (!cardState.timer) {
        cardState.timer = setTimeout(runPatch, PATCH_THROTTLE_MS - elapsed);
      }
      return;
    }

    // Finalized message (done / failed / task-report / plain assistant reply).
    if (cardState?.finalized) return;
    if (!cardState) {
      cardState = {
        feishuMessageId: null,
        lastSentPayload: "",
        settledCard: {},
        lastPatchedAt: 0,
        timer: null,
        finalized: true,
        chain: Promise.resolve(),
      };
    } else {
      if (cardState.timer) {
        clearTimeout(cardState.timer);
        cardState.timer = null;
      }
      cardState.finalized = true;
    }

    // Linked images and documents go as their own messages; their links read as plain names.
    const attachments = extractOutboundAttachments(message.text).slice(0, MAX_OUTBOUND_ATTACHMENTS);
    const cardText =
      attachments.length > 0 ? stripAttachmentLinks(message.text, attachments) : message.text;
    const finalCards = buildFinalCards({ ...message, text: cardText }, assistantName);
    enqueueCardOp(key, cardState, async () => {
      const [first, ...rest] = finalCards;
      if (first) {
        if (cardState!.feishuMessageId) {
          await client.patchCard(cardState!.feishuMessageId, first);
        } else {
          const sentId = await client.sendCard(ownerOpenId, first);
          if (sentId) cardState!.feishuMessageId = sentId;
        }
      }
      for (const extra of rest) {
        await client.sendCard(ownerOpenId, extra);
      }
      for (const attachment of attachments) {
        const sent =
          attachment.kind === "image"
            ? await client.sendImageFile(ownerOpenId, attachment.absPath)
            : await client.sendFile(ownerOpenId, attachment.absPath, attachment.displayName);
        if (!sent) logWarning(`[feishu] could not deliver attachment ${attachment.absPath}`);
      }
    });
    activeCards.delete(key);
  };

  const onBotSnapshot = (snapshot: BotSnapshot) => {
    const ownerOpenId = config?.ownerOpenId ?? null;
    if (!ownerOpenId || status !== "connected") return;

    const channelId = dmChannelIdOf(config?.assistantId ?? DEFAULT_ASSISTANT_ID);
    const channelMessages = snapshot.messages.filter((message) => message.channelId === channelId);

    const lastSynced = lastSyncedSeqByChannel.get(channelId);
    if (lastSynced === undefined) {
      markHistorySynced(snapshot, channelId);
      return;
    }

    const feishuSeqs = feishuConversationSeqs(channelMessages);
    let nextHighWater = lastSynced;
    const stillTracked = new Set<string>();
    for (const message of channelMessages) {
      const key = `${message.channelId}:${message.seq}`;
      const isTracked = activeCards.has(key) || choiceCards.has(key);
      if (message.seq <= lastSynced && !isTracked) continue;
      if (message.seq > nextHighWater) nextHighWater = message.seq;
      if (message.by === "user" || message.thread !== undefined || !feishuSeqs.has(message.seq)) {
        continue;
      }

      const assistant = snapshot.assistants.find((a) => a.id === message.by);
      const assistantName = assistant?.name ?? message.by;
      syncMessageToFeishu(ownerOpenId, message, assistantName);
      if (activeCards.has(key) || choiceCards.has(key)) stillTracked.add(key);
    }
    // A tracked card leaves the log without a final text when its turn ended by handing out a
    // task, or when the person recalled or deleted it: nothing later would settle it.
    for (const [key, cardState] of activeCards) {
      if (stillTracked.has(key)) continue;
      if (cardState.timer) clearTimeout(cardState.timer);
      cardState.finalized = true;
      const card = cardState.settledCard;
      enqueueCardOp(key, cardState, async () => {
        if (cardState.feishuMessageId) await client.patchCard(cardState.feishuMessageId, card);
      });
      activeCards.delete(key);
    }
    for (const key of choiceCards.keys()) {
      if (!stillTracked.has(key)) choiceCards.delete(key);
    }
    lastSyncedSeqByChannel.set(channelId, nextHighWater);
  };

  const getState = (): BotFeishuState => ({
    configured: config !== null && cachedSecret !== null,
    service: config?.service ?? "feishu",
    appId: config?.appId ?? null,
    ownerOpenId: config?.ownerOpenId ?? null,
    assistantId: config?.assistantId ?? DEFAULT_ASSISTANT_ID,
    status,
    ...(lastError ? { error: lastError } : {}),
    ...(registration ? { registration } : {}),
  });

  const loadAndAutoConnect = Effect.fn("FeishuBridge.loadAndAutoConnect")(function* () {
    const raw = yield* deps.fs.readFileString(configFile).pipe(Effect.orElseSucceed(() => ""));
    if (raw.trim() === "") return;
    const parsed = yield* decodeUnknownJson(raw).pipe(Effect.orElseSucceed(() => undefined));
    if (typeof parsed !== "object" || parsed === null) return;
    const rec = parsed as Record<string, unknown>;
    const service = rec.service === "lark" ? "lark" : "feishu";
    const appId = typeof rec.appId === "string" ? rec.appId.trim() : "";
    const ownerOpenId =
      typeof rec.ownerOpenId === "string" && rec.ownerOpenId.trim() !== ""
        ? rec.ownerOpenId.trim()
        : null;
    const assistantId =
      typeof rec.assistantId === "string" && rec.assistantId.trim() !== ""
        ? (rec.assistantId.trim() as BotAssistantId)
        : DEFAULT_ASSISTANT_ID;
    if (appId === "") return;

    const secret = yield* readSecret();
    if (!secret) return;

    config = { service, appId, ownerOpenId, assistantId };
    cachedSecret = secret;
    markHistorySynced(yield* deps.getSnapshot(), dmChannelIdOf(assistantId));

    client.start({ service, appId, appSecret: secret });
  });

  const connect = Effect.fn("FeishuBridge.connect")(function* (input: {
    readonly service: BotFeishuService;
    readonly appId: string;
    readonly appSecret: string;
    readonly assistantId?: BotAssistantId;
  }) {
    const appId = input.appId.trim();
    const appSecret = input.appSecret.trim();
    if (appId === "" || appSecret === "") {
      return yield* Effect.fail("请填写 App ID 和 App Secret。");
    }
    yield* cancelRegistration();
    const sameApp = config?.appId === appId && config?.service === input.service;
    const assistantId = input.assistantId ?? config?.assistantId ?? DEFAULT_ASSISTANT_ID;
    const nextConfig: StoredFeishuConfig = {
      service: input.service,
      appId,
      ownerOpenId: sameApp ? (config?.ownerOpenId ?? null) : null,
      assistantId,
    };
    yield* writeSecret(appSecret);
    yield* persistConfig(nextConfig);
    config = nextConfig;
    resetOutboundTrackers();
    markHistorySynced(yield* deps.getSnapshot(), dmChannelIdOf(assistantId));

    client.start({
      service: nextConfig.service,
      appId: nextConfig.appId,
      appSecret,
    });
    deps.onStateChanged();
  });

  const disconnect = Effect.fn("FeishuBridge.disconnect")(function* () {
    yield* cancelRegistration();
    client.stop();
    resetOutboundTrackers();
    config = null;
    lastError = undefined;
    status = "idle";
    yield* removeSecret();
    yield* persistConfig(null);
    deps.onStateChanged();
  });

  const reconnect = Effect.fn("FeishuBridge.reconnect")(function* () {
    if (!config) return yield* Effect.fail("尚未配置飞书机器人。");
    const secret = cachedSecret ?? (yield* readSecret());
    if (!secret) return yield* Effect.fail("缺少飞书 App Secret，请重新绑定。");
    cachedSecret = secret;
    client.start({
      service: config.service,
      appId: config.appId,
      appSecret: secret,
    });
    deps.onStateChanged();
  });

  const setAssistant = Effect.fn("FeishuBridge.setAssistant")(function* (
    assistantId: BotAssistantId,
  ) {
    if (config) {
      config = { ...config, assistantId };
      yield* persistConfig(config);
    }
    resetOutboundTrackers();
    markHistorySynced(yield* deps.getSnapshot(), dmChannelIdOf(assistantId));
    deps.onStateChanged();
  });

  const registrationClient = deps.registration ?? httpFeishuRegistration();
  const pollRegistrationOnce = (service: BotFeishuService, deviceCode: string, interval: number) =>
    registrationClient
      .poll(service, deviceCode, interval)
      .pipe(
        Effect.catch((message) =>
          Effect.succeed<FeishuRegistrationPollResult>({ status: "error", message }),
        ),
      );

  const endRegistration = (
    run: number,
    state: { readonly status: "expired" | "error"; readonly error: string },
  ) => {
    if (run !== registrationRun) return;
    registrationFiber = null;
    registration = { ...(registration ?? { service: "feishu" }), ...state };
    deps.onStateChanged();
  };

  const commitRegistration = Effect.fn("FeishuBridge.commitRegistration")(function* (
    result: FeishuRegistrationSuccess,
    pollService: BotFeishuService,
    assistantId: BotAssistantId,
  ) {
    yield* Effect.uninterruptible(
      Effect.gen(function* () {
        // A finished scan outranks a cancel or a newer attempt that races these writes.
        registrationRun += 1;
        registrationFiber = null;
        const nextConfig: StoredFeishuConfig = {
          service: result.tenantBrand ?? pollService,
          appId: result.clientId,
          ownerOpenId: result.ownerOpenId,
          assistantId,
        };
        yield* writeSecret(result.clientSecret);
        yield* persistConfig(nextConfig);
        config = nextConfig;
        registration = null;
        lastError = undefined;
        resetOutboundTrackers();
        markHistorySynced(yield* deps.getSnapshot(), dmChannelIdOf(assistantId));
        client.start({
          service: nextConfig.service,
          appId: nextConfig.appId,
          appSecret: result.clientSecret,
        });
        deps.onStateChanged();
      }),
    );
  });

  const pollRegistration = Effect.fn("FeishuBridge.pollRegistration")(function* (
    run: number,
    begin: FeishuRegistrationBeginResult,
    assistantId: BotAssistantId,
  ) {
    const deadline = (yield* Clock.currentTimeMillis) + begin.expiresIn * 1000;
    let interval = Math.max(begin.interval, 1);
    // Feishu issues the device code; the tenant found while polling picks the endpoint after it.
    let pollService: BotFeishuService = "feishu";
    let immediate = false;
    for (;;) {
      if (run !== registrationRun) return;
      if (!immediate) {
        yield* Effect.sleep(interval * 1000);
        if (run !== registrationRun) return;
      }
      immediate = false;
      if ((yield* Clock.currentTimeMillis) >= deadline) {
        endRegistration(run, { status: "expired", error: "二维码已过期，请重新生成" });
        return;
      }

      const result = yield* pollRegistrationOnce(pollService, begin.deviceCode, interval);
      if (run !== registrationRun) return;
      const brand = result.status === "success" ? result.result.tenantBrand : result.tenantBrand;
      if (pollService === "feishu" && brand === "lark") {
        pollService = "lark";
        immediate = true;
        continue;
      }

      switch (result.status) {
        case "pending":
          break;
        case "slow_down":
          interval = result.interval;
          break;
        case "success":
          if (result.result.clientSecret === "") break;
          yield* commitRegistration(result.result, pollService, assistantId).pipe(
            Effect.catch((message) =>
              Effect.sync(() =>
                endRegistration(run, {
                  status: "error",
                  error: `保存飞书凭证失败：${message}`,
                }),
              ),
            ),
          );
          return;
        case "expired":
          endRegistration(run, { status: "expired", error: result.message });
          return;
        case "denied":
        case "error":
          endRegistration(run, { status: "error", error: result.message });
          return;
      }
    }
  });

  const startRegistration = Effect.fn("FeishuBridge.startRegistration")(function* (input: {
    readonly service: BotFeishuService;
    readonly assistantId?: BotAssistantId;
  }) {
    yield* cancelRegistration();
    const run = registrationRun;
    const assistantId = input.assistantId ?? config?.assistantId ?? DEFAULT_ASSISTANT_ID;
    const begin = yield* registrationClient.begin(input.service);

    registration = {
      status: "pending",
      service: input.service,
      userCode: begin.userCode,
      verificationUrl: begin.verificationUrl,
      expiresAt: (yield* Clock.currentTimeMillis) + begin.expiresIn * 1000,
    };
    deps.onStateChanged();
    registrationFiber = yield* Effect.forkDetach(pollRegistration(run, begin, assistantId));
  });

  const dispose = () => {
    registrationRun += 1;
    registration = null;
    registrationFiber = null;
    client.stop();
    resetOutboundTrackers();
  };

  const notifyOwner = (text: string): Effect.Effect<void> => {
    const ownerOpenId = config?.ownerOpenId ?? null;
    if (!ownerOpenId || status !== "connected" || text.trim() === "") {
      return Effect.void;
    }
    return sendTextSafe(ownerOpenId, text);
  };

  return {
    loadAndAutoConnect,
    getState,
    connect,
    disconnect,
    reconnect,
    setAssistant,
    startRegistration,
    cancelRegistration,
    onBotSnapshot,
    notifyOwner,
    dispose,
  };
}
