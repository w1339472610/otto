import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { SidebarMenu, SidebarProvider } from "../ui/sidebar";
import { SidebarSettingsMenu } from "./SidebarSettingsMenu";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  appearanceMode: "light" as "light" | "dark" | "system",
  setAppearanceMode: vi.fn(),
}));

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    useNavigate: () => mocks.navigate,
  };
});

vi.mock("../../hooks/useTheme", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../hooks/useTheme")>();
  return {
    ...actual,
    useTheme: () => ({
      ...actual.useTheme(),
      appearanceMode: mocks.appearanceMode,
      setAppearanceMode: mocks.setAppearanceMode,
    }),
  };
});

vi.mock("../settings/ConnectPhoneDialog", () => ({
  default: ({ onClose, onManage }: { onClose: () => void; onManage: () => void }) => (
    <div role="dialog" aria-label="Connect phone">
      <button type="button" onClick={onManage}>
        Manage devices and access
      </button>
      <button type="button" onClick={onClose}>
        Close
      </button>
    </div>
  ),
}));

function renderMenu() {
  return render(
    <SharedTooltipProvider>
      <SidebarProvider defaultOpen>
        <div className="p-20">
          <SidebarMenu>
            <SidebarSettingsMenu />
          </SidebarMenu>
        </div>
      </SidebarProvider>
    </SharedTooltipProvider>,
  );
}

describe("SidebarSettingsMenu", () => {
  it("opens the quick menu on click and switches appearance inline", async () => {
    mocks.navigate.mockReset();
    mocks.setAppearanceMode.mockReset();
    await using screen = await renderMenu();

    await userEvent.click(screen.getByRole("button", { name: "Settings" }));

    await expect.element(page.getByRole("menuitem", { name: "Connect phone" })).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: "Usage" })).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: "Feedback" })).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: /More settings/ })).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Dark" }));
    expect(mocks.setAppearanceMode).toHaveBeenCalledWith("dark");
    await expect.element(page.getByRole("menuitem", { name: "Connect phone" })).toBeVisible();
  });

  it("opens Connect phone dialog and navigates to access, usage, and settings", async () => {
    mocks.navigate.mockReset();
    await using screen = await renderMenu();

    await userEvent.click(screen.getByRole("button", { name: "Settings" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Connect phone" }));
    await expect.element(page.getByRole("dialog", { name: "Connect phone" })).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Manage devices and access" }));
    expect(mocks.navigate).toHaveBeenLastCalledWith({ to: "/settings/access" });
    await expect
      .element(page.getByRole("dialog", { name: "Connect phone" }))
      .not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Settings" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Usage" }));
    expect(mocks.navigate).toHaveBeenLastCalledWith({ to: "/usage" });

    await userEvent.click(screen.getByRole("button", { name: "Settings" }));
    await userEvent.click(page.getByRole("menuitem", { name: /More settings/ }));
    expect(mocks.navigate).toHaveBeenLastCalledWith({ to: "/settings" });
  });

  it("opens the feedback form in a new tab", async () => {
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    try {
      await using screen = await renderMenu();

      await userEvent.click(screen.getByRole("button", { name: "Settings" }));
      await userEvent.click(page.getByRole("menuitem", { name: "Feedback" }));

      expect(openSpy).toHaveBeenCalledWith(
        "https://my.feishu.cn/share/base/form/shrcnLlJXYUkoPIZvdbyC8h4R4b",
        "_blank",
        "noopener,noreferrer",
      );
    } finally {
      openSpy.mockRestore();
    }
  });
});
