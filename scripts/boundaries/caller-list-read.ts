/**
 * The tolerant reader of a file under `boundaries/callers/`: every defect
 * is collected, the lines it can read are returned, and a line it cannot
 * read marks the file `unreadable`.
 */

import { normaliseText, splitLines } from "./store.ts";
import { compareCodeUnits } from "./types.ts";

/** One file under `boundaries/callers/`, read tolerantly. */
export interface ListRead<T> {
  readonly entries: ReadonlyArray<T>;
  readonly defects: ReadonlyArray<string>;
  readonly unreadable: boolean;
}

/** Read the lines of one file, each by `parse`, unique and ordered by `identity`. */
export function readList<T>(
  raw: string,
  parse: (line: string) => T | null,
  identity: (entry: T) => string,
  what: string,
): ListRead<T> {
  const text = normaliseText(raw);
  if (text === null) {
    return { entries: [], defects: ["holds a bare carriage return"], unreadable: true };
  }
  const { lines, finalLineFeed } = splitLines(text);
  const defects: string[] = [];
  const entries: T[] = [];
  let unreadable = false;
  if (lines.length === 0) defects.push("holds no line");
  if (!finalLineFeed) defects.push("has no final line feed");
  for (const [index, line] of lines.entries()) {
    const entry = parse(line);
    if (entry === null) {
      defects.push(line === "" ? `line ${index + 1} is blank` : `line ${index + 1} is no ${what}`);
      unreadable = true;
    } else {
      entries.push(entry);
    }
  }
  const ids = entries.map(identity);
  if (new Set(ids).size !== ids.length) defects.push("holds a line twice");
  else if (ids.some((id, index) => index > 0 && compareCodeUnits(ids[index - 1]!, id) > 0)) {
    defects.push("holds its lines out of order");
  }
  return { entries, defects, unreadable };
}
