import {
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
} from "react";

import { cn } from "~/lib/utils";

const ACTION_ITEM_WIDTH = 60;
const ACTION_TRAY_RIGHT_PADDING = 8;
const ACTION_CIRCLE_SIZE = 36;
const COMPACT_ACTION_CIRCLE_SIZE = 28;
const DRAG_ACTIVATION_PX = 8;
const SNAP_OPEN_RATIO = 0.42;
const FAST_SWIPE_VELOCITY_PX_PER_MS = 0.35;

export interface MobileSwipeAction {
  readonly key: string;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly tone: "primary" | "secondary" | "danger";
  readonly icon: ReactNode;
  readonly onPress?: () => void;
  /** Optional wrapper (e.g. a Menu) that renders around the action button trigger. */
  readonly renderTrigger?: (trigger: ReactElement, close: () => void) => ReactNode;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function progress(value: number, start: number, end: number): number {
  if (end <= start) return value >= end ? 1 : 0;
  return clamp((value - start) / (end - start), 0, 1);
}

interface DragGestureState {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly startOffset: number;
  readonly startTime: number;
  readonly rowWidth: number;
  currentOffset: number;
  lastX: number;
  lastTime: number;
  velocityX: number;
  locked: "horizontal" | "vertical" | null;
}

export function MobileSwipeableRow(props: {
  readonly enabled?: boolean;
  readonly compact?: boolean;
  readonly isOpen: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSwipeStart?: () => void;
  readonly primaryAction: MobileSwipeAction;
  readonly secondaryAction?: MobileSwipeAction | null;
  readonly surfaceClassName?: string;
  readonly children: (controls: {
    readonly close: () => void;
    readonly isOpen: boolean;
  }) => ReactNode;
}) {
  const surfaceClass = props.surfaceClassName ?? "bg-background";
  const enabled = props.enabled !== false;
  const compact = props.compact === true;
  const secondaryAction = props.secondaryAction ?? null;
  const hasSecondary = secondaryAction !== null;
  const actionsWidth =
    (hasSecondary ? ACTION_ITEM_WIDTH * 2 : ACTION_ITEM_WIDTH) + ACTION_TRAY_RIGHT_PADDING;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const gestureRef = useRef<DragGestureState | null>(null);
  const suppressClickRef = useRef(false);
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  const [dragRowWidth, setDragRowWidth] = useState(360);

  const isDragging = dragOffset !== null;
  const offset = !enabled ? 0 : isDragging ? dragOffset : props.isOpen ? -actionsWidth : 0;
  const reveal = Math.max(-offset, 0);
  const fullSwipeThreshold = Math.max(actionsWidth + 52, dragRowWidth * 0.56);
  const isFullSwipeArmed = isDragging && reveal >= fullSwipeThreshold;
  const actionsVisible = enabled && (props.isOpen || reveal > 1);

  const close = () => {
    setDragOffset(null);
    if (props.isOpen) props.onOpenChange(false);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!enabled) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    suppressClickRef.current = false;
    const width = containerRef.current?.clientWidth || 360;
    const now = performance.now();
    const startOffset = props.isOpen ? -actionsWidth : 0;
    gestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startOffset,
      startTime: now,
      rowWidth: width,
      currentOffset: startOffset,
      lastX: event.clientX,
      lastTime: now,
      velocityX: 0,
      locked: null,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;

    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;

    if (gesture.locked === null) {
      if (Math.abs(dy) > DRAG_ACTIVATION_PX && Math.abs(dy) >= Math.abs(dx)) {
        gesture.locked = "vertical";
        return;
      }
      if (Math.abs(dx) > DRAG_ACTIVATION_PX && Math.abs(dx) > Math.abs(dy) * 1.15) {
        // Don't hijack rightward swipes on a closed row (e.g. browser back gesture).
        if (!props.isOpen && dx > 0) {
          gesture.locked = "vertical";
          return;
        }
        gesture.locked = "horizontal";
        suppressClickRef.current = true;
        setDragRowWidth(gesture.rowWidth);
        if (event.currentTarget.setPointerCapture) {
          // A pointer can be released between dispatches during browser automation.
          try {
            event.currentTarget.setPointerCapture(event.pointerId);
          } catch {}
        }
        props.onSwipeStart?.();
      } else {
        return;
      }
    }

    if (gesture.locked !== "horizontal") return;

    const now = performance.now();
    const dt = now - gesture.lastTime;
    if (dt > 0) {
      gesture.velocityX = (event.clientX - gesture.lastX) / dt;
      gesture.lastX = event.clientX;
      gesture.lastTime = now;
    }

    const rawOffset = gesture.startOffset + dx;
    const maxOffset = -(gesture.rowWidth * 0.85);
    const nextOffset = clamp(rawOffset, maxOffset, 0);
    gesture.currentOffset = nextOffset;
    setDragOffset(nextOffset);
  };

  const finishGesture = (event: ReactPointerEvent<HTMLDivElement>, canceled: boolean) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;

    if (
      event.currentTarget.hasPointerCapture &&
      event.currentTarget.hasPointerCapture(event.pointerId)
    ) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (gesture.locked !== "horizontal") {
      setDragOffset(null);
      return;
    }

    const finalReveal = Math.max(-gesture.currentOffset, 0);
    const threshold = Math.max(actionsWidth + 52, gesture.rowWidth * 0.56);
    setDragOffset(null);

    if (canceled) {
      props.onOpenChange(false);
      return;
    }

    if (finalReveal >= threshold) {
      props.onOpenChange(false);
      props.primaryAction.onPress?.();
      return;
    }

    const swipedFastLeft = gesture.velocityX < -FAST_SWIPE_VELOCITY_PX_PER_MS;
    const swipedFastRight = gesture.velocityX > FAST_SWIPE_VELOCITY_PX_PER_MS;
    const shouldOpen = swipedFastRight
      ? false
      : swipedFastLeft || finalReveal >= actionsWidth * SNAP_OPEN_RATIO;
    props.onOpenChange(shouldOpen);
  };

  const handleClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (props.isOpen) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };

  const circleSize = compact ? COMPACT_ACTION_CIRCLE_SIZE : ACTION_CIRCLE_SIZE;
  const stretch = Math.max(reveal - actionsWidth, 0);
  const fullSwipeProgress = progress(reveal, actionsWidth, fullSwipeThreshold + 20);
  const primaryEntry = hasSecondary
    ? progress(reveal, ACTION_ITEM_WIDTH * 0.55, actionsWidth * 0.85)
    : progress(reveal, 8, ACTION_ITEM_WIDTH * 0.72);
  const secondaryEntry = progress(reveal, 8, ACTION_ITEM_WIDTH * 0.72);

  const renderAction = (action: MobileSwipeAction, role: "primary" | "secondary") => {
    const isPrimary = role === "primary";
    const entry = isPrimary ? primaryEntry : secondaryEntry;
    const circleToneClassName =
      action.tone === "danger"
        ? "bg-destructive text-destructive-foreground"
        : action.tone === "secondary"
          ? "bg-foreground/10 text-foreground"
          : "bg-primary text-primary-foreground";
    const buttonOpacity = isPrimary ? entry : entry * (1 - fullSwipeProgress);
    const buttonTranslateX = (1 - entry) * 18 - (isPrimary ? 0 : stretch);
    const buttonScale = 0.78 + entry * 0.22;
    const primaryCircleWidth = isPrimary ? circleSize + stretch : circleSize;
    const labelOpacity = isPrimary
      ? 1 - progress(reveal, fullSwipeThreshold - 24, fullSwipeThreshold)
      : 1 - progress(stretch, 0, ACTION_ITEM_WIDTH - circleSize);

    const trigger = (
      <button
        type="button"
        aria-label={action.accessibilityLabel}
        onClick={(event) => {
          event.stopPropagation();
          if (action.renderTrigger === undefined) {
            close();
            action.onPress?.();
          }
        }}
        className="flex h-full w-full flex-col items-center justify-center gap-1 select-none active:opacity-75"
      >
        <span className="relative block shrink-0" style={{ width: circleSize, height: circleSize }}>
          <span
            className={cn(
              "absolute top-0 left-0 flex items-center justify-center rounded-full",
              circleToneClassName,
              !isDragging && "transition-[width,transform] duration-200 ease-out",
            )}
            style={{
              height: circleSize,
              width: primaryCircleWidth,
              transform: isPrimary && stretch > 0 ? `translateX(${-stretch}px)` : undefined,
            }}
          />
          <span
            className={cn(
              "pointer-events-none absolute top-0 left-0 flex items-center justify-center",
              action.tone === "danger"
                ? "text-destructive-foreground"
                : action.tone === "secondary"
                  ? "text-foreground"
                  : "text-primary-foreground",
              !isDragging && "transition-transform duration-200 ease-out",
            )}
            style={{
              width: circleSize,
              height: circleSize,
              transform:
                isPrimary && stretch > 0
                  ? `translateX(${-stretch * (isFullSwipeArmed ? 0.8 : 0.5)}px)`
                  : undefined,
            }}
          >
            {action.icon}
          </span>
        </span>
        <span
          className={cn(
            "max-w-full truncate text-3xs font-medium leading-none text-muted-foreground",
            !isDragging && "transition-opacity duration-150",
          )}
          style={{
            opacity: labelOpacity,
            transform: isPrimary && stretch > 0 ? `translateX(${-stretch * 0.5}px)` : undefined,
          }}
        >
          {action.label}
        </span>
      </button>
    );

    return (
      <div
        key={action.key}
        className={cn(
          "flex h-full shrink-0 items-center justify-center",
          isPrimary ? "z-20" : "z-10",
          !isDragging && "transition-[opacity,transform] duration-200 ease-out",
        )}
        style={{
          width: ACTION_ITEM_WIDTH,
          opacity: buttonOpacity,
          transform: `translateX(${buttonTranslateX}px) scale(${buttonScale})`,
        }}
      >
        {action.renderTrigger ? action.renderTrigger(trigger, close) : trigger}
      </div>
    );
  };

  return (
    <div
      ref={containerRef}
      data-swipeable-row=""
      data-swipe-open={props.isOpen ? "true" : "false"}
      className={cn("relative overflow-hidden", surfaceClass)}
    >
      {actionsVisible ? (
        <div
          data-swipe-actions=""
          className={cn(
            "absolute inset-y-0 right-0 z-0 isolate flex items-center justify-end pr-2",
            surfaceClass,
          )}
          style={{ width: actionsWidth }}
        >
          {renderAction(props.primaryAction, "primary")}
          {secondaryAction ? renderAction(secondaryAction, "secondary") : null}
        </div>
      ) : null}

      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(event) => finishGesture(event, false)}
        onPointerCancel={(event) => finishGesture(event, true)}
        onClickCapture={handleClickCapture}
        className={cn(
          "relative z-10 touch-pan-y select-none",
          surfaceClass,
          !isDragging && "transition-transform duration-200 ease-out",
        )}
        style={{
          transform: offset !== 0 ? `translateX(${offset}px)` : undefined,
        }}
      >
        {props.children({ close, isOpen: props.isOpen })}
      </div>
    </div>
  );
}
