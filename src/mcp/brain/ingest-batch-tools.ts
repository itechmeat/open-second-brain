/**
 * The batch plan (task 3.19): `brain_ingest_batch_plan` and the wire
 * serializer the tool, the CLI verb and the tests share. Split from
 * `ingest-tools.ts`; registration happens through that module's
 * registry, which preserves the public INGEST_TOOLS surface.
 */

import { serializeImportCensus } from "../../core/brain/import-census.ts";
import { planBatches } from "../../core/sources/ingest/batch-plan.ts";
import { serializeBatchPlan } from "../../core/sources/ingest/batch-plan-wire.ts";
import { clearCheckpoint } from "../../core/sources/ingest/checkpoint.ts";
import { reconcilePlan } from "../../core/sources/ingest/reconcile.ts";
import { coerceBoolOptional, coerceInt, coerceStr, coerceStrList } from "../coerce.ts";
import { type ServerContext } from "../tool-contract.ts";
import { readableAtContextReach } from "./reach-readable.ts";
import { DEFAULT_MAX_BATCH_BYTES, DEFAULT_MAX_BATCH_FILES } from "./ingest-source-tools.ts";
import { censusIngestedPaths } from "../../core/brain/import-census.ts";

export async function toolBrainIngestBatchPlan(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const sourceDir = coerceStr(args, "source_dir", true)!;
  const maxBatchBytes = coerceInt(
    args,
    "max_batch_bytes",
    DEFAULT_MAX_BATCH_BYTES,
    1,
    Number.MAX_SAFE_INTEGER,
  );
  const maxBatchFiles = coerceInt(
    args,
    "max_batch_files",
    DEFAULT_MAX_BATCH_FILES,
    1,
    Number.MAX_SAFE_INTEGER,
  );
  const resume = coerceBoolOptional(args, "resume") ?? false;
  const reconcile = coerceBoolOptional(args, "reconcile") ?? false;
  const srcSubpath = coerceStr(args, "src_subpath", false) ?? undefined;
  const exclude = coerceStrList(args, "exclude");
  // A file the caller may not read at its reach is planned as an absent one.
  const include = readableAtContextReach(ctx);
  const plan = planBatches(ctx.vault, sourceDir, {
    maxBatchBytes,
    maxBatchFiles,
    resume,
    include,
    ...(srcSubpath !== undefined ? { srcSubpath } : {}),
    ...(exclude.length > 0 ? { exclude } : {}),
  });
  // Reconcile BEFORE any checkpoint clear below, so the gap report reads a live
  // checkpoint. Read-only: it only diffs dispatched vs completed.
  const report = reconcile
    ? reconcilePlan(ctx.vault, plan, censusIngestedPaths, include)
    : undefined;
  // A resumed plan that comes back empty is fully drained: drop its checkpoint
  // (the content manifest is the authoritative final state from here on).
  if (resume && plan.batches.length === 0) {
    clearCheckpoint(ctx.vault, plan.planId);
  }
  const serialized = serializeBatchPlan(plan);
  return report === undefined
    ? serialized
    : {
        ...serialized,
        reconcile: {
          plan_id: report.planId,
          dispatched: [...report.dispatched],
          ingested: [...report.ingested],
          missing: [...report.missing],
          complete: report.complete,
          census: serializeImportCensus(report.census),
        },
      };
}
