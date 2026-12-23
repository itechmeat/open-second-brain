/**
 * U3 - who is still standing on ground that moved?
 *
 * Supersession in this store runs one way. `moveToRetired` stamps
 * `retired_at` on a rule, `tombstone` stamps `tombstoned_at` on a memory,
 * `temporalReplace` closes a fact's `valid_until` - and each of them
 * writes the record forward. Nothing walks the other way. A decision
 * receipt written last month naming a rule retired last week reads today
 * exactly like one naming a rule that still holds, and so does a live
 * artifact whose body still cites it. The state changed; every consumer
 * of it kept its original appearance.
 *
 * This check is that reverse walk: given a state that changed at T, name
 * the consumers written strictly before T that still cite it.
 *
 * ## What already exists, at a different granularity
 *
 * `pack-stamp.ts` and the anticipatory cache already perform a BACKWARD
 * invalidation of a sort: a persisted context pack carries a digest over
 * the whole Brain tree plus the corpus generation, and a cached pack
 * whose digest no longer matches is discarded. That is a coarse,
 * whole-tree, binary answer - something under `Brain/` moved, so this
 * cached blob is suspect - and it is the right answer for a cache. It
 * cannot say WHICH state moved, WHICH consumers rest on it, or that a
 * consumer written after the move is fine. This check is the per-edge
 * reading of the same question, and it deliberately reuses none of that
 * machinery: a digest that changes on any byte is the wrong instrument
 * for naming one edge.
 *
 * ## The consumer side reads receipts, not outcomes
 *
 * `brain_context_pack_outcome` is a SELF-REPORTED row - an agent saying
 * how a pack went - and it does not record what the pack contained. The
 * record carrying the consumed item list is the `context_receipt`
 * continuity record, whose `payload.items[].id` is the injected set. The
 * join reads those.
 *
 * ## Never-measured is not clean
 *
 * Receipt emission is opt-in. A vault with the telemetry gate off has
 * zero receipts, and a join over zero consumers finds zero problems -
 * which is byte-identical to a vault whose consumers are all current.
 * `ContextReceiptFoldEmpty` in `context-receipts.ts` exists for exactly
 * this reason, and the report inherits its contract: `recorded: false`
 * says the mechanism did not run, and the check pushes no issue for it
 * rather than reporting a clean bill of health over an unmeasured store.
 *
 * ## The split
 *
 * The join (`joinStaleDependencies`, with the vocabularies and row shapes
 * in `../hygiene/stale-dependency-join.ts`, below both this check and the
 * collector) is pure - two lists in, rows out, no clock, no filesystem -
 * so every rule is reachable from a unit test without a vault. The
 * collection lives in
 * `../stale-dependency.ts`, in the pure-kernel / impure-collector shape
 * `maintenance/action-scorer.ts` and `partner/codegraph-health.ts`
 * already use.
 *
 * This module is the LEAF of that pair: the collector imports the kernel,
 * the vocabularies and the constants from here, and nothing here imports
 * the collector. The check still needs one, so it takes it as an argument
 * - {@link makeStaleDependencyCheck} - and `doctor.ts`, which is already
 * the registry and therefore already the place both halves meet, supplies
 * it. Importing the collector directly instead would close a loop between
 * two modules that each define something the other needs, which is the
 * shape `tests/core/architecture/import-cycles.test.ts` refuses.
 */

import { MissingOperationError } from "../../paths/index.ts";
import type { StaleDependencyRow } from "../../upkeep/index.ts";
import type { DoctorCheck, DoctorPolicy } from "./check.ts";
import { reportSweptFailure, SWEEP_ORIGIN } from "../../integrity/index.ts";

// ----- Constants ------------------------------------------------------------

/** Doctor issue code for a consumer resting on a state that has changed. */
export const STALE_DEPENDENCY_CODE = "stale-dependency";

/** Subsystem name the collector's failed reads are reported under. */
const STALE_DEPENDENCY_SITE = "brain.doctor.staleDependency";

/**
 * What an operator reads when states changed and nothing recorded what
 * consumed them. It names the mechanism rather than the absence, because
 * the honest statement is about the measurement and not about the store,
 * and it carries the count so the sentence says how much is unaccounted
 * for rather than merely that something is.
 */
function STALE_DEPENDENCY_UNMEASURED(statesChanged: number): string {
  const states = statesChanged === 1 ? "1 state" : `${statesChanged} states`;
  return (
    `context and decision consumers were not measured: ${states} stopped being current and ` +
    "no context receipts or decision-change receipts were recorded in the audit window, so " +
    "packs and decisions built on them cannot be checked; live records citing them are " +
    "reported above"
  );
}

// ----- The check ------------------------------------------------------------

/**
 * What the operator cannot conclude when the consumer read fails.
 *
 * Written out here because `[UNSURE]` renders it verbatim, and "a
 * directory could not be read" on its own does not say which question
 * went unanswered.
 */
const STALE_DEPENDENCY_CONSEQUENCE =
  "no consumer of a superseded state was joined, so a receipt or artifact resting on a retired " +
  "rule is missing from this report";

/**
 * The collector, as the check consumes it.
 *
 * Structural rather than imported: the check reads three fields off the
 * report, and declaring them here is what keeps this module a leaf.
 * `StaleDependencyReport` satisfies it by shape.
 */
export type StaleDependencyAudit = (
  vault: string,
  opts: { readonly now: Date; readonly policy: DoctorPolicy },
) => {
  readonly receipts_recorded: boolean;
  readonly rows: ReadonlyArray<StaleDependencyRow>;
  readonly states_changed: number;
};

/**
 * Reverse stale-dependency audit, over the collector it is handed.
 *
 * `failSoft` because this is the first check to read the continuity log,
 * and a continuity store broken in a way nothing here anticipates must
 * not blank the twenty-five findings around it. That is a backstop, not
 * the handling: the read failure this check EXPECTS - a continuity or
 * receipt directory that exists and cannot be entered - is caught below
 * and reported through the uncertainty channel, because a swallowed
 * throw is the same false clean bill of health the wave exists to
 * remove.
 *
 * A vault that recorded no receipts produces no issue, and an
 * uncertainty entry only when states actually changed in the window. The
 * report has always carried `recorded: false`, but a flag nothing
 * renders is not a statement anybody reads: through the doctor an
 * unmeasured store looked exactly like a clean one, because both
 * produced an empty issue list. The uncertainty channel is where this
 * codebase already says "the check did not run", so that is where it
 * says it - and it stays quiet when nothing was retired, tombstoned or
 * superseded, because then there is nothing whose consumers could have
 * gone stale and the unmeasured audit cost the operator nothing.
 */
export function makeStaleDependencyCheck(audit?: StaleDependencyAudit): DoctorCheck {
  return {
    failSoft: true,
    run({ vault, now, policy }, { issues, uncertain }) {
      let report;
      try {
        report = (audit ?? policy.auditStaleDependencies)(vault, { now, policy });
      } catch (err) {
        if (err instanceof MissingOperationError) throw err;
        const failure = asReadFailure(err, policy);
        reportSweptFailure(
          failure.path,
          failure.action,
          failure.cause,
          {
            site: STALE_DEPENDENCY_SITE,
            consequence: STALE_DEPENDENCY_CONSEQUENCE,
            uncertain,
          },
          SWEEP_ORIGIN.root,
        );
        return;
      }
      // The receipt-borne half is what an absent telemetry trail costs;
      // the artifact half was computed either way, so its rows are reported
      // regardless and the notice below scopes itself to what was missed.
      if (!report.receipts_recorded && report.states_changed > 0) {
        uncertain.push({
          code: STALE_DEPENDENCY_CODE,
          message: STALE_DEPENDENCY_UNMEASURED(report.states_changed),
        });
      }
      for (const row of report.rows) {
        issues.push({
          severity: "warning",
          code: STALE_DEPENDENCY_CODE,
          path: row.state_path,
          target: row.state,
          sources: Object.freeze(row.consumers.map((consumer) => consumer.id)),
          message: describeRow(row),
        });
      }
    },
  };
}

/**
 * The sentence an operator reads.
 *
 * It names the true total first and the listed subset second, so a
 * capped row can never be mistaken for the complete set - the failure
 * mode a bare list of twenty entries has.
 */
function describeRow(row: StaleDependencyRow): string {
  const listed = row.consumers.map((c) => `${c.kind} ${c.id} (${c.written_at})`).join(", ");
  const shown =
    row.consumer_total > row.consumers.length
      ? `, showing ${row.consumers.length} of them: ${listed}`
      : `: ${listed}`;
  return (
    `${row.state} became ${row.state_kind} at ${row.changed_at}; ` +
    `${row.consumer_total} consumer(s) written before that still rest on it${shown}`
  );
}

/** What the collector could not read, in the shape the sweep reports. */
interface StaleDependencyReadFailure {
  readonly path: string;
  readonly action: string;
  readonly cause: unknown;
}

/**
 * Unwrap the collector's typed read failure.
 *
 * The original `cause` is handed on rather than the wrapper, because the
 * sweep decides absent-versus-unreadable from the `errno` and a wrapper
 * carries none - an absent optional directory would otherwise be
 * reported as a subtree the doctor failed to enter.
 */
function asReadFailure(
  err: unknown,
  policy: Pick<DoctorPolicy, "StaleDependencyReadError">,
): StaleDependencyReadFailure {
  if (err instanceof policy.StaleDependencyReadError) {
    return { path: err.path, action: err.action, cause: err.cause };
  }
  return { path: UNKNOWN_FAILURE_PATH, action: "stale-dependency audit failed", cause: err };
}

/** Stands where a path would, for a throw that named none. */
const UNKNOWN_FAILURE_PATH = "";
