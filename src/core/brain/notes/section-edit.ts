/**
 * Editing a part of the text of a note: one section by its heading, or an
 * exact text by its count. A function from text to text; it reads and writes
 * no file. Every byte outside the edited place stays.
 *
 * It takes the text as it is stored below the front matter block. The parsed
 * body has lost its outer blank lines and the indentation of its first line.
 */

import { NoteEditError, sectionRefusal } from "../../paths/index.ts";
import {
  HEADING_LINE_RE,
  headingBreadcrumb,
  headingMark,
  type HeadingMark,
  type HeadingSection,
  noteSections,
  sectionsNamed,
} from "../../text/index.ts";

/** One change of a part of a note. */
export type NoteEdit =
  | {
      readonly mode: "replace_section" | "insert_before" | "insert_after";
      /** The heading, or the end of its path. */
      readonly section: string;
      readonly text: string;
    }
  /** At the top of the text. */
  | { readonly mode: "prepend"; readonly text: string }
  | {
      readonly mode: "replace_text";
      readonly find: string;
      /** In how many places `find` stands. */
      readonly expectedCount: number;
      readonly text: string;
    };

/** What the edit needs to know of the page around the text. */
export interface EditedTextOptions {
  /** The line end that joins what an insert puts apart. */
  readonly eol: string;
  /** The number the first line of the text has in the file. */
  readonly firstLine: number;
  /** An empty replacement removes its section. */
  readonly allowEmpty: boolean;
}

/** A heading no text can hide unless it leaves a code block or a comment open. */
const END_MARK = "# end";

/** The headings of `text`, and the mark after its last line where nothing is left open there. */
function headingsOf(text: string): ReadonlyArray<HeadingMark> {
  return noteSections([...text.split("\n"), END_MARK], 0).map(({ path }) => path.at(-1)!);
}

function endsOpen(text: string): boolean {
  return headingsOf(text).at(-1)?.line !== text.split("\n").length;
}

/** Where the last line of `text` that holds something ends, without its line end. */
function contentEnd(text: string): number {
  const at = text.trimEnd().length;
  return at + /^[^\S\r\n]*/.exec(text.slice(at))![0].length;
}

/** The line ends that make a blank line between two texts, where none stands. */
function gap(above: string, below: string, eol: string): string {
  if (above.trim() === "") return "";
  const between = above.slice(contentEnd(above)) + /^\s*/.exec(below)![0];
  // Spaces on a last line without an end would indent what follows.
  const least = /\n[^\S\n]+$/.test(above) ? 1 : 0;
  return eol.repeat(Math.max(least, 3 - between.split("\n").length));
}

function leavesOpen(): NoteEditError {
  return new NoteEditError(
    "invalid_operation",
    "the new text opens a code block or a comment that takes in what follows it; close it",
  );
}

/** The one section `name` means. */
function sectionOf(text: string, firstLine: number, name: string): HeadingSection {
  const found = sectionsNamed(noteSections(text.split("\n"), firstLine), name);
  if (found.length === 1) return found[0]!;
  const { code, message, details } = sectionRefusal(
    name,
    found.map(({ path }) => ({ section: headingBreadcrumb(path), line: path.at(-1)!.line })),
    "by an exact text in it, with replace_text",
  );
  throw new NoteEditError(code, message, details);
}

/** `text` with every place of `find` replaced, where it stands as often as expected. */
function withReplacedText(text: string, edit: NoteEdit & { mode: "replace_text" }): string {
  if (edit.find === "" || !Number.isInteger(edit.expectedCount) || edit.expectedCount < 1) {
    throw new NoteEditError(
      "invalid_operation",
      "a replacement needs the text to find and how many times it stands there, once at least",
    );
  }
  const around = text.split(edit.find);
  const count = around.length - 1;
  if (count !== edit.expectedCount) {
    throw new NoteEditError(
      "count_mismatch",
      `the text to find stands ${count} times in the body, not ${edit.expectedCount}`,
      { count, expected_count: edit.expectedCount },
    );
  }
  const edited = around.join(edit.text);
  if ((endsOpen(edited) && !endsOpen(text)) || hidesHeading(text, edited, edit, around)) {
    throw leavesOpen();
  }
  return edited;
}

/** The headings of `text`, each as the offset of its line and its name. */
function headingPlaces(text: string): ReadonlyArray<{ at: number; end: number; name: string }> {
  const headings = new Map(headingsOf(text).map((mark) => [mark.line, mark.text]));
  let at = 0;
  return text.split("\n").flatMap((line, i) => {
    const name = headings.get(i);
    const place = { at, end: at + line.length, name: name ?? "" };
    at += line.length + 1;
    return name === undefined ? [] : [place];
  });
}

/** Whether a heading of `text` that no replaced place touches is none in `edited`. */
function hidesHeading(
  text: string,
  edited: string,
  { find, text: put }: NoteEdit & { mode: "replace_text" },
  around: ReadonlyArray<string>,
): boolean {
  const after = new Set(headingPlaces(edited).map(({ at, name }) => `${at} ${name}`));
  let part = 0;
  // Where the text between two places begins and ends in `text`.
  let from = 0;
  let to = around[0]!.length;
  for (const { at, end, name } of headingPlaces(text)) {
    while (at > to) {
      from = to + find.length;
      to = from + around[++part]!.length;
    }
    const now = at + part * (put.length - find.length);
    // Right below a place the heading is touched where it no longer begins its line.
    const joined = at < from || (at === from && now > 0 && edited[now - 1] !== "\n");
    const touched = (part > 0 && joined) || (part < around.length - 1 && end >= to);
    if (!touched && !after.has(`${now} ${name}`)) return true;
  }
  return false;
}

/** What replaces the section `held`: the new text, and the blank lines `held` ends with. */
function replacement(held: string, sent: string, level: number, allowEmpty: boolean): string {
  if (sent.trim() === "") {
    if (allowEmpty) return "";
    throw new NoteEditError(
      "blank_overwrite_refused",
      "an empty text removes the section; pass allow_empty to do so",
    );
  }
  const first = sent.split("\n", 1)[0]!;
  if (!HEADING_LINE_RE.test(first) || headingMark(first, 0)?.level !== level) {
    throw new NoteEditError(
      "section_heading_missing",
      `the new text of the section starts with its heading, a line of ${level} "#" and its name`,
      { level },
    );
  }
  return sent.slice(0, contentEnd(sent)) + held.slice(contentEnd(held));
}

/**
 * `text` with `edit` made in it.
 *
 * @throws {NoteEditError} when the edit does not fit the text.
 */
export function editedText(text: string, edit: NoteEdit, options: EditedTextOptions): string {
  if (edit.mode === "replace_text") return withReplacedText(text, edit);
  const { eol, firstLine } = options;
  const lines = text.split("\n");
  const offsetOf = (line: number): number =>
    Math.min(
      text.length,
      lines.slice(0, line).reduce((sum, held) => sum + held.length + 1, 0),
    );

  let from: number;
  let to: number;
  let level = 0;
  if (edit.mode === "prepend") {
    from = to = lines.findIndex((line) => line.trim() !== "");
    if (from < 0) from = to = lines.length - 1;
  } else {
    const section = sectionOf(text, firstLine, edit.section);
    const heading = section.path.at(-1)!;
    level = heading.level;
    from = heading.line - firstLine;
    to = section.to - firstLine;
    if (edit.mode === "insert_before") to = from;
    if (edit.mode === "insert_after") from = to;
  }
  const above = text.slice(0, offsetOf(from));
  const below = text.slice(offsetOf(to));

  let put: string;
  if (edit.mode === "replace_section") {
    const held = text.slice(above.length, text.length - below.length);
    put = replacement(held, edit.text, level, options.allowEmpty);
  } else {
    if (edit.text.trim() === "") {
      throw new NoteEditError("invalid_operation", "an insert needs a text");
    }
    if (endsOpen(above)) {
      throw new NoteEditError(
        "invalid_operation",
        "the section ends in a code block or a comment that is never closed; close it first",
      );
    }
    put = gap(above, edit.text, eol) + edit.text;
    if (below !== "") put += gap(edit.text, below, eol);
    else if (!put.endsWith("\n") && (above === "" || above.endsWith("\n"))) put += eol;
  }

  const edited = above + put + below;
  if (edited === text) return text;
  const moved = edited.split("\n").length - lines.length;
  const after = new Set(headingsOf(edited).map(({ line, text: name }) => `${line} ${name}`));
  const kept = headingsOf(text).filter(({ line }) => line < from || line >= to);
  if (
    endsOpen(put) ||
    kept.some(({ line, text: name }) => !after.has(`${line < from ? line : line + moved} ${name}`))
  ) {
    throw leavesOpen();
  }
  return edited;
}
