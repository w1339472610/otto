import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { ME, type MxActions, type MxAssistant, type MxSpace } from "../messenger/messengerModel";
import { MobileSpaceList } from "./MobileSpaceList";
import { MobileTabDock } from "./MobileTabDock";
import { MobileTasksTab } from "./MobileTasksTab";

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
  ink: "#9a74f7",
  shape: "orb",
};

const CODER: MxAssistant = {
  id: "coder",
  name: "Coder",
  tagline: "Writes code",
  canDispatch: false,
  ink: "#f08324",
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
        kind: "dispatch",
        state: "working",
        task: {
          id: "task-1",
          title: "Compile mobile bundle",
          requesterId: "lead",
          doerId: "coder",
          roomId: "ch-active",
          status: "waiting",
          brief: "Confirm release target",
          startedAt: 4_000,
          recordSeq: 1,
        },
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

function makeActions(overrides: Partial<MxActions> = {}): MxActions {
  return {
    openRoom: vi.fn(),
    openThread: vi.fn(),
    closePanel: vi.fn(),
    openTasks: vi.fn(),
    send: vi.fn(async () => null),
    replyTo: vi.fn(),
    toggleReaction: vi.fn(),
    answer: vi.fn(),
    archiveTask: vi.fn(),
    openSession: vi.fn(),
    ...overrides,
  };
}

it("partitions active and idle rooms, expands search, opens create sheet and left drawer, and opens a room on tap", async () => {
  await using _viewport = await withViewport(390, 844);
  const onOpenRoom = vi.fn();
  const onCreateAssistant = vi.fn();

  await using screen = await render(
    <MobileSpaceList
      space={makeSpace()}
      now={10_000}
      demo={false}
      onOpenRoom={onOpenRoom}
      onCreateChannel={vi.fn()}
      onCreateAssistant={onCreateAssistant}
      onOpenAssistantsSettings={vi.fn()}
    />,
  );

  await expect.element(screen.getByText("In progress")).toBeVisible();
  await expect.element(screen.getByText("Build Room").first()).toBeVisible();
  await expect.element(screen.getByText("Otto Lead").first()).toBeVisible();

  // Left slide-out drawer opens from the top-left menu button.
  await userEvent.click(screen.getByRole("button", { name: "Open navigation menu" }));
  await expect.element(page.getByRole("button", { name: "Settings" }).first()).toBeVisible();
  await userEvent.keyboard("{Escape}");

  // Create bottom sheet opens from the top-right + button.
  await userEvent.click(screen.getByRole("button", { name: "New channel or assistant" }));
  await expect.element(page.getByRole("button", { name: /New assistant/ })).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: /New assistant/ }));
  expect(onCreateAssistant).toHaveBeenCalledTimes(1);

  // Search button reveals search input and filters rooms.
  await userEvent.click(screen.getByRole("button", { name: "Search space" }));
  const search = screen.getByPlaceholder("Search space");
  await userEvent.fill(search, "Build");
  await expect.element(screen.getByText("Build Room")).toBeVisible();
  await expect.element(screen.getByText("Otto Lead")).not.toBeInTheDocument();

  await userEvent.click(screen.getByText("Build Room"));
  expect(onOpenRoom).toHaveBeenCalledWith("ch-active");
});

it("keeps the 3-tab liquid glass dock centered and stable across Messages, Tasks, and Chats", async () => {
  await using _viewport = await withViewport(390, 844);

  await using screen = await render(
    <MobileTabDock activeTab="space" spaceBadge={3} tasksBadge={2} />,
  );

  const nav = screen.getByRole("navigation", { name: "Primary navigation" });
  const spaceRect = nav.element().getBoundingClientRect();

  await expect.element(screen.getByRole("button", { name: "Messages" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Tasks" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Chats" })).toBeVisible();

  await screen.rerender(<MobileTabDock activeTab="tasks" spaceBadge={3} tasksBadge={2} />);
  const tasksRect = nav.element().getBoundingClientRect();
  expect(tasksRect.left).toBe(spaceRect.left);
  expect(tasksRect.width).toBe(spaceRect.width);

  await screen.rerender(<MobileTabDock activeTab="sessions" sessionsWorking />);
  const sessionsRect = nav.element().getBoundingClientRect();
  expect(sessionsRect.left).toBe(spaceRect.left);
  expect(sessionsRect.width).toBe(spaceRect.width);
});

it("renders MobileTasksTab with waiting tasks, filters, and bottom sheet actions", async () => {
  await using _viewport = await withViewport(390, 844);
  const actions = makeActions();

  await using screen = await render(
    <MobileTasksTab
      space={makeSpace()}
      now={10_000}
      userName="You"
      actions={actions}
      onOpenRoom={vi.fn()}
      onOpenAssistantsSettings={vi.fn()}
      onCreateChannel={vi.fn()}
    />,
  );

  await expect.element(screen.getByRole("heading", { name: "Tasks" })).toBeVisible();
  await expect.element(screen.getByText("Compile mobile bundle")).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Task actions" }));
  await expect.element(page.getByRole("button", { name: "Archive task" })).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Archive task" }));
  expect(actions.archiveTask).toHaveBeenCalledWith("task-1", true);
});
