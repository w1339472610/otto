import type {
  BotAssistant,
  BotAssistantId,
  BotAvatarEyes,
  BotAvatarShape,
  BotMemoryHistoryEntry,
  BotMemoryHistoryKind,
  BotModelSelection,
  ServerProvider,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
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

import { BOT_AVATAR_STYLE_GROUPS, type BotAvatarStyleGroup, styleGroupOf } from "./BotAvatarStyles";
import { BLOUB_EYES, BLOUB_PALETTE, BloubSvg, BotFace, botLook, resizeAvatarFile } from "./Faces";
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

function pickRandom<T>(items: ReadonlyArray<T>, fallback: T): T {
  return items[Math.floor(Math.random() * items.length)] ?? fallback;
}

export type AssistantSubpage =
  | "profile"
  | "job"
  | "rules"
  | "memory"
  | "workspace"
  | "proactive"
  | "connect"
  | "routine-edit";

type SetDraftField = <Key extends keyof BotAssistant>(
  key: Key,
  value: BotAssistant[Key],
  options?: { readonly debounce?: boolean },
) => void;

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
  const [styleGroup, setStyleGroup] = useState<BotAvatarStyleGroup>(() =>
    styleGroupOf(look.variant),
  );
  const activeStyleDef =
    BOT_AVATAR_STYLE_GROUPS.find((group) => group.id === styleGroup) ?? BOT_AVATAR_STYLE_GROUPS[0]!;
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
    setStyleGroup(styleGroupOf(shape));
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

  const pickInk = (ink: string, debounce = false) => {
    if (mode === "image") setMode("bloub");
    const opts = debounce ? { debounce: true } : undefined;
    set("avatarImage", undefined, opts);
    set("avatarInk", ink, opts);
  };

  const pickEmoji = (emoji: string) => {
    setMode("emoji");
    set("avatarImage", undefined);
    set("avatarEmoji", emoji);
  };

  const randomize = () => {
    const ink = pickRandom(BLOUB_PALETTE, "#9a74f7");
    if (mode === "emoji") {
      const emoji = pickRandom(PRESET_EMOJIS, "🤖");
      set("avatarImage", undefined);
      set("avatarInk", ink);
      set("avatarEmoji", emoji);
      return;
    }
    const shape = pickRandom(activeStyleDef.variants, "pop-sq");
    const eyes = pickRandom(BLOUB_EYES, "dots");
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
            <div className="mx-botset-style-tabs" role="tablist" aria-label="头像风格">
              {BOT_AVATAR_STYLE_GROUPS.map((group) => (
                <button
                  key={group.id}
                  type="button"
                  role="tab"
                  aria-selected={styleGroup === group.id}
                  className="mx-botset-style-tab"
                  data-on={styleGroup === group.id}
                  onClick={() => setStyleGroup(group.id)}
                >
                  {group.label}
                </button>
              ))}
            </div>

            <div
              className="mx-botset-shapes"
              data-cols={activeStyleDef.variants.length === 6 ? "6" : "5"}
            >
              {activeStyleDef.variants.map((variant) => (
                <button
                  key={variant}
                  type="button"
                  className="mx-botset-shape"
                  data-on={!hasImage && !hasEmoji && look.variant === variant}
                  onClick={() => pickShape(variant)}
                  aria-label={`头像造型 ${variant}`}
                >
                  <span style={{ color: look.ink, display: "grid", placeItems: "center" }}>
                    <BloubSvg variant={variant} eyes={currentEyes} ink={look.ink} size={26} />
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
                    <BloubSvg variant={look.variant} eyes={eyes} ink={look.ink} size={22} />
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
                set("avatarImage", undefined, { debounce: true });
                set("avatarEmoji", value.trim() === "" ? undefined : value, { debounce: true });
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
                onChange={(event) => pickInk(event.target.value, true)}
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
          onChange={(event) => set("name", event.target.value, { debounce: true })}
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
          onChange={(event) => set("tagline", event.target.value, { debounce: true })}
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
          onChange={(event) => set("job", event.target.value, { debounce: true })}
        />
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <label className="text-xs text-muted-foreground">开工前会问（可选）</label>
        <input
          className="h-8 rounded-md border border-border bg-background px-2.5 text-xs"
          value={draft.needs ?? ""}
          placeholder="例如：目标仓库路径和验收标准"
          onChange={(event) => set("needs", event.target.value, { debounce: true })}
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

type MemoryFactKind = "rule" | "prefers" | "decided" | "lesson" | "fact";

interface MemoryFact {
  readonly line: number;
  readonly text: string;
}

const MEMORY_FACT_LINE = /^\s*[-*]\s+(.+?)\s*$/;

function parseMemoryFacts(raw: string): ReadonlyArray<MemoryFact> {
  return raw.split(/\r?\n/).flatMap((line, index) => {
    const text = MEMORY_FACT_LINE.exec(line)?.[1]?.trim();
    return text ? [{ line: index, text }] : [];
  });
}

function serializeMemoryFacts(facts: ReadonlyArray<MemoryFact>): string {
  const lines = ["# Memory", "", "One line per fact, newest first."];
  if (facts.length > 0) lines.push("", ...facts.map((fact) => `- ${fact.text}`));
  return `${lines.join("\n")}\n`;
}

const HISTORY_KIND_LABELS: Record<BotMemoryHistoryKind, string> = {
  add: "新增",
  forget: "移除",
  tidy: "整理",
  edit: "编辑",
  undo: "撤销",
};

const FOLLOW_BACKGROUND_MODEL = "__background__";

function formatModelLabel(
  selection: BotModelSelection | null,
  providers: ReadonlyArray<ServerProvider>,
): string | null {
  if (selection === null) return null;
  const provider = providers.find((candidate) => candidate.instanceId === selection.instanceId);
  const providerLabel = provider?.displayName ?? selection.instanceId;
  const modelLabel =
    provider?.models.find((candidate) => candidate.slug === selection.model)?.name ??
    selection.model;
  return `${providerLabel} · ${modelLabel}`;
}

export function MemorySubpage(props: {
  readonly memoryEnabled: boolean;
  readonly savingMemorySetting: boolean;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly memoryTidyModel: BotModelSelection | null;
  readonly inheritedBackgroundModel: BotModelSelection | null;
  readonly savingMemoryTidyModel: boolean;
  readonly tidyingNotes: boolean;
  readonly notesRaw: string;
  readonly savingNotes: boolean;
  readonly memoryHistory: ReadonlyArray<BotMemoryHistoryEntry>;
  readonly undoingHistoryId: string | null;
  readonly onToggleMemory: (next: boolean) => void;
  readonly onChangeMemoryTidyModel: (next: BotModelSelection | null) => void;
  readonly onTidyNotes: () => void;
  readonly onChange: (next: string) => void;
  readonly onSaveNotes: (rawOverride?: string) => void;
  readonly onUndoHistory: (historyId: string) => void;
}) {
  const [view, setView] = useState<"cards" | "raw" | "history">("cards");
  const [newKind, setNewKind] = useState<MemoryFactKind>("lesson");
  const [newText, setNewText] = useState("");
  const [editingItem, setEditingItem] = useState<{
    readonly line: number;
    readonly value: string;
  } | null>(null);

  const memoryFacts = parseMemoryFacts(props.notesRaw);
  const totalCount = memoryFacts.length;
  const usableProviders = props.providers.filter(
    (provider) => provider.enabled && provider.installed,
  );
  const tidySelection = props.memoryTidyModel;
  const tidyProvider =
    tidySelection === null
      ? undefined
      : usableProviders.find((provider) => provider.instanceId === tidySelection.instanceId);
  const inheritedBackgroundLabel = formatModelLabel(
    props.inheritedBackgroundModel,
    props.providers,
  );

  const commitFacts = (next: ReadonlyArray<MemoryFact>) => {
    const serialized = serializeMemoryFacts(next);
    props.onChange(serialized);
    props.onSaveNotes(serialized);
  };

  const addQuickItem = () => {
    const cleaned = newText.trim().replace(/\s+/g, " ");
    if (cleaned === "") return;
    const nowDate = new Date().toISOString().slice(0, 10);
    const kind = newKind.slice(0, 1).toUpperCase() + newKind.slice(1);
    const text = /^\d{4}-\d{2}-\d{2}/.test(cleaned) ? cleaned : `${nowDate} ${kind}: ${cleaned}`;
    const next = [...memoryFacts, { line: Number.MAX_SAFE_INTEGER, text }];
    setNewText("");
    commitFacts(next);
  };

  const saveEditedItem = () => {
    if (editingItem === null) return;
    const cleaned = editingItem.value.trim().replace(/\s+/g, " ");
    if (cleaned === "") return;
    const next = memoryFacts.map((fact) =>
      fact.line === editingItem.line ? { ...fact, text: cleaned } : fact,
    );
    setEditingItem(null);
    commitFacts(next);
  };

  const removeItem = (line: number) => {
    const next = memoryFacts.filter((fact) => fact.line !== line);
    if (editingItem?.line === line) {
      setEditingItem(null);
    }
    commitFacts(next);
  };

  return (
    <div className="mx-mem-page">
      <div className="mx-botset-subtitle">它记住了什么</div>
      <div className="mx-pro-group">
        <div className="mx-pro-item">
          <div className="mx-botset-pro-row">
            <div className="mx-botset-pro-info">
              <div className="mx-botset-pro-title">开启 Trima 跨会话记忆</div>
              <div className="mx-botset-pro-desc">以一行一条事实持久化保存，跨会话与跨模型共用</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="开启 Trima 跨会话记忆"
              aria-checked={props.memoryEnabled}
              disabled={props.savingMemorySetting}
              className="mx-botset-switch"
              data-on={props.memoryEnabled}
              onClick={() => props.onToggleMemory(!props.memoryEnabled)}
            />
          </div>
        </div>

        <div className="mx-pro-item">
          <div className="mx-botset-pro-row">
            <div className="mx-botset-pro-info">
              <div className="mx-botset-pro-title">整理模型</div>
              <div className="mx-botset-pro-desc">
                {tidySelection !== null
                  ? "已为该助手单独指定整理模型"
                  : inheritedBackgroundLabel !== null
                    ? `未单独配置，跟随后台模型（${inheritedBackgroundLabel}）`
                    : "未单独配置，跟随后台模型或助手默认模型"}
              </div>
            </div>
            <select
              aria-label="整理模型提供商"
              className="mx-pro-ctrl"
              disabled={props.savingMemoryTidyModel}
              value={tidySelection?.instanceId ?? FOLLOW_BACKGROUND_MODEL}
              onChange={(event) => {
                const value = event.target.value;
                if (value === FOLLOW_BACKGROUND_MODEL) {
                  props.onChangeMemoryTidyModel(null);
                  return;
                }
                const nextProvider = usableProviders.find((p) => p.instanceId === value);
                const defaultModel =
                  nextProvider?.models.find((m) => m.isDefault)?.slug ??
                  nextProvider?.models[0]?.slug ??
                  "";
                if (defaultModel !== "") {
                  props.onChangeMemoryTidyModel({ instanceId: value, model: defaultModel });
                }
              }}
            >
              <option value={FOLLOW_BACKGROUND_MODEL}>跟随后台模型</option>
              {usableProviders.map((candidate) => (
                <option key={candidate.instanceId} value={candidate.instanceId}>
                  {candidate.displayName ?? candidate.instanceId}
                </option>
              ))}
            </select>
          </div>
          {tidyProvider !== undefined && tidySelection !== null && (
            <div className="mx-pro-subbar">
              <span className="mx-pro-subbar-label">具体模型</span>
              <select
                aria-label="整理具体模型"
                className="mx-pro-ctrl"
                disabled={props.savingMemoryTidyModel}
                value={tidySelection.model}
                onChange={(event) =>
                  props.onChangeMemoryTidyModel({
                    instanceId: tidySelection.instanceId,
                    model: event.target.value,
                  })
                }
              >
                {tidyProvider.models.map((model) => (
                  <option key={model.slug} value={model.slug}>
                    {model.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="mx-pro-item mx-mem-status-bar">
          <div className="mx-mem-status-text" data-enabled={props.memoryEnabled || undefined}>
            {props.memoryEnabled
              ? `事实 ${memoryFacts.length} 条`
              : "当前已关闭：不再读取、写入或自动整理（已有内容会保留）"}
          </div>
          <button
            type="button"
            className="mx-mem-btn"
            disabled={!props.memoryEnabled || props.notesRaw.trim() === "" || props.tidyingNotes}
            onClick={props.onTidyNotes}
          >
            <PlayIcon className="mx-mem-btn-ic" />
            <span>{props.tidyingNotes ? "整理中…" : "立即整理"}</span>
          </button>
        </div>
      </div>

      <div className="mx-mem-tabs" role="group" aria-label="记忆视图">
        <button
          type="button"
          className="mx-mem-tab"
          data-on={view === "cards"}
          onClick={() => setView("cards")}
        >
          <span>记忆条目</span>
          {totalCount > 0 && <span className="mx-mem-tab-count">({totalCount})</span>}
        </button>
        <button
          type="button"
          className="mx-mem-tab"
          data-on={view === "raw"}
          onClick={() => setView("raw")}
        >
          <span>Markdown 原文</span>
        </button>
        <button
          type="button"
          className="mx-mem-tab"
          data-on={view === "history"}
          onClick={() => setView("history")}
        >
          <span>变更历史</span>
          {props.memoryHistory.length > 0 && (
            <span className="mx-mem-tab-count">({props.memoryHistory.length})</span>
          )}
        </button>
      </div>

      {view === "cards" ? (
        <div className="mx-mem-section">
          <div className="mx-mem-composer">
            <input
              type="text"
              className="mx-mem-composer-input"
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
            <div className="mx-mem-composer-foot">
              <div className="mx-mem-kind-wrap">
                <select
                  aria-label="记忆分类"
                  className="mx-mem-kind-select"
                  value={newKind}
                  onChange={(event) => setNewKind(event.target.value as MemoryFactKind)}
                >
                  <option value="rule">规矩</option>
                  <option value="prefers">偏好</option>
                  <option value="decided">拍板</option>
                  <option value="lesson">经验</option>
                  <option value="fact">事实</option>
                </select>
                <ChevronDownIcon className="mx-mem-kind-chev" aria-hidden="true" />
              </div>
              <button
                type="button"
                className="mx-mem-btn mx-mem-btn-primary"
                disabled={props.savingNotes || newText.trim() === ""}
                onClick={addQuickItem}
              >
                <PlusIcon className="mx-mem-btn-ic" />
                <span>添加</span>
              </button>
            </div>
          </div>

          {totalCount === 0 ? (
            <div className="mx-mem-empty">
              暂无记忆条目，可在上方快速添加，或在对话中由助手自动沉淀。
            </div>
          ) : (
            <div
              className="mx-pro-group mx-mem-list"
              data-disabled={!props.memoryEnabled || undefined}
            >
              {memoryFacts.map((fact, index) => {
                const isEditing = editingItem?.line === fact.line;
                return (
                  <div key={`${fact.line}-${fact.text}`} className="mx-mem-row">
                    {isEditing ? (
                      <div className="mx-mem-edit-row">
                        <input
                          type="text"
                          className="mx-mem-edit-input"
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
                        <div className="mx-mem-row-actions">
                          <button
                            type="button"
                            className="mx-mem-icon-btn mx-mem-icon-btn-primary"
                            aria-label="保存条目"
                            disabled={props.savingNotes}
                            onClick={saveEditedItem}
                          >
                            <CheckIcon />
                          </button>
                          <button
                            type="button"
                            className="mx-mem-icon-btn"
                            aria-label="取消编辑"
                            onClick={() => setEditingItem(null)}
                          >
                            <XIcon />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <span className="mx-mem-fact-text">{fact.text}</span>
                        <div className="mx-mem-row-actions">
                          <button
                            type="button"
                            className="mx-mem-icon-btn"
                            aria-label={`编辑第 ${index + 1} 条`}
                            disabled={props.savingNotes}
                            onClick={() => setEditingItem({ line: fact.line, value: fact.text })}
                          >
                            <PencilIcon />
                          </button>
                          <button
                            type="button"
                            className="mx-mem-icon-btn mx-mem-icon-btn-danger"
                            aria-label={`删除第 ${index + 1} 条`}
                            disabled={props.savingNotes}
                            onClick={() => removeItem(fact.line)}
                          >
                            <Trash2Icon />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : view === "raw" ? (
        <div className="mx-mem-raw">
          <textarea
            className="mx-mem-textarea"
            data-disabled={!props.memoryEnabled || undefined}
            value={props.notesRaw}
            placeholder="# Memory&#10;&#10;One line per fact, newest first.&#10;&#10;- 2026-12-13 Lesson: ..."
            onChange={(event) => props.onChange(event.target.value)}
          />
          <div className="mx-mem-raw-foot">
            <button
              type="button"
              className="mx-mem-btn mx-mem-btn-primary mx-mem-save-btn"
              disabled={props.savingNotes}
              onClick={() => props.onSaveNotes()}
            >
              <SaveIcon className="mx-mem-btn-ic" />
              <span>{props.savingNotes ? "保存中…" : "保存笔记"}</span>
            </button>
          </div>
        </div>
      ) : props.memoryHistory.length === 0 ? (
        <div className="mx-mem-empty">
          暂无记忆变更历史；后续新增、整理或手动编辑都会记录在这里，并支持一键撤销。
        </div>
      ) : (
        <div className="mx-pro-group mx-mem-list">
          {props.memoryHistory.map((entry) => {
            const isUndone = entry.undoneAt !== undefined;
            return (
              <div key={entry.id} className="mx-mem-history-row">
                <div className="mx-mem-history-main">
                  <div className="mx-mem-history-head">
                    <span className="mx-mem-badge" data-kind={entry.kind}>
                      {HISTORY_KIND_LABELS[entry.kind]}
                    </span>
                    <span className="mx-mem-history-summary">{entry.summary}</span>
                  </div>
                  <div className="mx-mem-history-time">
                    {entry.at.slice(0, 16).replace("T", " ")}
                    {isUndone
                      ? ` · 已于 ${entry.undoneAt!.slice(0, 16).replace("T", " ")} 撤销`
                      : ""}
                  </div>
                </div>
                <button
                  type="button"
                  className="mx-mem-btn"
                  disabled={isUndone || props.undoingHistoryId !== null}
                  onClick={() => props.onUndoHistory(entry.id)}
                >
                  <RotateCcwIcon className="mx-mem-btn-ic" />
                  <span>
                    {props.undoingHistoryId === entry.id ? "撤销中…" : isUndone ? "已撤销" : "撤销"}
                  </span>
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
            onChange={(event) => set("workspaceRoot", event.target.value, { debounce: true })}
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
