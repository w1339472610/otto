import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ChannelSummaryDrawer } from "./ChannelSummaryDrawer";
import { FlashContext } from "./messengerContext";
import type { MxRoom, MxSpace } from "./messengerModel";

const FIXED_NOW = 1_760_000_000_000;

function makeRoom(summaryText?: string): MxRoom {
  return {
    id: "room-1",
    kind: "channel",
    title: "测试频道",
    members: [],
    lastAt: FIXED_NOW - 120_000,
    unread: 0,
    ...(summaryText === undefined
      ? {}
      : {
          summary: {
            text: summaryText,
            lastSummarizedSeq: 18,
            updatedAt: FIXED_NOW - 60_000,
            updatedBy: "manual",
          },
        }),
  };
}

function makeSpace(room: MxRoom): MxSpace {
  return {
    assistants: [],
    rooms: [room],
    messages: [],
    now: FIXED_NOW,
  };
}

describe("ChannelSummaryDrawer", () => {
  it("renders summary markdown live in place, edits immediately, and saves or reverts cleanly", async () => {
    const onSave = vi.fn<(roomId: string, text: string) => void>();
    const flash = vi.fn<(msg: string) => void>();
    const initial = "## 当前目标\n\n- **重点**：检查 `styles.css:35`";
    const room = makeRoom(initial);

    await using screen = await render(
      <FlashContext.Provider value={flash}>
        <ChannelSummaryDrawer
          space={makeSpace(room)}
          room={room}
          now={FIXED_NOW}
          summarizing={false}
          onSummarize={() => {}}
          onSave={onSave}
          onClose={() => {}}
        />
      </FlashContext.Provider>,
    );

    expect(screen.container.querySelector("textarea")).toBeNull();
    expect(screen.container.querySelector("h2")?.textContent).toBe("当前目标");
    expect(screen.container.querySelector("strong")?.textContent).toBe("重点");
    expect(screen.container.querySelector("code")?.textContent).toBe("styles.css:35");
    expect(screen.container.textContent).not.toContain("有未保存的修改");

    const editorEl = screen.container.querySelector(".ProseMirror") as HTMLElement;
    await userEvent.click(editorEl);
    await userEvent.keyboard("{Control>}{End}{/Control}{Enter}{Enter}## 新增章节");

    await expect
      .poll(() =>
        Array.from(screen.container.querySelectorAll("h2")).map((node) => node.textContent),
      )
      .toContain("新增章节");

    const cancelButton = page.getByRole("button", { name: "取消" });
    const saveButton = page.getByRole("button", { name: "保存" });
    await expect.element(cancelButton).toBeVisible();
    await expect.element(saveButton).toBeVisible();

    await userEvent.click(cancelButton);
    await expect
      .poll(() =>
        Array.from(screen.container.querySelectorAll("h2")).map((node) => node.textContent),
      )
      .toEqual(["当前目标"]);

    await userEvent.click(editorEl);
    await userEvent.keyboard("{Control>}{End}{/Control}{Enter}{Enter}## 已更新结论");
    await expect
      .poll(() =>
        Array.from(screen.container.querySelectorAll("h2")).map((node) => node.textContent),
      )
      .toContain("已更新结论");

    await userEvent.click(page.getByRole("button", { name: "保存" }));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]?.[0]).toBe("room-1");
    expect(onSave.mock.calls[0]?.[1]).toContain("## 已更新结论");
    expect(flash).toHaveBeenCalledWith("频道总结已保存");
  });

  it("opens a live-rendered template editor from empty state when clicking 手动编写", async () => {
    const room = makeRoom(undefined);

    await using screen = await render(
      <FlashContext.Provider value={() => {}}>
        <ChannelSummaryDrawer
          space={makeSpace(room)}
          room={room}
          now={FIXED_NOW}
          summarizing={false}
          onSummarize={() => {}}
          onSave={() => {}}
          onClose={() => {}}
        />
      </FlashContext.Provider>,
    );

    await userEvent.click(page.getByRole("button", { name: "手动编写" }));

    await expect
      .poll(() =>
        Array.from(screen.container.querySelectorAll("h2")).map((node) => node.textContent),
      )
      .toEqual(["当前目标", "已拍板结论", "进行中与待办", "关键背景"]);
    await expect.element(page.getByRole("button", { name: "保存" })).toBeVisible();
  });
});
