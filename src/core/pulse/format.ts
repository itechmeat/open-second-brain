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

/** `text` cut to at most `max` code points, the cut marked with an ellipsis. */
export function cutText(text: string, max: number): string {
  const points = [...text];
  return points.length <= max ? text : `${points.slice(0, max - 1).join("")}…`;
}
