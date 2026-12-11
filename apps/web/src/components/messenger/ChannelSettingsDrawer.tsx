import type {
  BotChannelAvatar,
  BotChannelSummaryConfig,
  BotChannelSummaryFrequency,
  ServerProvider,
} from "@t3tools/contracts";
import {
  CheckIcon,
  ChevronLeftIcon,
  MinusIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  SaveIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { DeleteChannelDialog } from "./DeleteChannelDialog";

import {
  AssistantFace,
  BLOUB_PALETTE,
  defaultChannelInk,
  isLobbyRoom,
  resizeAvatarFile,
  RoomFace,
} from "./Faces";
import { ME, type MxRoom, type MxSpace } from "./messengerModel";

type ChannelAvatarMode = BotChannelAvatar["kind"];

const CHANNEL_PRESET_EMOJIS = [
  "💬",
  "🚀",
  "📌",
  "💡",
  "🛠️",
  "📢",
  "🎯",
  "🔥",
  "✨",
  "📁",
  "🎨",
  "📊",
  "🧪",
  "🌱",
  "🏠",
  "🎉",
] as const;

const SUMMARY_FREQUENCY_OPTIONS: ReadonlyArray<{
  readonly value: BotChannelSummaryFrequency;
  readonly label: string;
  readonly desc: string;
}> = [
  { value: "frequent", label: "频繁", desc: "新增 6 条消息且空闲 10 分钟后自动更新" },
  { value: "normal", label: "默认", desc: "新增 12 条消息且空闲 30 分钟后自动更新" },
  { value: "relaxed", label: "宽松", desc: "新增 25 条消息且空闲 2 小时后自动更新" },
  { value: "off", label: "仅手动", desc: "关闭自动总结，仅在点击「立即总结」时更新" },
];

const FOLLOW_DEFAULT_MODEL = "__default__";

export interface ChannelUpdatePatch {
  readonly name?: string;
  readonly avatar?: BotChannelAvatar | null;
  readonly autoReplyAssistantId?: string | null;
  readonly autoFollowUp?: boolean;
  readonly summaryConfig?: BotChannelSummaryConfig | null;
}

function ChannelProfileEditor(props: {
  readonly space: MxSpace;
  readonly room: MxRoom;
  readonly memberCount: number;
  readonly onSave: (patch: ChannelUpdatePatch) => void;
}) {
  const { space, room, memberCount } = props;
  const initialMode: ChannelAvatarMode =
    room.avatar?.kind ?? (isLobbyRoom(room) ? "cluster" : "text");
  const fallbackInk = defaultChannelInk(room);

  const [draftName, setDraftName] = useState(room.title);
  const [mode, setMode] = useState<ChannelAvatarMode>(initialMode);
  const [textValue, setTextValue] = useState(
    room.avatar?.kind === "text" ? (room.avatar.text ?? "") : "",
  );
  const [emojiValue, setEmojiValue] = useState(
    room.avatar?.kind === "emoji" ? room.avatar.emoji : "",
  );
  const [inkValue, setInkValue] = useState(
    room.avatar?.kind === "text" || room.avatar?.kind === "emoji" ? (room.avatar.ink ?? "") : "",
  );
  const [imageValue, setImageValue] = useState(
    room.avatar?.kind === "image" ? room.avatar.image : "",
  );
  const [avatarTouched, setAvatarTouched] = useState(false);
  const [resetToDefault, setResetToDefault] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const switchMode = (next: ChannelAvatarMode) => {
    setMode(next);
    setResetToDefault(false);
    setAvatarTouched(true);
    setUploadError(null);
    if (next === "emoji" && emojiValue.trim() === "") {
      setEmojiValue(CHANNEL_PRESET_EMOJIS[0]);
    }
  };

  const handleUpload = async (file: File | undefined) => {
    if (file === undefined) return;
    setUploadError(null);
    try {
      const resized = await resizeAvatarFile(file);
      setMode("image");
      setImageValue(resized);
      setResetToDefault(false);
      setAvatarTouched(true);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "上传头像失败");
    }
  };

  const draftAvatar: BotChannelAvatar | null | undefined = (() => {
    if (resetToDefault) return null;
    if (mode === "cluster") return { kind: "cluster" };
    if (mode === "text") {
      const trimmedText = textValue.trim();
      const trimmedInk = inkValue.trim();
      return {
        kind: "text",
        ...(trimmedText !== "" ? { text: [...trimmedText].slice(0, 2).join("") } : {}),
        ...(trimmedInk !== "" ? { ink: trimmedInk } : {}),
      };
    }
    if (mode === "emoji") {
      const trimmedEmoji = emojiValue.trim();
      if (trimmedEmoji === "") return undefined;
      const trimmedInk = inkValue.trim();
      return {
        kind: "emoji",
        emoji: trimmedEmoji,
        ...(trimmedInk !== "" ? { ink: trimmedInk } : {}),
      };
    }
    const trimmedImage = imageValue.trim();
    return trimmedImage !== "" ? { kind: "image", image: trimmedImage } : undefined;
  })();

  const trimmedName = draftName.trim();
  const nameChanged = trimmedName !== room.title;
  const avatarValid =
    resetToDefault ||
    (mode === "emoji"
      ? emojiValue.trim() !== ""
      : mode === "image"
        ? imageValue.trim() !== ""
        : true);
  const hasChanges = nameChanged || avatarTouched;
  const canSave = trimmedName !== "" && avatarValid && hasChanges;

  const previewRoom: MxRoom = {
    ...room,
    title: trimmedName || room.title,
    avatar: avatarTouched ? (draftAvatar === null ? undefined : draftAvatar) : room.avatar,
  };

  const activeInk = inkValue.trim() || fallbackInk;
  const hasImage = imageValue.trim() !== "";

  const submit = () => {
    if (!canSave) return;
    const patch: ChannelUpdatePatch = {
      ...(nameChanged ? { name: trimmedName } : {}),
      ...(avatarTouched ? { avatar: draftAvatar ?? null } : {}),
    };
    props.onSave(patch);
  };

  return (
    <>
      <div className="mx-botset-scroll">
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="mx-botset-subtitle">频道外观与名称</div>
          <div className="mx-botset-card" style={{ alignItems: "center" }}>
            <RoomFace size={64} room={previewRoom} assistants={space.assistants} />

            <div className="mx-botset-pills" style={{ marginBottom: 2 }}>
              <button
                type="button"
                className="mx-botset-pill"
                data-on={!resetToDefault && mode === "cluster"}
                onClick={() => switchMode("cluster")}
              >
                助手
              </button>
              <button
                type="button"
                className="mx-botset-pill"
                data-on={!resetToDefault && mode === "text"}
                onClick={() => switchMode("text")}
              >
                文字
              </button>
              <button
                type="button"
                className="mx-botset-pill"
                data-on={!resetToDefault && mode === "emoji"}
                onClick={() => switchMode("emoji")}
              >
                Emoji
              </button>
              <button
                type="button"
                className="mx-botset-pill"
                data-on={!resetToDefault && mode === "image"}
                onClick={() => switchMode("image")}
              >
                图片
              </button>
            </div>

            {mode === "cluster" && (
              <div className="mx-chset-empty" style={{ width: "100%" }}>
                {memberCount > 0
                  ? "显示频道内助手的头像组合（最多 4 位），随成员变化自动更新"
                  : "当前频道还没有助手，加入助手后将自动显示头像组合"}
              </div>
            )}

            {mode === "text" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8, width: "100%" }}>
                <input
                  className="h-8 rounded-md border border-border bg-card px-2.5 text-center text-xs"
                  aria-label="头像文字"
                  value={textValue}
                  placeholder="留空默认取频道名首字（最多 2 字）"
                  maxLength={4}
                  onChange={(event) => {
                    setTextValue(event.target.value);
                    setResetToDefault(false);
                    setAvatarTouched(true);
                  }}
                />
              </div>
            )}

            {mode === "emoji" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8, width: "100%" }}>
                <div className="mx-botset-emojis">
                  {CHANNEL_PRESET_EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      className="mx-botset-emoji"
                      data-on={emojiValue === emoji}
                      onClick={() => {
                        setEmojiValue(emoji);
                        setResetToDefault(false);
                        setAvatarTouched(true);
                      }}
                      aria-label={`选择表情 ${emoji}`}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
                <input
                  className="h-8 rounded-md border border-border bg-card px-2.5 text-center text-xs"
                  aria-label="自定义表情"
                  value={emojiValue}
                  placeholder="或输入任意 Emoji"
                  maxLength={8}
                  onChange={(event) => {
                    setEmojiValue(event.target.value);
                    setResetToDefault(false);
                    setAvatarTouched(true);
                  }}
                />
              </div>
            )}

            {(mode === "text" || mode === "emoji") && (
              <div className="mx-botset-colors">
                {BLOUB_PALETTE.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className="mx-botset-color"
                    style={{ background: color }}
                    data-on={activeInk.toLowerCase() === color.toLowerCase()}
                    onClick={() => {
                      setInkValue(color);
                      setResetToDefault(false);
                      setAvatarTouched(true);
                    }}
                    aria-label={`头像颜色 ${color}`}
                  />
                ))}
                <label className="mx-botset-color mx-botset-color-custom" aria-label="自定义颜色">
                  <input
                    type="color"
                    value={activeInk.startsWith("#") ? activeInk : "#9a74f7"}
                    style={{ opacity: 0, width: "100%", height: "100%", cursor: "pointer" }}
                    onChange={(event) => {
                      setInkValue(event.target.value);
                      setResetToDefault(false);
                      setAvatarTouched(true);
                    }}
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
                        void handleUpload(event.target.files?.[0]);
                        event.target.value = "";
                      }}
                    />
                  </label>
                  {hasImage && (
                    <button
                      type="button"
                      className="mx-head-btn"
                      onClick={() => {
                        setImageValue("");
                        setAvatarTouched(true);
                      }}
                    >
                      <XIcon style={{ width: 12, height: 12 }} />
                      清除图片
                    </button>
                  )}
                </div>
                <div style={{ fontSize: 11, color: "var(--mx-fg-5)", textAlign: "center" }}>
                  自动居中裁剪为正方形并压缩（支持 PNG / JPG / WebP）
                </div>
                {uploadError !== null && (
                  <div style={{ fontSize: 11.5, color: "#e5484d", textAlign: "center" }}>
                    {uploadError}
                  </div>
                )}
              </div>
            )}

            {(room.avatar !== undefined || avatarTouched) && !resetToDefault && (
              <button
                type="button"
                className="mx-botset-mini-btn"
                onClick={() => {
                  setResetToDefault(true);
                  setAvatarTouched(true);
                  setMode(isLobbyRoom(room) ? "cluster" : "text");
                  setTextValue("");
                  setInkValue("");
                  setImageValue("");
                  setUploadError(null);
                }}
              >
                <RotateCcwIcon style={{ width: 11, height: 11 }} />
                <span>恢复默认头像</span>
              </button>
            )}
          </div>

          <div className="mx-botset-card">
            <label
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 6,
                width: "100%",
                fontSize: 12,
                color: "var(--mx-fg-4)",
              }}
            >
              <span>频道名称</span>
              <input
                className="h-8 rounded-md border border-border bg-card px-2.5 text-sm text-foreground"
                aria-label="频道名称"
                value={draftName}
                placeholder="输入频道名称"
                onChange={(event) => setDraftName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    submit();
                  }
                }}
              />
            </label>
          </div>
        </div>
      </div>

      <div className="mx-botset-foot">
        <span style={{ fontSize: 11.5, color: "var(--mx-fg-5)" }}>
          {resetToDefault ? "保存后将恢复默认头像" : "保存后立即同步到频道列表"}
        </span>
        <button
          type="button"
          className="mx-ch-btn mx-ch-btn-primary"
          disabled={!canSave}
          onClick={submit}
          style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
        >
          <SaveIcon style={{ width: 12, height: 12 }} />
          <span>保存</span>
        </button>
      </div>
    </>
  );
}

export function ChannelSettingsDrawer(props: {
  readonly space: MxSpace;
  readonly room: MxRoom;
  readonly providers?: ReadonlyArray<ServerProvider> | undefined;
  readonly onUpdateMembers: (roomId: string, memberIds: ReadonlyArray<string>) => void;
  readonly onUpdateChannel?: (roomId: string, patch: ChannelUpdatePatch) => void;
  readonly onDeleteChannel?: (roomId: string) => void;
  readonly onClose: () => void;
}) {
  const { space, room } = props;
  const [editingRoomId, setEditingRoomId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const editingProfile = editingRoomId === room.id;
  const canDelete =
    room.kind === "channel" && !isLobbyRoom(room) && props.onDeleteChannel !== undefined;

  const memberIdSet = new Set(room.members.filter((id) => id !== ME));
  const inChannel = space.assistants.filter((assistant) => memberIdSet.has(assistant.id));
  const notInChannel = space.assistants.filter((assistant) => !memberIdSet.has(assistant.id));
  const autoReplyAssistant =
    room.autoReplyAssistantId !== undefined
      ? inChannel.find((assistant) => assistant.id === room.autoReplyAssistantId)
      : undefined;
  const autoReplyEnabled = autoReplyAssistant !== undefined;
  const autoFollowUpEnabled = room.autoFollowUp !== false;
  const summaryFrequency: BotChannelSummaryFrequency = room.summaryConfig?.frequency ?? "normal";
  const summaryFrequencyOption =
    SUMMARY_FREQUENCY_OPTIONS.find((option) => option.value === summaryFrequency) ??
    SUMMARY_FREQUENCY_OPTIONS[1]!;
  const summaryModel = room.summaryConfig?.modelSelection ?? null;
  const usableProviders = (props.providers ?? []).filter((p) => p.enabled && p.installed);
  const summaryProvider =
    summaryModel === null
      ? undefined
      : usableProviders.find((candidate) => candidate.instanceId === summaryModel.instanceId);

  const updateSummaryFrequency = (next: BotChannelSummaryFrequency) => {
    if (props.onUpdateChannel === undefined || next === summaryFrequency) return;
    props.onUpdateChannel(room.id, { summaryConfig: { frequency: next } });
  };

  const updateSummaryProvider = (instanceId: string) => {
    if (props.onUpdateChannel === undefined) return;
    if (instanceId === FOLLOW_DEFAULT_MODEL) {
      props.onUpdateChannel(room.id, { summaryConfig: { modelSelection: null } });
      return;
    }
    const nextProvider = usableProviders.find((candidate) => candidate.instanceId === instanceId);
    const defaultModel =
      nextProvider?.models.find((model) => model.isDefault)?.slug ??
      nextProvider?.models[0]?.slug ??
      "";
    if (defaultModel === "") return;
    props.onUpdateChannel(room.id, {
      summaryConfig: { modelSelection: { instanceId, model: defaultModel } },
    });
  };

  const updateSummaryModel = (model: string) => {
    if (props.onUpdateChannel === undefined || summaryModel === null) return;
    props.onUpdateChannel(room.id, {
      summaryConfig: { modelSelection: { instanceId: summaryModel.instanceId, model } },
    });
  };

  const toggleAutoFollowUp = () => {
    if (props.onUpdateChannel === undefined) return;
    props.onUpdateChannel(room.id, { autoFollowUp: !autoFollowUpEnabled });
  };

  const toggleAutoReply = () => {
    if (props.onUpdateChannel === undefined) return;
    if (autoReplyEnabled) {
      props.onUpdateChannel(room.id, { autoReplyAssistantId: null });
      return;
    }
    const candidate = inChannel.find((assistant) => assistant.canDispatch) ?? inChannel[0];
    if (candidate === undefined) return;
    props.onUpdateChannel(room.id, { autoReplyAssistantId: candidate.id });
  };

  const selectAutoReplyAssistant = (assistantId: string) => {
    if (props.onUpdateChannel === undefined || assistantId === autoReplyAssistant?.id) return;
    props.onUpdateChannel(room.id, { autoReplyAssistantId: assistantId });
  };

  const addAssistant = (assistantId: string) => {
    const next = [...inChannel.map((assistant) => assistant.id), assistantId];
    props.onUpdateMembers(room.id, next);
  };

  const removeAssistant = (assistantId: string) => {
    const next = inChannel.map((assistant) => assistant.id).filter((id) => id !== assistantId);
    props.onUpdateMembers(room.id, next);
  };

  return (
    <aside className="mx-drawer" data-kind="tasks" aria-label="频道设置">
      <div className="mx-botset-top">
        {editingProfile ? (
          <button type="button" className="mx-botset-back" onClick={() => setEditingRoomId(null)}>
            <ChevronLeftIcon style={{ width: 14, height: 14 }} />
            <span>频道设置</span>
          </button>
        ) : (
          <div className="mx-botset-title-wrap">
            <button
              type="button"
              className="mx-icon-btn mx-mobile-only-btn mx-mobile-back-btn"
              aria-label="返回"
              onClick={props.onClose}
            >
              <ChevronLeftIcon />
            </button>
            <span style={{ fontSize: 14, fontWeight: 600 }}>频道设置</span>
          </div>
        )}
        <div className="mx-botset-circles">
          <button
            type="button"
            className="mx-botset-circle"
            aria-label="关闭面板"
            data-tip="关闭"
            onClick={props.onClose}
          >
            <XIcon />
          </button>
        </div>
      </div>

      {editingProfile ? (
        <ChannelProfileEditor
          key={room.id}
          space={space}
          room={room}
          memberCount={inChannel.length}
          onSave={(patch) => {
            props.onUpdateChannel?.(room.id, patch);
            setEditingRoomId(null);
          }}
        />
      ) : (
        <div className="mx-botset-scroll">
          <div className="mx-botset-hero">
            {props.onUpdateChannel !== undefined ? (
              <button
                type="button"
                className="mx-botset-avbtn"
                aria-label="更换头像与名称"
                data-tip="点击编辑头像与名称"
                onClick={() => setEditingRoomId(room.id)}
              >
                <RoomFace size={58} room={room} assistants={space.assistants} />
                <span className="mx-botset-avdot">
                  <PencilIcon />
                </span>
              </button>
            ) : (
              <RoomFace size={52} room={room} assistants={space.assistants} />
            )}
            <div className="mx-botset-name">{room.title}</div>
            <div className="mx-botset-tag">{inChannel.length} 个助手在频道中</div>
          </div>

          <div className="mx-chset-section">
            <div className="mx-chset-section-head">
              <span>主动应答</span>
            </div>
            <div className="mx-chset-auto-card">
              <div className="mx-botset-pro-row">
                <div className="mx-botset-pro-info">
                  <div className="mx-botset-pro-title">无需 @ 自动应答</div>
                  <div className="mx-botset-pro-desc">
                    {inChannel.length === 0
                      ? "请先在下方加入至少一位助手"
                      : autoReplyAssistant !== undefined
                        ? `未指定对象时，由 ${autoReplyAssistant.name} 自动回复`
                        : "默认关闭，开启后可指定一位助手主动应答"}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="开启主动应答"
                  aria-checked={autoReplyEnabled}
                  className="mx-botset-switch"
                  data-on={autoReplyEnabled}
                  disabled={inChannel.length === 0 || props.onUpdateChannel === undefined}
                  onClick={toggleAutoReply}
                />
              </div>
              {autoReplyEnabled && (
                <div className="mx-chset-auto-picker">
                  <div className="mx-chset-auto-label">指定应答助手</div>
                  <div
                    className="mx-chset-auto-list"
                    role="radiogroup"
                    aria-label="选择主动应答的助手"
                  >
                    {inChannel.map((assistant) => {
                      const selected = assistant.id === autoReplyAssistant.id;
                      return (
                        <button
                          key={assistant.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          className="mx-botset-target mx-chset-auto-option"
                          data-on={selected}
                          onClick={() => selectAutoReplyAssistant(assistant.id)}
                        >
                          <AssistantFace assistant={assistant} size={22} />
                          <span className="mx-chset-auto-option-name">{assistant.name}</span>
                          {selected && (
                            <CheckIcon
                              className="mx-chset-auto-option-check size-3.5"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <div className="mx-chset-auto-hint">仍可通过 @ 或回复指定其他助手</div>
                </div>
              )}
            </div>
          </div>

          <div className="mx-chset-section">
            <div className="mx-chset-section-head">
              <span>协作接力</span>
            </div>
            <div className="mx-chset-auto-card">
              <div className="mx-botset-pro-row">
                <div className="mx-botset-pro-info">
                  <div className="mx-botset-pro-title">任务完成后自动推进</div>
                  <div className="mx-botset-pro-desc">
                    {autoFollowUpEnabled
                      ? "子任务完成后自动唤醒主管继续下一阶段，支持群内 @ 接力"
                      : "已关闭：子任务完成后仅汇报结果给用户，不自动唤醒主管或接力"}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="开启任务完成后自动推进"
                  aria-checked={autoFollowUpEnabled}
                  className="mx-botset-switch"
                  data-on={autoFollowUpEnabled}
                  disabled={props.onUpdateChannel === undefined}
                  onClick={toggleAutoFollowUp}
                />
              </div>
            </div>
          </div>

          <div className="mx-chset-section">
            <div className="mx-chset-section-head">
              <span>频道总结</span>
            </div>
            <div className="mx-chset-auto-card">
              <div className="mx-botset-pro-row">
                <div className="mx-botset-pro-info">
                  <div className="mx-botset-pro-title">自动总结频率</div>
                  <div className="mx-botset-pro-desc">{summaryFrequencyOption.desc}</div>
                </div>
                <select
                  aria-label="自动总结频率"
                  className="mx-pro-ctrl"
                  value={summaryFrequency}
                  disabled={props.onUpdateChannel === undefined}
                  onChange={(event) =>
                    updateSummaryFrequency(event.target.value as BotChannelSummaryFrequency)
                  }
                >
                  {SUMMARY_FREQUENCY_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>

              {(usableProviders.length > 0 || summaryModel !== null) && (
                <div className="mx-chset-auto-picker">
                  <div className="mx-botset-pro-row">
                    <div className="mx-botset-pro-info">
                      <div className="mx-botset-pro-title">总结模型</div>
                      <div className="mx-botset-pro-desc">
                        {summaryModel === null
                          ? "默认跟随频道主管或全局后台模型"
                          : "仅用于本频道的自动与手动总结"}
                      </div>
                    </div>
                    <select
                      aria-label="频道总结模型提供商"
                      className="mx-pro-ctrl"
                      value={summaryModel?.instanceId ?? FOLLOW_DEFAULT_MODEL}
                      disabled={props.onUpdateChannel === undefined}
                      onChange={(event) => updateSummaryProvider(event.target.value)}
                    >
                      <option value={FOLLOW_DEFAULT_MODEL}>跟随默认</option>
                      {summaryModel !== null && summaryProvider === undefined && (
                        <option value={summaryModel.instanceId}>{summaryModel.instanceId}</option>
                      )}
                      {usableProviders.map((candidate) => (
                        <option key={candidate.instanceId} value={candidate.instanceId}>
                          {candidate.displayName ?? candidate.instanceId}
                        </option>
                      ))}
                    </select>
                  </div>
                  {summaryProvider !== undefined && summaryModel !== null && (
                    <div className="mx-pro-subbar">
                      <span className="mx-pro-subbar-label">具体模型</span>
                      <select
                        aria-label="频道总结具体模型"
                        className="mx-pro-ctrl"
                        value={summaryModel.model}
                        disabled={props.onUpdateChannel === undefined}
                        onChange={(event) => updateSummaryModel(event.target.value)}
                      >
                        {!summaryProvider.models.some((m) => m.slug === summaryModel.model) && (
                          <option value={summaryModel.model}>{summaryModel.model}</option>
                        )}
                        {summaryProvider.models.map((model) => (
                          <option key={model.slug} value={model.slug}>
                            {model.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="mx-chset-section">
            <div className="mx-chset-section-head">
              <span>频道中的助手</span>
              <span className="mx-chset-count">{inChannel.length}</span>
            </div>
            {inChannel.length === 0 ? (
              <div className="mx-chset-empty">频道里还没有助手，可以从下方加入</div>
            ) : (
              <div className="mx-chset-list">
                {inChannel.map((assistant) => (
                  <div key={assistant.id} className="mx-chset-row">
                    <AssistantFace assistant={assistant} size={28} />
                    <div className="mx-chset-row-main">
                      <div className="mx-chset-row-name">
                        <span>{assistant.name}</span>
                        {assistant.id === autoReplyAssistant?.id && (
                          <span className="mx-chset-badge mx-chset-badge-auto">主动应答</span>
                        )}
                        {assistant.canDispatch && <span className="mx-chset-badge">默认</span>}
                      </div>
                      {assistant.tagline !== "" && (
                        <div className="mx-chset-row-sub">{assistant.tagline}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      className="mx-chset-act mx-chset-act-remove"
                      aria-label={`移除 ${assistant.name}`}
                      onClick={() => removeAssistant(assistant.id)}
                    >
                      <MinusIcon className="size-3" />
                      <span>移除</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mx-chset-section">
            <div className="mx-chset-section-head">
              <span>可加入的助手</span>
              <span className="mx-chset-count">{notInChannel.length}</span>
            </div>
            {notInChannel.length === 0 ? (
              <div className="mx-chset-empty">全部助手都已加入该频道</div>
            ) : (
              <div className="mx-chset-list">
                {notInChannel.map((assistant) => (
                  <div key={assistant.id} className="mx-chset-row">
                    <AssistantFace assistant={assistant} size={28} />
                    <div className="mx-chset-row-main">
                      <div className="mx-chset-row-name">
                        <span>{assistant.name}</span>
                      </div>
                      {assistant.tagline !== "" && (
                        <div className="mx-chset-row-sub">{assistant.tagline}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      className="mx-chset-act mx-chset-act-add"
                      aria-label={`加入 ${assistant.name}`}
                      onClick={() => addAssistant(assistant.id)}
                    >
                      <PlusIcon className="size-3" />
                      <span>加入</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {canDelete && (
            <div className="mx-chset-section">
              <button
                type="button"
                className="mx-chset-danger-btn"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2Icon className="size-3.5" />
                <span>删除频道</span>
              </button>
            </div>
          )}
        </div>
      )}
      <DeleteChannelDialog
        open={confirmDelete}
        channelName={room.title}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => props.onDeleteChannel?.(room.id)}
      />
    </aside>
  );
}
