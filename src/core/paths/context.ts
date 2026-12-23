/**
 * The explicit-context API of the paths door: note paths under a vault
 * root the caller supplies, and time at an instant the caller supplies.
 *
 * Each operation checks its context and delegates to the one existing
 * implementation (`note-path.ts`, `time.ts`), so every format, refusal
 * and threshold has a single home. Nothing here falls back: a missing or
 * malformed root is refused before the filesystem is touched, so no
 * input resolves against the working directory, and a missing or
 * malformed instant is refused before a date is built, so no input reads
 * the clock. The functions that read the clock when they get no date keep
 * that default; the door exports them beside these.
 */

import { resolveNotePath } from "./note-path.ts";
import type { ResolveNotePathOptions } from "./note-path.ts";
import { compactRunStamp, isoDate, isoSecond, relativeAge } from "./time.ts";

/** The vault a note operation works on: an absolute, fully qualified native path. */
export type NoteContext = { readonly vaultRoot: string };

/** The instant a time operation works at, in Unix milliseconds. */
export type TimeContext = { readonly nowMs: number };

/** The platform whose paths carry drive letters and UNC shares. */
const WINDOWS_PLATFORM = "win32";
/** A POSIX absolute path. */
const POSIX_ABSOLUTE = /^\//;
/** A Windows path qualified by a drive and a root separator, such as `C:\vault`. */
const WINDOWS_DRIVE_ABSOLUTE = /^[A-Za-z]:[\\/]/;
/** A complete Windows UNC share, such as `\\server\share`. */
const WINDOWS_UNC_SHARE = /^[\\/]{2}[^\\/]+[\\/]+[^\\/]+/;
/** A Windows path that depends on the current directory of a drive, such as `C:note.md`. */
const WINDOWS_DRIVE_RELATIVE = /^[A-Za-z]:(?![\\/])/;

const NOTE_CONTEXT_MISSING = "note context: a context with a vaultRoot is required";
const VAULT_ROOT_NOT_STRING = "note context: vaultRoot must be a string";
const VAULT_ROOT_BLANK = "note context: vaultRoot must not be empty or blank";
const VAULT_ROOT_NOT_QUALIFIED = "note context: vaultRoot must be a fully qualified absolute path";
const NOTE_PATH_DRIVE_RELATIVE = "note context: a drive-relative note path is refused";
const TIME_CONTEXT_MISSING = "time context: a context with nowMs is required";
const NOW_NOT_FINITE = "time context: nowMs must be a finite number of milliseconds";
const NOW_OUT_OF_RANGE = "time context: nowMs is outside the range of a date";

function isWindows(): boolean {
  return process.platform === WINDOWS_PLATFORM;
}

function isQualifiedRoot(root: string): boolean {
  if (!isWindows()) return POSIX_ABSOLUTE.test(root);
  return WINDOWS_DRIVE_ABSOLUTE.test(root) || WINDOWS_UNC_SHARE.test(root);
}

/** The checked vault root of `context`; throws before any filesystem access. */
function vaultRootOf(context: NoteContext): string {
  if (context === null || typeof context !== "object") throw new TypeError(NOTE_CONTEXT_MISSING);
  const root: unknown = context.vaultRoot;
  if (typeof root !== "string") throw new TypeError(VAULT_ROOT_NOT_STRING);
  if (root.trim() === "") throw new RangeError(VAULT_ROOT_BLANK);
  if (!isQualifiedRoot(root)) throw new RangeError(`${VAULT_ROOT_NOT_QUALIFIED}: ${root}`);
  return root;
}

/** The checked instant of `context`; throws before any date reaches a formatter. */
function instantOf(context: TimeContext): Date {
  if (context === null || typeof context !== "object") throw new TypeError(TIME_CONTEXT_MISSING);
  const nowMs: unknown = context.nowMs;
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) throw new TypeError(NOW_NOT_FINITE);
  const date = new Date(nowMs);
  if (Number.isNaN(date.getTime())) throw new RangeError(`${NOW_OUT_OF_RANGE}: ${nowMs}`);
  return date;
}

/**
 * Resolve `relPath` under the vault root of `context`, refusing lexical
 * traversal and link escapes, with the result, refusals, readable
 * predicate and missing-file policy of `resolveNotePath`.
 */
export function resolveNotePathIn(
  context: NoteContext,
  relPath: string,
  options?: ResolveNotePathOptions,
): string {
  const root = vaultRootOf(context);
  if (isWindows() && WINDOWS_DRIVE_RELATIVE.test(relPath)) {
    throw new RangeError(`${NOTE_PATH_DRIVE_RELATIVE}: ${relPath}`);
  }
  return resolveNotePath(root, relPath, options);
}

/** ISO-8601 UTC at whole-second precision at the instant of `context`. */
export function isoSecondAt(context: TimeContext): string {
  return isoSecond(instantOf(context));
}

/** ISO-8601 UTC calendar day at the instant of `context`. */
export function isoDateAt(context: TimeContext): string {
  return isoDate(instantOf(context));
}

/** Compact UTC run-id stamp at the instant of `context`. */
export function compactRunStampAt(context: TimeContext): string {
  return compactRunStamp(instantOf(context));
}

/** The relative age of `isoTimestamp` seen from the instant of `context`. */
export function relativeAgeAt(context: TimeContext, isoTimestamp: string): string {
  return relativeAge(isoTimestamp, instantOf(context));
}
