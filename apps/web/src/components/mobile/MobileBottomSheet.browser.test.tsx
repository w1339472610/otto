import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { dragTouch } from "../../../test/dragTouch";
import { render } from "../../../test/render";
import { MobileBottomSheet, MobileBottomSheetItem } from "./MobileBottomSheet";

it("closes when dragged down past the dismiss threshold", async () => {
  const onOpenChange = vi.fn();
  await using _screen = await render(
    <MobileBottomSheet open onOpenChange={onOpenChange} title="Supervisor">
      <MobileBottomSheetItem label="Copy text" onClick={() => {}} />
    </MobileBottomSheet>,
  );
  await expect.element(page.getByRole("dialog")).toBeVisible();
  const popup = page.getByRole("dialog").element();
  await dragTouch(popup, { dx: 0, dy: 200 });
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it("springs back after a short slow drag without closing", async () => {
  const onOpenChange = vi.fn();
  await using _screen = await render(
    <MobileBottomSheet open onOpenChange={onOpenChange} title="Supervisor">
      <MobileBottomSheetItem label="Copy text" onClick={() => {}} />
    </MobileBottomSheet>,
  );
  const popup = page.getByRole("dialog").element();
  await dragTouch(popup, { dx: 0, dy: 20, steps: 4, stepDelayMs: 40 });
  expect(onOpenChange).not.toHaveBeenCalled();
});

it("keeps horizontal drags for the sheet content instead of dismissing", async () => {
  const onOpenChange = vi.fn();
  await using _screen = await render(
    <MobileBottomSheet open onOpenChange={onOpenChange} title="Supervisor">
      <MobileBottomSheetItem label="Copy text" onClick={() => {}} />
    </MobileBottomSheet>,
  );
  const popup = page.getByRole("dialog").element();
  await dragTouch(popup, { dx: -160, dy: 0 });
  expect(onOpenChange).not.toHaveBeenCalled();
});
