import { useEffect } from "react";
import { createPortal } from "react-dom";

export function ClearHistoryDialog(props: {
  readonly open: boolean;
  readonly targetLabel: string;
  readonly isDm?: boolean | undefined;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
}) {
  const { open, targetLabel, isDm, onClose, onConfirm } = props;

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

  const title = isDm ? `清空与「${targetLabel}」的聊天记录` : `清空「${targetLabel}」的聊天记录`;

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
        aria-label={title}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 className="mx-ch-modal-title">{title}</h2>
        <div className="mx-ch-modal-sub">
          将清空页面中的聊天记录，并在下次发消息时开启新会话。之前的会话与本地归档仍会保留。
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
            清空聊天记录
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
