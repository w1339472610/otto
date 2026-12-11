import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ListTodoIcon, MessagesSquareIcon, TerminalIcon } from "lucide-react";
import {
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { cn } from "~/lib/utils";
import {
  recordMobileDockTransition,
  useMobileDockTransition,
  type MobileDockTab,
} from "./mobileNavStore";

export type MobilePrimaryTab = MobileDockTab;

const TAB_ORDER: ReadonlyArray<MobilePrimaryTab> = ["space", "tasks", "sessions"];
const DRAG_THRESHOLD_PX = 8;

function tabIndexOf(tab: MobilePrimaryTab): number {
  const index = TAB_ORDER.indexOf(tab);
  return index >= 0 ? index : 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function MobileTabDock(props: {
  readonly activeTab: MobilePrimaryTab;
  readonly spaceBadge?: number;
  readonly tasksBadge?: number;
  readonly sessionsWorking?: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const dockTransition = useMobileDockTransition();
  const navRef = useRef<HTMLElement>(null);
  const dragSessionRef = useRef<{
    readonly pointerId: number;
    readonly startX: number;
    readonly slotWidth: number;
    readonly basePercent: number;
    dragging: boolean;
  } | null>(null);
  const suppressNextClickRef = useRef(false);

  const [dragState, setDragState] = useState<{
    readonly percent: number;
    readonly hoverTab: MobilePrimaryTab;
  } | null>(null);

  const selectTab = (tab: MobilePrimaryTab) => {
    if (tab === props.activeTab) return;
    recordMobileDockTransition(props.activeTab, tab);
    if (tab === "space") {
      void navigate({ to: "/space", search: {} });
      return;
    }
    if (tab === "tasks") {
      void navigate({ to: "/space", search: { tasks: "1" } });
      return;
    }
    void navigate({ to: "/", search: { mode: "sessions" } });
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    const nav = navRef.current;
    if (nav === null) return;
    const rect = nav.getBoundingClientRect();
    const innerWidth = rect.width - 10;
    if (innerWidth <= 0) return;
    dragSessionRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      slotWidth: innerWidth / 3,
      basePercent: tabIndexOf(props.activeTab) * 100,
      dragging: false,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const session = dragSessionRef.current;
    if (session === null || session.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - session.startX;
    if (!session.dragging) {
      if (Math.abs(deltaX) < DRAG_THRESHOLD_PX) return;
      session.dragging = true;
      suppressNextClickRef.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const percent = clamp(session.basePercent + (deltaX / session.slotWidth) * 100, 0, 200);
    const nearestIndex = clamp(Math.round(percent / 100), 0, TAB_ORDER.length - 1);
    const hoverTab = TAB_ORDER[nearestIndex] ?? props.activeTab;
    setDragState({ percent, hoverTab });
  };

  const finishDrag = (event: ReactPointerEvent<HTMLElement>, commit: boolean) => {
    const session = dragSessionRef.current;
    if (session === null || session.pointerId !== event.pointerId) return;
    dragSessionRef.current = null;
    if (!session.dragging) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const targetTab = dragState?.hoverTab ?? props.activeTab;
    setDragState(null);
    if (commit && targetTab !== props.activeTab) {
      selectTab(targetTab);
    }
  };

  const tabs: ReadonlyArray<{
    readonly id: MobilePrimaryTab;
    readonly label: string;
    readonly icon: typeof MessagesSquareIcon;
    readonly dotTone?: "primary" | "warning";
    readonly badge?: number;
  }> = [
    {
      id: "space",
      label: gt({ context: "mobile bottom navigation tab for Otto Space" })`Messages`,
      icon: MessagesSquareIcon,
      ...(props.spaceBadge && props.spaceBadge > 0
        ? { badge: props.spaceBadge, dotTone: "primary" as const }
        : {}),
    },
    {
      id: "tasks",
      label: gt({ context: "mobile bottom navigation tab for assistant tasks" })`Tasks`,
      icon: ListTodoIcon,
      ...(props.tasksBadge && props.tasksBadge > 0
        ? { badge: props.tasksBadge, dotTone: "warning" as const }
        : {}),
    },
    {
      id: "sessions",
      label: gt({ context: "mobile bottom navigation tab for coding sessions" })`Chats`,
      icon: TerminalIcon,
      ...(props.sessionsWorking ? { dotTone: "primary" as const } : {}),
    },
  ];

  const activeIndex = tabIndexOf(props.activeTab);
  const visualActiveTab = dragState?.hoverTab ?? props.activeTab;
  const shouldSlide =
    dragState === null &&
    dockTransition !== null &&
    dockTransition.toTab === props.activeTab &&
    dockTransition.fromTab !== props.activeTab;

  const indicatorStyle: CSSProperties =
    dragState !== null
      ? { transform: `translateX(${dragState.percent}%) scaleX(1.04) scaleY(0.96)` }
      : shouldSlide
        ? ({
            "--mobile-dock-from": `${tabIndexOf(dockTransition.fromTab) * 100}%`,
            "--mobile-dock-to": `${activeIndex * 100}%`,
          } as CSSProperties)
        : { transform: `translateX(${activeIndex * 100}%)` };

  return (
    <>
      <div
        aria-hidden="true"
        className="mobile-floating-bottom-fade pointer-events-none fixed inset-x-0 bottom-0 z-40 h-24 md:hidden"
      />
      <div
        data-mobile-tab-dock=""
        className="mobile-dock-bar pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-6 md:hidden"
      >
        <nav
          ref={navRef}
          aria-label={gt`Primary navigation`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(event) => finishDrag(event, true)}
          onPointerCancel={(event) => finishDrag(event, false)}
          className="mobile-glass-dock-pill pointer-events-auto relative grid h-[60px] w-full max-w-[312px] touch-none grid-cols-3 items-stretch rounded-full p-1.25 select-none"
        >
          <span
            key={shouldSlide ? `slide-${dockTransition.seq}` : "idle"}
            aria-hidden="true"
            style={indicatorStyle}
            className={cn(
              "mobile-glass-active-pill pointer-events-none absolute top-1.25 bottom-1.25 left-1.25 z-0 w-[calc((100%-10px)/3)] rounded-full",
              shouldSlide
                ? "mobile-dock-indicator-slide"
                : dragState === null
                  ? "transition-transform duration-300 ease-out"
                  : undefined,
            )}
          />
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = visualActiveTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={props.activeTab === tab.id ? "page" : undefined}
                aria-label={tab.label}
                onClick={() => {
                  if (suppressNextClickRef.current) {
                    suppressNextClickRef.current = false;
                    return;
                  }
                  selectTab(tab.id);
                }}
                className={cn(
                  "relative z-10 flex flex-col items-center justify-center gap-0.5 rounded-full transition-colors active:scale-[0.95]",
                  active ? "text-primary" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <span className="relative flex items-center justify-center">
                  <Icon className="size-[21px]" strokeWidth={active ? 2.1 : 1.8} />
                  {tab.badge !== undefined && tab.badge > 0 ? (
                    <span
                      className={cn(
                        "absolute -top-1 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-3xs font-semibold leading-none tabular-nums",
                        tab.dotTone === "warning"
                          ? "bg-warning-foreground text-background"
                          : "bg-primary text-primary-foreground",
                      )}
                    >
                      {tab.badge > 99 ? "99+" : tab.badge}
                    </span>
                  ) : tab.dotTone !== undefined ? (
                    <span className="absolute -top-0.5 -right-1.5 size-2 rounded-full bg-primary" />
                  ) : null}
                </span>
                <span
                  className={cn("text-3xs leading-none", active ? "font-semibold" : "font-medium")}
                >
                  {tab.label}
                </span>
              </button>
            );
          })}
        </nav>
      </div>
    </>
  );
}
