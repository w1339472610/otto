import { ChevronLeftIcon, ChevronRightIcon, FocusIcon, GitBranchIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  buildChannelTimeline,
  collectConnectedTopicIds,
  timelineFilterActors,
  type TimelineStep,
  type TimelineTopic,
  type TimelineTopicStatus,
} from "./channelTimeline";
import { IdentityFace } from "./Faces";
import { useFlash } from "./messengerContext";
import { listTime, speakerName, type MxActions, type MxRoom, type MxSpace } from "./messengerModel";

type ViewMode = "aggregate" | "expandAll";
type StatusFilter = "all" | TimelineTopicStatus;

interface LayoutRowBase {
  readonly topic: TimelineTopic;
  readonly y: number;
  readonly h: number;
}

interface TopicLayoutRow extends LayoutRowBase {
  readonly kind: "topic";
}

interface StepLayoutRow extends LayoutRowBase {
  readonly kind: "step";
  readonly step: TimelineStep;
  readonly isTopStep: boolean;
}

type LayoutRow = TopicLayoutRow | StepLayoutRow;

interface SvgRailPath {
  readonly key: string;
  readonly kind: "main" | "topic" | "quote" | "sub";
  readonly color: string;
  readonly width: number;
  readonly d: string;
  readonly tid?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly muted?: boolean | undefined;
}

interface SvgRailDot {
  readonly key: string;
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly fill: string;
  readonly ring?: boolean | undefined;
  readonly muted?: boolean | undefined;
}

interface HoverCardState {
  readonly topicId: string;
  readonly heading: string;
  readonly time: string;
  readonly seq: number;
  readonly threadSeq?: number | undefined;
  readonly recordSeq: number;
  readonly sub: string;
  readonly detail: string;
  readonly canArchiveTaskId?: string | undefined;
  readonly left: number;
  readonly top: number;
}

const TOPIC_ROW_H = 46;
const STEP_ROW_H = 32;
const X_MAIN = 12;
const LANE_GAP = 14;
const MAX_ACTIVE_LANES = 3;
const POPOVER_OPEN_DELAY_MS = 400;
const POPOVER_HIDE_DELAY_MS = 150;

/** Builds a vertical-then-compact-S-curve SVG path so long vertical spans never become diagonal slashes. */
function gitBranchUpPath(xFrom: number, yFrom: number, xTo: number, yTo: number): string {
  const dy = yFrom - yTo;
  const curveH = Math.min(18, Math.max(10, dy));
  const yCurveStart = yTo + curveH;
  const segments = [`M ${xFrom} ${yFrom}`];
  if (yFrom > yCurveStart + 0.5) {
    segments.push(`L ${xFrom} ${yCurveStart}`);
  }
  segments.push(`C ${xFrom} ${yTo + curveH * 0.45}, ${xTo} ${yTo + curveH * 0.55}, ${xTo} ${yTo}`);
  return segments.join(" ");
}

function gitMergeUpPath(xFrom: number, yFrom: number, xTo: number, yTo: number): string {
  const curveH = Math.max(10, yFrom - yTo);
  return `M ${xFrom} ${yFrom} C ${xFrom} ${yFrom - curveH * 0.55}, ${xTo} ${yTo + curveH * 0.45}, ${xTo} ${yTo}`;
}

const STATUS_TONE: Readonly<Record<TimelineTopicStatus, string>> = {
  waiting: "var(--warning, #d97706)",
  progress: "var(--info, #3b82f6)",
  done: "var(--success, #16a34a)",
};

const TOPIC_RAIL_PALETTE = [
  "var(--chart-1, #38bdf8)",
  "var(--chart-4, #a78bfa)",
  "var(--chart-2, #34d399)",
  "var(--chart-3, #fb923c)",
  "var(--chart-5, #f472b6)",
  "var(--info, #60a5fa)",
] as const;

export function ChannelTimelineDrawer(props: {
  readonly space: MxSpace;
  readonly room: MxRoom;
  readonly now: number;
  readonly userName: string;
  readonly actions: MxActions;
  readonly onJumpToMessage: (seq: number, thread?: number) => void;
  readonly onClose: () => void;
}) {
  const { space, room, now, userName, actions, onJumpToMessage, onClose } = props;
  const flash = useFlash();

  const [mode, setMode] = useState<ViewMode>("aggregate");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [actorFilter, setActorFilter] = useState<string | null>(null);
  const [focusedTopicId, setFocusedTopicId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [hoverQuotePair, setHoverQuotePair] = useState<readonly [string, string] | null>(null);
  const [hoverCard, setHoverCard] = useState<HoverCardState | null>(null);
  const popoverTimerRef = useRef<number | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears pending hover-popover timeout on unmount
  useEffect(() => {
    return () => {
      if (popoverTimerRef.current !== null) {
        window.clearTimeout(popoverTimerRef.current);
        popoverTimerRef.current = null;
      }
    };
  }, []);

  const allTopics = buildChannelTimeline(space, room.id);
  const filterActors = timelineFilterActors(allTopics);

  const waitingCount = allTopics.filter((topic) => topic.status === "waiting").length;
  const progressCount = allTopics.filter((topic) => topic.status === "progress").length;
  const doneCount = allTopics.filter((topic) => topic.status === "done").length;

  const focusedTopic =
    focusedTopicId !== null ? allTopics.find((topic) => topic.id === focusedTopicId) : undefined;
  const focusedChainIds =
    focusedTopic !== undefined ? collectConnectedTopicIds(allTopics, focusedTopic.id) : null;

  const visibleTopics = allTopics.filter((topic) => {
    if (focusedChainIds !== null) return focusedChainIds.has(topic.id);
    if (statusFilter !== "all" && topic.status !== statusFilter) return false;
    if (actorFilter !== null && !topic.actors.includes(actorFilter)) return false;
    return true;
  });

  const isTopicExpanded = (id: string) =>
    focusedChainIds !== null || mode === "expandAll" || expandedIds.has(id);

  // Dynamic Git lane allocation:
  // - Lane 0 = main spine (all collapsed `done` topics live cleanly on one line).
  // - Active (`progress` / `waiting`) topics each get a live lane (1..MAX_ACTIVE_LANES) extending to the top.
  // - Expanded `done` topics temporarily open into lane 1 to show steps and merge back into lane 0.
  const activeVisibleTopics = visibleTopics.filter((topic) => topic.status !== "done");
  const laneByTopicId = new Map<string, number>();
  [...activeVisibleTopics].reverse().forEach((topic, index) => {
    laneByTopicId.set(topic.id, Math.min(index + 1, MAX_ACTIVE_LANES));
  });
  const maxActiveLane = Math.min(activeVisibleTopics.length, MAX_ACTIVE_LANES);
  const anyExpandedDone = visibleTopics.some(
    (topic) => topic.status === "done" && isTopicExpanded(topic.id),
  );
  const totalLanes = Math.max(maxActiveLane, anyExpandedDone ? 1 : 0);
  const railW = X_MAIN + totalLanes * LANE_GAP + 16;

  // Compute vertical layout: time flows bottom -> top, so expanded steps grow UPWARD above topic row.
  const rows: LayoutRow[] = [];
  let yCursor = 0;
  for (const topic of visibleTopics) {
    if (isTopicExpanded(topic.id)) {
      topic.steps.forEach((step, stepIndex) => {
        rows.push({
          kind: "step",
          topic,
          step,
          isTopStep: stepIndex === 0,
          y: yCursor + STEP_ROW_H / 2,
          h: STEP_ROW_H,
        });
        yCursor += STEP_ROW_H;
      });
    }
    rows.push({
      kind: "topic",
      topic,
      y: yCursor + TOPIC_ROW_H / 2,
      h: TOPIC_ROW_H,
    });
    yCursor += TOPIC_ROW_H;
  }

  const totalH = Math.max(yCursor, 40);
  const paths: SvgRailPath[] = [];
  const dots: SvgRailDot[] = [];

  if (rows.length > 0) {
    const firstRow = rows[0]!;
    const lastRow = rows[rows.length - 1]!;
    paths.push({
      key: "main-spine",
      kind: "main",
      color: "var(--border)",
      width: 1.5,
      d: `M ${X_MAIN} ${Math.max(6, firstRow.y - 16)} L ${X_MAIN} ${lastRow.y + 12}`,
    });
  }

  const topicRowById = new Map<string, TopicLayoutRow>();
  const topRowByTopicId = new Map<string, LayoutRow>();
  const stepRowsByTopicId = new Map<string, StepLayoutRow[]>();
  for (const row of rows) {
    if (row.kind === "topic") {
      topicRowById.set(row.topic.id, row);
      if (!topRowByTopicId.has(row.topic.id)) {
        topRowByTopicId.set(row.topic.id, row);
      }
    } else {
      const list = stepRowsByTopicId.get(row.topic.id);
      if (list === undefined) stepRowsByTopicId.set(row.topic.id, [row]);
      else list.push(row);
      if (row.isTopStep) {
        topRowByTopicId.set(row.topic.id, row);
      }
    }
  }

  // Assign a stable per-topic rail color in chronological order (oldest -> newest) so adjacent
  // topics always alternate colors and quoted derivatives contrast with their source topic.
  const topicColorById = new Map<string, string>();
  for (let i = allTopics.length - 1; i >= 0; i -= 1) {
    const topic = allTopics[i]!;
    const chronologicalIndex = allTopics.length - 1 - i;
    let colorIndex = chronologicalIndex % TOPIC_RAIL_PALETTE.length;
    if (topic.quotedFromTopicId !== undefined) {
      const sourceColor = topicColorById.get(topic.quotedFromTopicId);
      if (sourceColor === TOPIC_RAIL_PALETTE[colorIndex]) {
        colorIndex = (colorIndex + 1) % TOPIC_RAIL_PALETTE.length;
      }
    }
    topicColorById.set(topic.id, TOPIC_RAIL_PALETTE[colorIndex]!);
  }

  for (const topic of visibleTopics) {
    const topicRow = topicRowById.get(topic.id);
    if (topicRow === undefined) continue;
    const stepRows = stepRowsByTopicId.get(topic.id) ?? [];
    const expanded = stepRows.length > 0;
    const topRow = topRowByTopicId.get(topic.id) ?? topicRow;
    const color = topicColorById.get(topic.id) ?? STATUS_TONE[topic.status];
    const srcRow =
      topic.quotedFromTopicId !== undefined ? topicRowById.get(topic.quotedFromTopicId) : undefined;

    if (topic.status !== "done") {
      // Live Git branch in its own lane, extending smoothly up to the top.
      const lane = laneByTopicId.get(topic.id) ?? 1;
      const lx = X_MAIN + lane * LANE_GAP;
      const yFork = srcRow !== undefined ? srcRow.y : topicRow.y + 18;
      const forkPath = gitBranchUpPath(X_MAIN, yFork, lx, topicRow.y);
      paths.push({
        key: srcRow !== undefined ? `quote:${srcRow.topic.id}:${topic.id}` : `live:${topic.id}`,
        kind: srcRow !== undefined ? "quote" : "topic",
        tid: topic.id,
        from: srcRow?.topic.id,
        to: srcRow !== undefined ? topic.id : undefined,
        color,
        width: 1.75,
        d: `${forkPath} L ${lx} 6`,
      });
      dots.push({
        key: `dot-live:${topic.id}`,
        cx: lx,
        cy: topicRow.y,
        r: 3.8,
        fill: color,
        ring: true,
      });
      for (const sr of stepRows) {
        dots.push({
          key: `dot-step:${topic.id}:${sr.step.seq}`,
          cx: lx,
          cy: sr.y,
          r: 2.6,
          fill: color,
          ring: true,
        });
      }
      continue;
    }

    if (!expanded) {
      // Collapsed done topic: ONE clean line — just a commit dot on the main spine.
      dots.push({
        key: `dot-main:${topic.id}`,
        cx: X_MAIN,
        cy: topicRow.y,
        r: 3.5,
        fill: color,
        ring: true,
      });
      continue;
    }

    // Expanded done topic: branch smoothly into lane 1 for its steps, then merge back into main.
    const lx = X_MAIN + LANE_GAP;
    const yFork = srcRow !== undefined ? srcRow.y : topicRow.y + 15;
    const yMerge = topRow.y - 14;
    const forkPath = gitBranchUpPath(X_MAIN, yFork, lx, topicRow.y);
    const mergePath = gitMergeUpPath(lx, topRow.y, X_MAIN, yMerge);
    paths.push({
      key: srcRow !== undefined ? `quote:${srcRow.topic.id}:${topic.id}` : `out:${topic.id}`,
      kind: srcRow !== undefined ? "quote" : "topic",
      tid: topic.id,
      from: srcRow?.topic.id,
      to: srcRow !== undefined ? topic.id : undefined,
      color,
      width: 1.65,
      d: `${forkPath} L ${lx} ${topRow.y}`,
    });
    paths.push({
      key: `merge:${topic.id}`,
      kind: "topic",
      tid: topic.id,
      color,
      width: 1.65,
      d: mergePath,
    });
    dots.push({
      key: `dot-topic:${topic.id}`,
      cx: lx,
      cy: topicRow.y,
      r: 3.5,
      fill: color,
      ring: true,
    });
    for (const sr of stepRows) {
      dots.push({
        key: `dot-step:${topic.id}:${sr.step.seq}`,
        cx: lx,
        cy: sr.y,
        r: 2.5,
        fill: color,
        ring: true,
      });
    }
    dots.push({
      key: `dot-merge:${topic.id}`,
      cx: X_MAIN,
      cy: yMerge,
      r: 2.3,
      fill: color,
    });
  }

  const clearPopoverTimer = () => {
    if (popoverTimerRef.current !== null) {
      window.clearTimeout(popoverTimerRef.current);
      popoverTimerRef.current = null;
    }
  };

  const scheduleHidePopover = (immediate = false) => {
    clearPopoverTimer();
    if (immediate) {
      setHoverCard(null);
      return;
    }
    popoverTimerRef.current = window.setTimeout(() => {
      setHoverCard(null);
      popoverTimerRef.current = null;
    }, POPOVER_HIDE_DELAY_MS);
  };

  const openPopoverForRow = (anchor: HTMLElement, row: LayoutRow) => {
    clearPopoverTimer();
    const rect = anchor.getBoundingClientRect();
    const cardWidth = 268;
    const left = Math.max(8, Math.min(window.innerWidth - cardWidth - 8, rect.left + 54));
    const top =
      rect.bottom + 148 > window.innerHeight ? Math.max(8, rect.top - 144) : rect.bottom + 4;

    if (row.kind === "topic") {
      const topic = row.topic;
      const actorNames = topic.actors.map((id) => speakerName(space, id, userName)).join(" · ");
      const canArchiveTaskId =
        topic.task !== undefined &&
        !topic.isArchived &&
        (topic.task.status === "done" || topic.task.status === "failed")
          ? topic.task.id
          : undefined;
      setHoverCard({
        topicId: topic.id,
        heading: topic.title,
        time: listTime(topic.latestAt, now),
        seq: topic.latestSeq,
        recordSeq: topic.recordSeq,
        sub: `参与：${actorNames}${topic.quotedLabel ? `  |  ${topic.quotedLabel}` : ""}`,
        detail: topic.summary,
        canArchiveTaskId,
        left,
        top,
      });
      return;
    }

    const { step, topic } = row;
    setHoverCard({
      topicId: topic.id,
      heading: speakerName(space, step.actorId, userName),
      time: listTime(step.at, now),
      seq: step.seq,
      threadSeq: step.threadSeq,
      recordSeq: topic.recordSeq,
      sub: topic.title,
      detail: step.detail,
      left,
      top,
    });
  };

  const handleRowEnter = (anchor: HTMLElement, row: LayoutRow) => {
    if (row.kind === "topic") {
      if (row.topic.quotedFromTopicId !== undefined) {
        setHoverQuotePair([row.topic.quotedFromTopicId, row.topic.id]);
      } else {
        const derived = visibleTopics.find((item) => item.quotedFromTopicId === row.topic.id);
        if (derived !== undefined) {
          setHoverQuotePair([row.topic.id, derived.id]);
        }
      }
    }
    clearPopoverTimer();
    // Once a card is showing, sliding to a neighbouring row swaps it instantly; only the first open waits.
    if (hoverCard !== null) {
      openPopoverForRow(anchor, row);
      return;
    }
    popoverTimerRef.current = window.setTimeout(() => {
      popoverTimerRef.current = null;
      if (anchor.isConnected) openPopoverForRow(anchor, row);
    }, POPOVER_OPEN_DELAY_MS);
  };

  const handleRowLeave = () => {
    setHoverQuotePair(null);
    if (hoverCard === null) {
      clearPopoverTimer();
      return;
    }
    scheduleHidePopover(false);
  };

  const toggleTopicFocus = (topicId: string) => {
    setHoverQuotePair(null);
    scheduleHidePopover(true);
    setFocusedTopicId((prev) => (prev === topicId ? null : topicId));
  };

  const toggleTopicExpand = (topicId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(topicId)) next.delete(topicId);
      else next.add(topicId);
      return next;
    });
  };

  const filterDefs: ReadonlyArray<{
    readonly key: StatusFilter;
    readonly label: string;
    readonly dotColor?: string;
  }> = [
    { key: "all", label: `全部 ${allTopics.length}` },
    { key: "waiting", label: `${waitingCount} 待拍板`, dotColor: STATUS_TONE.waiting },
    { key: "progress", label: `${progressCount} 推进中`, dotColor: STATUS_TONE.progress },
    { key: "done", label: `${doneCount} 已收尾`, dotColor: STATUS_TONE.done },
  ];

  return (
    <aside className="mx-drawer mx-media-drawer" data-kind="timeline" aria-label="话题脉络">
      <div className="mx-media-head">
        <button
          type="button"
          className="mx-icon-btn mx-mobile-only-btn mx-mobile-back-btn"
          aria-label="返回"
          onClick={onClose}
        >
          <ChevronLeftIcon className="size-4" />
        </button>
        <div className="mx-media-head-title flex min-w-0 flex-1 items-center gap-2">
          <GitBranchIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate font-medium">话题脉络</span>
        </div>
        <nav className="mx-tl-mode-switch" role="tablist" aria-label="展开视图">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "aggregate"}
            className="mx-tl-mode-btn"
            data-active={mode === "aggregate" || undefined}
            onClick={() => {
              setMode("aggregate");
              scheduleHidePopover(true);
            }}
          >
            聚合
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "expandAll"}
            className="mx-tl-mode-btn"
            data-active={mode === "expandAll" || undefined}
            onClick={() => {
              setMode("expandAll");
              scheduleHidePopover(true);
            }}
          >
            展开全部
          </button>
        </nav>
        <button type="button" className="mx-icon-btn" aria-label="关闭话题脉络" onClick={onClose}>
          <XIcon className="size-4" />
        </button>
      </div>

      {allTopics.length > 0 && (
        <div className="mx-tl-filter-bar">
          <div className="mx-tl-filter-pills" role="group" aria-label="按状态筛选">
            {filterDefs.map((item) => (
              <button
                key={item.key}
                type="button"
                className="mx-tl-filter-btn"
                data-active={statusFilter === item.key || undefined}
                onClick={() => setStatusFilter(item.key)}
              >
                {item.dotColor !== undefined && (
                  <span
                    className="mx-tl-filter-dot"
                    style={{ background: item.dotColor }}
                    aria-hidden="true"
                  />
                )}
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          {filterActors.length > 0 && (
            <div className="mx-tl-actor-filters" role="group" aria-label="按助手筛选">
              {filterActors.slice(0, 6).map((actorId) => {
                const name = speakerName(space, actorId, userName);
                const active = actorFilter === actorId;
                return (
                  <button
                    key={actorId}
                    type="button"
                    className="mx-tl-actor-btn"
                    data-active={active || undefined}
                    aria-label={`只看 ${name} 参与的话题`}
                    data-tip={`只看 ${name} 参与的话题`}
                    data-tip-pos="below"
                    onClick={() => setActorFilter((prev) => (prev === actorId ? null : actorId))}
                  >
                    <IdentityFace
                      id={actorId}
                      size={18}
                      assistants={space.assistants}
                      userName={userName}
                    />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {focusedTopic !== undefined && (
        <div className="mx-tl-focus-bar" role="status">
          <span
            className="mx-tl-filter-dot"
            style={{
              background: topicColorById.get(focusedTopic.id) ?? STATUS_TONE[focusedTopic.status],
            }}
            aria-hidden="true"
          />
          <span className="mx-tl-focus-label">
            聚焦：{focusedTopic.title}
            {focusedChainIds !== null && focusedChainIds.size > 1
              ? `（含关联 ${focusedChainIds.size} 条）`
              : ""}
          </span>
          <button
            type="button"
            className="mx-tl-focus-clear"
            onClick={() => setFocusedTopicId(null)}
          >
            退出聚焦
          </button>
        </div>
      )}

      <div className="mx-tl-scroll">
        {allTopics.length === 0 ? (
          <div className="mx-tl-empty">
            <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <GitBranchIcon className="size-5" />
            </div>
            <p className="text-sm font-medium text-foreground">还没有话题脉络</p>
            <p className="max-w-[260px] text-xs leading-relaxed text-muted-foreground">
              在对话中派发任务、展开话题或引用消息衍生新事项后，这里会自动按时间串联成脉络图。
            </p>
          </div>
        ) : visibleTopics.length === 0 ? (
          <div className="mx-tl-empty-filter">
            <span>当前筛选下暂无话题</span>
            <button
              type="button"
              className="mx-tl-reset-link"
              onClick={() => {
                setStatusFilter("all");
                setActorFilter(null);
              }}
            >
              查看全部
            </button>
          </div>
        ) : (
          <div className="mx-tl-canvas">
            <svg
              className="mx-tl-svg"
              width={railW}
              height={totalH}
              viewBox={`0 0 ${railW} ${totalH}`}
              aria-hidden="true"
            >
              {paths.map((path) => {
                const isQuoteHi =
                  path.kind === "quote" &&
                  hoverQuotePair !== null &&
                  path.from === hoverQuotePair[0] &&
                  path.to === hoverQuotePair[1];
                return (
                  <path
                    key={path.key}
                    className="mx-tl-rail-path"
                    data-hi={isQuoteHi || undefined}
                    data-muted={!isQuoteHi && path.muted ? "true" : undefined}
                    d={path.d}
                    stroke={path.color}
                    strokeWidth={path.width}
                  />
                );
              })}
              {dots.map((dot) => (
                <circle
                  key={dot.key}
                  cx={dot.cx}
                  cy={dot.cy}
                  r={dot.r}
                  fill={dot.fill}
                  stroke={dot.ring ? "var(--mx-panel)" : undefined}
                  strokeWidth={dot.ring ? 1.8 : undefined}
                  opacity={dot.muted ? 0.62 : 1}
                />
              ))}
            </svg>

            {rows.map((row) => {
              const dimmed = hoverQuotePair !== null && !hoverQuotePair.includes(row.topic.id);
              if (row.kind === "step") {
                const { step, topic } = row;
                return (
                  <button
                    key={`step:${topic.id}:${step.seq}`}
                    type="button"
                    className="mx-tl-step-row"
                    data-dim={dimmed || undefined}
                    onMouseEnter={(event) => handleRowEnter(event.currentTarget, row)}
                    onMouseLeave={handleRowLeave}
                    onClick={() => {
                      scheduleHidePopover(true);
                      onJumpToMessage(step.seq, step.threadSeq);
                    }}
                  >
                    <span className="mx-tl-rail-slot" style={{ width: railW }} aria-hidden="true" />
                    <span className="mx-tl-step-av">
                      <IdentityFace
                        id={step.actorId}
                        size={18}
                        assistants={space.assistants}
                        userName={userName}
                        working={step.working}
                      />
                    </span>
                    <span className="mx-tl-step-title" data-waiting={step.waiting || undefined}>
                      {step.title}
                    </span>
                    <span className="mx-tl-row-meta">{listTime(step.at, now)}</span>
                  </button>
                );
              }

              const topic = row.topic;
              const open = isTopicExpanded(topic.id);
              const badgeLabel =
                topic.status === "waiting"
                  ? "待拍板"
                  : topic.status === "done" && topic.isFailed
                    ? "未完成"
                    : topic.status === "done" && open
                      ? "已收尾"
                      : undefined;

              return (
                <div
                  key={`topic:${topic.id}`}
                  className="mx-tl-topic-row"
                  data-status={topic.status}
                  data-dim={dimmed || undefined}
                  data-focused={focusedTopic?.id === topic.id || undefined}
                  onMouseEnter={(event) => handleRowEnter(event.currentTarget, row)}
                  onMouseLeave={handleRowLeave}
                >
                  <button
                    type="button"
                    className="mx-tl-rail-hit"
                    style={{ width: railW }}
                    aria-label={
                      focusedTopic?.id === topic.id
                        ? `退出聚焦 ${topic.title}`
                        : `聚焦线路 ${topic.title}`
                    }
                    data-tip={focusedTopic?.id === topic.id ? "退出聚焦" : "只看这条线"}
                    data-tip-pos="below"
                    onClick={() => toggleTopicFocus(topic.id)}
                  />
                  <button
                    type="button"
                    className="mx-tl-topic-main"
                    aria-expanded={open}
                    onClick={() => {
                      scheduleHidePopover(true);
                      if (focusedChainIds !== null || mode === "expandAll") {
                        onJumpToMessage(topic.recordSeq);
                      } else {
                        toggleTopicExpand(topic.id);
                      }
                    }}
                  >
                    <span className="mx-tl-avatar-stack">
                      {topic.actors.slice(0, 3).map((actorId, index) => (
                        <span
                          key={actorId}
                          className="mx-tl-av-item"
                          data-waiting={
                            topic.status === "waiting" && index === 0 ? "true" : undefined
                          }
                          style={{ zIndex: 10 - index }}
                        >
                          {topic.status === "progress" && index === 0 && (
                            <svg className="mx-tl-spinner" viewBox="0 0 28 28" aria-hidden="true">
                              <circle
                                cx="14"
                                cy="14"
                                r="12.5"
                                fill="none"
                                stroke="var(--info, #3b82f6)"
                                strokeOpacity="0.22"
                                strokeWidth="1.6"
                              />
                              <circle
                                cx="14"
                                cy="14"
                                r="12.5"
                                fill="none"
                                stroke="var(--info, #3b82f6)"
                                strokeWidth="1.8"
                                strokeLinecap="round"
                                strokeDasharray="22 58"
                              />
                            </svg>
                          )}
                          <IdentityFace
                            id={actorId}
                            size={22}
                            assistants={space.assistants}
                            userName={userName}
                          />
                        </span>
                      ))}
                    </span>
                    <span className="mx-tl-row-content">
                      <span className="mx-tl-row-line1">
                        <span className="mx-tl-row-title">{topic.title}</span>
                        {badgeLabel !== undefined && (
                          <span
                            className={
                              topic.status === "waiting" ? "mx-tl-row-badge" : "mx-tl-row-done"
                            }
                          >
                            {badgeLabel}
                          </span>
                        )}
                      </span>
                      {topic.quotedLabel !== undefined && (
                        <span className="mx-tl-quote-chip">↩ {topic.quotedLabel}</span>
                      )}
                    </span>
                    <span className="mx-tl-row-meta">
                      <span>{topic.steps.length} 步</span>
                      <ChevronRightIcon
                        className="mx-tl-chev size-3"
                        data-open={open || undefined}
                        aria-hidden="true"
                      />
                    </span>
                  </button>
                  <button
                    type="button"
                    className="mx-tl-focus-btn"
                    data-active={focusedTopic?.id === topic.id || undefined}
                    aria-label={
                      focusedTopic?.id === topic.id
                        ? `退出聚焦 ${topic.title}`
                        : `只看 ${topic.title}`
                    }
                    data-tip={focusedTopic?.id === topic.id ? "退出聚焦" : "只看此线"}
                    data-tip-pos="below"
                    onClick={() => toggleTopicFocus(topic.id)}
                  >
                    <FocusIcon className="size-3.5" />
                  </button>
                </div>
              );
            })}

            <div className="mx-tl-foot-hint">
              点左侧节点聚焦单线 · 点话题展开步骤 · 已收尾归入主线
            </div>
          </div>
        )}
      </div>

      {hoverCard !== null && (
        <div
          className="mx-tl-popover"
          role="tooltip"
          style={{ left: hoverCard.left, top: hoverCard.top }}
          onMouseEnter={clearPopoverTimer}
          onMouseLeave={() => scheduleHidePopover(false)}
        >
          <div className="mx-tl-pop-head">
            <span className="mx-tl-pop-who">{hoverCard.heading}</span>
            <span className="mx-tl-pop-meta">
              {hoverCard.time} · #{hoverCard.seq}
            </span>
          </div>
          {hoverCard.sub !== "" && <div className="mx-tl-pop-sub">{hoverCard.sub}</div>}
          <div className="mx-tl-pop-desc">{hoverCard.detail}</div>
          <div className="mx-tl-pop-foot">
            <div className="flex items-center gap-3">
              {hoverCard.canArchiveTaskId !== undefined && (
                <button
                  type="button"
                  className="mx-tl-pop-action"
                  onClick={() => {
                    actions.archiveTask(hoverCard.canArchiveTaskId!, true);
                    flash("已标记为已收尾");
                    scheduleHidePopover(true);
                  }}
                >
                  标记已收尾
                </button>
              )}
              <button
                type="button"
                className="mx-tl-pop-action"
                onClick={() => toggleTopicFocus(hoverCard.topicId)}
              >
                {focusedTopic?.id === hoverCard.topicId ? "退出聚焦" : "只看此线"}
              </button>
              <button
                type="button"
                className="mx-tl-pop-action"
                onClick={() => {
                  actions.openThread(room.id, hoverCard.recordSeq);
                  scheduleHidePopover(true);
                }}
              >
                打开话题
              </button>
            </div>
            <button
              type="button"
              className="mx-tl-pop-action"
              onClick={() => {
                onJumpToMessage(hoverCard.seq, hoverCard.threadSeq);
                scheduleHidePopover(true);
              }}
            >
              跳到 #{hoverCard.seq}
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
