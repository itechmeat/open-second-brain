/** Settle a split append's committed prefix without claiming its unwritten changes. */
import type { PulseResult } from "./types.ts";
import type { PulseOutcome } from "./constants.ts";

export interface PartialWrite {
  readonly lines: PulseOutcome | null;
  readonly results: ReadonlyArray<PulseResult>;
  readonly notApplied: readonly [];
  readonly seedWarning: null;
  readonly nameWarning: null;
  readonly seen: null;
  readonly hint: null;
  readonly partial_write: string;
}

/**
 * `starts` holds each change's offset in all planned records, before it
 * was planned. Adoption and work lines precede every change and are
 * already committed on a partial append. The final offset ends the changes.
 * Names are appended after the board records, so none have been written.
 * A no-op planned after an unwritten change is retried too: it may have relied
 * on a change in the working copy that was never stored.
 */
export function partialWrite(
  results: ReadonlyArray<PulseResult>,
  starts: ReadonlyArray<number>,
  committed: number,
  lines: PulseOutcome | null,
): PartialWrite {
  let namesPending = false;
  const settled = results.map((result): PulseResult => {
    if (result.action === "name") {
      namesPending ||= result.outcome !== "already_recorded";
      return namesPending ? { ...result, outcome: "not-recorded" } : result;
    }
    return (starts[result.index + 1] ?? 0) > committed
      ? { ...result, outcome: "not-recorded" }
      : result;
  });
  const retry = settled.filter((r) => r.outcome === "not-recorded").map((r) => r.index);
  return {
    lines,
    results: settled,
    notApplied: [],
    seedWarning: null,
    nameWarning: null,
    seen: null,
    hint: null,
    partial_write:
      retry.length === 0
        ? "The batch was written in part; no changes need to be sent again."
        : `The batch was written in part; send changes at indexes ${retry.join(", ")} again.`,
  };
}
