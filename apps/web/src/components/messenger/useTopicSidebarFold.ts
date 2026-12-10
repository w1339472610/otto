import { useLayoutEffect, useRef, type RefObject } from "react";

import type { SetSidebarOpen } from "../ui/sidebar";
import {
  stepTopicSidebarFold,
  TOPIC_MIN_MAIN_WIDTH,
  type TopicSidebarFold,
} from "./topicSidebarFold";

/**
 * Hides the app sidebar while a topic leaves the conversation too little width, and gives it
 * back when the topic closes. The saved sidebar preference is never changed.
 */
export function useTopicSidebarFold(props: {
  /** The row holding the conversation and the topic beside it. */
  readonly deskRef: RefObject<HTMLDivElement | null>;
  readonly topicVisible: boolean;
  readonly sidebar: {
    readonly open: boolean;
    readonly setOpen: SetSidebarOpen;
  };
}) {
  const { deskRef, topicVisible, sidebar } = props;
  const { open: sidebarOpen, setOpen: setSidebarOpen } = sidebar;
  const fold = useRef<TopicSidebarFold>("idle");
  const unmounted = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the sidebar in step with the topic on screen: one that leaves the conversation too little hides it until it closes
  useLayoutEffect(() => {
    unmounted.current = false;
    const main = deskRef.current?.querySelector<HTMLElement>(":scope > .mx-conv-main");
    const step = stepTopicSidebarFold(fold.current, {
      topicVisible,
      sidebarOpen,
      roomForBoth: (main?.clientWidth ?? 0) >= TOPIC_MIN_MAIN_WIDTH,
    });
    fold.current = step.fold;
    if (step.sidebar === "fold") setSidebarOpen(false, { persist: false });
    else if (step.sidebar === "restore") setSidebarOpen(true, { persist: false });

    return () => {
      if (fold.current !== "folded") return;
      unmounted.current = true;
      // StrictMode replays cleanup then setup, so only a cleanup nothing follows is an unmount.
      queueMicrotask(() => {
        if (!unmounted.current) return;
        fold.current = "idle";
        setSidebarOpen(true, { persist: false });
      });
    };
  }, [deskRef, topicVisible, sidebarOpen, setSidebarOpen]);
}
