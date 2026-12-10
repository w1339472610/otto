import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, type ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { BOT_REF_KEYWORDS, splitBotMentions } from "@t3tools/shared/botMentions";
import { useGT } from "gt-react";
import { useTheme } from "~/hooks/useTheme";
import { BotMentionPill } from "./BotMentionPill";
import {
  globalRightPanelRef,
  hostRightPanel,
  useRightPanelStore,
  type FileSurfaceWorkspace,
} from "~/rightPanelStore";
import { useProjects, useQuietThreadShell } from "~/state/entities";
import {
  BellIcon,
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  FileTextIcon,
  ForwardIcon,
  LinkIcon,
  ListChecksIcon,
  ListTodoIcon,
  MessageSquareIcon,
  MoreHorizontalIcon,
  PaperclipIcon,
  PinIcon,
  ReplyIcon,
  SendIcon,
  BotIcon,
  SquareArrowOutUpRightIcon,
  ThumbsUpIcon,
  Trash2Icon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useLayoutEffect, useState, type CSSProperties, type ReactNode } from "react";

import { useAssetUrlState } from "~/assets/assetUrls";
import ChatMarkdown from "~/components/ChatMarkdown";
import {
  Menu,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "~/components/ui/menu";
import { formatBytes } from "~/lib/formatBytes";

import { CollapsibleMessageBody } from "./CollapsibleMessageBody";
import { AssistantFace, IdentityFace } from "./Faces";
import { useFlash } from "./messengerContext";
import { togglePinMessage, useMessengerUiState } from "./messengerUiStore";
import {
  ME,
  HOST,
  assistantOf,
  elapsedText,
  hhmm,
  oneLine,
  speakerName,
  stampKeys,
  stepDid,
  stepDoing,
  tally,
  TASK_WORDS,
  threadReplies,
  tookText,
  type MxActions,
  type MxChoice,
  type MxDigest,
  type MxDigestItem,
  type MxFile,
  type MxMessage,
  type MxPicture,
  type MxSession,
  type MxSpace,
  type MxTask,
} from "./messengerModel";

/** The four-point star that beats while an assistant works; grey and still when it is not. */
export function Star(props: { readonly still?: boolean }) {
  return (
    <span className="mx-star" data-still={props.still || undefined}>
      <i className={props.still ? undefined : "mx-live-beat"} aria-hidden />
    </span>
  );
}

function Chevron() {
  return (
    <span className="mx-chev">
      <ChevronRightIcon />
    </span>
  );
}

/** The message this one answers, as a line above the bubble. */
function Quote(props: {
  readonly space: MxSpace;
  readonly quoted: MxMessage;
  readonly userName: string;
}) {
  const text =
    oneLine(props.quoted.text) ||
    (props.quoted.task !== undefined ? props.quoted.task.title : "") ||
    props.quoted.files?.[0]?.attachment.name ||
    (props.quoted.pictures !== undefined && props.quoted.pictures.length > 0 ? "[图片]" : "");
  return (
    <div className="mx-quote">
      <b>{speakerName(props.space, props.quoted.by, props.userName)}</b>
      <span>{text}</span>
    </div>
  );
}

function StepList(props: { readonly trail: NonNullable<MxMessage["trail"]> }) {
  const [earlier, setEarlier] = useState(false);
  const trail = props.trail;
  const shown = earlier ? trail : trail.slice(-6);
  const hidden = trail.length - shown.length;
  const lines = stampKeys(shown.map((step) => stepDid(step)));
  return (
    <ul className="mx-steps">
      {hidden > 0 && (
        <li>
          <button type="button" className="mx-steps-earlier" onClick={() => setEarlier(true)}>
            更早的 {hidden} 步
          </button>
        </li>
      )}
      {shown.map((step, index) => {
        const line = lines[index];
        if (line === undefined) return null;
        const code = step.target !== undefined && step.k !== "think" && !step.failed;
        return (
          <li key={line.key} data-failed={step.failed || undefined}>
            {step.failed ? (
              <span className="mx-check">
                <XIcon />
              </span>
            ) : step.k === "think" ? (
              <Star still />
            ) : (
              <span className="mx-check">
                <CheckIcon />
              </span>
            )}
            {code ? (
              <>
                {line.value.slice(0, line.value.length - (step.target?.length ?? 0))}
                <code>{step.target}</code>
              </>
            ) : (
              line.value
            )}
          </li>
        );
      })}
    </ul>
  );
}

function QuoteList(props: {
  readonly space: MxSpace;
  readonly quoted: ReadonlyArray<MxMessage>;
  readonly userName: string;
}) {
  if (props.quoted.length === 0) return null;
  return (
    <>
      {props.quoted.map((item) => (
        <Quote key={item.seq} space={props.space} quoted={item} userName={props.userName} />
      ))}
    </>
  );
}

function QueuedTopicReply(props: {
  readonly space: MxSpace;
  readonly quoted: ReadonlyArray<MxMessage>;
  readonly userName: string;
  readonly onOpenSession: (() => void) | undefined;
}) {
  const gt = useGT();
  return (
    <div className="mx-bubble w-fit max-w-full">
      <QuoteList space={props.space} quoted={props.quoted} userName={props.userName} />
      <div className="flex min-h-6 flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span role="status">{gt`Queued`}</span>
        {props.onOpenSession !== undefined && (
          <button
            type="button"
            className="flex items-center gap-1.5 rounded-sm font-medium hover:underline"
            onClick={props.onOpenSession}
          >
            <FileTextIcon className="size-3.5" aria-hidden />
            {gt`Open session`}
          </button>
        )}
      </div>
    </div>
  );
}

/** An assistant's turn under way: a status line that keeps talking, then what it has said and done. */
function LiveStatus(props: {
  readonly space: MxSpace;
  readonly message: MxMessage;
  readonly now: number;
  readonly userName: string;
  readonly quoted: ReadonlyArray<MxMessage>;
  readonly onStop?: (() => void) | undefined;
}) {
  const { message, now } = props;
  const gt = useGT();
  const trail = message.trail ?? [];
  const notes = message.notes ?? [];
  const [open, setOpen] = useState(false);
  const last = trail.at(-1);
  const word =
    message.waiting === true
      ? "等你回答"
      : (message.statusText ??
        (last === undefined
          ? message.startedAt === undefined
            ? "正在思考…"
            : gt`Reading your message`
          : stepDoing(last)));
  const waited = now - (message.startedAt ?? message.at);
  const counts = tally(trail);
  return (
    <div className="mx-bubble" data-kind="live" data-filled={notes.length > 0 || undefined}>
      <QuoteList space={props.space} quoted={props.quoted} userName={props.userName} />
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <button
          type="button"
          className="mx-live-head"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <Star still={message.waiting === true} />
          <span className="mx-live-text">{word}</span>
          {waited >= (message.startedAt === undefined ? 60_000 : 1_000) && (
            <span className="mx-live-time">{elapsedText(waited)}</span>
          )}
          <Chevron />
        </button>
        {props.onStop !== undefined && (
          <button
            type="button"
            className="mx-section-link"
            style={{ marginLeft: "auto" }}
            onClick={props.onStop}
          >
            停止
          </button>
        )}
      </div>
      {open && (
        <div className="mx-work-body">
          {trail.length > 0 ? <StepList trail={trail} /> : <p>还没动手</p>}
        </div>
      )}
      {counts.length > 1 && (
        <div className="mx-tally">
          {counts.map((count) => (
            <span key={count.label}>
              {count.label} <b>{count.count}</b>
            </span>
          ))}
        </div>
      )}
      {notes.length > 0 && (
        <div className="mx-notes">
          {stampKeys(notes).map((note) => (
            <p key={note.key}>{note.value}</p>
          ))}
        </div>
      )}
      <div className="mx-skel" aria-hidden>
        <i style={{ width: notes.length > 0 ? "58%" : "76%" }} />
        <i style={{ width: "38%" }} />
      </div>
    </div>
  );
}

/** 「✓ 处理了 5s ›」 over a finished answer; opens to what it did. */
function WorkLine(props: {
  readonly message: MxMessage;
  readonly sessionTitle?: string | undefined;
  readonly onOpenSession?: (() => void) | undefined;
}) {
  const { message } = props;
  const [open, setOpen] = useState(false);
  const trail = message.trail ?? [];
  const notes = message.notes ?? [];
  const took = message.tookMs ?? 0;
  if (!(took >= 60_000 || trail.length > 0 || notes.length > 0)) return null;
  return (
    <div className="mx-work" data-open={open || undefined}>
      <button
        type="button"
        className="mx-work-head"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="mx-check">
          <CheckIcon />
        </span>
        处理了 {tookText(took)}
        <Chevron />
      </button>
      {open && (
        <div className="mx-work-body">
          {stampKeys(notes).map((note) => (
            <p key={note.key}>{note.value}</p>
          ))}
          {trail.length > 0 && <StepList trail={trail} />}
          {props.onOpenSession !== undefined && (
            <button type="button" className="mx-link" onClick={props.onOpenSession}>
              看完整过程
              <SquareArrowOutUpRightIcon />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export { TASK_WORDS };

function TaskMirrorCard(props: {
  readonly space: MxSpace;
  readonly task: MxTask;
  readonly onOpen: () => void;
}) {
  const { space, task } = props;
  const gt = useGT();
  const requesterName = assistantOf(space, task.requesterId)?.name ?? task.requesterId;
  const originRoom = space.rooms.find((candidate) => candidate.id === task.roomId);
  const source =
    originRoom?.kind === "channel"
      ? gt`Assigned by ${{ requesterName }} · From ${{ channelName: originRoom.title }}`
      : gt`Assigned by ${{ requesterName }}`;
  const status = {
    queued: gt`Queued`,
    running: gt`In progress`,
    waiting: gt`Waiting for you`,
    done: gt`Completed`,
    failed: gt`Unfinished`,
  }[task.status];
  const statusTone =
    task.status === "done"
      ? "done"
      : task.status === "failed"
        ? "failed"
        : task.status === "waiting"
          ? "warn"
          : "working";
  return (
    <button type="button" className="mx-task-mirror" onClick={props.onOpen}>
      <div className="mx-task-mirror-head">
        <span className="mx-task-mirror-title">{task.title}</span>
        <span className="mx-task-mirror-meta">
          <span className="mx-task-mirror-pill" data-tone={statusTone}>
            {task.status === "done" ? "✓ " : "● "}
            {status}
          </span>
        </span>
      </div>
      <div className="mx-task-mirror-sub">
        <span>{source}</span>
        <Chevron />
      </div>
    </button>
  );
}

/** Mira-style main-flow task bubble: dispatch shows natural copy (thread link below); report adds the compact topic chip. */
function TaskReportBubble(props: {
  readonly space: MxSpace;
  readonly message: MxMessage;
  readonly userName: string;
  readonly quoted: ReadonlyArray<MxMessage>;
  readonly actions: MxActions;
  readonly onOpen: () => void;
  readonly onExpandBody?: (() => void) | undefined;
  readonly compact?: boolean | undefined;
  readonly markdownContext: MarkdownContext;
}) {
  const { space, message } = props;
  const task = message.task;
  const showTopicChip = props.compact !== true && message.kind === "report" && task !== undefined;
  return (
    <div className="mx-bubble" data-kind={message.kind}>
      <QuoteList space={space} quoted={props.quoted} userName={props.userName} />
      {message.text !== "" && (
        <CollapsibleMessageBody onExpand={props.onExpandBody}>
          <Markdown text={message.text} context={props.markdownContext} />
        </CollapsibleMessageBody>
      )}
      {showTopicChip && (
        <button type="button" className="mx-topic-chip" onClick={props.onOpen}>
          <MessageSquareIcon className="mx-topic-chip-icon" />
          <span>{task.title}</span>
          <Chevron />
        </button>
      )}
      <Reactions
        space={space}
        message={message}
        userName={props.userName}
        actions={props.actions}
      />
    </div>
  );
}

/** The way into a topic, under the bubble it hangs under. */
function ThreadEntry(props: {
  readonly space: MxSpace;
  readonly message: MxMessage;
  readonly onOpen: () => void;
}) {
  const { space, message } = props;
  const task = message.task;
  const replies = threadReplies(space, message.seq, message.roomId);
  const doer = task === undefined ? undefined : assistantOf(space, task.doerId);
  const pending =
    task !== undefined &&
    (task.status === "running" || task.status === "queued" || task.status === "waiting");
  const failed = task?.status === "failed";
  const authors = [...new Set(replies.map((reply) => reply.by))].filter((id) => id !== ME);
  const faces =
    authors.length === 0 && doer !== undefined
      ? [doer]
      : authors
          .map((id) => assistantOf(space, id))
          .filter((assistant) => assistant !== undefined)
          .slice(0, 3);
  let label: ReactNode;
  if (pending && task !== undefined) {
    label = (
      <b data-warn={task.status !== "running" || undefined}>
        {doer?.name ?? ""} {task.status === "running" ? "工作中" : TASK_WORDS[task.status]}
      </b>
    );
  } else if (failed) {
    label = <b data-warn>{doer?.name ?? ""} 没做完</b>;
  } else if (replies.length > 0) {
    label = <b>{replies.length} 条回复</b>;
  } else {
    label = <b>{doer?.name ?? ""} 已完成</b>;
  }
  return (
    <button
      type="button"
      className="mx-thread"
      data-working={pending || undefined}
      onClick={props.onOpen}
    >
      <span className="mx-thread-avs">
        {faces.map((assistant) => (
          <AssistantFace
            key={assistant.id}
            assistant={assistant}
            size={18}
            ring
            working={pending}
          />
        ))}
      </span>
      {label}
      {replies.length > 0 && <span>最后回复 {hhmm(replies.at(-1)?.at ?? message.at)}</span>}
      <Chevron />
    </button>
  );
}

const GLYPHS: Record<string, string> = {
  在看: "👀",
  DONE: "✅",
  赞: "👍",
  收到: "🫡",
  OK: "👌",
  谢谢: "🙏",
};
const QUICK_WORDS = ["在看", "赞", "收到", "谢谢"];

function Reactions(props: {
  readonly space: MxSpace;
  readonly message: MxMessage;
  readonly userName: string;
  readonly actions: MxActions;
}) {
  const { space, message, actions } = props;
  if (message.reacts === undefined || message.reacts.length === 0) return null;
  return (
    <div className="mx-reacts">
      {message.reacts.map((react) => (
        <button
          type="button"
          key={react.word}
          className="mx-react"
          data-mine={react.who.includes(ME) || undefined}
          onClick={() => actions.toggleReaction(message.roomId, message.seq, react.word)}
        >
          <span className="mx-react-glyph">{GLYPHS[react.word] ?? "👍"}</span>
          <i />
          {react.who.map((who) => speakerName(space, who, props.userName)).join("  ")}
        </button>
      ))}
    </div>
  );
}

function Pictures(props: {
  readonly pictures: ReadonlyArray<MxPicture>;
  readonly environmentId?: EnvironmentId | undefined;
}) {
  return (
    <div className="mx-pics">
      {props.pictures.map((picture) => {
        const attachmentId =
          picture.attachment?.type === "image" ? picture.attachment.id : undefined;
        return (
          <div
            key={picture.attachment?.id ?? picture.name}
            className="mx-pic"
            style={
              picture.hue === undefined ? undefined : ({ "--pic-h": picture.hue } as CSSProperties)
            }
          >
            {picture.previewUrl !== undefined ? (
              <img src={picture.previewUrl} alt={picture.name} />
            ) : attachmentId !== undefined && props.environmentId !== undefined ? (
              <ServerPicture
                environmentId={props.environmentId}
                attachmentId={attachmentId}
                name={picture.name}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** A picture the server keeps, resolved to a URL this viewer may read. */
function ServerPicture(props: {
  readonly environmentId: EnvironmentId;
  readonly attachmentId: string;
  readonly name: string;
}) {
  const asset = useAssetUrlState(props.environmentId, {
    _tag: "attachment",
    attachmentId: props.attachmentId,
  });
  if (asset._tag !== "Success") return null;
  return <img src={asset.url} alt={props.name} loading="lazy" />;
}

function Files(props: { readonly files: ReadonlyArray<MxFile> }) {
  return (
    <div className="mx-msg-files">
      {props.files.map((file) => (
        <span
          key={file.attachment.id}
          className="mx-msg-file"
          data-tip={file.attachment.name}
          data-tip-pos="above"
        >
          <PaperclipIcon />
          <span className="mx-msg-file-name">{file.attachment.name}</span>
          <span className="mx-msg-file-size">{formatBytes(file.attachment.sizeBytes)}</span>
        </span>
      ))}
    </div>
  );
}

const DIGEST_PREVIEW_LIMIT = 5;

/** Aggregated proactive reminder / daily briefing card (replaces plain-text alert bursts). */
function DigestCard(props: {
  readonly space: MxSpace;
  readonly digest: MxDigest;
  readonly actions: MxActions;
}) {
  const { space, digest, actions } = props;
  const [expanded, setExpanded] = useState(false);
  const visibleItems = expanded ? digest.items : digest.items.slice(0, DIGEST_PREVIEW_LIMIT);
  const hiddenCount = digest.items.length - visibleItems.length;

  const navigateItem = (item: MxDigestItem): (() => void) | undefined => {
    if (item.taskId !== undefined) {
      const taskMsg = space.messages.find((candidate) => candidate.task?.id === item.taskId);
      const targetTask = taskMsg?.task;
      if (targetTask !== undefined && targetTask.recordSeq !== undefined) {
        const recordSeq = targetTask.recordSeq;
        return () => actions.openThread(targetTask.roomId, recordSeq);
      }
      if (item.channelId !== undefined && item.seq !== undefined) {
        const { channelId, seq } = item;
        return () => actions.openThread(channelId, seq);
      }
    }
    if (item.channelId !== undefined) {
      const targetChannelId = item.channelId;
      return () => actions.openRoom(targetChannelId);
    }
    return undefined;
  };

  return (
    <section className="mx-digest" data-kind={digest.kind}>
      <header>
        <span className="mx-digest-kind" data-kind={digest.kind}>
          {digest.kind === "stall" ? <BellIcon /> : <BotIcon />}
        </span>
        <div className="mx-digest-head-text">
          <h4>{digest.title}</h4>
          {digest.summary !== undefined && (
            <span className="mx-digest-summary">{digest.summary}</span>
          )}
        </div>
        <span className="mx-state-pill" data-s={digest.kind === "stall" ? "waiting" : "brand"}>
          {digest.items.length} 项
        </span>
      </header>
      <div className="mx-digest-list">
        {visibleItems.map((item, idx) => {
          const itemAssistant =
            item.assistantId === undefined ? undefined : assistantOf(space, item.assistantId);
          const onClick = navigateItem(item);
          const tone = item.tone ?? (digest.kind === "stall" ? "warn" : "info");
          const content = (
            <>
              <span className="mx-digest-lead">
                {itemAssistant !== undefined ? (
                  <span className="mx-digest-face">
                    <AssistantFace assistant={itemAssistant} size={20} />
                    <span className="mx-digest-dot" data-tone={tone} />
                  </span>
                ) : (
                  <span className="mx-digest-dot-only" data-tone={tone} />
                )}
              </span>
              <span className="mx-digest-main">
                <span className="mx-digest-title" data-tip={item.title}>
                  {item.title}
                </span>
                {item.detail !== undefined && (
                  <span className="mx-digest-detail">{item.detail}</span>
                )}
              </span>
              {item.meta !== undefined && <span className="mx-digest-meta">{item.meta}</span>}
              {onClick !== undefined && <ChevronRightIcon className="mx-digest-chev" />}
            </>
          );
          const key = `${item.taskId ?? item.channelId ?? ""}:${item.seq ?? ""}:${idx}`;
          return onClick !== undefined ? (
            <button key={key} type="button" className="mx-digest-row" onClick={onClick}>
              {content}
            </button>
          ) : (
            <div key={key} className="mx-digest-row" data-static="true">
              {content}
            </div>
          );
        })}
      </div>
      {digest.items.length > DIGEST_PREVIEW_LIMIT && (
        <footer className="mx-digest-foot">
          <button
            type="button"
            className="mx-digest-more"
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? "收起" : `展开其余 ${hiddenCount} 项`}
          </button>
        </footer>
      )}
    </section>
  );
}

/** A card the assistant asks the person to choose on. Answered, it folds to one line. */
function ChoiceCard(props: {
  readonly choice: MxChoice;
  readonly onPick?: (label: string) => void;
}) {
  const { choice } = props;
  const answered = choice.answer !== undefined;
  const [open, setOpen] = useState(false);
  const pick = props.onPick;
  return (
    <section
      className="mx-choice"
      data-answered={answered || undefined}
      data-open={open || undefined}
    >
      <header
        role={answered ? "button" : undefined}
        tabIndex={answered ? 0 : undefined}
        aria-expanded={answered ? open : undefined}
        onClick={answered ? () => setOpen((value) => !value) : undefined}
        onKeyDown={
          answered
            ? (event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setOpen((value) => !value);
                }
              }
            : undefined
        }
      >
        <span className="mx-choice-kind">
          <ListChecksIcon />
        </span>
        <h4>{choice.title}</h4>
        {answered && <span className="mx-choice-picked">{choice.answer}</span>}
        <span className="mx-state-pill" data-s={answered ? "done" : "waiting"}>
          {answered ? "已提交" : "待你选择"}
        </span>
        {answered && <Chevron />}
      </header>
      {(!answered || open) && (
        <div className="mx-choice-body">
          {choice.options.map((option) => (
            <button
              type="button"
              key={option.label}
              className="mx-opt"
              data-picked={(answered && choice.answer === option.label) || undefined}
              disabled={answered}
              onClick={pick === undefined ? undefined : () => pick(option.label)}
            >
              <span className="mx-radio" />
              <span className="mx-opt-text">
                <b>
                  {option.label}
                  {option.recommended && <span className="mx-opt-tag">推荐</span>}
                </b>
                {option.desc !== undefined && <em>{option.desc}</em>}
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/** What can be done with a message, by the bubble, on hover. */
function HoverBar(props: {
  readonly space: MxSpace;
  readonly sessions: ReadonlyArray<MxSession>;
  readonly message: MxMessage;
  readonly userName: string;
  readonly inThread: boolean;
  readonly hasThread: boolean;
  readonly onOpenThread: () => void;
  readonly actions: MxActions;
  readonly onMentionAssistant?: ((assistantId: string) => boolean) | undefined;
}) {
  const { space, message, actions } = props;
  const flash = useFlash();
  const ui = useMessengerUiState();
  const [menu, setMenu] = useState(false);
  const liked =
    message.reacts?.some((react) => react.word === "赞" && react.who.includes(ME)) === true;
  const pinned = (ui.pinnedMessageSeqs[message.roomId] ?? []).includes(message.seq);
  const task = message.task;
  const room = space.rooms.find((candidate) => candidate.id === message.roomId);
  const bindingAssistantId =
    message.by !== ME && message.by !== HOST
      ? message.by
      : room?.kind === "dm"
        ? room.assistantId
        : undefined;
  const binding =
    bindingAssistantId === undefined
      ? undefined
      : (space.bindings?.find(
          (candidate) =>
            candidate.roomId === message.roomId &&
            candidate.assistantId === bindingAssistantId &&
            candidate.thread === message.thread,
        ) ??
        space.bindings?.find(
          (candidate) =>
            candidate.roomId === message.roomId &&
            candidate.assistantId === bindingAssistantId &&
            candidate.thread === undefined,
        ));
  const canOpenSession =
    task?.sessionTitle !== undefined ||
    (binding !== undefined && actions.openThreadSession !== undefined);
  const openSession = () => {
    if (task?.sessionTitle !== undefined) {
      actions.openSession(task.id);
      return;
    }
    if (binding !== undefined && actions.openThreadSession !== undefined) {
      const assistantName = assistantOf(space, binding.assistantId)?.name ?? binding.assistantId;
      actions.openThreadSession(binding.threadId, assistantName);
    }
  };
  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      flash("复制失败");
      return;
    }
    flash(done);
  };
  const link = `/space?channel=${encodeURIComponent(message.roomId)}${
    message.thread === undefined ? "" : `&thread=${message.thread}`
  }#msg-${message.seq}`;
  const sender = speakerName(space, message.by, props.userName);
  const shareText =
    message.text.trim() !== "" ? message.text.trim() : task !== undefined ? task.title : "";
  const forwardToRoom = (targetRoomId: string, targetTitle: string) => {
    if (shareText === "") {
      flash("这条消息没有可转发的文字");
      return;
    }
    void actions.send(targetRoomId, `转发来自 ${sender}：\n${shareText}`);
    flash(`已转发到「${targetTitle}」`);
  };
  const topicLabel = props.hasThread ? "在话题中回复" : "新建话题";
  return (
    <div className="mx-acts" data-open={menu || undefined}>
      <button
        type="button"
        aria-label="赞"
        data-tip="赞"
        data-tip-pos="below"
        data-on={liked || undefined}
        onClick={() => actions.toggleReaction(message.roomId, message.seq, "赞")}
      >
        <ThumbsUpIcon />
      </button>
      <i />
      <button
        type="button"
        aria-label="回复"
        data-tip="回复"
        data-tip-pos="below"
        onClick={() => {
          actions.replyTo(message.roomId, message.seq);
          if (room?.kind !== "dm" && message.by !== ME && message.by !== HOST) {
            props.onMentionAssistant?.(message.by);
          }
        }}
      >
        <ReplyIcon />
      </button>
      {!props.inThread && (
        <button
          type="button"
          aria-label={topicLabel}
          data-tip={topicLabel}
          data-tip-pos="below"
          onClick={props.onOpenThread}
        >
          <MessageSquareIcon />
        </button>
      )}
      <Menu open={menu} onOpenChange={setMenu}>
        <MenuTrigger
          render={
            <button
              type="button"
              aria-label="更多"
              data-tip={menu ? undefined : "更多"}
              data-tip-pos="below"
              data-on={menu || undefined}
            />
          }
        >
          <MoreHorizontalIcon />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={() => void copy(shareText, "已复制文字")}>
            <CopyIcon className="size-4" />
            <MenuItemLabel>复制文字</MenuItemLabel>
          </MenuItem>
          <MenuSeparator />
          <MenuSub>
            <MenuSubTrigger>
              <ForwardIcon className="size-4" />
              <span>转发</span>
            </MenuSubTrigger>
            <MenuSubPopup>
              {space.rooms.map((target) => (
                <MenuItem key={target.id} onClick={() => forwardToRoom(target.id, target.title)}>
                  <MenuItemLabel>
                    {target.kind === "channel" ? `# ${target.title}` : target.title}
                  </MenuItemLabel>
                </MenuItem>
              ))}
            </MenuSubPopup>
          </MenuSub>
          {canOpenSession && (
            <MenuItem onClick={openSession}>
              <SquareArrowOutUpRightIcon className="size-4" />
              <MenuItemLabel>打开会话</MenuItemLabel>
            </MenuItem>
          )}
          {actions.sendToSession !== undefined && (
            <MenuSub>
              <MenuSubTrigger>
                <SendIcon className="size-4" />
                <span>发给会话</span>
              </MenuSubTrigger>
              <MenuSubPopup>
                {props.sessions.length === 0 ? (
                  <MenuItem disabled>
                    <MenuItemLabel>暂无可用会话</MenuItemLabel>
                  </MenuItem>
                ) : (
                  props.sessions.map((session) => (
                    <MenuItem
                      key={session.threadId}
                      onClick={() => {
                        if (shareText === "") {
                          flash("这条消息没有可发送的文字");
                          return;
                        }
                        actions.sendToSession?.(session.threadId, session.title, shareText);
                      }}
                    >
                      <MenuItemLabel>{session.title}</MenuItemLabel>
                    </MenuItem>
                  ))
                )}
              </MenuSubPopup>
            </MenuSub>
          )}
          <MenuSub>
            <MenuSubTrigger>
              <MoreHorizontalIcon className="size-4" />
              <span>更多</span>
            </MenuSubTrigger>
            <MenuSubPopup>
              <MenuItem
                onClick={() => {
                  togglePinMessage(message.roomId, message.seq);
                  flash(pinned ? "已取消置顶" : "已置顶消息");
                }}
              >
                <PinIcon className="size-4" />
                <MenuItemLabel>{pinned ? "取消置顶" : "置顶消息"}</MenuItemLabel>
              </MenuItem>
              <MenuItem onClick={() => void copy(link, "已复制链接")}>
                <LinkIcon className="size-4" />
                <MenuItemLabel>复制链接</MenuItemLabel>
              </MenuItem>
              <MenuItem onClick={() => flash("演示：接上功能后这里会记成一条事项")}>
                <ListTodoIcon className="size-4" />
                <MenuItemLabel>记为事项</MenuItemLabel>
              </MenuItem>
              <MenuSeparator />
              {QUICK_WORDS.map((word) => (
                <MenuItem
                  key={word}
                  onClick={() => actions.toggleReaction(message.roomId, message.seq, word)}
                >
                  <span className="mx-menu-glyph">{GLYPHS[word]}</span>
                  <MenuItemLabel>{word}</MenuItemLabel>
                </MenuItem>
              ))}
            </MenuSubPopup>
          </MenuSub>
          {(actions.recallMessage !== undefined || actions.deleteMessage !== undefined) && (
            <>
              <MenuSeparator />
              {actions.recallMessage !== undefined && (
                <MenuItem
                  variant="destructive"
                  onClick={() => actions.recallMessage?.(message.roomId, message.seq)}
                >
                  <Undo2Icon className="size-4" />
                  <MenuItemLabel>撤回</MenuItemLabel>
                </MenuItem>
              )}
              {actions.deleteMessage !== undefined && (
                <MenuItem
                  variant="destructive"
                  onClick={() => actions.deleteMessage?.(message.roomId, message.seq)}
                >
                  <Trash2Icon className="size-4" />
                  <MenuItemLabel>彻底删除</MenuItemLabel>
                </MenuItem>
              )}
            </>
          )}
        </MenuPopup>
      </Menu>
    </div>
  );
}

/**
 * What a person wrote, as they wrote it; the assistants, sessions, and topics they name are
 * picked out.
 */
function TypedText(props: {
  readonly text: string;
  readonly environmentId?: EnvironmentId | undefined;
}) {
  const { resolvedTheme } = useTheme();
  const parts = splitBotMentions(props.text);
  const labels = parts.map((part) =>
    part.type === "text"
      ? part.text
      : part.type === "name"
        ? `@${part.name}`
        : `@${BOT_REF_KEYWORDS[part.kind]}[${part.title}]`,
  );
  return (
    <div className="mx-text">
      {stampKeys(labels).map(({ key, value }, index) => {
        const part = parts[index];
        if (!part || part.type === "text") return value;
        if (part.type === "ref") {
          if (part.title.trim() === "") return value;
          const canOpenFile =
            part.kind === "file" &&
            props.environmentId !== undefined &&
            (part.title.startsWith("/") ||
              part.title.startsWith("~/") ||
              /^[a-zA-Z]:[\\/]/.test(part.title));
          const envId = props.environmentId;
          return (
            <BotMentionPill
              key={key}
              kind={part.kind}
              label={part.title}
              theme={resolvedTheme}
              onClick={
                canOpenFile && envId !== undefined
                  ? () =>
                      useRightPanelStore.getState().openFile(globalRightPanelRef(envId), part.title)
                  : undefined
              }
            />
          );
        }
        return (
          <BotMentionPill key={key} kind="assistant" label={part.name} theme={resolvedTheme} />
        );
      })}
    </div>
  );
}

interface MarkdownContext {
  readonly environmentId: EnvironmentId | undefined;
  readonly threadRef: ScopedThreadRef | undefined;
  readonly cwd: string | undefined;
}

/** An assistant's words: markdown. */
function Markdown(props: { readonly text: string; readonly context: MarkdownContext }) {
  return (
    <div className="mx-md">
      <ChatMarkdown
        text={props.text}
        cwd={props.context.cwd}
        threadRef={props.context.threadRef}
        environmentId={props.context.environmentId}
        lineBreaks
        className="wrap-anywhere"
      />
    </div>
  );
}

export interface MessageItemProps {
  readonly space: MxSpace;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly sessions?: ReadonlyArray<MxSession> | undefined;
  readonly message: MxMessage;
  readonly now: number;
  readonly userName: string;
  readonly actions: MxActions;
  /** Continues the run above it: no avatar and name, the time on hover. */
  readonly grouped?: boolean | undefined;
  /** The next message continues this run. */
  readonly joined?: boolean | undefined;
  /** Drawn inside a topic, under the task it belongs to. */
  readonly inThread?: boolean | undefined;
  readonly rootTask?: MxTask | undefined;
  /** The assistant's card this message is the answer to, drawn folded under it. */
  readonly foldedChoice?: MxChoice | undefined;
  /** The card on this message is drawn under the person's answer instead. */
  readonly choiceFolded?: boolean | undefined;
  readonly compact?: boolean | undefined;
  readonly avatarSize?: number | undefined;
  readonly onExpandBody?: (() => void) | undefined;
  readonly onOpenThread: (seq: number) => void;
  readonly onMentionAssistant?: ((assistantId: string) => boolean) | undefined;
}

/** One line of a conversation, as Mira draws it: avatar, a small name row, a bubble. */
export function MessageItem(props: MessageItemProps) {
  const { space, message, now, userName, actions } = props;
  const rootTask = props.rootTask;
  const projects = useProjects();
  const task = message.task;
  const environmentId = props.environmentId ?? undefined;
  const room = space.rooms.find((candidate) => candidate.id === message.roomId);
  const own = message.by === ME;
  const bindingAssistantId =
    !own && message.by !== HOST ? message.by : room?.kind === "dm" ? room.assistantId : undefined;
  const binding =
    bindingAssistantId === undefined
      ? undefined
      : (space.bindings?.find(
          (candidate) =>
            candidate.roomId === message.roomId &&
            candidate.assistantId === bindingAssistantId &&
            candidate.thread === message.thread,
        ) ??
        space.bindings?.find(
          (candidate) =>
            candidate.roomId === message.roomId &&
            candidate.assistantId === bindingAssistantId &&
            candidate.thread === undefined,
        ));
  // The session a message comes from: a task's, its topic's, or the assistant's in this room.
  const sessionThreadId = task?.threadId ?? props.rootTask?.threadId ?? binding?.threadId;
  const sessionRef =
    environmentId !== undefined && sessionThreadId !== undefined
      ? scopeThreadRef(environmentId, ThreadId.make(sessionThreadId))
      : undefined;
  const session = useQuietThreadShell(sessionRef ?? null);
  const sessionProject =
    environmentId !== undefined && session !== null
      ? projects.find(
          (project) => project.environmentId === environmentId && project.id === session.projectId,
        )
      : undefined;
  const sessionRoot = session?.worktreePath ?? sessionProject?.workspaceRoot;
  const sessionWorkspace: FileSurfaceWorkspace | undefined =
    sessionRoot === undefined
      ? undefined
      : {
          workspaceRoot: sessionRoot,
          threadRef: sessionRef,
          ...(sessionProject === undefined
            ? {}
            : { projectName: sessionProject.title, projectId: sessionProject.id }),
        };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps this message's session hosted in the global right panel, as a session view hosts its thread, while the message is shown
  useLayoutEffect(() => {
    if (sessionRef === undefined || environmentId === undefined) return;
    return hostRightPanel(sessionRef, globalRightPanelRef(environmentId), sessionWorkspace);
  }, [sessionRef, environmentId, sessionWorkspace]);
  if (message.by === HOST) {
    return (
      <div className="mx-sys" data-chat-msg={message.seq}>
        {message.text}
      </div>
    );
  }
  const assistant = own ? undefined : assistantOf(space, message.by);
  const queued = props.inThread === true && message.queued === true;
  const working = message.state === "working" && !queued && message.kind !== "task-mirror";
  const markdownContext: MarkdownContext = {
    environmentId,
    threadRef:
      sessionRef ?? (environmentId !== undefined ? globalRightPanelRef(environmentId) : undefined),
    cwd: sessionRoot,
  };
  const grouped = props.grouped === true;
  const quotedSeqs =
    grouped || props.compact === true
      ? []
      : message.replyToSeqs !== undefined && message.replyToSeqs.length > 0
        ? [...new Set(message.replyToSeqs)]
        : message.replyTo !== undefined
          ? [message.replyTo]
          : [];
  const quotedList = quotedSeqs
    .map((seq) => space.messages.find((item) => item.seq === seq && item.roomId === message.roomId))
    .filter((item): item is MxMessage => item !== undefined);
  const quote =
    quotedList.length > 0 && message.kind !== "text" ? (
      <QuoteList space={space} quoted={quotedList} userName={userName} />
    ) : null;
  const openThread = () => {
    if (message.kind === "task-mirror" && task !== undefined) {
      actions.openThread(task.roomId, task.recordSeq ?? message.seq);
      return;
    }
    props.onOpenThread(message.kind === "report" ? (task?.recordSeq ?? message.seq) : message.seq);
  };

  let bubble: ReactNode = null;
  if (message.kind === "task-mirror" && task !== undefined) {
    bubble = <TaskMirrorCard space={space} task={task} onOpen={openThread} />;
  } else if (message.kind === "dispatch" || message.kind === "report") {
    bubble = (
      <TaskReportBubble
        space={space}
        message={message}
        userName={userName}
        quoted={quotedList}
        actions={actions}
        onOpen={openThread}
        onExpandBody={props.onExpandBody}
        compact={props.compact === true}
        markdownContext={markdownContext}
      />
    );
  } else if (queued) {
    bubble = (
      <QueuedTopicReply
        space={space}
        quoted={quotedList}
        userName={userName}
        onOpenSession={
          rootTask?.sessionTitle !== undefined
            ? () => actions.openSession(rootTask.id)
            : binding !== undefined && actions.openThreadSession !== undefined
              ? () =>
                  actions.openThreadSession?.(
                    binding.threadId,
                    assistant?.name ?? userName,
                    room?.title,
                  )
              : undefined
        }
      />
    );
  } else if (working) {
    bubble = (
      <LiveStatus
        space={space}
        message={message}
        now={now}
        userName={userName}
        quoted={quotedList}
        onStop={
          actions.stopTurn === undefined
            ? undefined
            : () => actions.stopTurn?.(message.roomId, message.seq)
        }
      />
    );
  } else if (message.digest !== undefined) {
    bubble = (
      <div className="mx-digest-wrap">
        <DigestCard space={space} digest={message.digest} actions={actions} />
        <Reactions space={space} message={message} userName={userName} actions={actions} />
      </div>
    );
  } else if (message.kind === "answer") {
    bubble = (
      <div className="mx-bubble">
        {quote}
        <WorkLine
          message={message}
          onOpenSession={
            props.inThread && task?.sessionTitle !== undefined
              ? () => actions.openSession(task.id)
              : undefined
          }
        />
        {message.text !== "" && (
          <CollapsibleMessageBody onExpand={props.onExpandBody}>
            <Markdown text={message.text} context={markdownContext} />
          </CollapsibleMessageBody>
        )}
        {message.state === "failed" && actions.retryTurn !== undefined && (
          <div style={{ marginTop: 8 }}>
            <button
              type="button"
              className="mx-head-btn"
              onClick={() => actions.retryTurn?.(message.roomId, message.seq)}
            >
              重试这一轮
            </button>
          </div>
        )}
        <Reactions space={space} message={message} userName={userName} actions={actions} />
      </div>
    );
  } else {
    bubble = (
      <div className="mx-bubble" data-own={own || undefined}>
        {message.pictures !== undefined && (
          <Pictures pictures={message.pictures} environmentId={environmentId} />
        )}
        {message.files !== undefined && <Files files={message.files} />}
        {message.text !== "" && (
          <CollapsibleMessageBody onExpand={props.onExpandBody}>
            {assistant === undefined ? (
              <TypedText text={message.text} environmentId={environmentId} />
            ) : (
              <Markdown text={message.text} context={markdownContext} />
            )}
          </CollapsibleMessageBody>
        )}
        <Reactions space={space} message={message} userName={userName} actions={actions} />
      </div>
    );
  }

  const replies = props.inThread ? [] : threadReplies(space, message.seq, message.roomId);
  const pendingTask =
    task !== undefined &&
    (task.status === "running" || task.status === "queued" || task.status === "waiting");
  const showThread =
    props.compact !== true &&
    !props.inThread &&
    message.kind !== "report" &&
    message.kind !== "task-mirror" &&
    (replies.length > 0 || pendingTask);
  const showChoice =
    message.choice !== undefined &&
    !props.choiceFolded &&
    !own &&
    message.choice.answer === undefined;
  return (
    <div
      className="mx-msg"
      data-chat-msg={message.seq}
      data-own={own || undefined}
      data-ai={assistant !== undefined || undefined}
      data-grouped={grouped || undefined}
      data-joined={props.joined || undefined}
      data-live={(working && !own) || undefined}
    >
      <div className="mx-gutter">
        {grouped ? (
          <span className="mx-gtime">{hhmm(message.at)}</span>
        ) : assistant === undefined ? (
          <IdentityFace
            id={message.by}
            size={props.avatarSize ?? 32}
            assistants={space.assistants}
            userName={userName}
            working={working}
          />
        ) : (
          (() => {
            const room = space.rooms.find((candidate) => candidate.id === message.roomId);
            const canMentionByContext =
              room?.kind !== "dm" && props.onMentionAssistant !== undefined;
            const label = speakerName(space, message.by, userName);
            const tip = canMentionByContext
              ? `左键设置 · 右键 @${label}`
              : `点击打开 ${label} 设置`;
            return (
              <button
                type="button"
                className="mx-avatar-btn"
                aria-label={
                  canMentionByContext ? `打开 ${label} 设置，右键 @ ${label}` : `打开 ${label} 设置`
                }
                data-tip={tip}
                data-tip-pos="below"
                onClick={() => actions.openAssistantSettings?.(assistant.id)}
                onContextMenu={
                  canMentionByContext
                    ? (event) => {
                        event.preventDefault();
                        props.onMentionAssistant?.(assistant.id);
                      }
                    : undefined
                }
              >
                <IdentityFace
                  id={message.by}
                  size={props.avatarSize ?? 32}
                  assistants={space.assistants}
                  userName={userName}
                  working={working}
                />
              </button>
            );
          })()
        )}
      </div>
      <div className="mx-body">
        {!grouped && (
          <div className="mx-meta">
            <span className="mx-name">{speakerName(space, message.by, userName)}</span>
            {assistant !== undefined && <span className="mx-tag">助手</span>}
            {assistant !== undefined && !queued && <span>为你</span>}
            {working && !own && message.kind !== "dispatch" ? (
              <span className="mx-replying-now">
                {message.waiting === true ? "等你回答" : "正在回复"}
              </span>
            ) : (
              <span className="mx-time">{hhmm(message.at)}</span>
            )}
            {props.inThread && !queued && !own && props.rootTask?.sessionTitle !== undefined && (
              <button
                type="button"
                className="mx-open-session-pill"
                onClick={() => actions.openSession(props.rootTask?.id ?? "")}
              >
                <FileTextIcon />
                打开会话
              </button>
            )}
          </div>
        )}
        <div className="mx-lead">
          <div className="mx-rowline">
            {bubble}
            {!props.compact && (
              <HoverBar
                space={space}
                sessions={props.sessions ?? []}
                message={message}
                userName={userName}
                inThread={props.inThread === true}
                hasThread={showThread || message.kind === "report"}
                onOpenThread={openThread}
                actions={actions}
                onMentionAssistant={props.onMentionAssistant}
              />
            )}
          </div>
          {showChoice && (
            <ChoiceCard
              choice={message.choice as MxChoice}
              onPick={(label) => actions.answer(message.roomId, message.seq, label)}
            />
          )}
          {own && props.foldedChoice !== undefined && <ChoiceCard choice={props.foldedChoice} />}
          {showThread && <ThreadEntry space={space} message={message} onOpen={openThread} />}
        </div>
      </div>
    </div>
  );
}
