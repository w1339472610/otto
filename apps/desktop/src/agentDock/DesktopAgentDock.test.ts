import {
  DEFAULT_CLIENT_SETTINGS,
  type AgentDockProjection,
  type ClientSettings,
} from "@t3tools/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Electron from "electron";
import { beforeEach, vi } from "vite-plus/test";

const { applyMacPanelMock, screenMock } = vi.hoisted(() => ({
  applyMacPanelMock: vi.fn(() => Promise.resolve()),
  screenMock: {
    getPrimaryDisplay: vi.fn(),
    getAllDisplays: vi.fn(),
    getDisplayMatching: vi.fn(),
    on: vi.fn(),
    removeListener: vi.fn(),
  },
}));

vi.mock("electron", () => ({
  screen: screenMock,
}));

vi.mock("./MacPanelBehavior.ts", () => ({
  applyMacAgentDockPanelBehavior: applyMacPanelMock,
}));

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";
import * as DesktopAgentDock from "./DesktopAgentDock.ts";

const PRIMARY_DISPLAY = {
  id: 1,
  label: "Built-in Retina Display",
  bounds: { x: 0, y: 0, width: 1728, height: 1117 },
  workArea: { x: 0, y: 38, width: 1728, height: 1079 },
};

function makeFakeOverlayWindow(initialBounds: Electron.Rectangle) {
  let bounds = { ...initialBounds };
  let visible = false;
  let destroyed = false;
  let focused = false;
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const webContentsListeners = new Map<string, Array<(...args: unknown[]) => void>>();

  const on = (event: string, listener: (...args: unknown[]) => void) => {
    const list = listeners.get(event) ?? [];
    list.push(listener);
    listeners.set(event, list);
  };

  const once = (event: string, listener: (...args: unknown[]) => void) => {
    const wrapped = (...args: unknown[]) => {
      const list = listeners.get(event) ?? [];
      listeners.set(
        event,
        list.filter((item) => item !== wrapped),
      );
      listener(...args);
    };
    on(event, wrapped);
  };

  const emit = (event: string, ...args: unknown[]) => {
    for (const listener of (listeners.get(event) ?? []).slice()) {
      listener(...args);
    }
  };

  const webContents = {
    id: 77,
    isLoading: vi.fn(() => false),
    send: vi.fn(),
    on: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
      const list = webContentsListeners.get(event) ?? [];
      list.push(listener);
      webContentsListeners.set(event, list);
    }),
    emit(event: string, ...args: unknown[]) {
      for (const listener of (webContentsListeners.get(event) ?? []).slice()) {
        listener(...args);
      }
    },
  };

  const window = {
    id: 10,
    excludedFromShownWindowsMenu: false,
    isDestroyed: vi.fn(() => destroyed),
    isVisible: vi.fn(() => visible),
    isFocused: vi.fn(() => focused),
    getBounds: vi.fn(() => ({ ...bounds })),
    setBounds: vi.fn((next: Electron.Rectangle) => {
      bounds = { ...next };
    }),
    showInactive: vi.fn(() => {
      visible = true;
    }),
    hide: vi.fn(() => {
      visible = false;
    }),
    focus: vi.fn(() => {
      focused = true;
    }),
    destroy: vi.fn(() => {
      destroyed = true;
      visible = false;
      emit("closed");
    }),
    setIgnoreMouseEvents: vi.fn(),
    setFocusable: vi.fn(),
    setWindowButtonVisibility: vi.fn(),
    setVisibleOnAllWorkspaces: vi.fn(),
    setAlwaysOnTop: vi.fn(),
    setHiddenInMissionControl: vi.fn(),
    loadURL: vi.fn(() => Promise.resolve()),
    on: vi.fn(on),
    once: vi.fn(once),
    emit,
    webContents,
  };

  return window;
}

function makeProjection(overrides?: Partial<AgentDockProjection["settings"]>): AgentDockProjection {
  return {
    environmentId: "env-1",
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
    items: [],
    allAssistants: [],
    allChannels: [],
    hasWaiting: false,
    completedNotices: [],
    snapshot: null,
    theme: "dark",
  };
}

function makeTestLayer(
  createdWindows: ReturnType<typeof makeFakeOverlayWindow>[],
  savedSettings: ClientSettings = DEFAULT_CLIENT_SETTINGS,
) {
  const createMock = vi.fn((options: Electron.BrowserWindowConstructorOptions) => {
    const fake = makeFakeOverlayWindow({
      x: options.x ?? 0,
      y: options.y ?? 0,
      width: options.width ?? 520,
      height: options.height ?? 640,
    });
    createdWindows.push(fake);
    return Effect.succeed(fake as unknown as Electron.BrowserWindow);
  });

  const envLayer = Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
    platform: "darwin",
    isDevelopment: true,
    preloadPath: "/tmp/preload.js",
  } as DesktopEnvironment.DesktopEnvironment["Service"]);

  const windowLayer = Layer.succeed(ElectronWindow.ElectronWindow, {
    create: createMock,
    main: Effect.succeedNone,
    reveal: () => Effect.void,
  } as unknown as ElectronWindow.ElectronWindow["Service"]);

  const settingsLayer = Layer.succeed(DesktopClientSettings.DesktopClientSettings, {
    get: Effect.succeedSome(savedSettings),
  } as unknown as DesktopClientSettings.DesktopClientSettings["Service"]);

  return {
    createMock,
    layer: DesktopAgentDock.layer.pipe(
      Layer.provide(Layer.mergeAll(envLayer, windowLayer, settingsLayer)),
    ),
  };
}

describe("DesktopAgentDock", () => {
  beforeEach(() => {
    applyMacPanelMock.mockClear();
    screenMock.getPrimaryDisplay.mockReset().mockReturnValue(PRIMARY_DISPLAY);
    screenMock.getAllDisplays.mockReset().mockReturnValue([PRIMARY_DISPLAY]);
    screenMock.getDisplayMatching.mockReset().mockReturnValue(PRIMARY_DISPLAY);
    screenMock.on.mockReset();
    screenMock.removeListener.mockReset();
  });

  it.effect("waits for ready-to-show and initial fitted extent before revealing on macOS", () =>
    Effect.gen(function* () {
      const windows: ReturnType<typeof makeFakeOverlayWindow>[] = [];
      const { createMock, layer } = makeTestLayer(windows);

      yield* Effect.gen(function* () {
        const dock = yield* DesktopAgentDock.DesktopAgentDock;
        yield* dock.pushProjection(makeProjection());

        assert.strictEqual(createMock.mock.calls.length, 1);
        assert.strictEqual(createMock.mock.calls[0]?.[0].focusable, false);
        const overlay = windows[0]!;

        // did-finish-load delivers projection without prematurely flashing the full-height window.
        overlay.webContents.emit("did-finish-load");
        assert.strictEqual(overlay.showInactive.mock.calls.length, 0);

        // ready-to-show still waits for the first fitted extent so the window appears at final bounds.
        overlay.emit("ready-to-show");
        assert.strictEqual(overlay.showInactive.mock.calls.length, 0);

        // First extent keeps the fixed 520x640 canvas without calling setBounds, then reveals once.
        yield* dock.setOverlayPointerPolicy({
          ignoreMouseEvents: true,
          keyboardInteractive: false,
          extent: { width: 84, height: 180 },
        });
        assert.strictEqual(overlay.setBounds.mock.calls.length, 0);
        assert.deepStrictEqual(overlay.getBounds(), {
          x: 1728 - 520,
          y: Math.round(38 + 1079 * 0.5 - 320),
          width: 520,
          height: 640,
        });
        assert.strictEqual(overlay.showInactive.mock.calls.length, 1);
        assert.strictEqual(applyMacPanelMock.mock.calls.length, 1);

        // Opening and closing quick chat stays inside the fixed canvas with zero setBounds calls.
        yield* dock.setOverlayPointerPolicy({
          ignoreMouseEvents: false,
          keyboardInteractive: true,
          focusWindow: true,
          extent: { width: 486, height: 576 },
        });
        yield* dock.setOverlayPointerPolicy({
          ignoreMouseEvents: true,
          keyboardInteractive: false,
          extent: { width: 84, height: 180 },
        });
        assert.strictEqual(overlay.setBounds.mock.calls.length, 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect(
    "deduplicates projections, toggles focusable only for keyboard panels, and hides instead of destroying on disable",
    () =>
      Effect.gen(function* () {
        const windows: ReturnType<typeof makeFakeOverlayWindow>[] = [];
        const { createMock, layer } = makeTestLayer(windows);

        yield* Effect.gen(function* () {
          const dock = yield* DesktopAgentDock.DesktopAgentDock;
          const projection = makeProjection();
          yield* dock.pushProjection(projection);
          const overlay = windows[0]!;
          overlay.emit("ready-to-show");
          yield* dock.setOverlayPointerPolicy({
            ignoreMouseEvents: true,
            keyboardInteractive: false,
            extent: { width: 84, height: 180 },
          });

          const initialSendCount = overlay.webContents.send.mock.calls.length;
          // Identical projection push is ignored.
          yield* dock.pushProjection(makeProjection());
          assert.strictEqual(overlay.webContents.send.mock.calls.length, initialSendCount);

          // Opening quick chat enables focusability and focuses once; closing restores non-focusable.
          yield* dock.setOverlayPointerPolicy({
            ignoreMouseEvents: false,
            keyboardInteractive: true,
            focusWindow: true,
            extent: { width: 460, height: 576 },
          });
          assert.strictEqual(overlay.setFocusable.mock.lastCall?.[0], true);
          assert.strictEqual(overlay.focus.mock.calls.length, 1);

          yield* dock.setOverlayPointerPolicy({
            ignoreMouseEvents: true,
            keyboardInteractive: false,
            extent: { width: 460, height: 576 },
          });
          assert.strictEqual(overlay.setFocusable.mock.lastCall?.[0], false);

          // Disabling hides the overlay cleanly without destroying it so re-enabling reuses the warm window.
          yield* dock.pushProjection(makeProjection({ enabled: false }));
          assert.strictEqual(overlay.hide.mock.calls.length, 1);
          assert.strictEqual(overlay.destroy.mock.calls.length, 0);

          yield* dock.pushProjection(makeProjection({ enabled: true }));
          assert.strictEqual(createMock.mock.calls.length, 1);
          assert.strictEqual(overlay.showInactive.mock.calls.length, 1);

          yield* dock.setOverlayPointerPolicy({
            ignoreMouseEvents: true,
            keyboardInteractive: false,
            extent: { width: 84, height: 180 },
          });
          assert.strictEqual(overlay.showInactive.mock.calls.length, 2);
        }).pipe(Effect.provide(layer));
      }),
  );
});
