/**
 * Provenance stamp and validity window for a context pack
 * (context-integrity-gates, Unit B).
 *
 * The pure vocabulary and the comparison live here; the live token
 * computation and the search reads live in `core/search/pack-stamp.ts`,
 * a later module that imports this one downward.
 */

import { compareStamps, formatStampMismatch, type StampTokens } from "../integrity/stamp.ts";

/**
 * The stamp's field names. Caller-owned by `stamp.ts`'s contract, so
 * they are named once here and reused by every consumer rather than
 * respelled at each comparison site.
 */
export const PACK_STAMP_FIELD = Object.freeze({
  /** Index identity: embedding model, dimension, schema, revision. */
  corpusGeneration: "corpus_generation",
  /** Digest over the Brain files the pack walks. */
  brainTree: "brain_tree",
} as const);

/** What a pack was derived from, and how long it stays servable. */
export interface ContextPackStamp {
  /** Tokens identifying the vault state at build time. */
  readonly tokens: StampTokens;
  /** ISO instant the pack was built. */
  readonly generatedAt: string;
  /** ISO instant past which the pack is refused regardless of drift. */
  readonly expiresAt: string;
}

/**
 * Recorded when the index file EXISTS but cannot be opened or queried.
 *
 * A distinct recorded value, not `null`. `null` means unrecorded, and
 * two unrecorded sides are not a finding by `stamp.ts`'s contract - so
 * folding a corrupt index onto "no index" would make a pack stamped
 * before the corruption compare EQUAL to one validated after it. The
 * sentinel keeps the two states apart and makes the repair itself a
 * named drift.
 */
export const CORPUS_GENERATION_UNREADABLE = "index-unreadable";

/**
 * Why a stamped pack must not be served, or `null` when it may be.
 *
 * The window is checked first and unconditionally: it is the backstop
 * for the changes a token cannot observe, so an expired pack is refused
 * even when every token still matches. An unparseable expiry is refused
 * too - a validity window that cannot be read is not a valid one.
 *
 * The gate is binary here, with no `off` mode, and deliberately: a pack
 * whose stamp no longer matches IS stale, which is unambiguous. Only the
 * two units whose condition is environment-dependent take a mode.
 */
export function packStampRefusal(
  recorded: ContextPackStamp,
  live: StampTokens,
  now: Date,
): string | null {
  const expiresMs = Date.parse(recorded.expiresAt);
  if (!Number.isFinite(expiresMs) || now.getTime() >= expiresMs) {
    return `pack validity window expired at ${recorded.expiresAt} (now ${now.toISOString()})`;
  }
  const drift = compareStamps(recorded.tokens, live);
  if (drift.length === 0) return null;
  return `source stamp drifted: ${drift.map(formatStampMismatch).join("; ")}`;
}
