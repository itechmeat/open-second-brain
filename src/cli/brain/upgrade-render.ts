/**
 * Renderers for `o2b brain upgrade` plan output (text + JSON).
 *
 * Pure projection of {@link UpgradePlan} into stdout — no I/O on the
 * vault, no flag parsing. The verb handler (`./verbs/upgrade.ts`)
 * calls these after `planUpgrade()` returns.
 */

import { describeManualRevisionAhead } from "../../core/brain/manifest.ts";
import type { UpgradeFilePlan, UpgradePlan } from "../../core/maintenance/upgrade.ts";
import { info, ok } from "../output.ts";

import { renderUnifiedDiff } from "../../core/diff.ts";

/**
 * The plan JSON an operator reads, with its seal (t_18fda844): the
 * digest carried from `--dry-run` to `--apply` via `--approval-digest`
 * (`brain upgrade --apply` requires it in non-interactive mode and
 * verifies it against the freshly computed plan, exactly as
 * import-claude-memory's does), so what lands is what was reviewed.
 * Emitted unconditionally: a `planUpgrade` result is always sealed.
 */
export function renderUpgradePlanJson(plan: UpgradePlan): {
  pending: number;
  errors: number;
  files: ReadonlyArray<{
    path: string;
    status: UpgradeFilePlan["status"];
    before_size: number;
    after_size: number;
    error?: string;
    ahead_revision?: number;
    not_repaired?: string;
  }>;
  digest: string;
} {
  return {
    pending: plan.pending,
    errors: plan.errors,
    files: plan.files.map((f) => ({
      path: f.path,
      status: f.status,
      // An absent file (`before: null`) reports 0, as before the split.
      before_size: f.before?.length ?? 0,
      after_size: f.after.length,
      ...(f.error ? { error: f.error } : {}),
      ...(f.aheadRevision !== undefined ? { ahead_revision: f.aheadRevision } : {}),
      ...(f.notRepaired !== undefined ? { not_repaired: f.notRepaired } : {}),
    })),
    digest: plan.digest,
  };
}

export function printUpgradePlanText(plan: UpgradePlan): void {
  for (const f of plan.files) {
    if (f.notRepaired !== undefined) {
      info(`  ${f.path}: its corrupted principle was not repaired: ${f.notRepaired}`);
      continue;
    }
    if (f.status === "noop" && f.aheadRevision !== undefined) {
      info(`  ${describeManualRevisionAhead(f.path, f.aheadRevision)}`);
      continue;
    }
    if (f.status === "noop") {
      ok(`  ${f.path}: up to date`);
      continue;
    }
    if (f.status === "error") {
      info(`  ${f.path}: ERROR ${f.error}`);
      continue;
    }
    const from = f.before === null ? "absent" : String(f.before.length);
    info(`  ${f.path}: update (${from} → ${f.after.length} bytes)`);
    info(renderUnifiedDiff(f.before ?? "", f.after, f.path));
  }
  const byHand = plan.files.filter((f) => f.notRepaired !== undefined).length;
  if (byHand > 0) info(`upgrade: ${byHand} page(s) need a repair by hand.`);
  if (plan.pending === 0 && plan.errors === 0 && byHand === 0) {
    ok("upgrade: all managed files match the current release.");
  } else if (plan.pending > 0) {
    ok(`upgrade: ${plan.pending} pending update(s); re-run with --apply --yes when ready.`);
  }
}
