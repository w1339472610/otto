import { describe, expect, it } from "vite-plus/test";

import {
  assistantMentions,
  fileMentions,
  insertMention,
  matchMentions,
  mentionAt,
  mentionKinds,
  mentionSections,
  sessionMentions,
  topicMentions,
} from "./mentions";
import {
  ME,
  type MxAssistant,
  type MxRoom,
  type MxSession,
  type MxSpace,
  type MxTask,
  type MxTaskStatus,
} from "./messengerModel";

const assistant = (id: string, name: string): MxAssistant => ({
  id,
  name,
  tagline: `${name}的简介`,
  canDispatch: false,
  ink: "#000",
  shape: "orb",
});
const session = (threadId: string, title: string): MxSession => ({ threadId, title });
const task = (id: string, title: string, rest: Partial<MxTask> = {}): MxTask => ({
  id,
  title,
  requesterId: "lead",
  doerId: "dev",
  roomId: "general",
  status: "running" satisfies MxTaskStatus,
  brief: "",
  startedAt: 0,
  ...rest,
});

const assistants = [
  assistant("lead", "主管"),
  assistant("dev", "开发助手"),
  assistant("qa", "主管 backup"),
];
const sessions = [
  session("t1", "修复登录 超时"),
  session("t2", "查天气"),
  session("t3", "重构 [T3] bot 界面"),
];
const topics = topicMentions([
  { task: task("k1", "查天气", { status: "done" }) },
  { task: task("k2", "按交接文档重构 T3 bot 界面", { archived: true }) },
]);

describe("mentionAt", () => {
  it("opens at a space, the start, or right after Chinese text, never inside a handle", () => {
    expect(mentionAt("@", 1)).toStrictEqual({ from: 0, query: "" });
    expect(mentionAt("看看 @主管 这个", 6)).toStrictEqual({ from: 3, query: "主管" });
    expect(mentionAt("看看@主管", 5)).toStrictEqual({ from: 2, query: "主管" });
    expect(mentionAt("你好 ＠会话", 6)).toStrictEqual({ from: 3, query: "会话" });
    expect(mentionAt("me@example.com", 14)).toBeNull();
    expect(mentionAt("看看 @主管 这个", 7)).toBeNull();
  });

  it("closes on a space, another @, or the bracket of a mention already picked", () => {
    expect(mentionAt("@主管 你好", 8)).toBeNull();
    expect(mentionAt("@主管@", 4)).toStrictEqual({ from: 3, query: "" });
    expect(mentionAt("@话题[按文档重构 bot 界面] ", 17)).toBeNull();
    expect(mentionAt("@话题[按文档重构 bot 界面]", 16)).toBeNull();
  });
});

describe("mention items", () => {
  it("inserts a name as it is and a session or topic by its kind and title", () => {
    const items = [...assistantMentions(assistants), ...sessionMentions(sessions), ...topics];
    expect(items.map((item) => item.insert)).toStrictEqual([
      "@主管",
      "@开发助手",
      "@主管 backup",
      "@会话[修复登录 超时]",
      "@会话[查天气]",
      "@会话[重构 T3 bot 界面]",
      "@话题[查天气]",
      "@话题[按交接文档重构 T3 bot 界面]",
    ]);
    expect(topics.map((topic) => topic.note)).toStrictEqual(["已完成", "已收尾"]);
    expect(mentionKinds(items)).toStrictEqual(["assistant", "session", "topic"]);
    expect(mentionKinds(topics)).toStrictEqual(["topic"]);
  });

  it("matches a title or a kind word, titles starting with the query first", () => {
    const items = [...assistantMentions(assistants), ...sessionMentions(sessions), ...topics];
    expect(matchMentions(items, "天气").map((item) => item.title)).toStrictEqual([
      "查天气",
      "查天气",
    ]);
    expect(matchMentions(items, "主管").map((item) => item.id)).toStrictEqual(["lead", "qa"]);
    expect(matchMentions(items, "会话").map((item) => item.kind)).toStrictEqual([
      "session",
      "session",
      "session",
    ]);
    expect(matchMentions(items, "T3").map((item) => item.title)).toStrictEqual([
      "重构 [T3] bot 界面",
      "按交接文档重构 T3 bot 界面",
    ]);
    expect(matchMentions(items, "没有这个")).toStrictEqual([]);
  });

  it("caps each kind in 全部 and lists all of a kind in its tab", () => {
    const many = sessionMentions(
      Array.from({ length: 5 }, (_, index) => session(`t${index}`, `会话 ${index}`)),
    );
    expect(mentionSections(many, "all")).toStrictEqual([
      { kind: "session", items: many.slice(0, 3), total: 5 },
    ]);
    expect(mentionSections(many, "session")).toStrictEqual([
      { kind: "session", items: many, total: 5 },
    ]);
    expect(mentionSections(many, "topic")).toStrictEqual([]);
  });

  it("offers one item per title: the one the server resolves a @ of it to", () => {
    const sameTitle = [
      session("new", "打招呼"),
      session("old", "打招呼"),
      session("spaced", " 打招呼 "),
      session("other", "查天气"),
    ];
    expect(sessionMentions(sameTitle).map((item) => item.id)).toStrictEqual(["new", "other"]);
    const work = [
      { task: task("newest", "查天气", { archived: true }) },
      { task: task("open", "查天气", { status: "running" }) },
      { task: task("oldest", "查天气", { archived: true }) },
      { task: task("other", "发布", { status: "queued" }) },
    ];
    expect(topicMentions(work).map((item) => [item.id, item.note])).toStrictEqual([
      ["open", "进行中"],
      ["other", "排队中"],
    ]);
    expect(
      topicMentions([
        { task: task("new", "查天气", { archived: true }) },
        { task: task("old", "查天气", { archived: true }) },
      ]).map((item) => item.id),
    ).toStrictEqual(["new"]);
  });

  it("replaces the @ and the query, then leaves a space unless one follows", () => {
    const item = sessionMentions(sessions)[0]!;
    expect(insertMention("看看 @修复登 后面", { from: 3, query: "修复登" }, item, 7)).toStrictEqual(
      {
        text: "看看 @会话[修复登录 超时] 后面",
        caret: 15,
      },
    );
    const lead = assistantMentions(assistants)[0]!;
    expect(insertMention("看看 @", { from: 3, query: "" }, lead, 4)).toStrictEqual({
      text: "看看 @主管 ",
      caret: 7,
    });
    expect(insertMention("看看 @ 世界", { from: 3, query: "" }, lead, 4)).toStrictEqual({
      text: "看看 @主管 世界",
      caret: 6,
    });
  });

  it("offers documents from the current channel and (in DM) from the current bot across rooms", () => {
    const channelRoom: MxRoom = {
      id: "ch-fde",
      kind: "channel",
      title: "FDE 企业提效",
      members: [ME, "dev"],
      lastAt: 20,
      unread: 0,
    };
    const dmRoom: MxRoom = {
      id: "dm-dev",
      kind: "dm",
      title: "开发助手",
      assistantId: "dev",
      members: [ME, "dev"],
      lastAt: 30,
      unread: 0,
    };
    const space: MxSpace = {
      now: 100,
      assistants,
      rooms: [channelRoom, dmRoom],
      messages: [
        {
          seq: 1,
          roomId: "ch-fde",
          by: "dev",
          at: 10,
          text: "交付物",
          kind: "answer",
          fileRefs: [{ path: "/Users/wcl/fde/report.md", name: "report.md" }],
        },
        {
          seq: 2,
          roomId: "dm-dev",
          by: "dev",
          at: 20,
          text: "私信里的文档",
          kind: "answer",
          fileRefs: [{ path: "/Users/wcl/dm/notes.md", name: "notes.md" }],
        },
        {
          seq: 3,
          roomId: "ch-fde",
          by: "lead",
          at: 15,
          text: "主管的文档",
          kind: "answer",
          fileRefs: [{ path: "/Users/wcl/fde/lead.md", name: "lead.md" }],
        },
        {
          seq: 4,
          roomId: "ch-fde",
          by: "dev",
          at: 16,
          text: "源码文件",
          kind: "answer",
          fileRefs: [{ path: "/Users/wcl/fde/AppSidebarLayout.tsx", name: "AppSidebarLayout.tsx" }],
        },
      ],
    };

    const channelDocs = fileMentions(space, channelRoom);
    expect(channelDocs.map((item) => item.insert)).toStrictEqual([
      "@文件[/Users/wcl/fde/lead.md]",
      "@文件[/Users/wcl/fde/report.md]",
    ]);
    expect(channelDocs.some((item) => item.title === "AppSidebarLayout.tsx")).toBe(false);

    const dmDocs = fileMentions(space, dmRoom);
    expect(dmDocs.map((item) => [item.title, item.insert])).toStrictEqual([
      ["notes.md", "@文件[/Users/wcl/dm/notes.md]"],
      ["report.md", "@文件[/Users/wcl/fde/report.md]"],
    ]);
    expect(dmDocs[1]?.note).toContain("FDE 企业提效");
    expect(matchMentions(dmDocs, "文档").length).toBe(2);
    expect(matchMentions(dmDocs, "report").map((item) => item.title)).toStrictEqual(["report.md"]);
  });
});
