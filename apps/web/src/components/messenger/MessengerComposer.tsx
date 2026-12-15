import {
  type ChatAttachment,
  type EnvironmentId,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  ProviderDriverKind,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { splitBotMentions } from "@t3tools/shared/botMentions";
import { useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, PaperclipIcon, XIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import type { ChatComposerHandle } from "~/components/chat/ChatComposer";
import {
  ComposerSpeechButton,
  ComposerSpeechRecordingPill,
} from "~/components/chat/ComposerSpeechButton";
import { ComposerSurface } from "~/components/chat/ComposerSurface";
import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon";
import { VoiceInputSetup } from "~/components/chat/VoiceInputSetup";
import {
  StageBackdropButtonArt,
  useSidebarStageBackdropVariant,
} from "~/components/SidebarStageBackdrop";
import type { ComposerFileAttachment, ComposerImageAttachment } from "~/composerDraftStore";
import { useComposerHandleContext } from "~/composerHandleContext";
import {
  getUploadedAttachments,
  releaseDraftAttachment,
  retryAttachmentUpload,
  startAttachmentUpload,
  useAttachmentUploadStore,
} from "~/lib/attachmentUploadQueue";
import { useEnvironmentIdentificationMode } from "~/hooks/useSettings";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useTheme } from "~/hooks/useTheme";
import { Button } from "~/components/ui/button";
import { useDictationShortcut } from "~/speech/useDictationShortcut";
import { useEnvironmentSpeechInput } from "~/speech/useEnvironmentSpeechInput";
import { formatBytes } from "~/lib/formatBytes";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { useAtomValue } from "@effect/atom-react";
import { primaryServerKeybindingsAtom } from "~/state/server";

import { prepareImages, sortAttachmentFiles, toFileAttachment } from "./composerInput";
import { AssistantFace } from "./Faces";
import { MentionPicker } from "./MentionPicker";
import {
  MessengerPromptEditor,
  type ActiveEditorMention,
  type MessengerPromptEditorHandle,
} from "./MessengerPromptEditor";
import { useFlash } from "./messengerContext";
import { setChannelSelectedAssistant, useMessengerUiState } from "./messengerUiStore";
import {
  assistantOf,
  oneLine,
  speakerName,
  spaceTasks,
  type MxActions,
  type MxMessage,
  type MxOutgoingAttachment,
  type MxRoom,
  type MxSession,
  type MxSpace,
} from "./messengerModel";
import {
  assistantMentions,
  fileMentions,
  matchMentions,
  mentionKinds,
  mentionSections,
  sessionMentions,
  topicMentions,
  type MentionItem,
  type MentionScope,
} from "./mentions";

/** Keys that move the caret away from the `@` someone was typing. */
const CARET_KEYS = new Set(["Home", "End"]);
const FILE_REF_INSERT_PATTERN = /^@文件\[([^\]\n]+)\]\s*$/;

type MentionPickerState = {
  readonly mention: ActiveEditorMention | null;
  readonly scope: MentionScope;
  readonly picked: number;
};

const EMPTY_MENTION_PICKER: MentionPickerState = {
  mention: null,
  scope: "all",
  picked: -1,
};

function fileRefName(filePath: string): string {
  const normalized = filePath.replace(/[/\\]+$/, "");
  const parts = normalized.split(/[/\\]/);
  return parts.at(-1) || filePath;
}

/** What the arrows start from: the top match once something is typed, else the first row of a tab. */
const restHighlight = (next: ActiveEditorMention | null, scope: MentionScope): number =>
  next !== null && (next.query !== "" || scope !== "all") ? 0 : -1;

/** What the demo sends instead of an upload: the shape alone, nothing stored. */
function localAttachment(item: ComposerImageAttachment | ComposerFileAttachment): ChatAttachment {
  return item.type === "image"
    ? {
        type: "image",
        id: item.id,
        name: item.name,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
      }
    : {
        type: "file",
        id: item.id,
        name: item.name,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
      };
}

export function MessengerComposer(props: {
  readonly space: MxSpace;
  readonly room: MxRoom;
  readonly actions: MxActions;
  readonly userName: string;
  /** The T3 sessions someone can `@`, for an assistant to read. */
  readonly sessions: ReadonlyArray<MxSession>;
  /** Where pictures and files are uploaded; null while the page runs on made-up content. */
  readonly environmentId?: EnvironmentId | null | undefined;
  /** Nothing is uploaded and the sent message keeps local previews. */
  readonly demo?: boolean;
  /** The message being answered, shown as a strip over the input. */
  readonly replyTo?: MxMessage | null;
  readonly onCancelReply?: () => void;
  /** Writes into a topic. */
  readonly thread?: number;
  /** Quotes someone's highlighted text into this input. */
  readonly onQuoteRef?: (quote: (text: string) => boolean) => void;
  /** Registers the channel composer's assistant-mention callback. */
  readonly onAssistantMentionRef?: (mention: (assistantId: string) => boolean) => void;
  /** Restores recalled message text into this input for editing. */
  readonly onRestoreDraftRef?: (restore: (text: string) => boolean) => void;
  readonly topicRecipient?: string;
  /** True when the target session has an active turn running (allows choosing queue vs steer). */
  readonly sessionBusy?: boolean;
}) {
  const { space, room, actions, onQuoteRef, onAssistantMentionRef, onRestoreDraftRef } = props;
  const gt = useGT();
  const flash = useFlash();
  const pickerId = useId();
  const { resolvedTheme } = useTheme();
  const stageBackdropVariant = useSidebarStageBackdropVariant(useEnvironmentIdentificationMode());
  const [text, setText] = useState("");
  const [picker, setPicker] = useState<MentionPickerState>(EMPTY_MENTION_PICKER);
  const [images, setImages] = useState<ComposerImageAttachment[]>([]);
  const [files, setFiles] = useState<ComposerFileAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [fileRefs, setFileRefs] = useState<ReadonlyArray<{ path: string; name: string }>>([]);
  const [assistantPickerOpen, setAssistantPickerOpen] = useState(false);
  const trayRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<MessengerPromptEditorHandle>(null);
  const assistantPickerRef = useRef<HTMLDivElement>(null);
  const draftRevision = useRef(0);
  const editorWrapRef = useRef<HTMLDivElement>(null);
  const attachInputRef = useRef<HTMLInputElement>(null);
  const knownAssistants = new Set(space.assistants.map((assistant) => assistant.name));
  const composerHandleRef = useComposerHandleContext();
  const uiState = useMessengerUiState();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const uploadsByImageId = useAttachmentUploadStore((state) => state.uploadsByImageId);
  const environmentId = props.demo === true ? null : (props.environmentId ?? null);
  const uploadsOn = environmentId !== null;
  const staged: ReadonlyArray<ComposerImageAttachment | ComposerFileAttachment> = [
    ...images,
    ...files,
  ];
  const uploadsPending =
    uploadsOn &&
    staged.some((item) => {
      const upload = uploadsByImageId[item.id];
      return upload?.environmentId !== environmentId || upload?.status !== "ready";
    });
  const channelAssistants =
    room.kind === "channel"
      ? space.assistants.filter((assistant) => room.members.includes(assistant.id))
      : space.assistants;
  const chiefInChannel = channelAssistants.find((assistant) => assistant.canDispatch);
  const rememberedAssistantId = uiState.selectedChannelAssistantIds[room.id];
  const selectedChannelAssistant =
    room.kind === "channel" && props.thread === undefined
      ? ((rememberedAssistantId !== undefined
          ? channelAssistants.find((assistant) => assistant.id === rememberedAssistantId)
          : undefined) ??
        chiefInChannel ??
        channelAssistants[0])
      : undefined;
  // DM main timeline stays 1v1; DM topics can `@` any space assistant, while channels stay within their members.
  const items: ReadonlyArray<MentionItem> = [
    ...(room.kind === "channel" || props.thread !== undefined
      ? assistantMentions(channelAssistants)
      : []),
    ...sessionMentions(props.sessions),
    ...topicMentions(spaceTasks(space), space),
    ...fileMentions(space, room),
  ];
  const scopes: ReadonlyArray<MentionScope> = ["all", ...mentionKinds(items)];
  const activeScope = scopes.includes(picker.scope) ? picker.scope : "all";
  const open = picker.mention !== null && items.length > 0;
  const sections = open
    ? mentionSections(matchMentions(items, picker.mention.query), activeScope)
    : [];
  const rows = sections.flatMap((section) => section.items);

  const clearMention = () => {
    setPicker((current) => ({ ...current, mention: null, picked: -1 }));
  };

  const syncMention = (next: ActiveEditorMention | null, resetHighlight = true) => {
    setPicker((current) => {
      const fresh = next === null || next.from !== current.mention?.from;
      if (fresh) {
        return { mention: next, scope: "all", picked: restHighlight(next, "all") };
      }
      const nextScope = scopes.includes(current.scope) ? current.scope : "all";
      return {
        mention: next,
        scope: nextScope,
        picked: resetHighlight ? restHighlight(next, nextScope) : current.picked,
      };
    });
  };

  const handleTextChange = (value: string, next: ActiveEditorMention | null) => {
    draftRevision.current += 1;
    setText(value);
    syncMention(next, true);
  };

  const speech = useEnvironmentSpeechInput({
    environmentId,
    ownerKey: `bot:${room.id}:${props.thread ?? "main"}`,
    label: room.title,
    disabled: sending,
    readDraft: () => {
      const snapshot = editorRef.current?.readSelection();
      if (!snapshot) {
        return { text, selection: { start: text.length, end: text.length } };
      }
      return {
        text: snapshot.text,
        selection: { start: snapshot.start, end: snapshot.end },
      };
    },
    commitDraft: (nextText, selection) => {
      clearMention();
      setText(nextText);
      editorRef.current?.setText(nextText, selection);
      requestAnimationFrame(() => {
        editorRef.current?.focus();
      });
    },
  });
  const dictationShortcutLabel = useDictationShortcut({
    keybindings,
    speech,
    disabled: sending,
    terminalOpen: false,
    modelPickerOpen: false,
    targetRef: editorWrapRef,
  });

  const takeFiles = async (pickedFiles: ReadonlyArray<File>) => {
    if (pickedFiles.length === 0) return;
    const sorted = sortAttachmentFiles(pickedFiles, {
      taken: staged.length,
      fileStagingLimit: PROVIDER_SEND_TURN_MAX_FILE_BYTES,
    });
    if (sorted.problem !== null) flash(sorted.problem);
    if (sorted.files.length > 0) {
      const stagedFiles = sorted.files.map(toFileAttachment);
      setFiles((current) => [...current, ...stagedFiles]);
      if (environmentId !== null) {
        for (const file of stagedFiles) {
          startAttachmentUpload({ environmentId, image: file });
        }
      }
    }
    if (sorted.images.length > 0) {
      const prepared = await prepareImages(sorted.images);
      if (prepared.problem !== null) flash(prepared.problem);
      if (prepared.images.length > 0) {
        setImages((current) => [...current, ...prepared.images]);
        if (environmentId !== null) {
          for (const image of prepared.images) {
            startAttachmentUpload({ environmentId, image });
          }
        }
      }
    }
  };

  const removeStaged = (item: ComposerImageAttachment | ComposerFileAttachment) => {
    if (item.type === "image") {
      setImages((current) => current.filter((image) => image.id !== item.id));
      URL.revokeObjectURL(item.previewUrl);
    } else {
      setFiles((current) => current.filter((file) => file.id !== item.id));
    }
    releaseDraftAttachment(item);
  };

  const insertTextAtEndStable = useStableCallback(
    (insertion: string, options?: { ensureLeadingBoundary?: boolean }) => {
      if (insertion.length === 0) return false;
      const fileMatch = FILE_REF_INSERT_PATTERN.exec(insertion.trim());
      if (fileMatch?.[1]) {
        const path = fileMatch[1].trim();
        if (path.length === 0) return false;
        setFileRefs((current) =>
          current.some((entry) => entry.path === path)
            ? current
            : [...current, { path, name: fileRefName(path) }],
        );
        requestAnimationFrame(() => {
          editorRef.current?.focus();
        });
        return true;
      }
      clearMention();
      editorRef.current?.insertTextAtEnd(insertion, options);
      return true;
    },
  );

  const takeFilesStable = useStableCallback((pickedFiles: ReadonlyArray<File>) => {
    void takeFiles(pickedFiles);
  });
  const hasPendingStable = useStableCallback(() => staged.length > 0);

  const addQuoteStable = useStableCallback((quote: string) => {
    return editorRef.current?.insertQuote(quote) ?? false;
  });

  const restoreDraftStable = useStableCallback((draftText: string) => {
    if (draftText.trim() === "") return false;
    const currentDraft = editorRef.current?.getText() ?? text;
    const nextText = currentDraft.trim() === "" ? draftText : `${currentDraft}\n\n${draftText}`;
    clearMention();
    draftRevision.current += 1;
    setText(nextText);
    editorRef.current?.setText(nextText, { start: nextText.length, end: nextText.length });
    requestAnimationFrame(() => {
      editorRef.current?.focusAtEnd();
    });
    return true;
  });

  const addAssistantMentionStable = useStableCallback((assistantId: string) => {
    if (room.kind !== "channel") return false;
    const assistant = space.assistants.find((candidate) => candidate.id === assistantId);
    if (assistant === undefined) return false;
    const draft = editorRef.current?.getText() ?? text;
    const alreadyMentioned = splitBotMentions(draft).some(
      (part) => part.type === "name" && part.name === assistant.name,
    );
    if (alreadyMentioned) {
      editorRef.current?.focusAtEnd();
      return false;
    }
    editorRef.current?.insertTextAtEnd(`@${assistant.name} `, { ensureLeadingBoundary: true });
    return true;
  });

  const focusAtEndStable = useStableCallback(() => {
    editorRef.current?.focusAtEnd();
  });

  const focusAtStable = useStableCallback((cursor: number) => {
    editorRef.current?.focusAt(cursor);
  });

  const getAttachmentTargetKeyStable = useStableCallback(
    () => `bot:${room.id}:${props.thread ?? "main"}`,
  );

  const readSnapshotStable = useStableCallback(() => {
    const snapshot = editorRef.current?.readSelection();
    const value = snapshot?.text ?? text;
    const cursor = snapshot?.start ?? value.length;
    return { value, cursor, expandedCursor: cursor, contextIds: [] };
  });

  const getSendContextStable = useStableCallback(() => ({
    answeringPendingUserInput: false,
    prompt: text,
    images: [],
    files: [],
    terminalContexts: [],
    previewAnnotations: [],
    reviewComments: [],
    threadContexts: [],
    environmentContexts: [],
    selectedPromptEffort: null,
    selectedModelSelection: { instanceId: ProviderInstanceId.make(""), model: "" },
    multipleModelSelections: null,
    providerAvailable: false,
    selectedProvider: ProviderDriverKind.make("codex"),
    selectedModel: "",
    selectedProviderModels: [],
    shownPendingApprovalIds: [],
  }));

  const [composerHandle] = useState<ChatComposerHandle>(() => ({
    focusAtEnd: focusAtEndStable,
    focusAt: focusAtStable,
    addDroppedFiles: (dropped) => takeFilesStable(dropped),
    attachFilesToThread: () => null,
    getAttachmentTargetKey: getAttachmentTargetKeyStable,
    attachmentLimitFor: () => null,
    addDroppedFolders: () => {},
    hasPendingAttachments: hasPendingStable,
    insertTextAtEnd: insertTextAtEndStable,
    pasteTextAtEnd: () => false,
    citeAssistantText: (citation) => addQuoteStable(citation.text),
    replyToResponse: () => false,
    openModelPicker: () => {},
    stepReasoningEffort: () => {},
    toggleModelPicker: () => {},
    openControl: () => {},
    isModelPickerOpen: () => false,
    isCaretAtStart: () => editorRef.current?.isCaretAtStart() ?? true,
    compactContext: () => {},
    readSnapshot: readSnapshotStable,
    resetCursorState: () => {},
    addTerminalContext: (selection) => {
      insertTextAtEndStable(
        `@${selection.terminalLabel}:${selection.lineStart}-${selection.lineEnd} `,
        { ensureLeadingBoundary: true },
      );
    },
    getSendContext: getSendContextStable,
    validateProviderInput: () => false,
    setMultipleModelSelections: () => {},
  }));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this Bot composer with ComposerHandleContext so right-panel "Add to chat" inserts into it
  useEffect(() => {
    if (!composerHandleRef) return;
    if (props.thread === undefined || composerHandleRef.current === null) {
      composerHandleRef.current = composerHandle;
    }
    return () => {
      if (composerHandleRef.current === composerHandle) {
        composerHandleRef.current = null;
      }
    };
  }, [composerHandle, composerHandleRef, props.thread]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed quote callback before a text-selection action can read it
  useEffect(() => {
    onQuoteRef?.(addQuoteStable);
  }, [addQuoteStable, onQuoteRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the mention callback before message actions can read it
  useEffect(() => {
    onAssistantMentionRef?.(addAssistantMentionStable);
  }, [addAssistantMentionStable, onAssistantMentionRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the draft-restore callback so recalled messages can return to the composer
  useEffect(() => {
    onRestoreDraftRef?.(restoreDraftStable);
  }, [onRestoreDraftRef, restoreDraftStable]);

  const choose = (index: number, activeMention?: ActiveEditorMention | null) => {
    const item = rows[index];
    const mention = activeMention === undefined ? picker.mention : activeMention;
    if (mention === null || item === undefined) return;
    clearMention();
    editorRef.current?.insertMention(mention.from, mention.to, item);
  };

  const changeScope = (next: MentionScope) => {
    setPicker((current) => ({ ...current, scope: next, picked: 0 }));
  };

  const send = async (options?: {
    readonly afterDictation?: boolean;
    readonly queue?: boolean;
  }) => {
    if (sending || uploadsPending) return;
    if (speech.blocksSubmission && options?.afterDictation !== true) {
      speech.submitAfterDictation(() => {
        void send({ afterDictation: true });
      });
      return;
    }
    const draft = editorRef.current?.getText() ?? text;
    const trimmed = draft.trim();
    if (trimmed === "" && staged.length === 0 && fileRefs.length === 0) {
      return;
    }
    const refsPrefix = fileRefs.map((ref) => `@文件[${ref.path}]`).join(" ");
    const hasManualAssistantMention = splitBotMentions(trimmed).some(
      (part) => part.type === "name" && knownAssistants.has(part.name),
    );
    const mentionPrefix =
      selectedChannelAssistant !== undefined && !hasManualAssistantMention
        ? `@${selectedChannelAssistant.name}`
        : "";
    const body = [mentionPrefix, refsPrefix, trimmed].filter((part) => part.length > 0).join(" ");
    clearMention();
    setAssistantPickerOpen(false);
    let carried: ReadonlyArray<MxOutgoingAttachment>;
    if (environmentId !== null) {
      const uploaded = getUploadedAttachments({ environmentId, images: staged });
      if (uploaded === null) {
        flash("附件还没传完，等一下再发。");
        return;
      }
      carried = uploaded.map((attachment, index) => ({
        attachment,
        ...(staged[index]?.type === "image"
          ? { previewUrl: (staged[index] as ComposerImageAttachment).previewUrl }
          : {}),
      }));
    } else {
      carried = staged.map((item) => ({
        attachment: localAttachment(item),
        ...(item.type === "image" ? { previewUrl: item.previewUrl } : {}),
      }));
    }
    const sentRevision = draftRevision.current;
    setSending(true);
    const failure =
      (await Promise.resolve(
        actions.send(
          room.id,
          body,
          props.thread,
          carried.length > 0 ? carried : undefined,
          ...(props.sessionBusy === true && options?.queue === true ? ["queue" as const] : []),
        ),
      ).catch((error: unknown) =>
        error instanceof Error ? error.message : "发送失败，请稍后再试。",
      )) ?? null;
    setSending(false);
    if (failure !== null) {
      flash(failure);
      return;
    }
    if (draftRevision.current === sentRevision) {
      setText("");
      editorRef.current?.setText("");
    }
    setImages((current) => current.filter((image) => !images.includes(image)));
    setFiles((current) => current.filter((file) => !files.includes(file)));
    setFileRefs((current) => current.filter((reference) => !fileRefs.includes(reference)));
  };

  const onKeyDown = (event: KeyboardEvent, active: ActiveEditorMention | null): boolean => {
    if (event.isComposing) return false;
    if (active !== null) {
      if (rows.length > 0) {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          setPicker((current) => ({
            ...current,
            mention: active,
            picked: current.picked < 0 ? 0 : (current.picked + 1) % rows.length,
          }));
          return true;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          setPicker((current) => ({
            ...current,
            mention: active,
            picked:
              current.picked < 0
                ? rows.length - 1
                : (current.picked - 1 + rows.length) % rows.length,
          }));
          return true;
        }
        if (event.key === "Enter" || event.key === "Tab") {
          event.preventDefault();
          choose(Math.min(Math.max(picker.picked, 0), rows.length - 1), active);
          return true;
        }
      }
      if (event.key === "Escape") {
        event.preventDefault();
        clearMention();
        return true;
      }
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        const step = event.key === "ArrowRight" ? 1 : scopes.length - 1;
        if (active.query === "" && scopes.length > 1) {
          event.preventDefault();
          setPicker((current) => {
            const currentScope = scopes.includes(current.scope) ? current.scope : "all";
            return {
              mention: active,
              scope: scopes[(scopes.indexOf(currentScope) + step) % scopes.length] ?? "all",
              picked: 0,
            };
          });
          return true;
        }
        clearMention();
        return false;
      }
      if (CARET_KEYS.has(event.key)) clearMention();
    }
    if (event.key === "Escape" && speech.blocksSubmission) {
      event.preventDefault();
      speech.cancel();
      return true;
    }
    return false;
  };

  const placeholder =
    props.thread !== undefined
      ? props.topicRecipient === undefined
        ? gt`Reply in this topic…`
        : gt`Keep going, ${{ assistant: props.topicRecipient }} will receive it…`
      : `发消息到 ${room.title}`;
  const canSubmit =
    !sending &&
    !uploadsPending &&
    (speech.blocksSubmission || text.trim() !== "" || staged.length > 0 || fileRefs.length > 0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the assistant popover on outside click or Escape
  useEffect(() => {
    if (!assistantPickerOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (
        assistantPickerRef.current !== null &&
        !assistantPickerRef.current.contains(event.target as Node)
      ) {
        setAssistantPickerOpen(false);
      }
    };
    const onKeyDownGlobal = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAssistantPickerOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDownGlobal);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDownGlobal);
    };
  }, [assistantPickerOpen]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes composer tray DOM size to keep --mx-composer-height synced on the parent container
  useEffect(() => {
    const tray = trayRef.current;
    const parent = tray?.parentElement;
    if (tray === null || parent === null || parent === undefined) return;
    const syncHeight = () => {
      const height = Math.ceil(tray.getBoundingClientRect().height);
      if (height > 0) {
        parent.style.setProperty("--mx-composer-height", `${height}px`);
      }
    };
    syncHeight();
    const unobserve = observeResize(tray, syncHeight);
    return () => {
      unobserve();
      parent.style.removeProperty("--mx-composer-height");
    };
  }, []);

  return (
    <div className="mx-composer-tray" ref={trayRef}>
      {open && picker.mention !== null && (
        <MentionPicker
          id={pickerId}
          sections={sections}
          scopes={scopes}
          scope={activeScope}
          picked={picker.picked}
          assistantOf={(id) => assistantOf(space, id)}
          onScope={changeScope}
          onPick={choose}
          onHover={(index) => setPicker((current) => ({ ...current, picked: index }))}
        />
      )}
      <ComposerSurface.Shell>
        <ComposerSurface.Host>
          <div className="mx-composer">
            {props.replyTo !== undefined && props.replyTo !== null && (
              <div className="mx-replying">
                <div className="mx-quote">
                  <b>{speakerName(space, props.replyTo.by, props.userName)}</b>
                  <span>
                    {oneLine(props.replyTo.text) || props.replyTo.task?.title || "[图片]"}
                  </span>
                </div>
                <button type="button" aria-label="取消回复" onClick={props.onCancelReply}>
                  <XIcon />
                </button>
              </div>
            )}
            {fileRefs.length > 0 && (
              <div className="mx-pending-refs" aria-label="已引用文件">
                {fileRefs.map((ref) => (
                  <span
                    key={ref.path}
                    className="mx-file-ref group"
                    data-tip={ref.path}
                    data-tip-pos="above"
                  >
                    <PierreEntryIcon
                      pathValue={ref.path}
                      kind="file"
                      theme={resolvedTheme}
                      className="size-4 shrink-0"
                    />
                    <span className="mx-file-ref-name">{ref.name}</span>
                    <button
                      type="button"
                      className="mx-file-ref-remove"
                      aria-label={`移除引用 ${ref.name}`}
                      onClick={() =>
                        setFileRefs((current) => current.filter((entry) => entry.path !== ref.path))
                      }
                    >
                      <XIcon />
                    </button>
                  </span>
                ))}
              </div>
            )}
            {staged.length > 0 && (
              <div className="mx-pending-staged" aria-label="待发送附件">
                {images.map((image) => {
                  const upload = uploadsByImageId[image.id];
                  const failed = upload?.status === "failed";
                  const progress =
                    upload?.status === "uploading" ? Math.round(upload.progress * 100) : null;
                  return (
                    <div
                      key={image.id}
                      className="mx-staged-pic"
                      data-kind={upload?.status}
                      data-tip={failed ? (upload?.reasonMessage ?? "上传失败") : image.name}
                      data-tip-pos="above"
                    >
                      <img src={image.previewUrl} alt={image.name} />
                      {progress !== null && <span className="mx-pic-veil">{progress}%</span>}
                      {failed && environmentId !== null && (
                        <button
                          type="button"
                          className="mx-pic-veil"
                          onClick={() => retryAttachmentUpload({ environmentId, image })}
                        >
                          重试
                        </button>
                      )}
                      <button
                        type="button"
                        className="mx-pic-remove"
                        aria-label={`移除图片 ${image.name}`}
                        onClick={() => removeStaged(image)}
                      >
                        <XIcon />
                      </button>
                    </div>
                  );
                })}
                {files.map((file) => {
                  const upload = uploadsByImageId[file.id];
                  const failed = upload?.status === "failed";
                  const progress =
                    upload?.status === "uploading" ? Math.round(upload.progress * 100) : null;
                  return (
                    <span
                      key={file.id}
                      className="mx-staged-file"
                      data-kind={upload?.status}
                      data-tip={file.name}
                      data-tip-pos="above"
                    >
                      <PierreEntryIcon
                        pathValue={file.name}
                        kind="file"
                        theme={resolvedTheme}
                        className="size-4 shrink-0"
                      />
                      <span className="mx-staged-file-name">{file.name}</span>
                      <span className="mx-staged-file-size">{formatBytes(file.sizeBytes)}</span>
                      {failed && environmentId !== null ? (
                        <button
                          type="button"
                          className="mx-staged-file-retry"
                          onClick={() => retryAttachmentUpload({ environmentId, image: file })}
                        >
                          重试
                        </button>
                      ) : progress !== null ? (
                        <span className="mx-staged-file-state">{progress}%</span>
                      ) : failed ? (
                        <span className="mx-staged-file-state">失败</span>
                      ) : null}
                      <button
                        type="button"
                        className="mx-file-ref-remove"
                        aria-label={`移除文件 ${file.name}`}
                        onClick={() => removeStaged(file)}
                      >
                        <XIcon />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
            <div ref={editorWrapRef}>
              <MessengerPromptEditor
                ref={editorRef}
                initialText=""
                knownAssistants={knownAssistants}
                placeholder={placeholder}
                isEmpty={text.length === 0}
                thread={props.thread}
                open={open}
                pickerId={pickerId}
                picked={picker.picked}
                onTextChange={handleTextChange}
                onMentionChange={(next) => syncMention(next, false)}
                onKeyDown={onKeyDown}
                onSend={(queue) => void send(queue ? { queue: true } : undefined)}
                onPasteFiles={(pasted) => void takeFiles(pasted)}
                onDropFiles={(dropped) => void takeFiles(dropped)}
                onFocus={() => {
                  if (composerHandleRef) {
                    composerHandleRef.current = composerHandle;
                  }
                }}
                onBlur={() => clearMention()}
              />
            </div>
            {speech.preview ? (
              <p
                aria-label="实时转写"
                className="mx-3 mb-3 flex max-h-32 flex-col-reverse overflow-y-auto rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap"
              >
                <span>
                  {speech.preview.committed}
                  <span className="text-muted-foreground">{speech.preview.tentative}</span>
                </span>
              </p>
            ) : null}
            <div className="mx-composer-bar">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="附件"
                data-tip="附件"
                data-tip-pos="below"
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => attachInputRef.current?.click()}
              >
                <PaperclipIcon className="translate-y-px" />
              </Button>
              {selectedChannelAssistant !== undefined && (
                <div className="mx-composer-assistant-wrap" ref={assistantPickerRef}>
                  <button
                    type="button"
                    className="mx-composer-assistant-btn"
                    aria-label="选择应答助手"
                    aria-haspopup="listbox"
                    aria-expanded={assistantPickerOpen}
                    data-open={assistantPickerOpen || undefined}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => setAssistantPickerOpen((current) => !current)}
                  >
                    <AssistantFace assistant={selectedChannelAssistant} size={18} />
                    <span className="mx-composer-assistant-name">
                      {selectedChannelAssistant.name}
                    </span>
                    <ChevronDownIcon className="mx-composer-assistant-chevron" aria-hidden="true" />
                  </button>
                  {assistantPickerOpen && (
                    <div
                      className="mx-composer-assistant-pop"
                      role="listbox"
                      aria-label="选择应答助手"
                      onMouseDown={(event) => event.preventDefault()}
                    >
                      <div className="mx-composer-assistant-head">
                        <span>应答助手</span>
                        <span>频道内 {channelAssistants.length} 位</span>
                      </div>
                      <div className="mx-composer-assistant-list">
                        {channelAssistants.map((assistant) => {
                          const selected = assistant.id === selectedChannelAssistant.id;
                          return (
                            <button
                              key={assistant.id}
                              type="button"
                              role="option"
                              aria-selected={selected}
                              className="mx-composer-assistant-opt"
                              data-selected={selected || undefined}
                              onClick={() => {
                                setChannelSelectedAssistant(room.id, assistant.id);
                                setAssistantPickerOpen(false);
                                editorRef.current?.focus();
                              }}
                            >
                              <AssistantFace assistant={assistant} size={22} />
                              <span className="mx-composer-assistant-opt-info">
                                <span className="mx-composer-assistant-opt-name">
                                  {assistant.name}
                                </span>
                                {assistant.canDispatch && (
                                  <span className="mx-composer-assistant-opt-badge">默认</span>
                                )}
                              </span>
                              <CheckIcon
                                className="mx-composer-assistant-opt-check"
                                aria-hidden="true"
                              />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
              <div className="ms-auto flex items-center gap-1">
                {speech.state.phase !== "idle" ? (
                  <ComposerSpeechRecordingPill
                    state={speech.state}
                    progress={null}
                    finishShortcutLabel={dictationShortcutLabel}
                    cancelShortcutLabel="Esc"
                    level={speech.level}
                    recordingStartedAt={speech.recordingStartedAt}
                    disabled={sending}
                    onStart={() => void speech.start()}
                    onStop={() => void speech.stop()}
                    onCancel={speech.cancel}
                    onSkipPostProcessing={speech.skipPostProcessing}
                  />
                ) : null}
                {speech.available ? (
                  <ComposerSpeechButton
                    state={speech.state}
                    shortcutLabel={dictationShortcutLabel}
                    disabled={sending}
                    onStart={() => void speech.start()}
                  />
                ) : null}
                <VoiceInputSetup
                  environmentId={speech.transcriptionEnvironmentId}
                  open={speech.setup.open}
                  step={speech.setup.step}
                  status={speech.status}
                  model={speech.setup.model}
                  language={speech.setup.language}
                  downloading={speech.setup.downloading}
                  error={speech.setup.error}
                  onOpenChange={speech.setup.setOpen}
                  onRetryCatalog={speech.setup.retryCatalog}
                  onDownload={() => void speech.setup.download()}
                  onCancelDownload={() => void speech.setup.cancelDownload()}
                  onStartRecording={() => void speech.setup.startRecording()}
                />
                <button
                  type="button"
                  className={cn(
                    "relative isolate flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full shadow-xs transition-all duration-150 enabled:cursor-pointer enabled:inset-shadow-control-highlight hover:scale-105 active:inset-shadow-control-pressed active:shadow-none disabled:pointer-events-none disabled:shadow-none disabled:hover:scale-100 sm:h-8 sm:w-8 [&_svg]:pointer-events-none",
                    stageBackdropVariant
                      ? "bg-transparent text-white enabled:shadow-black/24 enabled:hover:brightness-110 disabled:opacity-64"
                      : "bg-message-action text-message-action-foreground enabled:shadow-message-action/24 hover:bg-message-action-hover disabled:bg-foreground/12 disabled:text-muted-foreground",
                  )}
                  aria-label="发送"
                  {...(props.sessionBusy === true
                    ? { "data-tip": gt`Send (⌘↵ / Ctrl+↵ to queue)`, "data-tip-pos": "below" }
                    : {})}
                  disabled={!canSubmit}
                  onClick={(event) =>
                    void send(event.metaKey || event.ctrlKey ? { queue: true } : undefined)
                  }
                >
                  {stageBackdropVariant ? (
                    <span className="pointer-events-none absolute inset-0 -z-10" aria-hidden="true">
                      <StageBackdropButtonArt variant={stageBackdropVariant} />
                    </span>
                  ) : null}
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                    <path
                      d="M7 11.5V2.5M7 2.5L3 6.5M7 2.5L11 6.5"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </div>
            </div>
          </div>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
      <input
        ref={attachInputRef}
        type="file"
        multiple
        aria-label="选择附件"
        className="hidden"
        tabIndex={-1}
        onChange={(event) => {
          void takeFiles(Array.from(event.target.files ?? []));
          event.target.value = "";
        }}
      />
    </div>
  );
}
