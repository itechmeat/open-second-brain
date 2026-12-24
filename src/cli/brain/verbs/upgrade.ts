import {
  planUpgrade,
  applyUpgrade,
  BrainUpgradeError,
  BrainUpgradeStoreOnlyError,
  upgradeBlockedByStore,
  type UpgradeReads,
} from "../../../core/maintenance/upgrade.ts";
import type { UpgradePlan } from "../../../core/maintenance/index.ts";
import { basename } from "node:path";
import { brainVerbContext, parse, upgradeRenderers } from "../helpers.ts";
import { describeErrorChain, fail, ok, okJson } from "../../output.ts";
import { readSingleLine } from "../rollback-prompt.ts";
import { info } from "../../output.ts";
import {
  openStoreMigration,
  type AutoMigrationReport,
  type StoreMigrationGroupsOf,
} from "../../../core/store-migration/index.ts";
import { openPolicy } from "../../../core/brain/policy/index.ts";
import { runSelfHealUpgrade } from "../../../core/maintenance/self-heal-upgrade.ts";
import {
  clearSelfHealUpgradeFailure,
  describeSelfHealUpgradeFailure,
  readSelfHealUpgradeFailure,
  recordSelfHealUpgradeFailure,
} from "../../../core/maintenance/self-heal-upgrade-state.ts";
import type { SelfHealUpgradeFailure } from "../../../core/store-migration/index.ts";
import { storeMachinePlace } from "../../../core/config.ts";
import { resolveConfiguredStoreRoot } from "../../../core/store/store-paths.ts";
import { processFacts } from "../../../core/runtime/index.ts";
import { machineStateRoot } from "../../../core/state/machine-state.ts";

/** The report of the store migration, loaded before the upgrade writes. */
type Reports = StoreMigrationGroupsOf<"report">;

/** What a plan reads of the policy and of the install module, each through its door. */
async function upgradeReads(vault: string, configPath: string): Promise<UpgradeReads> {
  const { openInstall } = await import("../../../core/install/index.ts");
  const [{ loadBrainConfig }, { DEFAULT_BRAIN_CONFIG_YAML }] = await Promise.all([
    openPolicy({ vault, configPath }).settingReads(),
    openInstall().configTemplate(),
  ]);
  return { loadBrainConfig, DEFAULT_BRAIN_CONFIG_YAML };
}

/** JSON shape of a recorded automatic-upgrade failure. */
function failureJson(failure: SelfHealUpgradeFailure): Record<string, unknown> {
  return {
    failed_at: failure.failedAt,
    error: failure.error,
    consecutive_failures: failure.consecutiveFailures,
    pending: failure.pending,
    retry_after: failure.retryAfter,
  };
}

/**
 * Print the plan, plus the last automatic-upgrade failure when one is
 * recorded, plus the store migration's state and what the next start
 * does about it (change auto-store-migration).
 */
async function printPlan(
  plan: UpgradePlan,
  failure: SelfHealUpgradeFailure | null,
  migration: AutoMigrationReport,
  reports: Reports,
  json: boolean,
): Promise<void> {
  const { printUpgradePlanText, renderUpgradePlanJson } = await upgradeRenderers();
  if (json) {
    okJson({
      ...renderUpgradePlanJson(plan),
      self_heal_failure: failure === null ? null : failureJson(failure),
      store_migration: reports.autoMigrationReportJson(migration),
      // A file the plan could not read or plan makes the preview
      // incomplete: `ok` says so, as the dry run's exit code 1 does.
      ok: plan.errors === 0,
    });
    return;
  }
  printUpgradePlanText(plan);
  if (failure !== null) {
    info(`last automatic upgrade: ${describeSelfHealUpgradeFailure(failure)}`);
  }
  printMigrationLine(migration, reports);
}

/** The store migration's one text line, unless nothing is to migrate. */
function printMigrationLine(
  migration: AutoMigrationReport,
  { AUTO_MIGRATION_STATE }: Reports,
): void {
  if (migration.state !== AUTO_MIGRATION_STATE.notNeeded) {
    info(
      `store migration: ${migration.state}; the next start ${migration.nextStart}` +
        (migration.state === AUTO_MIGRATION_STATE.failed ? ` (${migration.message})` : "") +
        (migration.manualCommand !== null && !migration.automatic
          ? ` (\`${migration.manualCommand}\`)`
          : ""),
    );
  }
}

export async function cmdBrainUpgrade(argv: string[]): Promise<number> {
  const { flags } = parse(argv, {
    vault: { type: "string" },
    "dry-run": { type: "boolean" },
    apply: { type: "boolean" },
    yes: { type: "boolean" },
    check: { type: "boolean" },
    json: { type: "boolean" },
    // The plan digest a --dry-run printed and an operator approved
    // (t_18fda844) - the upgrade twin of import-claude-memory's
    // --approval-digest. Verified against the freshly computed plan
    // before anything is written.
    "approval-digest": { type: "string" },
    // The detached worker `ensureVaultCurrent` starts, with the lock claim
    // it was handed. Not an operator flag: the worker's outcome is
    // recorded, never printed (its streams are ignored).
    "self-heal": { type: "string" },
  });
  const { vault, config } = brainVerbContext(flags);

  const selfHealToken = flags["self-heal"] as string | undefined;
  if (selfHealToken !== undefined) {
    runSelfHealUpgrade(vault, {
      ...(await upgradeReads(vault, config)),
      lockToken: selfHealToken,
      configPath: config,
    });
    return 0;
  }

  if (flags["dry-run"] && flags["apply"])
    return fail("brain upgrade: --dry-run and --apply are mutually exclusive");
  if (flags["check"] && flags["apply"])
    return fail("brain upgrade: --check and --apply are mutually exclusive");

  // A store-only machine has no managed files to upgrade: say so before
  // planning or prompting, and record no failure for it. Asked to apply,
  // that is a refusal (exit 1, `ok: false`); asked to look, it is the
  // answer (exit 0, `ok: true`), so the exit code and `ok` always agree.
  const site = {
    ...storeMachinePlace(resolveConfiguredStoreRoot, config),
    ...processFacts(),
    stateRoot: machineStateRoot,
  };
  const reports = await openStoreMigration().report();
  let blocked: boolean;
  try {
    blocked = upgradeBlockedByStore(vault);
  } catch (exc) {
    return fail(`upgrade check failed: ${(exc as Error).message ?? exc}`);
  }
  if (blocked) {
    const message = new BrainUpgradeStoreOnlyError().message;
    const refused = Boolean(flags["apply"]);
    // A look still carries the store migration's state: a switch an
    // attempt did not finish is what the next start finishes.
    const migration = refused ? null : reports.autoMigrationReport({ vault, at: site });
    if (flags["json"]) {
      okJson(
        refused
          ? { ok: false, store_only: true, error: message }
          : {
              ok: true,
              store_only: true,
              note: message,
              store_migration: reports.autoMigrationReportJson(migration!),
            },
      );
    } else {
      process.stderr.write(`${message}\n`);
      if (migration !== null) printMigrationLine(migration, reports);
    }
    return refused ? 1 : 0;
  }

  const reads = await upgradeReads(vault, config);
  let plan: UpgradePlan;
  try {
    plan = planUpgrade(vault, config, reads);
  } catch (exc) {
    return fail(`upgrade plan failed: ${(exc as Error).message ?? exc}`);
  }

  const failure = readSelfHealUpgradeFailure(vault, site);
  const migration = reports.autoMigrationReport({ vault, at: site });

  if (flags["check"]) {
    await printPlan(plan, failure, migration, reports, Boolean(flags["json"]));
    return plan.pending > 0 || plan.errors > 0 ? 2 : 0;
  }

  if (!flags["apply"]) {
    await printPlan(plan, failure, migration, reports, Boolean(flags["json"]));
    // A file the plan could not read (a permission, an I/O error) is
    // printed as an ERROR line: the preview is incomplete, so it does not
    // exit as a clean one.
    return plan.errors > 0 ? 1 : 0;
  }

  if (plan.errors > 0)
    return fail(
      `upgrade aborted: ${plan.errors} file(s) failed to plan; run with --dry-run to inspect the error.`,
    );
  const byHand = plan.files.filter((f) => f.notRepaired !== undefined);
  const notRepaired =
    byHand.length > 0
      ? { not_repaired: byHand.map((f) => ({ path: f.path, reason: f.notRepaired })) }
      : {};
  if (plan.pending === 0) {
    // Nothing left for the automatic upgrade to retry either.
    clearSelfHealUpgradeFailure(vault);
    if (flags["json"]) {
      okJson({ run_id: "", snapshot_path: "", files_updated: [], ...notRepaired });
    } else if (byHand.length > 0) {
      (await upgradeRenderers()).printUpgradePlanText({ ...plan, files: byHand });
    } else {
      ok("upgrade: nothing to do; all managed files match the current release.");
    }
    return 0;
  }
  if (!flags["yes"]) {
    if (flags["json"] || !process.stdin.isTTY)
      return fail(
        "brain upgrade --apply requires --yes in non-interactive mode (--json or non-TTY stdin)",
      );
    process.stderr.write(
      `About to rewrite ${plan.pending} managed file(s):\n` +
        plan.files
          .filter((f) => f.status === "update")
          .map((f) => `  - ${f.path}\n`)
          .join("") +
        `A pre-apply snapshot will be taken (rollback via run id).\nProceed? [y/N] `,
    );
    const ans = await readSingleLine();
    if (ans.toLowerCase() !== "y" && ans.toLowerCase() !== "yes") {
      ok("upgrade cancelled");
      return 1;
    }
  }

  // t_18fda844: a script that applies must apply the plan it approved.
  // The digest comes from a prior `--dry-run` (the JSON plan output
  // carries it); an interactive operator keeps the human escape hatch,
  // exactly as with `--yes`. Verified against the plan this run just
  // computed BEFORE anything is written - a plan that moved since the
  // approved dry run is re-reviewed, never written over.
  const approvalDigest = flags["approval-digest"] as string | undefined;
  if (flags["json"] || !process.stdin.isTTY) {
    if (approvalDigest === undefined) {
      return fail(
        "brain upgrade --apply requires --approval-digest in non-interactive mode " +
          "(--json or non-TTY stdin); take it from the --dry-run plan output",
      );
    }
  }
  if (approvalDigest !== undefined && approvalDigest !== plan.digest) {
    return fail(
      `upgrade refused: approval digest mismatch: the plan changed since the approved ` +
        `dry run (approved ${approvalDigest}, current plan ${plan.digest}); nothing was ` +
        "written and no snapshot was taken. Re-run `o2b brain upgrade --dry-run` to review " +
        "the current plan, then apply with its digest.",
    );
  }

  let result;
  const now = new Date();
  try {
    // The plan computed (and, interactively, confirmed) above, not a
    // re-plan: a file that changed since it was read is refused by name
    // instead of overwritten.
    result = applyUpgrade(vault, { plan, now, configPath: config });
  } catch (exc) {
    // Recorded as the automatic path records it, so `o2b doctor` shows
    // the latest failure and the automatic retry waits its cooldown.
    try {
      recordSelfHealUpgradeFailure(
        vault,
        (exc as Error).message ?? String(exc),
        plan.files.filter((f) => f.status === "update").map((f) => f.path),
        now,
      );
    } catch {
      // The error below is what the operator acts on.
    }
    if (exc instanceof BrainUpgradeError) {
      if (flags["json"]) {
        // `drifted` names each refused file, so a script can tell a drift
        // from any other failure without parsing the message.
        okJson({ ok: false, error: exc.message, run_id: exc.runId, drifted: [...exc.drifted] });
      } else {
        process.stderr.write(`error: ${exc.message}\n`);
      }
      return 1;
    }
    return fail(`upgrade failed: ${describeErrorChain(exc)}`);
  }

  clearSelfHealUpgradeFailure(vault);
  if (flags["json"]) {
    okJson({
      run_id: result.run_id,
      snapshot_path: result.snapshot_path,
      files_updated: result.files_updated,
      ...notRepaired,
    });
  } else {
    ok(`run_id: ${result.run_id}`);
    // Vault-relative, not the resolved path: the snapshot location is
    // machine-derived, and the file name is already pinned by the run id
    // printed directly above. The JSON twin keeps `snapshot_path` for
    // consumers that need the resolved location.
    ok(`snapshot: Brain/.snapshots/${basename(result.snapshot_path)}`);
    for (const p of result.files_updated) ok(`  updated: ${p}`);
    if (byHand.length > 0) {
      const { printUpgradePlanText } = await upgradeRenderers();
      printUpgradePlanText({ ...plan, files: byHand, pending: 0 });
    }
  }
  return 0;
}
