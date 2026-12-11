/**
 * Dispatches a synthetic touch-drag on `element`. Browser tests use pointer events rather than
 * Playwright's mouse so touch-only handlers (swipe sheets, swipe rows) are covered.
 */
export async function dragTouch(
  element: Element,
  options: {
    dx: number;
    dy: number;
    steps?: number;
    stepDelayMs?: number;
  },
): Promise<void> {
  const steps = options.steps ?? 6;
  const rect = element.getBoundingClientRect();
  const startX = rect.left + rect.width / 2;
  const startY = rect.top + Math.min(rect.height / 2, 40);
  element.dispatchEvent(
    new PointerEvent("pointerdown", {
      bubbles: true,
      pointerId: 7,
      pointerType: "touch",
      button: 0,
      clientX: startX,
      clientY: startY,
    }),
  );
  for (let step = 1; step <= steps; step++) {
    if (options.stepDelayMs !== undefined && options.stepDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, options.stepDelayMs));
    }
    element.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        pointerId: 7,
        pointerType: "touch",
        clientX: startX + (options.dx * step) / steps,
        clientY: startY + (options.dy * step) / steps,
      }),
    );
  }
  element.dispatchEvent(
    new PointerEvent("pointerup", {
      bubbles: true,
      pointerId: 7,
      pointerType: "touch",
      clientX: startX + options.dx,
      clientY: startY + options.dy,
    }),
  );
}
