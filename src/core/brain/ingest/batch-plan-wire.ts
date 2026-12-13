import type { BatchPlan } from "./batch-plan.ts";

/**
 * The wire shape of a batch plan, shared by every surface that emits one: the
 * `brain_ingest_batch_plan` tool and `o2b brain batch-plan --json` (which spreads its own `reconcile` on
 * top). One serializer means a field added here cannot reach one surface and
 * miss the other.
 */
export function serializeBatchPlan(plan: BatchPlan): Record<string, unknown> {
  return {
    source_dir: plan.sourceDir,
    max_batch_bytes: plan.maxBatchBytes,
    max_batch_files: plan.maxBatchFiles,
    total_files: plan.totalFiles,
    total_bytes: plan.totalBytes,
    skipped: [...plan.skipped],
    // The H3 resurrect guard on the wire: sources whose manifest entry is
    // marked retired and whose bytes are unchanged. Only emitted when
    // non-empty, so a plan with no retired entry serializes byte-identically
    // to before.
    ...(plan.skippedRetired.length > 0 ? { skipped_retired: [...plan.skippedRetired] } : {}),
    // Only emitted when the manifest's recorded extraction contract differs
    // from the live one (t_586d5d8b), so a plan under an unchanged contract
    // serializes byte-identically to before. The count names how many files
    // reprocess because of the contract rather than their bytes.
    ...(plan.contractChanged
      ? { contract_changed: true, contract_changed_files: plan.contractChangedFiles }
      : {}),
    // Only emitted when the extractable gate skipped something, so a plan with
    // no extractable declaration serializes byte-identically to before. The
    // reason is the typed token (P4) and `detail` carries the value behind
    // it - the schema_type, or the format of a format skip - so a reader can
    // check the skip without re-reading.
    ...(plan.skippedNonExtractable.length > 0
      ? {
          skipped_non_extractable: plan.skippedNonExtractable.map((s) => ({
            path: s.path,
            reason: s.reason,
            detail: s.detail,
          })),
        }
      : {}),
    // Per-reason counts (P4), emitted only when something was skipped.
    ...(Object.keys(plan.skipReasonCounts).length > 0
      ? { skip_reason_counts: plan.skipReasonCounts }
      : {}),
    // Per-extension unclassifiable counts (P4), emitted only when the walk
    // dropped at least one non-ingestible file, so a tree that is all
    // ingestible serializes byte-identically to before.
    ...(plan.unclassifiable.total > 0
      ? {
          unclassifiable: {
            total: plan.unclassifiable.total,
            by_extension: plan.unclassifiable.byExtension,
          },
        }
      : {}),
    // Only emitted when the repository's own ignore files carried a malformed
    // pattern (t_4b2bd8f7), so a tree that declares none - or declares only
    // well-formed patterns - serializes byte-identically to before.
    ...(plan.ignoreWarnings.length > 0
      ? {
          ignore_warnings: plan.ignoreWarnings.map((w) => ({
            source: w.source,
            line: w.line,
            pattern: w.pattern,
            reason: w.reason,
          })),
        }
      : {}),
    plan_id: plan.planId,
    resumed_completed: plan.resumedCompleted,
    batches: plan.batches.map((b) => ({
      index: b.index,
      total_bytes: b.totalBytes,
      // `format` only for a non-text file, so a Markdown plan is unchanged.
      files: b.files.map((f) => ({
        path: f.path,
        bytes: f.bytes,
        status: f.status,
        ...(f.format !== undefined ? { format: f.format } : {}),
      })),
    })),
  };
}
