/**
 * The text and time formats the board's answers share: a text cut to a
 * number of code points, and the ISO 8601 instant of a clock.
 *
 * A leaf: it imports nothing, so the reads (`read.ts`), the resolver of
 * spellings (`resolver.ts`) and the snapshot take them without an import
 * cycle between them. `read.ts` re-exports both for its older importers.
 */

/** An ISO 8601 UTC instant of epoch milliseconds. */
export const isoOf = (ms: number): string => new Date(ms).toISOString();

const WHITE_SPACE = /\s/u;

/**
 * The beginning of a text given as its code points, at most `room` of
 * them, for a text that goes on (change pulse-short-titles, design D2): it
 * ends at the end of a word, or inside one when the words before it fill
 * less than half of the room (a long word, a text written without spaces).
 */
export function wordsWithin(points: ReadonlyArray<string>, room: number): string {
  let end = room;
  if (!WHITE_SPACE.test(points[room] ?? " ")) {
    while (end > 0 && !WHITE_SPACE.test(points[end - 1]!)) end -= 1;
    if (end < room / 2) end = room;
  }
  return points.slice(0, end).join("").trimEnd();
}

/** `text` cut to at most `max` code points at the end of a word, the cut marked with an ellipsis. */
export function cutText(text: string, max: number): string {
  const points = [...text];
  return points.length <= max ? text : `${wordsWithin(points, max - 1)}…`;
}
