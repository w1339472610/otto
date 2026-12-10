import { describe, expect, it } from "vite-plus/test";

import { buildSearchSnippet, searchSpaceMessages, tokenizeSearchQuery } from "./channelSearch";
import { ME, type MxRoom, type MxSpace } from "./messengerModel";

const ROOM_A: MxRoom = {
  id: "dm-mira",
  kind: "dm",
  title: "主管",
  assistantId: "mira",
  members: [ME, "mira"],
  lastAt: 1000,
  unread: 0,
};

const ROOM_B: MxRoom = {
  id: "c-dev",
  kind: "channel",
  title: "研发频道",
  members: [ME, "mira"],
  lastAt: 2000,
  unread: 0,
};

const SPACE: MxSpace = {
  now: 10_000,
  assistants: [
    {
      id: "mira",
      name: "主管",
      tagline: "总调度",
      canDispatch: true,
      ink: "#8b6ff5",
      shape: "orb",
    },
  ],
  rooms: [ROOM_A, ROOM_B],
  messages: [
    {
      seq: 1,
      roomId: ROOM_A.id,
      by: ME,
      at: 1000,
      kind: "text",
      text: "帮我检查一下 Deploy 流水线配置",
    },
    {
      seq: 2,
      roomId: ROOM_A.id,
      by: "mira",
      at: 2000,
      kind: "answer",
      text: "已经排查完毕，是 CI 缓存导致的超时",
      fileRefs: [{ path: "/repo/deploy-pipeline.yml", name: "deploy-pipeline.yml" }],
    },
    {
      seq: 3,
      roomId: ROOM_B.id,
      by: "mira",
      at: 3000,
      kind: "dispatch",
      text: "派发了一个发布任务",
      task: {
        id: "t-1",
        title: "修复生产环境 Deploy 脚本",
        requesterId: "mira",
        doerId: "mira",
        roomId: ROOM_B.id,
        status: "done",
        brief: "",
        startedAt: 3000,
      },
    },
  ],
};

describe("channelSearch", () => {
  it("tokenizes whitespace-separated queries case-insensitively", () => {
    expect(tokenizeSearchQuery("  Deploy   CI  ")).toEqual(["deploy", "ci"]);
    expect(tokenizeSearchQuery("   ")).toEqual([]);
  });

  it("matches current room or all rooms across text, tasks, and file refs", () => {
    const inRoomA = searchSpaceMessages(SPACE, { query: "deploy", roomId: ROOM_A.id });
    expect(inRoomA.total).toBe(2);
    expect(inRoomA.hits.map((hit) => hit.seq)).toEqual([2, 1]);

    const inAll = searchSpaceMessages(SPACE, { query: "deploy" });
    expect(inAll.total).toBe(3);
    expect(inAll.hits.map((hit) => `${hit.roomId}:${hit.seq}`)).toEqual([
      "c-dev:3",
      "dm-mira:2",
      "dm-mira:1",
    ]);

    const multiToken = searchSpaceMessages(SPACE, { query: "deploy 流水线", roomId: ROOM_A.id });
    expect(multiToken.hits.map((hit) => hit.seq)).toEqual([1]);
  });

  it("windows long text around the first match and highlights all tokens", () => {
    const longText = `${"前文背景信息".repeat(12)} 这里出现了关键的 Deploy 错误详情 ${"后续补充说明".repeat(12)}`;
    const segments = buildSearchSnippet(longText, ["deploy", "错误"], 60);
    const matched = segments.filter((seg) => seg.match).map((seg) => seg.text);
    expect(matched).toEqual(["Deploy", "错误"]);
    const joined = segments.map((seg) => seg.text).join("");
    expect(joined.startsWith("…")).toBe(true);
    expect(joined.endsWith("…")).toBe(true);
  });
});
