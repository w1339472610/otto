import {
  isPluginFooterItemPinned,
  isPluginSidebarSectionVisible,
  togglePluginFooterItemPinned,
  togglePluginSidebarSectionVisible,
} from "@t3tools/client-runtime/plugins/visibility";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, InstalledPlugin } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { T, useGT, Var } from "gt-react";
import {
  CheckIcon,
  ExternalLinkIcon,
  FolderIcon,
  GitBranchIcon,
  PanelRightIcon,
  PlusIcon,
  PuzzleIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { Separator } from "~/components/ui/separator";
import { Switch } from "~/components/ui/switch";
import { usePluginVisibility, usePrimaryEnvironmentPlugins } from "~/hooks/usePluginVisibility";
import { useRightPanelStore } from "~/rightPanelStore";
import { pluginEnvironment } from "~/state/plugins";
import { useAtomCommand } from "~/state/use-atom-command";
import { PluginIcon } from "./PluginIcon";

function PluginSettingsSection({
  environmentId,
  plugin,
}: {
  readonly environmentId: EnvironmentId;
  readonly plugin: InstalledPlugin;
}) {
  const gt = useGT();
  const declared = plugin.manifest.contributes?.settings;
  const entries = declared ? Object.entries(declared) : [];
  const [loaded, setLoaded] = useState(false);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const getSettings = useAtomCommand(pluginEnvironment.getSettings, { reportFailure: false });
  const setSetting = useAtomCommand(pluginEnvironment.setSetting, { reportFailure: false });

  if (entries.length === 0) return null;

  const handleLoad = async () => {
    const res = await getSettings({ environmentId, input: { pluginId: plugin.id } });
    if (AsyncResult.isSuccess(res)) {
      setValues({ ...res.value.values });
      setLoaded(true);
    }
  };

  const handleUpdate = async (key: string, value: unknown) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    await setSetting({ environmentId, input: { pluginId: plugin.id, key, value } });
  };

  if (!loaded) {
    return (
      <Button type="button" size="xs" variant="ghost" onClick={() => void handleLoad()}>
        <T>Configure settings</T>
      </Button>
    );
  }

  return (
    <div className="mt-2 flex flex-col gap-2 rounded-md border border-border/70 bg-muted/30 p-3">
      <div className="text-xs font-medium text-foreground">
        <T>Plugin settings</T>
      </div>
      {entries.map(([key, field]) => {
        const current = values[key] ?? field.default ?? "";
        if (field.type === "boolean") {
          return (
            <label key={key} className="flex items-center justify-between gap-2 text-xs">
              <span>{field.title}</span>
              <Switch
                checked={Boolean(current)}
                onCheckedChange={(checked) => void handleUpdate(key, checked)}
              />
            </label>
          );
        }
        return (
          <div key={key} className="flex flex-col gap-1">
            <label className="text-xs text-foreground">{field.title}</label>
            {field.description ? (
              <span className="text-2xs text-muted-foreground">{field.description}</span>
            ) : null}
            <Input
              size="sm"
              type={
                field.type === "secret" ? "password" : field.type === "number" ? "number" : "text"
              }
              value={String(current)}
              placeholder={field.placeholder ?? gt`Enter value`}
              onChange={(event) => {
                const nextVal =
                  field.type === "number" ? Number(event.target.value) : event.target.value;
                void handleUpdate(key, nextVal);
              }}
            />
          </div>
        );
      })}
    </div>
  );
}

export function PluginsHubView() {
  const gt = useGT();
  const navigate = useNavigate();
  const openRightPanel = useRightPanelStore((state) => state.openPlugin);
  const { environmentId, plugins, loading, refresh } = usePrimaryEnvironmentPlugins();
  const [visibility, setVisibility] = usePluginVisibility();

  const [installKind, setInstallKind] = useState<"git" | "local">("git");
  const [gitUrl, setGitUrl] = useState("");
  const [gitRef, setGitRef] = useState("");
  const [gitSubdir, setGitSubdir] = useState("");
  const [localPath, setLocalPath] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    readonly tone: "ok" | "error";
    readonly text: string;
  } | null>(null);

  const installPlugin = useAtomCommand(pluginEnvironment.install, { reportFailure: false });
  const updatePlugin = useAtomCommand(pluginEnvironment.update, { reportFailure: false });
  const uninstallPlugin = useAtomCommand(pluginEnvironment.uninstall, { reportFailure: false });
  const setEnabled = useAtomCommand(pluginEnvironment.setEnabled, { reportFailure: false });
  const consentPlugin = useAtomCommand(pluginEnvironment.consent, { reportFailure: false });

  const handleInstall = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!environmentId) return;
    setFeedback(null);
    setBusyId("__install__");

    const result =
      installKind === "git"
        ? await installPlugin({
            environmentId,
            input: {
              kind: "git",
              url: gitUrl.trim(),
              ...(gitRef.trim() ? { ref: gitRef.trim() } : {}),
              ...(gitSubdir.trim() ? { subdir: gitSubdir.trim() } : {}),
            },
          })
        : await installPlugin({
            environmentId,
            input: {
              kind: "local",
              path: localPath.trim(),
            },
          });

    setBusyId(null);
    if (AsyncResult.isSuccess(result)) {
      setGitUrl("");
      setGitRef("");
      setGitSubdir("");
      setLocalPath("");
      setFeedback({
        tone: "ok",
        text: gt`Installed "${result.value.manifest.name}".`,
      });
      refresh();
    } else {
      const failure = squashAtomCommandFailure(result);
      const detail =
        failure instanceof Error && failure.message.trim().length > 0 ? failure.message : null;
      setFeedback({
        tone: "error",
        text: detail ?? gt`Failed to install plugin. Check the URL/path and trima-plugin.json.`,
      });
    }
  };

  const handleToggleEnabled = async (plugin: InstalledPlugin, enabled: boolean) => {
    if (!environmentId) return;
    setBusyId(plugin.id);
    setFeedback(null);
    const result = await setEnabled({
      environmentId,
      input: { pluginId: plugin.id, enabled },
    });
    setBusyId(null);
    if (AsyncResult.isSuccess(result)) {
      refresh();
    } else {
      setFeedback({ tone: "error", text: gt`Failed to update plugin state.` });
    }
  };

  const handleConsent = async (plugin: InstalledPlugin) => {
    if (!environmentId) return;
    setBusyId(plugin.id);
    setFeedback(null);
    const result = await consentPlugin({
      environmentId,
      input: {
        pluginId: plugin.id,
        capabilitiesDigest: plugin.capabilitiesDigest,
      },
    });
    setBusyId(null);
    if (AsyncResult.isSuccess(result)) {
      setFeedback({ tone: "ok", text: gt`Approved and enabled "${plugin.manifest.name}".` });
      refresh();
    } else {
      setFeedback({ tone: "error", text: gt`Failed to approve plugin permissions.` });
    }
  };

  const handleUpdate = async (plugin: InstalledPlugin) => {
    if (!environmentId) return;
    setBusyId(plugin.id);
    setFeedback(null);
    const result = await updatePlugin({ environmentId, input: { pluginId: plugin.id } });
    setBusyId(null);
    if (AsyncResult.isSuccess(result)) {
      setFeedback({ tone: "ok", text: gt`Updated "${plugin.manifest.name}".` });
      refresh();
    } else {
      setFeedback({ tone: "error", text: gt`Failed to update plugin.` });
    }
  };

  const handleUninstall = async (plugin: InstalledPlugin) => {
    if (!environmentId) return;
    setBusyId(plugin.id);
    setFeedback(null);
    const result = await uninstallPlugin({ environmentId, input: { pluginId: plugin.id } });
    setBusyId(null);
    if (AsyncResult.isSuccess(result)) {
      setFeedback({ tone: "ok", text: gt`Uninstalled "${plugin.manifest.name}".` });
      refresh();
    } else {
      setFeedback({ tone: "error", text: gt`Failed to uninstall plugin.` });
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <PuzzleIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
            <div>
              <h1 className="text-base font-semibold text-foreground">
                <T>Plugins &amp; more</T>
              </h1>
              <p className="text-xs text-muted-foreground">
                <T>
                  Install plugins from Git or local folders, manage permissions, and choose what
                  appears in your sidebar and footer bar.
                </T>
              </p>
            </div>
          </div>
          <Button type="button" size="xs" variant="ghost" onClick={refresh} disabled={loading}>
            <RefreshCwIcon className="size-3.5" />
            <span>
              <T>Refresh</T>
            </span>
          </Button>
        </div>

        <div className="rounded-xl border border-border bg-card/50 p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="text-xs font-medium text-foreground">
              <T>Install plugin</T>
            </div>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="xs"
                variant={installKind === "git" ? "secondary" : "ghost"}
                onClick={() => setInstallKind("git")}
              >
                <GitBranchIcon className="size-3.5" />
                <span>
                  <T>Git repository</T>
                </span>
              </Button>
              <Button
                type="button"
                size="xs"
                variant={installKind === "local" ? "secondary" : "ghost"}
                onClick={() => setInstallKind("local")}
              >
                <FolderIcon className="size-3.5" />
                <span>
                  <T>Local folder</T>
                </span>
              </Button>
            </div>
          </div>

          <form onSubmit={handleInstall} className="flex flex-col gap-2.5">
            {installKind === "git" ? (
              <>
                <Input
                  size="sm"
                  value={gitUrl}
                  placeholder={gt`owner/repo or https://github.com/owner/repo.git`}
                  onChange={(event) => setGitUrl(event.target.value)}
                />
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    size="sm"
                    value={gitRef}
                    placeholder={gt`Branch or tag (optional)`}
                    onChange={(event) => setGitRef(event.target.value)}
                  />
                  <Input
                    size="sm"
                    value={gitSubdir}
                    placeholder={gt`Subdirectory (optional)`}
                    onChange={(event) => setGitSubdir(event.target.value)}
                  />
                </div>
              </>
            ) : (
              <Input
                size="sm"
                value={localPath}
                placeholder={gt`/absolute/path/to/my-plugin`}
                onChange={(event) => setLocalPath(event.target.value)}
              />
            )}

            <div className="flex items-center justify-between gap-2">
              <div className="text-xs">
                {feedback ? (
                  <span className={feedback.tone === "error" ? "text-destructive" : "text-success"}>
                    {feedback.text}
                  </span>
                ) : null}
              </div>
              <Button
                type="submit"
                size="xs"
                disabled={
                  !environmentId ||
                  busyId === "__install__" ||
                  (installKind === "git" ? !gitUrl.trim() : !localPath.trim())
                }
              >
                <PlusIcon className="size-3.5" />
                <span>
                  <T>Install</T>
                </span>
              </Button>
            </div>
          </form>
        </div>

        <div className="flex flex-col gap-3">
          <div className="text-xs font-medium text-muted-foreground">
            <T>Installed plugins</T> ({plugins.length})
          </div>

          {plugins.map((plugin) => {
            const busy = busyId === plugin.id;
            const pages = plugin.manifest.contributes?.pages ?? [];
            const rightPanels = plugin.manifest.contributes?.rightPanels ?? [];
            const footerItems = plugin.manifest.contributes?.footerItems ?? [];
            const sidebarSections = plugin.manifest.contributes?.sidebarSections ?? [];
            const modeLabel =
              plugin.manifest.mode === "sessions"
                ? gt`Sessions`
                : plugin.manifest.mode === "bot"
                  ? gt`Assistants`
                  : gt`All modes`;

            return (
              <div
                key={plugin.id}
                className="flex flex-col gap-3 rounded-xl border border-border bg-card/50 p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background">
                      <PluginIcon name={plugin.manifest.icon} className="size-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-medium text-foreground">
                          {plugin.manifest.name}
                        </span>
                        <Badge size="sm" variant="secondary">
                          v{plugin.manifest.version}
                        </Badge>
                        <Badge size="sm" variant="outline">
                          {plugin.source.kind === "git"
                            ? `git${plugin.source.commitSha ? ` · ${plugin.source.commitSha.slice(0, 7)}` : ""}`
                            : plugin.source.kind}
                        </Badge>
                        <Badge size="sm" variant="outline">
                          {modeLabel}
                        </Badge>
                      </div>
                      {plugin.manifest.description ? (
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {plugin.manifest.description}
                        </p>
                      ) : null}
                      <div className="mt-1 text-2xs text-muted-foreground">{plugin.id}</div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {plugin.source.kind !== "bundled" ? (
                      <>
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          aria-label={gt`Update plugin`}
                          disabled={busy}
                          onClick={() => void handleUpdate(plugin)}
                        >
                          <RefreshCwIcon className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          aria-label={gt`Uninstall plugin`}
                          disabled={busy}
                          onClick={() => void handleUninstall(plugin)}
                        >
                          <Trash2Icon className="size-3.5" />
                        </Button>
                      </>
                    ) : null}
                    {plugin.status !== "pending-consent" ? (
                      <Switch
                        checked={plugin.enabled}
                        disabled={busy || plugin.status === "error"}
                        onCheckedChange={(checked) => void handleToggleEnabled(plugin, checked)}
                      />
                    ) : null}
                  </div>
                </div>

                {plugin.status === "pending-consent" ? (
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning-surface p-3">
                    <div className="flex items-start gap-2 text-xs">
                      <ShieldAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" />
                      <div>
                        <div className="font-medium text-foreground">
                          <T>Permission approval required</T>
                        </div>
                        <div className="text-muted-foreground">
                          {(plugin.manifest.capabilities ?? []).join(", ") ||
                            gt`Server worker execution`}
                        </div>
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      disabled={busy}
                      onClick={() => void handleConsent(plugin)}
                    >
                      <CheckIcon className="size-3.5" />
                      <span>
                        <T>Approve &amp; enable</T>
                      </span>
                    </Button>
                  </div>
                ) : null}

                {plugin.lastError ? (
                  <div className="text-xs text-destructive">{plugin.lastError}</div>
                ) : null}

                {plugin.enabled && (pages.length > 0 || rightPanels.length > 0) && environmentId ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {pages.map((page) => (
                      <Button
                        key={page.id}
                        type="button"
                        size="xs"
                        variant="secondary"
                        onClick={() =>
                          void navigate({
                            to: "/plugins/$environmentId/$pluginId/$pageId",
                            params: {
                              environmentId,
                              pluginId: plugin.id,
                              pageId: page.id,
                            },
                          })
                        }
                      >
                        <ExternalLinkIcon className="size-3" />
                        <span>{page.title}</span>
                      </Button>
                    ))}
                    {rightPanels.map((panel) => (
                      <Button
                        key={panel.id}
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() =>
                          openRightPanel({
                            environmentId,
                            pluginId: plugin.id,
                            panelId: panel.id,
                            title: panel.title,
                          })
                        }
                      >
                        <PanelRightIcon className="size-3" />
                        <span>{panel.title}</span>
                      </Button>
                    ))}
                  </div>
                ) : null}

                {plugin.enabled && (footerItems.length > 0 || sidebarSections.length > 0) ? (
                  <>
                    <Separator />
                    <div className="flex flex-wrap gap-x-5 gap-y-2">
                      {footerItems.map((item) => (
                        <label
                          key={item.id}
                          className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground"
                        >
                          <Checkbox
                            checked={isPluginFooterItemPinned(visibility, plugin.id, item)}
                            onCheckedChange={(checked) =>
                              setVisibility((current) =>
                                togglePluginFooterItemPinned(
                                  current,
                                  plugin.id,
                                  item,
                                  Boolean(checked),
                                ),
                              )
                            }
                          />
                          <span>
                            <T>
                              Pin &ldquo;<Var>{item.title}</Var>&rdquo; to footer bar
                            </T>
                          </span>
                        </label>
                      ))}
                      {sidebarSections.map((section) => (
                        <label
                          key={section.id}
                          className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground"
                        >
                          <Checkbox
                            checked={isPluginSidebarSectionVisible(visibility, plugin.id, section)}
                            onCheckedChange={(checked) =>
                              setVisibility((current) =>
                                togglePluginSidebarSectionVisible(
                                  current,
                                  plugin.id,
                                  section,
                                  Boolean(checked),
                                ),
                              )
                            }
                          />
                          <span>
                            <T>
                              Show &ldquo;<Var>{section.title}</Var>&rdquo; in sidebar
                            </T>
                          </span>
                        </label>
                      ))}
                    </div>
                  </>
                ) : null}

                {environmentId ? (
                  <PluginSettingsSection environmentId={environmentId} plugin={plugin} />
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
