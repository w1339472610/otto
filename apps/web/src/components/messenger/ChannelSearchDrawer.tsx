import { ChevronLeftIcon, MessageSquareIcon, SearchIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  adaptBotSearchMessages,
  buildSearchSnippet,
  searchSpaceMessages,
  tokenizeSearchQuery,
  type ChatSearchHit,
  type ChatSearchScope,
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
  const [remoteState, setRemoteState] = useState<{
    readonly requestKey: string;
    readonly hits: ReadonlyArray<ChatSearchHit> | null;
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
  const requestKey = `${scope}:${targetRoomId ?? "*"}:${trimmed}`;

  const localResult = searchSpaceMessages(space, {
    query: trimmed,
    roomId: targetRoomId,
  });

  const searchMessagesFn = !demo ? botSpace?.searchMessages : undefined;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces server-side full-history search beyond the live snapshot cap
  useEffect(() => {
    if (trimmed === "" || searchMessagesFn === undefined) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void searchMessagesFn({
        query: trimmed,
        ...(targetRoomId === undefined ? {} : { channelId: targetRoomId }),
        limit: 80,
      }).then((result) => {
        if (cancelled) return;
        setRemoteState(
          result === null
            ? { requestKey, hits: null, total: 0 }
            : {
                requestKey,
                hits: adaptBotSearchMessages(space, result.messages, trimmed),
                total: result.total,
              },
        );
      });
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, targetRoomId, requestKey, searchMessagesFn, space]);

  const remoteSettled = remoteState !== null && remoteState.requestKey === requestKey;
  const searching = trimmed !== "" && searchMessagesFn !== undefined && !remoteSettled;
  const useRemote = remoteSettled && remoteState.hits !== null;
  const hits = useRemote ? remoteState.hits : localResult.hits;
  const total = useRemote ? remoteState.total : localResult.total;
  const roomTitleById = new Map(space.rooms.map((item) => [item.id, item.title] as const));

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
          className="mx-botset-circle"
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
            placeholder={scope === "room" ? `在「${room.title}」中搜索…` : "在全部对话中搜索…"}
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
          {trimmed !== "" && (
            <span className="mx-search-count" role="status">
              {searching && !useRemote ? "搜索中…" : `${total} 条结果`}
            </span>
          )}
        </div>
      </div>

      <div className="mx-media-scroll mx-search-results">
        {trimmed === "" ? (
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
                      {segments.length > 0
                        ? segments.map((seg) =>
                            seg.match ? (
                              <mark key={seg.key} className="mx-search-mark">
                                {seg.text}
                              </mark>
                            ) : (
                              <span key={seg.key}>{seg.text}</span>
                            ),
                          )
                        : "（非文本消息）"}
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
