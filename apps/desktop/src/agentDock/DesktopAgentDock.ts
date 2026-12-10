// @effect-diagnostics nodeBuiltinImport:off -- Uses node:util isDeepStrictEqual to deduplicate desktop IPC projections cleanly.
import * as NodeUtil from "node:util";

import {
  AGENT_DOCK_FOLLOW_MAIN_DISPLAY_ID,
  AGENT_DOCK_OVERLAY_WIDTH,
  DEFAULT_CLIENT_SETTINGS,
  type AgentDockAction,
  type AgentDockConfig,
  type AgentDockOverlayExtent,
  type AgentDockOverlayPointerPolicy,
  type AgentDockProjection,
  type ClientSettings,
  type DesktopDisplayInfo,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Electron from "electron";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { getDesktopOrigin } from "../electron/ElectronProtocol.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import {
  AGENT_DOCK_ACTION_CHANNEL,
  AGENT_DOCK_DISPLAYS_CHANGED_CHANNEL,
  AGENT_DOCK_PROJECTION_CHANNEL,
} from "../ipc/channels.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";
import { applyMacAgentDockPanelBehavior } from "./MacPanelBehavior.ts";
import {
  computeAgentDockOverlayBounds,
  resolveAgentDockDisplay,
  type OverlayDisplayCandidate,
} from "./overlayGeometry.ts";

const INITIAL_REVEAL_FALLBACK_MS = 500;
const AGENT_DOCK_CANVAS_MIN_HEIGHT = 640;
const AGENT_DOCK_CHAT_BASE_HEIGHT = 560;
const AGENT_DOCK_CANVAS_VERTICAL_PAD = 48;

// Keep a fixed canvas so opening/closing quick chat never calls setBounds on a
// right-edge transparent macOS panel (which flashes the old frame at the new x/y).
function computeCanvasExtent(
  config: AgentDockConfig,
  reportedExtent: AgentDockOverlayExtent | null,
): AgentDockOverlayExtent {
  const baseHeight = Math.max(
    AGENT_DOCK_CANVAS_MIN_HEIGHT,
    Math.ceil(AGENT_DOCK_CHAT_BASE_HEIGHT * config.quickChatScale) + AGENT_DOCK_CANVAS_VERTICAL_PAD,
  );
  return {
    width: AGENT_DOCK_OVERLAY_WIDTH,
    height: Math.max(baseHeight, reportedExtent?.height ?? 0),
  };
}

interface OverlayRuntimeState {
  readyToShow: boolean;
  extentSynced: boolean;
  ignoreMouseEvents: boolean;
  forwardingMouse: boolean;
  focusable: boolean;
  fallbackRevealFiber: Fiber.Fiber<void> | null;
}

function createInitialOverlayState(): OverlayRuntimeState {
  return {
    readyToShow: false,
    extentSynced: false,
    ignoreMouseEvents: true,
    forwardingMouse: false,
    focusable: false,
    fallbackRevealFiber: null,
  };
}

function sameExtent(a: AgentDockOverlayExtent | null, b: AgentDockOverlayExtent | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return a.width === b.width && a.height === b.height;
}

function overlayGeometryConfigChanged(
  previous: AgentDockConfig | null,
  next: AgentDockConfig,
): boolean {
  if (previous === null) return true;
  return (
    previous.enabled !== next.enabled ||
    previous.placement !== next.placement ||
    previous.displayId !== next.displayId ||
    previous.edge !== next.edge ||
    previous.verticalRatio !== next.verticalRatio ||
    previous.quickChatScale !== next.quickChatScale
  );
}

function configFromClientSettings(settings: ClientSettings): AgentDockConfig {
  return {
    enabled: settings.agentDockEnabled,
    placement: settings.agentDockPlacement,
    displayId: settings.agentDockDisplayId,
    edge: settings.agentDockEdge,
    scale: settings.agentDockScale,
    quickChatScale: settings.agentDockQuickChatScale,
    verticalRatio: settings.agentDockVerticalRatio,
    autoHide: settings.agentDockAutoHide,
    showEdgeStrip: settings.agentDockShowEdgeStrip,
    showCompletedWork: settings.agentDockShowCompletedWork,
    showAgentsWithNewMessages: settings.agentDockShowAgentsWithNewMessages,
  };
}

function listDisplayCandidates(): readonly OverlayDisplayCandidate[] {
  const primaryId = Electron.screen.getPrimaryDisplay().id;
  return Electron.screen.getAllDisplays().map((display, index) => {
    const label =
      typeof display.label === "string" && display.label.trim().length > 0
        ? display.label.trim()
        : display.id === primaryId
          ? "Primary display"
          : `Display ${index + 1}`;
    return {
      id: String(display.id),
      label,
      primary: display.id === primaryId,
      bounds: {
        x: display.bounds.x,
        y: display.bounds.y,
        width: display.bounds.width,
        height: display.bounds.height,
      },
      workArea: {
        x: display.workArea.x,
        y: display.workArea.y,
        width: display.workArea.width,
        height: display.workArea.height,
      },
    };
  });
}

function toPublicDisplays(
  candidates: readonly OverlayDisplayCandidate[],
): readonly DesktopDisplayInfo[] {
  return candidates.map(({ id, label, primary, bounds }) => ({
    id,
    label,
    primary,
    bounds,
  }));
}

export class DesktopAgentDock extends Context.Service<
  DesktopAgentDock,
  {
    readonly initialize: Effect.Effect<void>;
    readonly configure: (settings: ClientSettings) => Effect.Effect<void>;
    readonly listDisplays: Effect.Effect<readonly DesktopDisplayInfo[]>;
    readonly pushProjection: (projection: AgentDockProjection) => Effect.Effect<void>;
    readonly getProjection: Effect.Effect<AgentDockProjection | null>;
    readonly dispatchAction: (action: AgentDockAction) => Effect.Effect<void>;
    readonly setOverlayPointerPolicy: (
      policy: AgentDockOverlayPointerPolicy,
    ) => Effect.Effect<void>;
    readonly isOverlaySender: (webContentsId: number) => Effect.Effect<boolean>;
  }
>()("@t3tools/desktop/agentDock/DesktopAgentDock") {}

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
  const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());

  const configRef = yield* Ref.make<AgentDockConfig>(
    configFromClientSettings(DEFAULT_CLIENT_SETTINGS),
  );
  const projectionRef = yield* Ref.make<AgentDockProjection | null>(null);
  const overlayRef = yield* Ref.make<Electron.BrowserWindow | null>(null);
  const extentRef = yield* Ref.make<AgentDockOverlayExtent | null>(null);
  const dragRatioRef = yield* Ref.make<number | null>(null);
  const screenListenersInstalledRef = yield* Ref.make(false);

  let overlayState = createInitialOverlayState();

  const clearFallbackReveal = Effect.fnUntraced(function* () {
    const fiber = overlayState.fallbackRevealFiber;
    overlayState.fallbackRevealFiber = null;
    if (fiber !== null) {
      yield* Fiber.interrupt(fiber);
    }
  });

  const applyMousePolicy = (
    overlay: Electron.BrowserWindow,
    ignoreMouseEvents: boolean,
    forward: boolean,
  ) => {
    if (
      overlayState.ignoreMouseEvents === ignoreMouseEvents &&
      overlayState.forwardingMouse === forward
    ) {
      return;
    }
    overlayState.ignoreMouseEvents = ignoreMouseEvents;
    overlayState.forwardingMouse = forward;
    overlay.setIgnoreMouseEvents(ignoreMouseEvents, { forward });
  };

  const applyFocusable = (overlay: Electron.BrowserWindow, focusable: boolean) => {
    if (overlayState.focusable === focusable) return;
    overlayState.focusable = focusable;
    overlay.setFocusable(focusable);
  };

  const getMainWindowDisplayId = Effect.fn("desktop.agentDock.getMainWindowDisplayId")(
    function* () {
      const main = yield* electronWindow.main;
      if (Option.isNone(main) || main.value.isDestroyed()) return null;
      const bounds = main.value.getBounds();
      return String(Electron.screen.getDisplayMatching(bounds).id);
    },
  );

  const destroyOverlay = Effect.fn("desktop.agentDock.destroyOverlay")(function* () {
    yield* clearFallbackReveal();
    overlayState = createInitialOverlayState();
    const existing = yield* Ref.getAndSet(overlayRef, null);
    if (existing && !existing.isDestroyed()) {
      existing.destroy();
    }
  });

  const hideOverlay = Effect.fn("desktop.agentDock.hideOverlay")(function* () {
    yield* clearFallbackReveal();
    overlayState.extentSynced = false;
    const existing = yield* Ref.get(overlayRef);
    if (!existing || existing.isDestroyed()) return;
    applyFocusable(existing, false);
    applyMousePolicy(existing, true, false);
    if (existing.isVisible()) {
      existing.hide();
    }
  });

  const repositionOverlay = Effect.fn("desktop.agentDock.repositionOverlay")(function* () {
    const overlay = yield* Ref.get(overlayRef);
    if (!overlay || overlay.isDestroyed()) return;
    const config = yield* Ref.get(configRef);
    const extent = yield* Ref.get(extentRef);
    const dragRatio = yield* Ref.get(dragRatioRef);
    const candidates = listDisplayCandidates();
    const mainDisplayId = yield* getMainWindowDisplayId();
    const target = resolveAgentDockDisplay({
      displays: candidates,
      preferredDisplayId: config.displayId,
      mainWindowDisplayId: mainDisplayId,
    });
    if (!target) return;
    const bounds = computeAgentDockOverlayBounds({
      workArea: target.workArea,
      edge: config.edge,
      verticalRatio: dragRatio ?? config.verticalRatio,
      extent: computeCanvasExtent(config, extent),
    });
    const current = overlay.getBounds();
    if (
      current.x !== bounds.x ||
      current.y !== bounds.y ||
      current.width !== bounds.width ||
      current.height !== bounds.height
    ) {
      overlay.setBounds(bounds, false);
    }
  });

  const revealOverlayIfReady = Effect.fn("desktop.agentDock.revealOverlayIfReady")(function* (
    force = false,
  ) {
    const overlay = yield* Ref.get(overlayRef);
    if (!overlay || overlay.isDestroyed()) return;
    const config = yield* Ref.get(configRef);
    if (!config.enabled || config.placement !== "overlay") return;
    if (!overlayState.readyToShow) return;
    if (!force && !overlayState.extentSynced) return;
    yield* clearFallbackReveal();
    yield* repositionOverlay();
    applyMousePolicy(overlay, overlayState.ignoreMouseEvents, true);
    if (!overlay.isVisible()) {
      overlay.showInactive();
    }
  });

  const sendProjectionToOverlay = Effect.fn("desktop.agentDock.sendProjectionToOverlay")(function* (
    projection: AgentDockProjection,
  ) {
    const overlay = yield* Ref.get(overlayRef);
    if (!overlay || overlay.isDestroyed() || overlay.webContents.isLoading()) return;
    overlay.webContents.send(AGENT_DOCK_PROJECTION_CHANNEL, projection);
  });

  const scheduleFallbackReveal = Effect.fnUntraced(function* (overlay: Electron.BrowserWindow) {
    if (overlayState.extentSynced || overlayState.fallbackRevealFiber !== null) return;
    overlayState.fallbackRevealFiber = yield* Effect.forkDetach(
      Effect.sleep(Duration.millis(INITIAL_REVEAL_FALLBACK_MS)).pipe(
        Effect.andThen(
          Effect.gen(function* () {
            overlayState.fallbackRevealFiber = null;
            const latest = yield* Ref.get(overlayRef);
            const projection = yield* Ref.get(projectionRef);
            if (latest !== overlay || overlay.isDestroyed() || projection === null) return;
            yield* revealOverlayIfReady(true);
          }),
        ),
      ),
    );
  });

  const ensureOverlay = Effect.fn("desktop.agentDock.ensureOverlay")(function* () {
    const existing = yield* Ref.get(overlayRef);
    if (existing && !existing.isDestroyed()) {
      yield* repositionOverlay();
      yield* revealOverlayIfReady();
      if (overlayState.readyToShow && !existing.isVisible()) {
        yield* scheduleFallbackReveal(existing);
      }
      return;
    }

    const config = yield* Ref.get(configRef);
    const candidates = listDisplayCandidates();
    const mainDisplayId = yield* getMainWindowDisplayId();
    const target = resolveAgentDockDisplay({
      displays: candidates,
      preferredDisplayId: config.displayId,
      mainWindowDisplayId: mainDisplayId,
    });
    if (!target) return;

    yield* clearFallbackReveal();
    overlayState = createInitialOverlayState();
    yield* Ref.set(extentRef, null);
    yield* Ref.set(dragRatioRef, null);
    const bounds = computeAgentDockOverlayBounds({
      workArea: target.workArea,
      edge: config.edge,
      verticalRatio: config.verticalRatio,
      extent: computeCanvasExtent(config, null),
    });

    const isMac = environment.platform === "darwin";
    const overlay = yield* electronWindow
      .create(
        {
          x: bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
          show: false,
          focusable: false,
          frame: false,
          transparent: true,
          backgroundColor: "#00000000",
          hasShadow: false,
          resizable: false,
          movable: false,
          minimizable: false,
          maximizable: false,
          fullscreenable: false,
          skipTaskbar: true,
          alwaysOnTop: true,
          ...(isMac ? { type: "panel" as const } : {}),
          webPreferences: {
            preload: environment.preloadPath,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            backgroundThrottling: false,
          },
        },
        { auxiliary: true },
      )
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Failed to create agent dock overlay window", cause).pipe(
            Effect.as(null),
          ),
        ),
      );

    if (!overlay) return;

    overlay.setIgnoreMouseEvents(true, { forward: false });
    overlay.setFocusable(false);
    if (isMac) {
      overlay.excludedFromShownWindowsMenu = true;
      overlay.setWindowButtonVisibility(false);
      overlay.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      });
      overlay.setAlwaysOnTop(true, "floating");
      overlay.setHiddenInMissionControl(true);
      void applyMacAgentDockPanelBehavior(overlay);
    } else if (environment.platform === "win32") {
      overlay.setAlwaysOnTop(true, "pop-up-menu");
    } else {
      overlay.setAlwaysOnTop(true);
    }

    yield* Ref.set(overlayRef, overlay);

    overlay.on("closed", () => {
      void runPromise(
        Effect.gen(function* () {
          const current = yield* Ref.get(overlayRef);
          if (current !== overlay) return;
          yield* clearFallbackReveal();
          overlayState = createInitialOverlayState();
          yield* Ref.set(overlayRef, null);
        }),
      );
    });

    overlay.once("ready-to-show", () => {
      void runPromise(
        Effect.gen(function* () {
          const current = yield* Ref.get(overlayRef);
          if (current !== overlay || overlay.isDestroyed()) return;
          overlayState.readyToShow = true;
          yield* revealOverlayIfReady();
          yield* scheduleFallbackReveal(overlay);
        }),
      );
    });

    overlay.webContents.on("did-finish-load", () => {
      if (overlay.isDestroyed()) return;
      void runPromise(
        Effect.gen(function* () {
          const projection = yield* Ref.get(projectionRef);
          if (projection !== null && !overlay.isDestroyed()) {
            overlay.webContents.send(AGENT_DOCK_PROJECTION_CHANNEL, projection);
          }
        }),
      );
    });

    const dockUrl = `${getDesktopOrigin(environment.isDevelopment)}/#/agent-dock`;
    void overlay.loadURL(dockUrl).catch((error) => {
      void runPromise(Effect.logWarning("Failed to load agent dock overlay URL", error));
    });
  });

  const syncOverlayVisibility = Effect.fn("desktop.agentDock.syncOverlayVisibility")(function* () {
    const config = yield* Ref.get(configRef);
    if (config.enabled && config.placement === "overlay") {
      yield* ensureOverlay();
    } else {
      yield* hideOverlay();
    }
  });

  const notifyDisplaysChanged = () => {
    const displays = toPublicDisplays(listDisplayCandidates());
    void runPromise(
      Effect.gen(function* () {
        yield* repositionOverlay();
        const main = yield* electronWindow.main;
        if (Option.isSome(main) && !main.value.isDestroyed()) {
          main.value.webContents.send(AGENT_DOCK_DISPLAYS_CHANGED_CHANNEL, displays);
        }
      }),
    );
  };

  const handleMainWindowMoved = () => {
    void runPromise(
      Effect.gen(function* () {
        const config = yield* Ref.get(configRef);
        if (
          !config.enabled ||
          config.placement !== "overlay" ||
          config.displayId !== AGENT_DOCK_FOLLOW_MAIN_DISPLAY_ID
        ) {
          return;
        }
        yield* repositionOverlay();
      }),
    );
  };

  const installScreenListeners = Effect.fn("desktop.agentDock.installScreenListeners")(
    function* () {
      const alreadyInstalled = yield* Ref.getAndSet(screenListenersInstalledRef, true);
      if (alreadyInstalled) return;
      Electron.screen.on("display-added", notifyDisplaysChanged);
      Electron.screen.on("display-removed", notifyDisplaysChanged);
      Electron.screen.on("display-metrics-changed", notifyDisplaysChanged);

      const main = yield* electronWindow.main;
      if (Option.isSome(main) && !main.value.isDestroyed()) {
        main.value.on("moved", handleMainWindowMoved);
      }
    },
  );

  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      const installed = yield* Ref.get(screenListenersInstalledRef);
      if (installed) {
        Electron.screen.removeListener("display-added", notifyDisplaysChanged);
        Electron.screen.removeListener("display-removed", notifyDisplaysChanged);
        Electron.screen.removeListener("display-metrics-changed", notifyDisplaysChanged);
      }
      yield* destroyOverlay();
    }),
  );

  const initialize = Effect.fn("desktop.agentDock.initialize")(function* () {
    yield* installScreenListeners();
    const saved = yield* clientSettings.get.pipe(Effect.orElseSucceed(() => Option.none()));
    const initial = Option.getOrElse(saved, () => DEFAULT_CLIENT_SETTINGS);
    yield* Ref.set(configRef, configFromClientSettings(initial));
    yield* syncOverlayVisibility();
  });

  const configure = Effect.fn("desktop.agentDock.configure")(function* (settings: ClientSettings) {
    const previous = yield* Ref.get(configRef);
    const next = configFromClientSettings(settings);
    yield* Ref.set(configRef, next);
    if (overlayGeometryConfigChanged(previous, next)) {
      yield* syncOverlayVisibility();
    }
  });

  const listDisplays = Effect.sync(() => toPublicDisplays(listDisplayCandidates()));

  const pushProjection = Effect.fn("desktop.agentDock.pushProjection")(function* (
    projection: AgentDockProjection,
  ) {
    const previous = yield* Ref.get(projectionRef);
    if (NodeUtil.isDeepStrictEqual(previous, projection)) return;
    const previousConfig = yield* Ref.get(configRef);
    yield* Ref.set(projectionRef, projection);
    yield* Ref.set(configRef, projection.settings);
    const existing = yield* Ref.get(overlayRef);
    const needsSync =
      overlayGeometryConfigChanged(previousConfig, projection.settings) ||
      (projection.settings.enabled &&
        projection.settings.placement === "overlay" &&
        (!existing || existing.isDestroyed() || !existing.isVisible()));
    if (needsSync) {
      yield* syncOverlayVisibility();
    }
    yield* sendProjectionToOverlay(projection);
  });

  const getProjection = Ref.get(projectionRef);

  const dispatchAction = Effect.fn("desktop.agentDock.dispatchAction")(function* (
    action: AgentDockAction,
  ) {
    if (action.type === "setVerticalRatio") {
      yield* Ref.update(configRef, (config) => ({
        ...config,
        verticalRatio: action.verticalRatio,
      }));
      yield* Ref.set(dragRatioRef, null);
      yield* repositionOverlay();
    }
    const main = yield* electronWindow.main;
    if (Option.isSome(main) && !main.value.isDestroyed()) {
      if (
        action.type === "openAssistant" ||
        action.type === "openChannel" ||
        action.type === "openThread" ||
        action.type === "openCompletedWork" ||
        action.type === "openSettings"
      ) {
        yield* electronWindow.reveal(main.value).pipe(Effect.ignore);
      }
      main.value.webContents.send(AGENT_DOCK_ACTION_CHANNEL, action);
    }
  });

  const setOverlayPointerPolicy = Effect.fn("desktop.agentDock.setOverlayPointerPolicy")(function* (
    policy: AgentDockOverlayPointerPolicy,
  ) {
    const overlay = yield* Ref.get(overlayRef);
    if (!overlay || overlay.isDestroyed()) return;
    const config = yield* Ref.get(configRef);
    if (!config.enabled || config.placement !== "overlay") return;

    applyMousePolicy(overlay, policy.ignoreMouseEvents, true);

    const nextFocusable =
      policy.keyboardInteractive !== undefined
        ? policy.keyboardInteractive
        : policy.focusWindow === true
          ? true
          : overlayState.focusable;
    applyFocusable(overlay, nextFocusable);

    if (policy.focusWindow && !policy.ignoreMouseEvents) {
      applyFocusable(overlay, true);
      if (!overlay.isFocused()) {
        overlay.focus();
      }
    }

    const isDragging = policy.verticalRatio !== undefined;
    let shouldReposition = false;

    if (policy.extent !== undefined && !isDragging) {
      const currentExtent = yield* Ref.get(extentRef);
      if (!sameExtent(currentExtent, policy.extent)) {
        yield* Ref.set(extentRef, policy.extent);
        shouldReposition = true;
      }
    }

    const currentDragRatio = yield* Ref.get(dragRatioRef);
    if (policy.verticalRatio !== undefined) {
      if (currentDragRatio !== policy.verticalRatio) {
        yield* Ref.set(dragRatioRef, policy.verticalRatio);
        shouldReposition = true;
      }
    } else if (currentDragRatio !== null) {
      yield* Ref.set(dragRatioRef, null);
      shouldReposition = true;
    }

    if (shouldReposition) {
      yield* repositionOverlay();
    }

    if (policy.extent !== undefined && !overlayState.extentSynced) {
      overlayState.extentSynced = true;
      yield* revealOverlayIfReady();
    }
  });

  const isOverlaySender = Effect.fn("desktop.agentDock.isOverlaySender")(function* (
    webContentsId: number,
  ) {
    const overlay = yield* Ref.get(overlayRef);
    return overlay !== null && !overlay.isDestroyed() && overlay.webContents.id === webContentsId;
  });

  return {
    initialize: initialize(),
    configure,
    listDisplays,
    pushProjection,
    getProjection,
    dispatchAction,
    setOverlayPointerPolicy,
    isOverlaySender,
  };
});

export const layer = Layer.effect(DesktopAgentDock, make);
