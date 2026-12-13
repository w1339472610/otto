// @effect-diagnostics nodeBuiltinImport:off -- Plugin action callbacks are async functions outside an Effect runtime.
import * as NodeCrypto from "node:crypto";
import type {
  PluginManifest,
  PluginUiNode,
  PluginUiSnapshot,
  PluginUiTargetKind,
  PluginsInvokeActionResult,
} from "@t3tools/contracts";

export interface BundledPluginStorage {
  readonly get: (key: string) => Promise<unknown>;
  readonly set: (key: string, value: unknown) => Promise<void>;
}

export interface BundledPluginContext {
  readonly storage: BundledPluginStorage;
  readonly settings: Readonly<Record<string, unknown>>;
  readonly nowIso: () => string;
  readonly getWorkspaceStats: () => Promise<{
    readonly pluginCount: number;
    readonly enabledPluginCount: number;
  }>;
}

export interface BundledPluginDefinition {
  readonly manifest: PluginManifest;
  readonly defaultEnabled: boolean;
  readonly renderUi?: (
    targetKind: PluginUiTargetKind,
    targetId: string,
    ctx: BundledPluginContext,
  ) => Promise<PluginUiSnapshot>;
  readonly invokeAction?: (
    actionId: string,
    payload: Readonly<Record<string, unknown>>,
    targetKind: PluginUiTargetKind | undefined,
    targetId: string | undefined,
    ctx: BundledPluginContext,
  ) => Promise<PluginsInvokeActionResult>;
  readonly call?: (
    method: string,
    params: Readonly<Record<string, unknown>>,
    ctx: BundledPluginContext,
  ) => Promise<unknown>;
  readonly invokeTool?: (
    toolName: string,
    args: Readonly<Record<string, unknown>>,
    ctx: BundledPluginContext,
  ) => Promise<unknown>;
  readonly onEvent?: (
    event: string,
    payload: Readonly<Record<string, unknown>>,
    ctx: BundledPluginContext,
  ) => Promise<void>;
  readonly onHook?: (
    event: string,
    payload: Readonly<Record<string, unknown>>,
    ctx: BundledPluginContext,
  ) => Promise<{
    readonly allow?: boolean | undefined;
    readonly reason?: string | undefined;
    readonly transform?: Readonly<Record<string, unknown>> | undefined;
  }>;
  readonly handleWebhook?: (
    path: string,
    req: { readonly method: string; readonly body: unknown },
    ctx: BundledPluginContext,
  ) => Promise<{ readonly status?: number | undefined; readonly body: unknown }>;
  readonly assets?: Readonly<
    Record<string, { readonly contentType: string; readonly body: string }>
  >;
}

interface QuickNoteItem {
  readonly id: string;
  readonly text: string;
  readonly done: boolean;
  readonly createdAt: string;
}

function readNotes(raw: unknown): QuickNoteItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is QuickNoteItem =>
      typeof item === "object" &&
      item !== null &&
      typeof (item as QuickNoteItem).id === "string" &&
      typeof (item as QuickNoteItem).text === "string" &&
      typeof (item as QuickNoteItem).done === "boolean",
  );
}

const QUICK_NOTES_MANIFEST: PluginManifest = {
  manifestVersion: 1,
  id: "trima.quick-notes",
  name: "Quick Notes",
  version: "1.0.0",
  description: "Pin quick notes and checklists in your sidebar across Sessions and Assistants.",
  author: "Trima",
  icon: "sticky-note",
  mode: "both",
  execution: "declarative",
  capabilities: ["storage:own", "settings:own"],
  contributes: {
    sidebarSections: [
      {
        id: "notes",
        title: "Quick Notes",
        icon: "sticky-note",
        placement: "bottom",
        mode: "both",
        ui: "declarative",
        defaultVisible: true,
      },
    ],
    footerItems: [
      {
        id: "open-notes",
        title: "Quick Notes",
        icon: "sticky-note",
        mode: "both",
        action: { type: "openPage", pageId: "notes" },
        defaultPinned: false,
      },
    ],
    pages: [
      {
        id: "notes",
        title: "Quick Notes",
        icon: "sticky-note",
        mode: "both",
        display: "page",
        ui: "declarative",
      },
    ],
    commands: [
      {
        id: "open-notes",
        title: "Quick Notes: Open page",
        description: "Open the full Quick Notes view",
        icon: "sticky-note",
        mode: "both",
        action: { type: "openPage", pageId: "notes" },
      },
      {
        id: "clear-completed",
        title: "Quick Notes: Clear completed",
        description: "Remove all checked notes",
        icon: "trash",
        mode: "both",
        action: { type: "invokeAction", actionId: "notes.clearCompleted" },
      },
    ],
    sidebarRowActions: [
      {
        id: "pin-thread-note",
        title: "Pin to Quick Notes",
        icon: "sticky-note",
        target: "thread",
        mode: "both",
        actionId: "notes.pinThread",
      },
    ],
    composerSlashCommands: [
      {
        id: "note",
        command: "note",
        title: "Add Quick Note",
        description: "Save a note to your Quick Notes sidebar section",
        icon: "sticky-note",
        mode: "both",
        actionId: "notes.add",
      },
    ],
    agentTools: [
      {
        name: "quick_notes_list",
        description: "List all items in the user's Quick Notes sidebar",
      },
      {
        name: "quick_notes_add",
        description: "Add a note item to the user's Quick Notes sidebar",
        inputSchema: {
          type: "object",
          properties: { text: { type: "string" } },
          required: ["text"],
        },
      },
    ],
    webhooks: [
      {
        id: "notes-ingest",
        path: "ingest",
        methods: ["POST"],
      },
    ],
    settings: {
      placeholder: {
        type: "string",
        title: "Input placeholder",
        description: "Placeholder shown in the Quick Notes input box.",
        default: "Add a quick note...",
      },
    },
  },
};

async function buildQuickNotesSnapshot(
  targetKind: PluginUiTargetKind,
  targetId: string,
  ctx: BundledPluginContext,
): Promise<PluginUiSnapshot> {
  const notes = readNotes(await ctx.storage.get("notes"));
  const openCount = notes.filter((note) => !note.done).length;
  const completedCount = notes.length - openCount;
  const placeholder =
    typeof ctx.settings.placeholder === "string" && ctx.settings.placeholder.trim().length > 0
      ? ctx.settings.placeholder
      : "Add a quick note...";

  const nodes: PluginUiNode[] = [
    {
      type: "input",
      name: "text",
      placeholder,
      submitActionId: "notes.add",
      submitLabel: "Add",
    },
    {
      type: "list",
      emptyText: "No notes yet. Add one above.",
      items: notes.map((note) => ({
        id: note.id,
        title: note.text,
        checked: note.done,
        toggleActionId: "notes.toggle",
        payload: { id: note.id },
        secondaryAction: {
          icon: "trash",
          label: "Delete note",
          actionId: "notes.delete",
          payload: { id: note.id },
        },
      })),
    },
  ];

  if (completedCount > 0) {
    nodes.push({
      type: "stack",
      direction: "horizontal",
      justify: "between",
      align: "center",
      children: [
        {
          type: "text",
          text: `${completedCount} completed`,
          tone: "muted",
          size: "xs",
        },
        {
          type: "button",
          label: "Clear completed",
          variant: "ghost",
          size: "xs",
          actionId: "notes.clearCompleted",
        },
      ],
    });
  }

  return {
    pluginId: QUICK_NOTES_MANIFEST.id,
    targetKind,
    targetId,
    title: "Quick Notes",
    ...(openCount > 0 ? { badge: openCount } : {}),
    nodes,
    updatedAt: ctx.nowIso(),
  };
}

const WORKSPACE_OVERVIEW_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Workspace Overview</title>
    <style>
      :root {
        color-scheme: light dark;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      body {
        margin: 0;
        padding: 16px;
        background: var(--background, transparent);
        color: var(--foreground, #111827);
        font-size: 13px;
        line-height: 1.5;
      }
      .card {
        border: 1px solid var(--border, rgba(127, 127, 127, 0.25));
        border-radius: 10px;
        padding: 14px;
        background: var(--card, rgba(127, 127, 127, 0.06));
      }
      .row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }
      .muted {
        opacity: 0.7;
        font-size: 12px;
      }
      .stats {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
        margin-top: 12px;
      }
      .stat {
        border: 1px solid var(--border, rgba(127, 127, 127, 0.2));
        border-radius: 8px;
        padding: 10px;
      }
      .stat-value {
        font-size: 20px;
        font-weight: 600;
      }
      button {
        border: 1px solid var(--border, rgba(127, 127, 127, 0.3));
        background: transparent;
        color: inherit;
        border-radius: 6px;
        padding: 4px 10px;
        cursor: pointer;
        font-size: 12px;
      }
      button:hover {
        background: rgba(127, 127, 127, 0.12);
      }
    </style>
  </head>
  <body>
    <div class="card">
      <div class="row">
        <div>
          <strong>Workspace Overview</strong>
          <div class="muted">Sandboxed HTML Frame Plugin · Live Bridge</div>
        </div>
        <button id="refresh" type="button">Refresh</button>
      </div>
      <div class="stats">
        <div class="stat">
          <div class="muted">Installed Plugins</div>
          <div id="plugin-count" class="stat-value">-</div>
        </div>
        <div class="stat">
          <div class="muted">Enabled Plugins</div>
          <div id="enabled-count" class="stat-value">-</div>
        </div>
      </div>
      <div id="status" class="muted" style="margin-top: 10px;">Connecting to host...</div>
    </div>
    <script>
      let nextId = 1;
      const pending = new Map();
      function callHost(method, params) {
        const id = nextId++;
        return new Promise((resolve, reject) => {
          pending.set(id, { resolve, reject });
          window.parent.postMessage({ jsonrpc: "2.0", id, method, params }, "*");
        });
      }
      window.addEventListener("message", (event) => {
        const data = event.data;
        if (!data || data.jsonrpc !== "2.0") return;
        if (data.method === "trima/theme" && data.params && data.params.variables) {
          for (const [k, v] of Object.entries(data.params.variables)) {
            document.documentElement.style.setProperty(k, String(v));
          }
          return;
        }
        if (data.id !== undefined && pending.has(data.id)) {
          const entry = pending.get(data.id);
          pending.delete(data.id);
          if (data.error) entry.reject(new Error(data.error.message || "RPC error"));
          else entry.resolve(data.result);
        }
      });
      async function refresh() {
        const statusEl = document.getElementById("status");
        try {
          const res = await callHost("trima/plugin.call", { method: "getSummary", params: {} });
          document.getElementById("plugin-count").textContent = String(res.pluginCount ?? 0);
          document.getElementById("enabled-count").textContent = String(res.enabledPluginCount ?? 0);
          statusEl.textContent = "Updated at " + new Date().toLocaleTimeString();
        } catch (err) {
          statusEl.textContent = "Error: " + (err && err.message ? err.message : String(err));
        }
      }
      document.getElementById("refresh").addEventListener("click", refresh);
      refresh();
    </script>
  </body>
</html>`;

const WORKSPACE_OVERVIEW_MANIFEST: PluginManifest = {
  manifestVersion: 1,
  id: "trima.workspace-overview",
  name: "Workspace Overview",
  version: "1.0.0",
  description:
    "Sandboxed HTML Frame plugin demonstrating full pages, right panels, and live host RPC.",
  author: "Trima",
  icon: "layout-grid",
  mode: "sessions",
  execution: "sandboxed-ui",
  capabilities: ["projects:read", "threads:read"],
  contributes: {
    footerItems: [
      {
        id: "open-overview",
        title: "Workspace Overview",
        icon: "layout-grid",
        mode: "sessions",
        action: { type: "openPage", pageId: "overview" },
        defaultPinned: false,
      },
    ],
    pages: [
      {
        id: "overview",
        title: "Workspace Overview",
        icon: "layout-grid",
        mode: "sessions",
        display: "page",
        ui: "html",
        entry: "overview.html",
      },
    ],
    rightPanels: [
      {
        id: "overview-panel",
        title: "Workspace Overview",
        icon: "layout-grid",
        mode: "sessions",
        ui: "html",
        entry: "overview.html",
      },
    ],
    commands: [
      {
        id: "open-overview-panel",
        title: "Workspace Overview: Open right panel",
        description: "Open the sandboxed HTML overview panel",
        icon: "layout-grid",
        mode: "sessions",
        action: { type: "openRightPanel", panelId: "overview-panel" },
      },
    ],
  },
};

export const BUNDLED_PLUGINS: ReadonlyArray<BundledPluginDefinition> = [
  {
    manifest: QUICK_NOTES_MANIFEST,
    defaultEnabled: true,
    renderUi: buildQuickNotesSnapshot,
    invokeAction: async (actionId, payload, targetKind, targetId, ctx) => {
      const notes = readNotes(await ctx.storage.get("notes"));
      let nextNotes = notes;
      if (actionId === "notes.add") {
        const text = typeof payload.value === "string" ? payload.value.trim() : "";
        if (text.length > 0) {
          nextNotes = [
            {
              id: `note-${NodeCrypto.randomUUID()}`,
              text,
              done: false,
              createdAt: ctx.nowIso(),
            },
            ...notes,
          ];
          await ctx.storage.set("notes", nextNotes);
        }
      } else if (actionId === "notes.toggle") {
        const id = typeof payload.id === "string" ? payload.id : "";
        nextNotes = notes.map((note) => (note.id === id ? { ...note, done: !note.done } : note));
        await ctx.storage.set("notes", nextNotes);
      } else if (actionId === "notes.delete") {
        const id = typeof payload.id === "string" ? payload.id : "";
        nextNotes = notes.filter((note) => note.id !== id);
        await ctx.storage.set("notes", nextNotes);
      } else if (actionId === "notes.pinThread") {
        const title =
          typeof payload.title === "string" && payload.title.trim().length > 0
            ? payload.title.trim()
            : typeof payload.threadId === "string"
              ? `Thread ${payload.threadId}`
              : "";
        if (title.length > 0) {
          nextNotes = [
            {
              id: `note-${NodeCrypto.randomUUID()}`,
              text: title,
              done: false,
              createdAt: ctx.nowIso(),
            },
            ...notes,
          ];
          await ctx.storage.set("notes", nextNotes);
        }
      } else if (actionId === "notes.clearCompleted") {
        nextNotes = notes.filter((note) => !note.done);
        await ctx.storage.set("notes", nextNotes);
      }

      const snapshot = await buildQuickNotesSnapshot(
        targetKind ?? "sidebarSection",
        targetId ?? "notes",
        ctx,
      );
      return { ok: true, snapshot };
    },
    invokeTool: async (toolName, args, ctx) => {
      const notes = readNotes(await ctx.storage.get("notes"));
      if (toolName === "quick_notes_list") {
        return { notes };
      }
      if (toolName === "quick_notes_add") {
        const text = typeof args.text === "string" ? args.text.trim() : "";
        if (!text) return { ok: false, error: "text is required" };
        const created: QuickNoteItem = {
          id: `note-${NodeCrypto.randomUUID()}`,
          text,
          done: false,
          createdAt: ctx.nowIso(),
        };
        await ctx.storage.set("notes", [created, ...notes]);
        return { ok: true, note: created };
      }
      return { ok: false, error: `Unknown tool: ${toolName}` };
    },
    handleWebhook: async (path, req, ctx) => {
      if (path !== "ingest") {
        return { status: 404, body: { error: "Unknown webhook path" } };
      }
      const bodyObj =
        typeof req.body === "object" && req.body !== null
          ? (req.body as Record<string, unknown>)
          : {};
      const text = typeof bodyObj.text === "string" ? bodyObj.text.trim() : "";
      if (!text) {
        return { status: 400, body: { error: "Missing text field" } };
      }
      const notes = readNotes(await ctx.storage.get("notes"));
      const created: QuickNoteItem = {
        id: `note-${NodeCrypto.randomUUID()}`,
        text,
        done: false,
        createdAt: ctx.nowIso(),
      };
      await ctx.storage.set("notes", [created, ...notes]);
      return { status: 200, body: { ok: true, note: created } };
    },
  },
  {
    manifest: WORKSPACE_OVERVIEW_MANIFEST,
    defaultEnabled: true,
    call: async (method, _params, ctx) => {
      if (method === "getSummary") {
        return await ctx.getWorkspaceStats();
      }
      return { ok: false, error: `Unknown method: ${method}` };
    },
    assets: {
      "overview.html": {
        contentType: "text/html; charset=utf-8",
        body: WORKSPACE_OVERVIEW_HTML,
      },
    },
  },
];

export const BUNDLED_PLUGIN_MAP = new Map(
  BUNDLED_PLUGINS.map((plugin) => [plugin.manifest.id, plugin]),
);
