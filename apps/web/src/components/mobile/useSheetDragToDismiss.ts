import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

const ACTIVATION_PX = 8;
const CLOSE_DISTANCE_RATIO = 0.32;
const CLOSE_VELOCITY_PX_PER_MS = 0.45;
const SCROLL_TOP_EPSILON_PX = 2;

interface SheetDragGesture {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly scrollParent: HTMLElement | null;
  locked: boolean;
  lastX: number;
  lastY: number;
  lastTime: number;
  velocityX: number;
  velocityY: number;
}

type SheetDragDirection = "down" | "left";

function findScrollParent(element: Element | null): HTMLElement | null {
  let current: Element | null = element;
  while (current !== null) {
    if (current instanceof HTMLElement) {
      const overflowY = getComputedStyle(current).overflowY;
      if (overflowY === "auto" || overflowY === "scroll") return current;
    }
    current = current.parentElement;
  }
  return null;
}

/**
 * Drag a bottom-sheet down or a left drawer left to dismiss it. The other axis keeps its native
 * scroll gesture, and downward drags require content at the top.
 */
export function useSheetDragToDismiss(
  onDismiss: () => void,
  direction: SheetDragDirection = "down",
) {
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  const gestureRef = useRef<SheetDragGesture | null>(null);
  const scrollGuardRef = useRef<{
    element: HTMLElement;
    handler: (event: TouchEvent) => void;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const releaseScrollGuard = () => {
    const guard = scrollGuardRef.current;
    if (guard === null) return;
    guard.element.removeEventListener("touchmove", guard.handler);
    scrollGuardRef.current = null;
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ensures non-passive touchmove listener is removed if the sheet unmounts mid-drag
  useEffect(() => {
    return () => {
      const guard = scrollGuardRef.current;
      if (guard === null) return;
      guard.element.removeEventListener("touchmove", guard.handler);
      scrollGuardRef.current = null;
    };
  }, []);

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    suppressClickRef.current = false;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest("input, textarea, select, [role='slider'], [data-sheet-no-drag]")) return;

    gestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      scrollParent: findScrollParent(target),
      locked: false,
      lastX: event.clientX,
      lastY: event.clientY,
      lastTime: event.timeStamp,
      velocityX: 0,
      velocityY: 0,
    };

    if (event.pointerType !== "mouse") {
      const element = event.currentTarget;
      const guard = (nativeEvent: TouchEvent) => {
        if (gestureRef.current?.locked === true) nativeEvent.preventDefault();
      };
      element.addEventListener("touchmove", guard, { passive: false });
      scrollGuardRef.current = { element, handler: guard };
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const gesture = gestureRef.current;
    if (gesture === null || gesture.pointerId !== event.pointerId) return;

    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (!gesture.locked) {
      if (Math.abs(dx) < ACTIVATION_PX && Math.abs(dy) < ACTIVATION_PX) return;
      const scrolledDown = (gesture.scrollParent?.scrollTop ?? 0) > SCROLL_TOP_EPSILON_PX;
      const locksDownward = dy > 0 && Math.abs(dy) > Math.abs(dx) && !scrolledDown;
      const locksLeftward = dx < 0 && Math.abs(dx) > Math.abs(dy);
      if (!(direction === "down" ? locksDownward : locksLeftward)) {
        gestureRef.current = null;
        releaseScrollGuard();
        return;
      }
      gesture.locked = true;
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic test pointers are not active capture targets.
      }
    }

    const elapsed = event.timeStamp - gesture.lastTime;
    if (elapsed > 0) {
      gesture.velocityX = (event.clientX - gesture.lastX) / elapsed;
      gesture.velocityY = (event.clientY - gesture.lastY) / elapsed;
      gesture.lastX = event.clientX;
      gesture.lastY = event.clientY;
      gesture.lastTime = event.timeStamp;
    }
    setDragOffset(direction === "down" ? Math.max(0, dy) : Math.min(0, dx));
  };

  const settle = (event: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const gesture = gestureRef.current;
    gestureRef.current = null;
    releaseScrollGuard();
    if (gesture === null) return;

    const dragged = gesture.locked;
    if (dragged && event.pointerId === gesture.pointerId) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // The capture may already be gone when the pointer is cancelled.
      }
    }
    setDragOffset(null);
    if (!dragged || cancelled) return;

    const size = event.currentTarget.getBoundingClientRect();
    const [distance, velocity, movingTowardDismiss] =
      direction === "down"
        ? [Math.max(0, gesture.lastY - gesture.startY), gesture.velocityY, gesture.velocityY > 0]
        : [Math.max(0, gesture.startX - gesture.lastX), gesture.velocityX, gesture.velocityX < 0];
    const shouldDismiss =
      distance > (direction === "down" ? size.height : size.width) * CLOSE_DISTANCE_RATIO ||
      (movingTowardDismiss && Math.abs(velocity) > CLOSE_VELOCITY_PX_PER_MS);
    if (shouldDismiss) {
      suppressClickRef.current = true;
      onDismiss();
    }
  };

  const onClickCapture = (event: ReactMouseEvent<HTMLElement>) => {
    if (!suppressClickRef.current) return;
    suppressClickRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  return {
    style:
      dragOffset === null
        ? undefined
        : {
            transform:
              direction === "down" ? `translateY(${dragOffset}px)` : `translateX(${dragOffset}px)`,
            transition: "none",
          },
    props: {
      onPointerDown,
      onPointerMove,
      onPointerUp: (event: ReactPointerEvent<HTMLElement>) => settle(event, false),
      onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => settle(event, true),
      onClickCapture,
    },
  };
}
