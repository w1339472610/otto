import type { DraftId } from "~/composerDraftStore";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { splitMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import { Paragraph } from "@tiptap/extension-paragraph";
import { type Editor, EditorContent, useEditor } from "@tiptap/react";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import {
  buildTiptapContent,
  flatToMarkdown,
  pmToFlat,
  serializeEditorDoc,
  serializeSelection,
} from "~/composer-rich-text-doc";
import { ComposerTextDirectionExtension } from "~/composer-text-direction";
import { createMarkdownRichTextExtensions } from "~/markdownRichTextExtensions";
import { MarkdownSelectionAskAi, type MarkdownSelectionTarget } from "./MarkdownSelectionAskAi";

function countNewlinesBefore(text: string, offset: number): number {
  let count = 0;
  const limit = Math.min(Math.max(0, offset), text.length);
  for (let index = 0; index < limit; index += 1) {
    if (text[index] === "\n") count += 1;
  }
  return count;
}

function computeMarkdownSelectionLineRange(input: {
  readonly doc: ProseMirrorNode;
  readonly from: number;
  readonly to: number;
  readonly frontmatter: string;
}): { readonly startLine: number; readonly endLine: number } {
  const map = serializeEditorDoc(input.doc);
  const startMdOffset = flatToMarkdown(map, pmToFlat(map, input.from));
  const endMdOffset = flatToMarkdown(map, pmToFlat(map, input.to));
  const effectiveEnd =
    endMdOffset > startMdOffset && map.value[endMdOffset - 1] === "\n"
      ? endMdOffset - 1
      : endMdOffset;
  const frontmatterLines = input.frontmatter
    ? countNewlinesBefore(input.frontmatter, input.frontmatter.length)
    : 0;
  const startLine = frontmatterLines + countNewlinesBefore(map.value, startMdOffset) + 1;
  const endLine =
    frontmatterLines + countNewlinesBefore(map.value, Math.max(startMdOffset, effectiveEnd)) + 1;
  return { startLine, endLine: Math.max(startLine, endLine) };
}

function buildMarkdownBodyDoc(body: string) {
  const content = buildTiptapContent(body, () => null, {
    styling: true,
    underscoreEmphasis: true,
    composerChips: false,
  });
  if (content.at(-1)?.type === "horizontalRule") content.push({ type: "paragraph" });
  return { type: "doc", content };
}

const FILE_MARKDOWN_EXTENSIONS = [
  StarterKit.configure({
    blockquote: false,
    bulletList: false,
    codeBlock: false,
    heading: false,
    horizontalRule: false,
    listItem: false,
    link: false,
    orderedList: false,
    underline: false,
    dropcursor: false,
    gapcursor: false,
    trailingNode: false,
    code: false,
    listKeymap: false,
    italic: false,
    bold: false,
    strike: false,
    paragraph: false,
  }),
  Paragraph.extend({ selectable: false }),
  ComposerTextDirectionExtension,
  ...createMarkdownRichTextExtensions(),
];

export function FileMarkdownEditor(props: {
  readonly relativePath: string;
  readonly composerDraftTarget: ScopedThreadRef | DraftId;
  readonly contents: string;
  readonly onChange: (nextContents: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  const initialSplit = splitMarkdownFrontmatter(props.contents);
  const frontmatterRef = useRef(initialSplit.frontmatter);
  const lastEmittedRef = useRef(props.contents);
  const emitChange = useEffectEvent((nextContents: string) => props.onChange(nextContents));
  const { contents } = props;

  const [selectionTarget, setSelectionTarget] = useState<MarkdownSelectionTarget | null>(null);
  const [askPromptOpen, setAskPromptOpen] = useState(false);

  const computeSelectionTarget = useEffectEvent(
    (editor: Editor): MarkdownSelectionTarget | null => {
      const { from, to, empty } = editor.state.selection;
      if (empty || from >= to) return null;
      const container = containerRef.current;
      if (!container) return null;
      const containerRect = container.getBoundingClientRect();
      let startCoords: { left: number; top: number; bottom: number };
      let endCoords: { left: number; top: number; bottom: number };
      try {
        startCoords = editor.view.coordsAtPos(from);
        endCoords = editor.view.coordsAtPos(to);
      } catch {
        return null;
      }
      const { startLine, endLine } = computeMarkdownSelectionLineRange({
        doc: editor.state.doc,
        from,
        to,
        frontmatter: frontmatterRef.current,
      });
      const rawPreview = serializeSelection(editor.state.doc, from, to).trim();
      const previewText = rawPreview.length > 120 ? `${rawPreview.slice(0, 117)}…` : rawPreview;
      const midX = (startCoords.left + endCoords.left) / 2 - containerRect.left;
      const top = Math.max(8, startCoords.top - containerRect.top - 42);
      const left = Math.max(16, Math.min(midX, Math.max(16, containerRect.width - 220)));
      return {
        containerWidth: containerRect.width,
        left,
        startLine,
        endLine,
        previewText,
        top,
      };
    },
  );

  const editor = useEditor({
    extensions: FILE_MARKDOWN_EXTENSIONS,
    content: buildMarkdownBodyDoc(initialSplit.body),
    editorProps: {
      attributes: {
        class: "composer-tiptap chat-markdown outline-none min-h-full",
      },
    },
    onUpdate: ({ editor: activeEditor }) => {
      const nextBody = serializeEditorDoc(activeEditor.state.doc).value;
      const nextContents = `${frontmatterRef.current}${nextBody}`;
      if (nextContents === lastEmittedRef.current) return;
      lastEmittedRef.current = nextContents;
      emitChange(nextContents);
    },
    onSelectionUpdate: ({ editor: activeEditor }) => {
      if (askPromptOpen) return;
      setSelectionTarget(computeSelectionTarget(activeEditor));
    },
  });

  // Sync external file updates (e.g. after AI edits or reload) without disturbing local typing.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the Tiptap editor in step with external file updates
  useEffect(() => {
    if (!editor || contents === lastEmittedRef.current) return;
    const nextSplit = splitMarkdownFrontmatter(contents);
    frontmatterRef.current = nextSplit.frontmatter;
    lastEmittedRef.current = contents;
    editor.commands.setContent(buildMarkdownBodyDoc(nextSplit.body), { emitUpdate: false });
    setSelectionTarget(null);
    setAskPromptOpen(false);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- refs and the editor instance intentionally gate, but do not rerun, the external content sync
  }, [contents, editor]);

  return (
    <div
      ref={containerRef}
      className="relative mx-auto min-h-full max-w-4xl px-6 py-5"
      onMouseDown={(event) => {
        if (
          askPromptOpen &&
          event.target instanceof Element &&
          !event.target.closest("[data-markdown-ask-ai]")
        ) {
          setAskPromptOpen(false);
        }
      }}
    >
      <EditorContent editor={editor} className="min-h-full" />

      <MarkdownSelectionAskAi
        relativePath={props.relativePath}
        composerDraftTarget={props.composerDraftTarget}
        getContents={() => lastEmittedRef.current}
        target={selectionTarget}
        containerWidth={selectionTarget?.containerWidth ?? 480}
        askPromptOpen={askPromptOpen}
        onOpenAskPrompt={() => {
          if (editor) {
            const refreshed = computeSelectionTarget(editor) ?? selectionTarget;
            setSelectionTarget(refreshed);
          }
          setAskPromptOpen(true);
        }}
        onCloseAskPrompt={() => {
          setAskPromptOpen(false);
          setSelectionTarget(null);
          editor?.commands.focus();
        }}
      />
    </div>
  );
}
