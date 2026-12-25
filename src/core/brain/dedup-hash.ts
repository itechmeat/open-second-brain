/**
 * Content hash used by `o2b brain scan-inline` (§9) and `o2b brain
 * import-session` (§16) to dedup signals.
 *
 * The hash is computed over a normalised view of the signal payload —
 * topic, signal sign, principle, scope. Two payloads that describe
 * the same rule hash identically even when the source text differs
 * in cosmetic ways (Unicode normal form, whitespace, missing-vs-empty
 * scope). A real edit to `principle` (typo fix, rephrasing) changes
 * the hash — by design: the user re-stated the rule, treat it as a
 * fresh signal.
 *
 * It is the hash of the text as it is stored: credentials are hidden
 * first, so a call and its replay, which only knows the hidden text, are
 * one signal. A text without a credential is hashed as it stands.
 *
 * `agent` is deliberately excluded. The same rule from two different
 * agents is still one rule; dream is what assigns provenance through
 * `evidenced_by`.
 *
 * Output: lowercase hex sha256 (64 chars).
 *
 * This leaf keeps the hash and the index entry/options shapes only.
 * Building the index (the file walk, its cache, and the switched
 * vault's store fold) is a read of the signal corpus and lives with
 * its cache (`core/audit/dedup-index-cache.ts`).
 */

import { createHash } from "node:crypto";

import type { Safeguard } from "../integrity/index.ts";
import { hideCredentials } from "../redactor.ts";
import { normalizeForDedup } from "../text/index.ts";

export interface DedupHashInput {
  readonly topic: string;
  readonly signal: "positive" | "negative";
  readonly principle: string;
  readonly scope?: string;
}

export interface DedupIndexEntry {
  readonly id: string;
  readonly path: string;
}

export interface DedupIndexOptions {
  /**
   * Sink for per-file read or parse failures. By default they are skipped
   * silently: the doctor surfaces malformed signals separately, and the
   * dedup builder is best-effort.
   */
  readonly onError?: (path: string, message: string) => void;
  /**
   * Cooperative deadline, checked per directory and per file. The walk is
   * synchronous I/O in {@link buildDedupIndex}, so a timer cannot cut it
   * short; this is how a hook with a host deadline stops it in time.
   */
  readonly safeguard?: Safeguard;
  /**
   * Read every file, trusting nothing from the cache. For a read-back that
   * must measure the disk rather than a record of it (the import census).
   */
  readonly fresh?: boolean;
  /**
   * Count the signals that wait for approval as well (default). `false` for
   * a caller that asks what the approved signals hold.
   */
  readonly staged?: boolean;
}

export interface LoadDedupIndexOptions extends DedupIndexOptions {
  /** Parallel file operations for the async walk. Default 32. */
  readonly concurrency?: number;
}

/**
 * The hash of a signal's stored text, so its credentials are hidden first.
 * An earlier version hashed the text as received: a signal it stored from a
 * text with a credential is written once more when that text is read again.
 */
export function computeDedupHash(input: DedupHashInput): string {
  // Use NUL as the field separator so a topic / principle containing
  // any printable character can't collide with the next field's prefix.
  const parts = [
    normalizeForDedup(input.topic.trim()),
    input.signal,
    normalizeForDedup(hideCredentials(input.principle).trim().replace(/\s+/g, " ")),
    normalizeForDedup(hideCredentials(input.scope ?? "").trim()),
  ];
  return createHash("sha256").update(parts.join("\u0000")).digest("hex");
}
