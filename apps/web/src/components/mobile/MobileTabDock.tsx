import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ListTodoIcon, MessagesSquareIcon, TerminalIcon } from "lucide-react";

import { cn } from "~/lib/utils";

export type MobilePrimaryTab = "space" | "tasks" | "sessions";

export function MobileTabDock(props: {
  readonly activeTab: MobilePrimaryTab;
  readonly spaceBadge?: number;
  readonly tasksBadge?: number;
  readonly sessionsWorking?: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();

  const selectTab = (tab: MobilePrimaryTab) => {
    if (tab === "space") {
      if (props.activeTab === "space") return;
      void navigate({ to: "/space", search: {} });
      return;
    }
    if (tab === "tasks") {
      if (props.activeTab === "tasks") return;
      void navigate({ to: "/space", search: { tasks: "1" } });
      return;
    }
    if (props.activeTab === "sessions") return;
    void navigate({ to: "/", search: { mode: "sessions" } });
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

  const indicatorShiftClass =
    props.activeTab === "space"
      ? "translate-x-0"
      : props.activeTab === "tasks"
        ? "translate-x-full"
        : "translate-x-[200%]";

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
          aria-label={gt`Primary navigation`}
          className="mobile-glass-dock-pill pointer-events-auto relative grid h-[60px] w-full max-w-[312px] grid-cols-3 items-stretch rounded-full p-1.25"
        >
          <span
            aria-hidden="true"
            className={cn(
              "mobile-glass-active-pill pointer-events-none absolute top-1.25 bottom-1.25 left-1.25 z-0 w-[calc((100%-10px)/3)] rounded-full transition-transform duration-300 ease-out",
              indicatorShiftClass,
            )}
          />
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = props.activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={active ? "page" : undefined}
                aria-label={tab.label}
                onClick={() => selectTab(tab.id)}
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
