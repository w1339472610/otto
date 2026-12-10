// oxlint-disable shadcn/no-unknown-classes -- Uses dedicated scoped adock-* classes defined in agentDock.css.
import {
  AGENT_DOCK_OVERLAY_WIDTH,
  type AgentDockAction,
  type AgentDockAssistantItem,
  type AgentDockOverlayExtent,
  type AgentDockOverlayPointerPolicy,
  type AgentDockProjection,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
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
import { BotFace } from "../messenger/Faces";
import { useNow } from "../messenger/messengerHooks";
import { getLoadedAt } from "../messenger/messengerUiStore";
import { AgentDockQuickChat } from "./AgentDockQuickChat";
import { clampAgentDockVerticalRatio } from "./agentDockModel";
import "./agentDock.css";

const DOCK_INTERACTIVE_SURFACES =
  ".adock-pill-wrap, .adock-panel, .adock-toast, .adock-edge-sensor, .adock-edge-strip";
const EXTENT_PAD_X = 32;
const EXTENT_PAD_Y = 48;
const CHAT_EXTENT_PAD_X = 18;
const CHAT_EXTENT_PAD_Y = 16;
const EXTENT_SLACK_PX = 4;
const HIDDEN_STRIP_EXTENT: AgentDockOverlayExtent = { width: 20, height: 108 };
const HIDDEN_SENSOR_EXTENT: AgentDockOverlayExtent = { width: 16, height: 240 };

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

export function AgentDockSurface({
  projection,
  overlay,
  onAction,
  onOverlayPointerPolicy,
}: AgentDockSurfaceProps) {
  const gt = useGT();
  const { settings, items, allAssistants, hasWaiting, completedNotices, theme } = projection;
  const now = useNow(
    getLoadedAt(),
    items.some((item) => item.working || item.waiting),
  );

  const [hovered, setHovered] = useState(false);
  const [pointerOverSurface, setPointerOverSurface] = useState(false);
  const [pointerPressed, setPointerPressed] = useState(false);
  const [activeAssistantId, setActiveAssistantId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const [previewQuickChatScale, setPreviewQuickChatScale] = useState<number | null>(null);
  const [measuredAnchor, setMeasuredAnchor] = useState<AgentDockOverlayExtent | null>(null);

  const anchorRef = useRef<HTMLDivElement | null>(null);
  const pillWrapRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const prevHasInteractivePanelRef = useRef(false);
  const dragStateRef = useRef<{
    pointerId: number;
    startY: number;
    startRatio: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const activeAssistant: AgentDockAssistantItem | null =
    activeAssistantId !== null
      ? (items.find((item) => item.id === activeAssistantId) ?? null)
      : null;

  const effectiveRatio = dragRatio ?? settings.verticalRatio;
  const effectiveScale = overlay ? settings.scale : 1;
  const hasInteractivePanel = activeAssistant !== null || pickerOpen;
  const visibleNoticeCount =
    settings.showCompletedWork && !hasInteractivePanel ? completedNotices.length : 0;
  const isDragging = dragRatio !== null;
  const dockHidden = settings.autoHide && !hovered && !hasInteractivePanel && !isDragging;
  const showStrip = settings.autoHide && settings.showEdgeStrip && dockHidden;
  const anchorTop = overlay ? "50%" : `${effectiveRatio * 100}%`;
  const pinnedIdSet = new Set(items.filter((item) => item.pinned).map((item) => item.id));

  const clearHideTimer = () => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  };

  const revealDock = () => {
    clearHideTimer();
    setHovered(true);
  };

  const scheduleHideDock = () => {
    if (hideTimerRef.current !== null) return;
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      setHovered(false);
    }, 240);
  };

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
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const width = Math.ceil(rect.width);
      const height = Math.ceil(rect.height);
      setMeasuredAnchor((prev) =>
        prev &&
        Math.abs(prev.width - width) <= EXTENT_SLACK_PX &&
        Math.abs(prev.height - height) <= EXTENT_SLACK_PX
          ? prev
          : { width, height },
      );
    };
    update();
    return observeResize(node, update);
  }, [overlay]);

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
    let extent: AgentDockOverlayExtent | null = null;
    if (activeAssistant !== null) {
      const liveQuickChatScale = previewQuickChatScale ?? settings.quickChatScale;
      const pillRect = !dockHidden ? pillWrapRef.current?.getBoundingClientRect() : undefined;
      const pillWidth = Math.max(Math.ceil(48 * effectiveScale), Math.ceil(pillRect?.width ?? 0));
      const pillHeight = Math.ceil(pillRect?.height ?? 0);
      const chatWidth = Math.ceil(420 * liveQuickChatScale);
      const chatHeight = Math.ceil(560 * liveQuickChatScale);
      extent = {
        width: Math.min(AGENT_DOCK_OVERLAY_WIDTH, chatWidth + pillWidth + CHAT_EXTENT_PAD_X),
        height: Math.max(chatHeight + CHAT_EXTENT_PAD_Y, pillHeight + CHAT_EXTENT_PAD_Y),
      };
    } else if (dockHidden && visibleNoticeCount === 0 && !pickerOpen) {
      extent = showStrip ? HIDDEN_STRIP_EXTENT : HIDDEN_SENSOR_EXTENT;
    } else {
      const anchorRect = anchorRef.current?.getBoundingClientRect();
      const pillRect = !dockHidden ? pillWrapRef.current?.getBoundingClientRect() : undefined;
      const liveWidth = Math.max(
        anchorRect?.width ?? 0,
        pillRect?.width ?? 0,
        !dockHidden ? Math.ceil(48 * effectiveScale) : 0,
      );
      const liveHeight = Math.max(anchorRect?.height ?? 0, pillRect?.height ?? 0);
      const baseWidth = liveWidth > 0 ? liveWidth : (measuredAnchor?.width ?? 0);
      const baseHeight = liveHeight > 0 ? liveHeight : (measuredAnchor?.height ?? 0);
      if (baseWidth > 0 && baseHeight > 0) {
        extent = {
          width: Math.ceil(baseWidth) + EXTENT_PAD_X,
          height: Math.ceil(baseHeight) + EXTENT_PAD_Y,
        };
      }
    }
    onOverlayPointerPolicy({
      ignoreMouseEvents: !interactive,
      ...(shouldFocusWindow ? { focusWindow: true } : {}),
      extent,
      ...(dragRatio !== null ? { verticalRatio: dragRatio } : {}),
    });
  }, [
    overlay,
    onOverlayPointerPolicy,
    pointerOverSurface,
    pointerPressed,
    hasInteractivePanel,
    activeAssistant,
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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clears pending auto-hide timeout on unmount.
  useEffect(() => {
    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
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

  const handleAssistantClick = (item: AgentDockAssistantItem) => {
    if (suppressClickRef.current) return;
    setPickerOpen(false);
    setPreviewQuickChatScale(null);
    if (activeAssistantId === item.id) {
      setActiveAssistantId(null);
      return;
    }
    setActiveAssistantId(item.id);
    if (item.dmChannelId && item.recentMessages.length > 0 && item.unreadCount > 0) {
      const lastSeq = item.recentMessages[item.recentMessages.length - 1]?.seq;
      if (lastSeq !== undefined) {
        onAction({ type: "markRead", channelId: item.dmChannelId, seq: lastSeq });
      }
    }
  };

  const pillReservePx = Math.ceil(48 * effectiveScale) + CHAT_EXTENT_PAD_X;

  return (
    <div
      className="adock-root"
      data-edge={settings.edge}
      data-overlay={overlay ? "true" : "false"}
      data-theme={theme}
      style={{ "--adock-pill-reserve": `${pillReservePx}px` } as CSSProperties}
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
              const botState = item.waiting ? "waiting" : item.working ? "working" : "idle";
              return (
                <button
                  key={item.id}
                  type="button"
                  className="adock-agent-btn"
                  data-active={activeAssistantId === item.id ? "true" : "false"}
                  data-transient={!item.pinned ? "true" : "false"}
                  aria-label={item.tagline ? `${item.name}: ${item.tagline}` : item.name}
                  onClick={() => handleAssistantClick(item)}
                >
                  <BotFace seed={item.id} size={26} state={botState} />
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
              aria-label={gt`Add agents to dock`}
              onClick={() => {
                setActiveAssistantId(null);
                setPreviewQuickChatScale(null);
                setPickerOpen((open) => !open);
              }}
            >
              <PlusIcon className="size-4" />
            </button>
          </div>
          <EdgeFilletSvg flipVertical />
        </div>

        <div className="adock-side-stack" onMouseEnter={revealDock} onMouseLeave={scheduleHideDock}>
          {/* Full Mira Bot quick chat popover for selected assistant */}
          {activeAssistant ? (
            <AgentDockQuickChat
              key={activeAssistant.id}
              assistant={activeAssistant}
              now={now}
              quickChatScale={settings.quickChatScale}
              environmentId={projection.environmentId}
              snapshot={projection.snapshot}
              onAction={onAction}
              onPreviewScaleChange={setPreviewQuickChatScale}
              onClose={() => {
                setActiveAssistantId(null);
                setPreviewQuickChatScale(null);
              }}
            />
          ) : null}

          {/* Add / pin agents picker */}
          {pickerOpen ? (
            <div className="adock-panel" role="dialog" aria-label={gt`Agents in Dock`}>
              <div className="adock-panel-header">
                <div className="min-w-0 flex-1">
                  <div className="adock-panel-title">
                    <T>Agents in Dock</T>
                  </div>
                </div>
                <button
                  type="button"
                  className="adock-icon-btn"
                  aria-label={gt`Agent Dock settings`}
                  onClick={() => {
                    setPickerOpen(false);
                    onAction({ type: "openSettings" });
                  }}
                >
                  <SettingsIcon className="size-3.5" />
                </button>
                <button
                  type="button"
                  className="adock-icon-btn"
                  aria-label={gt`Close`}
                  onClick={() => setPickerOpen(false)}
                >
                  <XIcon className="size-3.5" />
                </button>
              </div>

              <div className="adock-picker-list">
                {allAssistants.length === 0 ? (
                  <div className="adock-chat-empty">
                    <T>This server has no agents yet.</T>
                  </div>
                ) : (
                  allAssistants.map((assistant) => {
                    const isPinned = pinnedIdSet.has(assistant.id);
                    return (
                      <button
                        key={assistant.id}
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
                        <BotFace seed={assistant.id} size={22} />
                        <div className="min-w-0 flex-1">
                          <div className="adock-panel-title">{assistant.name}</div>
                          {assistant.tagline ? (
                            <div className="adock-panel-subtitle">{assistant.tagline}</div>
                          ) : null}
                        </div>
                        {isPinned ? <CheckIcon className="size-3.5 shrink-0 text-primary" /> : null}
                      </button>
                    );
                  })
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
