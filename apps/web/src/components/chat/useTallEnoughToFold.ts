import { useLayoutEffect, useRef, useState } from "react";

import { observeResize } from "~/lib/observeResize";

/**
 * Put `ref` on the unclipped content inside a fold. By default the content must be
 * twice the chat preview height (11rem) before it folds.
 */
export function useTallEnoughToFold(
  enabled = true,
  { minimumHeightRem = 22, deferUpdate = false } = {},
) {
  const ref = useRef<HTMLDivElement>(null);
  const [tallEnough, setTallEnough] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the fold depends on the rendered height, which only the DOM knows
  useLayoutEffect(() => {
    const content = ref.current;
    if (!enabled || !content) return;
    let frame: number | undefined;
    const unobserve = observeResize(content, (entries) => {
      const height = entries.at(-1)?.borderBoxSize[0]?.blockSize ?? content.offsetHeight;
      const remPx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const next = height >= minimumHeightRem * remPx;
      if (!deferUpdate) {
        setTallEnough(next);
        return;
      }
      // A fold can resize an observed scroll container above it in the DOM.
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setTallEnough(next));
    });
    return () => {
      unobserve();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [enabled, minimumHeightRem, deferUpdate]);
  return { ref, tallEnough: enabled && tallEnough };
}
