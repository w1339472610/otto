import {
  ChevronLeftIcon,
  MegaphoneIcon,
  PencilIcon,
  SaveIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { isMacPlatform } from "~/lib/utils";
import { assistantOf, listTime, type MxRoom, type MxSpace } from "./messengerModel";

const CHANNEL_NOTICE_MAX_CHARS = 4_000;

const QUICK_SNIPPETS = [
  { label: "+ 项目目录", text: "## 项目目录\n- 主仓库：`/path/to/repo`\n" },
  { label: "+ 协作规范", text: "## 协作与派活规范\n- \n" },
  { label: "+ 验证红线", text: "## 验证与红线\n- 提交前必须执行 \n" },
] as const;

export function ChannelNoticeDrawer(props: {
  readonly space: MxSpace;
  readonly room: MxRoom;
  readonly now: number;
  readonly onSave: (roomId: string, notice: string | null) => void;
  readonly onClose: () => void;
}) {
  const { space, room, now, onSave, onClose } = props;
  const persisted = room.notice?.trim() ?? "";
  const hasNotice = persisted !== "";

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(persisted);
  const [confirmClear, setConfirmClear] = useState(false);

  const saveShortcutLabel =
    typeof navigator !== "undefined" && isMacPlatform(navigator.platform) ? "⌘S" : "Ctrl+S";

  const updatedByName = (() => {
    const by = room.noticeUpdatedBy;
    if (!by || by === "user") return "你";
    return assistantOf(space, by)?.name ?? by;
  })();

  const updatedAtLabel =
    room.noticeUpdatedAt !== undefined ? listTime(room.noticeUpdatedAt, now) : "";

  const openEdit = () => {
    setDraft(persisted);
    setConfirmClear(false);
    setEditing(true);
  };

  const cancelEdit = () => {
    setEditing(false);
    setConfirmClear(false);
  };

  const submitSave = () => {
    const trimmed = draft.trim();
    if (trimmed.length > CHANNEL_NOTICE_MAX_CHARS) return;
    onSave(room.id, trimmed === "" ? null : trimmed);
    setEditing(false);
    setConfirmClear(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      submitSave();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      cancelEdit();
    }
  };

  const appendSnippet = (snippet: string) => {
    setDraft((current) => {
      const next = current.trim() === "" ? snippet : `${current.trimEnd()}\n\n${snippet}`;
      return next.slice(0, CHANNEL_NOTICE_MAX_CHARS);
    });
  };

  const handleClear = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    onSave(room.id, null);
    setConfirmClear(false);
    setEditing(false);
  };

  const trimmedDraft = draft.trim();
  const isOverLimit = trimmedDraft.length > CHANNEL_NOTICE_MAX_CHARS;
  const isDirty = trimmedDraft !== persisted;

  return (
    <aside className="mx-drawer mx-notice-drawer" aria-label="群公告">
      <header className="mx-drawer-head mx-notice-head">
        <div className="mx-notice-head-left">
          <button
            type="button"
            className="mx-icon-btn mx-mobile-only-btn mx-mobile-back-btn"
            aria-label="返回"
            onClick={onClose}
          >
            <ChevronLeftIcon />
          </button>
          <span className="mx-notice-head-icon" aria-hidden="true">
            <MegaphoneIcon className="size-3.5" />
          </span>
          <span className="mx-notice-head-title">群公告</span>
        </div>
        <div className="mx-notice-head-actions">
          {!editing && hasNotice && (
            <button
              type="button"
              className="mx-notice-head-btn"
              onClick={openEdit}
              aria-label="编辑群公告"
            >
              <PencilIcon className="size-3.5" />
              <span>编辑</span>
            </button>
          )}
          <button
            type="button"
            className="mx-icon-btn mx-desktop-only-action"
            onClick={onClose}
            aria-label="关闭群公告"
          >
            <XIcon className="size-4" />
          </button>
        </div>
      </header>

      {editing ? (
        <>
          <div className="mx-notice-scope">
            <span>支持 Markdown · 快捷插入段落</span>
          </div>
          <div className="mx-notice-body mx-notice-body-edit">
            <div className="mx-notice-chips">
              {QUICK_SNIPPETS.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className="mx-notice-chip"
                  onClick={() => appendSnippet(item.text)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <textarea
              className="mx-notice-textarea"
              aria-label="群公告内容"
              value={draft}
              maxLength={CHANNEL_NOTICE_MAX_CHARS}
              placeholder="写下这个群的项目路径、共同规范、背景约定……"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={handleKeyDown}
              autoFocus
            />
          </div>
          <footer className="mx-notice-edit-foot">
            <span className="mx-notice-count" data-over={isOverLimit || undefined}>
              {draft.length} / {CHANNEL_NOTICE_MAX_CHARS}
            </span>
            <div className="mx-notice-edit-btns">
              <button type="button" className="mx-notice-btn" onClick={cancelEdit}>
                取消
              </button>
              <button
                type="button"
                className="mx-notice-btn mx-notice-btn-primary"
                disabled={isOverLimit || !isDirty}
                onClick={submitSave}
              >
                <SaveIcon className="size-3.5" />
                <span>
                  保存 <span className="max-md:hidden">{saveShortcutLabel}</span>
                </span>
              </button>
            </div>
          </footer>
        </>
      ) : hasNotice ? (
        <>
          <div className="mx-notice-scope">
            <span className="mx-notice-scope-tag">
              <span className="mx-notice-scope-dot" aria-hidden="true" />
              <span>已注入全群频道助手</span>
            </span>
            <span>派活按需透传</span>
          </div>
          <div className="mx-notice-body">
            <div className="mx-md mx-notice-md">
              <ChatMarkdown text={persisted} cwd={undefined} lineBreaks className="wrap-anywhere" />
            </div>
          </div>
          <footer className="mx-notice-foot">
            <div className="mx-notice-foot-row">
              <span>
                由 {updatedByName} 更新{updatedAtLabel ? ` · ${updatedAtLabel}` : ""}
              </span>
              <button
                type="button"
                className="mx-notice-clear-btn"
                data-confirm={confirmClear || undefined}
                onClick={handleClear}
              >
                <Trash2Icon className="size-3" />
                <span>{confirmClear ? "确认清空" : "清空"}</span>
              </button>
            </div>
            <div className="mx-notice-foot-hint">
              仅频道内助手自动读取；任务助手由派发方按需写入上下文。
            </div>
          </footer>
        </>
      ) : (
        <div className="mx-notice-empty">
          <span className="mx-notice-empty-icon" aria-hidden="true">
            <MegaphoneIcon className="size-5" />
          </span>
          <div className="mx-notice-empty-title">还没有群公告</div>
          <p className="mx-notice-empty-desc">
            记录这个群的项目目录、协作规矩或背景约定。群里所有频道助手都会按它配合，主管派活时也会自动按需带入上下文。
          </p>
          <button type="button" className="mx-notice-btn mx-notice-btn-primary" onClick={openEdit}>
            写一条群公告
          </button>
          <div className="mx-notice-empty-tip">
            <strong>也可以直接让主管写：</strong>
            <br />
            在群里说「把我们的项目路径和规范记到群公告里」即可。
          </div>
        </div>
      )}
    </aside>
  );
}
