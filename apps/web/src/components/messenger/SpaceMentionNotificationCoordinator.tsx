import type { AnyRouter } from "@tanstack/react-router";
import type { BotMessage, BotSnapshot, EnvironmentId } from "@t3tools/contracts";
import { AsyncResult, type AtomRegistry } from "effect/reactivity";
import { AtSignIcon } from "lucide-react";

import { getClientSettings } from "~/hooks/useSettings";
import { isWindowsPlatform } from "~/lib/utils";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { serverEnvironment } from "~/state/server";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  playNotificationSound,
} from "~/threadNotifications";
import { toastManager } from "../ui/toast";

export interface SpaceMentionCandidate {
  readonly message: BotMessage;
  readonly channelName: string;
  readonly isDm: boolean;
  readonly speakerName: string;
}

/**
 * Collects newly arrived unread assistant messages that explicitly `@` the user (`mentions.includes("user")`).
 * On the first snapshot (`initialized === false`), seeds `seenKeys` without emitting notifications.
 */
export function collectNewUserMentions(
  snapshot: BotSnapshot,
  seenKeys: Set<string>,
  initialized: boolean,
): ReadonlyArray<SpaceMentionCandidate> {
  const readSeqByChannel = new Map<string, number>();
  const channelById = new Map<string, BotSnapshot["channels"][number]>();
  for (const channel of snapshot.channels) {
    readSeqByChannel.set(channel.id, channel.readSeq ?? 0);
    channelById.set(channel.id, channel);
  }
  const assistantNameById = new Map<string, string>();
  for (const assistant of snapshot.assistants) {
    assistantNameById.set(assistant.id, assistant.name);
  }

  const hits: SpaceMentionCandidate[] = [];
  for (const message of snapshot.messages) {
    if (message.by === "user") continue;
    if (message.card?.state === "working") continue;
    if (!message.mentions.includes("user")) continue;

    const key = `${message.channelId}:${message.seq}`;
    if (!initialized) {
      seenKeys.add(key);
      continue;
    }
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    if (message.seq <= (readSeqByChannel.get(message.channelId) ?? 0)) continue;

    const channel = channelById.get(message.channelId);
    const isDm = channel?.kind === "dm" || channel?.assistantId !== undefined;
    const speakerName = assistantNameById.get(message.by) ?? "助手";
    const channelName = channel?.name ?? message.channelId;
    hits.push({ message, channelName, isDm, speakerName });
  }
  return hits;
}

function formatMentionBody(message: BotMessage): string {
  const raw =
    message.text.trim() !== ""
      ? message.text
      : message.choice !== undefined
        ? message.choice.title
        : "有一条需要你处理的消息";
  const compact = raw.replace(/\s+/g, " ").trim();
  return compact.length > 140 ? `${compact.slice(0, 139)}…` : compact;
}

function isViewingSpaceChannel(router: AnyRouter, channelId: string): boolean {
  if (document.visibilityState !== "visible" || !document.hasFocus()) return false;
  const location = router.state.location;
  if (!location.pathname.startsWith("/space")) return false;
  const search = location.search as Record<string, unknown> | undefined;
  return search?.channel === channelId;
}

export function startSpaceMentionNotifications(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
): () => void {
  let activeEnvironmentId: EnvironmentId | null = null;
  let unsubscribeBotLive: (() => void) | null = null;
  let initialized = false;
  const seenKeys = new Set<string>();

  const notifyMention = (environmentId: EnvironmentId, candidate: SpaceMentionCandidate) => {
    const { message, channelName, isDm, speakerName } = candidate;
    if (isViewingSpaceChannel(router, message.channelId)) return;

    const { notificationMode: mode, inAppNotificationsEnabled } = getClientSettings();
    const title = isDm ? `${speakerName} @了你` : `${speakerName} 在「${channelName}」@了你`;
    const body = formatMentionBody(message);
    const openRoom = () => {
      void router.navigate({
        to: "/space",
        search: {
          channel: message.channelId,
          ...(message.thread !== undefined ? { thread: message.thread } : {}),
        },
      });
    };

    if (hasNotificationSound(mode)) {
      void playNotificationSound("input", () =>
        hasNotificationSound(getClientSettings().notificationMode),
      );
    }

    const windowFocused = document.visibilityState === "visible" && document.hasFocus();
    if (windowFocused && inAppNotificationsEnabled) {
      const toastId = toastManager.add({
        type: "warning",
        title,
        description: body,
        data: {
          hideCopyButton: true,
          leadingIcon: <AtSignIcon aria-hidden className="size-4 text-warning-foreground" />,
        },
        actionProps: {
          children: "查看",
          onClick: () => {
            toastManager.close(toastId);
            openRoom();
          },
        },
      });
      return;
    }

    if (
      !hasDesktopNotifications(mode) ||
      typeof Notification === "undefined" ||
      Notification.permission !== "granted"
    ) {
      return;
    }

    try {
      const notification = new Notification(title, {
        body,
        tag: `space-mention:${environmentId}:${message.channelId}:${message.seq}`,
        silent: true,
        requireInteraction: isWindowsPlatform(navigator.platform),
      });
      notification.addEventListener("click", () => {
        notification.close();
        window.focus();
        void window.desktopBridge?.revealWindow().catch(() => undefined);
        openRoom();
      });
    } catch {
      // Some browsers expose Notification but reject desktop presentation.
    }
  };

  const attachEnvironment = (environmentId: EnvironmentId | null) => {
    if (environmentId === activeEnvironmentId) return;
    unsubscribeBotLive?.();
    unsubscribeBotLive = null;
    activeEnvironmentId = environmentId;
    initialized = false;
    seenKeys.clear();
    if (environmentId === null) return;

    const atom = serverEnvironment.botLive({ environmentId, input: {} });
    unsubscribeBotLive = registry.subscribe(
      atom,
      (result) => {
        const snapshot = AsyncResult.getOrElse(result, () => null);
        if (snapshot === null) return;
        const hits = collectNewUserMentions(snapshot, seenKeys, initialized);
        if (!initialized) {
          initialized = true;
          return;
        }
        for (const hit of hits) {
          notifyMention(environmentId, hit);
        }
      },
      { immediate: true },
    );
  };

  const unsubscribePrimary = registry.subscribe(
    primaryEnvironmentIdAtom,
    (environmentId) => attachEnvironment(environmentId),
    { immediate: true },
  );

  return () => {
    unsubscribePrimary();
    unsubscribeBotLive?.();
    unsubscribeBotLive = null;
  };
}
