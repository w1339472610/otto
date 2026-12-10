import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { insideSpace } from "./tools.ts";

const invocation = (threadId: string | undefined): McpInvocationContext.McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment-1"),
  requestNamespace: threadId ?? "client:session-1",
  client:
    threadId === undefined
      ? { sessionId: "session-1", label: "Claude Code", access: "auto" as const }
      : undefined,
  thread:
    threadId === undefined
      ? undefined
      : {
          threadId: ThreadId.make(threadId),
          providerSessionId: "provider-session-1",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
  capabilities: new Set<McpInvocationContext.McpCapability>(["orchestration"]),
  issuedAt: 1,
});

it.effect("shows the chat tools only inside a thread the bot layer runs", () =>
  Effect.gen(function* () {
    const seen = (threadId: string | undefined) =>
      Effect.sync(insideSpace).pipe(
        Effect.provideService(McpInvocationContext.McpInvocationContext, invocation(threadId)),
      );
    expect(yield* seen("bot:general:lead")).toBe(true);
    expect(yield* seen("bot:task:97159637")).toBe(true);
    expect(yield* seen("thread-1")).toBe(false);
    expect(yield* seen(undefined)).toBe(false);
    // A caller with no invocation scope at all is no one.
    expect(yield* Effect.sync(insideSpace)).toBe(false);
  }),
);
