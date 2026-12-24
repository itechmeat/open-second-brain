/**
 * Glue layer that gathers vault-maintenance signals (page-dedup
 * candidates, lint demotions / merged-link rewrites, token-footprint
 * excess) and hands them to the pure `scoreActions` function.
 *
 * Lives in `maintenance/` so the pure scorer stays I/O-free and both
 * `digest.ts` (read-only summary) and the `brain_doctor` MCP tool
 * can share the same collection logic without depending on each
 * other.
 *
 * The collection is fail-soft per signal, and the failures it absorbs
 * are NAMED: each failed scan is handed to the `onError` observer as a
 * {@link MaintenanceCollectError} while the remaining signals still
 * collect and the actions still return. A signal that fails
 * contributes no actions either way - what the observer buys is the
 * difference between a thin report because the vault is healthy and a
 * thin report because a scan refused.
 */

import { MissingOperationError, requirePolicyOperations } from "../../paths/index.ts";
import {
  lintConsolidate,
  LINT_CONSOLIDATE_POLICY_MEMBERS,
  type LintConsolidatePolicy,
} from "../lint-consolidate.ts";
import { findDuplicateCandidates } from "../page-dedup.ts";
import type { PageDuplicatesPort } from "../ports.ts";
import { vaultRelative } from "../../path-safety.ts";
import { computeTokenFootprint, type FootprintStorePages } from "../../audit/token-footprint.ts";
import { scoreActions } from "./action-scorer.ts";
import type { ActionItem } from "../../rules/index.ts";

import type {
  MaintenanceCollectError,
  MaintenanceCollectSignal,
  OperatorSummaryMaintenance,
} from "../../rules/index.ts";

export type { MaintenanceCollectError, MaintenanceCollectSignal } from "../../rules/index.ts";

/**
 * The same failure with a closed message: the scan name plus the errno
 * code, never the raised message, which can carry a host path (an
 * `ENOENT: ... open '/home/...'`). For every surface that answers a
 * caller below local reach.
 */
export function closedCollectError(error: MaintenanceCollectError): MaintenanceCollectError {
  return {
    signal: error.signal,
    message: `${error.signal} scan failed (${error.code ?? "error"})`,
    ...(error.code !== undefined ? { code: error.code } : {}),
  };
}

/** What the duplicate and lint scans of a collection read from their caller. */
export type MaintenanceCollectPolicy = LintConsolidatePolicy & PageDuplicatesPort;

/** The members of {@link MaintenanceCollectPolicy}, asked for by name before the first scan. */
export const MAINTENANCE_COLLECT_POLICY_MEMBERS = Object.freeze([
  ...LINT_CONSOLIDATE_POLICY_MEMBERS,
  "memoryFolderPages",
] as const satisfies ReadonlyArray<keyof MaintenanceCollectPolicy>);

export interface CollectMaintenanceActionsOptions {
  /** The operations the duplicate and lint scans read from their caller. */
  readonly policy: MaintenanceCollectPolicy;
  /**
   * Observes each per-signal collection failure as it is absorbed. The scan
   * stays fail-soft either way; the doctor, digest and operator-summary
   * surfaces pass a collector and render what refused as a named
   * `collect_errors` row (review M10), so a thin report because the vault
   * is healthy is no longer indistinguishable from a thin report because a
   * scan refused.
   */
  readonly onError?: (error: MaintenanceCollectError) => void;
  /** The store pages that would sit in one legacy folder; supplied by the caller. */
  readonly storePagesIn: FootprintStorePages;
  /**
   * Whether the caller may see an artifact reference - a page id, a
   * vault-relative path, or a wikilink-spelled one; the same grammar
   * `ArtifactRefView.visible` answers. Applied to the CANDIDATE INPUTS
   * before scoring and capping: a hidden canonical drops its whole dedup
   * row, a hidden duplicate stops counting toward a visible canonical's
   * title, a hidden demotion id and a rewrite naming a hidden page take
   * no ranked slot. Applied here rather than by the sinks after the call,
   * because the scorer caps at `topN` - post-hoc filtering let hidden
   * top-ranked candidates consume the cap and left a scoped caller with
   * fewer actions (or none) while visible lower-ranked ones existed, a
   * shortfall that itself hinted at withheld rows. Omitted, every
   * candidate is ranked and the output is byte-identical to the plain
   * call. Below local reach the token footprint measures
   * only the pages it keeps.
   */
  readonly visible?: (ref: string | null | undefined) => boolean;
  /**
   * The caller is below local reach: the token footprint leaves out the
   * log events of the store's `private` partition. Default false.
   */
  readonly withholdsPrivate?: boolean;
}

/**
 * Run one signal's scan, absorbing a failure as a named collected error
 * instead of a bare swallow. `undefined` means the signal contributes
 * nothing this run.
 */
function collectSignal<T>(
  signal: MaintenanceCollectSignal,
  onError: (error: MaintenanceCollectError) => void,
  run: () => T,
): T | undefined {
  try {
    return run();
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    const code = (err as NodeJS.ErrnoException | null)?.code;
    onError({
      signal,
      message: (err as Error)?.message ?? String(err),
      ...(typeof code === "string" ? { code } : {}),
    });
    return undefined;
  }
}

export function collectMaintenanceActions(
  vault: string,
  opts: CollectMaintenanceActionsOptions,
): ReadonlyArray<ActionItem> {
  // Each scan below is fail-soft: a missing operation refuses the call instead.
  requirePolicyOperations(
    opts?.policy,
    MAINTENANCE_COLLECT_POLICY_MEMBERS,
    "collectMaintenanceActions",
  );
  requirePolicyOperations(opts, ["storePagesIn"], "collectMaintenanceActions");
  const onError = opts.onError ?? (() => {});
  // An omitted predicate sees everything: the fallback keeps an
  // unscoped call's output byte-identical to the pre-predicate shape.
  const visible = opts.visible ?? (() => true);
  // The file as well as the id it claims: two files may claim one id, and
  // only one of them be the caller's to see.
  // Below local reach only: at local reach the footprint and the groups are
  // those of the whole brain, the owner gate on included.
  const bounded = opts.withholdsPrivate === true && opts.visible !== undefined;
  const pageVisible = (path: string): boolean => !bounded || visible(vaultRelative(path, vault));
  let dedupCandidates: Array<{ canonicalId: string; secondaryCount: number }> = [];
  let staleByLifecycle: Array<{ id: string; ageDays: number }> = [];
  let brokenLinks: Array<{ path: string; from: string }> = [];
  let tokenFootprint: { total: number; warnThreshold: number } | undefined;

  const dedup = collectSignal("dedup", onError, () =>
    // Bounded before the pages are grouped: a page the caller may not see
    // may be the oldest of a group whose other members it may.
    findDuplicateCandidates(vault, opts.policy, pageVisible),
  );
  if (dedup !== undefined) {
    dedupCandidates = dedup.candidates
      // A hidden canonical drops the whole row: its id is the row's
      // title and target, and re-pointing the merge at a visible
      // duplicate would invent a recommendation the scorer never made.
      .filter((c) => visible(c.canonical.id))
      .map((c) => ({
        canonicalId: c.canonical.id,
        // The count is the leak beside a visible canonical: a duplicate
        // the caller may not see contributes nothing to the title.
        secondaryCount: c.secondaries.filter((s) => visible(s.id)).length,
      }));
  }
  const lint = collectSignal("lint", onError, () =>
    lintConsolidate(vault, { apply: false, policy: opts.policy }),
  );
  if (lint !== undefined) {
    staleByLifecycle = lint.demotions
      .filter((d) => visible(d.id) && pageVisible(d.path))
      .map((d) => ({
        id: d.id,
        ageDays: d.ageDays,
      }));
    brokenLinks = lint.fixes
      // A rewrite row names the file it edits and counts one link per
      // merged source: a hidden page in either position leaks through.
      .filter((f) => visible(f.path) && visible(f.from))
      .map((f) => ({ path: f.path, from: f.from }));
  }
  const footprint = collectSignal("token-footprint", onError, () =>
    computeTokenFootprint(vault, {
      withholdsPrivate: opts.withholdsPrivate === true,
      ...(bounded ? { pageVisible } : {}),
      storePagesIn: opts.storePagesIn,
    }),
  );
  if (footprint !== undefined) {
    tokenFootprint = {
      total: footprint.total,
      warnThreshold: footprint.warnThreshold,
    };
  }

  return scoreActions({
    dedupCandidates,
    staleByLifecycle,
    brokenLinks,
    ...(tokenFootprint ? { tokenFootprint } : {}),
  });
}

/**
 * The collector and the closed failure form as the operator summary
 * receives them (`BuildOperatorSummaryOptions.maintenance`), over the
 * merge chain operations of the command or the tool that builds the
 * summary. The summary absorbs a failed collection, so a missing
 * operation is refused here.
 */
export function operatorSummaryMaintenance(
  policy: MaintenanceCollectPolicy,
): OperatorSummaryMaintenance {
  requirePolicyOperations(policy, MAINTENANCE_COLLECT_POLICY_MEMBERS, "operatorSummaryMaintenance");
  return Object.freeze({
    collect: (vault, opts) => collectMaintenanceActions(vault, { ...opts, policy }),
    closedError: closedCollectError,
  } satisfies OperatorSummaryMaintenance);
}
