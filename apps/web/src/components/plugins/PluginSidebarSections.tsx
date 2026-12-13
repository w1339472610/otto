import {
  resolvePluginSidebarSections,
  togglePluginSidebarSectionCollapsed,
  togglePluginSidebarSectionVisible,
  type ResolvedPluginSidebarSection,
} from "@t3tools/client-runtime/plugins/visibility";
import type { EnvironmentId, PluginUiSnapshot } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, EyeOffIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { usePluginVisibility, usePrimaryEnvironmentPlugins } from "~/hooks/usePluginVisibility";
import { pluginEnvironment } from "~/state/plugins";
import { useAtomCommand } from "~/state/use-atom-command";
import { DeclarativePluginRenderer } from "./DeclarativePluginRenderer";
import { PluginIcon } from "./PluginIcon";

function PluginSidebarSectionCard({
  environmentId,
  entry,
  onToggleCollapsed,
  onHide,
}: {
  readonly environmentId: EnvironmentId;
  readonly entry: ResolvedPluginSidebarSection;
  readonly onToggleCollapsed: () => void;
  readonly onHide: () => void;
}) {
  const gt = useGT();
  const [snapshot, setSnapshot] = useState<PluginUiSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const fetchSnapshot = useAtomCommand(pluginEnvironment.getUiSnapshot, { reportFailure: false });
  const invokeAction = useAtomCommand(pluginEnvironment.invokeAction, { reportFailure: false });

  const loadSnapshot = useStableCallback(async () => {
    setBusy(true);
    setErrorText(null);
    const result = await fetchSnapshot({
      environmentId,
      input: {
        pluginId: entry.plugin.id,
        targetKind: "sidebarSection",
        targetId: entry.section.id,
      },
    });
    setBusy(false);
    if (AsyncResult.isSuccess(result)) {
      setSnapshot(result.value);
    } else {
      setErrorText(gt`Failed to load plugin section.`);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetch initial plugin section UI snapshot from the owning environment when expanded.
  useEffect(() => {
    if (entry.collapsed) return;
    let cancelled = false;
    void fetchSnapshot({
      environmentId,
      input: {
        pluginId: entry.plugin.id,
        targetKind: "sidebarSection",
        targetId: entry.section.id,
      },
    }).then((result) => {
      if (cancelled) return;
      if (AsyncResult.isSuccess(result)) {
        setSnapshot(result.value);
        setErrorText(null);
      } else {
        setErrorText(gt`Failed to load plugin section.`);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [entry.collapsed, entry.plugin.id, entry.section.id, environmentId, fetchSnapshot, gt]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Refresh section snapshot when an external plugin action invalidates this plugin.
  useEffect(() => {
    const handleInvalidate = (event: Event) => {
      const detail = (event as CustomEvent<{ readonly pluginId?: string }>).detail;
      if (!entry.collapsed && (!detail?.pluginId || detail.pluginId === entry.plugin.id)) {
        void loadSnapshot();
      }
    };
    window.addEventListener("t3:plugin-invalidate", handleInvalidate);
    return () => window.removeEventListener("t3:plugin-invalidate", handleInvalidate);
  }, [entry.collapsed, entry.plugin.id, loadSnapshot]);

  const handleAction = async (actionId: string, payload?: Readonly<Record<string, unknown>>) => {
    setBusy(true);
    setErrorText(null);
    const result = await invokeAction({
      environmentId,
      input: {
        pluginId: entry.plugin.id,
        targetKind: "sidebarSection",
        targetId: entry.section.id,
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
    <div className="border-t border-sidebar-border/60 px-2 py-1.5">
      <div className="group flex items-center gap-1">
        <button
          type="button"
          onClick={onToggleCollapsed}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-1 py-1 text-xs font-medium text-sidebar-foreground/85 hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
        >
          {entry.collapsed ? (
            <ChevronRightIcon className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
          ) : (
            <ChevronDownIcon className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
          )}
          <PluginIcon
            name={entry.section.icon ?? entry.plugin.manifest.icon}
            className="size-3.5 shrink-0 text-sidebar-muted-foreground"
          />
          <span className="truncate">{snapshot?.title ?? entry.section.title}</span>
          {snapshot?.badge !== undefined ? (
            <Badge size="sm" variant="secondary" className="ml-auto shrink-0">
              {String(snapshot.badge)}
            </Badge>
          ) : null}
        </button>

        <div className="flex shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Refresh section`}
            disabled={busy}
            onClick={() => void loadSnapshot()}
          >
            <RefreshCwIcon className="size-3" />
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Hide section`}
            onClick={onHide}
          >
            <EyeOffIcon className="size-3" />
          </Button>
        </div>
      </div>

      {!entry.collapsed ? (
        <div className="mt-1 px-1 pb-1">
          {errorText ? (
            <div className="text-xs text-destructive">{errorText}</div>
          ) : snapshot ? (
            <DeclarativePluginRenderer nodes={snapshot.nodes} busy={busy} onAction={handleAction} />
          ) : (
            <div className="py-1 text-xs text-muted-foreground">{gt`Loading...`}</div>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function PluginSidebarSections({
  isBotMode,
  placement,
}: {
  readonly isBotMode: boolean;
  readonly placement: "top" | "bottom";
}) {
  const { environmentId, plugins } = usePrimaryEnvironmentPlugins();
  const [visibility, setVisibility] = usePluginVisibility();

  if (!environmentId) return null;

  const sections = resolvePluginSidebarSections(plugins, visibility, isBotMode, placement).filter(
    (section) => section.visible,
  );
  if (sections.length === 0) return null;

  return (
    <div data-plugin-sidebar-sections={placement} className="shrink-0">
      {sections.map((entry) => (
        <PluginSidebarSectionCard
          key={entry.key}
          environmentId={environmentId}
          entry={entry}
          onToggleCollapsed={() =>
            setVisibility((current) =>
              togglePluginSidebarSectionCollapsed(current, entry.plugin.id, entry.section.id),
            )
          }
          onHide={() =>
            setVisibility((current) =>
              togglePluginSidebarSectionVisible(current, entry.plugin.id, entry.section, false),
            )
          }
        />
      ))}
    </div>
  );
}
