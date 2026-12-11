import {
  ChevronLeftIcon,
  FileTextIcon,
  PencilIcon,
  RefreshCwIcon,
  SendIcon,
  Settings2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { isMacPlatform } from "~/lib/utils";
import { ChannelSummaryEditor } from "./ChannelSummaryEditor";
import { useFlash } from "./messengerContext";
import { type MxRoom, type MxSpace, listTime } from "./messengerModel";

const DEFAULT_SUMMARY_TEMPLATE = "## 当前目标\n\n## 已拍板结论\n\n## 进行中与待办\n\n## 关键背景\n";

function ChannelSummaryDrawerContent(props: {
  readonly space: MxSpace;
  readonly room: MxRoom;
  readonly now: number;
  readonly summarizing: boolean;
  readonly onSummarize: (roomId: string, postToChannel?: boolean) => Promise<void> | void;
  readonly onSave: (roomId: string, text: string) => Promise<void> | void;
  readonly onOpenSettings?: () => void;
  readonly onClose: () => void;
}) {
  const { space, room, now, summarizing } = props;
  const flash = useFlash();
  const summary = room.summary;
  const persistedText = summary?.text ?? "";
  const hasPersistedSummary = persistedText.trim() !== "";

  const [draftOverride, setDraftOverride] = useState<string | null>(null);
  const [manualDraftOpen, setManualDraftOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const currentText = draftOverride ?? persistedText;
  const isDirty = draftOverride !== null;
  const showEditor = hasPersistedSummary || manualDraftOpen;
  const showFooter = isDirty || manualDraftOpen;
  const saveShortcutLabel =
    typeof navigator !== "undefined" && isMacPlatform(navigator.platform) ? "⌘S" : "Ctrl+S";

  const lastSummarizedSeq = summary?.lastSummarizedSeq ?? 0;
  const pendingCount = space.messages.filter(
    (message) =>
      message.roomId === room.id &&
      message.thread === undefined &&
      message.seq > lastSummarizedSeq &&
      (message.text.trim() !== "" || message.kind === "dispatch" || message.kind === "report"),
  ).length;

  const startManualDraft = () => {
    setDraftOverride(DEFAULT_SUMMARY_TEMPLATE);
    setManualDraftOpen(true);
  };

  const handleEditorChange = (nextText: string) => {
    if (!manualDraftOpen && nextText.trim() === persistedText.trim()) {
      setDraftOverride(null);
      return;
    }
    setDraftOverride(nextText);
  };

  const handleCancel = () => {
    setDraftOverride(null);
    setManualDraftOpen(false);
  };

  const handleSave = async () => {
    if (saving || !showFooter) return;
    setSaving(true);
    const result = await Promise.resolve(props.onSave(room.id, currentText)).then(
      () => true,
      () => false,
    );
    setSaving(false);
    if (!result) return;
    setDraftOverride(null);
    setManualDraftOpen(false);
    flash(currentText.trim() === "" ? "频道总结已移除" : "频道总结已保存");
  };

  const updatedByLabel =
    summary?.updatedBy === "auto"
      ? "自动更新"
      : summary?.updatedBy === "manual"
        ? "手动更新"
        : undefined;

  return (
    <aside className="mx-drawer mx-media-drawer" data-kind="summary" aria-label="频道总结">
      <div className="mx-media-head">
        <button
          type="button"
          className="mx-icon-btn mx-mobile-only-btn mx-mobile-back-btn"
          aria-label="返回"
          onClick={props.onClose}
        >
          <ChevronLeftIcon className="size-4" />
        </button>
        <div className="mx-media-head-title flex min-w-0 flex-1 items-center gap-2">
          <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate font-medium">频道总结</span>
        </div>
        {props.onOpenSettings !== undefined && (
          <SharedTooltipTrigger
            render={
              <button
                type="button"
                className="mx-icon-btn"
                aria-label="频道总结设置"
                onClick={props.onOpenSettings}
              />
            }
            label="在频道设置中调整总结频率与模型"
          >
            <Settings2Icon className="size-4" />
          </SharedTooltipTrigger>
        )}
        <button
          type="button"
          className="mx-icon-btn"
          aria-label="关闭频道总结"
          onClick={props.onClose}
        >
          <XIcon className="size-4" />
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-2.5 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {summary !== undefined ? (
            <>
              <span>已同步至 #{summary.lastSummarizedSeq}</span>
              <span>·</span>
              <span>{listTime(summary.updatedAt, now)}</span>
              {updatedByLabel !== undefined && (
                <>
                  <span>·</span>
                  <span>{updatedByLabel}</span>
                </>
              )}
            </>
          ) : (
            <span>尚未生成频道总结</span>
          )}
          {pendingCount > 0 && (
            <span className="rounded-full bg-muted px-2 py-0.5 text-2xs text-foreground">
              {pendingCount} 条新消息待同步
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <SharedTooltipTrigger
            render={
              <button
                type="button"
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-border/70 bg-background px-2 py-1 text-xs text-foreground transition-colors hover:bg-muted disabled:opacity-50"
                disabled={summarizing || saving || isDirty || pendingCount === 0}
                onClick={() => void props.onSummarize(room.id, false)}
              />
            }
            label={
              isDirty
                ? "请先保存或取消当前修改"
                : pendingCount === 0
                  ? "自上次总结以来暂无新消息"
                  : "基于新增消息增量更新总结"
            }
          >
            <RefreshCwIcon className={summarizing ? "size-3 animate-spin" : "size-3"} />
            <span>{summarizing ? "总结中…" : "立即总结"}</span>
          </SharedTooltipTrigger>
          {hasPersistedSummary && (
            <SharedTooltipTrigger
              render={
                <button
                  type="button"
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-border/70 bg-background px-2 py-1 text-xs text-foreground transition-colors hover:bg-muted disabled:opacity-50"
                  disabled={summarizing || saving || isDirty}
                  onClick={() => void props.onSummarize(room.id, true)}
                />
              }
              label={isDirty ? "请先保存修改后再发到群里" : "把当前频道总结发一条到群聊"}
            >
              <SendIcon className="size-3" />
              <span>发到群里</span>
            </SharedTooltipTrigger>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {showEditor ? (
          <div className="space-y-3">
            <div className="rounded-lg border border-border/60 bg-muted/15 p-3.5 transition-colors focus-within:border-foreground/25 focus-within:bg-background/70">
              <ChannelSummaryEditor
                value={currentText}
                onChange={handleEditorChange}
                onSaveShortcut={() => void handleSave()}
                autoFocus={manualDraftOpen}
                disabled={saving}
                placeholder="直接输入内容，支持 ## 标题、- 列表、**加粗**、`代码` 等即时 Markdown 排版…"
              />
            </div>
            <p className="text-2xs leading-relaxed text-muted-foreground">
              {room.summaryConfig?.frequency === "off"
                ? "直接点击内容即可即时编辑，支持 Markdown 语法；当前已设为仅手动更新，点击「立即总结」可按需增量更新，并在助手首次进入本频道或重置会话时作为共享共识注入。"
                : "直接点击内容即可即时编辑，支持 Markdown 语法；频道总结会在新增消息积累且空闲后自动静默增量更新，并在助手首次进入本频道或重置会话时作为共享共识注入。"}
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <FileTextIcon className="size-5" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">还没有频道共享总结</p>
              <p className="max-w-[260px] text-xs leading-relaxed text-muted-foreground">
                沉淀本频道的目标、拍板结论与待办，让主管和所有成员共享同一份上下文，不用反复重塞历史消息。
              </p>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background hover:opacity-90 disabled:opacity-50"
                disabled={summarizing || pendingCount === 0}
                onClick={() => void props.onSummarize(room.id, false)}
              >
                <RefreshCwIcon className="size-3.5" />
                <span>{summarizing ? "正在总结…" : "立即总结"}</span>
              </button>
              <button
                type="button"
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-border px-3 py-1.5 text-xs text-foreground hover:bg-muted"
                onClick={startManualDraft}
              >
                <PencilIcon className="size-3.5" />
                <span>手动编写</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {showFooter && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border/60 bg-background/95 px-4 py-2.5">
          <span className="min-w-0 flex-1 text-2xs leading-snug text-muted-foreground">
            {currentText.trim() === ""
              ? "清空并保存将移除频道总结"
              : `有未保存的修改 · ${saveShortcutLabel} 保存`}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              className="shrink-0 whitespace-nowrap rounded-md border border-border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted disabled:opacity-50"
              disabled={saving}
              onClick={handleCancel}
            >
              取消
            </button>
            <button
              type="button"
              className="shrink-0 whitespace-nowrap rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
              disabled={saving}
              onClick={() => void handleSave()}
            >
              {saving ? "保存中…" : "保存"}
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}

export function ChannelSummaryDrawer(props: {
  readonly space: MxSpace;
  readonly room: MxRoom;
  readonly now: number;
  readonly summarizing: boolean;
  readonly onSummarize: (roomId: string, postToChannel?: boolean) => Promise<void> | void;
  readonly onSave: (roomId: string, text: string) => Promise<void> | void;
  readonly onOpenSettings?: () => void;
  readonly onClose: () => void;
}) {
  return <ChannelSummaryDrawerContent key={props.room.id} {...props} />;
}
