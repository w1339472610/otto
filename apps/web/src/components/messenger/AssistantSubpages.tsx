import type {
  BotAssistant,
  BotAssistantId,
  BotAvatarEyes,
  BotAvatarShape,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, PlusIcon, SaveIcon, ShuffleIcon, UploadIcon, XIcon } from "lucide-react";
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

export function MemorySubpage(props: {
  readonly notesRaw: string;
  readonly savingNotes: boolean;
  readonly onChange: (next: string) => void;
  readonly onSaveNotes: () => void;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div className="mx-botset-subtitle">它记住了什么</div>
      <div className="text-xs text-muted-foreground">
        跨会话持久笔记（Done / Lessons / Background），供助手在后续会话中参考。
      </div>
      <textarea
        className="min-h-64 rounded-md border border-border bg-background p-2.5 font-mono text-xs leading-relaxed"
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
          onClick={props.onSaveNotes}
        >
          <SaveIcon style={{ width: 13, height: 13 }} />
          {props.savingNotes ? "保存中…" : "保存笔记"}
        </button>
      </div>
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
