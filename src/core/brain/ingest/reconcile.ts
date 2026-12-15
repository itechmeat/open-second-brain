/**
 * Dispatched-vs-ingested reconciliation for batch plans (P5, t_d067a153).
 *
 * A large-folder ingest is planned by {@link planBatches} and dispatched as
 * parallel subagents; each completed item folds into the plan's checkpoint via
 * {@link ../ingest/ingest.ts:ingestSource}'s `planId`. Nothing, however, told
 * the operator when the agent response quietly dropped a dispatched source. This
 * module closes that loop: {@link reconcilePlan} diffs the plan's dispatched set
 * against the checkpoint's completed entries and returns the gap.
 *
 * Report, not retry (a deliberate design decision): reconcile re-dispatches
 * nothing. It only reads the checkpoint and returns/warns what is missing;
 * re-ingesting the gap stays operator-driven. It is therefore read-only over
 * checkpoint state and idempotent - the same plan and checkpoint always yield
 * the same report, and calling it never mutates a byte on disk.
 *
 * The dispatched set is the full ingestible set the plan enumerated: the files
 * still packed into batches PLUS the files the content-hash manifest classified
 * `unchanged` (already ingested in a prior run of the same plan). Reconciling
 * that union against the checkpoint means a plan re-run after a partial ingest
 * still names exactly the sources that never landed.
 *
 * Read-back census (nothing-writes-silently, Unit F). The gap above is
 * computed from what the CHECKPOINT says - a record of the run's own claims.
 * A claim is not evidence: a source recorded as completed whose bytes are no
 * longer on disk, or whose content hash no longer matches what the manifest
 * recorded, is a completed ingest nobody can reproduce. The census re-reads
 * the manifest for exactly the sources this report calls `ingested` and names
 * the ones that do not read back. Still read-only, still idempotent - it
 * hashes files it is already reporting on and writes nothing.
 */

import type { ReconciliationOutcome } from "../../reconciliation-report.ts";
import type { BatchPlan } from "./batch-plan.ts";
import { readCheckpoint } from "./checkpoint.ts";

/**
 * One import's read-back result, flattened for the result payloads it rides
 * on. `missing` names its keys; there is no constructor here that takes a
 * bare count instead.
 */
export interface ImportCensus {
  /** Distinct keys the import claims to have written. */
  readonly attempted: number;
  /** Claimed keys a fresh read of the vault can still find. */
  readonly found: number;
  /** Every claimed key the read-back could NOT find, named and sorted. */
  readonly missing: ReadonlyArray<string>;
  /** `complete` when nothing is missing, `partial` otherwise. */
  readonly outcome: ReconciliationOutcome;
}

/**
 * Read back the content-manifest entries of the sources a run claims to
 * have completed (`censusIngestedPaths` in `import-census.ts`), supplied
 * by the entry code.
 */
export type CensusIngestedPaths = (
  vault: string,
  claimedPaths: ReadonlyArray<string>,
) => ImportCensus;

/** The gap report for one plan: what was dispatched vs what actually ingested. */
export interface ReconcileReport {
  /** The plan id the report is keyed on (matches {@link BatchPlan.planId}). */
  readonly planId: string;
  /** Every ingestible source the plan enumerated, sorted and deduped. */
  readonly dispatched: readonly string[];
  /** Dispatched sources the checkpoint confirms ingested, sorted. */
  readonly ingested: readonly string[];
  /** Dispatched sources the checkpoint never recorded - the gap, sorted. */
  readonly missing: readonly string[];
  /** True when the gap is empty (every dispatched source ingested). */
  readonly complete: boolean;
  /**
   * Read-back census over {@link ReconcileReport.ingested}: of the sources
   * this report calls ingested, how many the content manifest can still
   * confirm, and the named paths it cannot. `complete` above answers "did
   * everything dispatched get claimed"; this answers "is every claim true".
   */
  readonly census: ImportCensus;
}

/**
 * Reconcile a batch plan against its checkpoint. Returns the set of dispatched
 * sources that never reached the checkpoint's completed set. Read-only and
 * idempotent: it reads the checkpoint keyed on `plan.planId` and mutates
 * nothing. A plan that dispatched nothing, or whose sources all completed,
 * reports an empty (explicitly `complete`) gap.
 */
export function reconcilePlan(
  vault: string,
  plan: BatchPlan,
  censusIngestedPaths: CensusIngestedPaths,
  include?: (rel: string) => boolean,
): ReconcileReport {
  // The checkpoint may record a source the plan itself left out for this
  // caller (see `BatchPlanOptions.include`); it is left out here too.
  const recorded = readCheckpoint(vault, plan.planId)?.completed ?? [];
  const completed = new Set(
    include === undefined ? recorded : recorded.filter((path) => include(path)),
  );

  // Batch files are the sources actually dispatched for (re)ingest this run.
  const batchFiles = new Set<string>();
  for (const batch of plan.batches) {
    for (const file of batch.files) batchFiles.add(file.path);
  }
  // Manifest-`unchanged` skips are ingested by definition (their content hash
  // already matched a prior ingest). `--resume` drops completed items before
  // building batches/skips, so a checkpoint completion is the only surviving
  // record of a fully-resumed source - fold it in so it is not lost.
  const confirmed = new Set<string>([...plan.skipped, ...completed]);

  const dispatched = [...new Set<string>([...batchFiles, ...confirmed])].toSorted();
  const ingested: string[] = [];
  const missing: string[] = [];
  for (const path of dispatched) {
    // Missing only for a dispatched batch source with neither a manifest-skip
    // nor a checkpoint confirmation. Skips and checkpointed paths are ingested.
    if (confirmed.has(path)) ingested.push(path);
    else missing.push(path);
  }

  return {
    planId: plan.planId,
    dispatched,
    ingested,
    missing,
    complete: missing.length === 0,
    census: censusIngestedPaths(vault, ingested),
  };
}
