import {
  ChevronLeftIcon,
  FileTextIcon,
  PencilIcon,
  RefreshCwIcon,
  SendIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useFlash } from "./messengerContext";
import { type MxRoom, type MxSpace, listTime } from "./messengerModel";

export function ChannelSummaryDrawer(props: {
  readonly space: MxSpace;
  readonly room: MxRoom;
  readonly now: number;
  readonly summarizing: boolean;
  readonly onSummarize: (roomId: string, postToChannel?: boolean) => Promise<void> | void;
  readonly onSave: (roomId: string, text: string) => Promise<void> | void;
  readonly onClose: () => void;
}) {
  const { space, room, now, summarizing } = props;
  const flash = useFlash();
  const summary = room.summary;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  const lastSummarizedSeq = summary?.lastSummarizedSeq ?? 0;
  const pendingCount = space.messages.filter(
    (message) =>
      message.roomId === room.id &&
      message.thread === undefined &&
      message.seq > lastSummarizedSeq &&
      (message.text.trim() !== "" || message.kind === "dispatch" || message.kind === "report"),
  ).length;

  const startEdit = () => {
    setDraft(summary?.text ?? "## 当前目标\n\n## 已拍板结论\n\n## 进行中与待办\n\n## 关键背景\n");
    setEditing(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await props.onSave(room.id, draft);
      setEditing(false);
      flash("频道总结已保存");
    } finally {
      setSaving(false);
    }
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

        <div className="flex items-center gap-1.5">
          {!editing && (
            <>
              <SharedTooltipTrigger
                render={
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background px-2 py-1 text-xs text-foreground transition-colors hover:bg-muted disabled:opacity-50"
                    disabled={summarizing || pendingCount === 0}
                    onClick={() => void props.onSummarize(room.id, false)}
                  />
                }
                label={pendingCount === 0 ? "自上次总结以来暂无新消息" : "基于新增消息增量更新总结"}
              >
                <RefreshCwIcon className={summarizing ? "size-3 animate-spin" : "size-3"} />
                <span>{summarizing ? "总结中…" : "立即总结"}</span>
              </SharedTooltipTrigger>
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background px-2 py-1 text-xs text-foreground transition-colors hover:bg-muted"
                onClick={startEdit}
              >
                <PencilIcon className="size-3" />
                <span>编辑</span>
              </button>
              {summary !== undefined && summary.text.trim() !== "" && (
                <SharedTooltipTrigger
                  render={
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background px-2 py-1 text-xs text-foreground transition-colors hover:bg-muted disabled:opacity-50"
                      disabled={summarizing}
                      onClick={() => void props.onSummarize(room.id, true)}
                    />
                  }
                  label="把当前频道总结发一条到群聊"
                >
                  <SendIcon className="size-3" />
                  <span>发到群里</span>
                </SharedTooltipTrigger>
              )}
            </>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {editing ? (
          <div className="flex h-full flex-col gap-3">
            <textarea
              className="min-h-[320px] flex-1 resize-none rounded-lg border border-border bg-background p-3 font-mono text-xs leading-relaxed text-foreground outline-none focus:border-foreground/40"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="用 Markdown 记录本频道的当前目标、已拍板结论、进行中与待办、关键背景…"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-2xs text-muted-foreground">
                清空并保存将移除频道总结；新加入成员与重置会话时会自动读取此总结。
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="rounded-md border border-border px-3 py-1.5 text-xs text-muted-foreground hover:bg-muted"
                  disabled={saving}
                  onClick={() => setEditing(false)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background hover:opacity-90 disabled:opacity-50"
                  disabled={saving}
                  onClick={() => void handleSave()}
                >
                  {saving ? "保存中…" : "保存"}
                </button>
              </div>
            </div>
          </div>
        ) : summary !== undefined && summary.text.trim() !== "" ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-border/60 bg-muted/20 p-3.5 text-sm leading-relaxed">
              <ChatMarkdown text={summary.text} cwd={undefined} isStreaming={false} />
            </div>
            <p className="text-2xs leading-relaxed text-muted-foreground">
              频道总结会在新增消息积累且空闲后自动静默增量更新，并在助手首次进入本频道或重置会话时作为共享共识注入。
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
                className="inline-flex items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background hover:opacity-90 disabled:opacity-50"
                disabled={summarizing || pendingCount === 0}
                onClick={() => void props.onSummarize(room.id, false)}
              >
                <RefreshCwIcon className="size-3.5" />
                <span>{summarizing ? "正在总结…" : "立即总结"}</span>
              </button>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs text-foreground hover:bg-muted"
                onClick={startEdit}
              >
                <PencilIcon className="size-3.5" />
                <span>手动编写</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
