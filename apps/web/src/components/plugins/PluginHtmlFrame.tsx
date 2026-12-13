import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import { useEffect, useRef } from "react";
import { pluginEnvironment } from "~/state/plugins";
import { usePreparedConnection } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

function readThemeVariables(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const computed = getComputedStyle(document.documentElement);
  const keys = [
    "--background",
    "--foreground",
    "--card",
    "--card-foreground",
    "--border",
    "--muted",
    "--muted-foreground",
    "--primary",
    "--primary-foreground",
  ];
  const vars: Record<string, string> = {};
  for (const key of keys) {
    const value = computed.getPropertyValue(key).trim();
    if (value) vars[key] = value;
  }
  return vars;
}

export function PluginHtmlFrame({
  environmentId,
  pluginId,
  entry,
  title,
  className = "h-full w-full border-0",
}: {
  readonly environmentId: EnvironmentId;
  readonly pluginId: string;
  readonly entry: string;
  readonly title: string;
  readonly className?: string | undefined;
}) {
  const gt = useGT();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const connection = usePreparedConnection(environmentId);
  const callPlugin = useAtomCommand(pluginEnvironment.call, { reportFailure: false });
  const relativeUrl = `/api/plugins/${encodeURIComponent(pluginId)}/assets/${entry
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`;
  const src =
    (connection._tag === "Some"
      ? resolveAssetUrl(connection.value.httpBaseUrl, relativeUrl)
      : null) ?? relativeUrl;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronize window postMessage listener with sandboxed plugin iframe.
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const iframe = iframeRef.current;
      if (!iframe || event.source !== iframe.contentWindow) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data.jsonrpc !== "2.0" || typeof data.method !== "string") return;
      const id = data.id;
      if (id === undefined) return;

      if (data.method === "trima/plugin.call") {
        const params =
          typeof data.params === "object" && data.params !== null
            ? (data.params as Record<string, unknown>)
            : {};
        const method = typeof params.method === "string" ? params.method : "";
        const methodParams =
          typeof params.params === "object" && params.params !== null
            ? (params.params as Record<string, unknown>)
            : {};

        void callPlugin({
          environmentId,
          input: {
            pluginId,
            method,
            params: methodParams,
          },
        }).then((res) => {
          const target = iframeRef.current?.contentWindow;
          if (!target) return;
          if (AsyncResult.isSuccess(res)) {
            target.postMessage({ jsonrpc: "2.0", id, result: res.value.result }, "*");
          } else {
            target.postMessage(
              { jsonrpc: "2.0", id, error: { code: -32000, message: gt`Plugin call failed` } },
              "*",
            );
          }
        });
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [callPlugin, environmentId, gt, pluginId]);

  const handleLoad = () => {
    iframeRef.current?.contentWindow?.postMessage(
      {
        jsonrpc: "2.0",
        method: "trima/theme",
        params: { variables: readThemeVariables() },
      },
      "*",
    );
  };

  return (
    <iframe
      ref={iframeRef}
      title={title}
      src={src}
      sandbox="allow-scripts allow-forms"
      onLoad={handleLoad}
      className={className}
    />
  );
}
