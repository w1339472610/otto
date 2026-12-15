import {
  ME,
  TASK_WORDS,
  oneLine,
  resolveTopicState,
  threadReplies,
  type MxMessage,
  type MxSpace,
  type MxTask,
} from "./messengerModel";

export type TimelineTopicStatus = "waiting" | "progress" | "done";

export interface TimelineStep {
  readonly seq: number;
  readonly threadSeq?: number | undefined;
  readonly actorId: string;
  readonly at: number;
  readonly title: string;
  readonly detail: string;
  readonly waiting: boolean;
  readonly working: boolean;
}

export interface TimelineTopic {
  readonly id: string;
  readonly roomId: string;
  readonly recordSeq: number;
  readonly originSeq: number;
  readonly latestSeq: number;
  readonly latestAt: number;
  readonly status: TimelineTopicStatus;
  readonly isFailed: boolean;
  readonly isArchived: boolean;
  readonly title: string;
  readonly summary: string;
  readonly actors: ReadonlyArray<string>;
  /** Steps ordered newest first (index 0 renders at the top of the upward branch). */
  readonly steps: ReadonlyArray<TimelineStep>;
  readonly task?: MxTask | undefined;
  readonly quotedFromTopicId?: string | undefined;
  readonly quotedSeq?: number | undefined;
  readonly quotedLabel?: string | undefined;
}

function truncateText(text: string, maxLen: number): string {
  const clean = oneLine(text);
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1))}…`;
}

function messageHasWaitingSignal(message: MxMessage): boolean {
  if (message.waiting === true) return true;
  if (message.choice !== undefined && message.choice.answer === undefined) return true;
  return false;
}

function messageStepTitle(message: MxMessage, task?: MxTask): string {
  const statusText = message.statusText?.trim();
  if (statusText && statusText !== "") return truncateText(statusText, 48);
  const text = oneLine(message.text);
  if (text !== "") return truncateText(text, 48);
  const lastNote = message.notes?.at(-1)?.trim();
  if (lastNote && lastNote !== "") return truncateText(lastNote, 48);
  if (message.kind === "dispatch" && task !== undefined) {
    return truncateText(task.title, 48);
  }
  if (message.kind === "report" && task !== undefined) {
    if (task.result && task.result.trim() !== "") return truncateText(task.result, 48);
    return `${TASK_WORDS[task.status]} · ${truncateText(task.title, 36)}`;
  }
  if (task?.step !== undefined) {
    return truncateText(task.step.label, 48);
  }
  if (message.state === "working") return "处理中…";
  return `#${message.seq}`;
}

function messageStepDetail(message: MxMessage, task?: MxTask): string {
  const text = oneLine(message.text);
  if (text !== "") return truncateText(text, 180);
  if (task?.result && task.result.trim() !== "" && message.kind === "report") {
    return truncateText(task.result, 180);
  }
  if (task?.brief && task.brief.trim() !== "" && message.kind === "dispatch") {
    return truncateText(task.brief, 180);
  }
  const lastNote = message.notes?.at(-1)?.trim();
  if (lastNote && lastNote !== "") return truncateText(lastNote, 180);
  return messageStepTitle(message, task);
}

function quotedSeqsOf(message: MxMessage | undefined): ReadonlyArray<number> {
  if (message === undefined) return [];
  if (message.replyToSeqs !== undefined && message.replyToSeqs.length > 0) {
    return message.replyToSeqs;
  }
  return message.replyTo === undefined ? [] : [message.replyTo];
}

function resolveTaskStatus(
  space: MxSpace,
  roomId: string,
  recordSeq: number,
  task: MxTask,
  dispatchMessage: MxMessage,
  replies: ReadonlyArray<MxMessage>,
  reports: ReadonlyArray<MxMessage>,
): { readonly status: TimelineTopicStatus; readonly isArchived: boolean } {
  const topicState = resolveTopicState(space, roomId, recordSeq, {
    root: dispatchMessage,
    replies,
    tasks: [task],
  });
  if (topicState.archived) {
    return { status: "done", isArchived: true };
  }
  if (topicState.status === "waiting" || reports.some(messageHasWaitingSignal)) {
    return { status: "waiting", isArchived: false };
  }
  if (topicState.live || dispatchMessage.state === "working") {
    return { status: "progress", isArchived: false };
  }
  return { status: "done", isArchived: false };
}

function collectOrderedActors(
  stepsNewestFirst: ReadonlyArray<TimelineStep>,
  preferredLeadIds: ReadonlyArray<string | undefined>,
): ReadonlyArray<string> {
  const seen = new Set<string>();
  const ordered: string[] = [];
  const push = (id: string | undefined) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    ordered.push(id);
  };
  for (const id of preferredLeadIds) push(id);
  for (const step of stepsNewestFirst) push(step.actorId);
  return ordered;
}

interface RawTopicCandidate {
  readonly id: string;
  readonly roomId: string;
  readonly recordSeq: number;
  readonly originSeq: number;
  readonly latestSeq: number;
  readonly latestAt: number;
  readonly status: TimelineTopicStatus;
  readonly isFailed: boolean;
  readonly isArchived: boolean;
  readonly title: string;
  readonly summary: string;
  readonly actors: ReadonlyArray<string>;
  readonly steps: ReadonlyArray<TimelineStep>;
  readonly task?: MxTask | undefined;
  readonly ownedSeqs: ReadonlySet<number>;
  readonly quoteCandidates: ReadonlyArray<number>;
  readonly parentTaskId?: string | undefined;
}

/**
 * Projects a room's tasks, threaded discussions, and `replyTo` quote links into an ordered
 * timeline of topics (newest at index 0, oldest at the end).
 */
export function buildChannelTimeline(space: MxSpace, roomId: string): ReadonlyArray<TimelineTopic> {
  const roomMainMessages = space.messages
    .filter(
      (message) =>
        message.roomId === roomId && message.thread === undefined && message.superseded !== true,
    )
    .toSorted((left, right) => left.seq - right.seq);

  const mainBySeq = new Map<number, MxMessage>();
  const reportsByTaskId = new Map<string, MxMessage[]>();
  const dispatchSeqs = new Set<number>();

  for (const message of roomMainMessages) {
    mainBySeq.set(message.seq, message);
    if (message.kind === "dispatch" && message.task !== undefined) {
      dispatchSeqs.add(message.seq);
    } else if (message.kind === "report" && message.task !== undefined) {
      const existing = reportsByTaskId.get(message.task.id);
      if (existing === undefined) reportsByTaskId.set(message.task.id, [message]);
      else existing.push(message);
    }
  }

  const candidates: RawTopicCandidate[] = [];
  const consumedMainSeqs = new Set<number>();

  // 1. Task-backed topics (each `dispatch` message in main flow roots a topic).
  for (const dispatchMsg of roomMainMessages) {
    if (dispatchMsg.kind !== "dispatch" || dispatchMsg.task === undefined) continue;
    const task = dispatchMsg.task;
    const recordSeq = dispatchMsg.seq;
    const replies = threadReplies(space, recordSeq, roomId);
    const reports = reportsByTaskId.get(task.id) ?? [];
    const requestMsg = task.requestSeq !== undefined ? mainBySeq.get(task.requestSeq) : undefined;

    consumedMainSeqs.add(recordSeq);
    for (const report of reports) consumedMainSeqs.add(report.seq);

    const stepMap = new Map<number, TimelineStep>();
    if (requestMsg !== undefined && requestMsg.seq !== recordSeq) {
      stepMap.set(requestMsg.seq, {
        seq: requestMsg.seq,
        actorId: requestMsg.by,
        at: requestMsg.at,
        title: messageStepTitle(requestMsg),
        detail: messageStepDetail(requestMsg),
        waiting: messageHasWaitingSignal(requestMsg),
        working: requestMsg.state === "working",
      });
    }
    stepMap.set(dispatchMsg.seq, {
      seq: dispatchMsg.seq,
      actorId: dispatchMsg.by,
      at: dispatchMsg.at,
      title: messageStepTitle(dispatchMsg, task),
      detail: messageStepDetail(dispatchMsg, task),
      waiting: messageHasWaitingSignal(dispatchMsg),
      working: dispatchMsg.state === "working",
    });
    for (const reply of replies) {
      stepMap.set(reply.seq, {
        seq: reply.seq,
        threadSeq: recordSeq,
        actorId: reply.by,
        at: reply.at,
        title: messageStepTitle(reply, task),
        detail: messageStepDetail(reply, task),
        waiting: messageHasWaitingSignal(reply),
        working: reply.state === "working",
      });
    }
    for (const report of reports) {
      stepMap.set(report.seq, {
        seq: report.seq,
        actorId: report.by,
        at: report.at,
        title: messageStepTitle(report, task),
        detail: messageStepDetail(report, task),
        waiting: messageHasWaitingSignal(report),
        working: report.state === "working",
      });
    }

    const steps = [...stepMap.values()].toSorted((left, right) => right.seq - left.seq);
    const { status, isArchived } = resolveTaskStatus(
      space,
      roomId,
      recordSeq,
      task,
      dispatchMsg,
      replies,
      reports,
    );
    const latestStep = steps[0]!;
    const originSeq = requestMsg !== undefined ? Math.min(requestMsg.seq, recordSeq) : recordSeq;

    const preferredLeads =
      status === "progress" || status === "waiting"
        ? [task.doerId, latestStep.actorId, task.requesterId]
        : [latestStep.actorId, task.doerId, task.requesterId];
    const actors = collectOrderedActors(steps, preferredLeads);

    const summary =
      (status === "waiting" && task.blockedReason?.trim()) ||
      (status === "done" && task.result?.trim()) ||
      latestStep.detail ||
      task.brief.trim() ||
      oneLine(dispatchMsg.text) ||
      task.title;

    const ownedSeqs = new Set<number>([
      recordSeq,
      ...replies.map((reply) => reply.seq),
      ...reports.map((report) => report.seq),
    ]);
    if (requestMsg !== undefined) ownedSeqs.add(requestMsg.seq);

    const quoteCandidates = [
      ...quotedSeqsOf(requestMsg),
      ...quotedSeqsOf(dispatchMsg).filter((seq) => seq !== task.requestSeq),
    ];

    candidates.push({
      id: `task:${task.id}`,
      roomId,
      recordSeq,
      originSeq,
      latestSeq: latestStep.seq,
      latestAt: latestStep.at,
      status,
      isFailed: task.status === "failed",
      isArchived,
      title: truncateText(task.title || oneLine(dispatchMsg.text) || `话题 #${recordSeq}`, 60),
      summary: truncateText(summary, 200),
      actors,
      steps,
      task,
      ownedSeqs,
      quoteCandidates,
      parentTaskId: task.parentTaskId,
    });
  }

  // 2. Non-task threaded topics (any main-flow message that has thread replies).
  for (const rootMsg of roomMainMessages) {
    if (consumedMainSeqs.has(rootMsg.seq) || dispatchSeqs.has(rootMsg.seq)) continue;
    if (rootMsg.kind === "report") continue;
    const replies = threadReplies(space, rootMsg.seq, roomId);
    if (replies.length === 0) continue;

    const allMsgs = [rootMsg, ...replies];
    const steps: TimelineStep[] = allMsgs
      .map((msg) => ({
        seq: msg.seq,
        threadSeq: msg.seq === rootMsg.seq ? undefined : rootMsg.seq,
        actorId: msg.by,
        at: msg.at,
        title: messageStepTitle(msg),
        detail: messageStepDetail(msg),
        waiting: messageHasWaitingSignal(msg),
        working: msg.state === "working",
      }))
      .toSorted((left, right) => right.seq - left.seq);

    const status: TimelineTopicStatus = allMsgs.some(messageHasWaitingSignal)
      ? "waiting"
      : allMsgs.some((msg) => msg.state === "working")
        ? "progress"
        : "done";

    const latestStep = steps[0]!;
    const actors = collectOrderedActors(steps, [latestStep.actorId]);
    const ownedSeqs = new Set<number>(allMsgs.map((msg) => msg.seq));

    candidates.push({
      id: `thread:${rootMsg.seq}`,
      roomId,
      recordSeq: rootMsg.seq,
      originSeq: rootMsg.seq,
      latestSeq: latestStep.seq,
      latestAt: latestStep.at,
      status,
      isFailed: allMsgs.some((msg) => msg.state === "failed"),
      isArchived: false,
      title: truncateText(oneLine(rootMsg.text) || `话题 #${rootMsg.seq}`, 60),
      summary: truncateText(
        latestStep.detail || oneLine(rootMsg.text) || `话题 #${rootMsg.seq}`,
        200,
      ),
      actors,
      steps,
      ownedSeqs,
      quoteCandidates: quotedSeqsOf(rootMsg),
    });
  }

  // Sort newest first by originSeq (break ties by recordSeq descending) so chronological order
  // along the main spine flows strictly bottom -> top.
  candidates.sort(
    (left, right) => right.originSeq - left.originSeq || right.recordSeq - left.recordSeq,
  );

  // 3. Resolve quote / parent-task forks (only linking to an older topic that appears below).
  const byTaskId = new Map<
    string,
    { readonly candidate: RawTopicCandidate; readonly index: number }
  >();
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    if (candidate.task !== undefined) {
      byTaskId.set(candidate.task.id, { candidate, index: i });
    }
  }

  return candidates.map((candidate, index): TimelineTopic => {
    let quotedFromTopicId: string | undefined;
    let quotedSeq: number | undefined;
    let quotedLabel: string | undefined;

    // Prefer explicit replyTo quote link to an older topic.
    for (const targetSeq of candidate.quoteCandidates) {
      const sourceIndex = candidates.findIndex(
        (other, otherIdx) => otherIdx > index && other.ownedSeqs.has(targetSeq),
      );
      if (sourceIndex !== -1) {
        const source = candidates[sourceIndex]!;
        quotedFromTopicId = source.id;
        quotedSeq = targetSeq;
        quotedLabel = `引用 #${targetSeq} · ${truncateText(source.title, 18)}`;
        break;
      }
    }

    // Fallback: nested sub-task (`parentTaskId`) whose parent topic sits below.
    if (quotedFromTopicId === undefined && candidate.parentTaskId !== undefined) {
      const parentEntry = byTaskId.get(candidate.parentTaskId);
      if (parentEntry !== undefined && parentEntry.index > index) {
        quotedFromTopicId = parentEntry.candidate.id;
        quotedSeq = parentEntry.candidate.recordSeq;
        quotedLabel = `承接 · ${truncateText(parentEntry.candidate.title, 18)}`;
      }
    }

    return {
      id: candidate.id,
      roomId: candidate.roomId,
      recordSeq: candidate.recordSeq,
      originSeq: candidate.originSeq,
      latestSeq: candidate.latestSeq,
      latestAt: candidate.latestAt,
      status: candidate.status,
      isFailed: candidate.isFailed,
      isArchived: candidate.isArchived,
      title: candidate.title,
      summary: candidate.summary,
      actors: candidate.actors,
      steps: candidate.steps,
      ...(candidate.task === undefined ? {} : { task: candidate.task }),
      ...(quotedFromTopicId === undefined ? {} : { quotedFromTopicId }),
      ...(quotedSeq === undefined ? {} : { quotedSeq }),
      ...(quotedLabel === undefined ? {} : { quotedLabel }),
    };
  });
}

/** Unique non-`me` assistant actor ids appearing across a list of timeline topics, in frequency/recency order. */
export function timelineFilterActors(topics: ReadonlyArray<TimelineTopic>): ReadonlyArray<string> {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const topic of topics) {
    for (const actorId of topic.actors) {
      if (actorId === ME || seen.has(actorId)) continue;
      seen.add(actorId);
      result.push(actorId);
    }
  }
  return result;
}

/**
 * Returns the full connected quote/承接 chain containing `targetId` (both upstream sources and
 * downstream derivatives) so focusing a line shows its complete causal lineage.
 */
export function collectConnectedTopicIds(
  topics: ReadonlyArray<TimelineTopic>,
  targetId: string,
): ReadonlySet<string> {
  const included = new Set<string>([targetId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const topic of topics) {
      const parentId = topic.quotedFromTopicId;
      if (parentId === undefined) continue;
      if (included.has(topic.id) && !included.has(parentId)) {
        included.add(parentId);
        changed = true;
      } else if (included.has(parentId) && !included.has(topic.id)) {
        included.add(topic.id);
        changed = true;
      }
    }
  }
  return included;
}
