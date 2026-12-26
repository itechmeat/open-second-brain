/**
 * Pre-compact continuity extraction: the labelled lines a host flushes
 * before a context window is compacted, captured as `pre_compact_extract`
 * continuity records without an LLM call.
 *
 * ## The recognizer is STRUCTURAL, and that is the whole point
 *
 * This used to carry a five-entry English word list (`decision:`,
 * `commitment:`, `outcome:`, `rule:`, `open question:`) - the only prose
 * recognizer left on any write path, and a direct contradiction of the
 * rule its sibling {@link ../brain/fact-extract.ts} states in its own
 * header: we cannot enumerate the world's languages, so a per-language
 * phrase list is a defect, not a feature. A session captured in a language
 * other than English extracted NOTHING, and the zero was indistinguishable
 * from "this session recorded no decisions".
 *
 * What is recognised now is the SHAPE of a labelled line - an opening
 * label, a colon, and a body - exactly as {@link ../paths/agent-scope.ts}
 * treats an owner token: an opaque, language-neutral identifier, never a
 * closed enum. The label itself becomes the record's `extract_type`,
 * normalized to one token. English input is byte-identical to before
 * (`Decision:` -> `decision`, `Open question:` -> `open_question`), so
 * nothing downstream that reads those five values changes; every other
 * script now scores on the same structure instead of scoring zero.
 *
 * Precision beats recall, the same trade the sibling extractor makes: the
 * label may only carry letters, digits, spaces, `-` and `_`, must contain
 * at least one letter (so `10:30` is a clock time, not a label), is capped
 * at {@link LABEL_MAX_WORDS} words and {@link LABEL_MAX_CHARS} characters
 * (so a prose sentence ending in a colon is not a label), and a line whose
 * colon belongs to a URI scheme or a Windows path is refused outright.
 */

import { createHash } from "node:crypto";
import { join } from "node:path";

import { declaredListSource } from "../config.ts";
import { hideDeclaredInText, readDeclaredList, stripSignInSecrets } from "../redactor.ts";

import {
  appendContinuityRecordsApart,
  continuityRecordBuilder,
  listContinuityRecords,
} from "../audit/continuity/store.ts";
import type { ContinuityRecord, ContinuitySourceRef } from "../audit/continuity/types.ts";
import { LOCK_WAIT_INTERACTIVE_MS } from "../brain/sync-lockfile.ts";
import { storeLockWaitMs, withLocalLock } from "../store/local-lock.ts";
import { storesStateDir } from "../store/store-paths.ts";

export interface PreCompactExtractInput {
  readonly sessionId: string;
  readonly turnStart: string;
  readonly turnEnd: string;
  readonly text: string;
  readonly host?: string;
  readonly createdAt?: string;
  readonly maxChars?: number;
  /**
   * True when this segment was flushed by an interrupted close
   * (SIGHUP/SIGTERM/force-quit/restart-drain). Recorded on the continuity
   * record so an interrupted capture is honestly distinguishable from a clean
   * one. Absent by default - omitted records stay byte-identical (t_c181f92b).
   */
  readonly interrupted?: boolean;
  /**
   * Preview mode (C2 / t_2c6cf3e2). When true, return the candidate
   * records extraction WOULD append WITHOUT touching the vault — no
   * append, no log event, no dream/retire trigger. Each
   * returned record is built through the SAME `continuityRecordBuilder`
   * path the real write uses, so the preview predicts the real extraction
   * byte-for-byte. Absent/false → existing write-committing behavior,
   * byte-identical. Mirrors the `opts.dryRun` idiom in session `import.ts`.
   */
  readonly dryRun?: boolean;
}

export interface PreCompactExtractResult {
  readonly records: ReadonlyArray<ContinuityRecord>;
  readonly errors: ReadonlyArray<string>;
  readonly skipped: number;
}

interface ExtractedLine {
  /** Normalized label token - open vocabulary, never a closed enum. */
  readonly type: string;
  readonly text: string;
  readonly line: number;
}

/**
 * A labelled line: an optional list bullet, a label built only from
 * letters, digits, spaces, `-` and `_`, a colon, and a non-empty body.
 * The label class is what makes this structural rather than lexical -
 * it names no word in any language, only the characters a label may use.
 */
const LABELLED_LINE_RE = /^(?:[-*]\s*)?([\p{L}\p{N} _-]+?)\s*:\s*(\S.*)$/u;

/**
 * Lines whose colon is punctuation inside a locator rather than a label
 * separator. A URI scheme (`https://`, `file:///`) and a Windows drive
 * path (`C:\...`) both parse as `label: body` by shape alone, so they are
 * refused BEFORE the shape test rather than patched afterwards.
 */
const LOCATOR_LINE_RE = /^(?:[-*]\s*)?[\p{L}][\p{L}\p{N}+.-]*:(?:\/\/|\\)/u;

/** A label longer than this is prose that happens to end in a colon. */
const LABEL_MAX_CHARS = 32;

/** Likewise: real labels are one to three words ("open question"). */
const LABEL_MAX_WORDS = 3;

const DEFAULT_MAX_CHARS = 40_000;

/**
 * Reduce a raw label to the single token recorded as `extract_type`, or
 * `null` when the candidate is not a label at all.
 *
 * NFC + case-fold + collapse each internal whitespace run to `_`, which is
 * the same normalization {@link ../paths/agent-scope.ts} applies to an
 * owner token, plus the word joiner that keeps `Open question` and
 * `open_question` the same key. At least one letter is required so a clock
 * time (`10:30`) or a numbered list (`1: ...`) is never read as a label.
 */
export function normalizePreCompactLabel(raw: string): string | null {
  const trimmed = raw.normalize("NFC").trim();
  if (trimmed.length === 0 || trimmed.length > LABEL_MAX_CHARS) return null;
  if (!/\p{L}/u.test(trimmed)) return null;
  const words = trimmed.split(/\s+/u);
  if (words.length > LABEL_MAX_WORDS) return null;
  return words.join("_").toLowerCase();
}

/** Name of the device-local lock one capture holds from its lookup to its append. */
const CAPTURE_LOCK = "pre-compact-extract";

export function extractPreCompactRecords(
  vault: string,
  input: PreCompactExtractInput,
): PreCompactExtractResult {
  // Before the cut, which could part a code from the words that name it.
  const text = stripSignInSecrets(input.text);
  const boundedText = text.slice(0, input.maxChars ?? DEFAULT_MAX_CHARS);
  const extracted = extractLines(sanitizePreCompactText(boundedText));
  if (extracted.length === 0) return captureResult([], new Map());
  const capture = (): PreCompactExtractResult =>
    captureLines(vault, input, extracted, boundedText.length < text.length);
  return input.dryRun === true ? capture() : withCaptureLock(capture);
}

/**
 * Run `capture` while no other capture of this machine runs, so two that
 * carry the same lines cannot both miss them in the log. A lock that cannot
 * be taken (its holder died a moment ago, a state folder that takes no
 * file) does not cost the session its records: the capture runs without it,
 * after a wait of a second at most, since a shared server waits with it.
 */
function withCaptureLock<T>(capture: () => T): T {
  let entered = false;
  try {
    return withLocalLock(
      join(storesStateDir(), CAPTURE_LOCK),
      () => {
        entered = true;
        return capture();
      },
      Math.min(LOCK_WAIT_INTERACTIVE_MS, storeLockWaitMs()),
    );
  } catch (error) {
    if (entered) throw error;
    return capture();
  }
}

/**
 * The records of one capture. The log is read once, before the first line,
 * and the new records are written together: a read and a write per line made
 * a long capture hold a shared server for minutes, longer with every record
 * the log had.
 */
function captureLines(
  vault: string,
  input: PreCompactExtractInput,
  extracted: ReadonlyArray<ExtractedLine>,
  truncatedInput: boolean,
): PreCompactExtractResult {
  const sourceRefs = extractSourceRefs(input);
  const createdAt = input.createdAt ?? new Date().toISOString();
  const host = input.host?.trim();
  let known: Map<string, ContinuityRecord>;
  try {
    known = recordsByDedupeKey(vault);
  } catch (error) {
    return captureResult(
      extracted.map(() => ({ error })),
      new Map(),
    );
  }
  const added: ContinuityRecord[] = [];
  const build = continuityRecordBuilder(vault);
  // The label is a word of the session and stands in two fields a row keeps.
  const declared = readDeclaredList(declaredListSource().text);
  const results = extracted.map((item): LineResult => {
    const contentHash = hash(`${item.type}\n${item.text}`);
    const keyOf = (type: string): string =>
      [input.sessionId, input.turnStart, input.turnEnd, type, contentHash].join(":");
    const label = hideDeclaredInText(item.type, declared);
    const dedupeKey = keyOf(label);
    // A line that was stored before its label was declared is known by the label.
    const existing = known.get(dedupeKey) ?? known.get(keyOf(item.type));
    if (existing !== undefined) return { record: existing };
    try {
      const record = build({
        kind: "pre_compact_extract",
        createdAt,
        sourceRefs,
        payload: {
          extract_type: label,
          text: item.text,
          line: item.line,
          session_id: input.sessionId,
          turn_start: input.turnStart,
          turn_end: input.turnEnd,
          turn_range: `${input.turnStart}..${input.turnEnd}`,
          ...(host !== undefined && host.length > 0 ? { host } : {}),
          ...(input.interrupted === true ? { interrupted: true } : {}),
          content_hash: contentHash,
          dedupe_key: dedupeKey,
          truncated_input: truncatedInput,
        },
      });
      // Preview mode builds the same record and never writes, so the
      // candidate output predicts the real extraction byte-for-byte (C2).
      if (input.dryRun !== true) {
        added.push(record);
        remember(known, record);
      }
      return { record };
    } catch (error) {
      return { error };
    }
  });
  try {
    return captureResult(results, appendContinuityRecordsApart(vault, added));
  } catch (error) {
    // Nothing was written, for a reason that holds for every new record.
    return captureResult(results, new Map(added.map((record) => [record, error])));
  }
}

/** What one line gave: its record, found in the log or new, or why there is none. */
type LineResult = { readonly record: ContinuityRecord } | { readonly error: unknown };

/** The answer for `results`, in line order; a record in `refused` was not written. */
function captureResult(
  results: ReadonlyArray<LineResult>,
  refused: ReadonlyMap<ContinuityRecord, unknown>,
): PreCompactExtractResult {
  const records: ContinuityRecord[] = [];
  const errors: string[] = [];
  for (const result of results) {
    if ("record" in result && !refused.has(result.record)) {
      records.push(result.record);
      continue;
    }
    const error = "record" in result ? refused.get(result.record) : result.error;
    errors.push(error instanceof Error ? error.message : String(error));
  }
  return Object.freeze({
    records: Object.freeze(records),
    errors: Object.freeze(errors),
    skipped: results.length - records.length,
  });
}

/** The extracts of the log by `dedupe_key`; the first record of a key in log order wins. */
function recordsByDedupeKey(vault: string): Map<string, ContinuityRecord> {
  const known = new Map<string, ContinuityRecord>();
  for (const record of listContinuityRecords(vault, { kind: "pre_compact_extract" })) {
    remember(known, record);
  }
  return known;
}

/** Keep `record` under the key it stores, which redaction may have changed. */
function remember(known: Map<string, ContinuityRecord>, record: ContinuityRecord): void {
  const key = record.payload["dedupe_key"];
  if (typeof key === "string" && !known.has(key)) known.set(key, record);
}

export function sanitizePreCompactText(text: string): string {
  return stripSignInSecrets(text)
    .replace(/data:[^\s;,]+;base64,[A-Za-z0-9+/=]+/g, "[base64]")
    .replace(/\b[A-Za-z0-9+/]{32,}={0,2}\b/g, "[base64]");
}

function extractLines(text: string): ExtractedLine[] {
  const items: ExtractedLine[] = [];
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!.trim();
    if (line.length === 0) continue;
    if (LOCATOR_LINE_RE.test(line)) continue;
    const match = LABELLED_LINE_RE.exec(line);
    if (match === null) continue;
    const type = normalizePreCompactLabel(match[1]!);
    const body = match[2]!.trim();
    if (type === null || body.length === 0) continue;
    items.push({ type, text: body, line: index + 1 });
  }
  return items;
}

function extractSourceRefs(input: PreCompactExtractInput): ReadonlyArray<ContinuitySourceRef> {
  return Object.freeze([
    Object.freeze({ type: "session", id: input.sessionId }),
    Object.freeze({
      type: "turn_range",
      id: `${input.turnStart}..${input.turnEnd}`,
    }),
  ]);
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}
