/**
 * Bi-temporal validity of a fact (Belief lifecycle suite, A2,
 * t_3ba9c404): the `valid_from` / `valid_until` keys, the half-open
 * interval rule and the instant normaliser the `temporal-replace` writer
 * stores. Pure, with no writer import, so the readers (the claim graph,
 * the truth store, page lint, stale-dependency checks) depend on this
 * module rather than on the writer and its store routing.
 */

import { isoSecondAt } from "../../paths/index.ts";

export {
  boundaryToMs,
  isValidAt,
  VALID_FROM_KEY,
  VALID_UNTIL_KEY,
  type ValidityBounds,
} from "../../claims/index.ts";

// ----- Constants ------------------------------------------------------------

/** Date-only fact shape (whole-day validity). */
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Full ISO-8601 UTC instant shape. */
const ISO_INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

// ----- Errors ---------------------------------------------------------------

/** Every failure path in this module raises this typed error. */
export class TemporalReplaceError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "TemporalReplaceError";
  }
}

// ----- Replacement ----------------------------------------------------------

interface NormalizedInstant {
  /** The exact string stored on disk (date-only preserved verbatim). */
  readonly stored: string;
}

/** Whether `YYYY-MM-DD` names a day the calendar has (no month 13, no 30 February). */
function isCalendarDay(day: string): boolean {
  const ms = Date.parse(`${day}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === day;
}

export function normalizeInstant(at: string | Date): NormalizedInstant {
  if (at instanceof Date) {
    if (Number.isNaN(at.getTime())) {
      throw new TemporalReplaceError("temporalReplace: 'at' is an invalid Date");
    }
    return { stored: isoSecondAt({ nowMs: at.getTime() }) };
  }
  const value = at.trim();
  if (DATE_ONLY_RE.test(value)) {
    // A real calendar day, kept as spelled: `2026-13-01` or `2026-02-30`
    // would be stored, then read as no bound at all.
    if (!isCalendarDay(value)) {
      throw new TemporalReplaceError(`temporalReplace: 'at' is not a calendar date: ${at}`);
    }
    return { stored: value };
  }
  if (ISO_INSTANT_RE.test(value)) {
    const ms = Date.parse(value);
    if (Number.isNaN(ms) || !isCalendarDay(value.slice(0, 10))) {
      throw new TemporalReplaceError(`temporalReplace: 'at' is not a valid instant: ${at}`);
    }
    // Canonicalize sub-second precision away to the log/heading shape.
    return { stored: isoSecondAt({ nowMs: ms }) };
  }
  throw new TemporalReplaceError(
    `temporalReplace: 'at' must be an ISO-8601 UTC instant or a YYYY-MM-DD date; got ${JSON.stringify(at)}`,
  );
}
