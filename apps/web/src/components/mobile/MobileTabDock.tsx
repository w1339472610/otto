import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  MessageSquareTextIcon,
  MessagesSquareIcon,
  SettingsIcon,
  SquarePenIcon,
} from "lucide-react";

import { cn } from "~/lib/utils";
import { setMobileSettingsView } from "./mobileNavStore";

export type MobilePrimaryTab = "space" | "sessions" | "settings";

export function MobileTabDock(props: {
  readonly activeTab: MobilePrimaryTab;
  readonly spaceBadge?: number;
  readonly sessionsWorking?: boolean;
  readonly onCompose?: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();

  const selectTab = (tab: MobilePrimaryTab) => {
    if (tab === "space") {
      if (props.activeTab === "space") return;
      void navigate({ to: "/space", search: {} });
      return;
    }
    if (tab === "sessions") {
      if (props.activeTab === "sessions") return;
      void navigate({ to: "/", search: { mode: "sessions" } });
      return;
    }
    setMobileSettingsView("list");
    if (props.activeTab === "settings") return;
    void navigate({ to: "/settings/general" });
  };

  const tabs: ReadonlyArray<{
    readonly id: MobilePrimaryTab;
    readonly label: string;
    readonly icon: typeof MessagesSquareIcon;
    readonly badge?: number;
    readonly dot?: boolean;
  }> = [
    {
      id: "space",
      label: gt({ context: "mobile bottom navigation tab for Otto Space" })`Space`,
      icon: MessagesSquareIcon,
      ...(props.spaceBadge && props.spaceBadge > 0 ? { badge: props.spaceBadge } : {}),
    },
    {
      id: "sessions",
      label: gt({ context: "mobile bottom navigation tab for coding sessions" })`Chats`,
      icon: MessageSquareTextIcon,
      ...(props.sessionsWorking ? { dot: true } : {}),
    },
    {
      id: "settings",
      label: gt({ context: "mobile bottom navigation tab for settings" })`Settings`,
      icon: SettingsIcon,
    },
  ];

  const showCompose = props.activeTab === "sessions" && props.onCompose !== undefined;

  return (
    <div
      data-mobile-tab-dock=""
      className="mobile-dock-bar pointer-events-none fixed inset-x-0 bottom-0 z-50 grid grid-cols-[minmax(3.25rem,1fr)_auto_minmax(3.25rem,1fr)] items-center gap-2.5 px-3 md:hidden"
    >
      <div aria-hidden="true" />
      <nav
        aria-label={gt`Primary navigation`}
        className="mobile-glass-dock-pill pointer-events-auto flex h-13 items-center gap-1 justify-self-center rounded-full p-1"
      >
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
                "relative flex h-11 min-w-16 flex-col items-center justify-center gap-0.5 rounded-full px-2.5 transition-colors active:scale-[0.97]",
                active
                  ? "mobile-glass-active-pill text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="relative flex items-center justify-center">
                <Icon className="size-[19px]" strokeWidth={active ? 2.1 : 1.75} />
                {tab.badge !== undefined && tab.badge > 0 ? (
                  <span className="absolute -top-1 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-3xs font-semibold leading-none text-primary-foreground tabular-nums">
                    {tab.badge > 99 ? "99+" : tab.badge}
                  </span>
                ) : tab.dot ? (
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
      <div className="flex items-center justify-start">
        {showCompose ? (
          <button
            type="button"
            aria-label={gt`New thread`}
            onClick={props.onCompose}
            className="mobile-glass-dock-pill pointer-events-auto flex size-13 shrink-0 items-center justify-center rounded-full text-foreground transition-transform active:scale-95"
          >
            <SquarePenIcon className="size-[19px]" strokeWidth={1.9} />
          </button>
        ) : null}
      </div>
    </div>
  );
}
