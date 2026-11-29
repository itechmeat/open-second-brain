/**
 * The occurrence an obligation completion completes (task-board design
 * D5.2): the guard that completes an occurrence once, the successor rule
 * that keeps the next due date strictly after the occurrence completed,
 * and the `last_due:` line that keeps the completed occurrence on the page.
 *
 * `obligations.ts` is past the module size limit, so it holds only the
 * calls (design D25); the logic lives here. This module imports nothing
 * of `obligations.ts`, which imports it: `ObligationError`, the base of
 * every obligation refusal, is defined here so `ObligationOccurrenceDone`
 * can extend it without a cycle, and `obligations.ts` re-exports both.
 */

/** A refusal of an obligation operation. */
export class ObligationError extends Error {}

/**
 * The occurrence a completion names is no longer the page's next due
 * date: it was completed already (by the board, the obligation's own
 * command, a concurrent caller or another machine). Nothing was written.
 */
export class ObligationOccurrenceDone extends ObligationError {
  readonly slug: string;
  readonly occurrence: string;
  readonly nextDue: string;

  constructor(slug: string, occurrence: string, nextDue: string) {
    super(`obligation occurrence already completed: ${slug} (${occurrence}; next due ${nextDue})`);
    this.slug = slug;
    this.occurrence = occurrence;
    this.nextDue = nextDue;
  }
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

/** The frontmatter key of the occurrence the latest completion completed. */
export const LAST_DUE_KEY = "last_due";

/**
 * The guard, called under the obligation's lock after its reread: the
 * occurrence this completion completes. With `occurrence` named, the page's
 * `nextDue` must still equal it, else {@link ObligationOccurrenceDone};
 * without it, the occurrence completed is the page's current `nextDue`.
 */
export function completedOccurrence(
  page: { readonly slug: string; readonly nextDue: string },
  occurrence: string | undefined,
): string {
  if (occurrence === undefined) return page.nextDue;
  if (!ISO_DATE_RE.test(occurrence)) {
    throw new ObligationError(
      `occurrence must be a YYYY-MM-DD date, got ${JSON.stringify(occurrence)}`,
    );
  }
  if (occurrence !== page.nextDue) {
    throw new ObligationOccurrenceDone(page.slug, occurrence, page.nextDue);
  }
  return occurrence;
}

/**
 * The next due date after completing `occurrence` on `date`: one cadence
 * step from the completion date, as before, unless that is not after the
 * occurrence completed (an early completion), then one step from the
 * occurrence. `step` is the cadence's own step (`nextDueDate`).
 */
export function successorDue(
  occurrence: string,
  date: string,
  step: (from: string) => string,
): string {
  const fromCompletion = step(date);
  return fromCompletion > occurrence ? fromCompletion : step(occurrence);
}

/** The `last_due:` value of a parsed page's frontmatter, or null when absent or not a date. */
export function readLastDue(meta: Record<string, unknown>): string | null {
  const raw = meta[LAST_DUE_KEY];
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  return ISO_DATE_RE.test(value) ? value : null;
}

/** The frontmatter lines for `lastDue`: none for a page never completed with one. */
export function lastDueLines(lastDue: string | null): ReadonlyArray<string> {
  return lastDue === null ? [] : [`${LAST_DUE_KEY}: ${lastDue}`];
}
