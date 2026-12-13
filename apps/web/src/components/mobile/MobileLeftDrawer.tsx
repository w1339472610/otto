import { Dialog } from "@base-ui/react/dialog";
import type { EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { BotIcon, Clock3Icon, MoonIcon, SettingsIcon, SquarePenIcon, SunIcon } from "lucide-react";

import { useTheme } from "~/hooks/useTheme";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { openScheduledTasksCenter } from "~/state/scheduledTasksCenter";
import { useActiveScheduledTasksCount } from "../scheduledTasks/SidebarScheduledTasksButton";
import { AssistantFace } from "../messenger/Faces";
import type { MxAssistant } from "../messenger/messengerModel";
import { setMobileSettingsView } from "./mobileNavStore";
import { useSheetDragToDismiss } from "./useSheetDragToDismiss";

export function MobileLeftDrawer(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly assistants?: ReadonlyArray<MxAssistant>;
  readonly selectedEnvironmentId?: EnvironmentId | null;
  readonly onSelectEnvironment?: (environmentId: EnvironmentId | null) => void;
  readonly onOpenAssistantRoom?: (assistantId: string) => void;
  readonly onOpenAssistantsSettings?: () => void;
  readonly onPrimaryCreate?: () => void;
  readonly primaryCreateLabel?: string;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { resolvedTheme, setAppearanceMode } = useTheme();
  const activeScheduledCount = useActiveScheduledTasksCount();
  const enabledEnvironments = environments.filter((environment) => environment.entry.enabled);

  const close = () => props.onOpenChange(false);
  const drag = useSheetDragToDismiss(close, "left");

  const openSettings = () => {
    close();
    setMobileSettingsView("list");
    void navigate({ to: "/settings/general" });
  };

  const openAssistants = () => {
    close();
    if (props.onOpenAssistantsSettings) {
      props.onOpenAssistantsSettings();
      return;
    }
    void navigate({ to: "/space", search: { settings: "1" } });
  };

  const openScheduledTasks = () => {
    close();
    openScheduledTasksCenter();
  };

  const toggleAppearance = () => {
    setAppearanceMode(resolvedTheme === "dark" ? "light" : "dark");
  };

  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[69] bg-black/25 backdrop-blur-xs transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 dark:bg-black/50" />
        <Dialog.Viewport className="fixed inset-0 z-[70] flex justify-start">
          <Dialog.Popup
            {...drag.props}
            style={drag.style}
            data-mobile-left-drawer=""
            className="mobile-left-drawer relative flex h-dvh w-[84%] max-w-[336px] flex-col text-foreground outline-none transition-transform duration-280 ease-out will-change-transform data-ending-style:-translate-x-full data-starting-style:-translate-x-full"
          >
            <Dialog.Title className="sr-only">
              <T>Navigation menu</T>
            </Dialog.Title>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-24">
              {enabledEnvironments.length > 0 ? (
                <div className="mb-5 flex flex-wrap gap-1.5">
                  {props.onSelectEnvironment && enabledEnvironments.length > 1 ? (
                    <button
                      type="button"
                      data-active={props.selectedEnvironmentId === null ? "true" : undefined}
                      onClick={() => {
                        props.onSelectEnvironment?.(null);
                        close();
                      }}
                      className="mobile-filter-pill inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors"
                    >
                      <T>All</T>
                    </button>
                  ) : null}
                  {enabledEnvironments.map((environment) => {
                    const isConnected = environment.connection.phase === "connected";
                    const isSelected =
                      props.onSelectEnvironment !== undefined
                        ? props.selectedEnvironmentId === environment.environmentId
                        : environment.environmentId === primaryEnvironmentId;
                    return (
                      <button
                        key={environment.environmentId}
                        type="button"
                        data-active={isSelected ? "true" : undefined}
                        onClick={() => {
                          props.onSelectEnvironment?.(environment.environmentId);
                          close();
                        }}
                        className="mobile-filter-pill inline-flex h-8 max-w-44 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors"
                      >
                        <span
                          className={
                            isConnected
                              ? "size-1.5 shrink-0 rounded-full bg-success"
                              : "size-1.5 shrink-0 rounded-full bg-muted-foreground/45"
                          }
                          aria-hidden="true"
                        />
                        <span className="truncate">{environment.label}</span>
                      </button>
                    );
                  })}
                </div>
              ) : null}

              <nav aria-label={gt`Menu`} className="flex flex-col gap-0.5">
                <button
                  type="button"
                  onClick={openAssistants}
                  className="flex min-h-[50px] w-full items-center gap-3.5 rounded-2xl px-2 text-left text-base font-medium text-foreground transition-colors active:bg-foreground/[0.05]"
                >
                  <BotIcon className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.8} />
                  <span className="flex-1 truncate">
                    <T>Assistants</T>
                  </span>
                  {props.assistants && props.assistants.length > 0 ? (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {props.assistants.length}
                    </span>
                  ) : null}
                </button>

                <button
                  type="button"
                  onClick={openScheduledTasks}
                  className="flex min-h-[50px] w-full items-center gap-3.5 rounded-2xl px-2 text-left text-base font-medium text-foreground transition-colors active:bg-foreground/[0.05]"
                >
                  <Clock3Icon className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.8} />
                  <span className="flex-1 truncate">
                    <T>Scheduled tasks</T>
                  </span>
                  {activeScheduledCount > 0 ? (
                    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary/15 px-1.5 text-xs font-semibold text-primary tabular-nums">
                      {activeScheduledCount}
                    </span>
                  ) : null}
                </button>

                <button
                  type="button"
                  onClick={toggleAppearance}
                  className="flex min-h-[50px] w-full items-center gap-3.5 rounded-2xl px-2 text-left text-base font-medium text-foreground transition-colors active:bg-foreground/[0.05]"
                >
                  {resolvedTheme === "dark" ? (
                    <MoonIcon className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.8} />
                  ) : (
                    <SunIcon className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.8} />
                  )}
                  <span className="flex-1 truncate">
                    <T>Appearance</T>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {resolvedTheme === "dark" ? <T>Dark</T> : <T>Light</T>}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={openSettings}
                  className="flex min-h-[50px] w-full items-center gap-3.5 rounded-2xl px-2 text-left text-base font-medium text-foreground transition-colors active:bg-foreground/[0.05]"
                >
                  <SettingsIcon
                    className="size-5 shrink-0 text-muted-foreground"
                    strokeWidth={1.8}
                  />
                  <span className="flex-1 truncate">
                    <T>Settings</T>
                  </span>
                </button>
              </nav>

              {props.assistants && props.assistants.length > 0 && props.onOpenAssistantRoom ? (
                <section className="mt-5" aria-label={gt`Quick jump to assistants`}>
                  <div className="px-2 pb-1.5 text-xs font-semibold text-muted-foreground">
                    <T>Assistants</T>
                  </div>
                  <div className="flex flex-col">
                    {props.assistants.slice(0, 6).map((assistant) => (
                      <button
                        key={assistant.id}
                        type="button"
                        onClick={() => {
                          close();
                          props.onOpenAssistantRoom?.(assistant.id);
                        }}
                        className="flex min-h-11 w-full items-center gap-3 rounded-xl px-2 text-left text-sm font-medium text-foreground transition-colors active:bg-foreground/[0.05]"
                      >
                        <AssistantFace assistant={assistant} size={24} />
                        <span className="min-w-0 flex-1 truncate">{assistant.name}</span>
                      </button>
                    ))}
                  </div>
                </section>
              ) : null}
            </div>

            <div className="mobile-drawer-footer pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between px-5">
              {props.onPrimaryCreate ? (
                <button
                  type="button"
                  onClick={() => {
                    close();
                    props.onPrimaryCreate?.();
                  }}
                  className="pointer-events-auto inline-flex h-11 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition-transform active:scale-95"
                >
                  <SquarePenIcon className="size-4" strokeWidth={2} />
                  <span>{props.primaryCreateLabel ?? gt`New`}</span>
                </button>
              ) : (
                <div />
              )}

              <button
                type="button"
                aria-label={gt`Settings`}
                onClick={openSettings}
                className="mobile-glass-circle pointer-events-auto flex size-11 items-center justify-center rounded-full text-foreground transition-transform active:scale-95"
              >
                <SettingsIcon className="size-5" strokeWidth={1.85} />
              </button>
            </div>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
