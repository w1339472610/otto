// oxlint-disable shadcn/no-unknown-classes -- Uses dedicated scoped adock-* classes defined in agentDock.css.
import {
  AGENT_DOCK_OVERLAY_WIDTH,
  type AgentDockAction,
  type AgentDockItem,
  type AgentDockOverlayExtent,
  type AgentDockOverlayPointerPolicy,
  type AgentDockProjection,
  type BotChannel,
} from "@t3tools/contracts";
import { part, plural, T, useGT } from "gt-react";
import { CheckIcon, PlusIcon, SettingsIcon, XIcon } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { observeResize } from "../../lib/observeResize";
import { adaptBotAssistants } from "../messenger/adaptBotSnapshot";
import { BotFace, RoomFace } from "../messenger/Faces";
import { useNow } from "../messenger/messengerHooks";
import { ME, type MxAssistant, type MxRoom } from "../messenger/messengerModel";
import { getLoadedAt } from "../messenger/messengerUiStore";
import { AgentDockQuickChat } from "./AgentDockQuickChat";
import {
  AGENT_DOCK_EXTENT_SLACK_PX,
  agentDockItemKey,
  clampAgentDockVerticalRatio,
  classifyOverlayExtentChange,
  encodeAgentDockPinKey,
  mergeGrownOverlayExtent,
} from "./agentDockModel";
import "./agentDock.css";

const DOCK_INTERACTIVE_SURFACES =
  ".adock-pill-wrap, .adock-panel, .adock-toast, .adock-edge-sensor, .adock-edge-strip";
const EXTENT_PAD_X = 32;
const EXTENT_PAD_Y = 48;
const CHAT_EXTENT_PAD_X = 18;
const CHAT_EXTENT_PAD_Y = 16;
const EXTENT_SETTLE_MS = 450;
const WINDOW_GROWTH_WAIT_MS = 120;
const PICKER_PANEL_WIDTH = 320;
const ANCHOR_STACK_GAP_PX = 10;
const HIDDEN_STRIP_EXTENT: AgentDockOverlayExtent = { width: 20, height: 108 };
const HIDDEN_SENSOR_EXTENT: AgentDockOverlayExtent = { width: 16, height: 240 };

function sameOverlayExtent(
  a: AgentDockOverlayExtent | null | undefined,
  b: AgentDockOverlayExtent | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.width === b.width && a.height === b.height;
}

function sameOverlayPointerPolicy(
  a: AgentDockOverlayPointerPolicy | null,
  b: AgentDockOverlayPointerPolicy,
): boolean {
  if (a === null) return false;
  return (
    a.ignoreMouseEvents === b.ignoreMouseEvents &&
    a.focusWindow === b.focusWindow &&
    a.keyboardInteractive === b.keyboardInteractive &&
    a.verticalRatio === b.verticalRatio &&
    sameOverlayExtent(a.extent, b.extent)
  );
}

interface AgentDockSurfaceProps {
  readonly projection: AgentDockProjection;
  readonly overlay: boolean;
  readonly onAction: (action: AgentDockAction) => void;
  readonly onOverlayPointerPolicy?: (policy: AgentDockOverlayPointerPolicy) => void;
}

function EdgeFilletSvg({ flipVertical }: { readonly flipVertical?: boolean }) {
  return (
    <svg
      className="adock-fillet"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      aria-hidden="true"
      style={flipVertical ? { transform: "scaleY(-1)" } : undefined}
    >
      <path d="M16 0 L16 16 L0 16 C8.837 16 16 8.837 16 0 Z" fill="currentColor" />
    </svg>
  );
}

function toRoomFaceRoom(
  id: string,
  name: string,
  channel: BotChannel | undefined,
  allAssistantIds: readonly string[],
): MxRoom {
  const memberIds = channel?.memberIds ?? allAssistantIds;
  return {
    id,
    kind: "channel",
    title: channel?.name ?? name,
    members: [ME, ...memberIds],
    ...(channel?.avatar === undefined ? {} : { avatar: channel.avatar }),
    lastAt: 0,
    unread: 0,
  };
}

function renderBotFace(
  id: string,
  assistant: MxAssistant | undefined,
  size: number,
  state: "idle" | "working" | "waiting" | "finished" = "idle",
) {
  return (
    <BotFace
      seed={id}
      ink={assistant?.ink}
      shape={assistant?.avatarShape ?? assistant?.shape}
      eyes={assistant?.avatarEyes}
      emoji={assistant?.avatarEmoji}
      image={assistant?.avatarImage}
      size={size}
      state={state}
    />
  );
}

export function AgentDockSurface({
  projection,
  overlay,
  onAction,
  onOverlayPointerPolicy,
}: AgentDockSurfaceProps) {
  const gt = useGT();
  const { settings, items, allAssistants, allChannels, hasWaiting, completedNotices, theme } =
    projection;
  const now = useNow(
    getLoadedAt(),
    items.some((item) => item.working || item.waiting),
  );

  const [hovered, setHovered] = useState(false);
  const [pointerOverSurface, setPointerOverSurface] = useState(false);
  const [pointerPressed, setPointerPressed] = useState(false);
  const [activeItemKey, setActiveItemKey] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const [previewQuickChatScale, setPreviewQuickChatScale] = useState<number | null>(null);
  const [measuredAnchor, setMeasuredAnchor] = useState<AgentDockOverlayExtent | null>(null);
  const [awaitingWindowGrowth, setAwaitingWindowGrowth] = useState(false);

  const anchorRef = useRef<HTMLDivElement | null>(null);
  const pillWrapRef = useRef<HTMLDivElement | null>(null);
  const sideStackRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const shrinkTimerRef = useRef<number | null>(null);
  const sentExtentRef = useRef<AgentDockOverlayExtent | null | undefined>(undefined);
  const lastSentPolicyRef = useRef<AgentDockOverlayPointerPolicy | null>(null);
  const pendingShrinkRef = useRef<{
    ignoreMouseEvents: boolean;
    keyboardInteractive: boolean;
    extent: AgentDockOverlayExtent | null;
  } | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const prevHasInteractivePanelRef = useRef(false);
  const dragStateRef = useRef<{
    pointerId: number;
    startY: number;
    startRatio: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const mxAssistants = projection.snapshot
    ? adaptBotAssistants(projection.snapshot.assistants)
    : [];
  const mxAssistantById = new Map(mxAssistants.map((assistant) => [assistant.id, assistant]));
  const allAssistantIds = mxAssistants.map((assistant) => assistant.id);
  const rawChannelById = new Map(
    (projection.snapshot?.channels ?? []).map((channel) => [channel.id, channel]),
  );

  const activeItem: AgentDockItem | null =
    activeItemKey !== null
      ? (items.find((item) => agentDockItemKey(item) === activeItemKey) ?? null)
      : null;

  const effectiveRatio = dragRatio ?? settings.verticalRatio;
  const effectiveScale = overlay ? settings.scale : 1;
  const hasInteractivePanel = activeItem !== null || pickerOpen;
  const visibleNoticeCount =
    settings.showCompletedWork && !hasInteractivePanel ? completedNotices.length : 0;
  const isDragging = dragRatio !== null;
  const dockHidden = settings.autoHide && !hovered && !hasInteractivePanel && !isDragging;
  const showStrip = settings.autoHide && settings.showEdgeStrip && dockHidden;
  const anchorTop = overlay ? "50%" : `${effectiveRatio * 100}%`;
  const pinnedKeySet = new Set(
    items.filter((item) => item.pinned).map((item) => agentDockItemKey(item)),
  );

  const clearHideTimer = () => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  };

  const clearShrinkTimer = useStableCallback(() => {
    if (shrinkTimerRef.current !== null) {
      window.clearTimeout(shrinkTimerRef.current);
      shrinkTimerRef.current = null;
    }
    pendingShrinkRef.current = null;
  });

  const revealDock = useStableCallback(() => {
    clearHideTimer();
    setHovered(true);
  });

  const scheduleHideDock = useStableCallback(() => {
    if (hideTimerRef.current !== null) return;
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      setHovered(false);
    }, 240);
  });

  const emitOverlayPolicy = useStableCallback((policy: AgentDockOverlayPointerPolicy) => {
    if (!onOverlayPointerPolicy) return;
    if (sameOverlayPointerPolicy(lastSentPolicyRef.current, policy)) return;
    lastSentPolicyRef.current = policy;
    onOverlayPointerPolicy(policy);
  });

  // A surface can vanish from under a resting pointer (clicked card, closed panel, expired notice)
  // without the browser ever reporting mouseleave, so hit-testing is re-read from what sits under it.
  const syncPointerFromTarget = useStableCallback((target: Element | null) => {
    const overSurface = Boolean(target?.closest(DOCK_INTERACTIVE_SURFACES));
    setPointerOverSurface(overSurface);
    if (overSurface) revealDock();
    else scheduleHideDock();
    return overSurface;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Tracks live pointer hit-testing over interactive dock surfaces so transparent overlay areas stay click-through.
  useEffect(() => {
    if (!overlay) return;
    const onMouseMove = (event: MouseEvent) => {
      lastPointerRef.current = { x: event.clientX, y: event.clientY };
      if (event.buttons === 0) setPointerPressed(false);
      syncPointerFromTarget(event.target instanceof Element ? event.target : null);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest(DOCK_INTERACTIVE_SURFACES)) {
        setPointerPressed(true);
        setPointerOverSurface(true);
      }
    };
    const onPointerUp = (event: PointerEvent) => {
      setPointerPressed(false);
      lastPointerRef.current = { x: event.clientX, y: event.clientY };
      syncPointerFromTarget(document.elementFromPoint(event.clientX, event.clientY));
    };
    const onPointerLeaveWindow = () => {
      lastPointerRef.current = null;
      setPointerOverSurface(false);
      setPointerPressed(false);
      scheduleHideDock();
    };
    const onResize = () => {
      lastPointerRef.current = null;
    };
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("pointerup", onPointerUp);
    document.addEventListener("pointercancel", onPointerUp);
    document.documentElement.addEventListener("mouseleave", onPointerLeaveWindow);
    window.addEventListener("blur", onPointerLeaveWindow);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("pointerup", onPointerUp);
      document.removeEventListener("pointercancel", onPointerUp);
      document.documentElement.removeEventListener("mouseleave", onPointerLeaveWindow);
      window.removeEventListener("blur", onPointerLeaveWindow);
      window.removeEventListener("resize", onResize);
    };
  }, [overlay, syncPointerFromTarget, scheduleHideDock]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Tracks anchor DOM size changes so the Electron overlay window tightly wraps visible dock content.
  useEffect(() => {
    if (!overlay) return;
    const node = anchorRef.current;
    if (!node) return;
    const update = () => {
      const width = Math.ceil(node.offsetWidth);
      const height = Math.ceil(node.offsetHeight);
      if (width <= 0 || height <= 0) return;
      setMeasuredAnchor((prev) =>
        prev &&
        Math.abs(prev.width - width) <= AGENT_DOCK_EXTENT_SLACK_PX &&
        Math.abs(prev.height - height) <= AGENT_DOCK_EXTENT_SLACK_PX
          ? prev
          : { width, height },
      );
    };
    update();
    return observeResize(node, update);
  }, [overlay]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reveals newly opened overlay panels only after the Electron window finishes growing so the panel never flashes clipped.
  useEffect(() => {
    if (!overlay || !awaitingWindowGrowth) return;
    const initialWidth = window.innerWidth;
    const initialHeight = window.innerHeight;
    const finish = () => {
      setAwaitingWindowGrowth(false);
    };
    const onResize = () => {
      if (window.innerWidth > initialWidth || window.innerHeight > initialHeight) {
        finish();
      }
    };
    const timer = window.setTimeout(finish, WINDOW_GROWTH_WAIT_MS);
    window.addEventListener("resize", onResize);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", onResize);
    };
  }, [overlay, awaitingWindowGrowth]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Syncs Electron BrowserWindow mouse click-through state and fitted bounds with hovered/open dock surfaces.
  useEffect(() => {
    if (!overlay || !onOverlayPointerPolicy) return;
    const pointer = lastPointerRef.current;
    const overNow =
      pointer !== null
        ? syncPointerFromTarget(document.elementFromPoint(pointer.x, pointer.y))
        : pointerOverSurface;
    const interactive = overNow || pointerPressed || isDragging;
    const shouldFocusWindow = hasInteractivePanel && !prevHasInteractivePanelRef.current;
    prevHasInteractivePanelRef.current = hasInteractivePanel;

    const pillNode = pillWrapRef.current;
    const sideNode = sideStackRef.current;
    const pillWidth = Math.max(
      Math.ceil(48 * effectiveScale),
      pillNode ? Math.ceil(pillNode.offsetWidth * effectiveScale) : 0,
    );
    const pillHeight = pillNode ? Math.ceil(pillNode.offsetHeight * effectiveScale) : 0;
    const sideWidth = sideNode ? Math.ceil(sideNode.offsetWidth) : 0;
    const sideHeight = sideNode ? Math.ceil(sideNode.offsetHeight) : 0;

    let desiredExtent: AgentDockOverlayExtent | null = null;
    if (activeItem !== null) {
      const liveQuickChatScale = previewQuickChatScale ?? settings.quickChatScale;
      const chatWidth = Math.ceil(420 * liveQuickChatScale);
      const chatHeight = Math.ceil(560 * liveQuickChatScale);
      desiredExtent = {
        width: Math.min(AGENT_DOCK_OVERLAY_WIDTH, chatWidth + pillWidth + CHAT_EXTENT_PAD_X),
        height: Math.max(chatHeight + CHAT_EXTENT_PAD_Y, pillHeight + CHAT_EXTENT_PAD_Y),
      };
    } else if (pickerOpen) {
      desiredExtent = {
        width: Math.min(
          AGENT_DOCK_OVERLAY_WIDTH,
          Math.max(PICKER_PANEL_WIDTH, sideWidth) + pillWidth + ANCHOR_STACK_GAP_PX + EXTENT_PAD_X,
        ),
        height: Math.max(sideHeight, pillHeight, 260) + EXTENT_PAD_Y,
      };
    } else if (dockHidden && visibleNoticeCount === 0) {
      desiredExtent = showStrip ? HIDDEN_STRIP_EXTENT : HIDDEN_SENSOR_EXTENT;
    } else {
      // .adock-pill-wrap[data-hidden="true"] translates off-edge without collapsing layout width,
      // so side-stack notices still sit pillWidth + gap from the screen edge.
      const liveWidth =
        sideWidth > 0 ? sideWidth + pillWidth + ANCHOR_STACK_GAP_PX : !dockHidden ? pillWidth : 0;
      const liveHeight = Math.max(sideHeight, !dockHidden ? pillHeight : 0);
      const baseWidth = liveWidth > 0 ? liveWidth : (measuredAnchor?.width ?? 0);
      const baseHeight = liveHeight > 0 ? liveHeight : (measuredAnchor?.height ?? 0);
      if (baseWidth > 0 && baseHeight > 0) {
        desiredExtent = {
          width: Math.ceil(baseWidth) + EXTENT_PAD_X,
          height: Math.ceil(baseHeight) + EXTENT_PAD_Y,
        };
      }
    }

    const currentExtent = sentExtentRef.current;
    const change = classifyOverlayExtentChange(currentExtent, desiredExtent);
    let extentToSend: AgentDockOverlayExtent | null | undefined = currentExtent;

    if (change === "grow") {
      clearShrinkTimer();
      extentToSend = mergeGrownOverlayExtent(currentExtent, desiredExtent);
      sentExtentRef.current = extentToSend;
    } else if (change === "keep") {
      clearShrinkTimer();
      extentToSend = currentExtent ?? desiredExtent;
    } else {
      // Hold the current window bounds across animations/panel close, then shrink once at rest.
      if (isDragging || previewQuickChatScale !== null) {
        clearShrinkTimer();
      } else {
        pendingShrinkRef.current = {
          ignoreMouseEvents: !interactive,
          keyboardInteractive: hasInteractivePanel,
          extent: desiredExtent,
        };
        if (shrinkTimerRef.current === null) {
          shrinkTimerRef.current = window.setTimeout(() => {
            shrinkTimerRef.current = null;
            const pending = pendingShrinkRef.current;
            pendingShrinkRef.current = null;
            if (!pending) return;
            sentExtentRef.current = pending.extent;
            emitOverlayPolicy({
              ignoreMouseEvents: pending.ignoreMouseEvents,
              keyboardInteractive: pending.keyboardInteractive,
              extent: pending.extent,
            });
          }, EXTENT_SETTLE_MS);
        }
      }
    }

    emitOverlayPolicy({
      ignoreMouseEvents: !interactive,
      keyboardInteractive: hasInteractivePanel,
      ...(shouldFocusWindow ? { focusWindow: true } : {}),
      ...(extentToSend !== undefined ? { extent: extentToSend } : {}),
      ...(dragRatio !== null ? { verticalRatio: dragRatio } : {}),
    });
  }, [
    overlay,
    onOverlayPointerPolicy,
    emitOverlayPolicy,
    clearShrinkTimer,
    pointerOverSurface,
    pointerPressed,
    hasInteractivePanel,
    activeItem,
    pickerOpen,
    dockHidden,
    showStrip,
    isDragging,
    dragRatio,
    visibleNoticeCount,
    settings.quickChatScale,
    previewQuickChatScale,
    effectiveScale,
    measuredAnchor,
    syncPointerFromTarget,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clears pending auto-hide and shrink timeouts on unmount.
  useEffect(() => {
    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      if (shrinkTimerRef.current !== null) {
        window.clearTimeout(shrinkTimerRef.current);
        shrinkTimerRef.current = null;
      }
    };
  }, []);

  const handlePillPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button")) return;
    dragStateRef.current = {
      pointerId: event.pointerId,
      startY: overlay ? event.screenY : event.clientY,
      startRatio: effectiveRatio,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePillPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const currentY = overlay ? event.screenY : event.clientY;
    const deltaY = currentY - drag.startY;
    if (!drag.moved && Math.abs(deltaY) < 4) return;
    drag.moved = true;
    const viewportHeight = Math.max(
      240,
      overlay ? window.screen.availHeight || window.innerHeight : window.innerHeight,
    );
    const nextRatio = clampAgentDockVerticalRatio(drag.startRatio + deltaY / viewportHeight);
    setDragRatio(nextRatio);
  };

  const finishDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragStateRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (drag.moved && dragRatio !== null) {
      suppressClickRef.current = true;
      onAction({ type: "setVerticalRatio", verticalRatio: dragRatio });
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 60);
    }
    setDragRatio(null);
  };

  const maybeAwaitWindowGrowth = (neededWidth: number, neededHeight: number) => {
    if (!overlay) return;
    if (window.innerWidth < neededWidth - 2 || window.innerHeight < neededHeight - 2) {
      setAwaitingWindowGrowth(true);
    }
  };

  const handleItemClick = (item: AgentDockItem) => {
    if (suppressClickRef.current) return;
    const itemKey = agentDockItemKey(item);
    setPickerOpen(false);
    setPreviewQuickChatScale(null);
    if (activeItemKey === itemKey) {
      setActiveItemKey(null);
      setAwaitingWindowGrowth(false);
      return;
    }
    const pillWidth = Math.ceil(48 * effectiveScale);
    const neededWidth = Math.min(
      AGENT_DOCK_OVERLAY_WIDTH,
      Math.ceil(420 * settings.quickChatScale) + pillWidth + CHAT_EXTENT_PAD_X,
    );
    const neededHeight = Math.ceil(560 * settings.quickChatScale) + CHAT_EXTENT_PAD_Y;
    maybeAwaitWindowGrowth(neededWidth, neededHeight);
    setActiveItemKey(itemKey);
    if (item.channelId && item.recentMessages.length > 0 && item.unreadCount > 0) {
      const lastSeq = item.recentMessages[item.recentMessages.length - 1]?.seq;
      if (lastSeq !== undefined) {
        onAction({ type: "markRead", channelId: item.channelId, seq: lastSeq });
      }
    }
  };

  const pillReservePx = Math.ceil(48 * effectiveScale) + CHAT_EXTENT_PAD_X;
  const overlayMaxHeightPx =
    overlay && window.screen.availHeight > 0 ? window.screen.availHeight : undefined;

  return (
    <div
      className="adock-root"
      data-edge={settings.edge}
      data-overlay={overlay ? "true" : "false"}
      data-theme={theme}
      style={
        {
          "--adock-pill-reserve": `${pillReservePx}px`,
          "--adock-overlay-max-width": `${AGENT_DOCK_OVERLAY_WIDTH}px`,
          ...(overlayMaxHeightPx !== undefined
            ? { "--adock-overlay-max-height": `${overlayMaxHeightPx}px` }
            : {}),
        } as CSSProperties
      }
    >
      {/* Invisible edge trigger zone so auto-hidden dock reveals on pointer approach */}
      {settings.autoHide ? (
        <div
          className="adock-edge-sensor"
          onMouseEnter={revealDock}
          onMouseLeave={scheduleHideDock}
        />
      ) : null}

      {/* Thin edge strip shown while auto-hidden; plays wave animation when waiting */}
      {showStrip ? (
        <div
          className="adock-edge-strip"
          data-waiting={hasWaiting ? "true" : "false"}
          style={{ top: anchorTop }}
          onMouseEnter={revealDock}
          onClick={revealDock}
          role="button"
          tabIndex={0}
          aria-label={gt`Show Agent Dock`}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              revealDock();
            }
          }}
        />
      ) : null}

      <div ref={anchorRef} className="adock-anchor" style={{ top: anchorTop }}>
        <div
          ref={pillWrapRef}
          className="adock-pill-wrap"
          data-hidden={dockHidden ? "true" : "false"}
          style={{ transform: dockHidden ? undefined : `scale(${effectiveScale})` }}
          onMouseEnter={revealDock}
          onMouseLeave={scheduleHideDock}
        >
          <EdgeFilletSvg />
          <div
            className="adock-pill"
            data-dragging={isDragging ? "true" : "false"}
            onPointerDown={handlePillPointerDown}
            onPointerMove={handlePillPointerMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
          >
            {items.map((item) => {
              const itemKey = agentDockItemKey(item);
              const botState = item.waiting ? "waiting" : item.working ? "working" : "idle";
              return (
                <button
                  key={itemKey}
                  type="button"
                  className="adock-agent-btn"
                  data-active={activeItemKey === itemKey ? "true" : "false"}
                  data-transient={!item.pinned ? "true" : "false"}
                  aria-label={item.tagline ? `${item.name}: ${item.tagline}` : item.name}
                  onClick={() => handleItemClick(item)}
                >
                  {item.kind === "channel" ? (
                    <RoomFace
                      size={26}
                      room={toRoomFaceRoom(
                        item.id,
                        item.name,
                        rawChannelById.get(item.id),
                        allAssistantIds,
                      )}
                      assistants={mxAssistants}
                    />
                  ) : (
                    renderBotFace(item.id, mxAssistantById.get(item.id), 26, botState)
                  )}
                  {item.waiting ? (
                    <span className="adock-status-dot" data-kind="waiting" />
                  ) : item.working ? (
                    <span className="adock-status-dot" data-kind="working" />
                  ) : null}
                  {item.unreadCount > 0 ? (
                    <span className="adock-unread-badge">
                      {item.unreadCount > 99 ? "99+" : item.unreadCount}
                    </span>
                  ) : null}
                </button>
              );
            })}

            {items.length > 0 ? <div className="adock-divider" /> : null}

            <button
              type="button"
              className="adock-add-btn"
              data-active={pickerOpen ? "true" : "false"}
              aria-label={gt`Add agents or channels to dock`}
              onClick={() => {
                setActiveItemKey(null);
                setPreviewQuickChatScale(null);
                const nextOpen = !pickerOpen;
                if (nextOpen) {
                  const neededWidth = Math.min(
                    AGENT_DOCK_OVERLAY_WIDTH,
                    PICKER_PANEL_WIDTH +
                      Math.ceil(48 * effectiveScale) +
                      ANCHOR_STACK_GAP_PX +
                      EXTENT_PAD_X,
                  );
                  maybeAwaitWindowGrowth(neededWidth, 260 + EXTENT_PAD_Y);
                } else {
                  setAwaitingWindowGrowth(false);
                }
                setPickerOpen(nextOpen);
              }}
            >
              <PlusIcon className="size-4" />
            </button>
          </div>
          <EdgeFilletSvg flipVertical />
        </div>

        <div
          ref={sideStackRef}
          className="adock-side-stack"
          data-awaiting-window={awaitingWindowGrowth ? "true" : "false"}
          onMouseEnter={revealDock}
          onMouseLeave={scheduleHideDock}
        >
          {/* Full Mira Bot quick chat popover for selected assistant or channel */}
          {activeItem ? (
            <AgentDockQuickChat
              key={agentDockItemKey(activeItem)}
              item={activeItem}
              now={now}
              quickChatScale={settings.quickChatScale}
              environmentId={projection.environmentId}
              snapshot={projection.snapshot}
              onAction={onAction}
              onPreviewScaleChange={setPreviewQuickChatScale}
              onClose={() => {
                setActiveItemKey(null);
                setPreviewQuickChatScale(null);
                setAwaitingWindowGrowth(false);
              }}
            />
          ) : null}

          {/* Add / pin agents and channels picker */}
          {pickerOpen ? (
            <div className="adock-panel" role="dialog" aria-label={gt`Agents & Channels`}>
              <div className="adock-panel-header">
                <div className="min-w-0 flex-1">
                  <div className="adock-panel-title">
                    <T>Agents & Channels</T>
                  </div>
                </div>
                <button
                  type="button"
                  className="adock-icon-btn"
                  aria-label={gt`Agent Dock settings`}
                  onClick={() => {
                    setPickerOpen(false);
                    setAwaitingWindowGrowth(false);
                    onAction({ type: "openSettings" });
                  }}
                >
                  <SettingsIcon className="size-3.5" />
                </button>
                <button
                  type="button"
                  className="adock-icon-btn"
                  aria-label={gt`Close`}
                  onClick={() => {
                    setPickerOpen(false);
                    setAwaitingWindowGrowth(false);
                  }}
                >
                  <XIcon className="size-3.5" />
                </button>
              </div>

              <div className="adock-picker-list">
                {allAssistants.length === 0 && allChannels.length === 0 ? (
                  <div className="adock-chat-empty">
                    <T>This server has no agents or channels yet.</T>
                  </div>
                ) : (
                  <>
                    {allAssistants.length > 0 ? (
                      <>
                        <div className="adock-picker-section">
                          <T>Agents</T>
                        </div>
                        {allAssistants.map((assistant) => {
                          const pinKey = encodeAgentDockPinKey("assistant", assistant.id);
                          const isPinned = pinnedKeySet.has(pinKey);
                          return (
                            <button
                              key={pinKey}
                              type="button"
                              className="adock-picker-row"
                              onClick={() =>
                                onAction(
                                  isPinned
                                    ? { type: "unpinAssistant", assistantId: assistant.id }
                                    : { type: "pinAssistant", assistantId: assistant.id },
                                )
                              }
                            >
                              {renderBotFace(assistant.id, mxAssistantById.get(assistant.id), 22)}
                              <div className="min-w-0 flex-1">
                                <div className="adock-panel-title">{assistant.name}</div>
                                {assistant.tagline ? (
                                  <div className="adock-panel-subtitle">{assistant.tagline}</div>
                                ) : null}
                              </div>
                              {isPinned ? (
                                <CheckIcon className="size-3.5 shrink-0 text-primary" />
                              ) : null}
                            </button>
                          );
                        })}
                      </>
                    ) : null}

                    {allChannels.length > 0 ? (
                      <>
                        <div className="adock-picker-section">
                          <T>Channels</T>
                        </div>
                        {allChannels.map((channel) => {
                          const pinKey = encodeAgentDockPinKey("channel", channel.id);
                          const isPinned = pinnedKeySet.has(pinKey);
                          const count = channel.memberCount;
                          return (
                            <button
                              key={pinKey}
                              type="button"
                              className="adock-picker-row"
                              onClick={() =>
                                onAction(
                                  isPinned
                                    ? { type: "unpinChannel", channelId: channel.id }
                                    : { type: "pinChannel", channelId: channel.id },
                                )
                              }
                            >
                              <RoomFace
                                size={22}
                                room={toRoomFaceRoom(
                                  channel.id,
                                  channel.name,
                                  rawChannelById.get(channel.id),
                                  allAssistantIds,
                                )}
                                assistants={mxAssistants}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="adock-panel-title">{channel.name}</div>
                                <div className="adock-panel-subtitle">
                                  {gt`${plural({ count }, { one: part`${{ count }} agent`, other: part`${{ count }} agents` })}`}
                                </div>
                              </div>
                              {isPinned ? (
                                <CheckIcon className="size-3.5 shrink-0 text-primary" />
                              ) : null}
                            </button>
                          );
                        })}
                      </>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          ) : null}

          {/* Transient completed work cards */}
          {settings.showCompletedWork &&
            !hasInteractivePanel &&
            completedNotices.map((notice) => (
              <div
                key={notice.id}
                className="adock-toast"
                role="button"
                tabIndex={0}
                onClick={() => {
                  onAction({
                    type: "openCompletedWork",
                    channelId: notice.channelId,
                    ...(notice.taskId ? { taskId: notice.taskId } : {}),
                  });
                  onAction({ type: "dismissCompletedNotice", id: notice.id });
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onAction({
                      type: "openCompletedWork",
                      channelId: notice.channelId,
                      ...(notice.taskId ? { taskId: notice.taskId } : {}),
                    });
                    onAction({ type: "dismissCompletedNotice", id: notice.id });
                  }
                }}
              >
                <BotFace seed={notice.assistantId} size={22} state="finished" />
                <div className="min-w-0 flex-1">
                  <div className="adock-toast-title">{notice.title}</div>
                  {notice.excerpt ? (
                    <div className="adock-toast-excerpt">{notice.excerpt}</div>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="adock-icon-btn"
                  aria-label={gt`Dismiss`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onAction({ type: "dismissCompletedNotice", id: notice.id });
                  }}
                >
                  <XIcon className="size-3" />
                </button>
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
