import type {
  BotAssistant,
  BotAssistantId,
  BotAvatarEyes,
  BotAvatarShape,
  BotMemoryHistoryEntry,
  BotMemoryHistoryKind,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  CheckIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RotateCcwIcon,
  SaveIcon,
  ShuffleIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import {
  BLOUB_EYES,
  BLOUB_PALETTE,
  BLOUB_VARIANTS,
  BloubSvg,
  BotFace,
  botLook,
  resizeAvatarFile,
} from "./Faces";
import type { MxSpace } from "./messengerModel";
import { assistantOf } from "./messengerModel";

const PRESET_EMOJIS = [
  "🤖",
  "🦊",
  "🧭",
  "⚡",
  "🛠️",
  "🔭",
  "🎨",
  "🦉",
  "🚀",
  "🐙",
  "🧠",
  "✨",
  "🎯",
  "🐱",
  "🦾",
  "🛡️",
] as const;

type AvatarMode = "bloub" | "emoji" | "image";

export type AssistantSubpage =
  | "profile"
  | "job"
  | "rules"
  | "memory"
  | "workspace"
  | "proactive"
  | "connect"
  | "routine-edit";

type SetDraftField = <Key extends keyof BotAssistant>(key: Key, value: BotAssistant[Key]) => void;

export function ProfileSubpage(props: {
  readonly draft: BotAssistant;
  readonly isNew: boolean;
  readonly set: SetDraftField;
  readonly onError: (message: string) => void;
}) {
  const { draft, isNew, set } = props;
  const look = botLook(draft.id, draft.avatarInk, draft.avatarShape);
  const hasImage = Boolean(draft.avatarImage && draft.avatarImage.trim() !== "");
  const hasEmoji = !hasImage && Boolean(draft.avatarEmoji && draft.avatarEmoji.trim() !== "");
  const [mode, setMode] = useState<AvatarMode>(() =>
    hasImage ? "image" : hasEmoji ? "emoji" : "bloub",
  );
  const currentEyes: BotAvatarEyes = draft.avatarEyes ?? "dots";

  const switchMode = (next: AvatarMode) => {
    setMode(next);
    if (next === "bloub") {
      set("avatarImage", undefined);
      set("avatarEmoji", undefined);
    } else if (next === "emoji") {
      set("avatarImage", undefined);
      if (!draft.avatarEmoji || draft.avatarEmoji.trim() === "") {
        set("avatarEmoji", PRESET_EMOJIS[0]);
      }
    }
  };

  const pickShape = (shape: BotAvatarShape) => {
    setMode("bloub");
    set("avatarImage", undefined);
    set("avatarEmoji", undefined);
    set("avatarShape", shape);
  };

  const pickEyes = (eyes: BotAvatarEyes) => {
    setMode("bloub");
    set("avatarImage", undefined);
    set("avatarEmoji", undefined);
    set("avatarEyes", eyes);
  };

  const pickInk = (ink: string) => {
    if (mode === "image") setMode("bloub");
    set("avatarImage", undefined);
    set("avatarInk", ink);
  };

  const pickEmoji = (emoji: string) => {
    setMode("emoji");
    set("avatarImage", undefined);
    set("avatarEmoji", emoji);
  };

  const randomize = () => {
    const ink = BLOUB_PALETTE[Math.floor(Math.random() * BLOUB_PALETTE.length)] ?? "#9a74f7";
    if (mode === "emoji") {
      const emoji = PRESET_EMOJIS[Math.floor(Math.random() * PRESET_EMOJIS.length)] ?? "🤖";
      set("avatarImage", undefined);
      set("avatarInk", ink);
      set("avatarEmoji", emoji);
      return;
    }
    const shape = BLOUB_VARIANTS[Math.floor(Math.random() * BLOUB_VARIANTS.length)] ?? "blob";
    const eyes = BLOUB_EYES[Math.floor(Math.random() * BLOUB_EYES.length)] ?? "dots";
    setMode("bloub");
    set("avatarImage", undefined);
    set("avatarEmoji", undefined);
    set("avatarShape", shape);
    set("avatarEyes", eyes);
    set("avatarInk", ink);
  };

  const handleUpload = async (file: File | undefined) => {
    if (file === undefined) return;
    try {
      const resized = await resizeAvatarFile(file);
      setMode("image");
      set("avatarEmoji", undefined);
      set("avatarImage", resized);
    } catch (error) {
      props.onError(error instanceof Error ? error.message : "上传头像失败");
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="mx-botset-subtitle">{isNew ? "新建助手" : "外观与身份"}</div>
      <div className="mx-botset-card" style={{ alignItems: "center" }}>
        <BotFace
          seed={draft.id}
          ink={draft.avatarInk}
          shape={draft.avatarShape}
          eyes={draft.avatarEyes}
          emoji={draft.avatarEmoji}
          image={draft.avatarImage}
          size={64}
        />

        <div className="mx-botset-pills" style={{ marginBottom: 2 }}>
          <button
            type="button"
            className="mx-botset-pill"
            data-on={mode === "bloub"}
            onClick={() => switchMode("bloub")}
          >
            图形
          </button>
          <button
            type="button"
            className="mx-botset-pill"
            data-on={mode === "emoji"}
            onClick={() => switchMode("emoji")}
          >
            Emoji
          </button>
          <button
            type="button"
            className="mx-botset-pill"
            data-on={mode === "image"}
            onClick={() => switchMode("image")}
          >
            图片
          </button>
        </div>

        {mode === "bloub" && (
          <>
            <div className="mx-botset-shapes">
              {BLOUB_VARIANTS.map((variant) => (
                <button
                  key={variant}
                  type="button"
                  className="mx-botset-shape"
                  data-on={!hasImage && !hasEmoji && look.variant === variant}
                  onClick={() => pickShape(variant)}
                  aria-label={`头像造型 ${variant}`}
                >
                  <span style={{ color: look.ink, display: "grid", placeItems: "center" }}>
                    <BloubSvg variant={variant} eyes={currentEyes} size={24} />
                  </span>
                </button>
              ))}
            </div>

            <div className="mx-botset-eyes">
              {BLOUB_EYES.map((eyes) => (
                <button
                  key={eyes}
                  type="button"
                  className="mx-botset-eye"
                  data-on={!hasImage && !hasEmoji && currentEyes === eyes}
                  onClick={() => pickEyes(eyes)}
                  aria-label={`头像表情 ${eyes}`}
                >
                  <span style={{ color: look.ink, display: "grid", placeItems: "center" }}>
                    <BloubSvg variant={look.variant} eyes={eyes} size={22} />
                  </span>
                </button>
              ))}
            </div>
          </>
        )}

        {mode === "emoji" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, width: "100%" }}>
            <div className="mx-botset-emojis">
              {PRESET_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className="mx-botset-emoji"
                  data-on={draft.avatarEmoji === emoji}
                  onClick={() => pickEmoji(emoji)}
                  aria-label={`选择表情 ${emoji}`}
                >
                  {emoji}
                </button>
              ))}
            </div>
            <input
              className="h-8 rounded-md border border-border bg-card px-2.5 text-center text-xs"
              value={draft.avatarEmoji ?? ""}
              placeholder="或输入任意 Emoji / 单个字符"
              maxLength={8}
              onChange={(event) => {
                const value = event.target.value;
                set("avatarImage", undefined);
                set("avatarEmoji", value.trim() === "" ? undefined : value);
              }}
            />
          </div>
        )}

        {mode !== "image" && (
          <div className="mx-botset-colors">
            {BLOUB_PALETTE.map((color) => (
              <button
                key={color}
                type="button"
                className="mx-botset-color"
                style={{ background: color }}
                data-on={look.ink.toLowerCase() === color.toLowerCase()}
                onClick={() => pickInk(color)}
                aria-label={`头像颜色 ${color}`}
              />
            ))}
            <label className="mx-botset-color mx-botset-color-custom" aria-label="自定义颜色">
              <input
                type="color"
                value={look.ink.startsWith("#") ? look.ink : "#9a74f7"}
                style={{ opacity: 0, width: "100%", height: "100%", cursor: "pointer" }}
                onChange={(event) => pickInk(event.target.value)}
              />
            </label>
          </div>
        )}

        {mode === "image" && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 8,
              width: "100%",
              padding: "4px 0",
            }}
          >
            <div style={{ display: "flex", gap: 8 }}>
              <label className="mx-head-btn" data-on style={{ cursor: "pointer" }}>
                <UploadIcon style={{ width: 12, height: 12 }} />
                {hasImage ? "更换图片" : "选择本地图片"}
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: "none" }}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    void handleUpload(file);
                  }}
                />
              </label>
              {hasImage && (
                <button type="button" className="mx-head-btn" onClick={() => switchMode("bloub")}>
                  清除图片
                </button>
              )}
            </div>
            <div className="text-2xs text-muted-foreground">
              支持 PNG / JPG / WebP，自动居中裁切为高清圆角头像
            </div>
          </div>
        )}

        {mode !== "image" && (
          <div style={{ display: "flex", width: "100%", justifyContent: "flex-end" }}>
            <button type="button" className="mx-head-btn" onClick={randomize}>
              <ShuffleIcon style={{ width: 12, height: 12 }} />
              随机灵感
            </button>
          </div>
        )}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <label className="text-xs text-muted-foreground">名字</label>
        <input
          className="h-8 rounded-md border border-border bg-background px-2.5 text-sm"
          value={draft.name}
          placeholder="例如：调研员"
          onChange={(event) => set("name", event.target.value)}
        />
      </div>
      {isNew && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <label className="text-xs text-muted-foreground">ID（字母、数字、-、_）</label>
          <input
            className="h-8 rounded-md border border-border bg-background px-2.5 font-mono text-xs"
            value={draft.id}
            onChange={(event) => set("id", event.target.value)}
          />
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <label className="text-xs text-muted-foreground">一句话简介</label>
        <input
          className="h-8 rounded-md border border-border bg-background px-2.5 text-xs"
          value={draft.tagline}
          placeholder="它会做什么"
          onChange={(event) => set("tagline", event.target.value)}
        />
      </div>
    </div>
  );
}

export function JobSubpage(props: { readonly draft: BotAssistant; readonly set: SetDraftField }) {
  const { draft, set } = props;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="mx-botset-subtitle">职责说明</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <label className="text-xs text-muted-foreground">每轮自动注入的系统提示词</label>
        <textarea
          className="min-h-48 rounded-md border border-border bg-background p-2.5 text-xs leading-relaxed"
          value={draft.job}
          placeholder="描述助手的核心职责、风格与交付边界…"
          onChange={(event) => set("job", event.target.value)}
        />
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <label className="text-xs text-muted-foreground">开工前会问（可选）</label>
        <input
          className="h-8 rounded-md border border-border bg-background px-2.5 text-xs"
          value={draft.needs ?? ""}
          placeholder="例如：目标仓库路径和验收标准"
          onChange={(event) => set("needs", event.target.value)}
        />
      </div>
    </div>
  );
}

export function RulesSubpage(props: { readonly draft: BotAssistant; readonly set: SetDraftField }) {
  const { draft, set } = props;
  const [newWay, setNewWay] = useState("");
  const [newRule, setNewRule] = useState("");
  const ways = draft.ways ?? [];
  const rules = draft.rules ?? [];

  const addWay = () => {
    const trimmed = newWay.trim();
    if (trimmed === "" || ways.includes(trimmed)) return;
    set("ways", [...ways, trimmed]);
    setNewWay("");
  };

  const addRule = () => {
    const trimmed = newRule.trim();
    if (trimmed === "" || rules.includes(trimmed)) return;
    set("rules", [...rules, trimmed]);
    setNewRule("");
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="mx-botset-subtitle">做法与规矩</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <label className="text-xs text-muted-foreground">做法（默认工作习惯）</label>
        <div style={{ display: "flex", gap: 6 }}>
          <input
            className="h-8 flex-1 rounded-md border border-border bg-background px-2.5 text-xs"
            value={newWay}
            placeholder="添加一条做法，回车确认…"
            onChange={(event) => setNewWay(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addWay();
              }
            }}
          />
          <button type="button" className="mx-head-btn" onClick={addWay}>
            <PlusIcon style={{ width: 12, height: 12 }} />
          </button>
        </div>
        {ways.map((item) => (
          <div key={item} className="mx-botset-item">
            <span>{item}</span>
            <button
              type="button"
              className="mx-icon-btn"
              style={{ width: 20, height: 20 }}
              aria-label="删除做法"
              onClick={() =>
                set(
                  "ways",
                  ways.filter((candidate) => candidate !== item),
                )
              }
            >
              <XIcon style={{ width: 12, height: 12 }} />
            </button>
          </div>
        ))}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <label className="text-xs text-muted-foreground">
          规矩（聊天中说「以后…」会自动沉淀到这里）
        </label>
        <div style={{ display: "flex", gap: 6 }}>
          <input
            className="h-8 flex-1 rounded-md border border-border bg-background px-2.5 text-xs"
            value={newRule}
            placeholder="添加一条长期规矩，回车确认…"
            onChange={(event) => setNewRule(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addRule();
              }
            }}
          />
          <button type="button" className="mx-head-btn" onClick={addRule}>
            <PlusIcon style={{ width: 12, height: 12 }} />
          </button>
        </div>
        {rules.map((item) => (
          <div key={item} className="mx-botset-item">
            <span>{item}</span>
            <button
              type="button"
              className="mx-icon-btn"
              style={{ width: 20, height: 20 }}
              aria-label="删除规矩"
              onClick={() =>
                set(
                  "rules",
                  rules.filter((candidate) => candidate !== item),
                )
              }
            >
              <XIcon style={{ width: 12, height: 12 }} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

type MemorySectionKey = "lessons" | "background" | "done";

interface ParsedMemorySections {
  readonly lessons: ReadonlyArray<string>;
  readonly background: ReadonlyArray<string>;
  readonly done: ReadonlyArray<string>;
}

function parseMemorySections(raw: string): ParsedMemorySections {
  const done: Array<string> = [];
  const lessons: Array<string> = [];
  const background: Array<string> = [];
  let section: MemorySectionKey | null = null;
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (/^##\s+Done$/i.test(trimmed)) {
      section = "done";
      continue;
    }
    if (/^##\s+Lessons$/i.test(trimmed)) {
      section = "lessons";
      continue;
    }
    if (/^##\s+Background$/i.test(trimmed)) {
      section = "background";
      continue;
    }
    if (section === null) continue;
    const match = /^-\s+(.+)$/.exec(trimmed);
    if (match?.[1] === undefined) continue;
    const text = match[1].trim();
    if (text === "") continue;
    if (section === "done") done.push(text);
    else if (section === "lessons") lessons.push(text);
    else background.push(text);
  }
  return { lessons, background, done };
}

function serializeMemorySections(assistantName: string, sections: ParsedMemorySections): string {
  const lines: Array<string> = [`# ${assistantName} 笔记`];
  const emit = (heading: string, items: ReadonlyArray<string>) => {
    if (items.length === 0) return;
    lines.push("", heading, "");
    for (const item of items) lines.push(`- ${item}`);
  };
  emit("## Done", sections.done);
  emit("## Lessons", sections.lessons);
  emit("## Background", sections.background);
  return `${lines.join("\n")}\n`;
}

const HISTORY_KIND_LABELS: Record<BotMemoryHistoryKind, string> = {
  add: "新增",
  fix: "修改",
  consolidate: "合并",
  tidy: "整理",
  edit: "编辑",
  undo: "撤销",
};

export function MemorySubpage(props: {
  readonly assistantName: string;
  readonly memoryEnabled: boolean;
  readonly savingMemorySetting: boolean;
  readonly tidyingNotes: boolean;
  readonly notesRaw: string;
  readonly savingNotes: boolean;
  readonly memoryHistory: ReadonlyArray<BotMemoryHistoryEntry>;
  readonly undoingHistoryId: string | null;
  readonly onToggleMemory: (next: boolean) => void;
  readonly onTidyNotes: () => void;
  readonly onChange: (next: string) => void;
  readonly onSaveNotes: (rawOverride?: string) => void;
  readonly onUndoHistory: (historyId: string) => void;
}) {
  const [view, setView] = useState<"cards" | "raw" | "history">("cards");
  const [newSection, setNewSection] = useState<"lessons" | "background">("lessons");
  const [newText, setNewText] = useState("");
  const [editingItem, setEditingItem] = useState<{
    readonly section: MemorySectionKey;
    readonly index: number;
    readonly value: string;
  } | null>(null);

  const parsed = parseMemorySections(props.notesRaw);
  const totalCount = parsed.lessons.length + parsed.background.length + parsed.done.length;

  const commitSections = (next: ParsedMemorySections) => {
    const serialized = serializeMemorySections(props.assistantName, next);
    props.onChange(serialized);
    props.onSaveNotes(serialized);
  };

  const addQuickItem = () => {
    const cleaned = newText.trim().replace(/\s+/g, " ");
    if (cleaned === "") return;
    const nowDate = new Date().toISOString().slice(5, 10);
    const line = /^\d{2}-\d{2}\s+/.test(cleaned) ? cleaned : `${nowDate} ${cleaned}`;
    const nextList = [...parsed[newSection], line];
    setNewText("");
    commitSections({ ...parsed, [newSection]: nextList });
  };

  const saveEditedItem = () => {
    if (editingItem === null) return;
    const cleaned = editingItem.value.trim().replace(/\s+/g, " ");
    if (cleaned === "") return;
    const nextList = parsed[editingItem.section].map((item, idx) =>
      idx === editingItem.index ? cleaned : item,
    );
    setEditingItem(null);
    commitSections({ ...parsed, [editingItem.section]: nextList });
  };

  const removeItem = (section: MemorySectionKey, index: number) => {
    const nextList = parsed[section].filter((_, idx) => idx !== index);
    if (editingItem?.section === section && editingItem.index === index) {
      setEditingItem(null);
    }
    commitSections({ ...parsed, [section]: nextList });
  };

  const sections: ReadonlyArray<{
    readonly key: MemorySectionKey;
    readonly title: string;
    readonly items: ReadonlyArray<string>;
  }> = [
    { key: "lessons", title: "Lessons（经验与避坑）", items: parsed.lessons },
    { key: "background", title: "Background（背景与偏好）", items: parsed.background },
    { key: "done", title: "Done（近期做过的事）", items: parsed.done },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div className="mx-botset-subtitle">它记住了什么</div>
      <div className="mx-pro-group">
        <div className="mx-pro-item">
          <div className="mx-botset-pro-row">
            <div className="mx-botset-pro-info">
              <div className="mx-botset-pro-title">开启 Otto 跨会话记忆</div>
              <div className="mx-botset-pro-desc">
                持久化保存 Done / Lessons / Background，跨会话与跨模型共用
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="开启 Otto 跨会话记忆"
              aria-checked={props.memoryEnabled}
              disabled={props.savingMemorySetting}
              className="mx-botset-switch"
              data-on={props.memoryEnabled}
              onClick={() => props.onToggleMemory(!props.memoryEnabled)}
            />
          </div>
        </div>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <div className="text-xs text-muted-foreground">
          {props.memoryEnabled
            ? `经验 ${parsed.lessons.length} · 背景 ${parsed.background.length} · 记录 ${parsed.done.length}`
            : "当前已关闭：不再读取、写入或自动整理（已有内容会保留）"}
        </div>
        <button
          type="button"
          className="mx-head-btn"
          disabled={!props.memoryEnabled || props.notesRaw.trim() === "" || props.tidyingNotes}
          onClick={props.onTidyNotes}
        >
          <PlayIcon style={{ width: 12, height: 12 }} />
          {props.tidyingNotes ? "整理中…" : "立即整理"}
        </button>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <button
          type="button"
          className="mx-head-btn"
          data-on={view === "cards"}
          onClick={() => setView("cards")}
        >
          记忆条目{totalCount > 0 ? ` (${totalCount})` : ""}
        </button>
        <button
          type="button"
          className="mx-head-btn"
          data-on={view === "raw"}
          onClick={() => setView("raw")}
        >
          Markdown 原文
        </button>
        <button
          type="button"
          className="mx-head-btn"
          data-on={view === "history"}
          onClick={() => setView("history")}
        >
          变更历史{props.memoryHistory.length > 0 ? ` (${props.memoryHistory.length})` : ""}
        </button>
      </div>

      {view === "cards" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <select
              aria-label="记忆分类"
              className="h-8 rounded-md border border-border bg-background px-2 text-xs"
              value={newSection}
              onChange={(event) => setNewSection(event.target.value as "lessons" | "background")}
            >
              <option value="lessons">经验</option>
              <option value="background">背景</option>
            </select>
            <input
              type="text"
              className="h-8 flex-1 rounded-md border border-border bg-background px-2.5 text-xs"
              placeholder="快速添加一条偏好、规矩或避坑经验…"
              value={newText}
              onChange={(event) => setNewText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addQuickItem();
                }
              }}
            />
            <button
              type="button"
              className="mx-head-btn"
              data-on
              disabled={props.savingNotes || newText.trim() === ""}
              onClick={addQuickItem}
            >
              <PlusIcon style={{ width: 12, height: 12 }} />
              添加
            </button>
          </div>

          {totalCount === 0 ? (
            <div className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
              暂无记忆条目，可在上方快速添加，或在对话中由助手自动沉淀。
            </div>
          ) : (
            sections.map((sec) =>
              sec.items.length === 0 ? null : (
                <div key={sec.key} className="mx-pro-group">
                  <div
                    className="mx-pro-item text-xs font-medium text-muted-foreground"
                    style={{ paddingBlock: 6 }}
                  >
                    {sec.title} · {sec.items.length}
                  </div>
                  {(() => {
                    const seen = new Map<string, number>();
                    return sec.items.map((item, idx) => {
                      const occ = (seen.get(item) ?? 0) + 1;
                      seen.set(item, occ);
                      const isEditing =
                        editingItem?.section === sec.key && editingItem.index === idx;
                      return (
                        <div
                          key={`${sec.key}-${item}-${occ}`}
                          className="mx-pro-item"
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                            paddingBlock: 6,
                            opacity: props.memoryEnabled ? 1 : 0.6,
                          }}
                        >
                          {isEditing ? (
                            <>
                              <input
                                type="text"
                                className="h-7 flex-1 rounded border border-border bg-background px-2 text-xs"
                                value={editingItem.value}
                                onChange={(event) =>
                                  setEditingItem({ ...editingItem, value: event.target.value })
                                }
                                onKeyDown={(event) => {
                                  if (event.key === "Enter") {
                                    event.preventDefault();
                                    saveEditedItem();
                                  } else if (event.key === "Escape") {
                                    setEditingItem(null);
                                  }
                                }}
                              />
                              <button
                                type="button"
                                className="mx-head-btn"
                                aria-label="保存条目"
                                disabled={props.savingNotes}
                                onClick={saveEditedItem}
                              >
                                <CheckIcon style={{ width: 12, height: 12 }} />
                              </button>
                              <button
                                type="button"
                                className="mx-head-btn"
                                aria-label="取消编辑"
                                onClick={() => setEditingItem(null)}
                              >
                                <XIcon style={{ width: 12, height: 12 }} />
                              </button>
                            </>
                          ) : (
                            <>
                              <span className="flex-1 text-xs leading-relaxed">{item}</span>
                              <button
                                type="button"
                                className="mx-head-btn"
                                aria-label={`编辑 ${sec.key} 第 ${idx + 1} 条`}
                                disabled={props.savingNotes}
                                onClick={() =>
                                  setEditingItem({ section: sec.key, index: idx, value: item })
                                }
                              >
                                <PencilIcon style={{ width: 11, height: 11 }} />
                              </button>
                              <button
                                type="button"
                                className="mx-head-btn"
                                aria-label={`删除 ${sec.key} 第 ${idx + 1} 条`}
                                disabled={props.savingNotes}
                                onClick={() => removeItem(sec.key, idx)}
                              >
                                <Trash2Icon style={{ width: 11, height: 11 }} />
                              </button>
                            </>
                          )}
                        </div>
                      );
                    });
                  })()}
                </div>
              ),
            )
          )}
        </div>
      ) : view === "raw" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <textarea
            className="min-h-64 rounded-md border border-border bg-background p-2.5 font-mono text-xs leading-relaxed"
            style={!props.memoryEnabled ? { opacity: 0.6 } : undefined}
            value={props.notesRaw}
            placeholder="# 笔记&#10;&#10;## Done&#10;&#10;## Lessons&#10;&#10;## Background"
            onChange={(event) => props.onChange(event.target.value)}
          />
          <div>
            <button
              type="button"
              className="mx-head-btn"
              data-on
              disabled={props.savingNotes}
              onClick={() => props.onSaveNotes()}
            >
              <SaveIcon style={{ width: 13, height: 13 }} />
              {props.savingNotes ? "保存中…" : "保存笔记"}
            </button>
          </div>
        </div>
      ) : props.memoryHistory.length === 0 ? (
        <div className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
          暂无记忆变更历史；后续新增、整理或手动编辑都会记录在这里，并支持一键撤销。
        </div>
      ) : (
        <div className="mx-pro-group">
          {props.memoryHistory.map((entry) => {
            const isUndone = entry.undoneAt !== undefined;
            return (
              <div
                key={entry.id}
                className="mx-pro-item"
                style={{ display: "flex", alignItems: "center", gap: 8, paddingBlock: 7 }}
              >
                <div className="flex-1" style={{ minWidth: 0 }}>
                  <div
                    className="text-xs font-medium"
                    style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}
                  >
                    <span className="rounded bg-muted px-1.5 py-0.5 text-3xs">
                      {HISTORY_KIND_LABELS[entry.kind]}
                    </span>
                    <span className="truncate">{entry.summary}</span>
                  </div>
                  <div className="mt-0.5 text-2xs text-muted-foreground">
                    {entry.at.slice(0, 16).replace("T", " ")}
                    {isUndone
                      ? ` · 已于 ${entry.undoneAt!.slice(0, 16).replace("T", " ")} 撤销`
                      : ""}
                  </div>
                </div>
                <button
                  type="button"
                  className="mx-head-btn"
                  disabled={isUndone || props.undoingHistoryId !== null}
                  onClick={() => props.onUndoHistory(entry.id)}
                >
                  <RotateCcwIcon style={{ width: 11, height: 11 }} />
                  {props.undoingHistoryId === entry.id ? "撤销中…" : isUndone ? "已撤销" : "撤销"}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function WorkspaceDispatchSubpage(props: {
  readonly draft: BotAssistant;
  readonly assistants: ReadonlyArray<BotAssistant>;
  readonly space: MxSpace;
  readonly set: SetDraftField;
}) {
  const { draft, assistants, space, set } = props;
  const gt = useGT();
  const others = assistants.filter((candidate) => candidate.id !== draft.id);
  const allowCall = draft.allowCall ?? [];
  const restricted = allowCall.length > 0;
  const concurrency =
    draft.maxConcurrency !== undefined && draft.maxConcurrency > 0 ? draft.maxConcurrency : 0;

  const toggleTarget = (targetId: BotAssistantId) => {
    const exists = allowCall.includes(targetId);
    const next = exists ? allowCall.filter((id) => id !== targetId) : [...allowCall, targetId];
    set("allowCall", next.length > 0 ? next : undefined);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="mx-botset-subtitle">工作目录与调度</div>
      <div className="mx-botset-card">
        <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
          <label className="text-xs text-muted-foreground">工作目录（留空使用独立目录）</label>
          <input
            className="h-8 rounded-md border border-border bg-card px-2.5 font-mono text-xs"
            value={draft.workspaceRoot}
            placeholder="留空自动创建"
            onChange={(event) => set("workspaceRoot", event.target.value)}
          />
        </div>

        <div
          style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}
        >
          <div>
            <div className="text-xs font-medium">{gt`Maximum concurrent tasks`}</div>
            <div className="text-2xs text-muted-foreground">
              {gt`Tasks run in parallel by default. Set a limit to queue extra tasks.`}
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button
              type="button"
              className="mx-head-btn"
              disabled={concurrency <= 0}
              aria-label={gt`Decrease task limit`}
              onClick={() => set("maxConcurrency", concurrency <= 1 ? undefined : concurrency - 1)}
            >
              −
            </button>
            <span className="font-mono text-xs" style={{ minWidth: 28, textAlign: "center" }}>
              {concurrency === 0 ? gt`Unlimited` : concurrency}
            </span>
            <button
              type="button"
              className="mx-head-btn"
              disabled={concurrency >= 8}
              aria-label={gt`Increase task limit`}
              onClick={() => set("maxConcurrency", Math.min(8, concurrency + 1))}
            >
              +
            </button>
          </div>
        </div>

        <div
          style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}
        >
          <div>
            <div className="text-xs font-medium">允许向其他助手派活</div>
            <div className="text-2xs text-muted-foreground">开启后可将子任务调度给其他助手</div>
          </div>
          <button
            type="button"
            className="mx-botset-switch"
            data-on={draft.canDispatch}
            aria-label="允许向其他助手派活"
            onClick={() => set("canDispatch", !draft.canDispatch)}
          />
        </div>
      </div>

      {draft.canDispatch && (
        <div className="mx-botset-card">
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <div className="text-xs font-medium">可调度的助手</div>
            <div style={{ display: "flex", gap: 4 }}>
              <button
                type="button"
                className="mx-head-btn"
                data-on={!restricted || undefined}
                onClick={() => set("allowCall", undefined)}
              >
                全部
              </button>
              {others.length > 0 && (
                <button
                  type="button"
                  className="mx-head-btn"
                  data-on={restricted || undefined}
                  onClick={() => {
                    if (!restricted) {
                      set(
                        "allowCall",
                        others.map((candidate) => candidate.id),
                      );
                    }
                  }}
                >
                  指定
                </button>
              )}
            </div>
          </div>
          {!restricted ? (
            <div className="text-2xs text-muted-foreground">
              当前可调度空间内所有其他助手（{others.length} 位）。切换为「指定」可限定白名单。
            </div>
          ) : others.length === 0 ? (
            <div className="text-2xs text-muted-foreground">暂无其他助手可调度</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              {others.map((candidate) => {
                const selected = allowCall.includes(candidate.id);
                const mx = assistantOf(space, candidate.id);
                return (
                  <button
                    key={candidate.id}
                    type="button"
                    className="mx-botset-target"
                    data-on={selected}
                    onClick={() => toggleTarget(candidate.id)}
                  >
                    <BotFace
                      seed={candidate.id}
                      ink={candidate.avatarInk ?? mx?.ink}
                      shape={candidate.avatarShape ?? mx?.avatarShape}
                      eyes={candidate.avatarEyes ?? mx?.avatarEyes}
                      emoji={candidate.avatarEmoji ?? mx?.avatarEmoji}
                      image={candidate.avatarImage ?? mx?.avatarImage}
                      size={24}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          fontWeight: 500,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {candidate.name}
                      </div>
                      {candidate.tagline && (
                        <div
                          className="text-2xs text-muted-foreground"
                          style={{
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {candidate.tagline}
                        </div>
                      )}
                    </div>
                    {selected && <CheckIcon style={{ width: 14, height: 14, flex: "none" }} />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
