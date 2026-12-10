import {
  AgentDockAction,
  AgentDockOverlayPointerPolicy,
  AgentDockProjection,
  DesktopDisplayInfo,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as DesktopAgentDock from "../../agentDock/DesktopAgentDock.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

class AgentDockIpcUnauthorizedSenderError extends Schema.TaggedError<AgentDockIpcUnauthorizedSenderError>()(
  "AgentDockIpcUnauthorizedSenderError",
  {},
) {
  override get message(): string {
    return "Agent dock request was rejected.";
  }
}

const ensureMainSender = Effect.fn("desktop.ipc.agentDock.ensureMainSender")(function* (
  event: DesktopIpc.DesktopIpcInvokeEvent | undefined,
) {
  const main = yield* (yield* ElectronWindow.ElectronWindow).main;
  if (event === undefined || Option.isNone(main) || main.value.webContents.id !== event.sender.id) {
    return yield* new AgentDockIpcUnauthorizedSenderError();
  }
});

const ensureDockOrMainSender = Effect.fn("desktop.ipc.agentDock.ensureDockOrMainSender")(function* (
  event: DesktopIpc.DesktopIpcInvokeEvent | undefined,
) {
  if (event === undefined) {
    return yield* new AgentDockIpcUnauthorizedSenderError();
  }
  const main = yield* (yield* ElectronWindow.ElectronWindow).main;
  if (Option.isSome(main) && main.value.webContents.id === event.sender.id) {
    return;
  }
  const agentDock = yield* DesktopAgentDock.DesktopAgentDock;
  if (yield* agentDock.isOverlaySender(event.sender.id)) {
    return;
  }
  return yield* new AgentDockIpcUnauthorizedSenderError();
});

export const listAgentDockDisplays = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.AGENT_DOCK_LIST_DISPLAYS_CHANNEL,
  payload: Schema.Void,
  result: Schema.Array(DesktopDisplayInfo),
  handler: Effect.fn("desktop.ipc.agentDock.listDisplays")(function* (_payload, event) {
    yield* ensureMainSender(event);
    return yield* (yield* DesktopAgentDock.DesktopAgentDock).listDisplays;
  }),
});

export const pushAgentDockProjection = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.AGENT_DOCK_PUSH_PROJECTION_CHANNEL,
  payload: AgentDockProjection,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.agentDock.pushProjection")(function* (projection, event) {
    yield* ensureMainSender(event);
    yield* (yield* DesktopAgentDock.DesktopAgentDock).pushProjection(projection);
  }),
});

export const getAgentDockProjection = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.AGENT_DOCK_GET_PROJECTION_CHANNEL,
  skipMainSenderGuard: true,
  payload: Schema.Void,
  result: Schema.NullOr(AgentDockProjection),
  handler: Effect.fn("desktop.ipc.agentDock.getProjection")(function* (_payload, event) {
    yield* ensureDockOrMainSender(event);
    return yield* (yield* DesktopAgentDock.DesktopAgentDock).getProjection;
  }),
});

export const dispatchAgentDockAction = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.AGENT_DOCK_DISPATCH_ACTION_CHANNEL,
  skipMainSenderGuard: true,
  payload: AgentDockAction,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.agentDock.dispatchAction")(function* (action, event) {
    yield* ensureDockOrMainSender(event);
    yield* (yield* DesktopAgentDock.DesktopAgentDock).dispatchAction(action);
  }),
});

export const setAgentDockOverlayPointerPolicy = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.AGENT_DOCK_SET_OVERLAY_POINTER_POLICY_CHANNEL,
  skipMainSenderGuard: true,
  payload: AgentDockOverlayPointerPolicy,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.agentDock.setOverlayPointerPolicy")(function* (policy, event) {
    yield* ensureDockOrMainSender(event);
    yield* (yield* DesktopAgentDock.DesktopAgentDock).setOverlayPointerPolicy(policy);
  }),
});
