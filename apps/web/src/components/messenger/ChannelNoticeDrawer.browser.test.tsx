import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ChannelNoticeDrawer } from "./ChannelNoticeDrawer";
import type { MxRoom, MxSpace } from "./messengerModel";
import "./messenger.css";

const NOW = 1_700_000_000_000;

const BASE_ROOM: MxRoom = {
  id: "ch-dev",
  kind: "channel",
  title: "客户端研发群",
  members: ["me", "lead"],
  lastAt: NOW,
  unread: 0,
};

const BASE_SPACE: MxSpace = {
  assistants: [
    {
      id: "lead",
      name: "主管",
      tagline: "拆解需求并派活",
      canDispatch: true,
      ink: "#3b82f6",
      shape: "squircle",
    },
  ],
  rooms: [BASE_ROOM],
  messages: [],
  bindings: [],
  now: NOW,
};

describe("ChannelNoticeDrawer", () => {
  it("renders empty state, lets the user insert a snippet, and saves the notice", async () => {
    const onSave = vi.fn();
    const onClose = vi.fn();

    await using screen = await render(
      <div className="mx-root" style={{ width: 320, height: 560 }}>
        <ChannelNoticeDrawer
          space={BASE_SPACE}
          room={BASE_ROOM}
          now={NOW}
          onSave={onSave}
          onClose={onClose}
        />
      </div>,
      { router: false },
    );

    await expect.element(screen.getByText("还没有群公告")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "写一条群公告" }));

    await userEvent.click(screen.getByRole("button", { name: "+ 项目目录" }));
    const textarea = screen.getByRole("textbox", { name: "群公告内容" });
    await expect.element(textarea).toHaveValue("## 项目目录\n- 主仓库：`/path/to/repo`\n");

    await userEvent.click(screen.getByRole("button", { name: /保存/ }));
    expect(onSave).toHaveBeenCalledWith("ch-dev", "## 项目目录\n- 主仓库：`/path/to/repo`");
  });

  it("renders persisted notice metadata and requires two clicks to clear", async () => {
    const onSave = vi.fn();
    const roomWithNotice: MxRoom = {
      ...BASE_ROOM,
      notice: "## 项目目录\n- `/Volumes/work/t3-mira-bot`",
      noticeUpdatedAt: NOW - 60_000,
      noticeUpdatedBy: "lead",
    };

    await using screen = await render(
      <div className="mx-root" style={{ width: 320, height: 560 }}>
        <ChannelNoticeDrawer
          space={{ ...BASE_SPACE, rooms: [roomWithNotice] }}
          room={roomWithNotice}
          now={NOW}
          onSave={onSave}
          onClose={vi.fn()}
        />
      </div>,
      { router: false },
    );

    await expect.element(screen.getByText("已注入全群频道助手")).toBeVisible();
    await expect.element(screen.getByText(/由 主管 更新/)).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "清空" }));
    expect(onSave).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "确认清空" }));
    expect(onSave).toHaveBeenCalledWith("ch-dev", null);
  });
});
