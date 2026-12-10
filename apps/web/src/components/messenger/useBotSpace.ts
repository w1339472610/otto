import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { BotCommand, BotSnapshot } from "@t3tools/contracts";

import { usePrimaryEnvironmentId } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

export interface BotSpaceConnection {
  /** The space as the server has it now; null before the first snapshot arrives. */
  readonly snapshot: BotSnapshot | null;
  /** Why nothing arrived, when the server reported an error. */
  readonly error: string | null;
  /** Sends a change to the server; resolves to an error message or null. */
  readonly command: (input: BotCommand) => Promise<string | null>;
}

/** Subscribes to the live bot snapshot and dispatches bot commands on the primary environment. */
export function useBotSpace(enabled: boolean): BotSpaceConnection {
  const environmentId = usePrimaryEnvironmentId();
  const live = useEnvironmentQuery(
    environmentId === null || !enabled
      ? null
      : serverEnvironment.botLive({ environmentId, input: {} }),
  );
  const run = useAtomCommand(serverEnvironment.botCommand, {
    label: "bot space change",
    reportFailure: false,
  });

  const command = async (input: BotCommand): Promise<string | null> => {
    if (environmentId === null) return "还没连上服务，稍等一下再试。";
    const result = await run({ environmentId, input });
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return null;
    const failure = squashAtomCommandFailure(result);
    return failure instanceof Error ? failure.message : "没有改成，再试一次。";
  };

  return {
    snapshot: live.data,
    error: live.error,
    command,
  };
}
