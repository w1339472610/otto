import {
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
import * as Effect from "effect/Effect";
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
import {
  computeAgentDockOverlayBounds,
  resolveAgentDockDisplay,
  type OverlayDisplayCandidate,
} from "./overlayGeometry.ts";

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

  const getMainWindowDisplayId = Effect.fn("desktop.agentDock.getMainWindowDisplayId")(
    function* () {
      const main = yield* electronWindow.main;
      if (Option.isNone(main) || main.value.isDestroyed()) return null;
      const bounds = main.value.getBounds();
      return String(Electron.screen.getDisplayMatching(bounds).id);
    },
  );

  const destroyOverlay = Effect.fn("desktop.agentDock.destroyOverlay")(function* () {
    const existing = yield* Ref.getAndSet(overlayRef, null);
    if (existing && !existing.isDestroyed()) {
      existing.destroy();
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
      extent,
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

  const sendProjectionToOverlay = Effect.fn("desktop.agentDock.sendProjectionToOverlay")(function* (
    projection: AgentDockProjection,
  ) {
    const overlay = yield* Ref.get(overlayRef);
    if (!overlay || overlay.isDestroyed() || overlay.webContents.isLoading()) return;
    overlay.webContents.send(AGENT_DOCK_PROJECTION_CHANNEL, projection);
  });

  const ensureOverlay = Effect.fn("desktop.agentDock.ensureOverlay")(function* () {
    const existing = yield* Ref.get(overlayRef);
    if (existing && !existing.isDestroyed()) {
      yield* repositionOverlay();
      if (!existing.isVisible()) {
        existing.showInactive();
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

    yield* Ref.set(extentRef, null);
    yield* Ref.set(dragRatioRef, null);
    const bounds = computeAgentDockOverlayBounds({
      workArea: target.workArea,
      edge: config.edge,
      verticalRatio: config.verticalRatio,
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

    overlay.setIgnoreMouseEvents(true, { forward: true });
    if (isMac) {
      overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      overlay.setAlwaysOnTop(true, "floating");
    } else if (environment.platform === "win32") {
      overlay.setAlwaysOnTop(true, "pop-up-menu");
    } else {
      overlay.setAlwaysOnTop(true);
    }

    yield* Ref.set(overlayRef, overlay);

    overlay.on("closed", () => {
      void runPromise(Ref.update(overlayRef, (current) => (current === overlay ? null : current)));
    });

    overlay.webContents.on("did-finish-load", () => {
      if (overlay.isDestroyed()) return;
      overlay.showInactive();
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
      yield* destroyOverlay();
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

  const installScreenListeners = Effect.fn("desktop.agentDock.installScreenListeners")(
    function* () {
      const alreadyInstalled = yield* Ref.getAndSet(screenListenersInstalledRef, true);
      if (alreadyInstalled) return;
      Electron.screen.on("display-added", notifyDisplaysChanged);
      Electron.screen.on("display-removed", notifyDisplaysChanged);
      Electron.screen.on("display-metrics-changed", notifyDisplaysChanged);

      const main = yield* electronWindow.main;
      if (Option.isSome(main) && !main.value.isDestroyed()) {
        main.value.on("moved", () => {
          void runPromise(repositionOverlay());
        });
        main.value.on("move", () => {
          void runPromise(repositionOverlay());
        });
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
    yield* Ref.set(configRef, configFromClientSettings(settings));
    yield* syncOverlayVisibility();
  });

  const listDisplays = Effect.sync(() => toPublicDisplays(listDisplayCandidates()));

  const pushProjection = Effect.fn("desktop.agentDock.pushProjection")(function* (
    projection: AgentDockProjection,
  ) {
    yield* Ref.set(projectionRef, projection);
    yield* Ref.set(configRef, projection.settings);
    yield* syncOverlayVisibility();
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
    overlay.setIgnoreMouseEvents(policy.ignoreMouseEvents, { forward: true });
    if (policy.focusWindow && !policy.ignoreMouseEvents) {
      overlay.focus();
    }
    let shouldReposition = false;
    if (policy.extent !== undefined) {
      yield* Ref.set(extentRef, policy.extent);
      shouldReposition = true;
    }
    if (policy.verticalRatio !== undefined) {
      yield* Ref.set(dragRatioRef, policy.verticalRatio);
      shouldReposition = true;
    } else if ((yield* Ref.get(dragRatioRef)) !== null) {
      yield* Ref.set(dragRatioRef, null);
      shouldReposition = true;
    }
    if (shouldReposition) {
      yield* repositionOverlay();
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
