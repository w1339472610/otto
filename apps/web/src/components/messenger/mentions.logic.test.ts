import { describe, expect, it } from "vite-plus/test";

import { assistantMentions, insertMention, matchMentions, mentionAt } from "./mentions";
import type { MxAssistant } from "./messengerModel";

const assistant = (id: string, name: string): MxAssistant => ({
  id,
  name,
  tagline: `${name}的简介`,
  canDispatch: false,
  ink: "#000",
  shape: "orb",
});

const assistants = [
  assistant("lead", "主管"),
  assistant("dev", "开发助手"),
  assistant("qa", "主管 backup"),
];

describe("mentionAt", () => {
  it("opens at a space, the start, or right after Chinese text, never inside a handle", () => {
    expect(mentionAt("@", 1)).toStrictEqual({ from: 0, query: "" });
    expect(mentionAt("看看 @主管 这个", 6)).toStrictEqual({ from: 3, query: "主管" });
    expect(mentionAt("看看@主管", 5)).toStrictEqual({ from: 2, query: "主管" });
    expect(mentionAt("你好 ＠开发", 6)).toStrictEqual({ from: 3, query: "开发" });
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
  it("builds assistant mention items with @name inserts", () => {
    const items = assistantMentions(assistants);
    expect(items.map((item) => item.insert)).toStrictEqual(["@主管", "@开发助手", "@主管 backup"]);
  });

  it("matches assistants by name with prefix matches first", () => {
    const items = assistantMentions([
      assistant("ops", "值班主管"),
      assistant("dev", "开发助手"),
      assistant("lead", "主管"),
    ]);
    expect(matchMentions(items, "主管").map((item) => item.id)).toStrictEqual(["lead", "ops"]);
    expect(matchMentions(items, "开发").map((item) => item.id)).toStrictEqual(["dev"]);
    expect(matchMentions(items, "没有这个")).toStrictEqual([]);
  });

  it("replaces the @ and the query, then leaves a space unless one follows", () => {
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
});
