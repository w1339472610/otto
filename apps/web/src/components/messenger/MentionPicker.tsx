import {
  BotIcon,
  ChevronRightIcon,
  FileTextIcon,
  LayoutGridIcon,
  ListChecksIcon,
  MessagesSquareIcon,
  ZapIcon,
} from "lucide-react";
import { type ComponentType, Fragment, useEffect, useRef } from "react";

import { AssistantFace } from "./Faces";
import { MENTION_KIND_WORDS, type MentionScope, type MentionSection } from "./mentions";
import type { MxAssistant } from "./messengerModel";

const TAB_ICON: Record<MentionScope, ComponentType> = {
  all: LayoutGridIcon,
  assistant: BotIcon,
  session: MessagesSquareIcon,
  topic: ListChecksIcon,
  file: FileTextIcon,
};

/**
 * What `@` can stand for, above the input: a tab per kind when there is more than one, the rows
 * of the open tab, and the keys that move between them. The input keeps the focus throughout.
 */
export function MentionPicker(props: {
  readonly id: string;
  readonly sections: ReadonlyArray<MentionSection>;
  readonly scopes: ReadonlyArray<MentionScope>;
  readonly scope: MentionScope;
  /** The highlighted row, counted across the sections; -1 for none. */
  readonly picked: number;
  readonly assistantOf: (id: string) => MxAssistant | undefined;
  readonly onScope: (scope: MentionScope) => void;
  readonly onPick: (index: number) => void;
  readonly onHover: (index: number) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const grouped = props.scope === "all";
  const tabs = props.scopes.length > 1;
  const layout = props.sections.map((section, index) => ({
    section,
    start: props.sections
      .slice(0, index)
      .reduce((count, earlier) => count + earlier.items.length, 0),
  }));

  const picked = props.scope === "all" ? props.picked : Math.max(props.picked, 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the highlighted row in view as the arrow keys move
  useEffect(() => {
    if (picked < 0) return;
    list.current?.querySelector('[data-on="true"]')?.scrollIntoView({ block: "nearest" });
  }, [picked]);

  return (
    <div className="mx-mention-pop" id={props.id} onMouseDown={(event) => event.preventDefault()}>
      {tabs && (
        <div className="mx-mention-tabs" role="tablist" aria-label="可 @ 的类型">
          {props.scopes.map((scope) => {
            const Icon = TAB_ICON[scope];
            const on = scope === props.scope;
            return (
              <button
                type="button"
                key={scope}
                role="tab"
                aria-selected={on}
                className="mx-mention-tab"
                data-on={on || undefined}
                onClick={() => props.onScope(scope)}
              >
                <Icon />
                <span>{MENTION_KIND_WORDS[scope]}</span>
              </button>
            );
          })}
        </div>
      )}
      <div className="mx-mention-list" role="listbox" aria-label="可 @ 的对象" ref={list}>
        {layout.length === 0 && <div className="mx-mention-empty">没有匹配项</div>}
        {layout.map(({ section, start }) => (
          <Fragment key={section.kind}>
            {grouped && (
              <div className="mx-mention-head">
                <span>{MENTION_KIND_WORDS[section.kind]}</span>
                {section.total > section.items.length && (
                  <button
                    type="button"
                    className="mx-mention-more"
                    onClick={() => props.onScope(section.kind)}
                  >
                    全部 {section.total}
                    <ChevronRightIcon />
                  </button>
                )}
              </div>
            )}
            {section.items.map((item, index) => {
              const at = start + index;
              const on = at === props.picked;
              const tag = grouped ? MENTION_KIND_WORDS[item.kind] : item.note;
              return (
                <button
                  type="button"
                  key={`${item.kind}:${item.id}`}
                  role="option"
                  id={`${props.id}-${at}`}
                  aria-selected={on}
                  aria-label={tag === undefined ? item.title : `${item.title}（${tag}）`}
                  className="mx-mention-row"
                  data-on={on || undefined}
                  onMouseMove={() => props.onHover(at)}
                  onClick={() => props.onPick(at)}
                >
                  {item.kind === "assistant" ? (
                    <AssistantFace assistant={props.assistantOf(item.id)} size={24} />
                  ) : (
                    <span className="mx-mention-icon">
                      {item.kind === "session" ? (
                        <ZapIcon />
                      ) : item.kind === "file" ? (
                        <FileTextIcon />
                      ) : (
                        <ListChecksIcon />
                      )}
                    </span>
                  )}
                  <b>{item.title}</b>
                  {tag !== undefined && <span className="mx-mention-tag">{tag}</span>}
                </button>
              );
            })}
          </Fragment>
        ))}
      </div>
      <div className="mx-mention-foot">
        <span>
          <kbd className="mx-mention-kbd">↑</kbd>
          <kbd className="mx-mention-kbd">↓</kbd>
          选择
        </span>
        <span>
          <kbd className="mx-mention-kbd">↵</kbd>
          插入
        </span>
        {tabs && (
          <span>
            <kbd className="mx-mention-kbd">←</kbd>
            <kbd className="mx-mention-kbd">→</kbd>
            切换分类
          </span>
        )}
        <span className="mx-mention-foot-hint">输入名字筛选</span>
      </div>
    </div>
  );
}
