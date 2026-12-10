import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ChannelMediaDrawer } from "./ChannelMediaDrawer";
import { ME, type MxRoom, type MxSpace } from "./messengerModel";

const room: MxRoom = {
  id: "c-fde",
  kind: "channel",
  title: "FDE 企业提效",
  members: [ME, "researcher"],
  lastAt: Date.parse("2026-12-06T08:48:00+08:00"),
  unread: 0,
};

const space: MxSpace = {
  assistants: [
    {
      id: "researcher",
      name: "调研员",
      tagline: "整理资料",
      canDispatch: false,
      ink: "#6d60e8",
      shape: "orb",
    },
  ],
  rooms: [room],
  docs: [
    {
      channelId: room.id,
      name: "询盘小样_素材与指令.md",
      relativePath: "询盘小样_素材与指令.md",
      path: "/Users/wcl/.t3/userdata/bot/docs/c-fde/询盘小样_素材与指令.md",
      sizeBytes: 2_048,
      updatedAt: Date.parse("2026-12-06T08:48:00+08:00"),
    },
  ],
  messages: [
    {
      seq: 10,
      roomId: room.id,
      by: "researcher",
      at: Date.parse("2026-12-04T21:42:00+08:00"),
      text: "查看 [FDE 方案](https://example.com/fde)",
      kind: "answer",
      files: [
        {
          attachment: {
            type: "file",
            id: "att-1",
            name: "FDE一页纸_客户版_v1.pdf",
            mimeType: "application/pdf",
            sizeBytes: 144_719,
          },
        },
      ],
      pictures: [{ name: "preview.png", hue: 210 }],
    },
    {
      seq: 22,
      roomId: room.id,
      thread: 10,
      by: "researcher",
      at: Date.parse("2026-12-06T08:48:00+08:00"),
      text: "交付文档已生成，顺便改了 `/Volumes/work/t3-mira-bot/apps/web/src/Sidebar.tsx`",
      kind: "answer",
      fileRefs: [
        {
          path: "/Users/wcl/.t3/bot/workspaces/dev/index.html",
          name: "index.html",
        },
      ],
    },
  ],
  now: Date.parse("2026-12-06T12:00:00+08:00"),
};

it("lists channel docs and uploaded attachments, hides arbitrary turn files, switches tabs, and jumps to source message", async () => {
  const onJumpToMessage = vi.fn();

  await using screen = await render(
    <ChannelMediaDrawer
      space={space}
      room={room}
      userName="你"
      onJumpToMessage={onJumpToMessage}
      onClose={vi.fn()}
    />,
    { router: false },
  );

  await expect.element(screen.getByText("询盘小样_素材与指令.md")).toBeVisible();
  await expect.element(screen.getByText("FDE一页纸_客户版_v1.pdf")).toBeVisible();
  await expect.element(screen.getByText("2026年12月")).toBeVisible();
  await expect.element(screen.getByText("index.html")).not.toBeInTheDocument();
  await expect.element(screen.getByText("Sidebar.tsx")).not.toBeInTheDocument();

  const jumpButtons = screen.getByRole("button", { name: "定位到消息" });
  await userEvent.click(jumpButtons.first());
  expect(onJumpToMessage).toHaveBeenCalledWith(10, undefined);

  await userEvent.click(screen.getByRole("tab", { name: /图片/ }));
  await expect.element(screen.getByRole("button", { name: "preview.png" })).toBeVisible();

  await userEvent.click(screen.getByRole("tab", { name: /链接/ }));
  await expect.element(screen.getByText("FDE 方案")).toBeVisible();
});
