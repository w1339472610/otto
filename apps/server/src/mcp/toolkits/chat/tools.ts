import { OrchestratorMcpFailure } from "@t3tools/contracts";
import { BotModelSelection, RuntimeMode } from "@t3tools/contracts";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as Context from "effect/Context";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";

import { Bot, isBotTaskThread, isBotThread } from "../../../bot/Bot.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const callingThreadId = (): string | undefined => {
  const fiber = Fiber.getCurrent();
  const scope =
    (fiber && Context.getOrUndefined(fiber.context, McpInvocationContext.McpInvocationContext)) ??
    undefined;
  return scope?.thread?.threadId;
};

/**
 * `McpSchema.EnabledWhen`: these tools speak for a thread the bot layer runs. Every other thread
 * of the environment shares this MCP server, and to it they would only be noise.
 */
export const insideSpace = (): boolean => {
  const id = callingThreadId();
  return id !== undefined && isBotThread(id);
};

/** Only channel/DM coordinator threads dispatch or steer tasks; task threads execute work. */
const insideChannelSpace = (): boolean => {
  const id = callingThreadId();
  return id !== undefined && isBotThread(id) && !isBotTaskThread(id);
};

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [McpInvocationContext.McpInvocationContext, Bot],
};

const ChatReplyTool = Tool.make("chat_reply", {
  ...shared,
  description:
    "Send one short progress line to the channel where the person who asked is watching: what is done, what you are doing now. It is not the answer; the last text of your turn still is.",
  parameters: Schema.Struct({ text: Schema.String }),
  success: Schema.String,
})
  .annotate(Tool.Title, "Send a progress note")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, insideSpace);

const ChatStartTaskTool = Tool.make("chat_start_task", {
  ...shared,
  description:
    "Hand work to another assistant in a separate topic and session. Tasks run in parallel unless the assistant's configured limit is reached. The first paragraph of the result echoes back to the main flow. If a request needs multiple independent tasks, call this tool once per task in the same turn, including when they go to the same assistant. End your turn after the last dispatch. `title`: one line. `brief`: background, what is wanted and how to check it. `say`: your reply to the person, naming who does it. `assistant`: that assistant's id.",
  parameters: Schema.Struct({
    title: Schema.String,
    brief: Schema.String,
    say: Schema.String,
    assistant: Schema.optional(Schema.String),
  }),
  success: Schema.String,
})
  .annotate(Tool.Title, "Hand work to an assistant")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, insideChannelSpace);

const ChatTellTaskTool = Tool.make("chat_tell_task", {
  ...shared,
  description:
    "Pass more words to a task: while it runs they join its turn, after it ended (unless archived) it is taken up again. `task`: the id `chat_tasks` shows, or the task's title.",
  parameters: Schema.Struct({ task: Schema.String, text: Schema.String }),
  success: Schema.String,
})
  .annotate(Tool.Title, "Add to a task")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, insideChannelSpace);

const ChatStopTool = Tool.make("chat_stop", {
  ...shared,
  description:
    "Stop a running or queued task by its id. The session is interrupted and the task shows as stopped. `task`: the id from `chat_start_task` or `chat_tasks`.",
  parameters: Schema.Struct({ task: Schema.String }),
  success: Schema.String,
})
  .annotate(Tool.Title, "Stop a task")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, insideChannelSpace);

const ChatRetryTool = Tool.make("chat_retry", {
  ...shared,
  description:
    "Retry a failed or stopped task by its id. A fresh session run starts on the same topic. `task`: the id from `chat_start_task` or `chat_tasks`.",
  parameters: Schema.Struct({ task: Schema.String }),
  success: Schema.String,
})
  .annotate(Tool.Title, "Retry a task")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, insideChannelSpace);

const ChatTasksTool = Tool.make("chat_tasks", {
  ...shared,
  description:
    "List the tasks of this space, newest first: who handed each out, who does it, how it stands, and its result.",
  success: Schema.String,
})
  .annotate(Tool.Title, "List tasks")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, insideSpace);

const ChatHistoryTool = Tool.make("chat_history", {
  ...shared,
  description:
    "Read what was said in a channel of this space, oldest first. No arguments: your channel, the last 30 messages. `channel`: a channel's id or name. `limit`: how many messages.",
  parameters: Schema.Struct({
    channel: Schema.optional(Schema.String),
    limit: Schema.optional(Schema.Number),
  }),
  success: Schema.String,
})
  .annotate(Tool.Title, "Read a channel")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, insideSpace);

const RulesAddTool = Tool.make("rules_add", {
  ...shared,
  description:
    "Record one standing rule (规矩) the person asked you to keep from now on (e.g. 「以后……」「别再……」). One plain sentence.",
  parameters: Schema.Struct({ rule: Schema.String }),
  success: Schema.String,
})
  .annotate(Tool.Title, "Add standing rule")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, insideSpace);

const RulesRemoveTool = Tool.make("rules_remove", {
  ...shared,
  description: "Remove a standing rule by its 1-based index when the person takes it back.",
  parameters: Schema.Struct({ index: Schema.Number }),
  success: Schema.String,
})
  .annotate(Tool.Title, "Remove standing rule")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, insideSpace);

const NotesAddTool = Tool.make("notes_add", {
  ...shared,
  description:
    "Append a lasting line to your cross-session notes (`lessons` for pitfalls/corrections, `background` for project facts/preferences). Never record secrets.",
  parameters: Schema.Struct({
    section: Schema.Literals(["lessons", "background"]),
    text: Schema.String,
  }),
  success: Schema.String,
})
  .annotate(Tool.Title, "Add assistant note")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, insideSpace);

const NotesFixTool = Tool.make("notes_fix", {
  ...shared,
  description:
    "Update or remove an outdated line in your cross-session notes matching `match`. Leave `replacement` empty to delete it.",
  parameters: Schema.Struct({
    section: Schema.Literals(["lessons", "background"]),
    match: Schema.String,
    replacement: Schema.optional(Schema.String),
  }),
  success: Schema.String,
})
  .annotate(Tool.Title, "Fix assistant note")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, insideSpace);

const ChatCardTool = Tool.make("chat_card", {
  ...shared,
  description:
    "Post an interactive choice card to the current channel or task topic so the person can answer with one click instead of typing. End your turn after posting it.",
  parameters: Schema.Struct({
    title: Schema.String,
    options: Schema.Array(
      Schema.Struct({
        label: Schema.String,
        desc: Schema.optionalKey(Schema.String),
        recommended: Schema.optionalKey(Schema.Boolean),
      }),
    ),
  }),
  success: Schema.String,
})
  .annotate(Tool.Title, "Post a choice card")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, insideSpace);

const ChatSearchTool = Tool.make("chat_search", {
  ...shared,
  description:
    "Search messages across all channels and task topics in this space by keyword, returning `<channelId>#<seq>` addresses and excerpts.",
  parameters: Schema.Struct({
    query: Schema.String,
    limit: Schema.optional(Schema.Number),
  }),
  success: Schema.String,
})
  .annotate(Tool.Title, "Search space messages")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, insideSpace);

const ChatAssistantsTool = Tool.make("chat_assistants", {
  ...shared,
  description:
    "List every assistant in this space with its id, name, tagline, dispatch permission, runtime mode, concurrency, workspace, model and allowlist. You need this before saving or deleting one.",
  success: Schema.String,
})
  .annotate(Tool.Title, "List assistants")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, insideChannelSpace);

const ChatSaveAssistantTool = Tool.make("chat_save_assistant", {
  ...shared,
  description:
    "Create or update an assistant. Existing assistant keeps its id; omit optional fields to clear them. `workspaceRoot`: leave empty for an auto folder. `modelSelection`: leave null for the project default. `allowCall`: empty means this assistant may hand work to anyone. `maxConcurrency`: omit or 0 for unlimited parallel tasks (default); set a positive integer only when the user asks to cap concurrency. Use `chat_assistants` first to check what exists.",
  parameters: Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    tagline: Schema.optional(Schema.String),
    job: Schema.optional(Schema.String),
    ways: Schema.optional(Schema.Array(Schema.String)),
    rules: Schema.optional(Schema.Array(Schema.String)),
    needs: Schema.optional(Schema.String),
    allowCall: Schema.optional(Schema.Array(Schema.String)),
    maxConcurrency: Schema.optional(Schema.Number),
    canDispatch: Schema.optional(Schema.Boolean),
    workspaceRoot: Schema.optional(Schema.String),
    modelSelection: Schema.optional(Schema.NullOr(BotModelSelection)),
    runtimeMode: Schema.optional(RuntimeMode),
  }),
  success: Schema.String,
})
  .annotate(Tool.Title, "Create or update an assistant")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, insideChannelSpace);

const ChatDeleteAssistantTool = Tool.make("chat_delete_assistant", {
  ...shared,
  description:
    "Remove an assistant by id. Built-in assistants cannot be deleted. Its bindings are cleaned up automatically.",
  parameters: Schema.Struct({ id: Schema.String }),
  success: Schema.String,
})
  .annotate(Tool.Title, "Delete an assistant")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, insideChannelSpace);

const ChatCreateChannelTool = Tool.make("chat_create_channel", {
  ...shared,
  description:
    "Create a shared channel in this assistant space for ongoing discussion. This is not a T3 thread, task session or worktree; use `chat_start_task` for work. Reusing an existing channel name returns that channel instead of creating a duplicate.",
  parameters: Schema.Struct({ name: Schema.String }),
  success: Schema.String,
})
  .annotate(Tool.Title, "Create a space channel")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, insideChannelSpace);

const ChatRoutinesTool = Tool.make("chat_routines", {
  ...shared,
  description:
    "List this space's scheduled routines with owner, cadence, id and last-run status. Check it before answering anything about timed or scheduled work; routines you own can be changed with `chat_save_routine` and `chat_delete_routine`.",
  success: Schema.String,
})
  .annotate(Tool.Title, "List routines")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, insideSpace);

const ChatSaveRoutineTool = Tool.make("chat_save_routine", {
  ...shared,
  description:
    "Create or update one of your own scheduled routines. The host runs it on its own thread at the scheduled time and delivers the result back to the person, so you do not watch it. Omit `id` to create; pass the id from `chat_routines` to update and resend every field you want to keep. `time` is HH:MM local; `weekday` is 0=Sunday to 6=Saturday; `intervalMinutes` is at least 15. `quiet` sends nothing when there is no news. Confirm with the person before scheduling anything that costs money, deletes data or sends messages outward.",
  parameters: Schema.Struct({
    name: Schema.String,
    prompt: Schema.String,
    scheduleKind: Schema.Literals(["daily", "weekdays", "weekly", "interval"]),
    time: Schema.optional(Schema.String),
    weekday: Schema.optional(Schema.Number),
    intervalMinutes: Schema.optional(Schema.Number),
    quiet: Schema.optional(Schema.Boolean),
    delivery: Schema.optional(Schema.Literals(["dm", "channel"])),
    deliveryChannelId: Schema.optional(Schema.String),
    syncFeishu: Schema.optional(Schema.Boolean),
    enabled: Schema.optional(Schema.Boolean),
    id: Schema.optional(Schema.String),
  }),
  success: Schema.String,
})
  .annotate(Tool.Title, "Save a routine")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, insideSpace);

const ChatDeleteRoutineTool = Tool.make("chat_delete_routine", {
  ...shared,
  description:
    "Remove one of your own routines by its id or exact name from `chat_routines`. This cannot be undone.",
  parameters: Schema.Struct({ routine: Schema.String }),
  success: Schema.String,
})
  .annotate(Tool.Title, "Delete a routine")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, insideSpace);

export const ChatToolkit = Toolkit.make(
  ChatReplyTool,
  ChatCardTool,
  ChatSearchTool,
  ChatStartTaskTool,
  ChatTellTaskTool,
  ChatStopTool,
  ChatRetryTool,
  ChatTasksTool,
  ChatHistoryTool,
  RulesAddTool,
  RulesRemoveTool,
  NotesAddTool,
  NotesFixTool,
  ChatAssistantsTool,
  ChatSaveAssistantTool,
  ChatDeleteAssistantTool,
  ChatCreateChannelTool,
  ChatRoutinesTool,
  ChatSaveRoutineTool,
  ChatDeleteRoutineTool,
);
