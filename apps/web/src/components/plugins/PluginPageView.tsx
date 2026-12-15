import type { EnvironmentId, PluginUiSnapshot, PluginUiTargetKind } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { RefreshCwIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { Button } from "~/components/ui/button";
import { useEnvironmentPlugins } from "~/hooks/usePluginVisibility";
import { pluginEnvironment } from "~/state/plugins";
import { useAtomCommand } from "~/state/use-atom-command";
import { DeclarativePluginRenderer } from "./DeclarativePluginRenderer";
import { PluginHtmlFrame } from "./PluginHtmlFrame";
import { PluginIcon } from "./PluginIcon";

export function PluginSurfaceContent({
  environmentId,
  pluginId,
  targetKind,
  targetId,
  compact = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly pluginId: string;
  readonly targetKind: Extract<PluginUiTargetKind, "page" | "rightPanel">;
  readonly targetId: string;
  readonly compact?: boolean | undefined;
}) {
  const gt = useGT();
  const { plugins } = useEnvironmentPlugins(environmentId);
  const plugin = plugins.find((p) => p.id === pluginId);
  const contribution =
    targetKind === "page"
      ? plugin?.manifest.contributes?.pages?.find((p) => p.id === targetId)
      : plugin?.manifest.contributes?.rightPanels?.find((p) => p.id === targetId);

  const [snapshot, setSnapshot] = useState<PluginUiSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const fetchSnapshot = useAtomCommand(pluginEnvironment.getUiSnapshot, { reportFailure: false });
  const invokeAction = useAtomCommand(pluginEnvironment.invokeAction, { reportFailure: false });

  const isHtml = contribution?.ui === "html" && Boolean(contribution.entry);

  const loadSnapshot = useStableCallback(async () => {
    if (isHtml) return;
    setBusy(true);
    setErrorText(null);
    const result = await fetchSnapshot({
      environmentId,
      input: {
        pluginId,
        targetKind,
        targetId,
      },
    });
    setBusy(false);
    if (AsyncResult.isSuccess(result)) {
      setSnapshot(result.value);
    } else {
      setErrorText(gt`Failed to load plugin view.`);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetch declarative plugin view snapshot from the owning server on target change.
  useEffect(() => {
    if (isHtml) return;
    let cancelled = false;
    void fetchSnapshot({
      environmentId,
      input: {
        pluginId,
        targetKind,
        targetId,
      },
    }).then((result) => {
      if (cancelled) return;
      if (AsyncResult.isSuccess(result)) {
        setSnapshot(result.value);
        setErrorText(null);
      } else {
        setErrorText(gt`Failed to load plugin view.`);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [environmentId, fetchSnapshot, gt, isHtml, pluginId, targetId, targetKind]);

  if (!plugin || !contribution) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
        <div className="text-sm font-medium text-foreground">
          <T>Plugin view not found</T>
        </div>
        <div className="text-xs text-muted-foreground">
          {pluginId} / {targetId}
        </div>
      </div>
    );
  }

  if (!plugin.enabled) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
        <div className="text-sm font-medium text-foreground">{plugin.manifest.name}</div>
        <div className="text-xs text-muted-foreground">
          <T>Enable this plugin in Plugins &amp; more to view it.</T>
        </div>
      </div>
    );
  }

  const handleAction = async (actionId: string, payload?: Readonly<Record<string, unknown>>) => {
    setBusy(true);
    setErrorText(null);
    const result = await invokeAction({
      environmentId,
      input: {
        pluginId,
        targetKind,
        targetId,
        actionId,
        ...(payload ? { payload: { ...payload } } : {}),
      },
    });
    setBusy(false);
    if (AsyncResult.isSuccess(result)) {
      if (result.value.snapshot) {
        setSnapshot(result.value.snapshot);
      } else {
        await loadSnapshot();
      }
    } else {
      setErrorText(gt`Plugin action failed.`);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      {!compact ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <PluginIcon
              name={contribution.icon ?? plugin.manifest.icon}
              className="size-4 shrink-0 text-muted-foreground"
            />
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold text-foreground">
                {contribution.title}
              </h1>
              <div className="truncate text-xs text-muted-foreground">{plugin.manifest.name}</div>
            </div>
          </div>
          {!isHtml ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => void loadSnapshot()}
            >
              <RefreshCwIcon className="size-3.5" />
              <span>
                <T>Refresh</T>
              </span>
            </Button>
          ) : null}
        </div>
      ) : null}

      {isHtml && contribution.entry ? (
        <div className="min-h-0 flex-1">
          <PluginHtmlFrame
            environmentId={environmentId}
            pluginId={pluginId}
            entry={contribution.entry}
            title={contribution.title}
          />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-4 scrollbar-gutter-both">
          {errorText ? (
            <div className="text-xs text-destructive">{errorText}</div>
          ) : snapshot ? (
            <div className="mx-auto max-w-2xl">
              <DeclarativePluginRenderer
                nodes={snapshot.nodes}
                busy={busy}
                onAction={handleAction}
              />
            </div>
          ) : (
            <div className="text-xs text-muted-foreground">
              <T>Loading...</T>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
