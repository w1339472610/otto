import { useEffect } from "react";
import { createPortal } from "react-dom";

export function DeleteChannelDialog(props: {
  readonly open: boolean;
  readonly channelName: string;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
}) {
  const { open, channelName, onClose, onConfirm } = props;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes modal on Escape while open
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="mx-popover-portal mx-ch-modal-backdrop"
      data-mx-popover=""
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="mx-ch-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`删除频道「${channelName}」`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 className="mx-ch-modal-title">删除频道「{channelName}」</h2>
        <div className="mx-ch-modal-sub">
          将从界面和状态中移除该频道及消息记录，本地 Markdown 归档仍会保留。
        </div>
        <div className="mx-ch-modal-foot">
          <button type="button" className="mx-ch-btn mx-ch-btn-ghost" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="mx-ch-btn mx-ch-btn-danger"
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            删除频道
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
