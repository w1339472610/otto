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

const LEGACY_FEISHU_SECRET_KEY = "bot-feishu-app-secret";
const FEISHU_CLIENT_REF_PREFIX = "feishu:";
const DEFAULT_ASSISTANT_ID = "lead" as BotAssistantId;
const PATCH_THROTTLE_MS = 1500;
/** Keeps a reply that links a whole directory of images from flooding the chat. */
const MAX_OUTBOUND_ATTACHMENTS = 10;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const decodeUnknownJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));
const encodePrettyJson = (value: unknown): string => JSON.stringify(value, null, 2);

interface StoredFeishuBotConfig {
  readonly service: BotFeishuService;
  readonly appId: string;
  readonly ownerOpenId: string | null;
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

interface AssistantFeishuSlot {
  readonly assistantId: BotAssistantId;
  readonly client: FeishuTransport;
  config: StoredFeishuBotConfig | null;
  cachedSecret: string | null;
  status: BotFeishuConnectionStatus;
  lastError: string | undefined;
  registration: BotFeishuRegistrationState | null;
  registrationFiber: Fiber.Fiber<void> | null;
  registrationRun: number;
  lastSyncedSeq: number | undefined;
  /** Working cards only; an entry leaves once its final cards are queued. */
  readonly activeCards: Map<string, OutboundCardState>;
  readonly sentChoiceKeys: Set<string>;
  readonly choiceCards: Map<string, ChoiceDelivery>;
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
  /** Test seam for injecting a fake transport client per assistant. */
  readonly createClient?: (
    callbacks: ConstructorParameters<typeof FeishuDirectClient>[0],
    assistantId: BotAssistantId,
  ) => FeishuTransport;
  /** Test seam for the device-code registration endpoints. */
  readonly registration?: FeishuRegistrationClient;
}

export interface FeishuBridge {
  readonly loadAndAutoConnect: () => Effect.Effect<void>;
  readonly getState: (assistantId?: BotAssistantId) => BotFeishuState;
  readonly getStates: () => Record<string, BotFeishuState>;
  readonly connect: (input: {
    readonly service: BotFeishuService;
    readonly appId: string;
    readonly appSecret: string;
    readonly assistantId?: BotAssistantId;
  }) => Effect.Effect<void, string>;
  readonly disconnect: (assistantId?: BotAssistantId) => Effect.Effect<void>;
  readonly reconnect: (assistantId?: BotAssistantId) => Effect.Effect<void, string>;
  readonly setAssistant: (
    assistantId: BotAssistantId,
    fromAssistantId?: BotAssistantId,
  ) => Effect.Effect<void>;
  readonly startRegistration: (input: {
    readonly service: BotFeishuService;
    readonly assistantId?: BotAssistantId;
  }) => Effect.Effect<void, string>;
  readonly cancelRegistration: (assistantId?: BotAssistantId) => Effect.Effect<void>;
  readonly onBotSnapshot: (snapshot: BotSnapshot) => void;
  readonly notifyOwner: (text: string, assistantId?: BotAssistantId) => Effect.Effect<void>;
  readonly dispose: () => void;
}

export function dmChannelIdOf(assistantId: BotAssistantId): string {
  return `dm-${assistantId}`;
}

export function feishuClientRefOf(messageId: string): string {
  return `${FEISHU_CLIENT_REF_PREFIX}${messageId}`;
}

function feishuSecretKeyOf(assistantId: BotAssistantId): string {
  return `${LEGACY_FEISHU_SECRET_KEY}:${assistantId}`;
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

function parseStoredBotEntry(raw: unknown): StoredFeishuBotConfig | null {
  if (typeof raw !== "object" || raw === null) return null;
  const rec = raw as Record<string, unknown>;
  const appId = typeof rec.appId === "string" ? rec.appId.trim() : "";
  if (appId === "") return null;
  const service: BotFeishuService = rec.service === "lark" ? "lark" : "feishu";
  const ownerOpenId =
    typeof rec.ownerOpenId === "string" && rec.ownerOpenId.trim() !== ""
      ? rec.ownerOpenId.trim()
      : null;
  return { service, appId, ownerOpenId };
}

function emptyStateFor(assistantId: BotAssistantId): BotFeishuState {
  return {
    configured: false,
    service: "feishu",
    appId: null,
    ownerOpenId: null,
    assistantId,
    status: "idle",
  };
}

export function makeFeishuBridge(deps: FeishuBridgeDeps): FeishuBridge {
  const botDir = deps.path.join(deps.baseDir, "bot");
  const configFile = deps.path.join(botDir, "feishu.json");
  const attachmentsDir = deps.path.join(botDir, "feishu-attachments");

  const slots = new Map<BotAssistantId, AssistantFeishuSlot>();
  const clientFactory = deps.createClient ?? ((cb) => new FeishuDirectClient(cb));
  const registrationClient = deps.registration ?? httpFeishuRegistration();

  const logWarning = (message: string) => deps.runFork(Effect.logWarning(message));

  const persistAllConfigs = Effect.fn("FeishuBridge.persistAllConfigs")(function* (
    override?: readonly [BotAssistantId, StoredFeishuBotConfig | null],
  ) {
    const bots: Record<string, StoredFeishuBotConfig> = {};
    for (const [assistantId, slot] of slots) {
      if (slot.config !== null) {
        bots[assistantId] = slot.config;
      }
    }
    if (override !== undefined) {
      const [assistantId, config] = override;
      if (config === null) {
        delete bots[assistantId];
      } else {
        bots[assistantId] = config;
      }
    }
    if (Object.keys(bots).length === 0) {
      yield* deps.fs.remove(configFile).pipe(Effect.ignore);
      return;
    }
    yield* deps.fs.makeDirectory(botDir, { recursive: true }).pipe(Effect.ignore);
    yield* writeFileStringAtomically({
      filePath: configFile,
      contents: encodePrettyJson({ version: 2, bots }),
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, deps.fs),
      Effect.provideService(Path.Path, deps.path),
      Effect.provideService(HostProcess.Platform, deps.platform),
      Effect.ignore,
    );
  });

  const readSecret = (
    assistantId: BotAssistantId,
    fallbackLegacy: boolean,
  ): Effect.Effect<string | null> => {
    const cached = slots.get(assistantId)?.cachedSecret ?? null;
    if (!deps.secretStore) return Effect.succeed(cached);
    const store = deps.secretStore;
    return Effect.gen(function* () {
      const scoped = yield* store
        .get(feishuSecretKeyOf(assistantId))
        .pipe(Effect.orElseSucceed(() => Option.none<Uint8Array>()));
      if (Option.isSome(scoped)) {
        return decoder.decode(scoped.value);
      }
      if (!fallbackLegacy) return null;
      const legacy = yield* store
        .get(LEGACY_FEISHU_SECRET_KEY)
        .pipe(Effect.orElseSucceed(() => Option.none<Uint8Array>()));
      if (Option.isNone(legacy)) return null;
      const decoded = decoder.decode(legacy.value);
      yield* store.set(feishuSecretKeyOf(assistantId), legacy.value).pipe(Effect.ignore);
      yield* store.remove(LEGACY_FEISHU_SECRET_KEY).pipe(Effect.ignore);
      return decoded;
    });
  };

  const writeSecret = (slot: AssistantFeishuSlot, secret: string): Effect.Effect<void, string> => {
    slot.cachedSecret = secret;
    if (!deps.secretStore) return Effect.void;
    return deps.secretStore
      .set(feishuSecretKeyOf(slot.assistantId), encoder.encode(secret))
      .pipe(Effect.mapError((err) => err.message));
  };

  const removeSecret = (slot: AssistantFeishuSlot): Effect.Effect<void> => {
    slot.cachedSecret = null;
    if (!deps.secretStore) return Effect.void;
    return deps.secretStore.remove(feishuSecretKeyOf(slot.assistantId)).pipe(Effect.ignore);
  };

  const resetOutboundTrackers = (slot: AssistantFeishuSlot) => {
    for (const card of slot.activeCards.values()) {
      if (card.timer) clearTimeout(card.timer);
    }
    slot.activeCards.clear();
    slot.sentChoiceKeys.clear();
    slot.choiceCards.clear();
    slot.lastSyncedSeq = undefined;
  };

  /** Forwards only what arrives after this point, so history is never replayed. */
  const markHistorySynced = (slot: AssistantFeishuSlot, snapshot: BotSnapshot) => {
    slot.lastSyncedSeq = highWaterOf(snapshot, dmChannelIdOf(slot.assistantId));
  };

  const sendTextSafe = (
    slot: AssistantFeishuSlot,
    openId: string,
    text: string,
  ): Effect.Effect<void> =>
    Effect.tryPromise({
      try: () => slot.client.sendText(openId, text),
      catch: (cause) => new BotError({ message: String(cause) }),
    }).pipe(Effect.ignore);

  const downloadAttachment = (
    slot: AssistantFeishuSlot,
    inbound: FeishuInboundMessage,
    ref: FeishuAttachmentRef,
  ) =>
    Effect.tryPromise({
      try: () => slot.client.downloadMessageResource(inbound.messageId, ref, attachmentsDir),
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
    slot: AssistantFeishuSlot,
    action: ParsedFeishuCardAction,
  ) {
    const channelId = dmChannelIdOf(slot.assistantId);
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
    slot: AssistantFeishuSlot,
    inbound: FeishuInboundMessage,
  ) {
    const assistantId = slot.assistantId;
    const channelId = dmChannelIdOf(assistantId);
    const text = inbound.text.trim();

    if (text === "" && inbound.attachments.length === 0) {
      if (inbound.unsupportedLabel) {
        yield* sendTextSafe(
          slot,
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
        yield* sendTextSafe(slot, inbound.senderOpenId, "当前没有正在运行的任务。");
        return;
      }
      yield* deps.runCommand({ type: "stopTurn", channelId, seq: working.seq }).pipe(Effect.ignore);
      yield* sendTextSafe(slot, inbound.senderOpenId, "已请求停止当前轮次。");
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
        const shownAsCard = slot.choiceCards.has(`${channelId}:${openChoice.seq}`);
        yield* answerChoice(channelId, openChoice.seq, matched, inbound.messageId);
        if (!shownAsCard) {
          const picked = openChoice.choice.options.find(
            (option) => (option.value ?? option.label) === matched,
          );
          yield* sendTextSafe(slot, inbound.senderOpenId, `已确认：${picked?.label ?? matched}`);
        }
        return;
      }
    }

    // Ensure the DM channel for the bound assistant exists, then post the message.
    yield* deps.runCommand({ type: "openDm", assistantId }).pipe(Effect.ignore);
    let outgoing = text;
    if (inbound.attachments.length > 0) {
      const downloaded = yield* Effect.forEach(inbound.attachments, (ref) =>
        downloadAttachment(slot, inbound, ref),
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
            yield* sendTextSafe(slot, inbound.senderOpenId, "发送消息到助手失败，请稍后重试。");
          }),
        ),
      );
  });

  const getOrCreateSlot = (assistantId: BotAssistantId): AssistantFeishuSlot => {
    const existing = slots.get(assistantId);
    if (existing !== undefined) return existing;

    const slot: AssistantFeishuSlot = {
      assistantId,
      client: null as unknown as FeishuTransport,
      config: null,
      cachedSecret: null,
      status: "idle",
      lastError: undefined,
      registration: null,
      registrationFiber: null,
      registrationRun: 0,
      lastSyncedSeq: undefined,
      activeCards: new Map(),
      sentChoiceKeys: new Set(),
      choiceCards: new Map(),
    };
    const client = clientFactory(
      {
        getOwnerOpenId: () => slot.config?.ownerOpenId ?? null,
        onOwnerClaimed: (openId) => {
          if (!slot.config) return;
          slot.config = { ...slot.config, ownerOpenId: openId };
          deps.runFork(persistAllConfigs());
          deps.onStateChanged();
        },
        onStatusChange: (nextStatus, error) => {
          slot.status = nextStatus;
          slot.lastError = error;
          deps.onStateChanged();
        },
        onInboundMessage: (inbound) => {
          deps.runFork(handleInboundMessage(slot, inbound));
        },
        onCardAction: (action) => {
          deps.runFork(handleCardAction(slot, action));
        },
        log: {
          info: (msg) => deps.runFork(Effect.logInfo(msg)),
          warn: (msg) => deps.runFork(Effect.logWarning(msg)),
          error: (msg) => deps.runFork(Effect.logError(msg)),
        },
      },
      assistantId,
    );
    (slot as { client: FeishuTransport }).client = client;
    slots.set(assistantId, slot);
    return slot;
  };

  const maybePruneSlot = (slot: AssistantFeishuSlot) => {
    if (
      slot.config === null &&
      slot.registration === null &&
      slot.status === "idle" &&
      slot.lastError === undefined
    ) {
      slots.delete(slot.assistantId);
    }
  };

  const resolveLegacyAssistantId = (preferRegistration = false): BotAssistantId => {
    if (preferRegistration) {
      for (const slot of slots.values()) {
        if (slot.registration !== null) return slot.assistantId;
      }
    }
    const leadSlot = slots.get(DEFAULT_ASSISTANT_ID);
    if (leadSlot && (leadSlot.config !== null || leadSlot.registration !== null)) {
      return DEFAULT_ASSISTANT_ID;
    }
    for (const slot of slots.values()) {
      if (slot.config !== null || slot.registration !== null) {
        return slot.assistantId;
      }
    }
    return DEFAULT_ASSISTANT_ID;
  };

  const findConflictingAssistant = (
    service: BotFeishuService,
    appId: string,
    excludeAssistantId: BotAssistantId,
  ): BotAssistantId | null => {
    for (const slot of slots.values()) {
      if (
        slot.assistantId !== excludeAssistantId &&
        slot.config !== null &&
        slot.config.service === service &&
        slot.config.appId === appId
      ) {
        return slot.assistantId;
      }
    }
    return null;
  };

  const cancelSlotRegistration = Effect.fn("FeishuBridge.cancelSlotRegistration")(function* (
    slot: AssistantFeishuSlot,
    options?: { readonly prune?: boolean },
  ) {
    const wasActive = slot.registration !== null;
    // Invalidate first: a poll loop that wakes later sees the new run and exits.
    slot.registrationRun += 1;
    slot.registration = null;
    const fiber = slot.registrationFiber;
    slot.registrationFiber = null;
    if (fiber !== null) yield* Fiber.interrupt(fiber);
    if (options?.prune === true) maybePruneSlot(slot);
    if (wasActive) deps.onStateChanged();
  });

  const cancelRegistration = Effect.fn("FeishuBridge.cancelRegistration")(function* (
    assistantId?: BotAssistantId,
  ) {
    const targetId = assistantId ?? resolveLegacyAssistantId(true);
    const slot = slots.get(targetId);
    if (!slot) return;
    yield* cancelSlotRegistration(slot, { prune: true });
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
    slot: AssistantFeishuSlot,
    ownerOpenId: string,
    cardKey: string,
    message: BotMessage,
    assistantName: string,
  ) => {
    const choice = message.choice;
    if (choice === undefined) return;
    let delivery = slot.choiceCards.get(cardKey);
    if (delivery === undefined) {
      if (slot.sentChoiceKeys.has(cardKey) || choice.answer !== undefined) return;
      slot.sentChoiceKeys.add(cardKey);
      slot.choiceCards.set(cardKey, {
        answered: false,
        feishuMessageId: slot.client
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
    slot.choiceCards.delete(cardKey);
    const card = buildAnsweredChoiceCard(choice, assistantName, choice.answer);
    void delivery.feishuMessageId
      .then((feishuMessageId) =>
        feishuMessageId === null ? undefined : slot.client.patchCard(feishuMessageId, card),
      )
      .catch((err: unknown) => {
        logWarning(
          `[feishu] patch answered choice failed (${cardKey}): ${err instanceof Error ? err.message : String(err)}`,
        );
      });
  };

  const syncMessageToFeishu = (
    slot: AssistantFeishuSlot,
    ownerOpenId: string,
    message: BotMessage,
    assistantName: string,
  ) => {
    const key = `${message.channelId}:${message.seq}`;
    if (message.choice !== undefined) {
      syncChoiceCard(slot, ownerOpenId, key, message, assistantName);
    }
    if (message.choice !== undefined && message.card === undefined) return;

    const isWorking = message.card?.state === "working";
    let cardState = slot.activeCards.get(key);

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
        slot.activeCards.set(key, cardState);
        enqueueCardOp(key, cardState, async () => {
          const sentId = await slot.client.sendCard(ownerOpenId, workingCard);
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
            await slot.client.patchCard(cardState!.feishuMessageId, workingCard);
          } else {
            const sentId = await slot.client.sendCard(ownerOpenId, workingCard);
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
          await slot.client.patchCard(cardState!.feishuMessageId, first);
        } else {
          const sentId = await slot.client.sendCard(ownerOpenId, first);
          if (sentId) cardState!.feishuMessageId = sentId;
        }
      }
      for (const extra of rest) {
        await slot.client.sendCard(ownerOpenId, extra);
      }
      for (const attachment of attachments) {
        const sent =
          attachment.kind === "image"
            ? await slot.client.sendImageFile(ownerOpenId, attachment.absPath)
            : await slot.client.sendFile(ownerOpenId, attachment.absPath, attachment.displayName);
        if (!sent) logWarning(`[feishu] could not deliver attachment ${attachment.absPath}`);
      }
    });
    slot.activeCards.delete(key);
  };

  const syncSlotSnapshot = (slot: AssistantFeishuSlot, snapshot: BotSnapshot) => {
    const ownerOpenId = slot.config?.ownerOpenId ?? null;
    if (!ownerOpenId || slot.status !== "connected") return;

    const channelId = dmChannelIdOf(slot.assistantId);
    const channelMessages = snapshot.messages.filter((message) => message.channelId === channelId);

    const lastSynced = slot.lastSyncedSeq;
    if (lastSynced === undefined) {
      markHistorySynced(slot, snapshot);
      return;
    }

    const feishuSeqs = feishuConversationSeqs(channelMessages);
    let nextHighWater = lastSynced;
    const stillTracked = new Set<string>();
    for (const message of channelMessages) {
      const key = `${message.channelId}:${message.seq}`;
      const isTracked = slot.activeCards.has(key) || slot.choiceCards.has(key);
      if (message.seq <= lastSynced && !isTracked) continue;
      if (message.seq > nextHighWater) nextHighWater = message.seq;
      if (message.by === "user" || message.thread !== undefined || !feishuSeqs.has(message.seq)) {
        continue;
      }

      const assistant = snapshot.assistants.find((a) => a.id === message.by);
      const assistantName = assistant?.name ?? message.by;
      syncMessageToFeishu(slot, ownerOpenId, message, assistantName);
      if (slot.activeCards.has(key) || slot.choiceCards.has(key)) stillTracked.add(key);
    }
    // A tracked card leaves the log without a final text when its turn ended by handing out a
    // task, or when the person recalled or deleted it: nothing later would settle it.
    for (const [key, cardState] of slot.activeCards) {
      if (stillTracked.has(key)) continue;
      if (cardState.timer) clearTimeout(cardState.timer);
      cardState.finalized = true;
      const card = cardState.settledCard;
      enqueueCardOp(key, cardState, async () => {
        if (cardState.feishuMessageId) await slot.client.patchCard(cardState.feishuMessageId, card);
      });
      slot.activeCards.delete(key);
    }
    for (const key of slot.choiceCards.keys()) {
      if (!stillTracked.has(key)) slot.choiceCards.delete(key);
    }
    slot.lastSyncedSeq = nextHighWater;
  };

  const onBotSnapshot = (snapshot: BotSnapshot) => {
    for (const slot of slots.values()) {
      syncSlotSnapshot(slot, snapshot);
    }
  };

  const stateOfSlot = (slot: AssistantFeishuSlot): BotFeishuState => ({
    configured: slot.config !== null && slot.cachedSecret !== null,
    service: slot.config?.service ?? "feishu",
    appId: slot.config?.appId ?? null,
    ownerOpenId: slot.config?.ownerOpenId ?? null,
    assistantId: slot.assistantId,
    status: slot.status,
    ...(slot.lastError ? { error: slot.lastError } : {}),
    ...(slot.registration ? { registration: slot.registration } : {}),
  });

  const getState = (assistantId?: BotAssistantId): BotFeishuState => {
    const targetId = assistantId ?? resolveLegacyAssistantId();
    const slot = slots.get(targetId);
    return slot ? stateOfSlot(slot) : emptyStateFor(targetId);
  };

  const getStates = (): Record<string, BotFeishuState> => {
    const result: Record<string, BotFeishuState> = {};
    for (const [assistantId, slot] of slots) {
      if (
        slot.config !== null ||
        slot.registration !== null ||
        slot.status !== "idle" ||
        slot.lastError !== undefined
      ) {
        result[assistantId] = stateOfSlot(slot);
      }
    }
    return result;
  };

  const loadAndAutoConnect = Effect.fn("FeishuBridge.loadAndAutoConnect")(function* () {
    const raw = yield* deps.fs.readFileString(configFile).pipe(Effect.orElseSucceed(() => ""));
    if (raw.trim() === "") return;
    const parsed = yield* decodeUnknownJson(raw).pipe(Effect.orElseSucceed(() => undefined));
    if (typeof parsed !== "object" || parsed === null) return;
    const rec = parsed as Record<string, unknown>;

    const entries: Array<readonly [BotAssistantId, StoredFeishuBotConfig, boolean]> = [];
    let migratedFromLegacy = false;

    if (rec.version === 2 && typeof rec.bots === "object" && rec.bots !== null) {
      for (const [key, value] of Object.entries(rec.bots as Record<string, unknown>)) {
        const trimmedKey = key.trim();
        if (trimmedKey === "") continue;
        const entry = parseStoredBotEntry(value);
        if (entry !== null) {
          entries.push([trimmedKey as BotAssistantId, entry, false]);
        }
      }
    } else {
      const legacyEntry = parseStoredBotEntry(rec);
      if (legacyEntry !== null) {
        const assistantId =
          typeof rec.assistantId === "string" && rec.assistantId.trim() !== ""
            ? (rec.assistantId.trim() as BotAssistantId)
            : DEFAULT_ASSISTANT_ID;
        entries.push([assistantId, legacyEntry, true]);
        migratedFromLegacy = true;
      }
    }

    if (entries.length === 0) return;

    const snapshot = yield* deps.getSnapshot();
    let startedAny = false;
    for (const [assistantId, entry, fallbackLegacy] of entries) {
      const secret = yield* readSecret(assistantId, fallbackLegacy);
      if (!secret) continue;
      const slot = getOrCreateSlot(assistantId);
      slot.config = entry;
      slot.cachedSecret = secret;
      markHistorySynced(slot, snapshot);
      slot.client.start({ service: entry.service, appId: entry.appId, appSecret: secret });
      startedAny = true;
    }

    if (migratedFromLegacy && startedAny) {
      yield* persistAllConfigs();
    }
    if (startedAny) {
      deps.onStateChanged();
    }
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
    const assistantId = input.assistantId ?? DEFAULT_ASSISTANT_ID;
    const conflict = findConflictingAssistant(input.service, appId, assistantId);
    if (conflict !== null) {
      return yield* Effect.fail(
        `该 App ID 已绑定到助手「${conflict}」，请先解绑或使用其他飞书应用。`,
      );
    }

    const slot = getOrCreateSlot(assistantId);
    yield* cancelSlotRegistration(slot);
    const sameApp = slot.config?.appId === appId && slot.config?.service === input.service;
    const nextConfig: StoredFeishuBotConfig = {
      service: input.service,
      appId,
      ownerOpenId: sameApp ? (slot.config?.ownerOpenId ?? null) : null,
    };
    yield* writeSecret(slot, appSecret);
    slot.config = nextConfig;
    yield* persistAllConfigs();
    resetOutboundTrackers(slot);
    markHistorySynced(slot, yield* deps.getSnapshot());

    slot.client.start({
      service: nextConfig.service,
      appId: nextConfig.appId,
      appSecret,
    });
    deps.onStateChanged();
  });

  const disconnect = Effect.fn("FeishuBridge.disconnect")(function* (assistantId?: BotAssistantId) {
    const targetId = assistantId ?? resolveLegacyAssistantId();
    const slot = slots.get(targetId);
    if (!slot) return;
    yield* cancelSlotRegistration(slot);
    slot.client.stop();
    resetOutboundTrackers(slot);
    slot.config = null;
    slot.lastError = undefined;
    slot.status = "idle";
    yield* removeSecret(slot);
    slots.delete(targetId);
    yield* persistAllConfigs();
    deps.onStateChanged();
  });

  const reconnect = Effect.fn("FeishuBridge.reconnect")(function* (assistantId?: BotAssistantId) {
    const targetId = assistantId ?? resolveLegacyAssistantId();
    const slot = slots.get(targetId);
    if (!slot || !slot.config) return yield* Effect.fail("尚未配置飞书机器人。");
    const secret = slot.cachedSecret ?? (yield* readSecret(targetId, false));
    if (!secret) return yield* Effect.fail("缺少飞书 App Secret，请重新绑定。");
    slot.cachedSecret = secret;
    slot.client.start({
      service: slot.config.service,
      appId: slot.config.appId,
      appSecret: secret,
    });
    deps.onStateChanged();
  });

  const setAssistant = Effect.fn("FeishuBridge.setAssistant")(function* (
    assistantId: BotAssistantId,
    fromAssistantId?: BotAssistantId,
  ) {
    const sourceId = fromAssistantId ?? resolveLegacyAssistantId();
    const sourceSlot = slots.get(sourceId);
    if (!sourceSlot || !sourceSlot.config) return;
    if (sourceId === assistantId) {
      resetOutboundTrackers(sourceSlot);
      markHistorySynced(sourceSlot, yield* deps.getSnapshot());
      deps.onStateChanged();
      return;
    }

    const secret = sourceSlot.cachedSecret ?? (yield* readSecret(sourceId, false));
    const movedConfig = sourceSlot.config;
    yield* cancelSlotRegistration(sourceSlot);
    sourceSlot.client.stop();
    resetOutboundTrackers(sourceSlot);
    sourceSlot.config = null;
    sourceSlot.lastError = undefined;
    sourceSlot.status = "idle";
    yield* removeSecret(sourceSlot);
    slots.delete(sourceId);

    const targetSlot = getOrCreateSlot(assistantId);
    yield* cancelSlotRegistration(targetSlot);
    targetSlot.config = movedConfig;
    if (secret !== null) {
      yield* writeSecret(targetSlot, secret).pipe(Effect.ignore);
    }
    yield* persistAllConfigs();
    resetOutboundTrackers(targetSlot);
    markHistorySynced(targetSlot, yield* deps.getSnapshot());
    if (secret !== null) {
      targetSlot.client.start({
        service: movedConfig.service,
        appId: movedConfig.appId,
        appSecret: secret,
      });
    }
    deps.onStateChanged();
  });

  const pollRegistrationOnce = (service: BotFeishuService, deviceCode: string, interval: number) =>
    registrationClient
      .poll(service, deviceCode, interval)
      .pipe(
        Effect.catch((message) =>
          Effect.succeed<FeishuRegistrationPollResult>({ status: "error", message }),
        ),
      );

  const endRegistration = (
    slot: AssistantFeishuSlot,
    run: number,
    state: { readonly status: "expired" | "error"; readonly error: string },
  ) => {
    if (run !== slot.registrationRun) return;
    slot.registrationFiber = null;
    slot.registration = { ...(slot.registration ?? { service: "feishu" }), ...state };
    deps.onStateChanged();
  };

  const commitRegistration = Effect.fn("FeishuBridge.commitRegistration")(function* (
    slot: AssistantFeishuSlot,
    result: FeishuRegistrationSuccess,
    pollService: BotFeishuService,
  ) {
    yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const service = result.tenantBrand ?? pollService;
        const conflict = findConflictingAssistant(service, result.clientId, slot.assistantId);
        if (conflict !== null) {
          return yield* Effect.fail(
            `该 App ID 已绑定到助手「${conflict}」，请先解绑或使用其他飞书应用。`,
          );
        }
        // A finished scan outranks a cancel or a newer attempt that races these writes.
        slot.registrationRun += 1;
        slot.registrationFiber = null;
        const nextConfig: StoredFeishuBotConfig = {
          service,
          appId: result.clientId,
          ownerOpenId: result.ownerOpenId,
        };
        yield* writeSecret(slot, result.clientSecret);
        yield* persistAllConfigs([slot.assistantId, nextConfig]);
        const snapshot = yield* deps.getSnapshot();
        slot.config = nextConfig;
        slot.registration = null;
        slot.lastError = undefined;
        resetOutboundTrackers(slot);
        markHistorySynced(slot, snapshot);
        slot.client.start({
          service: nextConfig.service,
          appId: nextConfig.appId,
          appSecret: result.clientSecret,
        });
        deps.onStateChanged();
      }),
    );
  });

  const pollRegistration = Effect.fn("FeishuBridge.pollRegistration")(function* (
    slot: AssistantFeishuSlot,
    run: number,
    begin: FeishuRegistrationBeginResult,
  ) {
    const deadline = (yield* Clock.currentTimeMillis) + begin.expiresIn * 1000;
    let interval = Math.max(begin.interval, 1);
    // Feishu issues the device code; the tenant found while polling picks the endpoint after it.
    let pollService: BotFeishuService = "feishu";
    let immediate = false;
    for (;;) {
      if (run !== slot.registrationRun) return;
      if (!immediate) {
        yield* Effect.sleep(interval * 1000);
        if (run !== slot.registrationRun) return;
      }
      immediate = false;
      if ((yield* Clock.currentTimeMillis) >= deadline) {
        endRegistration(slot, run, { status: "expired", error: "二维码已过期，请重新生成" });
        return;
      }

      const result = yield* pollRegistrationOnce(pollService, begin.deviceCode, interval);
      if (run !== slot.registrationRun) return;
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
          yield* commitRegistration(slot, result.result, pollService).pipe(
            Effect.catch((message) =>
              Effect.sync(() =>
                endRegistration(slot, run, {
                  status: "error",
                  error: `保存飞书凭证失败：${message}`,
                }),
              ),
            ),
          );
          return;
        case "expired":
          endRegistration(slot, run, { status: "expired", error: result.message });
          return;
        case "denied":
        case "error":
          endRegistration(slot, run, { status: "error", error: result.message });
          return;
      }
    }
  });

  const startRegistration = Effect.fn("FeishuBridge.startRegistration")(function* (input: {
    readonly service: BotFeishuService;
    readonly assistantId?: BotAssistantId;
  }) {
    const assistantId = input.assistantId ?? DEFAULT_ASSISTANT_ID;
    const slot = getOrCreateSlot(assistantId);
    yield* cancelSlotRegistration(slot);
    const run = slot.registrationRun;
    const begin = yield* registrationClient
      .begin(input.service)
      .pipe(Effect.tapError(() => Effect.sync(() => maybePruneSlot(slot))));

    slot.registration = {
      status: "pending",
      service: input.service,
      userCode: begin.userCode,
      verificationUrl: begin.verificationUrl,
      expiresAt: (yield* Clock.currentTimeMillis) + begin.expiresIn * 1000,
    };
    deps.onStateChanged();
    slot.registrationFiber = yield* Effect.forkDetach(pollRegistration(slot, run, begin));
  });

  const dispose = () => {
    for (const slot of slots.values()) {
      slot.registrationRun += 1;
      slot.registration = null;
      slot.registrationFiber = null;
      slot.client.stop();
      resetOutboundTrackers(slot);
    }
    slots.clear();
  };

  const findConnectedNotifySlot = (
    assistantId?: BotAssistantId,
  ): AssistantFeishuSlot | undefined => {
    const isReady = (slot: AssistantFeishuSlot | undefined): slot is AssistantFeishuSlot =>
      slot !== undefined &&
      slot.config?.ownerOpenId !== null &&
      slot.config?.ownerOpenId !== undefined &&
      slot.status === "connected";

    if (assistantId !== undefined) {
      const own = slots.get(assistantId);
      if (isReady(own)) return own;
    }
    const lead = slots.get(DEFAULT_ASSISTANT_ID);
    if (isReady(lead)) return lead;
    for (const slot of slots.values()) {
      if (isReady(slot)) return slot;
    }
    return undefined;
  };

  const notifyOwner = (text: string, assistantId?: BotAssistantId): Effect.Effect<void> => {
    if (text.trim() === "") return Effect.void;
    const slot = findConnectedNotifySlot(assistantId);
    const ownerOpenId = slot?.config?.ownerOpenId ?? null;
    if (!slot || !ownerOpenId) return Effect.void;
    return sendTextSafe(slot, ownerOpenId, text);
  };

  return {
    loadAndAutoConnect,
    getState,
    getStates,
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
