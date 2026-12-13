import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { dragTouch } from "../../../test/dragTouch";
import { render } from "../../../test/render";
import { MobileLeftDrawer } from "./MobileLeftDrawer";

it("closes when dragged left past the dismiss threshold", async () => {
  const onOpenChange = vi.fn();
  await using _screen = await render(<MobileLeftDrawer open onOpenChange={onOpenChange} />);
  await expect.element(page.getByRole("dialog")).toBeVisible();
  const popup = page.getByRole("dialog").element();
  await dragTouch(popup, { dx: -160, dy: 0 });
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it("springs back after a short slow drag without closing", async () => {
  const onOpenChange = vi.fn();
  await using _screen = await render(<MobileLeftDrawer open onOpenChange={onOpenChange} />);
  const popup = page.getByRole("dialog").element();
  await dragTouch(popup, { dx: -20, dy: 0, steps: 4, stepDelayMs: 40 });
  expect(onOpenChange).not.toHaveBeenCalled();
});

it("keeps vertical scrolling gestures instead of dismissing", async () => {
  const onOpenChange = vi.fn();
  await using _screen = await render(<MobileLeftDrawer open onOpenChange={onOpenChange} />);
  const popup = page.getByRole("dialog").element();
  await dragTouch(popup, { dx: 0, dy: 160 });
  expect(onOpenChange).not.toHaveBeenCalled();
});
