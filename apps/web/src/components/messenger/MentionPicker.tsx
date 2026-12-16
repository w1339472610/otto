import { useEffect, useRef } from "react";

import { AssistantFace } from "./Faces";
import type { MentionItem } from "./mentions";
import type { MxAssistant } from "./messengerModel";

/**
 * Assistants someone can `@`, in a flat pull-up list above the input. The input keeps focus
 * throughout.
 */
export function MentionPicker(props: {
  readonly id: string;
  readonly items: ReadonlyArray<MentionItem>;
  /** The highlighted row index; -1 for none. */
  readonly picked: number;
  readonly assistantOf: (id: string) => MxAssistant | undefined;
  readonly onPick: (index: number) => void;
  readonly onHover: (index: number) => void;
}) {
  const list = useRef<HTMLDivElement>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the highlighted row in view as the arrow keys move
  useEffect(() => {
    if (props.picked < 0) return;
    list.current?.querySelector('[data-on="true"]')?.scrollIntoView({ block: "nearest" });
  }, [props.picked]);

  return (
    <div className="mx-mention-pop" id={props.id} onMouseDown={(event) => event.preventDefault()}>
      <div className="mx-mention-list" role="listbox" aria-label="可 @ 的助手" ref={list}>
        {props.items.length === 0 && <div className="mx-mention-empty">没有匹配项</div>}
        {props.items.map((item, index) => {
          const on = index === props.picked;
          return (
            <button
              type="button"
              key={item.id}
              role="option"
              id={`${props.id}-${index}`}
              aria-selected={on}
              aria-label={item.note === undefined ? item.title : `${item.title}（${item.note}）`}
              className="mx-mention-row"
              data-on={on || undefined}
              onMouseMove={() => props.onHover(index)}
              onClick={() => props.onPick(index)}
            >
              <AssistantFace assistant={props.assistantOf(item.id)} size={22} />
              <b>{item.title}</b>
              {item.note !== undefined && <span className="mx-mention-tag">{item.note}</span>}
            </button>
          );
        })}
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
        <span className="mx-mention-foot-hint">输入名字筛选</span>
      </div>
    </div>
  );
}
