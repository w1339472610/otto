import { Dialog } from "@base-ui/react/dialog";
import type { EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  BotIcon,
  ChevronRightIcon,
  MonitorIcon,
  MoonIcon,
  SettingsIcon,
  SquarePenIcon,
  SunIcon,
} from "lucide-react";

import { useTheme } from "~/hooks/useTheme";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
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
  const enabledEnvironments = environments.filter((environment) => environment.entry.enabled);
  const singleEnvironment = enabledEnvironments.length === 1 ? enabledEnvironments[0] : undefined;
  const hasQuickAssistants = Boolean(
    props.assistants && props.assistants.length > 0 && props.onOpenAssistantRoom,
  );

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

  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[69] bg-black/25 backdrop-blur-xs transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 dark:bg-black/50" />
        <Dialog.Viewport className="fixed inset-0 z-[70] flex justify-start">
          <Dialog.Popup
            {...drag.props}
            style={drag.style}
            data-mobile-left-drawer=""
            className="mobile-left-drawer relative flex h-dvh w-[84%] max-w-[336px] flex-col overflow-hidden text-foreground outline-none transition-transform duration-280 ease-out will-change-transform data-ending-style:-translate-x-full data-starting-style:-translate-x-full"
          >
            <Dialog.Title className="sr-only">
              <T>Navigation menu</T>
            </Dialog.Title>

            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-24">
              {singleEnvironment ? (
                <div className="mb-4">
                  <div className="mobile-drawer-group flex items-center gap-3 rounded-2xl px-3 py-2.5">
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-primary/25 bg-primary/12 text-primary">
                      <MonitorIcon className="size-4.5" strokeWidth={1.85} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold text-foreground">
                        {singleEnvironment.label}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span
                          className={
                            singleEnvironment.connection.phase === "connected"
                              ? "size-1.5 shrink-0 rounded-full bg-success"
                              : "size-1.5 shrink-0 rounded-full bg-muted-foreground/45"
                          }
                          aria-hidden="true"
                        />
                        <span>
                          {singleEnvironment.connection.phase === "connected" ? (
                            <T>Connected</T>
                          ) : (
                            <T>Offline</T>
                          )}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              ) : enabledEnvironments.length > 1 ? (
                <div className="mb-4">
                  <div className="mobile-drawer-group flex flex-wrap gap-1.5 rounded-2xl p-2.5">
                    {props.onSelectEnvironment ? (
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
                </div>
              ) : null}

              {hasQuickAssistants && props.assistants ? (
                <section className="mb-4" aria-label={gt`Quick jump to assistants`}>
                  <div className="px-2 pb-1.5 text-2xs font-semibold tracking-wide text-muted-foreground/80">
                    <T>Assistants</T>
                  </div>
                  <div className="mobile-drawer-group mobile-drawer-divider overflow-hidden rounded-2xl">
                    {props.assistants.slice(0, 5).map((assistant) => (
                      <button
                        key={assistant.id}
                        type="button"
                        onClick={() => {
                          close();
                          props.onOpenAssistantRoom?.(assistant.id);
                        }}
                        className="flex min-h-[44px] w-full items-center gap-3 px-3 text-left text-sm font-medium text-foreground transition-colors active:bg-foreground/[0.05]"
                      >
                        <AssistantFace assistant={assistant} size={24} />
                        <span className="min-w-0 flex-1 truncate">{assistant.name}</span>
                        <ChevronRightIcon
                          className="size-4 shrink-0 text-muted-foreground/45"
                          strokeWidth={1.8}
                        />
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={openAssistants}
                      className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 text-left text-sm font-medium text-primary transition-colors active:bg-foreground/[0.05]"
                    >
                      <span className="truncate">
                        <T>Manage all assistants</T>
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1">
                        <span className="text-xs tabular-nums opacity-80">
                          {props.assistants.length}
                        </span>
                        <ChevronRightIcon className="size-4 opacity-75" strokeWidth={1.9} />
                      </span>
                    </button>
                  </div>
                </section>
              ) : null}

              <section aria-label={gt`Preferences`}>
                <div className="px-2 pb-1.5 text-2xs font-semibold tracking-wide text-muted-foreground/80">
                  <T>Preferences</T>
                </div>
                <nav
                  aria-label={gt`Menu`}
                  className="mobile-drawer-group mobile-drawer-divider overflow-hidden rounded-2xl"
                >
                  {!hasQuickAssistants ? (
                    <button
                      type="button"
                      onClick={openAssistants}
                      className="flex min-h-[48px] w-full items-center gap-3 px-3 text-left text-sm font-medium text-foreground transition-colors active:bg-foreground/[0.05]"
                    >
                      <BotIcon
                        className="size-[18px] shrink-0 text-muted-foreground"
                        strokeWidth={1.85}
                      />
                      <span className="flex-1 truncate">
                        <T>Assistants</T>
                      </span>
                      {props.assistants && props.assistants.length > 0 ? (
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {props.assistants.length}
                        </span>
                      ) : null}
                      <ChevronRightIcon
                        className="size-4 shrink-0 text-muted-foreground/50"
                        strokeWidth={1.8}
                      />
                    </button>
                  ) : null}

                  <div className="flex min-h-[48px] w-full items-center gap-3 px-3 text-sm font-medium text-foreground">
                    {resolvedTheme === "dark" ? (
                      <MoonIcon
                        className="size-[18px] shrink-0 text-muted-foreground"
                        strokeWidth={1.85}
                      />
                    ) : (
                      <SunIcon
                        className="size-[18px] shrink-0 text-muted-foreground"
                        strokeWidth={1.85}
                      />
                    )}
                    <span className="flex-1 truncate">
                      <T>Appearance</T>
                    </span>
                    <div
                      role="group"
                      aria-label={gt`Appearance`}
                      className="mobile-theme-segment inline-flex items-center gap-0.5 rounded-full p-0.5"
                    >
                      <button
                        type="button"
                        aria-label={gt`Light`}
                        aria-pressed={resolvedTheme === "light"}
                        data-active={resolvedTheme === "light" ? "true" : undefined}
                        onClick={() => setAppearanceMode("light")}
                        className="mobile-theme-segment-btn flex h-7 w-8 items-center justify-center rounded-full text-muted-foreground transition-all"
                      >
                        <SunIcon className="size-3.5" strokeWidth={2} />
                      </button>
                      <button
                        type="button"
                        aria-label={gt`Dark`}
                        aria-pressed={resolvedTheme === "dark"}
                        data-active={resolvedTheme === "dark" ? "true" : undefined}
                        onClick={() => setAppearanceMode("dark")}
                        className="mobile-theme-segment-btn flex h-7 w-8 items-center justify-center rounded-full text-muted-foreground transition-all"
                      >
                        <MoonIcon className="size-3.5" strokeWidth={2} />
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={openSettings}
                    className="flex min-h-[48px] w-full items-center gap-3 px-3 text-left text-sm font-medium text-foreground transition-colors active:bg-foreground/[0.05]"
                  >
                    <SettingsIcon
                      className="size-[18px] shrink-0 text-muted-foreground"
                      strokeWidth={1.85}
                    />
                    <span className="flex-1 truncate">
                      <T>Settings</T>
                    </span>
                    <ChevronRightIcon
                      className="size-4 shrink-0 text-muted-foreground/50"
                      strokeWidth={1.8}
                    />
                  </button>
                </nav>
              </section>
            </div>

            {props.onPrimaryCreate ? (
              <div className="mobile-drawer-footer pointer-events-none absolute inset-x-0 bottom-0 flex items-center px-4">
                <button
                  type="button"
                  onClick={() => {
                    close();
                    props.onPrimaryCreate?.();
                  }}
                  className="pointer-events-auto inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition-transform active:scale-[0.98]"
                >
                  <SquarePenIcon className="size-4" strokeWidth={2} />
                  <span>{props.primaryCreateLabel ?? gt`New`}</span>
                </button>
              </div>
            ) : null}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
