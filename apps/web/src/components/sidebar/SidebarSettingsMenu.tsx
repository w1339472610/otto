import { lazy, Suspense, useState, type ComponentProps, type ReactNode } from "react";
import { T, useGT } from "gt-react";
import {
  ChartNoAxesColumnIcon,
  ChevronRightIcon,
  MessageSquareWarningIcon,
  MonitorIcon,
  MoonIcon,
  PaletteIcon,
  SettingsIcon,
  SmartphoneIcon,
  SunIcon,
} from "lucide-react";
import { useNavigate } from "@tanstack/react-router";

import { useTheme } from "../../hooks/useTheme";
import { isMacPlatform } from "../../lib/utils";
import {
  Menu,
  MenuGroup,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem, useSidebarMobile } from "../ui/sidebar";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

const ConnectPhoneDialog = lazy(() => import("../settings/ConnectPhoneDialog"));

const SIDEBAR_FEEDBACK_URL = "https://my.feishu.cn/share/base/form/shrcnLlJXYUkoPIZvdbyC8h4R4b";

function SidebarSettingsTriggerButton({
  label,
  children,
  ...rest
}: {
  label: string;
  children?: ReactNode;
} & Omit<ComponentProps<typeof SidebarMenuButton>, "children" | "tooltip" | "aria-label">) {
  return (
    <SharedTooltipTrigger
      render={<SidebarMenuButton aria-label={label} size="icon" type="button" {...rest} />}
      label={label}
    >
      {children}
    </SharedTooltipTrigger>
  );
}

export function SidebarSettingsMenu() {
  const navigate = useNavigate();
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const { appearanceMode, setAppearanceMode } = useTheme();
  const settingsShortcut = isMacPlatform(navigator.platform) ? "⌘," : "Ctrl+,";

  const closeMobileSidebar = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
  };

  const [connectingPhone, setConnectingPhone] = useState(false);
  const openAccessSettings = () => {
    setConnectingPhone(false);
    closeMobileSidebar();
    void navigate({ to: "/settings/access" });
  };

  const handleUsageClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/usage" });
  };

  const handleFeedbackClick = () => {
    window.open(SIDEBAR_FEEDBACK_URL, "_blank", "noopener,noreferrer");
  };

  const handleMoreSettingsClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/settings" });
  };

  return (
    <SidebarMenuItem className="shrink-0">
      <Menu>
        <MenuTrigger render={<SidebarSettingsTriggerButton label={gt`Settings`} />}>
          <SettingsIcon />
        </MenuTrigger>
        <MenuPopup
          align="start"
          side="top"
          sideOffset={8}
          collisionAvoidance={{ side: "flip", align: "shift" }}
          className="w-[min(15.5rem,var(--available-width))]"
        >
          <div className="flex items-center justify-between gap-2 px-2 py-1 text-sm text-foreground">
            <span className="inline-flex min-w-0 items-center gap-2">
              <PaletteIcon className="size-4 shrink-0 text-muted-foreground opacity-80" />
              <span className="truncate">
                <T>Appearance</T>
              </span>
            </span>
            <ToggleGroup
              aria-label={gt`Appearance`}
              variant="segmented"
              value={[appearanceMode]}
              onValueChange={(next) => {
                const value = next[0];
                if (value === "light" || value === "dark" || value === "system") {
                  setAppearanceMode(value);
                }
              }}
            >
              <Toggle aria-label={gt`Light`} value="light">
                <SunIcon className="size-3.5" />
              </Toggle>
              <Toggle aria-label={gt`Dark`} value="dark">
                <MoonIcon className="size-3.5" />
              </Toggle>
              <Toggle aria-label={gt`System`} value="system">
                <MonitorIcon className="size-3.5" />
              </Toggle>
            </ToggleGroup>
          </div>

          <MenuSeparator />

          <MenuGroup>
            <MenuItem onClick={() => setConnectingPhone(true)}>
              <SmartphoneIcon />
              <span>
                <T>Connect phone</T>
              </span>
            </MenuItem>
            <MenuItem onClick={handleUsageClick}>
              <ChartNoAxesColumnIcon />
              <span>
                <T>Usage</T>
              </span>
            </MenuItem>
            <MenuItem onClick={handleFeedbackClick}>
              <MessageSquareWarningIcon />
              <span>
                <T>Feedback</T>
              </span>
            </MenuItem>
          </MenuGroup>

          <MenuSeparator />

          <MenuGroup>
            <MenuItem onClick={handleMoreSettingsClick}>
              <SettingsIcon />
              <span>
                <T>More settings</T>
              </span>
              <MenuShortcut>{settingsShortcut}</MenuShortcut>
              <ChevronRightIcon className="size-3.5 text-muted-foreground/70" />
            </MenuItem>
          </MenuGroup>
        </MenuPopup>
      </Menu>
      {connectingPhone && (
        <Suspense fallback={null}>
          <ConnectPhoneDialog
            onClose={() => setConnectingPhone(false)}
            onManage={openAccessSettings}
          />
        </Suspense>
      )}
    </SidebarMenuItem>
  );
}
