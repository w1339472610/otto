import { BOT_REF_KEYWORDS, splitBotMentions } from "@t3tools/shared/botMentions";
import { Extension, Node, type JSONContent } from "@tiptap/core";
import { Paragraph } from "@tiptap/extension-paragraph";
import type { Fragment, Node as ProseMirrorNode, Slice } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import {
  EditorContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditor,
  type NodeViewProps,
} from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { PencilIcon, QuoteIcon } from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";

import { useTheme } from "~/hooks/useTheme";
import { textDirection } from "~/textDirection";

import { ContextChip, ContextChipAction, ContextChipLabel } from "../ContextChip";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { BotMentionPill, type BotMentionChipKind } from "./BotMentionPill";
import { mentionAt, type MentionItem } from "./mentions";

export interface ActiveEditorMention {
  /** ProseMirror position of the `@` character. */
  readonly from: number;
  /** ProseMirror position of the caret. */
  readonly to: number;
  readonly query: string;
}

export interface MessengerPromptEditorHandle {
  readonly getText: () => string;
  readonly setText: (text: string, selection?: { start: number; end: number }) => void;
  readonly insertMention: (from: number, to: number, item: MentionItem) => void;
  readonly insertQuote: (text: string) => boolean;
  readonly insertTextAtEnd: (
    insertion: string,
    options?: { ensureLeadingBoundary?: boolean },
  ) => void;
  readonly focus: () => void;
  readonly focusAtEnd: () => void;
  readonly focusAt: (cursor: number) => void;
  readonly readSelection: () => { text: string; start: number; end: number };
  readonly isCaretAtStart: () => boolean;
}

const BOT_MENTION_NODE_NAME = "botMention";
const BOT_QUOTE_NODE_NAME = "botQuote";

const QUOTE_NODE_SELECTION_CLASS_NAME =
  "relative inline-flex min-w-0 max-w-full select-none items-baseline align-baseline [&.ProseMirror-selectednode]:after:pointer-events-none [&.ProseMirror-selectednode]:after:absolute [&.ProseMirror-selectednode]:after:inset-0 [&.ProseMirror-selectednode]:after:rounded-sm [&.ProseMirror-selectednode]:after:bg-[Highlight] [&.ProseMirror-selectednode]:after:opacity-30 [&.ProseMirror-selectednode]:after:content-['']";

function BotQuoteNodeView({ node, editor, getPos, updateAttributes }: NodeViewProps) {
  const text = (node.attrs.text as string) ?? "";
  const label = text.replace(/\s+/g, " ").trim();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(text);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);

  const restoreEditorFocus = () => {
    const pos = getPos();
    if (typeof pos === "number") {
      const afterNode = pos + node.nodeSize;
      const doc = editor.state.doc;
      const nextChar =
        afterNode < doc.content.size ? doc.textBetween(afterNode, afterNode + 1) : "";
      const targetPos = nextChar === " " ? afterNode + 1 : afterNode;
      editor.commands.focus(Math.min(targetPos, doc.content.size));
      return;
    }
    editor.commands.focus();
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setDraft(text);
    }
    setOpen(nextOpen);
  };

  const handleSave = () => {
    const trimmed = draft.trim();
    if (trimmed.length === 0) {
      setOpen(false);
      const pos = getPos();
      if (typeof pos === "number") {
        editor
          .chain()
          .focus()
          .deleteRange({ from: pos, to: pos + node.nodeSize })
          .run();
      }
      return;
    }
    updateAttributes({ text: trimmed });
    setOpen(false);
    restoreEditorFocus();
  };

  const handleCancel = () => {
    setOpen(false);
    restoreEditorFocus();
  };

  return (
    <NodeViewWrapper
      as="span"
      className={QUOTE_NODE_SELECTION_CLASS_NAME}
      contentEditable={false}
      spellCheck={false}
      data-bot-quote-chip="true"
    >
      <ContextChip kind="citation" contentEditable={false}>
        <QuoteIcon aria-hidden="true" />
        <ContextChipLabel className="max-w-[16em]" dir={textDirection(label)}>
          {label}
        </ContextChipLabel>
        <Popover open={open} onOpenChange={handleOpenChange}>
          <PopoverTrigger
            aria-label="编辑引用"
            render={<ContextChipAction />}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <PencilIcon aria-hidden="true" />
          </PopoverTrigger>
          {open ? (
            <PopoverPopup
              ref={popupRef}
              side="top"
              align="end"
              width="md"
              padding="compact"
              aria-label="编辑引用"
              initialFocus={() => {
                const input = textareaRef.current;
                if (input) {
                  input.focus({ preventScroll: true });
                  input.setSelectionRange(input.value.length, input.value.length);
                  input.scrollTop = input.scrollHeight;
                }
                return false;
              }}
              finalFocus={() => {
                const activeElement = document.activeElement;
                if (
                  activeElement === document.body ||
                  (activeElement !== null && popupRef.current?.contains(activeElement))
                ) {
                  restoreEditorFocus();
                }
                return false;
              }}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <div
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Escape") {
                    event.preventDefault();
                    handleCancel();
                  }
                }}
              >
                <textarea
                  ref={textareaRef}
                  aria-label="编辑引用内容"
                  rows={2}
                  dir={textDirection(draft)}
                  className="field-sizing-content block max-h-40 min-h-16 w-full resize-none bg-transparent px-1 py-1.5 text-base outline-none placeholder:text-muted-foreground sm:text-sm"
                  value={draft}
                  onChange={(event) => setDraft(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing &&
                      event.keyCode !== 229
                    ) {
                      event.preventDefault();
                      handleSave();
                    }
                  }}
                />
                <div className="mt-2 flex items-center justify-end gap-2">
                  <Button
                    variant="outline"
                    size="xs"
                    tabIndex={-1}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={handleCancel}
                  >
                    取消
                  </Button>
                  <Button
                    size="xs"
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={handleSave}
                  >
                    保存
                  </Button>
                </div>
              </div>
            </PopoverPopup>
          ) : null}
        </Popover>
      </ContextChip>
    </NodeViewWrapper>
  );
}

const BotQuoteExtension = Node.create({
  name: BOT_QUOTE_NODE_NAME,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      text: { default: "" },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-bot-quote]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", { "data-bot-quote": "", ...HTMLAttributes }];
  },
  renderText({ node }) {
    return (node.attrs.text as string) ?? "";
  },
  addNodeView() {
    return ReactNodeViewRenderer(BotQuoteNodeView);
  },
});

function BotMentionNodeView({ node }: NodeViewProps) {
  const { resolvedTheme } = useTheme();
  const kind = (node.attrs.kind as BotMentionChipKind) ?? "session";
  const label = (node.attrs.label as string) ?? "";
  const raw = (node.attrs.raw as string) ?? "";

  return (
    <NodeViewWrapper as="span" className="mx-mention-node" data-kind={kind} data-raw={raw}>
      <BotMentionPill kind={kind} label={label} theme={resolvedTheme} />
    </NodeViewWrapper>
  );
}

const BotMentionExtension = Node.create({
  name: BOT_MENTION_NODE_NAME,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      kind: { default: "session" },
      label: { default: "" },
      raw: { default: "" },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-bot-mention]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", { "data-bot-mention": "", ...HTMLAttributes }];
  },
  renderText({ node }) {
    return (node.attrs.raw as string) ?? "";
  },
  addNodeView() {
    return ReactNodeViewRenderer(BotMentionNodeView);
  },
});

function parseLineToInlineContent(
  line: string,
  knownAssistants: ReadonlySet<string>,
): JSONContent[] {
  if (line === "") return [];
  const parts = splitBotMentions(line);
  const content: JSONContent[] = [];

  for (const part of parts) {
    if (part.type === "text") {
      if (part.text.length > 0) {
        content.push({ type: "text", text: part.text });
      }
      continue;
    }
    if (part.type === "ref") {
      const raw = `@${BOT_REF_KEYWORDS[part.kind]}[${part.title}]`;
      if (part.title.trim() === "") {
        content.push({ type: "text", text: raw });
      } else {
        content.push({
          type: BOT_MENTION_NODE_NAME,
          attrs: { kind: part.kind, label: part.title, raw },
        });
      }
      continue;
    }
    const raw = `@${part.name}`;
    if (knownAssistants.has(part.name)) {
      content.push({
        type: BOT_MENTION_NODE_NAME,
        attrs: { kind: "assistant" satisfies BotMentionChipKind, label: part.name, raw },
      });
    } else {
      content.push({ type: "text", text: raw });
    }
  }

  return content;
}

function parseBotTextToDoc(text: string, knownAssistants: ReadonlySet<string>): JSONContent {
  const lines = text.split("\n");
  return {
    type: "doc",
    content: lines.map((line) => {
      const inline = parseLineToInlineContent(line, knownAssistants);
      return inline.length > 0 ? { type: "paragraph", content: inline } : { type: "paragraph" };
    }),
  };
}

function serializeFragment(fragment: Fragment): string {
  const blocks: string[] = [];
  let inlineText = "";
  let sawBlock = false;

  fragment.forEach((node) => {
    if (node.isTextblock) {
      sawBlock = true;
      blocks.push(serializeInline(node.content));
      return;
    }
    if (node.isText) {
      inlineText += node.text ?? "";
    } else if (node.type.name === "hardBreak") {
      inlineText += "\n";
    } else if (node.type.name === BOT_MENTION_NODE_NAME) {
      inlineText += (node.attrs.raw as string) ?? "";
    } else if (node.type.name === BOT_QUOTE_NODE_NAME) {
      inlineText += (node.attrs.text as string) ?? "";
    } else if (node.content.size > 0) {
      inlineText += serializeFragment(node.content);
    }
  });

  if (sawBlock) {
    return blocks.join("\n");
  }
  return inlineText;
}

function serializeInline(fragment: Fragment): string {
  let out = "";
  fragment.forEach((node) => {
    if (node.isText) {
      out += node.text ?? "";
    } else if (node.type.name === "hardBreak") {
      out += "\n";
    } else if (node.type.name === BOT_MENTION_NODE_NAME) {
      out += (node.attrs.raw as string) ?? "";
    } else if (node.type.name === BOT_QUOTE_NODE_NAME) {
      out += (node.attrs.text as string) ?? "";
    }
  });
  return out;
}

function serializeBotDoc(doc: ProseMirrorNode): string {
  return serializeFragment(doc.content);
}

function serializeSlice(slice: Slice): string {
  return serializeFragment(slice.content);
}

function serializedOffsetToPos(doc: ProseMirrorNode, targetOffset: number): number {
  const clampedTarget = Math.max(0, targetOffset);
  let offset = 0;
  let resultPos = doc.content.size;
  let found = false;

  doc.forEach((block, blockOffset, blockIndex) => {
    if (found) return;
    if (blockIndex > 0) {
      if (clampedTarget <= offset) {
        resultPos = blockOffset;
        found = true;
        return;
      }
      offset += 1;
    }

    const contentStart = blockOffset + 1;
    if (clampedTarget <= offset) {
      resultPos = contentStart;
      found = true;
      return;
    }

    let childOffset = 0;
    block.forEach((child) => {
      if (found) return;
      const childStart = contentStart + childOffset;
      if (child.isText) {
        const len = child.text?.length ?? 0;
        if (clampedTarget <= offset + len) {
          resultPos = childStart + (clampedTarget - offset);
          found = true;
          return;
        }
        offset += len;
      } else if (child.type.name === "hardBreak") {
        if (clampedTarget <= offset + 1) {
          resultPos = childStart + child.nodeSize;
          found = true;
          return;
        }
        offset += 1;
      } else if (child.type.name === BOT_MENTION_NODE_NAME) {
        const len = ((child.attrs.raw as string) ?? "").length;
        if (clampedTarget <= offset + len) {
          resultPos = clampedTarget <= offset ? childStart : childStart + child.nodeSize;
          found = true;
          return;
        }
        offset += len;
      } else if (child.type.name === BOT_QUOTE_NODE_NAME) {
        const len = ((child.attrs.text as string) ?? "").length;
        if (clampedTarget <= offset + len) {
          resultPos = clampedTarget <= offset ? childStart : childStart + child.nodeSize;
          found = true;
          return;
        }
        offset += len;
      }
      childOffset += child.nodeSize;
    });

    if (!found && clampedTarget <= offset) {
      resultPos = contentStart + block.content.size;
      found = true;
    }
  });

  if (!found) {
    const last = doc.lastChild;
    return last ? doc.content.size - 1 : 1;
  }
  return Math.max(1, Math.min(resultPos, doc.content.size));
}

function posToSerializedOffset(doc: ProseMirrorNode, targetPos: number): number {
  let offset = 0;
  let done = false;

  doc.forEach((block, blockOffset, blockIndex) => {
    if (done) return;
    if (blockIndex > 0) {
      if (targetPos <= blockOffset) {
        done = true;
        return;
      }
      offset += 1;
    }
    const contentStart = blockOffset + 1;
    if (targetPos <= contentStart) {
      done = true;
      return;
    }

    let childOffset = 0;
    block.forEach((child) => {
      if (done) return;
      const childStart = contentStart + childOffset;
      const childEnd = childStart + child.nodeSize;
      if (child.isText) {
        const len = child.text?.length ?? 0;
        if (targetPos <= childEnd) {
          offset += Math.min(len, targetPos - childStart);
          done = true;
          return;
        }
        offset += len;
      } else if (child.type.name === "hardBreak") {
        if (targetPos < childEnd) {
          done = true;
          return;
        }
        offset += 1;
      } else if (child.type.name === BOT_MENTION_NODE_NAME) {
        const len = ((child.attrs.raw as string) ?? "").length;
        if (targetPos <= childStart) {
          done = true;
          return;
        }
        offset += len;
        if (targetPos <= childEnd) {
          done = true;
          return;
        }
      } else if (child.type.name === BOT_QUOTE_NODE_NAME) {
        const len = ((child.attrs.text as string) ?? "").length;
        if (targetPos <= childStart) {
          done = true;
          return;
        }
        offset += len;
        if (targetPos <= childEnd) {
          done = true;
          return;
        }
      }
      childOffset += child.nodeSize;
    });
  });

  return offset;
}

function detectActiveMention(view: EditorView): ActiveEditorMention | null {
  const { selection } = view.state;
  if (!selection.empty) return null;
  const { $from } = selection;
  if (!$from.parent.isTextblock) return null;

  let before = "";
  let remaining = $from.parentOffset;
  $from.parent.forEach((child) => {
    if (remaining <= 0) return;
    if (child.isText) {
      const text = child.text ?? "";
      const take = Math.min(remaining, text.length);
      before += text.slice(0, take);
      remaining -= take;
    } else {
      // Treat inline atom nodes (mention pills, hardBreaks) as a word boundary.
      before += " ";
      remaining -= child.nodeSize;
    }
  });

  const match = mentionAt(before, before.length);
  if (match === null) return null;
  const from = selection.from - match.query.length - 1;
  if (from < $from.start()) return null;
  return { from, to: selection.from, query: match.query };
}

function hasMentionToken(text: string, knownAssistants: ReadonlySet<string>): boolean {
  return splitBotMentions(text).some(
    (part) =>
      (part.type === "ref" && part.title.trim() !== "") ||
      (part.type === "name" && knownAssistants.has(part.name)),
  );
}

export function MessengerPromptEditor({
  ref,
  initialText,
  knownAssistants,
  placeholder,
  isEmpty,
  thread,
  open,
  pickerId,
  picked,
  onTextChange,
  onMentionChange,
  onKeyDown,
  onSend,
  onPasteFiles,
  onDropFiles,
  onFocus,
  onBlur,
}: {
  readonly ref?: Ref<MessengerPromptEditorHandle>;
  readonly initialText: string;
  readonly knownAssistants: ReadonlySet<string>;
  readonly placeholder: string;
  readonly isEmpty: boolean;
  readonly thread?: number | undefined;
  readonly open: boolean;
  readonly pickerId: string;
  readonly picked: number;
  readonly onTextChange: (text: string, mention: ActiveEditorMention | null) => void;
  readonly onMentionChange: (mention: ActiveEditorMention | null) => void;
  readonly onKeyDown: (event: KeyboardEvent, mention: ActiveEditorMention | null) => boolean;
  readonly onSend: (steer?: boolean) => void;
  readonly onPasteFiles: (files: ReadonlyArray<File>) => void;
  readonly onDropFiles: (files: ReadonlyArray<File>) => void;
  readonly onFocus: () => void;
  readonly onBlur: () => void;
}) {
  const callbacksRef = useRef({
    knownAssistants,
    onTextChange,
    onMentionChange,
    onKeyDown,
    onPasteFiles,
    onDropFiles,
    onFocus,
    onBlur,
    onSend,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps Tiptap ProseMirror event handlers reading fresh React callbacks without recreating the editor
  useEffect(() => {
    callbacksRef.current = {
      knownAssistants,
      onTextChange,
      onMentionChange,
      onKeyDown,
      onPasteFiles,
      onDropFiles,
      onFocus,
      onBlur,
      onSend,
    };
  });

  const sendOnEnterExtension = Extension.create({
    addKeyboardShortcuts() {
      return {
        Enter: ({ editor: shortcutEditor }) => {
          if (shortcutEditor.view.composing) return false;
          if (typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches) {
            return false;
          }
          callbacksRef.current.onSend();
          return true;
        },
        "Mod-Enter": ({ editor: shortcutEditor }) => {
          if (shortcutEditor.view.composing) return false;
          callbacksRef.current.onSend(true);
          return true;
        },
      };
    },
  });

  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          blockquote: false,
          bulletList: false,
          code: false,
          codeBlock: false,
          dropcursor: false,
          gapcursor: false,
          heading: false,
          horizontalRule: false,
          italic: false,
          bold: false,
          strike: false,
          link: false,
          listItem: false,
          listKeymap: false,
          orderedList: false,
          paragraph: false,
          trailingNode: false,
          underline: false,
        }),
        Paragraph.extend({ selectable: false }),
        BotMentionExtension,
        BotQuoteExtension,
        sendOnEnterExtension,
      ],
      content: parseBotTextToDoc(initialText, knownAssistants),
      editorProps: {
        attributes: {
          class: "composer-tiptap mx-composer-editor-content",
          role: "combobox",
          "aria-autocomplete": "list",
          "aria-expanded": "false",
          spellcheck: "true",
        },
        clipboardTextSerializer: serializeSlice,
        handleKeyDown: (view, event) =>
          callbacksRef.current.onKeyDown(event, detectActiveMention(view)),
        handlePaste: (view, event) => {
          const files = Array.from(event.clipboardData?.files ?? []);
          if (files.length > 0) {
            event.preventDefault();
            callbacksRef.current.onPasteFiles(files);
            return true;
          }
          const plain = event.clipboardData?.getData("text/plain") ?? "";
          const known = callbacksRef.current.knownAssistants;
          if (plain.length > 0 && hasMentionToken(plain, known)) {
            event.preventDefault();
            const docJson = parseBotTextToDoc(plain, known);
            const paragraphs = docJson.content ?? [];
            const contentToInsert =
              paragraphs.length === 1 ? (paragraphs[0]?.content ?? []) : paragraphs;
            const node = view.state.schema.nodeFromJSON({
              type: "doc",
              content:
                paragraphs.length === 1
                  ? [{ type: "paragraph", content: contentToInsert }]
                  : paragraphs,
            });
            const tr = view.state.tr.replaceSelection(
              paragraphs.length === 1
                ? node.slice(1, node.content.size - 1)
                : node.slice(0, node.content.size),
            );
            view.dispatch(tr.scrollIntoView());
            return true;
          }
          return false;
        },
        handleDOMEvents: {
          dragover: (_view, event) => {
            event.preventDefault();
            return false;
          },
          drop: (_view, event) => {
            const files = Array.from(event.dataTransfer?.files ?? []);
            if (files.length === 0) return false;
            event.preventDefault();
            callbacksRef.current.onDropFiles(files);
            return true;
          },
        },
      },
      onUpdate: ({ editor: current }) => {
        const serialized = serializeBotDoc(current.state.doc);
        const active = detectActiveMention(current.view);
        callbacksRef.current.onTextChange(serialized, active);
      },
      onSelectionUpdate: ({ editor: current }) => {
        callbacksRef.current.onMentionChange(detectActiveMention(current.view));
      },
      onFocus: () => {
        callbacksRef.current.onFocus();
      },
      onBlur: () => {
        callbacksRef.current.onBlur();
      },
    },
    [],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs combobox ARIA attributes onto ProseMirror's root contenteditable DOM element
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const dom = editor.view.dom;
    dom.setAttribute("aria-expanded", String(open));
    if (open) {
      dom.setAttribute("aria-controls", pickerId);
    } else {
      dom.removeAttribute("aria-controls");
    }
    if (open && picked >= 0) {
      dom.setAttribute("aria-activedescendant", `${pickerId}-${picked}`);
    } else {
      dom.removeAttribute("aria-activedescendant");
    }
    if (thread !== undefined) {
      dom.setAttribute("data-thread", "true");
    } else {
      dom.removeAttribute("data-thread");
    }
  }, [editor, open, picked, pickerId, thread]);

  useImperativeHandle(
    ref,
    () => ({
      getText: () => {
        if (!editor || editor.isDestroyed) return "";
        return serializeBotDoc(editor.state.doc);
      },
      setText: (nextText, selection) => {
        if (!editor || editor.isDestroyed) return;
        const docJson = parseBotTextToDoc(nextText, callbacksRef.current.knownAssistants);
        editor.commands.setContent(docJson, { emitUpdate: false });
        if (selection !== undefined) {
          const from = serializedOffsetToPos(editor.state.doc, selection.start);
          const to = serializedOffsetToPos(editor.state.doc, selection.end);
          const tr = editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to));
          editor.view.dispatch(tr);
        }
      },
      insertMention: (from, to, item) => {
        if (!editor || editor.isDestroyed) return;
        const { state } = editor;
        const afterChar = state.doc.textBetween(to, Math.min(to + 1, state.doc.content.size));
        const needsSpace = !/^\s/.test(afterChar);
        const nodes: JSONContent[] = [
          {
            type: BOT_MENTION_NODE_NAME,
            attrs: {
              kind: item.kind satisfies BotMentionChipKind,
              label: item.title,
              raw: item.insert,
            },
          },
          ...(needsSpace ? [{ type: "text", text: " " }] : []),
        ];
        editor.chain().focus().insertContentAt({ from, to }, nodes).run();
      },
      insertQuote: (quoteText) => {
        if (!editor || editor.isDestroyed) return false;
        const trimmed = quoteText.trim();
        if (trimmed.length === 0) return false;
        const { state } = editor;
        const endPos = Math.max(1, state.doc.content.size - 1);
        const beforeChar = endPos > 1 ? state.doc.textBetween(endPos - 1, endPos) : "";
        const needsLeadingSpace = beforeChar.length > 0 && !/\s/.test(beforeChar);
        const nodes: JSONContent[] = [
          ...(needsLeadingSpace ? [{ type: "text", text: " " }] : []),
          {
            type: BOT_QUOTE_NODE_NAME,
            attrs: { text: trimmed },
          },
          { type: "text", text: " " },
        ];
        editor.chain().focus("end").insertContentAt(endPos, nodes).run();
        return true;
      },
      insertTextAtEnd: (insertion, options) => {
        if (!editor || editor.isDestroyed) return;
        const { state } = editor;
        const current = serializeBotDoc(state.doc);
        const needsSpace =
          options?.ensureLeadingBoundary === true &&
          current.length > 0 &&
          !/\s$/.test(current) &&
          !/^\s/.test(insertion);
        const combined = `${needsSpace ? " " : ""}${insertion}`;
        const lines = combined.split("\n");
        const nodes: JSONContent[] = [];
        lines.forEach((line, index) => {
          if (index > 0) {
            nodes.push({ type: "hardBreak" });
          }
          nodes.push(...parseLineToInlineContent(line, callbacksRef.current.knownAssistants));
        });
        if (nodes.length === 0) return;
        const endPos = Math.max(1, state.doc.content.size - 1);
        editor.chain().focus("end").insertContentAt(endPos, nodes).run();
      },
      focus: () => {
        if (!editor || editor.isDestroyed) return;
        editor.commands.focus();
      },
      focusAtEnd: () => {
        if (!editor || editor.isDestroyed) return;
        editor.commands.focus("end");
      },
      focusAt: (cursor) => {
        if (!editor || editor.isDestroyed) return;
        const pos = serializedOffsetToPos(editor.state.doc, cursor);
        editor.commands.focus();
        const tr = editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos));
        editor.view.dispatch(tr);
      },
      readSelection: () => {
        if (!editor || editor.isDestroyed) {
          return { text: "", start: 0, end: 0 };
        }
        const doc = editor.state.doc;
        return {
          text: serializeBotDoc(doc),
          start: posToSerializedOffset(doc, editor.state.selection.from),
          end: posToSerializedOffset(doc, editor.state.selection.to),
        };
      },
      isCaretAtStart: () => {
        if (!editor || editor.isDestroyed) return true;
        return editor.state.selection.empty && editor.state.selection.from <= 1;
      },
    }),
    [editor],
  );

  return (
    <div
      className="mx-composer-editor"
      data-thread={thread !== undefined || undefined}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          editor?.commands.focus("end");
        }
      }}
    >
      {isEmpty && (
        <span className="mx-composer-placeholder" aria-hidden="true">
          {placeholder}
        </span>
      )}
      <EditorContent editor={editor} />
    </div>
  );
}
