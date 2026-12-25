/**
 * Reading a part of a note: a range of its lines, or one section by its
 * heading, from the page as it stands now. No index is asked and nothing is
 * written.
 *
 * Every line has the number it has in the file. All that is counted, looked
 * up or hashed here is taken from the text the caller is shown (`shown`), so
 * an answer says nothing of a part that is held back.
 */

import { existsSync, statSync } from "node:fs";

import {
  matchFrontmatterBlock,
  ReadNoteError,
  requirePolicyOperations,
  type PlatformDirsEnv,
} from "../../paths/index.ts";
import {
  headingBreadcrumb,
  type HeadingSection,
  noteSections,
  sectionsNamed,
} from "../../text/index.ts";
import { FrontmatterEditError, pageChecksum, readPageForEdit } from "../../vault.ts";
import { locateNote, NOTE_READ_POLICY_MEMBERS, type NoteReadPolicy } from "./create-note.ts";

/** How many characters of a note one answer holds, unless its first line is longer. */
export const READ_NOTE_MAX_CHARS = 20_000;

/** How many of several headings of one name a refusal lists. */
const MAX_HEADINGS_NAMED = 10;

const BYTE_ORDER_MARK = /^\uFEFF/;

export interface ReadNotePartInput {
  readonly path: string;
  /** The first line to read; the first of the note when absent. */
  readonly lineStart?: number | undefined;
  /** How many lines from there; all that are left when absent. */
  readonly lineCount?: number | undefined;
  /** The heading whose section to read, instead of lines. */
  readonly section?: string | undefined;
  readonly policy: NoteReadPolicy;
  readonly platformDirsEnv: PlatformDirsEnv;
  readonly configPath: string;
  /** May the caller read the page at this path? Everything when absent. */
  readonly readable?: ((rel: string) => boolean) | undefined;
  /** The text of a page the store holds instead of a file, or null. */
  readonly stored?: ((rel: string) => string | null) | undefined;
  /** What the caller may see of a text, with every line break of it kept. */
  readonly shown?: ((text: string) => string) | undefined;
}

export interface NotePart {
  readonly path: string;
  readonly lines: ReadonlyArray<string>;
  readonly lineStart: number;
  /** The last line given; one less than `lineStart` for a note without text. */
  readonly lineEnd: number;
  readonly totalLines: number;
  /** The last line asked for, when the answer ends before it. */
  readonly askedEnd?: number;
  /** The headings the section stands under, when one was asked for. */
  readonly section?: string;
  readonly checksum: string;
}

/** The lines of a text without their ends; a break at the end opens no further line. */
function linesOf(text: string): string[] {
  const lines = text.replace(BYTE_ORDER_MARK, "").split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines.map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
}

/** The one section of `text` that `name` means. */
function sectionOf(text: string, lines: ReadonlyArray<string>, name: string): HeadingSection {
  const bare = text.replace(BYTE_ORDER_MARK, "");
  const fields = linesOf(bare.slice(0, matchFrontmatterBlock(bare)?.length ?? 0)).length;
  const found = sectionsNamed(noteSections(lines.slice(fields), fields + 1), name);
  if (found.length === 1) return found[0]!;
  if (found.length === 0) {
    throw new ReadNoteError("section_not_found", `the note has no section ${JSON.stringify(name)}`);
  }
  const headings = found
    .slice(0, MAX_HEADINGS_NAMED)
    .map(({ path }) => ({ section: headingBreadcrumb(path), line: path.at(-1)!.line }));
  throw new ReadNoteError(
    "section_ambiguous",
    `${found.length} sections are named ${JSON.stringify(name)}; ask for one by its path: ` +
      headings.map(({ section, line }) => `${section} (line ${line})`).join(", "),
    { headings },
  );
}

/** The text of the note at `path`, where it is there and the caller may read it. */
function textOfNote(vault: string, input: ReadNotePartInput): { relPath: string; text: string } {
  const { relPath, landsAt, abs } = locateNote(
    vault,
    input.path,
    input.platformDirsEnv,
    input.configPath,
    input.policy,
  );
  const missing = (): ReadNoteError =>
    new ReadNoteError("target_missing", `note does not exist: ${relPath}`, { path: relPath });
  // A link is judged by the page it leads to as well. Asked before the page
  // is looked for, so a withheld page and a missing one answer alike.
  for (const rel of new Set([relPath, landsAt])) {
    if (input.readable?.(rel) === false) throw missing();
  }
  const stored = input.stored?.(landsAt) ?? null;
  if (stored !== null) return { relPath, text: stored };
  // Only a file has a text: a folder has none, and a pipe would never end.
  if (!existsSync(abs) || !statSync(abs).isFile()) throw missing();
  try {
    return { relPath, text: readPageForEdit(abs) };
  } catch (err) {
    if (!(err instanceof FrontmatterEditError)) throw err;
    throw new ReadNoteError(
      "target_unreadable",
      `note ${relPath} exists but could not be read (${err.message})`,
      { path: relPath, reason: err.message },
    );
  }
}

/**
 * Read a part of the note `input.path`, cut between two lines where one
 * answer would be too long.
 *
 * @throws {CreateNoteError} for a path the note tools may not touch.
 * @throws {ReadNoteError} when there is nothing to answer with.
 */
export function readNotePart(vault: string, input: ReadNotePartInput): NotePart {
  requirePolicyOperations(input.policy, NOTE_READ_POLICY_MEMBERS, "readNotePart");
  const { relPath, text: held } = textOfNote(vault, input);
  const text = input.shown?.(held) ?? held;
  const lines = linesOf(text);
  const total = lines.length;
  const wanted = input.section === undefined ? null : sectionOf(text, lines, input.section);
  const start = wanted?.path.at(-1)!.line ?? input.lineStart ?? 1;
  if (start > Math.max(total, 1) || (input.lineStart !== undefined && total === 0)) {
    throw new ReadNoteError(
      "line_past_end",
      `line ${start} comes after the last one: the note has ${total} lines`,
      { total_lines: total },
    );
  }
  const askedEnd = Math.min(
    total,
    wanted !== null ? wanted.to - 1 : start + (input.lineCount ?? total) - 1,
  );
  let end = Math.min(start, askedEnd);
  for (let chars = lines[start - 1]?.length ?? 0; end < askedEnd; end++) {
    chars += lines[end]!.length + 1;
    if (chars > READ_NOTE_MAX_CHARS) break;
  }
  return {
    path: relPath,
    lines: lines.slice(start - 1, end),
    lineStart: start,
    lineEnd: end,
    totalLines: total,
    ...(end < askedEnd ? { askedEnd } : {}),
    ...(wanted !== null ? { section: headingBreadcrumb(wanted.path) } : {}),
    checksum: pageChecksum(text),
  };
}
