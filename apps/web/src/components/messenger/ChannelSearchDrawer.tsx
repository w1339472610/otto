import {
  ChevronLeftIcon,
  MessageSquareIcon,
  MessagesSquareIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  adaptBotSearchMessages,
  adaptBotSearchTopics,
  buildSearchSnippet,
  searchSpaceMessages,
  searchSpaceTopics,
  tokenizeSearchQuery,
  type ChatSearchHit,
  type ChatSearchScope,
  type ChatTopicSearchHit,
} from "./channelSearch";
import { IdentityFace } from "./Faces";
import { speakerName, type MxRoom, type MxSpace } from "./messengerModel";
import type { BotSpaceConnection } from "./useBotSpace";

function formatHitTime(at: number, now: number): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  const nowDate = new Date(now);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const sameDay =
    date.getFullYear() === nowDate.getFullYear() &&
    date.getMonth() === nowDate.getMonth() &&
    date.getDate() === nowDate.getDate();
  if (sameDay) return `${hh}:${mm}`;
  const sameYear = date.getFullYear() === nowDate.getFullYear();
  const md = `${date.getMonth() + 1}/${date.getDate()}`;
  return sameYear ? `${md} ${hh}:${mm}` : `${date.getFullYear()}/${md}`;
}

function renderSnippetSegments(segments: ReturnType<typeof buildSearchSnippet>, fallback?: string) {
  if (segments.length === 0) return fallback ?? null;
  return segments.map((seg) =>
    seg.match ? (
      <mark key={seg.key} className="mx-search-mark">
        {seg.text}
      </mark>
    ) : (
      <span key={seg.key}>{seg.text}</span>
    ),
  );
}

export function ChannelSearchDrawer(props: {
  readonly space: MxSpace;
  readonly room: MxRoom;
  readonly now: number;
  readonly userName: string;
  readonly botSpace?: BotSpaceConnection | undefined;
  readonly demo?: boolean | undefined;
  readonly onJumpToMessage: (roomId: string, seq: number, thread?: number) => void;
  readonly onClose: () => void;
}) {
  const { space, room, now, userName, botSpace, demo = false } = props;
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<ChatSearchScope>("room");
  const [topicsOnly, setTopicsOnly] = useState(false);
  const [remoteState, setRemoteState] = useState<{
    readonly requestKey: string;
    readonly hits: ReadonlyArray<ChatSearchHit> | null;
    readonly topics: ReadonlyArray<ChatTopicSearchHit> | null;
    readonly total: number;
  } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the search input when the drawer mounts
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const trimmed = query.trim();
  const tokens = tokenizeSearchQuery(trimmed);
  const targetRoomId = scope === "room" ? room.id : undefined;
  const requestKey = `${scope}:${topicsOnly ? "topics" : "messages"}:${targetRoomId ?? "*"}:${trimmed}`;

  const localMessages = topicsOnly
    ? { hits: [] as ReadonlyArray<ChatSearchHit>, total: 0 }
    : searchSpaceMessages(space, {
        query: trimmed,
        roomId: targetRoomId,
      });

  const localTopics = topicsOnly
    ? searchSpaceTopics(space, {
        query: trimmed,
        roomId: targetRoomId,
      })
    : { hits: [] as ReadonlyArray<ChatTopicSearchHit>, total: 0 };

  const searchMessagesFn = !demo ? botSpace?.searchMessages : undefined;
  const shouldFetchRemote = (trimmed !== "" || topicsOnly) && searchMessagesFn !== undefined;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces server-side full-history search beyond the live snapshot cap
  useEffect(() => {
    if (!shouldFetchRemote) return;
    let cancelled = false;
    const delayMs = trimmed === "" ? 0 : 180;
    const timer = window.setTimeout(() => {
      void searchMessagesFn({
        query: trimmed,
        ...(targetRoomId === undefined ? {} : { channelId: targetRoomId }),
        ...(topicsOnly ? { topicsOnly: true } : {}),
        limit: 80,
      }).then((result) => {
        if (cancelled) return;
        setRemoteState(
          result === null
            ? { requestKey, hits: null, topics: null, total: 0 }
            : {
                requestKey,
                hits: topicsOnly ? null : adaptBotSearchMessages(space, result.messages, trimmed),
                topics:
                  topicsOnly && result.topics !== undefined
                    ? adaptBotSearchTopics(space, result.topics)
                    : null,
                total: result.total,
              },
        );
      });
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [shouldFetchRemote, trimmed, targetRoomId, topicsOnly, requestKey, searchMessagesFn, space]);

  const remoteSettled = remoteState !== null && remoteState.requestKey === requestKey;
  const searching = shouldFetchRemote && !remoteSettled;
  const useRemote =
    remoteSettled && (topicsOnly ? remoteState.topics !== null : remoteState.hits !== null);
  const hits = useRemote ? (remoteState.hits ?? []) : localMessages.hits;
  const topicHits = useRemote ? (remoteState.topics ?? []) : localTopics.hits;
  const total = useRemote
    ? remoteState.total
    : topicsOnly
      ? localTopics.total
      : localMessages.total;
  const roomTitleById = new Map(space.rooms.map((item) => [item.id, item.title] as const));

  const searchPlaceholder = topicsOnly
    ? scope === "room"
      ? `在「${room.title}」的话题中搜索…`
      : "在全部对话的话题中搜索…"
    : scope === "room"
      ? `在「${room.title}」中搜索…`
      : "在全部对话中搜索…";

  return (
    <aside className="mx-drawer mx-search-drawer" data-kind="search" aria-label="搜索聊天记录">
      <div className="mx-media-head">
        <button
          type="button"
          className="mx-icon-btn mx-mobile-only-btn mx-mobile-back-btn"
          aria-label="返回"
          onClick={props.onClose}
        >
          <ChevronLeftIcon />
        </button>
        <div className="mx-media-head-titles">
          <strong className="mx-media-head-title">搜索聊天记录</strong>
          <span className="mx-media-head-sub">{scope === "room" ? room.title : "全部对话"}</span>
        </div>
        <button
          type="button"
          className="mx-botset-circle mx-desktop-only-action"
          aria-label="关闭搜索"
          data-tip="关闭"
          onClick={props.onClose}
        >
          <XIcon />
        </button>
      </div>

      <div className="mx-search-controls">
        <div className="mx-search-input-wrap">
          <SearchIcon className="mx-search-input-icon size-3.5" aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            className="mx-search-input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                if (query !== "") {
                  event.stopPropagation();
                  setQuery("");
                } else {
                  props.onClose();
                }
              }
            }}
            placeholder={searchPlaceholder}
            aria-label="搜索聊天记录关键词"
          />
          {query !== "" && (
            <button
              type="button"
              className="mx-search-clear"
              aria-label="清空搜索"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
            >
              <XIcon className="size-3.5" />
            </button>
          )}
        </div>

        <div className="mx-search-scope-row">
          <div className="mx-search-scope-left">
            <div className="mx-media-tabs mx-search-tabs" role="tablist" aria-label="搜索范围">
              <button
                type="button"
                role="tab"
                aria-selected={scope === "room"}
                className="mx-media-tab"
                data-on={scope === "room" || undefined}
                onClick={() => setScope("room")}
              >
                当前对话
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scope === "all"}
                className="mx-media-tab"
                data-on={scope === "all" || undefined}
                onClick={() => setScope("all")}
              >
                全部对话
              </button>
            </div>
            <button
              type="button"
              aria-pressed={topicsOnly}
              className="mx-search-filter-btn"
              data-on={topicsOnly || undefined}
              onClick={() => setTopicsOnly((value) => !value)}
            >
              <MessagesSquareIcon className="size-3" aria-hidden="true" />
              <span>只看话题</span>
            </button>
          </div>
          {(trimmed !== "" || topicsOnly) && (
            <span className="mx-search-count" role="status">
              {searching && !useRemote
                ? topicsOnly && trimmed === ""
                  ? "加载中…"
                  : "搜索中…"
                : topicsOnly
                  ? `${total} 个话题`
                  : `${total} 条结果`}
            </span>
          )}
        </div>
      </div>

      <div className="mx-media-scroll mx-search-results">
        {topicsOnly ? (
          topicHits.length === 0 ? (
            <div className="mx-media-empty">
              <MessagesSquareIcon className="size-6 opacity-40" />
              <span>
                {searching
                  ? trimmed === ""
                    ? "正在加载话题…"
                    : "正在搜索话题…"
                  : trimmed === ""
                    ? scope === "room"
                      ? "当前对话暂无话题"
                      : "全部对话暂无话题"
                    : `未找到包含「${trimmed}」的话题`}
              </span>
              {!searching && scope === "room" && space.rooms.length > 1 && (
                <button
                  type="button"
                  className="mx-search-switch-btn"
                  onClick={() => setScope("all")}
                >
                  {trimmed === "" ? "查看全部对话的话题" : "在全部对话的话题中搜索"}
                </button>
              )}
            </div>
          ) : (
            <div className="mx-search-list">
              {topicHits.map((topic) => {
                const roomTitle = roomTitleById.get(topic.roomId);
                const titleSegments = buildSearchSnippet(topic.title, tokens, 80);
                const previewSegments =
                  topic.previewText !== ""
                    ? buildSearchSnippet(topic.previewText, tokens, 110)
                    : [];
                const previewSender = speakerName(space, topic.previewBy, userName);
                return (
                  <button
                    key={topic.key}
                    type="button"
                    className="mx-search-hit"
                    onClick={() =>
                      props.onJumpToMessage(topic.roomId, topic.rootSeq, topic.rootSeq)
                    }
                  >
                    <div className="mx-search-hit-avatar">
                      <IdentityFace
                        id={topic.starterBy}
                        size={24}
                        assistants={space.assistants}
                        userName={userName}
                      />
                    </div>
                    <div className="mx-search-hit-body">
                      <div className="mx-search-hit-meta">
                        <span className="mx-search-topic-title">
                          {renderSnippetSegments(titleSegments, topic.title)}
                        </span>
                        <span className="mx-search-hit-time">
                          {formatHitTime(topic.latestAt, now)}
                        </span>
                      </div>
                      {previewSegments.length > 0 && (
                        <div className="mx-search-hit-text mx-search-topic-preview">
                          <span className="mx-search-topic-preview-by">{previewSender}：</span>
                          {renderSnippetSegments(previewSegments)}
                        </div>
                      )}
                      <div className="mx-search-topic-footer">
                        {scope === "all" && roomTitle !== undefined && (
                          <span className="mx-search-hit-badge">{roomTitle}</span>
                        )}
                        <span className="mx-search-hit-badge">
                          {topic.replyCount > 0 ? `${topic.replyCount} 条回复` : "暂无回复"}
                        </span>
                        {trimmed !== "" && topic.matchedCount > 0 && (
                          <span className="mx-search-hit-badge mx-search-hit-badge-match">
                            命中 {topic.matchedCount} 条
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
              {total > topicHits.length && (
                <div className="mx-search-more-note">
                  仅显示最近活跃的 {topicHits.length} 个话题（共 {total} 个），可输入关键词缩小范围
                </div>
              )}
            </div>
          )
        ) : trimmed === "" ? (
          <div className="mx-media-empty">
            <SearchIcon className="size-6 opacity-40" />
            <span>输入关键词搜索聊天记录</span>
            <span className="mx-media-empty-hint">
              支持多个关键词空格分隔，可搜索消息正文、任务与文件名
            </span>
          </div>
        ) : hits.length === 0 ? (
          <div className="mx-media-empty">
            <MessageSquareIcon className="size-6 opacity-40" />
            <span>{searching ? "正在搜索聊天记录…" : `未找到包含「${trimmed}」的消息`}</span>
            {!searching && scope === "room" && space.rooms.length > 1 && (
              <button
                type="button"
                className="mx-search-switch-btn"
                onClick={() => setScope("all")}
              >
                在全部对话中搜索
              </button>
            )}
          </div>
        ) : (
          <div className="mx-search-list">
            {hits.map((hit) => {
              const sender = speakerName(space, hit.by, userName);
              const roomTitle = roomTitleById.get(hit.roomId);
              const segments = buildSearchSnippet(hit.previewText, tokens);
              return (
                <button
                  key={hit.key}
                  type="button"
                  className="mx-search-hit"
                  onClick={() => props.onJumpToMessage(hit.roomId, hit.seq, hit.thread)}
                >
                  <div className="mx-search-hit-avatar">
                    <IdentityFace
                      id={hit.by}
                      size={24}
                      assistants={space.assistants}
                      userName={userName}
                    />
                  </div>
                  <div className="mx-search-hit-body">
                    <div className="mx-search-hit-meta">
                      <span className="mx-search-hit-sender">{sender}</span>
                      {scope === "all" && roomTitle !== undefined && (
                        <span className="mx-search-hit-badge">{roomTitle}</span>
                      )}
                      {hit.thread !== undefined && (
                        <span className="mx-search-hit-badge">话题</span>
                      )}
                      <span className="mx-search-hit-time">{formatHitTime(hit.at, now)}</span>
                    </div>
                    <div className="mx-search-hit-text">
                      {renderSnippetSegments(segments, "（非文本消息）")}
                    </div>
                  </div>
                </button>
              );
            })}
            {total > hits.length && (
              <div className="mx-search-more-note">
                仅显示最新的 {hits.length} 条结果（共 {total} 条），请输入更具体的关键词缩小范围
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
