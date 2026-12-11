import {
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
  lastY: number;
  lastTime: number;
  velocityY: number;
}

function findScrollParent(element: Element | null): HTMLElement | null {
  let current = element?.parentElement ?? null;
  while (current !== null) {
    const overflowY = getComputedStyle(current).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") return current;
    current = current.parentElement;
  }
  return null;
}

/**
 * Drag a bottom-sheet popup down to dismiss it. Vertical drags win only when the content is
 * scrolled to the top, so horizontal trays and scrollable bodies keep their native gestures.
 */
export function useSheetDragToDismiss(onDismiss: () => void) {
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

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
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
      lastY: event.clientY,
      lastTime: event.timeStamp,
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
      if (Math.abs(dx) >= Math.abs(dy) || dy <= 0 || scrolledDown) {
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
      gesture.velocityY = (event.clientY - gesture.lastY) / elapsed;
      gesture.lastY = event.clientY;
      gesture.lastTime = event.timeStamp;
    }
    setDragOffset(Math.max(0, dy));
  };

  const settle = (event: ReactPointerEvent<HTMLElement>) => {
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
    if (!dragged) return;

    const height = event.currentTarget.getBoundingClientRect().height;
    const distance = Math.max(0, gesture.lastY - gesture.startY);
    const shouldDismiss =
      distance > height * CLOSE_DISTANCE_RATIO || gesture.velocityY > CLOSE_VELOCITY_PX_PER_MS;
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
        : { transform: `translateY(${dragOffset}px)`, transition: "none" },
    props: {
      onPointerDown,
      onPointerMove,
      onPointerUp: settle,
      onPointerCancel: settle,
      onClickCapture,
    },
  };
}
