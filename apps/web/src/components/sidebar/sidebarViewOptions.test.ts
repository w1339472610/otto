import type { BotAssistant } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_SIDEBAR_ROW_LAYOUT } from "./sidebarRowLayout";
import {
  collectSidebarBotAssistants,
  filterSidebarBotThreads,
  isSidebarRowItemVisible,
  parseSidebarBotFilter,
  resolveThreadBotAssistantId,
  setSidebarRowItemShown,
} from "./sidebarViewOptions";

const userThread = { id: "thread-1", botOrigin: null };
const miraThread = { id: "bot:task:1", botOrigin: { assistantId: "mira" } };
const devThread = { id: "bot:task:2", botOrigin: { assistantId: "dev" } };

describe("sidebarViewOptions", () => {
  it("parses persisted filter values safely", () => {
    expect(parseSidebarBotFilter("all")).toBe("all");
    expect(parseSidebarBotFilter("hide-bot")).toBe("hide-bot");
    expect(parseSidebarBotFilter("assistant:dev")).toBe("assistant:dev");
    expect(parseSidebarBotFilter("assistant:")).toBe("all");
    expect(parseSidebarBotFilter("unknown")).toBe("all");
  });

  it("names the assistant behind a thread from its origin, or the id of an older one", () => {
    expect(
      resolveThreadBotAssistantId({ id: "bot:task:1", botOrigin: { assistantId: "mira" } }),
    ).toBe("mira");
    expect(resolveThreadBotAssistantId({ id: "bot:task:123" })).toBe("dev");
    expect(resolveThreadBotAssistantId({ id: "bot:lobby:researcher" })).toBe("researcher");
    expect(resolveThreadBotAssistantId({ id: "thread-normal" })).toBeNull();
  });

  it("keeps every thread unfiltered, the plain ones under hide-bot, and one assistant's under its filter", () => {
    const threads = [userThread, miraThread, devThread];
    expect(filterSidebarBotThreads(threads, "all")).toBe(threads);
    expect(filterSidebarBotThreads(threads, "hide-bot")).toEqual([userThread]);
    expect(filterSidebarBotThreads(threads, "assistant:mira")).toEqual([miraThread]);
    expect(filterSidebarBotThreads(threads, "assistant:nobody")).toEqual([]);
  });

  it("lists the space's assistants first, then ones known only from a thread or the active filter", () => {
    const snapshotAssistants: BotAssistant[] = [
      {
        id: "mira",
        name: "Mira Bot",
        tagline: "",
        avatarInk: "#3b82f6",
        avatarShape: "squircle",
        job: "",
        canDispatch: true,
        workspaceRoot: "",
        modelSelection: null,
        runtimeMode: "full-access",
      },
    ];
    expect(
      collectSidebarBotAssistants(
        snapshotAssistants,
        [miraThread, { id: "bot:task:3", botOrigin: { assistantId: "dev" } }],
        "assistant:archived-bot",
      ),
    ).toEqual([
      {
        id: "mira",
        name: "Mira Bot",
        avatarInk: "#3b82f6",
        avatarShape: "squircle",
        avatarEyes: undefined,
        avatarEmoji: undefined,
        avatarImage: undefined,
      },
      { id: "dev", name: "dev" },
      { id: "archived-bot", name: "archived-bot" },
    ]);
  });

  it("hides a row item and shows it again in its default place", () => {
    const initial = DEFAULT_SIDEBAR_ROW_LAYOUT;
    expect(isSidebarRowItemVisible(initial, "projectIcon")).toBe(true);
    expect(isSidebarRowItemVisible(initial, "branch")).toBe(false);

    const withoutProjectIcon = setSidebarRowItemShown(initial, "projectIcon", false);
    expect(isSidebarRowItemVisible(withoutProjectIcon, "projectIcon")).toBe(false);
    expect(setSidebarRowItemShown(withoutProjectIcon, "projectIcon", false)).toBe(
      withoutProjectIcon,
    );

    const restored = setSidebarRowItemShown(withoutProjectIcon, "projectIcon", true);
    expect(restored).toEqual(initial);

    const withBranch = setSidebarRowItemShown(initial, "branch", true);
    expect(isSidebarRowItemVisible(withBranch, "branch")).toBe(true);
    expect(withBranch.bottom.map((token) => token.id)).toEqual([
      "environment",
      "branch",
      "spacer",
      "terminals",
      "subagents",
      "pullRequest",
      "issues",
      "agents",
    ]);
    expect(setSidebarRowItemShown(withBranch, "branch", true)).toBe(withBranch);
    expect(setSidebarRowItemShown(withBranch, "branch", false)).toEqual(initial);
  });
});
