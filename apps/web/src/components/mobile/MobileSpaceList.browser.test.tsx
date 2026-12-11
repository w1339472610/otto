import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ME, type MxAssistant, type MxSpace } from "../messenger/messengerModel";
import { MobileSpaceList } from "./MobileSpaceList";
import { MobileTabDock } from "./MobileTabDock";

async function withViewport(width: number, height: number): Promise<AsyncDisposable> {
  const previous = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(width, height);
  return {
    [Symbol.asyncDispose]: () => page.viewport(previous.width, previous.height),
  };
}

const LEAD: MxAssistant = {
  id: "lead",
  name: "Otto Lead",
  tagline: "Coordinator",
  canDispatch: true,
  ink: "#8b5cf6",
  shape: "orb",
};

const CODER: MxAssistant = {
  id: "coder",
  name: "Coder",
  tagline: "Writes code",
  canDispatch: false,
  ink: "#f08a2c",
  shape: "squircle",
};

function makeSpace(): MxSpace {
  return {
    now: 10_000,
    assistants: [LEAD, CODER],
    rooms: [
      {
        id: "ch-active",
        kind: "channel",
        title: "Build Room",
        members: [ME, "lead", "coder"],
        lastAt: 9_000,
        unread: 2,
      },
      {
        id: "dm-lead",
        kind: "dm",
        title: "Otto Lead",
        assistantId: "lead",
        members: [ME, "lead"],
        lastAt: 5_000,
        unread: 0,
      },
    ],
    messages: [
      {
        seq: 1,
        roomId: "ch-active",
        by: "coder",
        at: 9_000,
        text: "Compiling bundle",
        kind: "answer",
        state: "working",
      },
      {
        seq: 2,
        roomId: "dm-lead",
        by: "lead",
        at: 5_000,
        text: "All caught up",
        kind: "answer",
        state: "done",
      },
    ],
  };
}

it("partitions active and idle rooms, filters by search, and opens a room on tap", async () => {
  await using _viewport = await withViewport(390, 844);
  const onOpenRoom = vi.fn();

  await using screen = await render(
    <MobileSpaceList
      space={makeSpace()}
      now={10_000}
      demo={false}
      onOpenRoom={onOpenRoom}
      onCreateChannel={vi.fn()}
      onCreateAssistant={vi.fn()}
      onOpenAssistantsSettings={vi.fn()}
    />,
  );

  await expect.element(screen.getByText("In progress")).toBeVisible();
  await expect.element(screen.getByText("Build Room")).toBeVisible();
  await expect.element(screen.getByText("Otto Lead")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "New thread" })).not.toBeInTheDocument();

  const search = screen.getByPlaceholder("Search space");
  await userEvent.fill(search, "Build");
  await expect.element(screen.getByText("Build Room")).toBeVisible();
  await expect.element(screen.getByText("Otto Lead")).not.toBeInTheDocument();

  await userEvent.click(screen.getByText("Build Room"));
  expect(onOpenRoom).toHaveBeenCalledWith("ch-active");
});

it("shows the compose button only on the chats tab without shifting the nav pill", async () => {
  await using _viewport = await withViewport(390, 844);
  const onCompose = vi.fn();

  await using screen = await render(<MobileTabDock activeTab="sessions" onCompose={onCompose} />);

  const nav = screen.getByRole("navigation", { name: "Primary navigation" });
  const sessionsRect = nav.element().getBoundingClientRect();

  const composeButton = screen.getByRole("button", { name: "New thread" });
  await expect.element(composeButton).toBeVisible();
  await userEvent.click(composeButton);
  expect(onCompose).toHaveBeenCalledTimes(1);

  await screen.rerender(<MobileTabDock activeTab="space" onCompose={onCompose} />);
  await expect.element(screen.getByRole("button", { name: "New thread" })).not.toBeInTheDocument();
  const spaceRect = nav.element().getBoundingClientRect();
  expect(spaceRect.left).toBe(sessionsRect.left);
  expect(spaceRect.width).toBe(sessionsRect.width);

  await screen.rerender(<MobileTabDock activeTab="settings" onCompose={onCompose} />);
  await expect.element(screen.getByRole("button", { name: "New thread" })).not.toBeInTheDocument();
  const settingsRect = nav.element().getBoundingClientRect();
  expect(settingsRect.left).toBe(sessionsRect.left);
  expect(settingsRect.width).toBe(sessionsRect.width);
});
