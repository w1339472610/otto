import { useNavigate } from "@tanstack/react-router";
import type { OrchestrationV2BotOrigin } from "@t3tools/contracts";
import { ArrowLeftIcon } from "lucide-react";

import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { setLastBotReturn, triggerModeSlide, useMessengerUiState } from "./messengerUiStore";

/**
 * On a thread the Mira Bot layer owns: which space it answers in, and the way back there.
 */
export function BotOriginReturnButton(props: { readonly origin: OrchestrationV2BotOrigin }) {
  const navigate = useNavigate();
  const { origin } = props;
  const { lastBotReturn } = useMessengerUiState();
  const targetChannel = lastBotReturn?.roomId ?? origin.channelId;
  const targetThread = lastBotReturn?.threadSeq ?? origin.recordSeq;
  const returnLabel = lastBotReturn?.roomTitle
    ? `返回「${lastBotReturn.roomTitle}」`
    : "返回 Trima";

  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          aria-label={returnLabel}
          className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          onClick={() => {
            setLastBotReturn(null);
            triggerModeSlide("to-bot");
            void navigate({
              to: "/space",
              search: {
                channel: targetChannel,
                ...(targetThread !== undefined ? { thread: targetThread } : {}),
                ...(lastBotReturn?.solo === "1" ? { solo: "1" as const } : {}),
              },
            });
          }}
        />
      }
      label={returnLabel}
    >
      <ArrowLeftIcon className="size-4" />
    </SharedTooltipTrigger>
  );
}
