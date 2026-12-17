import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type {
  BotAssistant,
  BotAssistantId,
  BotChoiceCard,
  BotCommand,
  BotFeishuService,
  BotMessage,
  BotSnapshot,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as FileSystem from "effect/FileSystem";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";

import type { ServerSecretStore } from "../../auth/ServerSecretStore.ts";
import {
  dmChannelIdOf,
  type FeishuBridge,
  feishuClientRefOf,
  feishuConversationSeqs,
  type FeishuTransport,
  makeFeishuBridge,
} from "./bridge.ts";
import {
  buildAnsweredChoiceCard,
  buildChoiceCard,
  buildMarkdownCardV2,
  cardRequestBytes,
  countMarkdownTables,
  extractOutboundAttachments,
  FEISHU_CARD_MAX_BYTES,
  formatInboundAttachments,
  matchChoiceReply,
  parseFeishuCardAction,
  parseIncomingFeishuContent,
  splitMarkdownForCards,
  stripAttachmentLinks,
} from "./cards.ts";
import {
  type DownloadedFeishuAttachment,
  FeishuConflictDetector,
  type FeishuClientCallbacks,
  type FeishuInboundMessage,
} from "./client.ts";
import {
  beginFeishuAppRegistration,
  buildVerificationUrl,
  type FeishuHttpPostForm,
  type FeishuRegistrationBeginResult,
  type FeishuRegistrationClient,
  type FeishuRegistrationPollResult,
  pollFeishuAppRegistration,
} from "./registration.ts";

const CHANNEL = dmChannelIdOf("lead");
const OWNER = "ou_owner";
const AT = "2026-01-01T00:00:00.000Z";
const encoder = new TextEncoder();

const lead: BotAssistant = {
  id: "lead",
  name: "主管",
  tagline: "接需求、派活",
  job: "把要动手的活派出去。",
  canDispatch: true,
  workspaceRoot: "",
  modelSelection: null,
  runtimeMode: "full-access",
};
const dev: BotAssistant = { ...lead, id: "dev", name: "开发助手", canDispatch: false };

interface Call {
  readonly method: string;
  readonly args: ReadonlyArray<unknown>;
  readonly assistantId: BotAssistantId;
}

type RegistrationRequest =
  | { readonly kind: "begin"; readonly service: BotFeishuService }
  | {
      readonly kind: "poll";
      readonly service: BotFeishuService;
      readonly deviceCode: string;
      readonly interval: number;
    };

interface Harness {
  readonly baseDir: string;
  readonly fs: FileSystem.FileSystem;
  readonly join: (...parts: Array<string>) => string;
  readonly bridge: FeishuBridge;
  readonly client: FeishuClientCallbacks;
  readonly clientOf: (assistantId: BotAssistantId) => FeishuClientCallbacks;
  readonly secrets: Map<string, Uint8Array>;
  /** Every transport call, in order. */
  readonly calls: Array<Call>;
  /** Every command the bridge sent to the bot, in order. */
  readonly commands: Array<BotCommand>;
  readonly requests: Array<RegistrationRequest>;
  readonly begins: Array<FeishuRegistrationBeginResult | string>;
  readonly polls: Array<FeishuRegistrationPollResult | string>;
  /** What the next downloads return in order; an entry that is `null`, or none left, failed. */
  readonly downloads: Array<DownloadedFeishuAttachment | null>;
  /** The channel log as the bot publishes it: edit, then `sync`. */
  messages: Array<BotMessage>;
  readonly sync: () => void;
  readonly emit: (message: FeishuInboundMessage, assistantId?: BotAssistantId) => void;
  /** Runs what the bridge handed to `runFork`, in order, until nothing is left. */
  readonly flush: () => Effect.Effect<void>;
  readonly waitFor: <A>(read: () => A | undefined) => Effect.Effect<A>;
}

const snapshotOf = (messages: ReadonlyArray<BotMessage>, seq: number): BotSnapshot => ({
  seq,
  assistants: [lead, dev],
  channels: [{ id: CHANNEL, name: "主管", kind: "dm", assistantId: "lead", createdAt: AT }],
  messages: [...messages],
  tasks: [],
  inbox: [],
  bindings: [],
});

const makeHarness = Effect.fn("FeishuTest.harness")(function* (shared?: {
  readonly baseDir?: string;
  readonly secrets?: Map<string, Uint8Array>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const baseDir =
    shared?.baseDir ?? (yield* fs.makeTempDirectoryScoped({ prefix: "feishu-bridge-" }));
  const secrets = shared?.secrets ?? new Map<string, Uint8Array>();
  const calls: Array<Call> = [];
  const commands: Array<BotCommand> = [];
  const requests: Array<RegistrationRequest> = [];
  const begins: Array<FeishuRegistrationBeginResult | string> = [];
  const polls: Array<FeishuRegistrationPollResult | string> = [];
  const downloads: Array<DownloadedFeishuAttachment | null> = [];
  const forked: Array<Effect.Effect<void>> = [];
  const listeners = new Set<() => void>();
  let messages: Array<BotMessage> = [];
  let snapshotSeq = 0;
  let sent = 0;
  const clients = new Map<BotAssistantId, FeishuClientCallbacks>();
  let lastClient: FeishuClientCallbacks | undefined;

  const notify = (): void => {
    for (const listener of listeners) listener();
  };
  const record = (
    assistantId: BotAssistantId,
    method: string,
    args: ReadonlyArray<unknown>,
  ): void => {
    calls.push({ assistantId, method, args });
    notify();
  };
  const nextMessageId = (prefix: string): string => `${prefix}_${++sent}`;
  const snapshot = (): BotSnapshot => snapshotOf(messages, ++snapshotSeq);

  const makeTransport = (assistantId: BotAssistantId): FeishuTransport => ({
    start: (creds) => record(assistantId, "start", [creds]),
    stop: () => record(assistantId, "stop", []),
    sendText: (openId, text) => {
      record(assistantId, "sendText", [openId, text]);
      return Promise.resolve(nextMessageId("om_text"));
    },
    sendCard: (openId, card) => {
      record(assistantId, "sendCard", [openId, card]);
      return Promise.resolve(nextMessageId("om_card"));
    },
    patchCard: (messageId, card) => {
      record(assistantId, "patchCard", [messageId, card]);
      return Promise.resolve();
    },
    downloadMessageResource: (messageId, ref, destDir) => {
      record(assistantId, "downloadMessageResource", [messageId, ref, destDir]);
      return Promise.resolve(downloads.shift() ?? null);
    },
    sendImageFile: (openId, absPath) => {
      record(assistantId, "sendImageFile", [openId, absPath]);
      return Promise.resolve(nextMessageId("om_image"));
    },
    sendFile: (openId, absPath, displayName) => {
      record(assistantId, "sendFile", [openId, absPath, displayName]);
      return Promise.resolve(nextMessageId("om_file"));
    },
  });

  const secretStore: ServerSecretStore["Service"] = {
    get: (name) => Effect.succeed(Option.fromUndefinedOr(secrets.get(name))),
    set: (name, value) =>
      Effect.sync(() => {
        secrets.set(name, value);
      }),
    create: (name, value) =>
      Effect.sync(() => {
        secrets.set(name, value);
      }),
    getOrCreateRandom: () => Effect.die("unused by the Feishu bridge"),
    remove: (name) =>
      Effect.sync(() => {
        secrets.delete(name);
      }),
  };

  const registration: FeishuRegistrationClient = {
    begin: (service) =>
      Effect.suspend(() => {
        requests.push({ kind: "begin", service });
        notify();
        const next = begins.shift();
        return typeof next === "string"
          ? Effect.fail(next)
          : Effect.succeed(next ?? beginResult(service));
      }),
    poll: (service, deviceCode, interval) =>
      Effect.suspend((): Effect.Effect<FeishuRegistrationPollResult, string> => {
        requests.push({ kind: "poll", service, deviceCode, interval });
        notify();
        const next = polls.shift();
        if (next === undefined) return Effect.succeed({ status: "pending" });
        return typeof next === "string" ? Effect.fail(next) : Effect.succeed(next);
      }),
  };

  const bridge = makeFeishuBridge({
    baseDir,
    fs,
    path,
    platform: yield* HostProcess.Platform,
    secretStore,
    getSnapshot: () => Effect.sync(snapshot),
    runCommand: (command) =>
      Effect.sync(() => {
        commands.push(command);
        notify();
        return snapshot();
      }),
    onStateChanged: notify,
    runFork: (effect) => {
      forked.push(effect);
    },
    createClient: (callbacks, assistantId) => {
      clients.set(assistantId, callbacks);
      lastClient = callbacks;
      return makeTransport(assistantId);
    },
    registration,
  });

  const clientOf = (assistantId: BotAssistantId): FeishuClientCallbacks => {
    const found = clients.get(assistantId);
    if (found === undefined) {
      throw new Error(`the bridge did not create a client for ${assistantId}`);
    }
    return found;
  };
  const defaultClient = (): FeishuClientCallbacks => {
    const found = lastClient ?? clients.get("lead");
    if (found === undefined) throw new Error("the bridge did not create its client");
    return found;
  };

  const flush = (): Effect.Effect<void> =>
    Effect.suspend(() => {
      const batch = forked.splice(0);
      if (batch.length === 0) return Effect.void;
      return Effect.forEach(batch, (effect) => effect, { discard: true }).pipe(
        Effect.flatMap(() => flush()),
      );
    });

  /** Settles on what is already there, or on the next change that makes `read` return a value. */
  const waitFor = <A>(read: () => A | undefined): Effect.Effect<A> =>
    Effect.suspend(() => {
      const ready = read();
      if (ready !== undefined) return Effect.succeed(ready);
      return Effect.callback<A>((resume) => {
        let settled = false;
        const listener = () => {
          const value = read();
          if (settled || value === undefined) return;
          settled = true;
          listeners.delete(listener);
          resume(Effect.succeed(value));
        };
        listeners.add(listener);
        listener();
        return Effect.sync(() => {
          listeners.delete(listener);
        });
      });
    });

  return {
    baseDir,
    fs,
    join: path.join,
    bridge,
    get client() {
      return defaultClient();
    },
    clientOf,
    secrets,
    calls,
    commands,
    requests,
    begins,
    polls,
    downloads,
    get messages() {
      return messages;
    },
    set messages(next: Array<BotMessage>) {
      messages = next;
    },
    sync: () => bridge.onBotSnapshot(snapshot()),
    emit: (message: FeishuInboundMessage, assistantId?: BotAssistantId) =>
      (assistantId ? clientOf(assistantId) : defaultClient()).onInboundMessage(message),
    flush,
    waitFor,
  };
});

const harness = (shared?: {
  readonly baseDir?: string;
  readonly secrets?: Map<string, Uint8Array>;
}): Effect.Effect<Harness, PlatformError.PlatformError, Scope.Scope> =>
  makeHarness(shared).pipe(Effect.provide(NodeServices.layer));

const connected = Effect.fn("FeishuTest.connected")(function* (h: Harness) {
  yield* h.bridge.connect({
    service: "feishu",
    appId: "cli_test",
    appSecret: "secret",
    assistantId: "lead",
  });
  h.client.onOwnerClaimed(OWNER);
  h.client.onStatusChange("connected");
});

const said = (seq: number, by: string, extra: Partial<BotMessage> = {}): BotMessage => ({
  seq,
  channelId: CHANNEL,
  by,
  text: "",
  mentions: [],
  createdAt: AT,
  ...extra,
});
const fromFeishu = (seq: number, text: string, messageId: string): BotMessage =>
  said(seq, "user", { text, clientRef: feishuClientRefOf(messageId) });
const fromT3 = (seq: number, text: string, replyTo?: number): BotMessage =>
  said(seq, "user", {
    text,
    clientRef: `c-${seq}`,
    ...(replyTo === undefined ? {} : { replyTo }),
  });
const workingAnswer = (seq: number, replyTo: number): BotMessage =>
  said(seq, "lead", { replyTo, card: { kind: "answer", state: "working", notes: [] } });
const doneAnswer = (seq: number, replyTo: number, text: string): BotMessage =>
  said(seq, "lead", { replyTo, text, card: { kind: "answer", state: "done", notes: [] } });
const withAnswer = (messages: ReadonlyArray<BotMessage>, seq: number, answer: string) =>
  messages.map((message) =>
    message.seq === seq && message.choice !== undefined
      ? { ...message, choice: { ...message.choice, answer } }
      : message,
  );
const inbound = (
  messageId: string,
  text: string,
  extra: Partial<FeishuInboundMessage> = {},
): FeishuInboundMessage => ({
  appId: "cli_test",
  messageId,
  chatId: "oc_chat",
  senderOpenId: OWNER,
  text,
  attachments: [],
  unsupportedLabel: null,
  ...extra,
});
const beginResult = (
  service: BotFeishuService = "feishu",
  overrides: Partial<FeishuRegistrationBeginResult> = {},
): FeishuRegistrationBeginResult => ({
  deviceCode: "dev_1",
  userCode: "ABCD-1234",
  verificationUrl: buildVerificationUrl(service, "ABCD-1234"),
  expiresIn: 300,
  interval: 5,
  ...overrides,
});

type Card = Record<string, unknown>;

const callsOf = (h: Harness, method: string): Array<Call> =>
  h.calls.filter((call) => call.method === method);
const sentCards = (h: Harness): Array<Card> =>
  callsOf(h, "sendCard").map((call) => call.args[1] as Card);
const patches = (h: Harness): Array<[string, Card]> =>
  callsOf(h, "patchCard").map((call) => [call.args[0] as string, call.args[1] as Card]);
const sentTexts = (h: Harness): Array<string> =>
  callsOf(h, "sendText").map((call) => call.args[1] as string);
/** Resolves once `count` items exist, so an extra one fails an assertion instead of timing out. */
const reached = (items: ReadonlyArray<unknown>, count: number): true | undefined =>
  items.length >= count ? true : undefined;
const at = <A>(items: ReadonlyArray<A>, index: number): A => {
  const value = items.at(index);
  if (value === undefined) throw new Error(`no item ${index}`);
  return value;
};
/** What a card says, on either schema. */
const textOf = (card: Card): string => {
  const body = card.body as { elements: Array<{ content?: string }> } | undefined;
  if (body !== undefined) return body.elements.map((element) => element.content ?? "").join("\n");
  const elements = card.elements as Array<{ text?: { content?: string } }> | undefined;
  return elements?.[0]?.text?.content ?? "";
};

const styleChoice: BotChoiceCard = {
  title: "表白网页用哪种风格？",
  options: [
    { label: "极简", value: "minimal", desc: "留白多" },
    { label: "复古", value: "retro", recommended: true },
  ],
};
const shipChoice: BotChoiceCard = {
  title: "现在发布吗？",
  options: [{ label: "发布", value: "ship" }],
};

it("parses text, media and rich text from Feishu", () => {
  expect(parseIncomingFeishuContent("text", JSON.stringify({ text: "  你好  " }))).toEqual({
    text: "你好",
    attachments: [],
    unsupportedLabel: null,
  });
  expect(parseIncomingFeishuContent("image", JSON.stringify({ image_key: "img_v2_1" }))).toEqual({
    text: "",
    attachments: [{ kind: "image", fileKey: "img_v2_1" }],
    unsupportedLabel: null,
  });
  expect(
    parseIncomingFeishuContent("file", JSON.stringify({ file_key: "file_v2_1", file_name: "" })),
  ).toEqual({
    text: "",
    attachments: [{ kind: "file", fileKey: "file_v2_1", fileName: "attachment" }],
    unsupportedLabel: null,
  });
  expect(
    parseIncomingFeishuContent(
      "post",
      JSON.stringify({
        zh_cn: {
          title: "标题",
          content: [
            [
              { tag: "text", text: "见" },
              { tag: "img", image_key: "img_v2_2" },
              { tag: "a", text: "链接", href: "https://example.dev" },
            ],
          ],
        },
      }),
    ),
  ).toEqual({
    text: "标题\n见[链接](https://example.dev)",
    attachments: [{ kind: "image", fileKey: "img_v2_2" }],
    unsupportedLabel: null,
  });
  expect(parseIncomingFeishuContent("audio", "")).toEqual({
    text: "",
    attachments: [],
    unsupportedLabel: "语音消息",
  });
});

it("splits a long reply into cards that each fit Feishu", () => {
  const table = ["| a | b |", "|---|---|", "| 1 | 2 |"].join("\n");
  const chunks = splitMarkdownForCards(Array.from({ length: 9 }, () => table).join("\n\n"));
  expect(chunks).toHaveLength(3);

  const code = [
    "```ts",
    ...Array.from({ length: 1200 }, (_, index) => `export const value${index} = 1;`),
    "```",
  ].join("\n");
  const pieces = splitMarkdownForCards(code);
  expect(pieces.length).toBeGreaterThan(1);
  expect(pieces.join("\n")).toBe(code);

  const fitting = [...chunks, ...pieces].filter(
    (piece) =>
      cardRequestBytes(buildMarkdownCardV2(piece)) <= FEISHU_CARD_MAX_BYTES &&
      countMarkdownTables(piece) <= 4,
  );
  expect(fitting).toHaveLength(chunks.length + pieces.length);
});

it("matches a number or an exact label to an open choice", () => {
  expect(matchChoiceReply("2", styleChoice)).toBe("retro");
  expect(matchChoiceReply(" 极简 ", styleChoice)).toBe("minimal");
  expect(matchChoiceReply("minimal", styleChoice)).toBe("minimal");
  expect(matchChoiceReply("3", styleChoice)).toBeNull();
  expect(matchChoiceReply("随便", styleChoice)).toBeNull();
});

it("builds a v1 choice card whose buttons come back as answers", () => {
  const card = buildChoiceCard(
    {
      title: "选一个",
      options: Array.from({ length: 7 }, (_, index) => ({ label: `选项${index + 1}` })),
    },
    "主管",
    { channelId: CHANNEL, seq: 9 },
  );
  expect(card).not.toHaveProperty("schema");
  expect(card.config).toEqual({ wide_screen_mode: true, update_multi: true });
  const modules = (card.elements as Array<Card>).filter((element) => element.tag === "action");
  expect(modules.map((module) => (module.actions as unknown[]).length)).toEqual([5, 2]);
  const button = at(at(modules, 0).actions as Array<Card>, 0);
  expect(button).toMatchObject({
    tag: "button",
    width: "fill",
    value: { kind: "bot_choice", channelId: CHANNEL, seq: 9, answer: "选项1" },
  });

  // Feishu delivers a click with the message under `context`; older callbacks had it on top.
  expect(
    parseFeishuCardAction({
      operator: { open_id: "ou_1" },
      context: { open_message_id: "om_1", open_chat_id: "oc_1" },
      action: { value: button.value },
    }),
  ).toEqual({
    senderOpenId: "ou_1",
    messageId: "om_1",
    chatId: "oc_1",
    channelId: CHANNEL,
    seq: 9,
    answer: "选项1",
  });
  expect(
    parseFeishuCardAction({
      operator: { open_id: "ou_1" },
      open_message_id: "om_1",
      open_chat_id: "oc_1",
      action: { value: { kind: "bot_choice", channelId: CHANNEL, seq: "9", answer: "a" } },
    }),
  ).toMatchObject({ seq: 9, answer: "a" });
  expect(
    parseFeishuCardAction({
      operator: { open_id: "ou_1" },
      open_message_id: "om_1",
      open_chat_id: "oc_1",
      action: { value: { kind: "someone-elses-card" } },
    }),
  ).toBeNull();

  const answered = buildAnsweredChoiceCard(styleChoice, "主管", "复古");
  expect(answered).not.toHaveProperty("schema");
  expect(answered.elements).toHaveLength(1);
  expect(textOf(answered)).toBe("**表白网页用哪种风格？**\n\n已确认：**复古**");
});

it("picks local images and documents out of a reply and leaves code as links", () => {
  const markdown =
    "![预览](/tmp/x/shot.png) [报告](/tmp/x/report.pdf) [源码](/tmp/x/index.ts) [同一个](/tmp/x/shot.png) [网页](https://example.dev/a.png)";
  const attachments = extractOutboundAttachments(markdown);
  expect(attachments).toEqual([
    { kind: "image", absPath: "/tmp/x/shot.png", displayName: "shot.png" },
    { kind: "file", absPath: "/tmp/x/report.pdf", displayName: "report.pdf" },
  ]);
  expect(stripAttachmentLinks(markdown, attachments)).toBe(
    "预览 报告 [源码](/tmp/x/index.ts) 同一个 [网页](https://example.dev/a.png)",
  );
  expect(
    formatInboundAttachments(
      [{ kind: "file", absPath: "/tmp/x/需求.docx", fileName: "需求.docx" }],
      1,
    ),
  ).toBe(
    "[飞书附件 · 已保存到本机，可直接读取或查看]\n- 文件（需求.docx）：/tmp/x/需求.docx\n- 另有 1 个附件下载失败",
  );
  expect(formatInboundAttachments([], 2)).toBe(
    "[飞书附件 · 下载失败，没能读取，请告诉对方重发或换个方式提供]\n- 另有 2 个附件下载失败",
  );
});

it("follows the reply chain from a Feishu message and stops at a message typed elsewhere", () => {
  const messages = [
    fromFeishu(1, "做个网页", "om_1"),
    workingAnswer(2, 1),
    fromT3(3, "你好"),
    doneAnswer(4, 3, "你好！我在呢"),
    fromT3(5, "接着说", 2),
    doneAnswer(6, 5, "好"),
    fromFeishu(7, "补充", "om_2"),
    said(8, "lead", { replyTo: 7, replyToSeqs: [2, 7], text: "一起答" }),
  ];
  expect([...feishuConversationSeqs(messages.toReversed())]).toEqual([1, 2, 7, 8]);
  expect([...feishuConversationSeqs([fromT3(1, "你好"), doneAnswer(2, 1, "在")])]).toEqual([]);
});

it.effect("forwards to Feishu only the conversations the person started there", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    yield* connected(h);

    h.emit(inbound("om_fe_1", "帮我派开发助手写一个表白网页"));
    yield* h.flush();
    expect(h.commands).toEqual([
      { type: "openDm", assistantId: "lead" },
      {
        type: "postMessage",
        channelId: CHANNEL,
        text: "帮我派开发助手写一个表白网页",
        clientRef: "feishu:om_fe_1",
      },
    ]);

    h.messages.push(fromFeishu(1, "帮我派开发助手写一个表白网页", "om_fe_1"), workingAnswer(2, 1));
    h.sync();
    yield* h.waitFor(() => reached(sentCards(h), 1));
    expect(sentCards(h).map(textOf)).toEqual(["**主管** · 正在思考…"]);

    // Typed in T3 while the Feishu turn was still open: it stays in T3.
    h.messages.push(fromT3(3, "你好"), doneAnswer(4, 3, "你好！我在呢，有什么需要帮忙的？"));
    // The Feishu turn ends by handing the work out, so its working card leaves the log.
    h.messages = [
      ...h.messages.filter((message) => message.seq !== 2),
      said(5, "lead", {
        replyTo: 1,
        text: "我已把表白网页交给开发助手制作，结果会回到这里。",
        card: {
          kind: "task",
          state: "done",
          notes: [],
          taskId: "t-1",
          title: "制作表白主题网页",
        },
      }),
    ];
    h.sync();
    yield* h.waitFor(() => (reached(sentCards(h), 2) && reached(patches(h), 1) ? true : undefined));
    expect(at(patches(h), 0)[0]).toBe("om_card_1");
    expect(textOf(at(patches(h), 0)[1])).toBe("**主管** · 已结束");

    // Answering from T3, even quoting the Feishu reply, starts a T3 conversation.
    h.messages.push(fromT3(6, "谢谢", 5), doneAnswer(7, 6, "不客气"));
    h.messages.push(
      said(8, "lead", {
        replyTo: 1,
        text: "已完成表白主题单页。",
        card: {
          kind: "task-report",
          state: "done",
          notes: [],
          taskId: "t-1",
          title: "制作表白主题网页",
        },
      }),
    );
    h.sync();
    yield* h.waitFor(() => reached(sentCards(h), 3));
    expect(sentCards(h).map(textOf)).toEqual([
      "**主管** · 正在思考…",
      expect.stringContaining("已派发任务：制作表白主题网页"),
      expect.stringContaining("任务汇报：制作表白主题网页"),
    ]);
    expect(patches(h)).toHaveLength(1);
  }),
);

it.effect("!stop from Feishu stops only a turn the Feishu chat can see", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    yield* connected(h);
    h.messages.push(
      fromFeishu(1, "做个网页", "om_fe_1"),
      workingAnswer(2, 1),
      fromT3(3, "你好"),
      workingAnswer(4, 3),
    );
    h.sync();
    yield* h.waitFor(() => reached(sentCards(h), 1));
    expect(sentCards(h).map(textOf)).toEqual(["**主管** · 正在思考…"]);

    h.emit(inbound("om_stop_1", "!stop"));
    yield* h.flush();
    expect(h.commands.filter((command) => command.type === "stopTurn")).toEqual([
      { type: "stopTurn", channelId: CHANNEL, seq: 2 },
    ]);
    expect(sentTexts(h)).toEqual(["已请求停止当前轮次。"]);

    // The turn still running was typed in T3, so the Feishu chat has nothing left to stop.
    h.messages = h.messages.map((message) =>
      message.seq === 2
        ? {
            ...message,
            card: { kind: "answer", state: "failed", notes: [], reason: "这一轮被停止了" },
          }
        : message,
    );
    h.sync();
    h.emit(inbound("om_stop_2", "!stop"));
    yield* h.flush();
    expect(h.commands.filter((command) => command.type === "stopTurn")).toHaveLength(1);
    expect(sentTexts(h)).toEqual(["已请求停止当前轮次。", "当前没有正在运行的任务。"]);
  }),
);

it.effect("brings a choice to Feishu as buttons and takes the answer by button or number", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    yield* connected(h);
    h.messages.push(
      fromFeishu(1, "做个表白网页", "om_fe_1"),
      said(2, "lead", { replyTo: 1, choice: styleChoice }),
    );
    h.sync();
    yield* h.waitFor(() => reached(sentCards(h), 1));
    const elements = at(sentCards(h), 0).elements as Array<Card>;
    expect(at(elements, 1)).toMatchObject({ tag: "action", layout: "flow" });
    const buttons = at(elements, 1).actions as Array<Card>;
    expect(buttons.map((button) => [button.type, button.value])).toEqual([
      ["default", { kind: "bot_choice", channelId: CHANNEL, seq: 2, answer: "minimal" }],
      ["primary", { kind: "bot_choice", channelId: CHANNEL, seq: 2, answer: "retro" }],
    ]);

    // A number reply answers it; the card itself then shows the result, so no text repeats it.
    h.emit(inbound("om_pick_1", "2"));
    yield* h.flush();
    expect(h.commands).toEqual([
      {
        type: "answerCard",
        channelId: CHANNEL,
        seq: 2,
        answer: "retro",
        clientRef: "feishu:om_pick_1",
      },
    ]);
    expect(sentTexts(h)).toEqual([]);

    h.messages = withAnswer(h.messages, 2, "复古");
    h.sync();
    yield* h.waitFor(() => reached(patches(h), 1));
    expect(at(patches(h), 0)[0]).toBe("om_card_1");
    expect(textOf(at(patches(h), 0)[1])).toBe("**表白网页用哪种风格？**\n\n已确认：**复古**");

    // The next choice is answered by a click, which names that card's message.
    h.messages.push(
      said(3, "user", { text: "复古", replyTo: 2, clientRef: "feishu:om_pick_1" }),
      said(4, "lead", { replyTo: 3, choice: shipChoice }),
    );
    h.sync();
    yield* h.waitFor(() => reached(sentCards(h), 2));
    const click = {
      senderOpenId: OWNER,
      messageId: "om_card_2",
      chatId: "oc_chat",
      channelId: CHANNEL,
      seq: 4,
    };
    h.client.onCardAction?.({ ...click, answer: "ship" });
    yield* h.flush();
    expect(at(h.commands, 1)).toEqual({
      type: "answerCard",
      channelId: CHANNEL,
      seq: 4,
      answer: "ship",
      clientRef: "feishu:om_card_2",
    });

    // A click that names an answer the choice never offered, or a choice that is gone, does nothing.
    h.client.onCardAction?.({ ...click, answer: "nope" });
    h.client.onCardAction?.({ ...click, seq: 999, answer: "ship" });
    yield* h.flush();
    expect(h.commands).toHaveLength(2);
    h.messages = withAnswer(h.messages, 4, "发布");

    // A choice the person was asked in T3 is not Feishu's to answer: a number there is a message.
    h.messages.push(
      fromT3(5, "选个配色"),
      said(6, "lead", { replyTo: 5, choice: { title: "选个配色", options: [{ label: "红" }] } }),
    );
    h.sync();
    h.emit(inbound("om_pick_2", "1"));
    yield* h.flush();
    expect(h.commands.slice(-2)).toEqual([
      { type: "openDm", assistantId: "lead" },
      { type: "postMessage", channelId: CHANNEL, text: "1", clientRef: "feishu:om_pick_2" },
    ]);
    h.messages.push(fromFeishu(7, "1", "om_pick_2"), doneAnswer(8, 7, "好，用配色一。"));
    h.sync();
    yield* h.waitFor(() => reached(sentCards(h), 3));
    expect(sentCards(h).map(textOf)).toEqual([
      expect.stringContaining("表白网页用哪种风格？"),
      expect.stringContaining("现在发布吗？"),
      "好，用配色一。",
    ]);
  }),
);

it.effect("carries images and files both ways", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    const attachmentsDir = h.join(h.baseDir, "bot", "feishu-attachments");
    const saved = h.join(attachmentsDir, "1_design.png");
    yield* connected(h);

    h.downloads.push({ kind: "image", absPath: saved, fileName: "1_design.png" });
    h.emit(
      inbound("om_img", "照这个做", { attachments: [{ kind: "image", fileKey: "img_v2_1" }] }),
    );
    yield* h.flush();
    expect(at(callsOf(h, "downloadMessageResource"), 0).args).toEqual([
      "om_img",
      { kind: "image", fileKey: "img_v2_1" },
      attachmentsDir,
    ]);
    expect(at(h.commands, -1)).toEqual({
      type: "postMessage",
      channelId: CHANNEL,
      text: `照这个做\n\n[飞书附件 · 已保存到本机，可直接读取或查看]\n- 图片：${saved}`,
      clientRef: "feishu:om_img",
    });

    // A file that did not download is named as missing rather than silently dropped.
    h.emit(
      inbound("om_file", "", {
        attachments: [{ kind: "file", fileKey: "file_v2_1", fileName: "需求.docx" }],
      }),
    );
    yield* h.flush();
    expect(at(h.commands, -1)).toEqual({
      type: "postMessage",
      channelId: CHANNEL,
      text: "[飞书附件 · 下载失败，没能读取，请告诉对方重发或换个方式提供]\n- 另有 1 个附件下载失败",
      clientRef: "feishu:om_file",
    });

    // Linked images and documents go as their own messages; their links read as plain names.
    h.messages.push(
      fromFeishu(1, "照这个做", "om_img"),
      doneAnswer(
        2,
        1,
        `已生成：[预览图](${h.baseDir}/shot.png) 和 [报告.pdf](${h.baseDir}/report.pdf)，源码在 [index.ts](${h.baseDir}/index.ts)。`,
      ),
    );
    h.sync();
    yield* h.waitFor(() => reached(callsOf(h, "sendFile"), 1));
    expect(
      h.calls
        .slice(-3)
        .map((call) => [call.method, ...call.args.slice(0, call.method === "sendCard" ? 1 : 2)]),
    ).toEqual([
      ["sendCard", OWNER],
      ["sendImageFile", OWNER, `${h.baseDir}/shot.png`],
      ["sendFile", OWNER, `${h.baseDir}/report.pdf`],
    ]);
    expect(at(callsOf(h, "sendFile"), 0).args[2]).toBe("报告.pdf");
    expect(textOf(at(sentCards(h), 0))).toBe(
      `已生成：预览图 和 报告.pdf，源码在 [index.ts](${h.baseDir}/index.ts)。`,
    );
  }),
);

it.effect("keeps the binding on disk and never replays history", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    const secrets = h.secrets;

    // What was said before the binding stays where it was said.
    h.messages.push(fromFeishu(1, "旧消息", "om_old"), doneAnswer(2, 1, "旧回答"));
    yield* h.bridge.connect({
      service: "lark",
      appId: "cli_test",
      appSecret: "s3cret",
      assistantId: "lead",
    });
    expect(at(callsOf(h, "start"), 0).args).toEqual([
      { service: "lark", appId: "cli_test", appSecret: "s3cret" },
    ]);
    expect(h.secrets.get("bot-feishu-app-secret:lead")).toEqual(encoder.encode("s3cret"));
    h.client.onOwnerClaimed(OWNER);
    h.client.onStatusChange("connected");
    yield* h.flush();
    h.sync();
    h.messages.push(fromFeishu(3, "新消息", "om_new"), doneAnswer(4, 3, "新回答"));
    h.sync();
    yield* h.waitFor(() => reached(sentCards(h), 1));
    expect(sentCards(h).map(textOf)).toEqual(["新回答"]);

    yield* h.bridge.disconnect();
    expect(h.bridge.getState()).toEqual({
      configured: false,
      service: "feishu",
      appId: null,
      ownerOpenId: null,
      assistantId: "lead",
      status: "idle",
    });
    expect(secrets.has("bot-feishu-app-secret:lead")).toBe(false);
    expect(yield* Effect.flip(h.bridge.reconnect())).toBe("尚未配置飞书机器人。");

    // A restart reconnects on its own with what was saved.
    yield* h.bridge.connect({
      service: "feishu",
      appId: "cli_again",
      appSecret: "again",
      assistantId: "dev",
    });
    h.client.onOwnerClaimed(OWNER);
    yield* h.flush();
    const again = yield* harness({ baseDir: h.baseDir, secrets });
    yield* again.bridge.loadAndAutoConnect();
    expect(again.bridge.getState()).toEqual({
      configured: true,
      service: "feishu",
      appId: "cli_again",
      ownerOpenId: OWNER,
      assistantId: "dev",
      status: "idle",
    });

    // Moving the bot to another assistant leaves the old assistant's conversations alone.
    again.messages.push(
      said(1, "user", {
        channelId: dmChannelIdOf("dev"),
        text: "旧助手",
        clientRef: "feishu:om_a",
      }),
      said(2, "lead", {
        channelId: dmChannelIdOf("dev"),
        replyTo: 1,
        text: "旧频道的回答",
        card: { kind: "answer", state: "done", notes: [] },
      }),
    );
    yield* again.bridge.setAssistant("lead");
    again.client.onStatusChange("connected");
    again.sync();
    again.messages.push(fromFeishu(1, "新助手", "om_b"), doneAnswer(2, 1, "新频道的回答"));
    again.sync();
    yield* again.waitFor(() => reached(sentCards(again), 1));
    expect(sentCards(again).map(textOf)).toEqual(["新频道的回答"]);
  }),
);

const registrationOf = (h: Harness) => h.bridge.getState().registration;
const pollCount = (h: Harness): number => h.requests.filter((req) => req.kind === "poll").length;

it.effect("applies the scanned app's credentials, following a Lark tenant to its endpoint", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    h.messages.push(fromFeishu(1, "绑定前的消息", "om_old"), doneAnswer(2, 1, "旧回答"));
    h.polls.push(
      { status: "pending", tenantBrand: "lark" },
      {
        status: "success",
        result: {
          clientId: "cli_lark",
          clientSecret: "sec_lark",
          ownerOpenId: "ou_lark",
          tenantBrand: "lark",
        },
      },
    );
    yield* h.bridge.startRegistration({ service: "feishu", assistantId: "lead" });
    expect(registrationOf(h)).toEqual({
      status: "pending",
      service: "feishu",
      userCode: "ABCD-1234",
      verificationUrl: "https://open.feishu.cn/page/cli?user_code=ABCD-1234&from=xdt-maker",
      expiresAt: 300_000,
    });

    yield* Effect.all([
      TestClock.adjust("5 seconds"),
      h.waitFor(() => (h.bridge.getState().configured ? true : undefined)),
    ]);
    expect(h.requests).toEqual([
      { kind: "begin", service: "feishu" },
      { kind: "poll", service: "feishu", deviceCode: "dev_1", interval: 5 },
      { kind: "poll", service: "lark", deviceCode: "dev_1", interval: 5 },
    ]);
    expect(h.bridge.getState()).toEqual({
      configured: true,
      service: "lark",
      appId: "cli_lark",
      ownerOpenId: "ou_lark",
      assistantId: "lead",
      status: "idle",
    });
    expect(h.calls).toEqual([
      {
        assistantId: "lead",
        method: "start",
        args: [{ service: "lark", appId: "cli_lark", appSecret: "sec_lark" }],
      },
    ]);
    expect(h.secrets.get("bot-feishu-app-secret:lead")).toEqual(encoder.encode("sec_lark"));
    const saved = yield* h.fs.readFileString(h.join(h.baseDir, "bot", "feishu.json"));
    expect(JSON.parse(saved)).toEqual({
      version: 2,
      bots: {
        lead: {
          service: "lark",
          appId: "cli_lark",
          ownerOpenId: "ou_lark",
        },
      },
    });

    // Only what is said after the scan reaches Feishu.
    h.client.onStatusChange("connected");
    h.sync();
    h.messages.push(fromFeishu(3, "绑定后的消息", "om_new"), doneAnswer(4, 3, "新回答"));
    h.sync();
    yield* h.waitFor(() => reached(sentCards(h), 1));
    expect(sentCards(h).map(textOf)).toEqual(["新回答"]);
  }),
);

it.effect("stops polling a QR code that was cancelled or unbound", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    yield* connected(h);
    yield* h.bridge.startRegistration({ service: "feishu" });
    yield* h.bridge.cancelRegistration();
    expect(registrationOf(h)).toBeUndefined();

    yield* h.bridge.startRegistration({ service: "feishu" });
    yield* h.bridge.disconnect();
    yield* TestClock.adjust("10 minutes");
    expect(h.requests.map((request) => request.kind)).toEqual(["begin", "begin"]);
    expect(registrationOf(h)).toBeUndefined();
  }),
);

it.effect("ends a QR code that was not scanned in time without polling past its deadline", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    h.begins.push(beginResult("feishu", { expiresIn: 10 }));
    yield* h.bridge.startRegistration({ service: "feishu" });
    yield* TestClock.adjust("5 seconds");
    yield* TestClock.adjust("5 seconds");
    yield* h.waitFor(() => (registrationOf(h)?.status === "expired" ? true : undefined));
    expect(pollCount(h)).toBe(1);
    expect(registrationOf(h)).toEqual({
      status: "expired",
      service: "feishu",
      userCode: "ABCD-1234",
      verificationUrl: "https://open.feishu.cn/page/cli?user_code=ABCD-1234&from=xdt-maker",
      expiresAt: 10_000,
      error: "二维码已过期，请重新生成",
    });
  }),
);

it.effect(
  "shows why a scan was refused or could not be checked, then starts the next attempt clean",
  () =>
    Effect.gen(function* () {
      const h = yield* harness();
      h.polls.push({ status: "denied", message: "用户已取消授权" });
      yield* h.bridge.startRegistration({ service: "lark" });
      yield* Effect.all([
        TestClock.adjust("5 seconds"),
        h.waitFor(() => (registrationOf(h)?.status === "error" ? true : undefined)),
      ]);
      expect(registrationOf(h)).toMatchObject({
        status: "error",
        service: "lark",
        verificationUrl: "https://open.larksuite.com/page/cli?user_code=ABCD-1234&from=xdt-maker",
        error: "用户已取消授权",
      });
      expect(h.bridge.getState().configured).toBe(false);

      h.polls.push("fetch failed");
      yield* h.bridge.startRegistration({ service: "feishu" });
      yield* Effect.all([
        TestClock.adjust("5 seconds"),
        h.waitFor(() => (registrationOf(h)?.error === "fetch failed" ? true : undefined)),
      ]);
      expect(registrationOf(h)).toMatchObject({ status: "error", error: "fetch failed" });

      h.begins.push("飞书暂不可用");
      expect(yield* Effect.flip(h.bridge.startRegistration({ service: "feishu" }))).toBe(
        "飞书暂不可用",
      );
      expect(registrationOf(h)).toBeUndefined();
    }),
);

it("registers through Feishu's device-code endpoint and words the link for the chosen service", async () => {
  const posted: Array<{ url: string; form: Record<string, string> }> = [];
  const postForm: FeishuHttpPostForm = async (url, form) => {
    posted.push({ url, form: Object.fromEntries(form) });
    return posted.length === 1
      ? {
          status: 200,
          body: { device_code: "dev_1", user_code: "ABCD-1234", expires_in: 300, interval: 5 },
        }
      : {
          status: 400,
          body: { error: "authorization_pending", user_info: { tenant_brand: "lark" } },
        };
  };

  const begin = await beginFeishuAppRegistration("lark", postForm);
  expect(posted[0]).toEqual({
    url: "https://accounts.feishu.cn/oauth/v1/app/registration",
    form: {
      action: "begin",
      archetype: "PersonalAgent",
      auth_method: "client_secret",
      request_user_info: "open_id tenant_brand",
    },
  });
  expect(begin).toEqual({
    deviceCode: "dev_1",
    userCode: "ABCD-1234",
    verificationUrl: "https://open.larksuite.com/page/cli?user_code=ABCD-1234&from=xdt-maker",
    expiresIn: 300,
    interval: 5,
  });
  expect(await pollFeishuAppRegistration("lark", "dev_1", 5, postForm)).toEqual({
    status: "pending",
    tenantBrand: "lark",
  });
  expect(posted[1]).toEqual({
    url: "https://accounts.larksuite.com/oauth/v1/app/registration",
    form: { action: "poll", device_code: "dev_1" },
  });
});

it.each([
  {
    name: "the app once the person confirms",
    response: {
      status: 200,
      body: {
        client_id: "cli_1",
        client_secret: "sec_1",
        user_info: { open_id: "ou_1", tenant_brand: "feishu" },
      },
    },
    result: {
      status: "success",
      result: {
        clientId: "cli_1",
        clientSecret: "sec_1",
        ownerOpenId: "ou_1",
        tenantBrand: "feishu",
      },
    },
  },
  {
    name: "a slower polling pace",
    response: { status: 400, body: { error: "slow_down" } },
    result: { status: "slow_down", interval: 10 },
  },
  {
    name: "a refusal",
    response: { status: 400, body: { error: "access_denied", error_description: "不了" } },
    result: { status: "denied", message: "不了" },
  },
  {
    name: "a code that expired",
    response: { status: 400, body: { error: "expired_token" } },
    result: { status: "expired", message: "二维码已过期，请重新生成" },
  },
  {
    name: "an outage",
    response: { status: 503, body: {} },
    result: { status: "error", message: "HTTP 503" },
  },
])("reads a poll answer as $name", async ({ response, result }) => {
  expect(await pollFeishuAppRegistration("feishu", "dev_1", 5, async () => response)).toEqual(
    result,
  );
});

it("lets the first verdict settle a Feishu connection", () => {
  const verdicts: Array<[string, string | undefined]> = [];
  const detector = new FeishuConflictDetector((kind, message) => verdicts.push([kind, message]), {
    readyTimeoutMs: 60_000,
  });
  detector.markReady();
  detector.markReconnecting();
  detector.markConflict("late");
  expect(verdicts).toEqual([["connected", undefined]]);
  expect(detector.getVerdict()).toBe("connected");
  detector.dispose();

  const conflicting = new FeishuConflictDetector(
    (kind, message) => verdicts.push([kind, message]),
    {
      readyTimeoutMs: 60_000,
    },
  );
  conflicting.markReconnecting();
  conflicting.markReconnecting();
  conflicting.markConflict();
  expect(conflicting.getVerdict()).toBe("conflict");
  expect(verdicts.at(-1)).toEqual(["conflict", "该飞书应用已在其他设备连接"]);
  conflicting.dispose();
});

it.effect(
  "runs independent Feishu bots per assistant and isolates routing, notifications, and disconnect",
  () =>
    Effect.gen(function* () {
      const h = yield* harness();

      yield* h.bridge.connect({
        service: "feishu",
        appId: "cli_lead",
        appSecret: "sec_lead",
        assistantId: "lead",
      });
      yield* h.bridge.connect({
        service: "lark",
        appId: "cli_dev",
        appSecret: "sec_dev",
        assistantId: "dev",
      });

      h.clientOf("lead").onOwnerClaimed("ou_lead");
      h.clientOf("lead").onStatusChange("connected");
      h.clientOf("dev").onOwnerClaimed("ou_dev");
      h.clientOf("dev").onStatusChange("connected");
      yield* h.flush();

      expect(h.bridge.getStates()).toEqual({
        lead: {
          configured: true,
          service: "feishu",
          appId: "cli_lead",
          ownerOpenId: "ou_lead",
          assistantId: "lead",
          status: "connected",
        },
        dev: {
          configured: true,
          service: "lark",
          appId: "cli_dev",
          ownerOpenId: "ou_dev",
          assistantId: "dev",
          status: "connected",
        },
      });

      // Inbound messages route to each assistant's own DM channel.
      h.emit(
        inbound("om_lead_1", "给主管的话", { appId: "cli_lead", senderOpenId: "ou_lead" }),
        "lead",
      );
      h.emit(
        inbound("om_dev_1", "给开发的话", { appId: "cli_dev", senderOpenId: "ou_dev" }),
        "dev",
      );
      yield* h.flush();
      expect(h.commands.filter((cmd) => cmd.type === "postMessage")).toEqual([
        {
          type: "postMessage",
          channelId: dmChannelIdOf("lead"),
          text: "给主管的话",
          clientRef: "feishu:om_lead_1",
        },
        {
          type: "postMessage",
          channelId: dmChannelIdOf("dev"),
          text: "给开发的话",
          clientRef: "feishu:om_dev_1",
        },
      ]);

      // Outbound replies go only to the matching assistant's Feishu bot.
      h.messages.push(
        fromFeishu(1, "给主管的话", "om_lead_1"),
        doneAnswer(2, 1, "主管收到"),
        said(1, "user", {
          channelId: dmChannelIdOf("dev"),
          text: "给开发的话",
          clientRef: feishuClientRefOf("om_dev_1"),
        }),
        said(2, "dev", {
          channelId: dmChannelIdOf("dev"),
          replyTo: 1,
          text: "开发收到",
          card: { kind: "answer", state: "done", notes: [] },
        }),
      );
      h.sync();
      yield* h.waitFor(() => reached(callsOf(h, "sendCard"), 2));

      const leadCards = callsOf(h, "sendCard").filter((call) => call.assistantId === "lead");
      const devCards = callsOf(h, "sendCard").filter((call) => call.assistantId === "dev");
      expect(
        leadCards.map((call) => [call.args[0], textOf(call.args[1] as Record<string, unknown>)]),
      ).toEqual([["ou_lead", "主管收到"]]);
      expect(
        devCards.map((call) => [call.args[0], textOf(call.args[1] as Record<string, unknown>)]),
      ).toEqual([["ou_dev", "开发收到"]]);

      // Proactive notifications route to the speaker's bot and fall back to lead for unconfigured assistants.
      yield* h.bridge.notifyOwner("开发提醒", "dev");
      yield* h.bridge.notifyOwner("未绑定助手提醒", "other" as BotAssistantId);
      expect(
        callsOf(h, "sendText").map((call) => [call.assistantId, call.args[0], call.args[1]]),
      ).toEqual([
        ["dev", "ou_dev", "开发提醒"],
        ["lead", "ou_lead", "未绑定助手提醒"],
      ]);

      // Disconnecting dev leaves lead intact on disk and across restarts.
      yield* h.bridge.disconnect("dev");
      expect(Object.keys(h.bridge.getStates())).toEqual(["lead"]);
      expect(h.secrets.has("bot-feishu-app-secret:dev")).toBe(false);
      expect(h.secrets.get("bot-feishu-app-secret:lead")).toEqual(encoder.encode("sec_lead"));

      const restarted = yield* harness({ baseDir: h.baseDir, secrets: h.secrets });
      yield* restarted.bridge.loadAndAutoConnect();
      expect(Object.keys(restarted.bridge.getStates())).toEqual(["lead"]);
      expect(restarted.bridge.getState("lead").appId).toBe("cli_lead");
      expect(restarted.bridge.getState("dev").configured).toBe(false);
    }),
);

it.effect("rejects binding the same Feishu App ID to two assistants at once", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    yield* h.bridge.connect({
      service: "feishu",
      appId: "cli_shared",
      appSecret: "sec_1",
      assistantId: "lead",
    });

    const failure = yield* Effect.flip(
      h.bridge.connect({
        service: "feishu",
        appId: "cli_shared",
        appSecret: "sec_2",
        assistantId: "dev",
      }),
    );
    expect(failure).toContain("cli_shared" in {} ? "" : "lead");
    expect(h.bridge.getState("lead").configured).toBe(true);
    expect(h.bridge.getState("dev").configured).toBe(false);
  }),
);

it.effect("migrates legacy single-bot feishu.json and secret key to per-assistant storage", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    const botDir = h.join(h.baseDir, "bot");
    yield* h.fs.makeDirectory(botDir, { recursive: true });
    yield* h.fs.writeFileString(
      h.join(botDir, "feishu.json"),
      JSON.stringify({
        service: "feishu",
        appId: "cli_legacy",
        ownerOpenId: "ou_legacy",
        assistantId: "dev",
      }),
    );
    h.secrets.set("bot-feishu-app-secret", encoder.encode("legacy_secret"));

    yield* h.bridge.loadAndAutoConnect();
    expect(h.bridge.getState("dev")).toEqual({
      configured: true,
      service: "feishu",
      appId: "cli_legacy",
      ownerOpenId: "ou_legacy",
      assistantId: "dev",
      status: "idle",
    });
    expect(h.secrets.get("bot-feishu-app-secret:dev")).toEqual(encoder.encode("legacy_secret"));
    expect(h.secrets.has("bot-feishu-app-secret")).toBe(false);
    const persisted = JSON.parse(yield* h.fs.readFileString(h.join(botDir, "feishu.json")));
    expect(persisted).toEqual({
      version: 2,
      bots: {
        dev: {
          service: "feishu",
          appId: "cli_legacy",
          ownerOpenId: "ou_legacy",
        },
      },
    });
  }),
);
