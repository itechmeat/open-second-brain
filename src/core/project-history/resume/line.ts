/** One value of a record, an event or a commit as part of one line. */

import { neutralizeSingleLine } from "../../text/index.ts";

const CUT = "...";

/** `value` on one line, at most `max` characters, never cut inside a character. */
export function clip(value: string, max: number): string {
  const text = neutralizeSingleLine(value).trim();
  if (text.length <= max) return text;
  const head = text.slice(0, max - CUT.length);
  return `${/[\uD800-\uDBFF]$/.test(head) ? head.slice(0, -1) : head}${CUT}`;
}

/** `2026-06-10 10:59 UTC` without its zone, or `null` for a text that is no time. */
export function minuteOf(at: string): string | null {
  const ms = Date.parse(at);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString().slice(0, 16).replace("T", " ");
}

/** How long a handoff, a digest or an event is of use to a session start. */
export const RESUME_MAX_AGE_MS = 30 * 24 * 60 * 60_000;

/** Whether `at` is a time of the last {@link RESUME_MAX_AGE_MS}. */
export function recent(at: string, now: Date): boolean {
  return now.getTime() - Date.parse(at) <= RESUME_MAX_AGE_MS;
}
