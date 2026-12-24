/**
 * The automatic Brain upgrade runs off the start-up path, records a failure
 * where an operator looks, and backs off instead of retrying on every start
 * (GitHub #216).
 *
 * The failure used here is a real one the snapshot step hits: a regular file
 * where `Brain/.snapshots/` should be a directory, so the pre-apply snapshot
 * (and with it the whole upgrade) cannot proceed.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { hostname, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { listMetrics } from "../../../src/core/audit/metrics.ts";
import { brainDirs, brainManualPath } from "../../../src/core/brain/paths.ts";
import * as upgradeModule from "../../../src/core/maintenance/upgrade.ts";
import { planUpgrade, runSelfHealUpgrade } from "../../helpers/upgrade.ts";
import { atomicWriteFileSync } from "../../../src/core/fs-atomic.ts";
import {
  holdMigrationGate,
  migrationGatePath,
  releaseMigrationGate,
} from "../../../src/core/migration-gate.ts";
import * as gateModule from "../../../src/core/migration-gate.ts";
import { treeSnapshot } from "../../helpers/vault-digest.ts";
import { ensureVaultCurrent, SELF_HEAL_UPGRADE_SPAWN } from "../../helpers/ensure-current.ts";
import {
  SELF_HEAL_UPGRADE_OUTCOME,
  SELF_HEAL_UPGRADE_SURFACE,
} from "../../../src/core/maintenance/self-heal-upgrade.ts";
import {
  checkSelfHealUpgrade,
  claimSelfHealUpgradeLock,
  selfHealUpgradeMarkerPath,
  readSelfHealUpgradeFailure,
  readSelfHealUpgradeLock,
  selfHealUpgradeLockAdvice,
  releaseSelfHealUpgradeLock,
  selfHealUpgradeLockPath,
  SELF_HEAL_UPGRADE_BASE_COOLDOWN_MS,
  SELF_HEAL_UPGRADE_HANDOVER_GRACE_MS,
} from "../../../src/core/maintenance/self-heal-upgrade-state.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { waitForSelfHealChildren } from "../../helpers/self-heal-children.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { pinHome } from "../../helpers/temp-dir.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { searchOperations } from "../../helpers/search-ports.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

// The doctor's `cli_launcher` check reads the bin folder of the home HOME names.
pinHome("o2b-self-heal-home-");

const HOUR = 60 * 60_000;
const T0 = new Date("2026-09-28T10:00:00.000Z");

let root: string;
let vault: string;
let configPath: string;
let prevConfigEnv: string | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-self-heal-upgrade-"));
  vault = join(root, "vault");
  configPath = join(root, "config.yaml");
  atomicWriteFileSync(configPath, `vault: ${vault}\n`);
  prevConfigEnv = process.env["OPEN_SECOND_BRAIN_CONFIG"];
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = configPath;
  bootstrapBrain(vault, { configPath });
});

afterEach(async () => {
  await waitForSelfHealChildren(vault);
  if (prevConfigEnv === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = prevConfigEnv;
  rmSync(root, { recursive: true, force: true });
});

/**
 * Wait for the detached worker to end: its outcome row is recorded and the
 * lock it was handed is released.
 *
 * The row is what decides. Waiting on the lock file alone returned on a
 * Windows runner about a second after the spawn, before a cold worker
 * could have planned anything, and the test then read the upgrade as still
 * pending. The worker writes its row before it exits and releases the lock
 * on exit, so a run that has both is a run that ended.
 */
async function waitForWorker(budgetMs = 60_000): Promise<void> {
  const deadline = Date.now() + budgetMs;
  const ended = (): boolean =>
    upgradeRows().length > 0 && !existsSync(selfHealUpgradeLockPath(vault, migrationSite()));
  while (!ended() && Date.now() < deadline) {
    // Nothing in-process holds the detached worker; looking again is the
    // only way to learn it ended.
    // eslint-disable-next-line no-await-in-loop
    await Bun.sleep(50);
  }
  if (upgradeRows().length === 0) throw new Error("worker recorded no outcome");
  if (existsSync(selfHealUpgradeLockPath(vault, migrationSite())))
    throw new Error("worker never released its lock");
}

function makeManualStale(): void {
  writeFileSync(brainManualPath(vault), "stale operator copy\n");
}

function breakSnapshots(): void {
  const snapshots = brainDirs(vault).snapshots;
  rmSync(snapshots, { recursive: true, force: true });
  writeFileSync(snapshots, "not a directory\n");
}

function repairSnapshots(): void {
  rmSync(brainDirs(vault).snapshots, { force: true });
}

function upgradeRows(): ReadonlyArray<Record<string, unknown>> {
  return listMetrics(vault, { surface: SELF_HEAL_UPGRADE_SURFACE }).map((r) => r.payload);
}

describe("a failed automatic upgrade", () => {
  test("is recorded with its error, the pending files and a retry time", () => {
    makeManualStale();
    breakSnapshots();

    const run = runSelfHealUpgrade(vault, { now: T0 });

    expect(run.outcome).toBe(SELF_HEAL_UPGRADE_OUTCOME.failed);
    const failure = readSelfHealUpgradeFailure(vault, migrationSite());
    expect(failure).not.toBeNull();
    expect(failure!.failedAt).toBe(T0.toISOString());
    expect(failure!.error).toContain(".snapshots");
    expect(failure!.pending).toEqual(["Brain/_BRAIN.md"]);
    expect(failure!.consecutiveFailures).toBe(1);
    expect(failure!.retryAfter).toBe(
      new Date(T0.getTime() + SELF_HEAL_UPGRADE_BASE_COOLDOWN_MS).toISOString(),
    );
    expect(readFileSync(brainManualPath(vault), "utf8")).toBe("stale operator copy\n");
    expect(upgradeRows().map((r) => r["outcome"])).toEqual([SELF_HEAL_UPGRADE_OUTCOME.failed]);
  });

  test("is not retried before its cooldown runs out", () => {
    makeManualStale();
    breakSnapshots();
    runSelfHealUpgrade(vault, { now: T0 });

    const again = runSelfHealUpgrade(vault, { now: new Date(T0.getTime() + HOUR / 2) });

    expect(again.outcome).toBe(SELF_HEAL_UPGRADE_OUTCOME.backoff);
    expect(readSelfHealUpgradeFailure(vault, migrationSite())!.consecutiveFailures).toBe(1);
    expect(upgradeRows()).toHaveLength(1);
  });

  test("is retried after the cooldown, and a repeat failure doubles it", () => {
    makeManualStale();
    breakSnapshots();
    runSelfHealUpgrade(vault, { now: T0 });
    const later = new Date(T0.getTime() + HOUR + 1);

    const again = runSelfHealUpgrade(vault, { now: later });

    expect(again.outcome).toBe(SELF_HEAL_UPGRADE_OUTCOME.failed);
    const failure = readSelfHealUpgradeFailure(vault, migrationSite())!;
    expect(failure.consecutiveFailures).toBe(2);
    expect(failure.retryAfter).toBe(new Date(later.getTime() + 2 * HOUR).toISOString());
  });

  test("is cleared by the retry that succeeds", () => {
    makeManualStale();
    breakSnapshots();
    runSelfHealUpgrade(vault, { now: T0 });
    repairSnapshots();

    const again = runSelfHealUpgrade(vault, { now: new Date(T0.getTime() + HOUR + 1) });

    expect(again.outcome).toBe(SELF_HEAL_UPGRADE_OUTCOME.applied);
    expect(again.filesUpdated).toEqual(["Brain/_BRAIN.md"]);
    expect(readSelfHealUpgradeFailure(vault, migrationSite())).toBeNull();
    expect(planUpgrade(vault).pending).toBe(0);
  });
});

function plantMarker(record: Record<string, unknown>): void {
  mkdirSync(dirname(selfHealUpgradeMarkerPath(vault)), { recursive: true });
  writeFileSync(selfHealUpgradeMarkerPath(vault), JSON.stringify(record));
}

describe("a migration holding the gate", () => {
  test("refuses the upgrade's writes: the upgrade answers running and records nothing", () => {
    makeManualStale();
    holdMigrationGate(vault, "migrate-run");
    try {
      // With modification times: the lock's claim and release would leave
      // the per-vault state folder touched even with no file left behind.
      const before = treeSnapshot(vault, { mtime: true });
      const run = runSelfHealUpgrade(vault, { now: T0 });
      expect(run.outcome).toBe(SELF_HEAL_UPGRADE_OUTCOME.running);
      expect(treeSnapshot(vault, { mtime: true })).toEqual(before);
      expect(readSelfHealUpgradeFailure(vault, migrationSite())).toBeNull();
      expect(upgradeRows()).toEqual([]);
    } finally {
      releaseMigrationGate(vault, "migrate-run");
    }
  });
});

describe("a gate closed between the upgrade's own check and its lock claim", () => {
  test("the upgrade answers the quiet gate outcome, not a failed lock", () => {
    makeManualStale();
    // The check before the claim saw no gate; the gate is closed by the time
    // the claim asks.
    const check = spyOn(gateModule, "migrationGateRefusal").mockReturnValueOnce(null);
    holdMigrationGate(vault, "migrate-run");
    try {
      const run = runSelfHealUpgrade(vault, { now: T0 });
      expect(run.outcome).toBe(SELF_HEAL_UPGRADE_OUTCOME.running);
      expect(readSelfHealUpgradeFailure(vault, migrationSite())).toBeNull();
    } finally {
      check.mockRestore();
      releaseMigrationGate(vault, "migrate-run");
    }
  });

  test("a start answers skipped_migration_gate, not an upgrade error", async () => {
    makeManualStale();
    // The gate is closed at the very moment of the claim: every earlier
    // check of this start saw it open, and the claim's own check refuses.
    const real = gateModule.assertNoMigrationInProgress;
    const atClaim = spyOn(gateModule, "assertNoMigrationInProgress").mockImplementation(
      (target: string) => {
        if (new Error().stack?.includes("claimSelfHealUpgradeLock") === true) {
          throw new gateModule.MigrationInProgressError({
            vault: target,
            run_id: "migrate-run",
            since: "2026-11-19T10:00:00Z",
            pid: process.pid,
          });
        }
        real(target);
      },
    );
    try {
      const r = await ensureVaultCurrent(vault, {
        searchOperations,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        background: true,
        configPath,
      });
      expect(r.brainUpgradeSpawn).toBe(SELF_HEAL_UPGRADE_SPAWN.skippedMigrationGate);
      expect(r.errors.filter((e) => e.includes("brain-upgrade"))).toEqual([]);
    } finally {
      atClaim.mockRestore();
    }
  });
});

describe("a migration whose holder is gone", () => {
  test("a gate left by a stopped run writes nothing, and the outcome says why", () => {
    makeManualStale();
    // A run killed with the gate closed: its holder is a process that ended.
    const gone = spawnSync(process.execPath, ["-e", ""]).pid!;
    mkdirSync(dirname(migrationGatePath()), { recursive: true });
    writeFileSync(
      migrationGatePath(),
      JSON.stringify({ vault: resolve(vault), run_id: "migrate-run", since: "", pid: gone }),
    );
    try {
      const before = treeSnapshot(vault, { mtime: true });
      const run = runSelfHealUpgrade(vault, { now: T0 });
      // The gate refuses every write into the vault, the failure marker and
      // the worker lock included: the run that stopped is what to continue.
      expect(run.outcome).toBe(SELF_HEAL_UPGRADE_OUTCOME.migrationStopped);
      expect(run.error).toContain("stopped without finishing");
      expect(run.error).toContain("--resume");
      expect(treeSnapshot(vault, { mtime: true })).toEqual(before);
      expect(readSelfHealUpgradeFailure(vault, migrationSite())).toBeNull();
    } finally {
      rmSync(migrationGatePath(), { force: true });
    }
  });
});

describe("a failure marker this build did not write", () => {
  test("cannot hold the automatic upgrade off past the longest cooldown", () => {
    makeManualStale();
    plantMarker({
      failed_at: T0.toISOString(),
      error: "copied from another vault",
      consecutive_failures: 1,
      retry_after: "2099-01-01T00:00:00.000Z",
    });

    const run = runSelfHealUpgrade(vault, { now: new Date(T0.getTime() + 25 * HOUR) });

    expect(run.outcome).toBe(SELF_HEAL_UPGRADE_OUTCOME.applied);
  });

  test("reaches the doctor without its control characters", () => {
    plantMarker({
      failed_at: T0.toISOString(),
      error: "boom \u001b]0;title\u0007 \u001b[31mred",
      consecutive_failures: 1,
      retry_after: T0.toISOString(),
    });

    const check = checkSelfHealUpgrade(vault);

    expect(check.ok).toBe(false);
    expect(check.message).toContain("boom");
    // oxlint-disable-next-line no-control-regex -- asserting their absence is the point
    expect(check.message).not.toMatch(/[\u0000-\u001f\u007f]/);
  });
});

describe("the worker lock", () => {
  test("a second worker does not run while one holds the vault", () => {
    makeManualStale();
    const token = claimSelfHealUpgradeLock(vault, T0);
    expect(token).not.toBeNull();
    try {
      expect(runSelfHealUpgrade(vault, { now: T0 }).outcome).toBe(
        SELF_HEAL_UPGRADE_OUTCOME.running,
      );
      expect(planUpgrade(vault).pending).toBe(1);
      // The holder's own token is what lets the handed-over worker run.
      expect(runSelfHealUpgrade(vault, { now: T0, lockToken: token! }).outcome).toBe(
        SELF_HEAL_UPGRADE_OUTCOME.applied,
      );
    } finally {
      releaseSelfHealUpgradeLock(vault, token!);
    }
    expect(existsSync(selfHealUpgradeLockPath(vault, migrationSite()))).toBe(false);
  });

  test("a claim older than the staleness ceiling is taken over", () => {
    expect(claimSelfHealUpgradeLock(vault, T0)).not.toBeNull();
    expect(claimSelfHealUpgradeLock(vault, new Date())).toBeNull();
    const muchLater = new Date(Date.now() + 2 * HOUR);
    const takeover = claimSelfHealUpgradeLock(vault, muchLater);
    expect(takeover).not.toBeNull();
    releaseSelfHealUpgradeLock(vault, takeover!);
  });
});

describe("ensureVaultCurrent in the background", () => {
  test("hands a pending upgrade to a detached worker instead of applying it inline", async () => {
    makeManualStale();

    const r = await ensureVaultCurrent(vault, {
      searchOperations,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      background: true,
      configPath,
    });

    expect(r.brainUpgradeSpawn).toBe(SELF_HEAL_UPGRADE_SPAWN.spawned);
    expect(r.brainUpgraded).toEqual([]);
    await waitForWorker();
    // The outcome first: a worker that did not apply says why in its row,
    // which a bare "pending: 1" would hide.
    expect(upgradeRows().map((row) => [row["outcome"], row["error"] ?? null])).toEqual([
      [SELF_HEAL_UPGRADE_OUTCOME.applied, null],
    ]);
    expect(planUpgrade(vault).pending).toBe(0);
  }, 60_000);

  test("starts nothing while a recorded failure is cooling down", async () => {
    makeManualStale();
    breakSnapshots();
    runSelfHealUpgrade(vault, { now: new Date() });

    const r = await ensureVaultCurrent(vault, {
      searchOperations,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      background: true,
      configPath,
    });

    expect(r.brainUpgradeSpawn).toBe(SELF_HEAL_UPGRADE_SPAWN.skippedBackoff);
    expect(existsSync(selfHealUpgradeLockPath(vault, migrationSite()))).toBe(false);
  });
});

function failOnce(): void {
  makeManualStale();
  breakSnapshots();
  runSelfHealUpgrade(vault, { now: T0 });
}

describe("operator surfaces after a failure", () => {
  test("`o2b brain upgrade --dry-run` shows the pending item and the last failure", async () => {
    failOnce();

    const r = await runCli(["brain", "upgrade", "--vault", vault, "--dry-run"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: configPath },
    });

    expect(r.returncode).toBe(0);
    expect(r.stdout).toContain("Brain/_BRAIN.md: update");
    expect(r.stdout).toContain(`automatic Brain upgrade failed at ${T0.toISOString()}`);
    expect(r.stdout).toContain(".snapshots");
  });

  test("`o2b doctor` reports the failure as a named check", async () => {
    failOnce();

    const r = await runCli(["doctor", "--vault", vault, "--json"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: configPath },
    });

    const checks = JSON.parse(r.stdout).checks as Array<{
      name: string;
      ok: boolean;
      message: string;
      fix?: string;
    }>;
    const check = checks.find((c) => c.name === "self_heal_upgrade");
    expect(check?.ok).toBe(false);
    expect(check?.message).toContain(T0.toISOString());
    expect(check?.message).toContain(".snapshots");
    expect(check?.fix).toBe("o2b brain upgrade --dry-run");
  });

  test("`o2b brain status` lists it as a problem", async () => {
    failOnce();

    const r = await runCli(["brain", "status", "--vault", vault], {
      env: { OPEN_SECOND_BRAIN_CONFIG: configPath },
    });

    expect(r.stdout).toContain("[self-heal-upgrade-failed]");
    expect(r.stdout).toContain(T0.toISOString());
    expect(r.stdout).toContain("-> next: o2b brain upgrade --dry-run");
  });

  test("an explicit `--apply` ignores the cooldown and clears the record", async () => {
    failOnce();
    repairSnapshots();

    // t_18fda844: a non-interactive apply must carry the plan digest a
    // prior --dry-run printed, so the operator surface under test is the
    // two-step one: review, then apply the reviewed plan.
    const dry = await runCli(["brain", "upgrade", "--vault", vault, "--dry-run", "--json"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: configPath },
    });
    expect(dry.returncode).toBe(0);
    const { digest } = JSON.parse(dry.stdout) as { digest: string };

    const r = await runCli(
      ["brain", "upgrade", "--vault", vault, "--apply", "--yes", "--approval-digest", digest],
      {
        env: { OPEN_SECOND_BRAIN_CONFIG: configPath },
      },
    );

    expect(r.returncode).toBe(0);
    expect(readSelfHealUpgradeFailure(vault, migrationSite())).toBeNull();
    expect(planUpgrade(vault).pending).toBe(0);
  });
});

describe("a vault removed while the worker runs", () => {
  // The worker checks the vault once before planning. A vault removed (or
  // moved) after that check must not come back as a failure marker, a
  // metrics row or rewritten managed files.
  const realPlan = upgradeModule.planUpgrade;

  test("between the plan and the rewrite: nothing is written, no directory recreated", () => {
    makeManualStale();
    const spy = spyOn(upgradeModule, "planUpgrade").mockImplementationOnce((...args) => {
      const plan = realPlan(...args);
      rmSync(vault, { recursive: true, force: true });
      return plan;
    });
    try {
      const run = runSelfHealUpgrade(vault, { now: T0 });

      expect(run.outcome).toBe(SELF_HEAL_UPGRADE_OUTCOME.notInitialized);
      expect(run.filesUpdated).toEqual([]);
      expect(existsSync(vault)).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  test("during the plan: the failure is not recorded into a recreated vault", () => {
    makeManualStale();
    const spy = spyOn(upgradeModule, "planUpgrade").mockImplementationOnce(() => {
      rmSync(vault, { recursive: true, force: true });
      throw new Error("ENOENT: the vault went away mid-plan");
    });
    try {
      const run = runSelfHealUpgrade(vault, { now: T0 });

      expect(run.outcome).toBe(SELF_HEAL_UPGRADE_OUTCOME.notInitialized);
      expect(existsSync(vault)).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  test("before the lock: a missing vault is not created for the claim", () => {
    const missing = join(root, "gone");
    const run = runSelfHealUpgrade(missing, { now: T0 });

    expect(run.outcome).toBe(SELF_HEAL_UPGRADE_OUTCOME.notInitialized);
    expect(existsSync(missing)).toBe(false);
  });

  test("right after the rewrite: no metrics row recreates the vault", () => {
    makeManualStale();
    const realApply = upgradeModule.applyUpgrade;
    const spy = spyOn(upgradeModule, "applyUpgrade").mockImplementationOnce((v, opts) => {
      const applied = realApply(v, opts);
      rmSync(vault, { recursive: true, force: true });
      return applied;
    });
    try {
      const run = runSelfHealUpgrade(vault, { now: T0 });

      expect(run.outcome).toBe(SELF_HEAL_UPGRADE_OUTCOME.notInitialized);
      expect(existsSync(vault)).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  test("a failure in a vault that is still there is recorded as before", () => {
    makeManualStale();
    const spy = spyOn(upgradeModule, "planUpgrade").mockImplementationOnce(() => {
      throw new Error("plan failed for another reason");
    });
    try {
      const run = runSelfHealUpgrade(vault, { now: T0 });

      expect(run.outcome).toBe(SELF_HEAL_UPGRADE_OUTCOME.failed);
      expect(readSelfHealUpgradeFailure(vault, migrationSite())!.error).toBe(
        "plan failed for another reason",
      );
      expect(upgradeRows().map((r) => r["outcome"])).toEqual([SELF_HEAL_UPGRADE_OUTCOME.failed]);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("the worker applies the plan it computed", () => {
  test("planUpgrade runs once per attempt and its plan is the one applied", () => {
    makeManualStale();
    const realPlan = upgradeModule.planUpgrade;
    const plans: upgradeModule.UpgradePlan[] = [];
    const planSpy = spyOn(upgradeModule, "planUpgrade").mockImplementation((...args) => {
      const plan = realPlan(...args);
      plans.push(plan);
      return plan;
    });
    const applySpy = spyOn(upgradeModule, "applyUpgrade");
    try {
      const run = runSelfHealUpgrade(vault, { now: T0 });

      expect(run.outcome).toBe(SELF_HEAL_UPGRADE_OUTCOME.applied);
      expect(plans).toHaveLength(1);
      expect(applySpy).toHaveBeenCalledTimes(1);
      expect(applySpy.mock.calls[0]![1]?.plan).toBe(plans[0]);
    } finally {
      planSpy.mockRestore();
      applySpy.mockRestore();
    }
  });

  test("a drift between its plan and its apply is recorded as a failure, the edit kept", () => {
    makeManualStale();
    const realPlan = upgradeModule.planUpgrade;
    const spy = spyOn(upgradeModule, "planUpgrade").mockImplementationOnce((...args) => {
      const plan = realPlan(...args);
      writeFileSync(brainManualPath(vault), "hand edit after the plan\n");
      return plan;
    });
    try {
      const run = runSelfHealUpgrade(vault, { now: T0 });

      expect(run.outcome).toBe(SELF_HEAL_UPGRADE_OUTCOME.failed);
      expect(run.error).toContain("Brain/_BRAIN.md");
      expect(readFileSync(brainManualPath(vault), "utf8")).toBe("hand edit after the plan\n");
      expect(readSelfHealUpgradeFailure(vault, migrationSite())!.pending).toEqual([
        "Brain/_BRAIN.md",
      ]);
    } finally {
      spy.mockRestore();
    }
  });
});

/** The pid of a process that has ended: spawned, reaped, gone. */
async function deadPid(): Promise<number> {
  const child = Bun.spawn([process.execPath, "-e", ""], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  await child.exited;
  return child.pid;
}

/** A claim file as a release writes it, or as sync brought it from another machine. */
function plantClaim(text: string): void {
  const path = selfHealUpgradeLockPath(vault, migrationSite());
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function claimRecord(fields: { pid: number; host?: string; worker: boolean }): string {
  return JSON.stringify({
    token: "b".repeat(32),
    pid: fields.pid,
    host: fields.host ?? hostname(),
    since: new Date().toISOString(),
    worker: fields.worker,
  });
}

describe("the worker lock in a vault the file sync shares", () => {
  test("a claim another machine made holds nothing here, and is taken over", () => {
    // Its pid is alive here only by chance: this test process.
    plantClaim(claimRecord({ pid: process.pid, host: "another-machine", worker: true }));

    expect(readSelfHealUpgradeLock(vault, migrationSite(), new Date())).toMatchObject({
      kind: "other-device",
      held: false,
    });
    makeManualStale();
    expect(runSelfHealUpgrade(vault).outcome).toBe(SELF_HEAL_UPGRADE_OUTCOME.applied);
    expect(existsSync(selfHealUpgradeLockPath(vault, migrationSite()))).toBe(false);
  });

  test("a claim of this machine whose process is gone holds nothing", async () => {
    plantClaim(claimRecord({ pid: await deadPid(), worker: true }));

    expect(readSelfHealUpgradeLock(vault, migrationSite(), new Date())).toMatchObject({
      kind: "gone",
      held: false,
    });
    const token = claimSelfHealUpgradeLock(vault, new Date());
    expect(token).not.toBeNull();
    releaseSelfHealUpgradeLock(vault, token!);
  });

  test("a claim handed to a worker holds while the worker starts, and not past the grace", async () => {
    // The start that claimed has exited; the worker has not stamped yet.
    plantClaim(claimRecord({ pid: await deadPid(), worker: false }));

    expect(readSelfHealUpgradeLock(vault, migrationSite(), new Date()).held).toBe(true);
    const late = new Date(Date.now() + SELF_HEAL_UPGRADE_HANDOVER_GRACE_MS + 5_000);
    expect(readSelfHealUpgradeLock(vault, migrationSite(), late)).toMatchObject({
      kind: "gone",
      held: false,
    });
    rmSync(selfHealUpgradeLockPath(vault, migrationSite()));
  });

  test("the worker a claim was handed to stamps itself as its holder", () => {
    makeManualStale();
    const token = claimSelfHealUpgradeLock(vault, new Date(), { handed: true });
    expect(token).not.toBeNull();
    expect(
      JSON.parse(readFileSync(selfHealUpgradeLockPath(vault, migrationSite()), "utf8")).worker,
    ).toBe(false);

    expect(runSelfHealUpgrade(vault, { lockToken: token! }).outcome).toBe(
      SELF_HEAL_UPGRADE_OUTCOME.applied,
    );
    const stamped = JSON.parse(
      readFileSync(selfHealUpgradeLockPath(vault, migrationSite()), "utf8"),
    );
    expect([stamped.token, stamped.pid, stamped.worker]).toEqual([token, process.pid, true]);
    releaseSelfHealUpgradeLock(vault, token!);
  });

  test("a claim that is there but cannot be read is held, never taken over as absent", () => {
    // A directory where the claim file belongs: the stat succeeds, the read fails.
    mkdirSync(selfHealUpgradeLockPath(vault, migrationSite()), { recursive: true });

    expect(readSelfHealUpgradeLock(vault, migrationSite(), new Date())).toMatchObject({
      kind: "unknown",
      held: true,
    });
    expect(claimSelfHealUpgradeLock(vault, new Date())).toBeNull();
    // Past the staleness ceiling it is stale, as a bare token is: an hour-old
    // claim nobody can attribute never blocks the upgrade for good.
    const later = new Date(Date.now() + 2 * HOUR);
    expect(readSelfHealUpgradeLock(vault, migrationSite(), later)).toMatchObject({
      kind: "unknown",
      held: false,
    });
    rmSync(selfHealUpgradeLockPath(vault, migrationSite()), { recursive: true });
  });

  test("a worker that cannot stamp its handed claim upgrades nothing and leaves it retryable", () => {
    makeManualStale();
    const token = claimSelfHealUpgradeLock(vault, new Date(), { handed: true });
    expect(token).not.toBeNull();
    const refused = spyOn(gateModule, "assertNoMigrationInProgress").mockImplementation(() => {
      throw new Error("disk full");
    });
    try {
      const run = runSelfHealUpgrade(vault, { lockToken: token! });

      expect(run.outcome).toBe(SELF_HEAL_UPGRADE_OUTCOME.running);
      expect(planUpgrade(vault).pending).toBe(1);
      expect(readSelfHealUpgradeFailure(vault, migrationSite())).toBeNull();
    } finally {
      refused.mockRestore();
      releaseSelfHealUpgradeLock(vault, token!);
    }
  });

  test("a live process's claim past the ceiling is said to run, and to be taken over", () => {
    // This test process is alive; its claim is two hours old.
    plantClaim(claimRecord({ pid: process.pid, worker: true }));
    const holder = readSelfHealUpgradeLock(vault, migrationSite(), new Date(Date.now() + 2 * HOUR));
    expect(holder).toMatchObject({ kind: "stale", held: false });

    const advice = selfHealUpgradeLockAdvice(holder);
    expect(advice).toContain(`process ${process.pid} of this machine still runs`);
    expect(advice).toContain(
      "older than the one-hour ceiling, so the next start takes the lock over",
    );
    expect(advice).toContain("do not remove the file while it runs");
    expect(advice).not.toContain("holds nothing");
    rmSync(selfHealUpgradeLockPath(vault, migrationSite()));
  });

  test("a lock whose age cannot be read promises no expiry, and says to check access", () => {
    const base = {
      kind: "unknown" as const,
      held: true,
      path: selfHealUpgradeLockPath(vault, migrationSite()),
      pid: null,
      host: null,
      since: null,
    };
    const advice = selfHealUpgradeLockAdvice({ ...base, ageMs: null });
    expect(advice).toContain("its age, and when it would expire, cannot be told");
    expect(advice).toContain("check this user's access to the file");
    expect(advice).not.toContain("an hour");
    // With a known age the hour rule is still what it says.
    expect(selfHealUpgradeLockAdvice({ ...base, ageMs: 1000 })).toContain(
      "until an hour after it was written",
    );
  });

  test("an older release's bare token keeps the age rule it always had", () => {
    plantClaim("c".repeat(32));

    expect(readSelfHealUpgradeLock(vault, migrationSite(), new Date())).toMatchObject({
      kind: "unknown",
      held: true,
    });
    expect(
      readSelfHealUpgradeLock(vault, migrationSite(), new Date(Date.now() + 2 * HOUR)).held,
    ).toBe(false);
    rmSync(selfHealUpgradeLockPath(vault, migrationSite()));
  });
});
