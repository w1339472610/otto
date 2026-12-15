import { WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

export function createPluginEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    list: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:list",
      tag: WS_METHODS.pluginsList,
    }),
    listQuery: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:plugins:list",
      tag: WS_METHODS.pluginsList,
    }),
    install: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:install",
      tag: WS_METHODS.pluginsInstall,
    }),
    update: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:update",
      tag: WS_METHODS.pluginsUpdate,
    }),
    uninstall: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:uninstall",
      tag: WS_METHODS.pluginsUninstall,
    }),
    setEnabled: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:set-enabled",
      tag: WS_METHODS.pluginsSetEnabled,
    }),
    consent: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:consent",
      tag: WS_METHODS.pluginsConsent,
    }),
    getUiSnapshot: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:get-ui-snapshot",
      tag: WS_METHODS.pluginsGetUiSnapshot,
    }),
    invokeAction: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:invoke-action",
      tag: WS_METHODS.pluginsInvokeAction,
    }),
    call: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:call",
      tag: WS_METHODS.pluginsCall,
    }),
    getSettings: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:get-settings",
      tag: WS_METHODS.pluginsGetSettings,
    }),
    setSetting: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:set-setting",
      tag: WS_METHODS.pluginsSetSetting,
    }),
  };
}
