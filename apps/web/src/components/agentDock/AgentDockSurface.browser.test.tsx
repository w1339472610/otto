import type { AgentDockCompletedNotice, AgentDockProjection } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { AgentDockSurface } from "./AgentDockSurface";

const assistant = {
  id: "dev",
  name: "开发助手",
  tagline: "写代码",
  pinned: true,
  working: false,
  waiting: false,
  unreadCount: 0,
  dmChannelId: "dm-dev",
  recentMessages: [],
};

const completedNotice: AgentDockCompletedNotice = {
  id: "notice-1",
  assistantId: "dev",
  assistantName: "开发助手",
  title: "检查例行任务错误并评估修复",
  excerpt: "做完了",
  channelId: "dm-dev",
  taskId: "task-1",
  completedAt: "2026-12-06T15:13:58.000Z",
};

function makeProjection(
  completedNotices: readonly AgentDockCompletedNotice[],
  overrides?: Partial<AgentDockProjection["settings"]>,
): AgentDockProjection {
  return {
    environmentId: null,
    settings: {
      enabled: true,
      placement: "overlay",
      displayId: "follow-main",
      edge: "right",
      scale: 1,
      quickChatScale: 1,
      verticalRatio: 0.5,
      autoHide: false,
      showEdgeStrip: true,
      showCompletedWork: true,
      showAgentsWithNewMessages: true,
      ...overrides,
    },
    items: [assistant],
    allAssistants: [assistant],
    hasWaiting: false,
    completedNotices,
    snapshot: null,
    theme: "dark",
  };
}

function setupOverlayDock(overrides?: Partial<AgentDockProjection["settings"]>) {
  const onAction = vi.fn();
  const onOverlayPointerPolicy = vi.fn();
  const dock = (notices: readonly AgentDockCompletedNotice[]) => (
    <AgentDockSurface
      projection={makeProjection(notices, overrides)}
      overlay
      onAction={onAction}
      onOverlayPointerPolicy={onOverlayPointerPolicy}
    />
  );
  return { dock, onAction, onOverlayPointerPolicy };
}

it("releases the overlay once the completed-work card clicked under the pointer is gone", async () => {
  const { dock, onAction, onOverlayPointerPolicy } = setupOverlayDock();
  await using screen = await render(dock([completedNotice]), {
    // The overlay window renders only the dock: no links, no routes.
    router: false,
  });
  const card = screen.getByRole("button", { name: /检查例行任务错误并评估修复/ });

  await userEvent.hover(card);
  const policyWithCard = onOverlayPointerPolicy.mock.lastCall?.[0];
  expect(policyWithCard).toMatchObject({
    ignoreMouseEvents: false,
  });
  expect(policyWithCard?.extent?.width).toBeGreaterThan(300);
  expect(policyWithCard?.extent?.height).toBeGreaterThan(64);
  expect(policyWithCard?.extent?.height).toBeLessThan(window.innerHeight);

  await userEvent.click(card);
  expect(onAction.mock.calls.map(([action]) => action.type)).toEqual([
    "openCompletedWork",
    "dismissCompletedNotice",
  ]);

  // The dismissal lands while the pointer still rests where the card was.
  await screen.rerender(dock([]));

  await vi.waitFor(() => {
    const released = onOverlayPointerPolicy.mock.lastCall?.[0];
    expect(released).toMatchObject({
      ignoreMouseEvents: true,
    });
    expect(released?.extent?.width).toBeLessThan(150);
    expect(released?.extent?.height).toBeGreaterThan(64);
    expect(released?.extent?.height).toBeLessThan(window.innerHeight);
  });
});

it("passes mouse events through transparent areas around an open quick-chat popover and fits extent tightly", async () => {
  const { dock, onOverlayPointerPolicy } = setupOverlayDock({ quickChatScale: 0.75 });
  await using screen = await render(dock([]), {
    router: false,
  });

  const agentButton = screen.getByRole("button", { name: /开发助手/ });
  await userEvent.click(agentButton);

  const dialog = screen.getByRole("dialog", { name: "开发助手" });
  expect(dialog).toBeVisible();

  await vi.waitFor(() => {
    const openPolicy = onOverlayPointerPolicy.mock.lastCall?.[0];
    expect(openPolicy).toMatchObject({
      ignoreMouseEvents: false,
    });
    // Scaled quick chat (0.75) should fit tightly instead of reserving the full 520px width.
    expect(openPolicy?.extent?.width).toBeLessThan(420);
    expect(openPolicy?.extent?.height).toBeLessThan(460);
  });

  // Moving onto the transparent area outside the popover should immediately restore click-through.
  document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 2, clientY: 2 }));

  await vi.waitFor(() => {
    const outsidePolicy = onOverlayPointerPolicy.mock.lastCall?.[0];
    expect(outsidePolicy).toMatchObject({
      ignoreMouseEvents: true,
    });
  });

  // Moving back onto the popover re-enables pointer capture without re-stealing window focus.
  await userEvent.hover(dialog);

  await vi.waitFor(() => {
    const insidePolicy = onOverlayPointerPolicy.mock.lastCall?.[0];
    expect(insidePolicy).toMatchObject({
      ignoreMouseEvents: false,
    });
    expect(insidePolicy?.focusWindow).toBeUndefined();
  });
});
