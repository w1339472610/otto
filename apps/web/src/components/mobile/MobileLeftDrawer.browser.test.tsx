import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { dragTouch } from "../../../test/dragTouch";
import { render } from "../../../test/render";
import type { MxAssistant } from "../messenger/messengerModel";
import { MobileLeftDrawer } from "./MobileLeftDrawer";

const SAMPLE_ASSISTANTS: ReadonlyArray<MxAssistant> = [
  {
    id: "lead",
    name: "Lead",
    tagline: "Coordinator",
    canDispatch: true,
    ink: "#a78bfa",
    shape: "squircle",
  },
  {
    id: "dev",
    name: "Dev",
    tagline: "Engineer",
    canDispatch: false,
    ink: "#fb923c",
    shape: "squircle",
  },
];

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

it("groups quick-jump assistants with manage all link and toggles light/dark appearance", async () => {
  const onOpenChange = vi.fn();
  const onOpenAssistantRoom = vi.fn();
  const onOpenAssistantsSettings = vi.fn();
  const onPrimaryCreate = vi.fn();

  await using _screen = await render(
    <MobileLeftDrawer
      open
      onOpenChange={onOpenChange}
      assistants={SAMPLE_ASSISTANTS}
      onOpenAssistantRoom={onOpenAssistantRoom}
      onOpenAssistantsSettings={onOpenAssistantsSettings}
      onPrimaryCreate={onPrimaryCreate}
      primaryCreateLabel="New"
    />,
  );

  await expect.element(page.getByRole("button", { name: "Lead" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: /Manage all assistants/ })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Light" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Dark" })).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Lead" }));
  expect(onOpenAssistantRoom).toHaveBeenCalledWith("lead");
  expect(onOpenChange).toHaveBeenCalledWith(false);

  await userEvent.click(page.getByRole("button", { name: /Manage all assistants/ }));
  expect(onOpenAssistantsSettings).toHaveBeenCalledTimes(1);

  await userEvent.click(page.getByRole("button", { name: "New" }));
  expect(onPrimaryCreate).toHaveBeenCalledTimes(1);
});
