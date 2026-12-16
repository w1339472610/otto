import type { MxAssistant } from "./messengerModel";

/** What someone can `@` in the picker: an assistant. */
export type MentionKind = "assistant";

export interface MentionItem {
  readonly kind: MentionKind;
  /** The assistant id. */
  readonly id: string;
  readonly title: string;
  /** A muted line beside the title. */
  readonly note: string | undefined;
  /** What goes into the input in place of the `@` and what was typed after it. */
  readonly insert: string;
}

/** The `@` someone is typing, if any. */
export interface Mention {
  /** Where the `@` is in the text. */
  readonly from: number;
  readonly query: string;
}

/**
 * The `@` at the caret, if any. It opens after anything but the middle of a handle like
 * `someone@example.com`, and closes on a space, another `@`, or the bracket of a mention
 * already picked.
 */
export function mentionAt(text: string, caret: number): Mention | null {
  const match = /(^|[^\w@＠])[@＠]([^\s@＠[\]]*)$/.exec(text.slice(0, caret));
  if (match === null) return null;
  const query = match[2] ?? "";
  return { from: caret - query.length - 1, query };
}

export function assistantMentions(assistants: ReadonlyArray<MxAssistant>): MentionItem[] {
  return assistants.map((assistant) => ({
    kind: "assistant",
    id: assistant.id,
    title: assistant.name,
    note: assistant.tagline,
    insert: `@${assistant.name}`,
  }));
}

/** The assistants whose name has what was typed after the `@`, a name starting with it first. */
export function matchMentions(
  items: ReadonlyArray<MentionItem>,
  query: string,
): ReadonlyArray<MentionItem> {
  const needle = query.trim().toLowerCase();
  if (needle === "") return items;
  return items
    .filter((item) => item.title.toLowerCase().includes(needle))
    .toSorted(
      (left, right) =>
        Number(!left.title.toLowerCase().startsWith(needle)) -
        Number(!right.title.toLowerCase().startsWith(needle)),
    );
}

/** Puts a picked item in place of the `@` and what followed it up to the caret. */
export function insertMention(
  text: string,
  mention: Mention,
  item: MentionItem,
  caret: number,
): { readonly text: string; readonly caret: number } {
  const after = text.slice(caret);
  const inserted = /^\s/.test(after) ? item.insert : `${item.insert} `;
  return {
    text: `${text.slice(0, mention.from)}${inserted}${after}`,
    caret: mention.from + inserted.length,
  };
}
