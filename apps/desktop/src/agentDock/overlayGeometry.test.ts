import { AGENT_DOCK_FOLLOW_MAIN_DISPLAY_ID } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  AGENT_DOCK_OVERLAY_WIDTH,
  computeAgentDockOverlayBounds,
  resolveAgentDockDisplay,
  type OverlayDisplayCandidate,
} from "./overlayGeometry.ts";

const primaryDisplay: OverlayDisplayCandidate = {
  id: "1",
  label: "Built-in Retina Display",
  primary: true,
  bounds: { x: 0, y: 0, width: 1728, height: 1117 },
  workArea: { x: 0, y: 38, width: 1728, height: 1079 },
};

const externalDisplay: OverlayDisplayCandidate = {
  id: "2",
  label: "Studio Display",
  primary: false,
  bounds: { x: 1728, y: 0, width: 2560, height: 1440 },
  workArea: { x: 1728, y: 25, width: 2560, height: 1415 },
};

describe("resolveAgentDockDisplay", () => {
  it("follows the main window display when configured to follow-main", () => {
    const resolved = resolveAgentDockDisplay({
      displays: [primaryDisplay, externalDisplay],
      preferredDisplayId: AGENT_DOCK_FOLLOW_MAIN_DISPLAY_ID,
      mainWindowDisplayId: "2",
    });
    expect(resolved?.id).toBe("2");
  });

  it("uses the explicitly selected display when connected", () => {
    const resolved = resolveAgentDockDisplay({
      displays: [primaryDisplay, externalDisplay],
      preferredDisplayId: "2",
      mainWindowDisplayId: "1",
    });
    expect(resolved?.id).toBe("2");
  });

  it("falls back to the main window display when the preferred display is disconnected", () => {
    const resolved = resolveAgentDockDisplay({
      displays: [primaryDisplay],
      preferredDisplayId: "2",
      mainWindowDisplayId: "1",
    });
    expect(resolved?.id).toBe("1");
  });

  it("falls back to the primary display when mainWindowDisplayId is null", () => {
    const resolved = resolveAgentDockDisplay({
      displays: [externalDisplay, primaryDisplay],
      preferredDisplayId: "missing",
      mainWindowDisplayId: null,
    });
    expect(resolved?.id).toBe("1");
  });
});

describe("computeAgentDockOverlayBounds", () => {
  it("anchors to the right edge of the display workArea", () => {
    const bounds = computeAgentDockOverlayBounds({
      workArea: externalDisplay.workArea,
      edge: "right",
    });
    expect(bounds).toEqual({
      x: 1728 + 2560 - AGENT_DOCK_OVERLAY_WIDTH,
      y: 25,
      width: AGENT_DOCK_OVERLAY_WIDTH,
      height: 1415,
    });
  });

  it("anchors to the left edge of the display workArea", () => {
    const bounds = computeAgentDockOverlayBounds({
      workArea: primaryDisplay.workArea,
      edge: "left",
    });
    expect(bounds).toEqual({
      x: 0,
      y: 38,
      width: AGENT_DOCK_OVERLAY_WIDTH,
      height: 1079,
    });
  });

  it("fits width and height around verticalRatio when extent is provided", () => {
    const bounds = computeAgentDockOverlayBounds({
      workArea: primaryDisplay.workArea,
      edge: "right",
      verticalRatio: 0.5,
      extent: { width: 84, height: 180 },
    });
    expect(bounds).toEqual({
      x: 1728 - 84,
      y: Math.round(38 + 1079 * 0.5 - 90),
      width: 84,
      height: 180,
    });
  });

  it("clamps fitted bounds inside workArea near the top and bottom edges", () => {
    const topClamped = computeAgentDockOverlayBounds({
      workArea: primaryDisplay.workArea,
      edge: "left",
      verticalRatio: 0.08,
      extent: { width: 400, height: 600 },
    });
    expect(topClamped).toEqual({
      x: 0,
      y: 38,
      width: 400,
      height: 600,
    });

    const bottomClamped = computeAgentDockOverlayBounds({
      workArea: primaryDisplay.workArea,
      edge: "right",
      verticalRatio: 0.92,
      extent: { width: 400, height: 600 },
    });
    expect(bottomClamped).toEqual({
      x: 1728 - 400,
      y: 38 + 1079 - 600,
      width: 400,
      height: 600,
    });
  });
});
