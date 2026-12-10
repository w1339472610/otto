import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ChannelSearchDrawer } from "./ChannelSearchDrawer";
import { ME, type MxRoom, type MxSpace } from "./messengerModel";
import type { BotSpaceConnection } from "./useBotSpace";

const ROOM_MAIN: MxRoom = {
  id: "dm-mira",
  kind: "dm",
  title: "主管",
  assistantId: "mira",
  members: [ME, "mira"],
  lastAt: Date.parse("2026-12-06T09:00:00+08:00"),
  unread: 0,
};

const ROOM_OTHER: MxRoom = {
  id: "c-dev",
  kind: "channel",
  title: "研发频道",
  members: [ME, "mira"],
  lastAt: Date.parse("2026-12-06T10:00:00+08:00"),
  unread: 0,
};

const SPACE: MxSpace = {
  now: Date.parse("2026-12-06T12:00:00+08:00"),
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
  rooms: [ROOM_MAIN, ROOM_OTHER],
  messages: [
    {
      seq: 11,
      roomId: ROOM_MAIN.id,
      by: ME,
      at: Date.parse("2026-12-06T09:00:00+08:00"),
      kind: "text",
      text: "请帮我整理发布清单和回滚步骤",
    },
    {
      seq: 12,
      roomId: ROOM_MAIN.id,
      thread: 11,
      by: "mira",
      at: Date.parse("2026-12-06T09:05:00+08:00"),
      kind: "answer",
      text: "发布清单已补充灰度验证环节",
    },
    {
      seq: 20,
      roomId: ROOM_OTHER.id,
      by: "mira",
      at: Date.parse("2026-12-06T10:00:00+08:00"),
      kind: "answer",
      text: "跨频道的发布清单同步完成",
    },
  ],
};

it("searches current room, switches to all rooms, highlights matches, and jumps to messages", async () => {
  const onJumpToMessage = vi.fn();

  await using screen = await render(
    <ChannelSearchDrawer
      space={SPACE}
      room={ROOM_MAIN}
      now={SPACE.now}
      userName="你"
      demo
      onJumpToMessage={onJumpToMessage}
      onClose={vi.fn()}
    />,
    { router: false },
  );

  const input = screen.getByRole("searchbox", { name: "搜索聊天记录关键词" });
  await userEvent.fill(input, "发布清单");

  await expect.element(screen.getByText("2 条结果")).toBeVisible();
  await expect.element(screen.getByText("话题")).toBeVisible();

  // Click the thread result first (newest)
  await userEvent.click(screen.getByText(/已补充灰度验证环节/));
  expect(onJumpToMessage).toHaveBeenCalledWith(ROOM_MAIN.id, 12, 11);

  // Switch scope to all rooms
  await userEvent.click(screen.getByRole("tab", { name: "全部对话" }));
  await expect.element(screen.getByText("3 条结果")).toBeVisible();
  await userEvent.click(screen.getByText(/跨频道的/));
  expect(onJumpToMessage).toHaveBeenCalledWith(ROOM_OTHER.id, 20, undefined);
});

it("merges full-history results returned by botSpace.searchMessages", async () => {
  const onJumpToMessage = vi.fn();
  const searchMessages = vi.fn(async () => ({
    messages: [
      {
        seq: 3,
        channelId: ROOM_MAIN.id,
        by: "mira",
        text: "更早的历史归档记录",
        mentions: [],
        createdAt: "2026-11-01T08:00:00.000Z",
      },
    ],
    total: 1,
  }));
  const botSpace: BotSpaceConnection = {
    snapshot: null,
    error: null,
    command: vi.fn(async () => null),
    searchMessages,
  };

  await using screen = await render(
    <ChannelSearchDrawer
      space={SPACE}
      room={ROOM_MAIN}
      now={SPACE.now}
      userName="你"
      botSpace={botSpace}
      onJumpToMessage={onJumpToMessage}
      onClose={vi.fn()}
    />,
    { router: false },
  );

  const input = screen.getByRole("searchbox", { name: "搜索聊天记录关键词" });
  await userEvent.fill(input, "归档");

  await expect.element(screen.getByText("1 条结果")).toBeVisible();
  await userEvent.click(screen.getByText(/更早的历史/));
  expect(searchMessages).toHaveBeenCalledWith({
    query: "归档",
    channelId: ROOM_MAIN.id,
    limit: 80,
  });
  expect(onJumpToMessage).toHaveBeenCalledWith(ROOM_MAIN.id, 3, undefined);
});
