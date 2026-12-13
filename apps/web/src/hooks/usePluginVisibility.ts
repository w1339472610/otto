import {
  DEFAULT_PLUGIN_VISIBILITY_PREFERENCES,
  PluginVisibilityPreferences,
} from "@t3tools/client-runtime/plugins/visibility";
import type { EnvironmentId, InstalledPlugin, PluginsListResult } from "@t3tools/contracts";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { useLocalStorage } from "./useLocalStorage";
import { pluginEnvironment } from "~/state/plugins";
import { usePrimaryEnvironmentId } from "~/state/environments";

const EMPTY_PLUGINS: ReadonlyArray<InstalledPlugin> = [];
const EMPTY_PLUGINS_ATOM = Atom.make<AsyncResult.AsyncResult<PluginsListResult, unknown>>(
  AsyncResult.success({ plugins: EMPTY_PLUGINS }),
);

export function usePluginVisibility() {
  return useLocalStorage(
    "t3code.pluginVisibility",
    DEFAULT_PLUGIN_VISIBILITY_PREFERENCES,
    PluginVisibilityPreferences,
  );
}

export function useEnvironmentPlugins(environmentId: EnvironmentId | null | undefined) {
  const queryAtom = environmentId
    ? pluginEnvironment.listQuery({ environmentId, input: undefined })
    : EMPTY_PLUGINS_ATOM;
  const result = useAtomValue(queryAtom);
  const refresh = useAtomRefresh(queryAtom);

  if (!environmentId) {
    return {
      plugins: EMPTY_PLUGINS,
      loading: false,
      refresh: () => undefined,
    };
  }

  return {
    plugins: AsyncResult.isSuccess(result) ? result.value.plugins : EMPTY_PLUGINS,
    loading: AsyncResult.isInitial(result) || result.waiting,
    refresh,
  };
}

export function usePrimaryEnvironmentPlugins() {
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  return {
    environmentId: primaryEnvironmentId,
    ...useEnvironmentPlugins(primaryEnvironmentId),
  };
}
