/**
 * Post-import read-back census (nothing-writes-silently, Unit F).
 *
 * Every import surface in this build reported what it BELIEVED it had done:
 * `signals_created: 40`, `ingested: [...]`. Nothing ever went back to the
 * vault afterwards and asked whether those forty items are there. When a
 * write is lost - a crash between the write and the fsync, a sync conflict
 * that resolved the other way, a directory an operator cleaned - the counter
 * still says forty, and the loss is invisible until somebody misses the note.
 *
 * This module is that second look. It re-reads the vault through the keys the
 * import ALREADY uses, and reports `attempted / found / missing` in the wave's
 * shared reconciliation vocabulary (the door of the store engine, {@link ../store-engine/index.ts}) -
 * which is what makes `missing` a list of NAMED keys rather than a number.
 * A count on its own is the misleading no-op this unit removes: "40 attempted,
 * 38 found" reads as accounted for while nobody can say which two vanished.
 *
 * ## No new index, no new hash
 *
 * Both lanes read back over the key the lane already keys on:
 *
 *   - sessions: the signal dedup hash ({@link ./dedup-hash.ts}), read back
 *     through the same `buildDedupIndex` walk of `Brain/inbox/`,
 *     `Brain/inbox/processed/` and `Brain/inbox/archived/` that the import
 *     consults before every write (with `fresh: true`, so no cached entry
 *     answers for a file).
 *     A hash the index cannot find is a signal that is not on disk.
 *   - ingest: the content-hash manifest ({@link ./ingest/content-manifest.ts}),
 *     read back through the same `classifyPaths`. A claimed path counts as
 *     found only when the manifest recorded it AND the bytes on disk still
 *     hash to what was recorded - anything else is a claim nobody can
 *     reproduce.
 *
 * ## What the sessions census does and does not cover
 *
 * It covers the signals the import wrote through its own `writeSignal` call,
 * which always land in `Brain/inbox/`. It does NOT cover extracted facts:
 * those route through `routeExtractedFacts`, whose write target moves to
 * `Brain/pending/` when the write-approval gate is on, and a read-back over
 * the inbox alone would report every staged fact as lost. Naming the scope is
 * the point - a census that quietly covered two thirds of a run would be the
 * same lie in a smaller font.
 *
 * Read-only and idempotent: nothing here writes a byte.
 */

import { canonicalNotePath } from "../path-safety.ts";
import { buildDedupIndex } from "../audit/dedup-telemetry.ts";
import { classifyPaths, readManifest } from "../sources/ingest/content-manifest.ts";
import { buildReconciliationReport, deriveReconciliationOutcome } from "../store-engine/index.ts";

// The census shape is a fact the batch reconciliation of the sources
// reads as well; it lives in `ingest/reconcile.ts` and is re-exported here
// by name.
export type { ImportCensus } from "../sources/ingest/reconcile.ts";
import type { ImportCensus } from "../sources/ingest/reconcile.ts";

/**
 * Build a census from a claim list and a presence test. `claimed` is deduped
 * first: a key claimed twice is one claim, and counting it twice would inflate
 * `attempted` into a number no read-back could ever satisfy.
 */
export function buildReadBackCensus(
  claimed: ReadonlyArray<string>,
  present: (key: string) => boolean,
): ImportCensus {
  const keys = [...new Set(claimed)];
  const missing: string[] = [];
  let found = 0;
  for (const key of keys) {
    if (present(key)) found++;
    else missing.push(key);
  }
  // Sorted so the finding reads the same whatever order the run happened to
  // claim its keys in - a report an operator diffs across runs.
  missing.sort();
  const report = buildReconciliationReport({ attempted: keys.length, found, missing });
  return Object.freeze({
    attempted: report.attempted,
    found: report.found,
    missing: report.missing,
    outcome: deriveReconciliationOutcome(report),
  });
}

/**
 * Sessions lane: read back the dedup hashes of the signals an import claims to
 * have written. The index is built FRESH from disk here - the map the import
 * mutated as it ran is its own belief, and asking a belief to confirm itself
 * measures nothing.
 */
export function censusSessionSignals(
  vault: string,
  claimedHashes: ReadonlyArray<string>,
): ImportCensus {
  if (claimedHashes.length === 0) return buildReadBackCensus([], () => true);
  const index = buildDedupIndex(vault, { fresh: true });
  return buildReadBackCensus(claimedHashes, (hash) => index.has(hash));
}

/**
 * Ingest lane: read back the content-manifest entries of the sources an
 * ingest claims to have completed. Found means the manifest recorded the
 * path, it is still on disk, and it still hashes to the recorded digest -
 * the `unchanged` classification, and `retired` beside it: a retirement
 * marks the entry `retired_into` a canonical page and removes the DERIVED
 * copy, never the source, so a byte-identical source behind the marker is
 * a claim the vault still reproduces, not a loss (reconcilePlan re-reads
 * a plan's completed set, and a source retired between two runs of the
 * same plan is still on disk). A path that is `new` (never recorded),
 * `modified` (recorded hash no longer matches) or `missing` (gone from
 * disk) is a claim the manifest cannot confirm.
 */
export function censusIngestedPaths(
  vault: string,
  claimedPaths: ReadonlyArray<string>,
): ImportCensus {
  if (claimedPaths.length === 0) return buildReadBackCensus([], () => true);
  // Canonical on both sides: `classifyPaths` reports canonical keys, so a
  // claim spelled any other way would never match its own classification.
  const keys = [...new Set(claimedPaths.map((p) => canonicalNotePath(p)))];
  const classification = classifyPaths(vault, keys, readManifest(vault));
  const confirmed = new Set([...classification.unchanged, ...classification.retired]);
  return buildReadBackCensus(keys, (path) => confirmed.has(path));
}

/**
 * The one wire shape both lanes emit, so a CLI reading and an MCP reading of
 * the same census cannot drift into two spellings of the same finding.
 */
export function serializeImportCensus(census: ImportCensus): Record<string, unknown> {
  return {
    attempted: census.attempted,
    found: census.found,
    missing: [...census.missing],
    outcome: census.outcome,
  };
}
