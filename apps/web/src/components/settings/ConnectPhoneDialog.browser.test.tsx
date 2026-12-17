import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  AuthStandardClientScopes,
  EnvironmentId,
  type AuthPairingCredentialResult,
  type ServerDirectEndpoint,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import ConnectPhoneDialog from "./ConnectPhoneDialog";
import { readOnlyPairingScopes } from "./ConnectionsSettings.logic";

const envId = EnvironmentId.make("env-local");
const allScopes = [
  ...AuthStandardClientScopes,
  AuthAccessReadScope,
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
];

const state = vi.hoisted(() => ({
  directEndpoints: [] as ReadonlyArray<ServerDirectEndpoint>,
  clientSessions: [] as Array<{ id: string; client: { label?: string } }>,
  pairingLinks: [] as Array<{ id: string }>,
  create: vi.fn(),
  revoke: vi.fn(),
}));

vi.mock("@effect/atom-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@effect/atom-react")>();
  return {
    ...actual,
    useAtomRefresh: () => vi.fn(),
  };
});

vi.mock("./useAccessEnvironment", () => ({
  useAccessEnvironment: () => ({
    environment: {
      environmentId: envId,
      label: "Work MacBook",
      connection: { phase: "connected" },
      serverConfig: {
        directEndpoints: state.directEndpoints,
      },
    },
    label: "Work MacBook",
  }),
}));

vi.mock("~/state/environments", () => ({
  usePrimaryEnvironmentId: () => envId,
}));

vi.mock("~/state/session", () => ({
  useEnvironmentSessionState: () => ({
    data: {
      authenticated: true,
      sessionId: "sess-1",
      scopes: allScopes,
      permissions: allScopes,
      auth: { policy: "remote-reachable" },
    },
    isPending: false,
  }),
  useEnvironmentScope: (_id: EnvironmentId, scope: string) => allScopes.includes(scope as never),
  readEnvironmentScope: (_id: EnvironmentId, scope: string) => allScopes.includes(scope as never),
}));

vi.mock("~/state/query", () => ({
  useEnvironmentQuery: (atom: unknown) => {
    if (atom === null) return { data: null, error: null, isPending: false, refresh: vi.fn() };
    return {
      data: {
        type: "snapshot",
        payload: {
          clientSessions: state.clientSessions,
          pairingLinks: state.pairingLinks,
        },
      },
      error: null,
      isPending: false,
      refresh: vi.fn(),
    };
  },
}));

vi.mock("~/state/auth", () => ({
  authEnvironment: {
    accessChanges: () => Symbol("accessChanges"),
    createPairingCredential: Symbol("createPairingCredential"),
    revokePairingLink: Symbol("revokePairingLink"),
  },
}));

vi.mock("~/state/server", () => ({
  serverEnvironment: {
    configProjection: () => Symbol("configProjection"),
  },
}));

vi.mock("~/state/use-atom-command", async () => {
  const { authEnvironment } = await import("~/state/auth");
  return {
    useAtomCommand: (cmd: unknown) => {
      if (cmd === authEnvironment.createPairingCredential) return state.create;
      if (cmd === authEnvironment.revokePairingLink) return state.revoke;
      return vi.fn();
    },
  };
});

function makeGrant(id: string, label: string): AuthPairingCredentialResult {
  return {
    id,
    credential: `PAIR-${id}`,
    label,
    scopes: [...AuthStandardClientScopes],
    subject: "phone",
    createdAt: DateTime.makeUnsafe("2099-01-01T00:00:00.000Z"),
    expiresAt: DateTime.makeUnsafe("2099-01-01T00:05:00.000Z"),
  } as unknown as AuthPairingCredentialResult;
}

function setup(endpoints?: ReadonlyArray<ServerDirectEndpoint>) {
  state.directEndpoints = endpoints ?? [
    { kind: "lan", httpBaseUrl: "http://192.168.1.25:3773" } as ServerDirectEndpoint,
    { kind: "tailnet", httpBaseUrl: "https://macbook.tail123.ts.net" } as ServerDirectEndpoint,
  ];
  state.clientSessions = [];
  state.pairingLinks = [];
  state.create.mockReset();
  state.revoke.mockReset();
  let seq = 0;
  state.create.mockImplementation(
    async ({ input }: { input: { label: string; scopes: ReadonlyArray<string> } }) => {
      seq += 1;
      const grant = makeGrant(`grant-${seq}`, input.label);
      state.pairingLinks = [{ id: grant.id }];
      return { _tag: "Success", value: grant };
    },
  );
  state.revoke.mockResolvedValue({ _tag: "Success", value: undefined });
}

describe("ConnectPhoneDialog", () => {
  it("shares one pairing code across Local network and Tailscale tabs and re-mints on permission change", async () => {
    setup();
    await using _screen = await render(<ConnectPhoneDialog onClose={vi.fn()} onManage={vi.fn()} />);

    await expect.element(page.getByText("http://192.168.1.25:3773")).toBeVisible();
    expect(state.create).toHaveBeenCalledTimes(1);

    await userEvent.click(page.getByRole("tab", { name: /Tailscale/ }));
    await expect.element(page.getByText("https://macbook.tail123.ts.net")).toBeVisible();
    expect(state.create).toHaveBeenCalledTimes(1);

    await userEvent.click(page.getByRole("button", { name: "Read only" }));
    await expect
      .element(page.getByText("Can view conversations, files and terminal output."))
      .toBeVisible();
    expect(state.revoke).toHaveBeenCalledWith({
      environmentId: envId,
      input: { id: "grant-1" },
    });
    expect(state.create).toHaveBeenCalledTimes(2);
    expect(state.create.mock.calls[1]?.[0]?.input?.scopes).toEqual([...readOnlyPairingScopes]);
  });

  it("shows Tailscale guidance when no Tailscale endpoint is configured", async () => {
    setup([{ kind: "lan", httpBaseUrl: "http://192.168.1.25:3773" } as ServerDirectEndpoint]);
    await using _screen = await render(<ConnectPhoneDialog onClose={vi.fn()} onManage={vi.fn()} />);

    await expect.element(page.getByText("http://192.168.1.25:3773")).toBeVisible();
    await userEvent.click(page.getByRole("tab", { name: /Tailscale/ }));
    await expect
      .element(
        page.getByText("No Tailscale address found. Connect both devices to the same tailnet."),
      )
      .toBeVisible();
  });
});
