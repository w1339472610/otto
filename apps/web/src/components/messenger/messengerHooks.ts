import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { observeResize } from "~/lib/observeResize";

/**
 * Keeps a scrolling list at its newest content: it opens at the bottom, follows growth while
 * the reader is there, and stops following once they scroll up. Key the list by what it shows,
 * so a new conversation opens at its end.
 */
export function useAutoScroll(): {
  readonly attach: (element: HTMLDivElement | null) => void;
  readonly isAway: boolean;
  readonly pauseFollowing: () => void;
  readonly scrollToBottom: () => void;
  readonly element: HTMLDivElement | null;
} {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [isAway, setIsAway] = useState(false);
  const pin = useRef<() => void>(() => {});
  // Whether the list is held at its end, and where it was last left.
  const atEnd = useRef(true);
  const leftAt = useRef(0);
  // Content growth can briefly move scrollTop upward before it is pinned again. Only
  // remember scroll events caused by an input, so that movement does not release the pin.
  const manualScrollUntil = useRef(0);

  const attach = (node: HTMLDivElement | null) => {
    setElement(node);
    if (node !== null) {
      setIsAway(false);
    }
  };

  const scrollToBottom = () => {
    if (element === null) return;
    atEnd.current = true;
    setIsAway(false);
    leftAt.current = element.scrollTop;
    manualScrollUntil.current = performance.now() + 500;
    element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
  };

  const pauseFollowing = () => {
    atEnd.current = false;
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- wires the scroll listener and pins the list to its end before first paint
  useLayoutEffect(() => {
    if (element === null) return;
    const toEnd = (node: HTMLDivElement) => {
      node.scrollTo({ top: node.scrollHeight });
      leftAt.current = node.scrollTop;
    };
    // Opens at the end.
    atEnd.current = true;
    toEnd(element);
    const rememberManualScroll = (duration = 500) => {
      manualScrollUntil.current = performance.now() + duration;
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.target === element) rememberManualScroll();
    };
    const onPointerUp = () => {
      manualScrollUntil.current = performance.now() + 100;
    };
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0 && element.scrollTop > 0) rememberManualScroll();
    };
    const onTouchStart = () => {
      rememberManualScroll(1000);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.target === element &&
        ["ArrowUp", "PageUp", "Home"].includes(event.key) &&
        element.scrollTop > 0
      ) {
        rememberManualScroll();
      }
    };
    const onScroll = () => {
      // Only a move up counts as leaving the bottom: content growing under a pinned list
      // also scrolls it, and that must not unpin it.
      const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
      const manual = performance.now() < manualScrollUntil.current;
      if (!manual && atEnd.current) {
        pin.current();
        return;
      }
      if (distance < 80) {
        atEnd.current = true;
        setIsAway(false);
      } else if (manual && element.scrollTop < leftAt.current - 2) {
        atEnd.current = false;
        if (distance >= 120) setIsAway(true);
      }
      leftAt.current = element.scrollTop;
    };
    pin.current = () => {
      if (atEnd.current) {
        toEnd(element);
      } else {
        const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
        setIsAway(distance >= 120);
      }
    };
    // The inner wrapper grows with every message and with whatever one of them expands.
    const inner = element.firstElementChild;
    const unobserve = inner === null ? () => {} : observeResize(inner, pin.current);
    element.addEventListener("scroll", onScroll);
    element.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerup", onPointerUp);
    element.addEventListener("wheel", onWheel, { passive: true });
    element.addEventListener("touchstart", onTouchStart, { passive: true });
    element.addEventListener("keydown", onKeyDown);
    return () => {
      element.removeEventListener("scroll", onScroll);
      element.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("touchstart", onTouchStart);
      element.removeEventListener("keydown", onKeyDown);
      unobserve();
      pin.current = () => {};
    };
  }, [element]);

  return { attach, isAway, pauseFollowing, scrollToBottom, element };
}

/** `now`, as the page loaded, advanced once a second while something is in flight. */
export function useNow(loadedAt: number, ticking: boolean): number {
  const [offset, setOffset] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- interval timer that advances `now` once a second while something is in flight
  useEffect(() => {
    if (!ticking) return;
    const tick = () => setOffset(Date.now() - loadedAt);
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [loadedAt, ticking]);
  return loadedAt + offset;
}
