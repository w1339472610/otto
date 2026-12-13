import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { CheckIcon, ClockIcon } from "lucide-react";
import { useState } from "react";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { showThreadUndoNotice } from "~/hooks/showThreadUndoNotice";
import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import { AsyncResult } from "effect/reactivity";
import { MobileSwipeableRow } from "./MobileSwipeableRow";
import { MobileThreadUndoNotice } from "./MobileThreadUndoNotice";

vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

async function withViewport(width: number, height: number): Promise<AsyncDisposable> {
  const previous = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(width, height);
  return {
    [Symbol.asyncDispose]: () => page.viewport(previous.width, previous.height),
  };
}

function swipeLeft(target: HTMLElement, distancePx: number) {
  const rect = target.getBoundingClientRect();
  const startX = rect.left + Math.min(rect.width - 20, 320);
  const y = rect.top + rect.height / 2;
  target.dispatchEvent(
    new PointerEvent("pointerdown", {
      bubbles: true,
      pointerId: 1,
      pointerType: "touch",
      button: 0,
      clientX: startX,
      clientY: y,
    }),
  );
  const steps = 6;
  for (let index = 1; index <= steps; index++) {
    target.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        pointerId: 1,
        pointerType: "touch",
        clientX: startX - (distancePx * index) / steps,
        clientY: y,
      }),
    );
  }
  target.dispatchEvent(
    new PointerEvent("pointerup", {
      bubbles: true,
      pointerId: 1,
      pointerType: "touch",
      clientX: startX - distancePx,
      clientY: y,
    }),
  );
}

it("reveals Settle and Snooze actions on left swipe, keeps only one row open, and runs full-swipe primary action", async () => {
  await using _viewport = await withViewport(390, 844);
  const onOpen = vi.fn();
  const onSettle = vi.fn();
  const onSnooze = vi.fn();

  function Harness() {
    const [openKey, setOpenKey] = useState<string | null>(null);
    return (
      <div className="w-[390px]">
        {(["first", "second"] as const).map((key) => (
          <MobileSwipeableRow
            key={key}
            isOpen={openKey === key}
            onOpenChange={(open) =>
              setOpenKey((current) => (open ? key : current === key ? null : current))
            }
            onSwipeStart={() =>
              setOpenKey((current) => (current !== null && current !== key ? null : current))
            }
            primaryAction={{
              key: "settle",
              label: "Settle",
              accessibilityLabel: `Settle ${key}`,
              tone: "primary",
              icon: <CheckIcon className="size-4" />,
              onPress: () => onSettle(key),
            }}
            secondaryAction={{
              key: "snooze",
              label: "Snooze",
              accessibilityLabel: `Snooze ${key}`,
              tone: "secondary",
              icon: <ClockIcon className="size-4" />,
              onPress: () => onSnooze(key),
            }}
          >
            {() => (
              <div
                role="button"
                tabIndex={0}
                onClick={() => onOpen(key)}
                className="px-4 py-4 text-sm"
              >
                Row {key}
              </div>
            )}
          </MobileSwipeableRow>
        ))}
      </div>
    );
  }

  await using screen = await render(<Harness />);
  const firstRow = screen.getByText("Row first");
  const secondRow = screen.getByText("Row second");

  // Swipe left on first row to reveal Settle and Snooze buttons.
  swipeLeft(firstRow.element() as HTMLElement, 110);
  const settleFirst = screen.getByRole("button", { name: "Settle first" });
  const snoozeFirst = screen.getByRole("button", { name: "Snooze first" });
  await expect.element(settleFirst).toBeVisible();
  await expect.element(snoozeFirst).toBeVisible();

  // Swiping second row closes the first row and opens the second.
  swipeLeft(secondRow.element() as HTMLElement, 110);
  await expect
    .element(screen.getByRole("button", { name: "Settle first" }))
    .not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Settle second" })).toBeVisible();

  // Tapping the open row closes it instead of navigating.
  await userEvent.click(secondRow);
  expect(onOpen).not.toHaveBeenCalled();
  await expect
    .element(screen.getByRole("button", { name: "Settle second" }))
    .not.toBeInTheDocument();

  // Tapping the Settle button triggers primary action and closes.
  swipeLeft(firstRow.element() as HTMLElement, 110);
  await userEvent.click(screen.getByRole("button", { name: "Settle first" }));
  expect(onSettle).toHaveBeenCalledWith("first");

  // Full swipe past threshold commits the primary action directly.
  swipeLeft(secondRow.element() as HTMLElement, 260);
  expect(onSettle).toHaveBeenCalledWith("second");
});

it("aligns MobileSessionsList with the native app: filters, search toggle, swipe Settle/Snooze, and session filter pills", async () => {
  await using _viewport = await withViewport(390, 844);
  localStorage.removeItem("t3code:sidebar:snoozed-expanded");
  localStorage.removeItem("t3code:mobile-sessions-bot-filter:v1");
  onTestFinished(() => {
    localStorage.removeItem("t3code:sidebar:snoozed-expanded");
    localStorage.removeItem("t3code:mobile-sessions-bot-filter:v1");
  });

  const activeThread = {
    ...threadWithHistory("alpha", 1),
    title: "Align mobile chats",
  };
  const secondThread = {
    ...threadWithHistory("beta", 1),
    title: "Verify swipe actions",
  };
  const botThread = {
    ...threadWithHistory("bot-hidden", 1),
    id: "bot:task:mobile-1" as ReturnType<typeof threadWithHistory>["id"],
    title: "Assistant background job",
  };
  using _environment = installFakeEnvironment([activeThread, secondThread, botThread]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });

  const router = getRouter(createMemoryHistory({ initialEntries: ["/?mode=sessions"] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const main = page.getByRole("main");
  await expect.element(main.getByRole("heading", { name: "Chats" })).toBeVisible();
  await expect.element(main.getByRole("button", { name: "Open navigation menu" })).toBeVisible();
  await expect.element(main.getByRole("button", { name: "Filter chats" })).toBeVisible();
  await expect.element(main.getByText("Align mobile chats")).toBeVisible();
  await expect.element(main.getByText("Verify swipe actions")).toBeVisible();
  const completedShelf = main.getByRole("region", { name: "Completed" });
  await expect
    .element(completedShelf.getByRole("button", { name: /Completed/ }))
    .toHaveAttribute("aria-expanded", "true");
  // Assistant threads are filtered out by default on mobile Chats.
  await expect.element(main.getByText("Assistant background job")).not.toBeInTheDocument();

  // Toggling "Hide assistant chats" off reveals assistant threads; toggling back hides them again.
  await userEvent.click(main.getByRole("button", { name: "Filter chats" }));
  await userEvent.click(page.getByRole("button", { name: /Hide assistant chats/ }));
  await expect.element(main.getByText("Assistant background job")).toBeVisible();
  await userEvent.click(main.getByRole("button", { name: "Filter chats" }));
  await userEvent.click(page.getByRole("button", { name: /Hide assistant chats/ }));
  await expect.element(main.getByText("Assistant background job")).not.toBeInTheDocument();

  // Search button toggles the search input and filters rows.
  await userEvent.click(main.getByRole("button", { name: "Search chats" }));
  const searchInput = main.getByPlaceholder("Search chats");
  await expect.element(searchInput).toBeVisible();
  await userEvent.fill(searchInput, "Verify");
  await expect.element(main.getByText("Verify swipe actions")).toBeVisible();
  await expect.element(main.getByText("Align mobile chats")).not.toBeInTheDocument();
  await userEvent.click(main.getByRole("button", { name: "Close search" }));
  await expect.element(main.getByText("Align mobile chats")).toBeVisible();

  // Filter bottom sheet activates a project filter and Reset clears it.
  await userEvent.click(main.getByRole("button", { name: "Filter chats" }));
  await expect.element(page.getByRole("button", { name: "All projects" })).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "render" }).first());
  const resetFilters = main.getByRole("button", { name: "Reset thread filters" });
  await expect.element(resetFilters).toBeVisible();
  await userEvent.click(resetFilters);
  await expect.element(resetFilters).not.toBeInTheDocument();

  // Swipe left on a thread row to reveal Settle and Snooze circular actions.
  const rowTitle = main.getByText("Align mobile chats");
  swipeLeft(rowTitle.element() as HTMLElement, 112);

  const settleButton = main.getByRole("button", { name: "Settle Align mobile chats" });
  const snoozeButton = main.getByRole("button", {
    name: "Choose when to snooze Align mobile chats",
  });
  await expect.element(settleButton).toBeVisible();
  await expect.element(snoozeButton).toBeVisible();

  // Tapping Snooze opens the snooze preset menu with Custom…
  await userEvent.click(snoozeButton);
  await expect.element(page.getByRole("menuitem", { name: "Custom…" })).toBeVisible();
  await userEvent.keyboard("{Escape}");

  // Tapping Settle optimistically moves the thread into the Settled shelf.
  await userEvent.click(settleButton);
  const settledShelf = main.getByRole("region", { name: "Settled" });
  await expect
    .element(settledShelf.getByRole("button", { name: /Settled/ }))
    .toHaveAttribute("aria-expanded", "false");
  const settledFilter = main.getByRole("button", { name: /Settled/ }).first();
  await expect.element(settledFilter).toBeVisible();

  // Selecting Settled shows the settled row in place and swipe-left offers Un-settle.
  await userEvent.click(settledFilter);
  const settledRow = main.getByText("Align mobile chats");
  await expect.element(settledRow).toBeVisible();
  swipeLeft(settledRow.element() as HTMLElement, 112);
  await expect
    .element(main.getByRole("button", { name: "Un-settle Align mobile chats" }))
    .toBeVisible();
});

it("renders the floating undo pill and runs undo when tapped", async () => {
  await using _viewport = await withViewport(390, 844);
  const undo = vi.fn(async () => AsyncResult.success(undefined));
  const claim = ThreadUndo.begin("settle", "env:thread-undo-test");
  onTestFinished(() => claim.finish());

  await using screen = await render(<MobileThreadUndoNotice />);
  showThreadUndoNotice({
    action: "Settled",
    claim,
    undo,
    failureTitle: "Failed to undo settle",
  });

  await expect.element(screen.getByText("Settled thread")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(undo).toHaveBeenCalledTimes(1);
});

it("expands the Working shelf by default and keeps it expanded when returning to All", async () => {
  await using _viewport = await withViewport(390, 844);
  const completedThread = {
    ...threadWithHistory("completed-one", 1),
    title: "Completed chat",
  };
  const workingThread = {
    ...threadWithHistory("working-one", 1),
    title: "Working chat",
    running: true as const,
  };
  using _environment = installFakeEnvironment([completedThread, workingThread]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });

  const router = getRouter(createMemoryHistory({ initialEntries: ["/?mode=sessions"] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const main = page.getByRole("main");
  const workingShelf = main.getByRole("region", { name: "Working" });
  await expect
    .element(workingShelf.getByRole("button", { name: "Working 1" }))
    .toHaveAttribute("aria-expanded", "true");
  await expect.element(main.getByText("Working chat")).toBeVisible();

  await userEvent.click(main.getByRole("button", { name: "Completed 1" }).first());
  await expect.element(main.getByText("Working chat")).not.toBeInTheDocument();

  await userEvent.click(main.getByRole("button", { name: "All 2" }).first());
  await expect
    .element(
      main.getByRole("region", { name: "Working" }).getByRole("button", { name: "Working 1" }),
    )
    .toHaveAttribute("aria-expanded", "true");
  await expect.element(main.getByText("Working chat")).toBeVisible();
});

it("keeps MobileSessionsList mounted and preserves filter and scroll position when returning from a thread", async () => {
  await using _viewport = await withViewport(390, 844);
  const threads = Array.from({ length: 18 }, (_, index) => ({
    ...threadWithHistory(`thread-${index + 1}`, 1),
    title: `Mobile session ${index + 1}`,
  }));
  using _environment = installFakeEnvironment(threads);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });

  const router = getRouter(createMemoryHistory({ initialEntries: ["/?mode=sessions"] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const main = page.getByRole("main");
  const completedTab = main.getByRole("button", { name: "Completed 18" }).first();
  await expect.element(completedTab).toBeVisible();
  await userEvent.click(completedTab);
  await expect.element(completedTab).toHaveAttribute("data-active", "true");

  const scrollContainer = document.querySelector<HTMLElement>("[data-mobile-sessions-scroll]");
  expect(scrollContainer).not.toBeNull();
  const targetRow = main.getByText("Mobile session 14", { exact: true });
  targetRow.element().scrollIntoView({ block: "center" });
  scrollContainer!.dispatchEvent(new Event("scroll"));
  expect(scrollContainer!.scrollTop).toBeGreaterThan(0);
  const expectedScrollTop = scrollContainer!.scrollTop;

  await userEvent.click(targetRow);
  const backButton = page.getByRole("button", { name: "Back to chats" });
  await expect.element(backButton).toBeVisible();

  await userEvent.click(backButton);
  await expect.element(page.getByRole("heading", { name: "Chats" })).toBeVisible();

  const restoredScrollContainer = document.querySelector<HTMLElement>(
    "[data-mobile-sessions-scroll]",
  );
  expect(restoredScrollContainer).toBe(scrollContainer);
  expect(restoredScrollContainer?.scrollTop).toBe(expectedScrollTop);
  await expect
    .element(page.getByRole("button", { name: "Completed 18" }).first())
    .toHaveAttribute("data-active", "true");
});
