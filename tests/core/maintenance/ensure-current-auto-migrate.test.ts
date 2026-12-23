/**
 * The migration step of `ensureVaultCurrent` (change auto-store-migration,
 * decision D1): on an initialised legacy vault whose migration is
 * available and not opted out, the start claims the per-vault worker lock
 * and starts a detached `o2b brain migrate-store --auto` worker, on the
 * pattern of the self-heal upgrade worker. A live claim makes a start skip
 * without waiting (the start never waits on the worker, by construction);
 * a fresh install starts nothing; a switched machine skips the step.
 */
import { diagnosticHost } from "../../helpers/diagnostic-host.ts";
import { doctorRulePolicy as testRulePolicy } from "../../helpers/doctor-policy.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";

import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { runDoctor } from "../../../src/core/brain/doctor/run.ts";
import { brainConfigPath } from "../../../src/core/brain/paths.ts";
import { listMetrics } from "../../../src/core/audit/metrics.ts";
import { writeSignal } from "../../../src/core/rules/signal.ts";
import { atomicWriteFileSync } from "../../../src/core/fs-atomic.ts";
import { forgetMachineStateCache } from "../../../src/core/state/machine-state.ts";
import {
  holdMigrationGate,
  migrationGatePath,
  releaseMigrationGate,
} from "../../../src/core/migration-gate.ts";
import { acquireDirLock } from "../../../src/core/store/local-lock.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { storeOnlyMode } from "../../../src/core/store/store-only.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { digestVaultTree } from "../../helpers/vault-digest.ts";
import {
  ensureVaultCurrent,
  AUTO_MIGRATION_SPAWN,
  rebuildsIntoLegacyFolder,
} from "../../helpers/ensure-current.ts";
import { SELF_HEAL_SPAWN } from "../../../src/core/maintenance/self-heal-reindex.ts";
import {
  collectRuntimeNotices,
  renderRuntimeNotices,
} from "../../../src/core/brain/runtime-notices.ts";
import { autoMigrationReport } from "../../../src/core/store-migration/auto-report.ts";
import {
  autoMigrationLockPath,
  autoMigrationWorkerLogPath,
  autoMigrationStatePath,
  claimAutoMigrationLock,
  readAutoMigrationFailure,
  recordAutoMigrationFailure,
  releaseAutoMigrationLock,
} from "../../../src/core/store-migration/auto-state.ts";
import { BENCH_DEVICE } from "../store-migration/fixtures/migration-env";
import { brainManualPath } from "../../../src/core/brain/paths.ts";
import {
  claimSelfHealUpgradeLock,
  releaseSelfHealUpgradeLock,
  selfHealUpgradeLockPath,
} from "../../../src/core/maintenance/self-heal-upgrade-state.ts";
import {
  AUTO_MIGRATION_OUTCOME,
  AUTO_MIGRATION_SURFACE,
  runAutoStoreMigration,
} from "../store-migration/fixtures/auto-worker.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { doctorHost, host } from "../../helpers/host-inputs.ts";
import { searchOperations } from "../../helpers/search-ports.ts";
import { searchMembers } from "../../helpers/search-members.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

/** A claim token no worker holds. */
const FOREIGN_CLAIM = "not-the-claim";

const START_CHILD = join(import.meta.dir, "fixtures", "ensure-start-child.ts");

// The spawned-worker test waits for a detached child; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(60_000);

let root: string;
let vault: string;
let storeRoot: string;
let configPath: string;
/** The worker lock's path: one place on every layout. */
let lockPath: string;
/**
 * The managed-file upgrade worker's lock, captured while the machine is
 * unswitched: that worker's state still follows the machine-state root.
 */
let upgradeLockPath: string;
const savedEnv: Record<string, string | undefined> = {};

/** One signal in the legacy tree of `target`, so it has something to migrate. */
function legacySignal(target: string): void {
  writeSignal(
    target,
    {
      topic: "legacy",
      signal: "positive",
      agent: "@a",
      principle: "A legacy signal to migrate",
      created_at: "2026-11-17T09:00:00.000Z",
      date: "2026-11-17",
      slug: "legacy-signal",
    },
    { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
  );
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-ensure-auto-"));
  vault = join(root, "vault");
  storeRoot = join(root, "store");
  configPath = join(root, "config.yaml");
  for (const key of [
    STORE_ROOT_ENV,
    "O2B_DEVICE_ID",
    "OPEN_SECOND_BRAIN_CONFIG",
    "OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION",
    "OPEN_SECOND_BRAIN_STORE_DUAL_WRITE",
  ]) {
    savedEnv[key] = process.env[key];
  }
  process.env[STORE_ROOT_ENV] = storeRoot;
  process.env["O2B_DEVICE_ID"] = BENCH_DEVICE;
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = configPath;
  delete process.env["OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION"];
  delete process.env["OPEN_SECOND_BRAIN_STORE_DUAL_WRITE"];
  atomicWriteFileSync(configPath, `vault: ${vault}\n`);
  bootstrapBrain(vault, { configPath });
  legacySignal(vault);
  lockPath = autoMigrationLockPath(vault, migrationSite());
  upgradeLockPath = selfHealUpgradeLockPath(vault, migrationSite());
});

/** The pid a worker lock names, or null. */
function lockHolder(path: string): number | null {
  try {
    const pid = (JSON.parse(readFileSync(path, "utf8")) as { pid?: unknown }).pid;
    return typeof pid === "number" ? pid : null;
  } catch {
    return null;
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

afterEach(async () => {
  // No worker outlives its fixture. A detached worker of the spawned case
  // releases its lock when it ends (its completion event); one still
  // running at the deadline is stopped by the pid its lock names (the
  // claim is handed to the worker's pid), and waited for, before the tree
  // goes away.
  const holders = new Set<number>();
  const deadline = Date.now() + 50_000;
  while ((existsSync(lockPath) || existsSync(upgradeLockPath)) && Date.now() < deadline) {
    for (const path of [lockPath, upgradeLockPath]) {
      const pid = lockHolder(path);
      if (pid !== null && pid !== process.pid) holders.add(pid);
    }
    // eslint-disable-next-line no-await-in-loop
    await Bun.sleep(50);
  }
  for (const pid of holders) {
    if (!alive(pid)) continue;
    process.kill(pid, "SIGKILL");
    // Bounded: a pid the system has already handed to another process
    // stays "alive" here, and this hook must still end.
    const killed = Date.now() + 10_000;
    while (alive(pid) && Date.now() < killed) {
      // eslint-disable-next-line no-await-in-loop
      await Bun.sleep(20);
    }
  }
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  forgetMachineStateCache();
  // A start also hands a stale search index to a detached reindex, which no
  // lock here names and which may still write into the vault for a moment.
  // It holds the index database open until it ends: POSIX removes an open
  // file, Windows refuses (EBUSY) until the child exits. Its paired outcome
  // row is no completion event to wait on here: a migration worker started
  // by the same test may hold the gate or switch the machine while the
  // child runs, and the concurrent-start case was seen with the pair
  // missing. So a busy tree is removed again until it is gone and stays
  // gone for a second.
  let quiet = 0;
  const settle = Date.now() + 60_000;
  while (quiet < 4 && Date.now() < settle) {
    if (existsSync(root)) {
      quiet = 0;
      try {
        rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code !== "EBUSY" && code !== "EPERM" && code !== "ENOTEMPTY") throw e;
      }
    } else {
      quiet += 1;
    }
    // eslint-disable-next-line no-await-in-loop
    await Bun.sleep(250);
  }
  expect(existsSync(root)).toBe(false);
}, 130_000);

describe("the migration step of ensureVaultCurrent", () => {
  test("a legacy vault whose migration is available starts a detached worker", async () => {
    const r = await ensureVaultCurrent(vault, {
      searchOperations,
      ...host(),
      background: true,
      configPath,
    });

    expect(r.migrationSpawn).toBe(AUTO_MIGRATION_SPAWN.spawned);
    // The claim is held until the worker ends; the afterEach wait covers it.
    expect(existsSync(autoMigrationLockPath(vault, migrationSite()))).toBe(true);

    // The worker migrates the fixture and records its outcome; the lock's
    // release is its completion event.
    const deadline = Date.now() + 55_000;
    while (Date.now() < deadline && existsSync(autoMigrationLockPath(vault, migrationSite()))) {
      // eslint-disable-next-line no-await-in-loop
      await Bun.sleep(100);
    }
    expect(listMetrics(vault, { surface: AUTO_MIGRATION_SURFACE }).length).toBeGreaterThan(0);
    expect(readAutoMigrationFailure(vault, migrationSite())).toBeNull();
  });

  test("a start that is not awaited has started the worker a turn later, and never builds the host record", async () => {
    // The session start hook does not wait for this call and may end soon:
    // nothing may be loaded between the first yield and the start.
    await (
      await import("../../../src/core/search/index.ts")
    )
      .openSearch()
      .groups("config", "maintenance", "storeRecords");
    let built = false;
    const started = ensureVaultCurrent(vault, {
      searchOperations,
      ...host(),
      storeMigrationHost: () => {
        built = true;
        return new Promise<never>(() => {});
      },
      background: true,
      configPath,
    });
    for (let turn = 0; turn < 3; turn++) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    expect(existsSync(autoMigrationLockPath(vault, migrationSite()))).toBe(true);
    expect((await started).migrationSpawn).toBe(AUTO_MIGRATION_SPAWN.spawned);
    expect(built).toBe(false);
  });

  test("a start without the builder of the host record is refused by name", async () => {
    await expect(
      ensureVaultCurrent(vault, {
        searchOperations,
        ...host(),
        storeMigrationHost: {} as never,
        background: true,
        configPath,
      }),
    ).rejects.toThrow(/requires the function that builds the store migration host operations/);
    expect(existsSync(autoMigrationLockPath(vault, migrationSite()))).toBe(false);
  });

  test("a live claim on the worker lock: the start skips without waiting and starts nothing", () => {
    // A live worker's claim: fresh mtime, so not stale.
    const token = claimAutoMigrationLock(vault, migrationSite(), new Date());
    expect(token).not.toBeNull();
    const before = listMetrics(vault, { surface: AUTO_MIGRATION_SURFACE }).length;

    return ensureVaultCurrent(vault, {
      searchOperations,
      ...host(),
      background: true,
      configPath,
    }).then((r) => {
      expect(r.migrationSpawn).toBe(AUTO_MIGRATION_SPAWN.skippedRunning);
      expect(listMetrics(vault, { surface: AUTO_MIGRATION_SURFACE })).toHaveLength(before);
      // The claim is left exactly as it was: the start waited on nothing.
      expect(existsSync(autoMigrationLockPath(vault, migrationSite()))).toBe(true);
      releaseAutoMigrationLock(vault, migrationSite(), token!);
    });
  });

  test("a live migration holding the gate starts no worker", async () => {
    // This process holds the gate, as a manual run would.
    holdMigrationGate(vault, "manual-run");
    try {
      const r = await ensureVaultCurrent(vault, {
        searchOperations,
        ...host(),
        background: true,
        configPath,
      });
      expect(r.migrationSpawn).toBe(AUTO_MIGRATION_SPAWN.skippedRunning);
      expect(existsSync(autoMigrationLockPath(vault, migrationSite()))).toBe(false);
    } finally {
      releaseMigrationGate(vault, "manual-run");
    }
  });

  test("a recorded failure inside its cooldown starts nothing", async () => {
    recordAutoMigrationFailure(vault, migrationSite(), "unmapped entry", {
      manualCommand: "o2b brain migrate-store --dry-run",
      now: new Date(),
    });

    const r = await ensureVaultCurrent(vault, {
      searchOperations,
      ...host(),
      background: true,
      configPath,
    });

    expect(r.migrationSpawn).toBe(AUTO_MIGRATION_SPAWN.skippedBackoff);
    expect(existsSync(autoMigrationLockPath(vault, migrationSite()))).toBe(false);
  });

  test("the opt-out starts nothing", async () => {
    process.env["OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION"] = "false";

    const r = await ensureVaultCurrent(vault, {
      searchOperations,
      ...host(),
      background: true,
      configPath,
    });

    expect(r.migrationSpawn).toBe(AUTO_MIGRATION_SPAWN.disabled);
    expect(existsSync(autoMigrationLockPath(vault, migrationSite()))).toBe(false);
    expect(existsSync(storeRoot)).toBe(false);
  });

  test("a vault with no legacy data starts nothing and creates no store", async () => {
    // A fresh bootstrap: the signal of the setup is what made this vault
    // legacy, so rebuild the brain files without it.
    rmSync(vault, { recursive: true, force: true });
    mkdirSync(vault, { recursive: true });
    bootstrapBrain(vault, { configPath });

    const r = await ensureVaultCurrent(vault, {
      searchOperations,
      ...host(),
      background: true,
      configPath,
    });

    expect(r.migrationSpawn).toBe(AUTO_MIGRATION_SPAWN.notAvailable);
    expect(existsSync(storeRoot)).toBe(false);
    expect(existsSync(autoMigrationLockPath(vault, migrationSite()))).toBe(false);
  });

  test("a switched machine skips the step entirely", async () => {
    // Switch the machine by hand, the way a migration (or a fresh store
    // init) would, then start again: no probe, no worker, no trace.
    const { initStore } = await import("../../../src/core/store/store-init.ts");
    const { recordFreshInstallSwitch } = await import("../../../src/core/store/fresh-switch.ts");
    initStore({ root: storeRoot });
    rmSync(join(vault, "Brain", "inbox"), { recursive: true, force: true });
    recordFreshInstallSwitch({ vault, configPath });
    forgetMachineStateCache();

    const r = await ensureVaultCurrent(vault, {
      searchOperations,
      ...host(),
      background: true,
      configPath,
    });

    expect(r.migrationSpawn).toBeNull();
    expect(existsSync(autoMigrationStatePath(vault, migrationSite()))).toBe(false);
  });

  test("the foreground mode runs the worker in the process", async () => {
    const r = await ensureVaultCurrent(vault, {
      searchOperations,
      ...host(),
      background: false,
      configPath,
    });

    expect(r.migrationSpawn).toBe(AUTO_MIGRATION_SPAWN.foreground);
    expect(listMetrics(vault, { surface: AUTO_MIGRATION_SURFACE })[0]?.payload["outcome"]).toBe(
      "applied",
    );
    expect(existsSync(autoMigrationLockPath(vault, migrationSite()))).toBe(false);
  });

  test("the foreground mode works on the machine its configuration names, whatever the process names", async () => {
    // Two machines, told apart by their configuration alone.
    delete process.env[STORE_ROOT_ENV];
    delete process.env["O2B_DEVICE_ID"];
    const machine = (name: string, itsVault: string) => {
      const config = join(root, `${name}.yaml`);
      atomicWriteFileSync(
        config,
        `vault: ${itsVault}\nstore_root: ${join(root, `${name}-store`)}\ndevice_id: ${name}\n`,
      );
      return config;
    };
    const run = (itsVault: string, config: string) =>
      ensureVaultCurrent(itsVault, {
        searchOperations,
        ...host(),
        background: false,
        configPath: config,
      });
    // The machine the process names has switched: its snapshots lie in its own state.
    const otherVault = join(root, "other-vault");
    const other = machine("machine-other", otherVault);
    process.env["OPEN_SECOND_BRAIN_CONFIG"] = other;
    bootstrapBrain(otherVault, { configPath: other });
    legacySignal(otherVault);
    expect((await run(otherVault, other)).errors).toEqual([]);
    forgetMachineStateCache();
    expect(storeOnlyMode({ vault: otherVault, configPath: other }).storeOnly).toBe(true);
    const otherStore = join(root, "machine-other-store");
    const its = [
      otherVault,
      otherStore,
      openStore({ root: otherStore, device: "machine-other" }).deviceStateDir,
    ];
    const state = () => its.map((path) => digestVaultTree(path));
    const before = state();

    const given = machine("machine-given", vault);
    writeFileSync(brainManualPath(vault), "hand edited\n");
    const r = await run(vault, given);

    expect(r.errors).toEqual([]);
    expect(r.brainUpgraded.length).toBeGreaterThan(0);
    expect(r.migrationSpawn).toBe(AUTO_MIGRATION_SPAWN.foreground);
    expect(state()).toEqual(before);
    expect(process.env["OPEN_SECOND_BRAIN_CONFIG"]).toBe(other);
    process.env["OPEN_SECOND_BRAIN_CONFIG"] = given;
    forgetMachineStateCache();
    expect(storeOnlyMode({ vault, configPath: given }).storeOnly).toBe(true);
  });

  test("an uninitialised vault is skipped before any probe", async () => {
    rmSync(brainConfigPath(vault));
    const r = await ensureVaultCurrent(vault, {
      searchOperations,
      ...host(),
      background: true,
      configPath,
    });
    expect(r.skipped).toBe("not-initialized");
    expect(r.migrationSpawn).toBeNull();
  });
});

describe("two starts at once", () => {
  test("two processes starting together start one worker", async () => {
    const barrier = join(root, "go");
    // The worker the first start spawns keeps its claim until both starts
    // have decided: it blocks on the migration gate's lock, which this test
    // holds until then (the gate file stays absent, so neither start sees a
    // migration running). Its claim cannot end early, so the starts overlap
    // it whatever the scheduling.
    mkdirSync(dirname(migrationGatePath()), { recursive: true });
    const releaseGate = acquireDirLock(migrationGatePath(), {
      staleMs: 120_000,
      budgetMs: 1000,
      label: "test",
      remedy: "test",
    });
    const child = (): ReturnType<typeof Bun.spawn> =>
      Bun.spawn([process.execPath, "run", START_CHILD, vault, configPath, barrier], {
        env: { ...process.env, OPEN_SECOND_BRAIN_LOCK_WAIT_MS: "60000" },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "ignore",
        timeout: 50_000,
      });
    const starts = [child(), child()];
    // Both children are loaded and polling before the barrier opens.
    const ready = () => starts.every((p) => existsSync(`${barrier}.ready-${p.pid}`));
    const deadline = Date.now() + 45_000;
    while (!ready() && Date.now() < deadline) {
      // eslint-disable-next-line no-await-in-loop
      await Bun.sleep(20);
    }
    let decisions: string[];
    try {
      expect(ready()).toBe(true);
      writeFileSync(barrier, "");
      decisions = await Promise.all(
        starts.map(async (p) => {
          await p.exited;
          return (await new Response(p.stdout as ReadableStream).text()).trim();
        }),
      );
    } finally {
      releaseGate();
    }

    // The lock decides: one start spawned the worker; the other found it
    // running and started nothing.
    expect(decisions.toSorted()).toEqual([
      AUTO_MIGRATION_SPAWN.skippedRunning,
      AUTO_MIGRATION_SPAWN.spawned,
    ]);
  });
});

/**
 * The `PATH` of this process without every directory that holds a Bun
 * binary: what a start launched from an ssh session or a macOS GUI agent
 * sees, where the runtime that runs it was named by its absolute path.
 */
function pathWithoutBun(): string {
  const bunNames = process.platform === "win32" ? ["bun.exe", "bun.cmd", "bun"] : ["bun"];
  return (process.env["PATH"] ?? "")
    .split(delimiter)
    .filter((dir) => dir !== "" && !bunNames.some((name) => existsSync(join(dir, name))))
    .join(delimiter);
}

describe("a start whose PATH has no Bun", () => {
  test("starts a worker that reaches its outcome", async () => {
    const barrier = join(root, "barrier");
    writeFileSync(barrier, "");
    const start = Bun.spawn([process.execPath, "run", START_CHILD, vault, configPath, barrier], {
      env: {
        ...process.env,
        PATH: pathWithoutBun(),
        // The launcher adopts `~/.bun/bin` when Bun is not on PATH; a
        // home without one is the machine this test stands for.
        HOME: root,
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: 50_000,
    });
    await start.exited;
    const decision = (await new Response(start.stdout as ReadableStream).text()).trim();
    expect(decision).toBe(AUTO_MIGRATION_SPAWN.spawned);

    // The worker's end releases the claim; a worker that never ran leaves
    // the claim behind under a pid that is gone.
    const deadline = Date.now() + 50_000;
    while (Date.now() < deadline && existsSync(lockPath)) {
      // eslint-disable-next-line no-await-in-loop
      await Bun.sleep(100);
    }
    expect(existsSync(lockPath)).toBe(false);
    expect(listMetrics(vault, { surface: AUTO_MIGRATION_SURFACE }).length).toBeGreaterThan(0);
    // The worker log says what happened: the start, each step with its
    // time, and the outcome, also when the run succeeded.
    const log = readFileSync(autoMigrationWorkerLogPath(vault, migrationSite()), "utf8");
    expect(log).toMatch(
      /^===== attempt \S+ started by process \d+ =====\n\d{4}-\d\d-\d\dT[\d:.]+Z the automatic store migration worker \(process \d+\) starts/,
    );
    for (const step of [
      "checking what a migration would move",
      "running the migration",
      "the gate is closed",
      "taking the backups",
      "switching this machine to the brain store",
      "outcome applied after",
    ]) {
      expect(log).toContain(step);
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

/** A claim a start handed to worker `pid`, which never confirmed it. */
function handedClaim(pid: number, since: string): void {
  mkdirSync(dirname(lockPath), { recursive: true });
  writeFileSync(
    lockPath,
    JSON.stringify({ token: "a".repeat(32), pid, started: null, since, worker: "awaited" }),
  );
}

describe("a worker that exited before it started", () => {
  test("the next start records why and starts nothing until the cooldown", async () => {
    const pid = await deadPid();
    handedClaim(pid, "2026-11-19T08:00:00.000Z");
    writeFileSync(
      autoMigrationWorkerLogPath(vault, migrationSite()),
      "error: 'bun' is not on PATH.\n",
    );

    const r = await ensureVaultCurrent(vault, {
      searchOperations,
      ...host(),
      background: true,
      configPath,
    });

    expect(r.migrationSpawn).toBe(AUTO_MIGRATION_SPAWN.workerLost);
    const failure = readAutoMigrationFailure(vault, migrationSite());
    expect(failure).not.toBeNull();
    expect(failure!.error).toContain(`process ${pid}`);
    expect(failure!.error).toContain("exited before it started");
    expect(failure!.error).toContain("'bun' is not on PATH");
    expect(failure!.error).toContain(".worker.log");
    expect(failure!.consecutiveFailures).toBe(1);
    expect(existsSync(lockPath)).toBe(false);

    const again = await ensureVaultCurrent(vault, {
      searchOperations,
      ...host(),
      background: true,
      configPath,
    });
    expect(again.migrationSpawn).toBe(AUTO_MIGRATION_SPAWN.skippedBackoff);
    const report = autoMigrationReport({ vault, at: migrationSite(configPath) });
    expect(report.state).toBe("failed");
    expect(report.message).toContain("exited before it started");
    expect(report.manualCommand).toBe("o2b brain migrate-store");
  });

  test("status names it before any start recorded it", async () => {
    handedClaim(await deadPid(), "2026-11-19T08:00:00.000Z");

    const report = autoMigrationReport({ vault, at: migrationSite(configPath) });

    expect(report.state).toBe("failed");
    expect(report.message).toContain("exited before it started");
    expect(report.manualCommand).toBe("o2b brain migrate-store");
    const notices = renderRuntimeNotices(
      collectRuntimeNotices(vault, { searchOperations, ...host() }, configPath, searchMembers),
    );
    expect(notices).toContain("exited before it started");
    expect(notices).toContain("o2b brain migrate-store");
    rmSync(lockPath, { force: true });
  });

  test("with the automatic migration off, status still names it, and that no start retries it", async () => {
    handedClaim(await deadPid(), "2026-11-19T08:00:00.000Z");
    process.env["OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION"] = "false";

    const report = autoMigrationReport({ vault, at: migrationSite(configPath) });

    expect(report.state).toBe("failed");
    expect(report.message).toContain("exited before it started");
    expect(report.nextStart).toContain("the automatic migration is off");
    expect(report.nextStart).not.toContain("cooldown");
    expect(report.manualCommand).toBe("o2b brain migrate-store");
    rmSync(lockPath, { force: true });
  });

  test("a start that spawns a worker names a log for its error output", async () => {
    const r = await ensureVaultCurrent(vault, {
      searchOperations,
      ...host(),
      background: true,
      configPath,
    });

    expect(r.migrationSpawn).toBe(AUTO_MIGRATION_SPAWN.spawned);
    expect(existsSync(autoMigrationWorkerLogPath(vault, migrationSite()))).toBe(true);
  });

  test("a worker spawned after a killed one keeps the killed run's lines, under a separator", async () => {
    const log = autoMigrationWorkerLogPath(vault, migrationSite());
    mkdirSync(dirname(log), { recursive: true });
    writeFileSync(log, "2026-11-20T07:25:40.000Z the killed run's last step\n");

    const r = await ensureVaultCurrent(vault, {
      searchOperations,
      ...host(),
      background: true,
      configPath,
    });

    expect(r.migrationSpawn).toBe(AUTO_MIGRATION_SPAWN.spawned);
    const text = readFileSync(log, "utf8");
    expect(text.startsWith("2026-11-20T07:25:40.000Z the killed run's last step\n")).toBe(true);
    expect(text).toMatch(/\n===== attempt \S+ started by process \d+ =====\n/);
  });
});

describe("the managed-file upgrade and the migration", () => {
  test("a start that spawns the migration worker leaves the upgrade to it", async () => {
    const r = await ensureVaultCurrent(vault, {
      searchOperations,
      ...host(),
      background: true,
      configPath,
    });

    expect(r.migrationSpawn).toBe(AUTO_MIGRATION_SPAWN.spawned);
    // The migration worker runs the upgrade first; a second worker in the
    // same start would race it into the migration gate.
    expect(r.brainUpgradeSpawn).toBeNull();
  });

  test("a start while the migration worker runs starts no upgrade worker", async () => {
    const token = claimAutoMigrationLock(vault, migrationSite(), new Date());
    expect(token).not.toBeNull();
    try {
      const r = await ensureVaultCurrent(vault, {
        searchOperations,
        ...host(),
        background: true,
        configPath,
      });

      expect(r.migrationSpawn).toBe(AUTO_MIGRATION_SPAWN.skippedRunning);
      expect(r.brainUpgradeSpawn).toBeNull();
      expect(existsSync(upgradeLockPath)).toBe(false);
    } finally {
      releaseAutoMigrationLock(vault, migrationSite(), token!);
    }
  });

  test("an opted-out machine still gets its upgrade worker", async () => {
    process.env["OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION"] = "false";

    const r = await ensureVaultCurrent(vault, {
      searchOperations,
      ...host(),
      background: true,
      configPath,
    });

    expect(r.migrationSpawn).toBe(AUTO_MIGRATION_SPAWN.disabled);
    expect(r.brainUpgradeSpawn).toBe("spawned");
  });

  test("the worker brings the managed files up to date before it migrates", () => {
    writeFileSync(brainManualPath(vault), "stale operator copy\n");

    const run = runAutoStoreMigration(vault, { configPath });

    expect(run.outcome).toBe(AUTO_MIGRATION_OUTCOME.applied);
    expect(readFileSync(brainManualPath(vault), "utf8")).not.toBe("stale operator copy\n");
  });

  test("a claim another machine's sync brought here holds nothing: the migration runs", () => {
    // The lock sits in the vault's own folder before the switch, which a
    // file sync carries to every machine; its pid is alive here by chance.
    mkdirSync(dirname(upgradeLockPath), { recursive: true });
    writeFileSync(
      upgradeLockPath,
      JSON.stringify({
        token: "d".repeat(32),
        pid: process.pid,
        host: "another-machine",
        since: new Date().toISOString(),
        worker: true,
      }),
    );

    const run = runAutoStoreMigration(vault, { configPath });

    expect(run.outcome).toBe(AUTO_MIGRATION_OUTCOME.applied);
  });

  test("an older release's bare claim does not hold the migration off", () => {
    mkdirSync(dirname(upgradeLockPath), { recursive: true });
    writeFileSync(upgradeLockPath, "e".repeat(32));
    const lines: string[] = [];

    const run = runAutoStoreMigration(vault, { configPath, progress: (l) => lines.push(l) });

    expect(run.outcome).toBe(AUTO_MIGRATION_OUTCOME.applied);
    // The upgrade is left for a later start, and the progress says why.
    expect(lines.join("\n")).toContain("the managed-file upgrade is left for later");
    rmSync(upgradeLockPath, { force: true });
  });

  test("a live upgrade of this machine: status names it as what the migration waits for", () => {
    const token = claimSelfHealUpgradeLock(vault, new Date());
    expect(token).not.toBeNull();
    try {
      const report = autoMigrationReport({ vault, at: migrationSite(configPath) });

      expect(report.state).toBe("pending");
      expect(report.message).toContain("waits for this machine's managed-file upgrade to end");
      expect(report.message).toContain(`process ${process.pid} of this machine`);
      expect(report.nextStart).toContain("once that upgrade has ended");
    } finally {
      releaseSelfHealUpgradeLock(vault, token!);
    }
  });

  test("a live upgrade of this machine: the doctor names it in the words of status", () => {
    const token = claimSelfHealUpgradeLock(vault, new Date());
    expect(token).not.toBeNull();
    try {
      const report = autoMigrationReport({ vault, at: migrationSite(configPath) });
      const uncertain =
        runDoctor(
          vault,
          {
            searchOperations,
            policy: testRulePolicy,
            ...doctorHost(),
            host: diagnosticHost,
            env: process.env,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
            configPath,
          },
          defaultConfigPath(),
        ).uncertain ?? [];
      const available = uncertain.find((u) => u.code === "migration-available");
      const lock = uncertain.find(
        (u) =>
          u.code === "stale-lock" && u.path === selfHealUpgradeLockPath(vault, migrationSite()),
      );

      // One text: the clause status shows is the one the doctor shows.
      expect(report.waitsFor).not.toBeNull();
      expect(available?.message).toContain(`The migration waits for ${report.waitsFor}.`);
      expect(lock?.message).toContain(`process ${process.pid} of this machine holds`);
      expect(lock?.message).toContain("waits for it to end");
      expect(lock?.message).not.toContain("remove the file by hand");
    } finally {
      releaseSelfHealUpgradeLock(vault, token!);
    }
  });

  test("only an index inside the vault is the legacy folder's", () => {
    expect(rebuildsIntoLegacyFolder(vault, join(vault, ".open-second-brain", "brain.sqlite"))).toBe(
      true,
    );
    // A switched machine's index in device-local state is rebuilt as before.
    expect(rebuildsIntoLegacyFolder(vault, join(root, "state", "brain.sqlite"))).toBe(false);
  });

  test("a start that spawns the migration worker builds no search index into the vault", async () => {
    const r = await ensureVaultCurrent(vault, {
      searchOperations,
      ...host(),
      background: true,
      configPath,
    });

    expect(r.migrationSpawn).toBe(AUTO_MIGRATION_SPAWN.spawned);
    // The switch moves the index to device-local state, where it is built
    // anew; one built into the vault's legacy folder would stay behind.
    expect(r.reindexSpawn).toBe(SELF_HEAL_SPAWN.skippedMigration);
  });

  test("a live upgrade worker holds the attempt off without a record", () => {
    const token = claimSelfHealUpgradeLock(vault, new Date());
    expect(token).not.toBeNull();
    try {
      const run = runAutoStoreMigration(vault, { configPath });

      expect(run.outcome).toBe(AUTO_MIGRATION_OUTCOME.running);
      expect(readAutoMigrationFailure(vault, migrationSite())).toBeNull();
      expect(listMetrics(vault, { surface: AUTO_MIGRATION_SURFACE })).toHaveLength(0);
      expect(existsSync(lockPath)).toBe(false);
    } finally {
      releaseSelfHealUpgradeLock(vault, token!);
    }
  });
});

describe("the worker entry point's lock handling", () => {
  test("a foreign claim answers as running; the handed claim runs", () => {
    const token = claimAutoMigrationLock(vault, migrationSite(), new Date());
    expect(token).not.toBeNull();

    // A wrong token means the claim was taken over by another process.
    const notOurs = runAutoStoreMigration(vault, {
      lockToken: FOREIGN_CLAIM,
      configPath: defaultConfigPath(),
    });
    expect(notOurs.outcome).toBe(AUTO_MIGRATION_OUTCOME.running);
    expect(existsSync(autoMigrationLockPath(vault, migrationSite()))).toBe(true);

    // The real claim runs the attempt in this process.
    const ours = runAutoStoreMigration(vault, {
      lockToken: token!,
      configPath: defaultConfigPath(),
    });
    expect(ours.outcome).toBe(AUTO_MIGRATION_OUTCOME.applied);
    // A handed claim covers the whole process: it is released on exit,
    // not here, so the test releases it itself. It is where it was taken,
    // although the attempt switched the machine.
    expect(existsSync(lockPath)).toBe(true);
    releaseAutoMigrationLock(vault, migrationSite(), token!);
    expect(existsSync(lockPath)).toBe(false);
  });
});
