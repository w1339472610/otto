import { describe, expect, it } from "vite-plus/test";

import {
  stepTopicSidebarFold,
  type TopicSidebarFold,
  type TopicSidebarFoldInput,
} from "./topicSidebarFold";

/** What the sidebar is told at each step, as the sidebar reports back what it was told before. */
function play(steps: ReadonlyArray<TopicSidebarFoldInput>) {
  let fold: TopicSidebarFold = "idle";
  return steps.map((input) => {
    const step = stepTopicSidebarFold(fold, input);
    fold = step.fold;
    return step.sidebar;
  });
}

const topic = (sidebarOpen: boolean, roomForBoth: boolean): TopicSidebarFoldInput => ({
  topicVisible: true,
  sidebarOpen,
  roomForBoth,
});
const noTopic: TopicSidebarFoldInput = {
  topicVisible: false,
  sidebarOpen: false,
  roomForBoth: false,
};

describe("topic sidebar fold", () => {
  it.each([
    {
      name: "folds it when the conversation beside the topic is too narrow",
      sidebarOpen: true,
      roomForBoth: false,
      told: "fold",
    },
    {
      name: "leaves it when both conversations fit",
      sidebarOpen: true,
      roomForBoth: true,
      told: null,
    },
    {
      name: "leaves one the person already closed",
      sidebarOpen: false,
      roomForBoth: false,
      told: null,
    },
  ] as const)("$name", ({ sidebarOpen, roomForBoth, told }) => {
    expect(play([topic(sidebarOpen, roomForBoth)])[0]).toBe(told);
  });

  it("gives the sidebar back when the topic closes", () => {
    expect(
      play([topic(true, false), topic(false, false), noTopic, { ...noTopic, sidebarOpen: true }]),
    ).toEqual(["fold", null, "restore", null]);
  });

  it("leaves a sidebar the person reopened alone until the topic closes", () => {
    expect(
      play([
        topic(true, false),
        topic(false, false),
        topic(true, false),
        topic(false, false),
        noTopic,
      ]),
    ).toEqual(["fold", null, null, null, null]);
  });
});
