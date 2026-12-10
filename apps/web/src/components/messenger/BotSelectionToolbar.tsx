import { QuoteIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import {
  isSelectionRectVisible,
  observeSelectionActions,
  resolveSelectionActionPosition,
  type SelectionActionPoint,
} from "~/lib/selectionActions";
import { Button } from "../ui/button";

const MAX_QUOTE_LENGTH = 2_000;

/** Chromium's multi-click selections can end on an ancestor of the message list, so
 * only the part of the selection inside the viewport is quotable. */
function clampRangeToViewport(range: Range, viewport: HTMLElement): Range {
  const view = viewport.ownerDocument;
  const bounds = view.createRange();
  bounds.selectNodeContents(viewport);
  const clamped = range.cloneRange();
  if (bounds.compareBoundaryPoints(Range.START_TO_START, clamped) > 0) {
    clamped.setStart(bounds.startContainer, bounds.startOffset);
  }
  if (bounds.compareBoundaryPoints(Range.END_TO_END, clamped) < 0) {
    clamped.setEnd(bounds.endContainer, bounds.endOffset);
  }
  return clamped;
}

/**
 * The Bot page draws messages directly instead of through the shared assistant timeline,
 * so its selections get this lighter toolbar that quotes plain text.
 */
export function BotSelectionToolbar({
  viewport,
  onQuote,
}: {
  viewport: HTMLElement | null;
  onQuote: (text: string) => boolean;
}) {
  const [selection, setSelection] = useState<{
    text: string;
    tooLong: boolean;
    position: SelectionActionPoint;
  } | null>(null);
  const toolbarRef = useRef<HTMLButtonElement>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the toolbar DOM node and clamps its position inside the window before paint
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar || !selection) return;
    const rect = toolbar.getBoundingClientRect();
    toolbar.style.left = `${Math.max(8, Math.min(selection.position.x, window.innerWidth - rect.width - 8))}px`;
    toolbar.style.top = `${Math.max(8, Math.min(selection.position.y, window.innerHeight - rect.height - 8))}px`;
  }, [selection]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to document selectionchange to track text selections inside the viewport
  useEffect(() => {
    if (!viewport) return;
    const clear = () => setSelection(null);
    const update = (pointer: SelectionActionPoint | null) => {
      const document = viewport.ownerDocument;
      const nativeSelection = document.getSelection();
      if (!nativeSelection || nativeSelection.rangeCount === 0 || nativeSelection.isCollapsed) {
        clear();
        return;
      }
      const source = nativeSelection.getRangeAt(0);
      if (!viewport.contains(source.startContainer) && !viewport.contains(source.endContainer)) {
        clear();
        return;
      }
      const range = clampRangeToViewport(source, viewport);
      if (range.collapsed) {
        clear();
        return;
      }
      const viewportRect = viewport.getBoundingClientRect();
      const rects = Array.from(range.getClientRects());
      const last = rects.at(-1) ?? null;
      if (!last || !rects.some((line) => isSelectionRectVisible(line, [viewportRect]))) {
        clear();
        return;
      }
      const text = range
        .toString()
        .replace(/[ \t]+\n/g, "\n")
        .trim();
      if (text.length === 0) {
        clear();
        return;
      }
      const pointerOnText =
        pointer !== null &&
        rects.some(
          (line) =>
            pointer.x >= line.left - 8 &&
            pointer.x <= line.right + 8 &&
            pointer.y >= line.top - 8 &&
            pointer.y <= line.bottom + 8,
        );
      setSelection({
        text,
        tooLong: text.length > MAX_QUOTE_LENGTH,
        position: resolveSelectionActionPosition({
          bounds: viewportRect,
          selectionRect: last,
          pointer: pointerOnText ? pointer : null,
          viewport: { width: window.innerWidth, height: window.innerHeight },
        }),
      });
    };
    const actions = observeSelectionActions({
      element: viewport,
      getActionElement: () => toolbarRef.current,
      restoreAfterScroll: true,
      immediateMultiClick: true,
      onSelection: update,
      onDismiss: clear,
    });
    document.addEventListener("selectionchange", actions.selectionChanged);
    return () => {
      document.removeEventListener("selectionchange", actions.selectionChanged);
      actions.dispose();
    };
  }, [viewport]);

  if (!selection || !viewport) return null;
  const { tooLong } = selection;
  const dismiss = () => setSelection(null);
  const quote = () => {
    if (tooLong || !onQuote(selection.text)) return;
    viewport?.ownerDocument.getSelection()?.removeAllRanges();
    dismiss();
  };
  return createPortal(
    <Button
      ref={toolbarRef}
      type="button"
      size="xs"
      variant="glass"
      disabled={tooLong}
      title={tooLong ? "划线内容过长" : undefined}
      aria-label={tooLong ? "划线内容过长" : "引用划线内容"}
      className="fixed z-50 max-w-[calc(100vw-1rem)]"
      style={{ left: selection.position.x, top: selection.position.y }}
      onPointerDown={(event) => event.preventDefault()}
      onClick={quote}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          dismiss();
        }
      }}
    >
      <QuoteIcon aria-hidden="true" className="size-3.5" />
      {tooLong ? "内容过长" : "引用"}
    </Button>,
    viewport.ownerDocument.body,
  );
}
