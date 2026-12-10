import {
  AGENT_DOCK_FOLLOW_MAIN_DISPLAY_ID,
  AGENT_DOCK_OVERLAY_WIDTH,
  DEFAULT_AGENT_DOCK_VERTICAL_RATIO,
  type AgentDockEdge,
  type AgentDockOverlayExtent,
  type DesktopDisplayBounds,
  type DesktopDisplayInfo,
} from "@t3tools/contracts";

export { AGENT_DOCK_OVERLAY_WIDTH };
const AGENT_DOCK_MIN_OVERLAY_WIDTH = 16;
const AGENT_DOCK_MIN_OVERLAY_HEIGHT = 64;

export interface OverlayDisplayCandidate extends DesktopDisplayInfo {
  readonly workArea: DesktopDisplayBounds;
}

export function resolveAgentDockDisplay(input: {
  readonly displays: readonly OverlayDisplayCandidate[];
  readonly preferredDisplayId: string;
  readonly mainWindowDisplayId: string | null;
}): OverlayDisplayCandidate | null {
  if (input.displays.length === 0) return null;

  if (input.preferredDisplayId && input.preferredDisplayId !== AGENT_DOCK_FOLLOW_MAIN_DISPLAY_ID) {
    const matched = input.displays.find((display) => display.id === input.preferredDisplayId);
    if (matched) return matched;
  }

  if (input.mainWindowDisplayId !== null) {
    const mainDisplay = input.displays.find((display) => display.id === input.mainWindowDisplayId);
    if (mainDisplay) return mainDisplay;
  }

  return input.displays.find((display) => display.primary) ?? input.displays[0] ?? null;
}

export function computeAgentDockOverlayBounds(input: {
  readonly workArea: DesktopDisplayBounds;
  readonly edge: AgentDockEdge;
  readonly verticalRatio?: number;
  readonly extent?: AgentDockOverlayExtent | null;
}): DesktopDisplayBounds {
  const maxWidth = Math.min(AGENT_DOCK_OVERLAY_WIDTH, Math.max(240, input.workArea.width));
  const width =
    input.extent != null
      ? Math.min(maxWidth, Math.max(AGENT_DOCK_MIN_OVERLAY_WIDTH, Math.ceil(input.extent.width)))
      : maxWidth;
  const height =
    input.extent != null
      ? Math.min(
          input.workArea.height,
          Math.max(AGENT_DOCK_MIN_OVERLAY_HEIGHT, Math.ceil(input.extent.height)),
        )
      : input.workArea.height;
  const x =
    input.edge === "left"
      ? input.workArea.x
      : input.workArea.x + Math.max(0, input.workArea.width - width);
  const ratio = input.verticalRatio ?? DEFAULT_AGENT_DOCK_VERTICAL_RATIO;
  const desiredY = Math.round(input.workArea.y + input.workArea.height * ratio - height / 2);
  const maxY = input.workArea.y + Math.max(0, input.workArea.height - height);
  const y =
    input.extent != null ? Math.min(maxY, Math.max(input.workArea.y, desiredY)) : input.workArea.y;
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
}
