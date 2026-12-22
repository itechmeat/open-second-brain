/**
 * Time helpers for the Brain layer. A true leaf: it imports nothing from
 * this repository, which is what lets every layer above depend on it
 * without closing a cycle (`tests/core/architecture/import-cycles.test.ts`).
 *
 * ## Formatting half
 *
 * These emit canonical UTC strings expected by the on-disk formats
 * (frontmatter, log headings, run ids):
 *
 *   - `isoSecond` → `YYYY-MM-DDTHH:MM:SSZ` (no sub-second precision).
 *     The log heading shape is `HH:MM:SS` only, so anything finer is
 *     silently dropped by `appendLogEvent`; truncating here keeps the
 *     return value consistent with what actually lands on disk.
 *   - `isoDate`   → `YYYY-MM-DD` (UTC calendar day).
 *
 * Both default to `new Date()` so callers can do `isoSecond()` without
 * threading the clock when they don't need determinism.
 *
 * ## Measurement half (evidence-at-the-boundary, unit B3)
 *
 * "How old is this file by wall clock, from its mtime" existed as five
 * independent copies, spelling one day three different ways
 * (`86_400_000`, `24 * 3600 * 1000`, `24 * 60 * 60 * 1000`) and - worse -
 * disagreeing about the stat failure. `profile-doc` treated it as stale,
 * `idea-discovery` returned age zero so an unreadable note read as brand
 * new, `stale-watch` let the raw `ENOENT` abort the whole scan. Three
 * policies for one event, none of them chosen at the site that had to
 * live with it.
 *
 * {@link fileAgeMs} therefore returns `null` and every caller must say
 * what it means. The rejected alternative was a discriminated result
 * (`{ ok: true, ageMs } | { ok: false, reason }`), which carries a named
 * reason but costs a shape and a guard at six call sites for a
 * distinction none of them acts on: absent and unreadable both mean
 * "this measurement did not happen", and the callers that want to name
 * the path already have it in hand. `null` is the smallest thing
 * `noUncheckedIndexedAccess`-grade strictness will not let a caller
 * ignore, and that unignorability is the whole point - a value that
 * cannot be silently averaged into an age. What is deliberately NOT
 * offered is a default-carrying overload: `fileAgeMs(path, now, 0)`
 * would rebuild the exact defect this unit removes.
 *
 * Neither function clamps a negative age. A file stamped in the future
 * is a real condition (clock skew, a copied mtime) and the callers that
 * want it floored - `weekly-brief`'s recency label - floor it themselves
 * where the floor is part of that surface's meaning, not of the
 * measurement.
 */

import { statSync } from "node:fs";

/**
 * Milliseconds in one day. The single spelling for every day-scale
 * conversion in the Brain layer; see the module docblock for the three
 * it replaced.
 */
export const MS_PER_DAY = 86_400_000;

/**
 * A duration in milliseconds as completed whole days, truncating the
 * partial day.
 *
 * Pure unit conversion, deliberately separate from {@link fileAgeMs}:
 * one of these can fail to measure and the other cannot, and folding
 * them into a single `fileAgeDays` would force the sub-day callers
 * (`profile-doc` gates on seconds) back onto their own arithmetic. It
 * takes a DURATION rather than a pair of instants because that is what
 * {@link fileAgeMs} hands back and what four of the five re-pointed
 * sites already had; a two-instant signature would have made each of
 * them spell the subtraction again, which is half of what was
 * duplicated. Negative for a negative duration; see the module docblock.
 */
export function msToWholeDays(durationMs: number): number {
  return Math.floor(durationMs / MS_PER_DAY);
}

/**
 * Wall-clock age of the file at `path` in milliseconds, measured from
 * its mtime against the caller-supplied `nowMs`.
 *
 * `null` means the age could not be measured at all - the path is
 * absent, or it exists behind a directory that denies traversal. It is
 * NOT an age, and no caller may treat it as one; see the module
 * docblock for why this is a `null` rather than a discriminated result
 * and why there is no default-carrying overload.
 *
 * `nowMs` is required rather than defaulted so a caller that already
 * holds a pinned clock cannot accidentally measure against a second,
 * later one mid-scan.
 *
 * A negative age within the clock's own millisecond is age zero: `nowMs`
 * is a whole millisecond (`Date.now()`) while the filesystem stamps a
 * sub-millisecond mtime, so a file written in that millisecond would
 * otherwise read as stamped in the future - a precision artefact, not
 * clock skew. Every other age keeps its fraction, so an mtime a whole
 * millisecond or more ahead still reads negative.
 */
export function fileAgeMs(path: string, nowMs: number): number | null {
  try {
    const mtimeMs = statSync(path).mtimeMs;
    const ageMs = nowMs - mtimeMs;
    return ageMs < 0 && Math.floor(mtimeMs) === Math.floor(nowMs) ? 0 : ageMs;
  } catch {
    return null;
  }
}

/** ISO-8601 UTC at whole-second precision (`YYYY-MM-DDTHH:MM:SSZ`). */
export function isoSecond(d: Date = new Date()): string {
  // `Date#toISOString` always emits `YYYY-MM-DDTHH:MM:SS.sssZ`; strip
  // the milliseconds segment in-place to land on the canonical shape.
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** ISO-8601 UTC calendar day (`YYYY-MM-DD`). */
export function isoDate(d: Date = new Date()): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Compact UTC run-id stamp (`YYYY-MM-DD-HHMMSS`). Whole-second
 * precision, no separators inside the time-of-day segment, so the
 * result is a filesystem-safe run-id stem under
 * {@link validateRunId} (`[A-Za-z0-9][A-Za-z0-9._-]*`). Shared by the
 * `dream` run-id formatter and the destructive-snapshot gate so both
 * mint ids the same way.
 */
export function compactRunStamp(d: Date = new Date()): string {
  const yyyy = d.getUTCFullYear().toString().padStart(4, "0");
  const mm = (d.getUTCMonth() + 1).toString().padStart(2, "0");
  const dd = d.getUTCDate().toString().padStart(2, "0");
  const hh = d.getUTCHours().toString().padStart(2, "0");
  const mi = d.getUTCMinutes().toString().padStart(2, "0");
  const ss = d.getUTCSeconds().toString().padStart(2, "0");
  return `${yyyy}-${mm}-${dd}-${hh}${mi}${ss}`;
}

/**
 * Render the gap between an ISO-8601 timestamp and `now` as a short,
 * human-readable relative-age label — "just now", "3m ago", "2h ago",
 * "5d ago", "2w ago", "3mo ago", "1y ago". Used by session-start
 * surfaces (the morning brief's typed recent-activity timeline) so an
 * operator can scan recency at a glance without parsing absolute times.
 *
 * Deterministic given the two timestamps. A future `isoTimestamp` clamps
 * to "just now" so a clock skew cannot produce a nonsensical "-3m ago".
 * Returns the empty string for an unparseable input so call sites can
 * omit the label without a try/catch at every one of them.
 *
 * Accepts both whole-second ISO (`2026-05-01T00:00:00Z`) and calendar-day
 * (`2026-05-01`) shapes; `Date.parse` handles both.
 */
export function relativeAge(isoTimestamp: string, now: Date = new Date()): string {
  const ts = Date.parse(isoTimestamp);
  if (Number.isNaN(ts)) return "";
  let diffMs = now.getTime() - ts;
  if (diffMs < 0) diffMs = 0;
  const sec = Math.floor(diffMs / 1000);
  if (sec < 60) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day}d ago`;
  const wk = Math.floor(day / 7);
  if (wk < 5) return `${wk}w ago`;
  const mo = Math.floor(day / 30);
  if (day < 365) return `${mo}mo ago`;
  const yr = Math.floor(day / 365);
  return `${yr}y ago`;
}

// ----- Validity window -----------------------------------------------------

// ----- Constants ------------------------------------------------------------

/** Frontmatter key: bi-temporal event-time start (inclusive). */
export const VALID_FROM_KEY = "valid_from";
/** Frontmatter key: bi-temporal event-time end (exclusive, half-open). */
export const VALID_UNTIL_KEY = "valid_until";
/** Date-only fact shape (whole-day validity). */
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

// ----- Point-in-time evaluation ---------------------------------------------

/** A bi-temporal fact's validity bounds, as stored in frontmatter. */
export interface ValidityBounds {
  readonly valid_from?: unknown;
  readonly valid_until?: unknown;
}

/**
 * Convert a stored boundary to a UTC-milliseconds instant. A date-only
 * boundary (`YYYY-MM-DD`) resolves to that day's `T00:00:00Z` start so
 * whole-day facts evaluate consistently against any probe within the
 * day. Returns `null` for an absent or unparseable boundary.
 */
export function boundaryToMs(value: unknown): number | null {
  if (typeof value !== "string" || value === "") return null;
  const iso = DATE_ONLY_RE.test(value) ? `${value}T00:00:00Z` : value;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Evaluate whether a fact is valid at `probeMs` under half-open
 * `[valid_from, valid_until)` semantics. An absent bound is unbounded on
 * that side. `valid_from` is inclusive, `valid_until` exclusive - so two
 * facts sharing a boundary T (predecessor `valid_until = T`, successor
 * `valid_from = T`) never overlap at T and leave no gap around it.
 */
export function isValidAt(fact: ValidityBounds, probeMs: number): boolean {
  const from = boundaryToMs(fact.valid_from);
  const until = boundaryToMs(fact.valid_until);
  if (from !== null && probeMs < from) return false;
  if (until !== null && probeMs >= until) return false;
  return true;
}

/*
 * ## Trend half (Time-Aware Recall & Activation Suite, t_ee09a6ce)
 *
 * Classifies the evidence history of a preference into a directional
 * label from the TIME DISTRIBUTION of its applied, violated and outdated
 * events, not just a last-touched timestamp: more recent applies than
 * before mean the rule gains evidence, rising violations or fading applies
 * mean it loses trust, and a long silence means it needs verification.
 * The belief-evolution report, the refresh of a dream pass and the ranking
 * of a search share it.
 */

export type FreshnessTrend = "new" | "strengthening" | "stable" | "weakening" | "stale";

/** All trend labels, for validation at parse boundaries. */
export const FRESHNESS_TRENDS: ReadonlyArray<FreshnessTrend> = Object.freeze([
  "new",
  "strengthening",
  "stable",
  "weakening",
  "stale",
]);

/** One evidence event the classifier consumes. */
export interface TrendEvidenceEvent {
  /** ISO-8601 UTC timestamp. */
  readonly at: string;
  /** What the evidence said of the rule (`BrainApplyResult`). */
  readonly result: "applied" | "violated" | "outdated";
}

export interface TrendWindows {
  /** Width of the recent and prior comparison windows, in days. */
  readonly recentDays: number;
  /** Evidence silence beyond this many days reads as stale. */
  readonly staleDays: number;
  /** Preferences younger than this with no prior evidence read as new. */
  readonly newDays: number;
}

export const DEFAULT_TREND_WINDOWS: TrendWindows = Object.freeze({
  recentDays: 30,
  staleDays: 60,
  newDays: 14,
});

export interface ClassifyFreshnessTrendInput {
  /** Preference `created_at` (ISO), or null when unknown. */
  readonly createdAt: string | null;
  readonly events: ReadonlyArray<TrendEvidenceEvent>;
  /** Injected clock (unix ms). */
  readonly nowMs: number;
  readonly windows?: TrendWindows;
}

export interface FreshnessTrendReport {
  readonly trend: FreshnessTrend;
  readonly recentApplied: number;
  readonly recentViolated: number;
  readonly priorApplied: number;
  readonly priorViolated: number;
  /** ISO timestamp of the newest evidence event, or null. */
  readonly lastEvidenceAt: string | null;
}

function trendMs(at: string): number | null {
  const ms = Date.parse(at);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Classify one preference's evidence history. Violated and outdated
 * results both count against the rule (the same grouping the evidence
 * collector uses). Events with unparseable timestamps are skipped.
 */
export function classifyFreshnessTrend(input: ClassifyFreshnessTrendInput): FreshnessTrendReport {
  const w = input.windows ?? DEFAULT_TREND_WINDOWS;
  const recentStart = input.nowMs - w.recentDays * MS_PER_DAY;
  const priorStart = input.nowMs - 2 * w.recentDays * MS_PER_DAY;

  let recentApplied = 0;
  let recentViolated = 0;
  let priorApplied = 0;
  let priorViolated = 0;
  let lastEvidenceMs: number | null = null;
  let lastEvidenceAt: string | null = null;

  for (const ev of input.events) {
    const ms = trendMs(ev.at);
    if (ms === null || ms > input.nowMs) continue;
    if (lastEvidenceMs === null || ms > lastEvidenceMs) {
      lastEvidenceMs = ms;
      lastEvidenceAt = ev.at;
    }
    const against = ev.result === "violated" || ev.result === "outdated";
    if (ms >= recentStart) {
      if (against) recentViolated++;
      else recentApplied++;
    } else if (ms >= priorStart) {
      if (against) priorViolated++;
      else priorApplied++;
    }
  }

  const createdMs = input.createdAt !== null ? trendMs(input.createdAt) : null;
  const isYoung = createdMs !== null && input.nowMs - createdMs < w.newDays * MS_PER_DAY;

  let trend: FreshnessTrend;
  if (lastEvidenceMs === null) {
    trend = isYoung ? "new" : "stale";
  } else if (input.nowMs - lastEvidenceMs > w.staleDays * MS_PER_DAY) {
    trend = "stale";
  } else if (isYoung && priorApplied === 0 && priorViolated === 0) {
    trend = "new";
  } else if (recentViolated > priorViolated || recentApplied < priorApplied) {
    trend = "weakening";
  } else if (recentApplied > priorApplied) {
    trend = "strengthening";
  } else {
    trend = "stable";
  }

  return Object.freeze({
    trend,
    recentApplied,
    recentViolated,
    priorApplied,
    priorViolated,
    lastEvidenceAt,
  });
}

/** Parse a frontmatter `freshness_trend` value; junk reads as null. */
export function parseFreshnessTrend(raw: unknown): FreshnessTrend | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase();
  return (FRESHNESS_TRENDS as ReadonlyArray<string>).includes(value)
    ? (value as FreshnessTrend)
    : null;
}
