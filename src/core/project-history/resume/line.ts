/** One value of a record, an event or a commit as part of one line. */

import { redactRawOutput, stripSignInSecrets } from "../../redactor.ts";
import { neutralizeSingleLine } from "../../text/index.ts";

const CUT = "...";

/** `value` on one line, at most `max` characters, never cut inside a character. */
export function clip(value: string, max: number): string {
  const text = neutralizeSingleLine(value).trim();
  if (text.length <= max) return text;
  const head = text.slice(0, max - CUT.length);
  return `${/[\uD800-\uDBFF]$/.test(head) ? head.slice(0, -1) : head}${CUT}`;
}

/**
 * What a person or an agent wrote, as {@link clip} shows it, with its secrets
 * hidden: a handoff of an older release may hold passwords and sign-in codes,
 * and a commit passed no tool that hides either. Hidden once in the lines as
 * they were written and once more on the one line, where no invisible
 * character parts a secret any longer.
 */
export function clipSaid(value: string, max: number): string {
  return clip(hidden(neutralizeSingleLine(hidden(value))), max);
}

function hidden(value: string): string {
  return redactRawOutput(stripSignInSecrets(value), {
    redactUrlCredentials: true,
    redactVendorTokens: true,
  });
}

/** The end of a path on one line, at most `max` characters: its last part names it. */
export function clipPath(value: string, max: number): string {
  const text = neutralizeSingleLine(value).trim();
  return text.length <= max
    ? text
    : `${CUT}${text.slice(CUT.length - max).replace(/^[\uDC00-\uDFFF]/, "")}`;
}

/** `2026-06-10 10:59 UTC` without its zone, or `null` for a text that is no time. */
export function minuteOf(at: string): string | null {
  const ms = Date.parse(at);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString().slice(0, 16).replace("T", " ");
}

/** How long a handoff, a digest or an event is of use to a session start. */
export const RESUME_MAX_AGE_MS = 30 * 24 * 60 * 60_000;

/** How far ahead of this device's clock another one may stand. */
const CLOCK_SKEW_MS = 5 * 60_000;

/**
 * Whether `at` is a time of the last {@link RESUME_MAX_AGE_MS}. One from the
 * future is not: it would stay the newest whatever is recorded after it.
 */
export function recent(at: string, now: Date): boolean {
  const age = now.getTime() - Date.parse(at);
  return age >= -CLOCK_SKEW_MS && age <= RESUME_MAX_AGE_MS;
}
