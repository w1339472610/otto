import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import {
  __setClientSettingsForTests,
  getClientSettings,
  persistClientSettingsPatch,
} from "../../hooks/useSettings";
import { SidebarProvider } from "../ui/sidebar";
import { ConnectedAppsLauncher } from "./ConnectedAppsLauncher";

const state = vi.hoisted(() => ({ connectedCatalogIds: [] as ReadonlyArray<string> }));

vi.mock("./useConnectedApps", () => ({
  useConnectedApps: () => ({
    isLive: false,
    statusOf: (app: { readonly id: string }) =>
      state.connectedCatalogIds.includes(app.id)
        ? ("connected" as const)
        : ("disconnected" as const),
    connectedCatalogIds: state.connectedCatalogIds,
    customServers: [],
    oauthFlow: null,
    busyServer: null,
    startOAuth: async () => null,
    completeOAuth: async () => null,
    cancelOAuth: () => {},
    connectWithKey: async () => null,
    disconnect: async () => null,
    addCustomServer: async () => null,
    refresh: () => {},
  }),
}));
vi.mock("./useBotSpace", () => ({
  useBotSpace: () => ({ snapshot: null, error: null, command: async () => null }),
}));

it("shows the chip only while its Labs switch is on, and Escape closes its dialog", async () => {
  state.connectedCatalogIds = [];
  using stack = new DisposableStack();
  const previousSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previousSettings));
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, connectedAppsEnabled: false });
  await using screen = await render(
    <SidebarProvider>
      <ConnectedAppsLauncher isMock={false} />
    </SidebarProvider>,
    { router: "/space" },
  );
  const chip = screen.getByRole("button", { name: "Connected apps" });
  await expect.element(chip).not.toBeInTheDocument();

  await persistClientSettingsPatch({ connectedAppsEnabled: true }, async () => {});
  await userEvent.click(chip);
  await expect.element(page.getByRole("dialog", { name: "连接应用" })).toBeVisible();

  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("dialog", { name: "连接应用" })).not.toBeInTheDocument();

  await userEvent.click(chip);
  await persistClientSettingsPatch({ connectedAppsEnabled: false }, async () => {});
  await expect.element(chip).not.toBeInTheDocument();
  await expect.element(page.getByRole("dialog", { name: "连接应用" })).not.toBeInTheDocument();
});
