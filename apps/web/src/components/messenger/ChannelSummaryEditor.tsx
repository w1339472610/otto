import { Paragraph } from "@tiptap/extension-paragraph";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useEffectEvent, useRef } from "react";

import { buildTiptapContent, serializeEditorDoc } from "~/composer-rich-text-doc";
import { ComposerTextDirectionExtension } from "~/composer-text-direction";
import { createMarkdownRichTextExtensions } from "~/markdownRichTextExtensions";

function buildSummaryDoc(text: string) {
  const content = buildTiptapContent(text, () => null, {
    styling: true,
    underscoreEmphasis: true,
    composerChips: false,
  });
  if (content.at(-1)?.type === "horizontalRule") {
    content.push({ type: "paragraph" });
  }
  return { type: "doc", content };
}

const CHANNEL_SUMMARY_EXTENSIONS = [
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

export function ChannelSummaryEditor(props: {
  readonly value: string;
  readonly onChange: (nextValue: string) => void;
  readonly onSaveShortcut?: () => void;
  readonly autoFocus?: boolean;
  readonly disabled?: boolean;
  readonly placeholder?: string;
}) {
  const { value, autoFocus = false, disabled = false, placeholder } = props;
  const lastEmittedRef = useRef(value);
  const emitChange = useEffectEvent((nextValue: string) => props.onChange(nextValue));
  const triggerSaveShortcut = useEffectEvent(() => props.onSaveShortcut?.());

  const editor = useEditor({
    extensions: CHANNEL_SUMMARY_EXTENSIONS,
    content: buildSummaryDoc(value),
    editable: !disabled,
    autofocus: autoFocus ? "end" : false,
    editorProps: {
      attributes: {
        class:
          "composer-tiptap chat-markdown outline-none min-h-[200px] text-sm leading-relaxed text-foreground",
        "aria-label": "频道总结内容",
      },
      handleKeyDown: (_view, event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          triggerSaveShortcut();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: activeEditor }) => {
      const nextValue = serializeEditorDoc(activeEditor.state.doc).value;
      if (nextValue === lastEmittedRef.current) return;
      lastEmittedRef.current = nextValue;
      emitChange(nextValue);
    },
  });

  // Keep Tiptap in sync when external updates arrive (auto-summary, revert, or room switch).
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize external markdown updates into the Tiptap instance
  useEffect(() => {
    if (!editor || value === lastEmittedRef.current) return;
    lastEmittedRef.current = value;
    editor.commands.setContent(buildSummaryDoc(value), { emitUpdate: false });
  }, [editor, value]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reflect disabled state on the Tiptap editor instance
  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!disabled, false);
  }, [disabled, editor]);

  const isEmpty = value.trim() === "";

  return (
    <div className="relative">
      {isEmpty && placeholder !== undefined && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 text-sm leading-relaxed text-muted-foreground/65"
        >
          {placeholder}
        </div>
      )}
      <EditorContent editor={editor} />
    </div>
  );
}
