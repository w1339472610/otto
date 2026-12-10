import type { DraftId } from "~/composerDraftStore";
import { useComposerDraftStore } from "~/composerDraftStore";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { BotIcon, SendIcon, XIcon } from "lucide-react";
import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { requestWorkspaceFocus } from "~/lib/workspaceFocus";
import { cn } from "~/lib/utils";
import { buildFileReviewComment } from "~/reviewCommentContext";
import { nextFileCommentId } from "./fileCommentAnnotations";

export interface MarkdownSelectionTarget {
  readonly top: number;
  readonly left: number;
  readonly startLine: number;
  readonly endLine: number;
  readonly previewText: string;
  readonly containerWidth: number;
  readonly fallbackDiff?: string;
}

export function findTextLineRangeInMarkdown(
  contents: string,
  selectedText: string,
): { readonly startLine: number; readonly endLine: number; readonly matched: boolean } {
  const needle = selectedText.trim();
  if (!needle) return { startLine: 1, endLine: 1, matched: false };
  const index = contents.indexOf(needle);
  if (index >= 0) {
    const startLine = contents.slice(0, index).split("\n").length;
    const endLine = contents.slice(0, index + needle.length).split("\n").length;
    return { startLine, endLine: Math.max(startLine, endLine), matched: true };
  }
  const firstLine = needle.split("\n")[0]?.trim() ?? "";
  if (firstLine) {
    const lines = contents.split("\n");
    const matchIndex = lines.findIndex((line) => line.includes(firstLine));
    if (matchIndex >= 0) {
      const lineSpan = Math.max(1, needle.split("\n").length);
      return {
        startLine: matchIndex + 1,
        endLine: Math.min(lines.length, matchIndex + lineSpan),
        matched: true,
      };
    }
  }
  return { startLine: 1, endLine: 1, matched: false };
}

export function MarkdownSelectionAskAi(props: {
  readonly relativePath: string;
  readonly composerDraftTarget: ScopedThreadRef | DraftId;
  readonly getContents: () => string;
  readonly target: MarkdownSelectionTarget | null;
  readonly containerWidth: number;
  readonly askPromptOpen: boolean;
  readonly onOpenAskPrompt: () => void;
  readonly onCloseAskPrompt: () => void;
}) {
  const gt = useGT();
  const addReviewComment = useComposerDraftStore((store) => store.addReviewComment);
  const askInputRef = useRef<HTMLInputElement | null>(null);
  const [askPromptText, setAskPromptText] = useState("");

  if (!props.target) return null;

  const openPrompt = () => {
    setAskPromptText("");
    props.onOpenAskPrompt();
    requestAnimationFrame(() => askInputRef.current?.focus());
  };

  const closePrompt = () => {
    setAskPromptText("");
    props.onCloseAskPrompt();
  };

  const submitPrompt = (event?: FormEvent) => {
    event?.preventDefault();
    if (!props.target) return;
    const trimmed = askPromptText.trim();
    if (!trimmed) return;
    const comment = buildFileReviewComment({
      id: nextFileCommentId(),
      filePath: props.relativePath,
      startLine: props.target.startLine,
      endLine: props.target.endLine,
      text: trimmed,
      contents: props.getContents(),
    });
    addReviewComment(
      props.composerDraftTarget,
      props.target.fallbackDiff ? { ...comment, diff: props.target.fallbackDiff } : comment,
    );
    setAskPromptText("");
    props.onCloseAskPrompt();
    requestWorkspaceFocus({ area: "composer" });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closePrompt();
    }
  };

  if (!props.askPromptOpen) {
    return (
      <div
        data-markdown-ask-ai
        style={{ top: props.target.top, left: props.target.left }}
        className="absolute z-30 flex items-center gap-1 rounded-full border border-border/80 bg-popover/95 px-1.5 py-1 shadow-lg backdrop-blur-sm"
        onMouseDown={(event) => event.preventDefault()}
      >
        <button
          type="button"
          onClick={openPrompt}
          className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-accent"
        >
          <BotIcon className="size-3.5 text-primary" />
          <span>{gt`Ask AI`}</span>
        </button>
      </div>
    );
  }

  return (
    <form
      data-markdown-ask-ai
      onSubmit={submitPrompt}
      style={{
        top: props.target.top,
        left: Math.min(props.target.left, Math.max(16, props.containerWidth - 340)),
      }}
      className={cn(
        "absolute z-30 w-80 rounded-lg border border-border bg-popover p-2.5 shadow-xl",
      )}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2 text-2xs text-muted-foreground">
        <span className="truncate font-mono">
          {props.target.startLine === props.target.endLine
            ? `L${props.target.startLine}`
            : `L${props.target.startLine}–L${props.target.endLine}`}
        </span>
        <button
          type="button"
          aria-label={gt`Close`}
          onClick={closePrompt}
          className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
      {props.target.previewText ? (
        <div className="mb-2 line-clamp-2 rounded bg-muted/60 px-2 py-1 font-mono text-2xs text-muted-foreground">
          {props.target.previewText}
        </div>
      ) : null}
      <div className="flex items-center gap-1.5">
        <input
          ref={askInputRef}
          type="text"
          value={askPromptText}
          onChange={(event) => setAskPromptText(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={gt`Ask AI to edit selection…`}
          className="min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-inset focus:ring-ring"
        />
        <button
          type="submit"
          disabled={!askPromptText.trim()}
          aria-label={gt`Add to chat`}
          className="inline-flex shrink-0 items-center justify-center rounded-md bg-primary p-1.5 text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          <SendIcon className="size-3.5" />
        </button>
      </div>
    </form>
  );
}
