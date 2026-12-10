import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { brief } from "./prompt.ts";

export type BotNoteSection = "done" | "lessons" | "background";

export interface BotAssistantNotes {
  readonly assistantId: string;
  readonly path: string;
  readonly done: ReadonlyArray<string>;
  readonly lessons: ReadonlyArray<string>;
  readonly background: ReadonlyArray<string>;
  readonly raw: string;
}

const SECTION_HEADINGS: Record<BotNoteSection, string> = {
  done: "## Done",
  lessons: "## Lessons",
  background: "## Background",
};

const safeId = (raw: string) => raw.replace(/[^a-zA-Z0-9_-]/g, "_");

export function parseNotesMarkdown(
  assistantId: string,
  filePath: string,
  raw: string,
): BotAssistantNotes {
  const done: Array<string> = [];
  const lessons: Array<string> = [];
  const background: Array<string> = [];
  let section: BotNoteSection | null = null;
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (/^##\s+Done$/i.test(trimmed)) {
      section = "done";
      continue;
    }
    if (/^##\s+Lessons$/i.test(trimmed)) {
      section = "lessons";
      continue;
    }
    if (/^##\s+Background$/i.test(trimmed)) {
      section = "background";
      continue;
    }
    if (section === null) continue;
    const match = /^-\s+(.+)$/.exec(trimmed);
    if (match?.[1] === undefined) continue;
    const text = match[1].trim();
    if (text === "") continue;
    if (section === "done") done.push(text);
    else if (section === "lessons") lessons.push(text);
    else background.push(text);
  }
  return { assistantId, path: filePath, done, lessons, background, raw };
}

export function serializeNotesMarkdown(
  assistantName: string,
  notes: Pick<BotAssistantNotes, "done" | "lessons" | "background">,
): string {
  const lines: Array<string> = [`# ${assistantName} 笔记`];
  const emit = (section: BotNoteSection, items: ReadonlyArray<string>) => {
    if (items.length === 0) return;
    lines.push("", SECTION_HEADINGS[section], "");
    for (const item of items) lines.push(`- ${item}`);
  };
  emit("done", notes.done);
  emit("lessons", notes.lessons);
  emit("background", notes.background);
  return `${lines.join("\n")}\n`;
}

export function formatNoteLine(text: string, dateIso: string, sourceRef?: string): string {
  const mmdd = dateIso.slice(5, 10) || "00-00";
  const cleaned = brief(text.replace(/\s+/g, " "), 240);
  return sourceRef ? `${mmdd} ${cleaned} · ${sourceRef}` : `${mmdd} ${cleaned}`;
}

/** Compact prompt block: newest lessons/background (up to 20 each) + recent done (up to 10). */
export function formatNotesForPrompt(notes: BotAssistantNotes): string {
  const parts: Array<string> = [];
  if (notes.lessons.length > 0) {
    parts.push("### Lessons（经验与避坑）");
    for (const line of notes.lessons.slice(-20)) parts.push(`- ${line}`);
  }
  if (notes.background.length > 0) {
    parts.push("### Background（背景与偏好）");
    for (const line of notes.background.slice(-20)) parts.push(`- ${line}`);
  }
  if (notes.done.length > 0) {
    parts.push("### Done（最近做过的事）");
    for (const line of notes.done.slice(-10)) parts.push(`- ${line}`);
  }
  return parts.join("\n");
}

export interface BotMemoryDeps {
  readonly baseDir: string;
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly platform: (typeof HostProcess.Platform)["Service"];
}

export const makeBotMemory = Effect.fn("BotMemory.make")(function* (deps: BotMemoryDeps) {
  const { baseDir, fs, path, platform } = deps;
  const writes = yield* KeyedLock.make<string>();
  const dir = path.join(baseDir, "bot", "assistant-memory");
  const fileOf = (assistantId: string) => path.join(dir, `${safeId(assistantId)}.md`);

  const writeAtomic = (filePath: string, contents: string) =>
    writeFileStringAtomically({ filePath, contents }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HostProcess.Platform, platform),
      Effect.catchCause((cause) => Effect.logError(`Could not save notes ${filePath}`, cause)),
    );

  const read = Effect.fn("BotMemory.read")(function* (assistantId: string) {
    const filePath = fileOf(assistantId);
    const raw = yield* fs.readFileString(filePath).pipe(Effect.orElseSucceed(() => ""));
    return parseNotesMarkdown(assistantId, filePath, raw);
  });

  const append = Effect.fn("BotMemory.append")(
    function* (input: {
      readonly assistantId: string;
      readonly assistantName: string;
      readonly section: BotNoteSection;
      readonly text: string;
      readonly dateIso: string;
      readonly sourceRef?: string;
    }) {
      const current = yield* read(input.assistantId);
      const line = formatNoteLine(input.text, input.dateIso, input.sourceRef);
      const existing = current[input.section];
      if (existing.includes(line)) return current;
      const nextList = [...existing, line].slice(-200);
      const next: BotAssistantNotes = {
        ...current,
        [input.section]: nextList,
      };
      const serialized = serializeNotesMarkdown(input.assistantName, next);
      yield* fs.makeDirectory(dir, { recursive: true }).pipe(Effect.orElseSucceed(() => undefined));
      yield* writeAtomic(current.path, serialized);
      return { ...next, raw: serialized };
    },
    (effect, input) => writes.withLock(fileOf(input.assistantId), effect),
  );

  const fix = Effect.fn("BotMemory.fix")(
    function* (input: {
      readonly assistantId: string;
      readonly assistantName: string;
      readonly section: "lessons" | "background";
      readonly match: string;
      readonly replacement?: string;
      readonly dateIso: string;
      readonly sourceRef?: string;
    }) {
      const current = yield* read(input.assistantId);
      const needle = input.match.trim();
      if (needle === "") return { updated: false, notes: current };
      const list = current[input.section];
      const index = list.findIndex((entry) => entry.includes(needle));
      if (index < 0) return { updated: false, notes: current };
      const nextList =
        input.replacement === undefined || input.replacement.trim() === ""
          ? list.filter((_, i) => i !== index)
          : list.map((entry, i) =>
              i === index
                ? formatNoteLine(input.replacement!, input.dateIso, input.sourceRef)
                : entry,
            );
      const next: BotAssistantNotes = {
        ...current,
        [input.section]: nextList,
      };
      const serialized = serializeNotesMarkdown(input.assistantName, next);
      yield* fs.makeDirectory(dir, { recursive: true }).pipe(Effect.orElseSucceed(() => undefined));
      yield* writeAtomic(current.path, serialized);
      return { updated: true, notes: { ...next, raw: serialized } };
    },
    (effect, input) => writes.withLock(fileOf(input.assistantId), effect),
  );

  const writeRaw = Effect.fn("BotMemory.writeRaw")(
    function* (assistantId: string, raw: string) {
      const filePath = fileOf(assistantId);
      yield* fs.makeDirectory(dir, { recursive: true }).pipe(Effect.orElseSucceed(() => undefined));
      yield* writeAtomic(filePath, raw);
      return parseNotesMarkdown(assistantId, filePath, raw);
    },
    (effect, assistantId) => writes.withLock(fileOf(assistantId), effect),
  );

  return {
    fileOf,
    read,
    append,
    fix,
    writeRaw,
  };
});
