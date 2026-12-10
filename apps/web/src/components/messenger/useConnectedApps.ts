import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { McpServerName, type McpServerConfig } from "@t3tools/contracts";
import { useState } from "react";

import { usePrimaryEnvironmentId } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  CATALOG_APP_IDS,
  CONNECTED_APPS_CATALOG,
  type ConnectedAppItem,
  type CustomMcpServerItem,
  normalizeMcpServerName,
} from "./connectedAppsCatalog";

export type AppConnectionState = "disconnected" | "needs-auth" | "connected";

export interface ActiveOAuthFlow {
  readonly server: string;
  readonly label: string;
  readonly phase: "starting" | "ready" | "finishing" | "failed";
  readonly authorizationUrl: string | null;
  readonly error: string | null;
}

export interface ConnectedAppsController {
  readonly isLive: boolean;
  readonly statusOf: (app: ConnectedAppItem) => AppConnectionState;
  readonly connectedCatalogIds: ReadonlyArray<string>;
  readonly customServers: ReadonlyArray<CustomMcpServerItem>;
  readonly oauthFlow: ActiveOAuthFlow | null;
  readonly busyServer: string | null;
  readonly startOAuth: (app: ConnectedAppItem) => Promise<string | null>;
  readonly completeOAuth: (callbackUrl: string) => Promise<string | null>;
  readonly cancelOAuth: () => void;
  readonly connectWithKey: (app: ConnectedAppItem, keyValue: string) => Promise<string | null>;
  readonly disconnect: (serverName: string) => Promise<string | null>;
  readonly addCustomServer: (
    name: string,
    url: string,
    bearerToken?: string,
  ) => Promise<string | null>;
  readonly refresh: () => void;
}

function commandErrorText(result: { readonly _tag: string; readonly cause?: unknown }): string {
  if (isAtomCommandInterrupted(result as never)) return "操作已取消";
  const failure = squashAtomCommandFailure(result as never);
  return failure instanceof Error ? failure.message : "操作失败，请稍后重试。";
}

export function useConnectedApps(isMock: boolean): ConnectedAppsController {
  const environmentId = usePrimaryEnvironmentId();
  const isLive = !isMock && environmentId !== null;

  const settings = useAtomValue(
    environmentId === null
      ? serverEnvironment.settingsValueAtom("" as never)
      : serverEnvironment.settingsValueAtom(environmentId),
  );
  const oauthStatusQuery = useEnvironmentQuery(
    isLive ? serverEnvironment.mcpOAuthStatus({ environmentId, input: {} }) : null,
  );

  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "update connected app",
    reportFailure: false,
  });
  const oauthStart = useAtomCommand(serverEnvironment.mcpOAuthStart, {
    label: "start mcp oauth",
    reportFailure: false,
  });
  const oauthComplete = useAtomCommand(serverEnvironment.mcpOAuthComplete, {
    label: "complete mcp oauth",
    reportFailure: false,
  });
  const oauthSignOut = useAtomCommand(serverEnvironment.mcpOAuthSignOut, {
    label: "sign out mcp oauth",
    reportFailure: false,
  });

  // Fallback state for `/space?mock=1` preview mode.
  const [mockConnectedIds, setMockConnectedIds] = useState<ReadonlyArray<string>>(["composio"]);
  const [mockCustomServers, setMockCustomServers] = useState<ReadonlyArray<CustomMcpServerItem>>(
    [],
  );
  const [oauthFlow, setOAuthFlow] = useState<ActiveOAuthFlow | null>(null);
  const [busyServer, setBusyServer] = useState<string | null>(null);

  const liveServers: Record<string, McpServerConfig> =
    isLive && settings !== null ? settings.mcpServers : {};
  const signedInSet = new Set(oauthStatusQuery.data?.signedInServers ?? []);

  const statusOf = (app: ConnectedAppItem): AppConnectionState => {
    if (!isLive) {
      return mockConnectedIds.includes(app.id) ? "connected" : "disconnected";
    }
    const entry = liveServers[app.id];
    if (entry === undefined || !entry.enabled) return "disconnected";
    if (entry.transport.type !== "http") return "connected";
    if (app.authKind === "api-key") return "connected";
    if (app.authKind === "oauth-or-key" && entry.transport.headers.length > 0) {
      return "connected";
    }
    return signedInSet.has(app.id) ? "connected" : "needs-auth";
  };

  const connectedCatalogIds = CONNECTED_APPS_CATALOG.filter(
    (app) => statusOf(app) !== "disconnected",
  ).map((app) => app.id);

  const customServers: ReadonlyArray<CustomMcpServerItem> = isLive
    ? Object.entries(liveServers)
        .filter(([name]) => !CATALOG_APP_IDS.has(name))
        .map(([name, config]) => ({
          id: name,
          name,
          url:
            config.transport.type === "http"
              ? config.transport.url
              : `${config.transport.command} ${config.transport.args.join(" ")}`.trim(),
          enabled: config.enabled,
        }))
    : mockCustomServers;

  const startOAuth = async (app: ConnectedAppItem): Promise<string | null> => {
    if (!isLive) {
      setMockConnectedIds((current) => (current.includes(app.id) ? current : [...current, app.id]));
      return null;
    }
    setBusyServer(app.id);
    setOAuthFlow({
      server: app.id,
      label: app.name,
      phase: "starting",
      authorizationUrl: null,
      error: null,
    });
    const saveResult = await updateSettings({
      environmentId,
      input: {
        patch: {
          mcpGatewayEnabled: true,
          mcpServers: {
            [McpServerName.make(app.id)]: {
              enabled: true,
              transport: {
                type: "http",
                url: app.url,
                headers: [],
              },
            },
          },
        },
      },
    });
    if (saveResult._tag === "Failure") {
      const msg = commandErrorText(saveResult);
      setBusyServer(null);
      setOAuthFlow({
        server: app.id,
        label: app.name,
        phase: "failed",
        authorizationUrl: null,
        error: msg,
      });
      return msg;
    }

    const startResult = await oauthStart({
      environmentId,
      input: { server: app.id },
    });
    setBusyServer(null);
    if (startResult._tag === "Failure") {
      const msg = commandErrorText(startResult);
      setOAuthFlow({
        server: app.id,
        label: app.name,
        phase: "failed",
        authorizationUrl: null,
        error: msg,
      });
      return msg;
    }

    const url = startResult.value.authorizationUrl;
    if (url === null) {
      setOAuthFlow(null);
      oauthStatusQuery.refresh();
      return null;
    }
    setOAuthFlow({
      server: app.id,
      label: app.name,
      phase: "ready",
      authorizationUrl: url,
      error: null,
    });
    return null;
  };

  const completeOAuth = async (callbackUrl: string): Promise<string | null> => {
    if (!isLive || oauthFlow === null) return null;
    const trimmed = callbackUrl.trim();
    if (!trimmed) return "请粘贴浏览器跳转后的回调地址。";
    setOAuthFlow((current) => (current ? { ...current, phase: "finishing", error: null } : null));
    const result = await oauthComplete({
      environmentId,
      input: { server: oauthFlow.server, callbackUrl: trimmed },
    });
    if (result._tag === "Failure") {
      const msg = commandErrorText(result);
      setOAuthFlow((current) => (current ? { ...current, phase: "failed", error: msg } : null));
      return msg;
    }
    setOAuthFlow(null);
    oauthStatusQuery.refresh();
    return null;
  };

  const connectWithKey = async (
    app: ConnectedAppItem,
    keyValue: string,
  ): Promise<string | null> => {
    const trimmed = keyValue.trim();
    if (!trimmed || !app.keySpec) return "请输入有效的密钥。";
    if (!isLive) {
      setMockConnectedIds((current) => (current.includes(app.id) ? current : [...current, app.id]));
      return null;
    }
    setBusyServer(app.id);
    const result = await updateSettings({
      environmentId,
      input: {
        patch: {
          mcpGatewayEnabled: true,
          mcpServers: {
            [McpServerName.make(app.id)]: {
              enabled: true,
              transport: {
                type: "http",
                url: app.url,
                headers: [
                  {
                    name: app.keySpec.header,
                    value: `${app.keySpec.prefix ?? ""}${trimmed}`,
                    sensitive: true,
                  },
                ],
              },
            },
          },
        },
      },
    });
    setBusyServer(null);
    if (result._tag === "Failure") return commandErrorText(result);
    oauthStatusQuery.refresh();
    return null;
  };

  const disconnect = async (serverName: string): Promise<string | null> => {
    if (!isLive) {
      setMockConnectedIds((current) => current.filter((id) => id !== serverName));
      setMockCustomServers((current) => current.filter((item) => item.id !== serverName));
      return null;
    }
    setBusyServer(serverName);
    await oauthSignOut({ environmentId, input: { server: serverName } });
    const result = await updateSettings({
      environmentId,
      input: {
        patch: {
          mcpServers: {
            [McpServerName.make(serverName)]: null,
          },
        },
      },
    });
    setBusyServer(null);
    if (result._tag === "Failure") return commandErrorText(result);
    if (oauthFlow?.server === serverName) setOAuthFlow(null);
    oauthStatusQuery.refresh();
    return null;
  };

  const addCustomServer = async (
    name: string,
    url: string,
    bearerToken?: string,
  ): Promise<string | null> => {
    const serverName = normalizeMcpServerName(name);
    const trimmedUrl = url.trim();
    if (!trimmedUrl) return "请输入有效的 MCP HTTP 地址。";
    if (!isLive) {
      setMockCustomServers((current) => [
        ...current,
        { id: serverName, name: serverName, url: trimmedUrl, enabled: true },
      ]);
      return null;
    }
    setBusyServer(serverName);
    const token = bearerToken?.trim() ?? "";
    const result = await updateSettings({
      environmentId,
      input: {
        patch: {
          mcpGatewayEnabled: true,
          mcpServers: {
            [McpServerName.make(serverName)]: {
              enabled: true,
              transport: {
                type: "http",
                url: trimmedUrl,
                headers: token
                  ? [{ name: "Authorization", value: `Bearer ${token}`, sensitive: true }]
                  : [],
              },
            },
          },
        },
      },
    });
    setBusyServer(null);
    if (result._tag === "Failure") return commandErrorText(result);
    oauthStatusQuery.refresh();
    return null;
  };

  return {
    isLive,
    statusOf,
    connectedCatalogIds,
    customServers,
    oauthFlow,
    busyServer,
    startOAuth,
    completeOAuth,
    cancelOAuth: () => setOAuthFlow(null),
    connectWithKey,
    disconnect,
    addCustomServer,
    refresh: () => oauthStatusQuery.refresh(),
  };
}
