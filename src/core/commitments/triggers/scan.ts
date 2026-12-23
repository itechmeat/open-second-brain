/**
 * Trigger scan (Workspace Insight Suite, t_cd1fee79): one explicit
 * pull that runs the existing report generators, normalizes their
 * findings through the adapters, and persists deduped triggers.
 */

import { MissingOperationError } from "../../paths/index.ts";
import { buildRetentionReview } from "../../rules/retention.ts";
import { collisionCandidates, detectAgentCollisions } from "../../claims/truth/collision.ts";
import { readClaimEvents } from "../../claims/truth/store.ts";
import {
  candidatesFromHealth,
  candidatesFromRetention,
  type TriggerHealthReport,
} from "./adapters.ts";
import { createTriggersCountedAtReach } from "./create-at-reach.ts";
import { type CreateTriggersOptions, type CreateTriggersResult } from "./store.ts";
import type { InsightCandidate } from "./types.ts";

/**
 * The doctor pass the scan reads semantic health from, with the options
 * it has always passed. Entry composition binds it (`runDoctor`); the
 * scan never imports the doctor.
 */
export type TriggerDoctorPass = (
  vault: string,
  opts: { readonly now?: Date; readonly readable?: (rel: string) => boolean },
) => { readonly semantic_health?: TriggerHealthReport };

export interface ScanTriggersOptions extends CreateTriggersOptions {
  /** The doctor pass, bound by entry composition. */
  readonly doctorPass: TriggerDoctorPass;
  /** Extra candidates from other producers (synthesis, ideas). */
  readonly extraCandidates?: ReadonlyArray<InsightCandidate>;
  /**
   * The vault-relative paths the scanning reader may read. When given,
   * the semantic-health and retention sources run over those records
   * only, so a withheld record yields no candidate, is counted in no
   * total and is written into no trigger. Absent: every record.
   */
  readonly readable?: (rel: string) => boolean;
  /**
   * May the scanning reader see the page a claim cites as its source?
   * When given, the collision source reads only those claims: a finding
   * names the entity, the agents and the number of claims. Absent: every
   * claim.
   */
  readonly claimVisible?: (source: string) => boolean;
}

export interface ScanTriggersResult extends CreateTriggersResult {
  readonly candidates: number;
}

/**
 * Generate trigger candidates from semantic health and retention data,
 * then persist them with cooldown dedup. Fail-soft per source: a
 * report that cannot run contributes nothing rather than aborting the
 * scan.
 */
export function scanTriggers(vault: string, opts: ScanTriggersOptions): ScanTriggersResult {
  const candidates: InsightCandidate[] = [];
  try {
    const readable = opts.readable;
    // The caller's clock rides through to every source: the doctor's
    // age-based checks (stale claims) judged the scan against the wall
    // clock while the retention and collision sources used `opts.now`,
    // so an injected `now` was only half-honoured and a scan pinned for
    // determinism still moved with the calendar.
    const doctor = opts.doctorPass(vault, {
      now: opts.now,
      ...(readable !== undefined ? { readable } : {}),
    });
    if (doctor.semantic_health !== undefined) {
      candidates.push(...candidatesFromHealth(doctor.semantic_health));
    }
  } catch (error) {
    if (error instanceof MissingOperationError) throw error;
    // semantic health unavailable - skip the source
  }
  try {
    const review = buildRetentionReview(vault, { now: opts.now });
    const readable = opts.readable;
    candidates.push(
      ...candidatesFromRetention(
        readable === undefined
          ? review
          : { ...review, recommendations: review.recommendations.filter((r) => readable(r.path)) },
      ),
    );
  } catch {
    // retention review unavailable - skip the source
  }
  try {
    // Cross-agent collisions (t_f2b225b1): an empty ledger detects
    // nothing, so vaults without claim events stay byte-identical.
    const events = readClaimEvents(vault).events.filter(
      (event) => opts.claimVisible?.(event.source) ?? true,
    );
    if (events.length > 0) {
      candidates.push(...collisionCandidates(detectAgentCollisions(events, { now: opts.now })));
    }
  } catch {
    // claim ledger unavailable - skip the source
  }
  candidates.push(...(opts.extraCandidates ?? []));

  // On the fold of every partition, its answer narrowed below local reach;
  // `candidates` leaves out the findings whose trigger or skip the answer
  // leaves out, so it counts what `created` and `skipped` show.
  const { result, withheld } = createTriggersCountedAtReach(vault, candidates, opts);
  return Object.freeze({ ...result, candidates: candidates.length - withheld });
}
