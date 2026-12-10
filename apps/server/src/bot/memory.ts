import type { BotMemoryHistoryEntry } from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { brief } from "./prompt.ts";

const decodeUnknownJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));
const encodePrettyJson = (value: unknown): string => JSON.stringify(value, null, 2);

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

const SECRET_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bBearer\s+[A-Za-z0-9._-]{20,}\b/g, "Bearer [REDACTED]"],
  [/\b(?:sk|rk|pk)-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED]"],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, "[REDACTED]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[REDACTED]"],
  [/\bxox[baprs]-[A-Za-z0-9-]{15,}\b/g, "[REDACTED]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED]"],
  [/\bAIza[0-9A-Za-z_-]{20,}\b/g, "[REDACTED]"],
];

export function redactSecretLike(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function formatNoteLine(text: string, dateIso: string, sourceRef?: string): string {
  const mmdd = dateIso.slice(5, 10) || "00-00";
  const cleaned = brief(redactSecretLike(text.replace(/\s+/g, " ")), 240);
  return sourceRef ? `${mmdd} ${cleaned} · ${sourceRef}` : `${mmdd} ${cleaned}`;
}

const NOTES_PROMPT_LIMITS = {
  lessons: 20,
  background: 20,
  done: 10,
} as const;

const NOTES_TASK_PROMPT_LIMITS = {
  lessons: 10,
  background: 10,
  done: 0,
} as const;

const NOTES_TIDY_MAX_RETIRE_RATIO = 0.35;
const NOTES_TIDY_MIN_GUARDRAIL_COUNT = 6;
const NOTES_HISTORY_MAX_ENTRIES = 30;

const NOTES_TIDY_CADENCE_MS = 7 * 24 * 60 * 60 * 1000;
const NOTES_TIDY_ERROR_BACKOFF_MS = 6 * 60 * 60 * 1000;
const NOTES_TIDY_SOFT_BYTES = 3_072;
const NOTES_TIDY_MIN_DONE = 20;
const NOTES_TIDY_MIN_ENTRIES = 16;

export interface BotMemoryTidyWatermark {
  readonly lastTidiedAt: number;
  readonly lastHash: string;
  readonly lastErrorAt?: number;
}

export interface BotMemoryTidyState {
  readonly version: 1;
  readonly assistants: Readonly<Record<string, BotMemoryTidyWatermark>>;
}

export function hasNotesOverflow(
  notes: Pick<BotAssistantNotes, "done" | "lessons" | "background">,
  options?: { readonly inTask?: boolean },
): boolean {
  const limits = options?.inTask === true ? NOTES_TASK_PROMPT_LIMITS : NOTES_PROMPT_LIMITS;
  return (
    notes.lessons.length > limits.lessons ||
    notes.background.length > limits.background ||
    notes.done.length > limits.done
  );
}

export function notesContentHash(raw: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${raw.length}:${(hash >>> 0).toString(16)}`;
}

export function evaluateNotesTidyNeed(input: {
  readonly memoryEnabled: boolean;
  readonly notes: BotAssistantNotes;
  readonly watermark: BotMemoryTidyWatermark | undefined;
  readonly nowMs: number;
  readonly force?: boolean;
}): { readonly shouldTidy: boolean; readonly reason: string } {
  if (!input.memoryEnabled) return { shouldTidy: false, reason: "memory-disabled" };
  const total =
    input.notes.lessons.length + input.notes.background.length + input.notes.done.length;
  if (total === 0) return { shouldTidy: false, reason: "empty" };
  if (input.force === true) return { shouldTidy: true, reason: "manual" };

  const currentHash = notesContentHash(input.notes.raw);
  if (
    input.watermark?.lastErrorAt !== undefined &&
    input.nowMs - input.watermark.lastErrorAt < NOTES_TIDY_ERROR_BACKOFF_MS
  ) {
    return { shouldTidy: false, reason: "error-backoff" };
  }
  if (input.watermark?.lastHash === currentHash) {
    return { shouldTidy: false, reason: "unchanged" };
  }

  const rawBytes = Buffer.byteLength(input.notes.raw, "utf8");
  const heavilyBloated =
    input.notes.lessons.length > 30 ||
    input.notes.background.length > 30 ||
    input.notes.done.length > 40 ||
    rawBytes > NOTES_TIDY_SOFT_BYTES * 2;
  if (
    !heavilyBloated &&
    input.watermark !== undefined &&
    input.watermark.lastTidiedAt > 0 &&
    input.nowMs - input.watermark.lastTidiedAt < NOTES_TIDY_CADENCE_MS
  ) {
    return { shouldTidy: false, reason: "cadence-not-due" };
  }

  const hasBacklog =
    hasNotesOverflow(input.notes) ||
    input.notes.done.length >= NOTES_TIDY_MIN_DONE ||
    total >= NOTES_TIDY_MIN_ENTRIES ||
    rawBytes > NOTES_TIDY_SOFT_BYTES;
  return hasBacklog
    ? { shouldTidy: true, reason: "backlog" }
    : { shouldTidy: false, reason: "below-threshold" };
}

/** Compact prompt block: newest lessons/background + recent done (omitted in task runs). */
export function formatNotesForPrompt(
  notes: BotAssistantNotes,
  options?: { readonly inTask?: boolean },
): string {
  const limits = options?.inTask === true ? NOTES_TASK_PROMPT_LIMITS : NOTES_PROMPT_LIMITS;
  const parts: Array<string> = [];
  if (notes.lessons.length > 0 && limits.lessons > 0) {
    parts.push("### Lessons（经验与避坑）");
    for (const line of notes.lessons.slice(-limits.lessons)) parts.push(`- ${line}`);
  }
  if (notes.background.length > 0 && limits.background > 0) {
    parts.push("### Background（背景与偏好）");
    for (const line of notes.background.slice(-limits.background)) {
      parts.push(`- ${line}`);
    }
  }
  if (notes.done.length > 0 && limits.done > 0) {
    parts.push("### Done（最近做过的事）");
    for (const line of notes.done.slice(-limits.done)) parts.push(`- ${line}`);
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
  const tidyStateFile = path.join(baseDir, "bot", "memory-tidy.json");
  const fileOf = (assistantId: string) => path.join(dir, `${safeId(assistantId)}.md`);
  const archiveFileOf = (assistantId: string) =>
    path.join(dir, `${safeId(assistantId)}.archive.md`);
  const historyFileOf = (assistantId: string) =>
    path.join(dir, `${safeId(assistantId)}.history.json`);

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

  const appendArchive = Effect.fn("BotMemory.appendArchive")(function* (input: {
    readonly assistantId: string;
    readonly dateIso: string;
    readonly retired: ReadonlyArray<{ readonly section: BotNoteSection; readonly line: string }>;
  }) {
    if (input.retired.length === 0) return;
    const archivePath = archiveFileOf(input.assistantId);
    const existing = yield* fs.readFileString(archivePath).pipe(Effect.orElseSucceed(() => ""));
    const stamp = input.dateIso.slice(0, 16).replace("T", " ");
    const block = [
      `## Archived ${stamp}`,
      ...input.retired.map((item) => `- [${item.section}] ${item.line}`),
    ].join("\n");
    const next = existing.trim() === "" ? `${block}\n` : `${existing.trimEnd()}\n\n${block}\n`;
    yield* fs.makeDirectory(dir, { recursive: true }).pipe(Effect.orElseSucceed(() => undefined));
    yield* writeAtomic(archivePath, next);
  });

  const consolidate = Effect.fn("BotMemory.consolidate")(
    function* (input: {
      readonly assistantId: string;
      readonly assistantName: string;
      readonly lessons?: ReadonlyArray<string>;
      readonly background?: ReadonlyArray<string>;
      readonly done?: ReadonlyArray<string>;
      readonly dateIso: string;
      readonly enforceGuardrail?: boolean;
    }) {
      const current = yield* read(input.assistantId);
      const normalizeList = (items: ReadonlyArray<string>): Array<string> => {
        const seen = new Set<string>();
        const out: Array<string> = [];
        for (const rawItem of items) {
          const cleaned = brief(redactSecretLike(rawItem.replace(/\s+/g, " ")), 240);
          if (cleaned === "") continue;
          const line = /^\d{2}-\d{2}\s+/.test(cleaned)
            ? cleaned
            : formatNoteLine(cleaned, input.dateIso);
          if (seen.has(line)) continue;
          seen.add(line);
          out.push(line);
        }
        return out.slice(-200);
      };
      const nextLessons =
        input.lessons === undefined ? current.lessons : normalizeList(input.lessons);
      const nextBackground =
        input.background === undefined ? current.background : normalizeList(input.background);
      const nextDone = input.done === undefined ? current.done : normalizeList(input.done);

      const retiredOf = (
        prev: ReadonlyArray<string>,
        nextList: ReadonlyArray<string>,
      ): ReadonlyArray<string> => {
        const nextSet = new Set(nextList);
        return prev.filter((line) => !nextSet.has(line));
      };
      const retiredLessons = retiredOf(current.lessons, nextLessons);
      const retiredBackground = retiredOf(current.background, nextBackground);
      const retiredDone = retiredOf(current.done, nextDone);

      if (input.enforceGuardrail === true) {
        if (
          current.lessons.length >= NOTES_TIDY_MIN_GUARDRAIL_COUNT &&
          retiredLessons.length / current.lessons.length > NOTES_TIDY_MAX_RETIRE_RATIO
        ) {
          return {
            updated: false,
            archivedCount: 0,
            rejectedReason: `Lessons 一次删除 ${retiredLessons.length}/${current.lessons.length} 条，超过 ${Math.round(NOTES_TIDY_MAX_RETIRE_RATIO * 100)}% 安全上限`,
            notes: current,
          };
        }
        if (
          current.background.length >= NOTES_TIDY_MIN_GUARDRAIL_COUNT &&
          retiredBackground.length / current.background.length > NOTES_TIDY_MAX_RETIRE_RATIO
        ) {
          return {
            updated: false,
            archivedCount: 0,
            rejectedReason: `Background 一次删除 ${retiredBackground.length}/${current.background.length} 条，超过 ${Math.round(NOTES_TIDY_MAX_RETIRE_RATIO * 100)}% 安全上限`,
            notes: current,
          };
        }
      }

      const next: BotAssistantNotes = {
        ...current,
        lessons: nextLessons,
        background: nextBackground,
        done: nextDone,
      };
      const serialized = serializeNotesMarkdown(input.assistantName, next);
      const retiredAll = [
        ...retiredLessons.map((line) => ({ section: "lessons" as const, line })),
        ...retiredBackground.map((line) => ({ section: "background" as const, line })),
        ...retiredDone.map((line) => ({ section: "done" as const, line })),
      ];
      yield* fs.makeDirectory(dir, { recursive: true }).pipe(Effect.orElseSucceed(() => undefined));
      if (retiredAll.length > 0) {
        yield* appendArchive({
          assistantId: input.assistantId,
          dateIso: input.dateIso,
          retired: retiredAll,
        });
      }
      yield* writeAtomic(current.path, serialized);
      return {
        updated: serialized !== current.raw,
        archivedCount: retiredAll.length,
        notes: { ...next, raw: serialized },
      };
    },
    (effect, input) => writes.withLock(fileOf(input.assistantId), effect),
  );

  const readHistory = Effect.fn("BotMemory.readHistory")(function* (assistantId: string) {
    const raw = yield* fs
      .readFileString(historyFileOf(assistantId))
      .pipe(Effect.orElseSucceed(() => ""));
    if (raw.trim() === "") return [] as ReadonlyArray<BotMemoryHistoryEntry>;
    const parsed = yield* decodeUnknownJson(raw).pipe(Effect.orElseSucceed(() => undefined));
    if (!Array.isArray(parsed)) return [] as ReadonlyArray<BotMemoryHistoryEntry>;
    return parsed as ReadonlyArray<BotMemoryHistoryEntry>;
  });

  const recordHistory = Effect.fn("BotMemory.recordHistory")(
    function* (entry: BotMemoryHistoryEntry) {
      const current = yield* readHistory(entry.assistantId);
      const next = [entry, ...current].slice(0, NOTES_HISTORY_MAX_ENTRIES);
      yield* fs.makeDirectory(dir, { recursive: true }).pipe(Effect.orElseSucceed(() => undefined));
      yield* writeAtomic(historyFileOf(entry.assistantId), `${encodePrettyJson(next)}\n`);
      return next;
    },
    (effect, entry) => writes.withLock(historyFileOf(entry.assistantId), effect),
  );

  const undoHistory = Effect.fn("BotMemory.undoHistory")(
    function* (input: {
      readonly assistantId: string;
      readonly historyId: string;
      readonly undoneAt: string;
    }) {
      const history = yield* readHistory(input.assistantId);
      const target = history.find((item) => item.id === input.historyId);
      if (target === undefined) {
        return { ok: false as const, reason: "找不到这条记忆变更记录。" };
      }
      if (target.undoneAt !== undefined) {
        return { ok: false as const, reason: "这条变更已经被撤销过了。" };
      }
      const filePath = fileOf(input.assistantId);
      yield* fs.makeDirectory(dir, { recursive: true }).pipe(Effect.orElseSucceed(() => undefined));
      yield* writeAtomic(filePath, target.previousRaw);
      const nextHistory = history.map((item) =>
        item.id === input.historyId ? { ...item, undoneAt: input.undoneAt } : item,
      );
      yield* writeAtomic(historyFileOf(input.assistantId), `${encodePrettyJson(nextHistory)}\n`);
      return {
        ok: true as const,
        notes: parseNotesMarkdown(input.assistantId, filePath, target.previousRaw),
        history: nextHistory,
      };
    },
    (effect, input) => writes.withLock(fileOf(input.assistantId), effect),
  );

  const readTidyState = Effect.fn("BotMemory.readTidyState")(function* () {
    const raw = yield* fs.readFileString(tidyStateFile).pipe(Effect.orElseSucceed(() => ""));
    if (raw.trim() === "")
      return { version: 1 as const, assistants: {} } satisfies BotMemoryTidyState;
    const parsedRaw = yield* decodeUnknownJson(raw).pipe(Effect.orElseSucceed(() => undefined));
    if (parsedRaw === undefined || typeof parsedRaw !== "object" || Array.isArray(parsedRaw)) {
      return { version: 1 as const, assistants: {} } satisfies BotMemoryTidyState;
    }
    const parsed = parsedRaw as Partial<BotMemoryTidyState>;
    const assistants =
      parsed.assistants !== undefined &&
      typeof parsed.assistants === "object" &&
      !Array.isArray(parsed.assistants)
        ? parsed.assistants
        : {};
    return { version: 1 as const, assistants } satisfies BotMemoryTidyState;
  });

  const updateTidyWatermark = Effect.fn("BotMemory.updateTidyWatermark")(
    function* (assistantId: string, watermark: BotMemoryTidyWatermark) {
      const current = yield* readTidyState();
      const next: BotMemoryTidyState = {
        version: 1,
        assistants: {
          ...current.assistants,
          [assistantId]: watermark,
        },
      };
      yield* fs
        .makeDirectory(path.dirname(tidyStateFile), { recursive: true })
        .pipe(Effect.orElseSucceed(() => undefined));
      yield* writeAtomic(tidyStateFile, `${encodePrettyJson(next)}\n`);
      return next;
    },
    (effect) => writes.withLock(tidyStateFile, effect),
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
    archiveFileOf,
    historyFileOf,
    read,
    append,
    fix,
    consolidate,
    readHistory,
    recordHistory,
    undoHistory,
    readTidyState,
    updateTidyWatermark,
    writeRaw,
  };
});
