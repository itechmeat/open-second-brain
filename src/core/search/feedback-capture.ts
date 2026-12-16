/**
 * The capture half of recall feedback: re-run the judged query and
 * hand the outcome to `feedback.ts`, which records it. This file
 * holds no writes, ledger names or store reads of its own.
 */

import {
  recordCapturedRecallFeedback,
  type CaptureRecallFeedbackInput,
  type CaptureRecallFeedbackOutcome,
} from "./feedback.ts";
import type { ReindexStartInput, ResolvedSearchConfig } from "./types.ts";

/**
 * How deep the judged query is re-run before the verdict is scored.
 * Hoisted so the depth is named where it is decided rather than inline.
 */
const FEEDBACK_RERUN_LIMIT = 50;

/**
 * Shared CLI/MCP capture path: re-run the query, read the judged
 * result's per-layer contributions at retrieval time, and record the
 * event. When the path is no longer in the result set the event is
 * still recorded, with zero contributions, which the fold skips for
 * layer signal but keeps in the audit trail. `search.ts` is imported
 * lazily because it reaches `feedback.ts` through the pipeline files
 * for ranking integration, so a static import here would close the
 * cycle (the same lazy-import seam search.ts itself uses for the
 * indexer). `backgroundBuild` is the reindex-start input entry code
 * supplies, handed on to the re-run.
 */
export async function captureRecallFeedback(
  config: ResolvedSearchConfig,
  input: CaptureRecallFeedbackInput,
  backgroundBuild?: ReindexStartInput,
): Promise<CaptureRecallFeedbackOutcome> {
  const { search } = await import("./search.ts");
  const outcome = await search(config, {
    query: input.query,
    limit: FEEDBACK_RERUN_LIMIT,
    ...(input.transportReach !== undefined ? { transportReach: input.transportReach } : {}),
    ...(backgroundBuild !== undefined ? { backgroundBuild } : {}),
  });
  return recordCapturedRecallFeedback(config, input, outcome);
}
