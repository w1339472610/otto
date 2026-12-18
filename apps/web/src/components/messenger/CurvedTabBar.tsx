import { type KeyboardEvent, useLayoutEffect, useRef } from "react";

import { observeResize } from "~/lib/observeResize";

export interface ArcTabItem<T extends string> {
  readonly id: T;
  readonly label: string;
  readonly count?: number;
  readonly dot?: boolean;
}

export function CurvedTabBar<T extends string>(props: {
  readonly items: ReadonlyArray<ArcTabItem<T>>;
  readonly active: T;
  readonly ariaLabel: string;
  readonly panelId: string;
  readonly onSelect: (tab: T) => void;
}) {
  const { items, active, ariaLabel, panelId, onSelect } = props;
  const barRef = useRef<HTMLDivElement | null>(null);
  const pathRef = useRef<SVGPathElement | null>(null);
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const spanRef = useRef<{ l: number; r: number } | null>(null);
  const animRef = useRef<number>(0);

  const itemCount = items.length;
  const activeIndex = Math.max(
    0,
    items.findIndex((item) => item.id === active),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs SVG folder-arc path geometry and resize observer with tab DOM layout
  useLayoutEffect(() => {
    const bar = barRef.current;
    const path = pathRef.current;
    if (bar === null || path === null) return;

    const measure = (index: number): { l: number; r: number } | null => {
      const btn = btnRefs.current[index];
      if (!btn) return null;
      const l = btn.offsetLeft + 0.5;
      return { l, r: l + btn.offsetWidth - 1 };
    };

    const draw = (span: { l: number; r: number } | null) => {
      const y = 45.4;
      const width = bar.clientWidth;
      if (span === null) {
        path.setAttribute("d", `M0 ${y} H${width}`);
        return;
      }
      const { l, r } = span;
      const top = y - 43.6;
      const f = 11.5;
      const rad = Math.min(12, Math.max(0, (r - l) / 2));
      const d =
        `M0 ${y}` +
        ` H${l - f}` +
        ` c${f * 0.58} 0 ${f} ${-f * 0.42} ${f} ${-f}` +
        ` V${top + rad}` +
        ` c0 ${-rad * 0.58} ${rad * 0.42} ${-rad} ${rad} ${-rad}` +
        ` H${r - rad}` +
        ` c${rad * 0.58} 0 ${rad} ${rad * 0.42} ${rad} ${rad}` +
        ` V${y - f}` +
        ` c0 ${f * 0.58} ${f * 0.42} ${f} ${f} ${f}` +
        ` H${width}`;
      path.setAttribute("d", d);
    };

    const initialTarget = measure(activeIndex);
    const start = spanRef.current ?? initialTarget;
    const reduce =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    cancelAnimationFrame(animRef.current);
    let animating = false;

    if (
      reduce ||
      start === null ||
      initialTarget === null ||
      (Math.abs(initialTarget.l - start.l) < 0.25 && Math.abs(initialTarget.r - start.r) < 0.25)
    ) {
      spanRef.current = initialTarget;
      draw(initialTarget);
    } else {
      animating = true;
      const startTime = performance.now();
      const step = (now: number) => {
        const target = measure(activeIndex);
        if (target === null) {
          animating = false;
          spanRef.current = null;
          draw(null);
          return;
        }
        const p = Math.max(0, Math.min(1, (now - startTime) / 240));
        const ease = 1 - (1 - p) ** 3;
        const next = {
          l: start.l + (target.l - start.l) * ease,
          r: start.r + (target.r - start.r) * ease,
        };
        spanRef.current = next;
        draw(next);
        if (p < 1) {
          animRef.current = requestAnimationFrame(step);
        } else {
          animating = false;
        }
      };
      step(startTime);
    }

    const observed: Array<Element> = [bar];
    for (let i = 0; i < itemCount; i++) {
      const btn = btnRefs.current[i];
      if (btn) observed.push(btn);
    }
    const stopResize = observeResize(observed, () => {
      if (animating) return;
      const current = measure(activeIndex);
      spanRef.current = current;
      draw(current);
    });
    return () => {
      cancelAnimationFrame(animRef.current);
      stopResize();
    };
  }, [activeIndex, itemCount]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (items.length <= 1) return;
    let nextIndex: number | undefined;
    if (event.key === "ArrowRight") nextIndex = (activeIndex + 1) % items.length;
    else if (event.key === "ArrowLeft") nextIndex = (activeIndex + items.length - 1) % items.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = items.length - 1;
    if (nextIndex === undefined) return;
    const target = items[nextIndex];
    if (!target) return;
    event.preventDefault();
    onSelect(target.id);
    btnRefs.current[nextIndex]?.focus({ preventScroll: true });
  };

  return (
    <div
      ref={barRef}
      role="tablist"
      aria-label={ariaLabel}
      className="mx-botset-arc-tabs"
      onKeyDown={handleKeyDown}
    >
      <svg className="mx-botset-arc-svg" aria-hidden="true">
        <path ref={pathRef} />
      </svg>
      {items.map((item, idx) => {
        const selected = item.id === active;
        return (
          <button
            key={item.id}
            ref={(el) => {
              btnRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            id={`${panelId}-${item.id}`}
            aria-controls={panelId}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            className="mx-botset-arc-tab"
            data-on={selected}
            onClick={() => onSelect(item.id)}
          >
            <span>{item.label}</span>
            {item.count !== undefined && item.count > 0 && (
              <span className="mx-botset-arc-count">{item.count}</span>
            )}
            {item.dot && <span className="mx-botset-pill-dot" />}
          </button>
        );
      })}
    </div>
  );
}
