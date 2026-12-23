/**
 * A session start (or a server start) pays no subprocess for the automatic
 * store migration (change auto-store-migration): reading a process's start
 * identity can cost PowerShell on Windows or `ps` on macOS, so the start
 * path judges a held worker lock or a held migration gate by the pid and
 * the age alone, and leaves the exact identity check to the worker and the
 * manual verb.
 *
 * Pinned in every state a start meets: the identity query is spied on and
 * must not be called by `ensureVaultCurrent` or by the runtime notices.
 * The spawn of the worker itself (the one process a start may start) is
 * replaced by a stand-in, so no real worker runs here; it is counted.
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { readDeviceId } from "../../../src/core/config.ts";
import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { collectRuntimeNotices } from "../../../src/core/brain/runtime-notices.ts";
import { writeSignal } from "../../../src/core/rules/signal.ts";
import { resetFreezeMarkerCache } from "../../../src/core/brain/freeze-marker.ts";
import { resetVaultIdentityPins } from "../../../src/core/brain/vault-identity.ts";
import { atomicWriteFileSync } from "../../../src/core/fs-atomic.ts";
import { AUTO_MIGRATION_SPAWN, ensureVaultCurrent } from "../../helpers/ensure-current.ts";
import { migrationGatePath } from "../../../src/core/migration-gate.ts";
import { forgetMachineStateCache } from "../../../src/core/state/machine-state.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import {
  autoMigrationLockPath,
  recordAutoMigrationWaiting,
} from "../../../src/core/store-migration/auto-state.ts";
import { AUTO_LEGACY_REMOVAL_FLAG } from "../../../src/core/store-migration/auto-removal-notice.ts";
import { runAutoStoreMigration } from "../store-migration/fixtures/auto-worker.ts";
import * as processIdentity from "../../../src/core/runtime/process-identity.ts";
import * as o2bCommand from "../../../src/core/maintenance/o2b-command.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { searchOperations } from "../../helpers/search-ports.ts";
import { searchMembers } from "../../helpers/search-members.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

const DEVICE = "dev-a";
const ENV_KEYS = [
  STORE_ROOT_ENV,
  "O2B_DEVICE_ID",
  "OPEN_SECOND_BRAIN_CONFIG",
  "OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION",
  "XDG_STATE_HOME",
  "XDG_DATA_HOME",
  "LOCALAPPDATA",
  "APPDATA",
] as const;

let root: string;
let vault: string;
let configPath: string;
const saved = new Map<string, string | undefined>();
let identity: ReturnType<typeof spyOn<typeof processIdentity, "processStartIdentity">>;
let spawn: ReturnType<typeof spyOn<typeof Bun, "spawn">>;
let detached: ReturnType<typeof spyOn<typeof o2bCommand, "spawnSelfDetached">>;
/** A live process that is not this one, standing in for a running worker or migration. */
let holder: ReturnType<typeof Bun.spawn> | null = null;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-start-identity-"));
  vault = join(root, "vault");
  configPath = join(root, "config.yaml");
  for (const key of ENV_KEYS) saved.set(key, process.env[key]);
  Object.assign(process.env, {
    [STORE_ROOT_ENV]: join(root, "store"),
    O2B_DEVICE_ID: DEVICE,
    OPEN_SECOND_BRAIN_CONFIG: configPath,
    OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION: "true",
    XDG_STATE_HOME: join(root, "state"),
    XDG_DATA_HOME: join(root, "data"),
    LOCALAPPDATA: join(root, "state"),
    APPDATA: join(root, "data"),
  });
  resetFreezeMarkerCache();
  resetVaultIdentityPins();
  forgetMachineStateCache();
  atomicWriteFileSync(configPath, `vault: ${vault}\n`);
  bootstrapBrain(vault, { configPath });
  writeSignal(
    vault,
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
});

afterEach(async () => {
  identity?.mockRestore();
  spawn?.mockRestore();
  detached?.mockRestore();
  if (holder !== null) {
    holder.kill();
    await holder.exited;
    holder = null;
  }
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  saved.clear();
  resetFreezeMarkerCache();
  resetVaultIdentityPins();
  forgetMachineStateCache();
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function liveHolder(): number {
  holder = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 120000)"], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  return holder.pid;
}

/** Spy on the identity query and stand in for every spawn; returns the worker spawns. */
function watchStart(): { workers: () => number; removals: () => number } {
  identity = spyOn(processIdentity, "processStartIdentity");
  spawn = spyOn(Bun, "spawn").mockImplementation((() => ({
    pid: 2 ** 22 + 1,
    unref: () => {},
    // A worker that runs: its exit is never seen while the test runs.
    exited: new Promise<number>(() => {}),
    signalCode: null,
  })) as unknown as typeof Bun.spawn);
  // Every other background start goes through the launcher that
  // reparents its child (`spawnSelfDetached`): stood in for as well.
  detached = spyOn(o2bCommand, "spawnSelfDetached").mockImplementation((() => ({
    pid: 2 ** 22 + 2,
  })) as typeof o2bCommand.spawnSelfDetached);
  const calls = (): string[][] => [
    ...spawn.mock.calls.map((call) => call[0] as string[]),
    ...detached.mock.calls.map((call) => [...call[0]]),
  ];
  return {
    workers: () => calls().filter((argv) => argv.includes("migrate-store")).length,
    removals: () => calls().filter((argv) => argv.includes(AUTO_LEGACY_REMOVAL_FLAG)).length,
  };
}

async function start(): Promise<string | null> {
  forgetMachineStateCache();
  const result = await ensureVaultCurrent(vault, {
    searchOperations,
    platformDirsEnv: processDirsEnv(),
    protectToOwner: restrictToOwner,
    configPath,
    background: true,
  });
  collectRuntimeNotices(
    vault,
    {
      searchOperations,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      oneTime: true,
    },
    configPath,
    searchMembers,
  );
  return result.migrationSpawn;
}

describe("a start queries no process identity", () => {
  test("a legacy machine with no worker: it starts one", async () => {
    const watch = watchStart();
    expect(await start()).toBe(AUTO_MIGRATION_SPAWN.spawned);
    expect(watch.workers()).toBe(1);
    expect(identity).not.toHaveBeenCalled();
  });

  test("a legacy machine whose worker runs: it starts nothing", async () => {
    const pid = liveHolder();
    mkdirSync(dirname(autoMigrationLockPath(vault, migrationSite())), { recursive: true });
    writeFileSync(
      autoMigrationLockPath(vault, migrationSite()),
      JSON.stringify({ token: "t", pid, started: "test:worker", since: new Date().toISOString() }),
    );
    const watch = watchStart();
    expect(await start()).toBe(AUTO_MIGRATION_SPAWN.skippedRunning);
    expect(watch.workers()).toBe(0);
    expect(identity).not.toHaveBeenCalled();
  });

  test("a legacy machine whose gate a live migration holds: it starts nothing", async () => {
    const pid = liveHolder();
    mkdirSync(dirname(migrationGatePath()), { recursive: true });
    writeFileSync(
      migrationGatePath(),
      JSON.stringify({
        vault,
        run_id: "migrate-live",
        since: new Date().toISOString(),
        pid,
        started: "test:migration",
      }),
    );
    const watch = watchStart();
    expect(await start()).toBe(AUTO_MIGRATION_SPAWN.skippedRunning);
    expect(watch.workers()).toBe(0);
    expect(identity).not.toHaveBeenCalled();
  });

  test("a machine waiting for another device's store: it starts nothing", async () => {
    recordAutoMigrationWaiting(
      vault,
      migrationSite(),
      { missing: [], firstMachines: ["dev-b"], awaitsStore: true },
      new Date(),
    );
    const watch = watchStart();
    expect(await start()).toBe(AUTO_MIGRATION_SPAWN.waiting);
    expect(watch.workers()).toBe(0);
    expect(identity).not.toHaveBeenCalled();
  });

  test("a switched machine whose migration finished: it starts only the removal of the legacy tree", async () => {
    expect(runAutoStoreMigration(vault, { configPath }).outcome).toBe("applied");
    const watch = watchStart();
    expect(await start()).toBeNull();
    // The legacy tree is still in the vault (the test migrated in this
    // process, with no worker to remove it): the start asks for the
    // automatic removal, and for nothing else.
    expect(watch.workers()).toBe(1);
    expect(watch.removals()).toBe(1);
    expect(identity).not.toHaveBeenCalled();
  });

  test("a switched machine whose switch did not finish: it starts the worker", async () => {
    runAutoStoreMigration(vault, {
      configPath,
      hooks: {
        atStep: (step) => {
          if (step === "device-switched") throw new Error("fault injection: device-switched");
        },
      },
    });
    const watch = watchStart();
    expect(await start()).toBe(AUTO_MIGRATION_SPAWN.spawned);
    expect(watch.workers()).toBe(1);
    expect(identity).not.toHaveBeenCalled();
  });

  test("a switched machine whose switch did not finish, while a live migration holds the gate", async () => {
    runAutoStoreMigration(vault, {
      configPath,
      hooks: {
        atStep: (step) => {
          if (step === "device-switched") throw new Error("fault injection: device-switched");
        },
      },
    });
    const pid = liveHolder();
    writeFileSync(
      migrationGatePath(),
      JSON.stringify({
        vault,
        run_id: "migrate-live",
        since: new Date().toISOString(),
        pid,
        started: "test:migration",
      }),
    );
    const watch = watchStart();
    expect(await start()).toBe(AUTO_MIGRATION_SPAWN.skippedRunning);
    expect(watch.workers()).toBe(0);
    expect(identity).not.toHaveBeenCalled();
  });
});

/** A gate path no read can answer (a directory where the file should be). */
function unreadableGate(): void {
  mkdirSync(migrationGatePath(), { recursive: true });
}

describe("a gate file that cannot be read", () => {
  test("a switched machine whose switch did not finish starts no worker, start after start", async () => {
    runAutoStoreMigration(vault, {
      configPath,
      hooks: {
        atStep: (step) => {
          if (step === "device-switched") throw new Error("fault injection: device-switched");
        },
      },
    });
    unreadableGate();
    const watch = watchStart();
    expect(await start()).toBe(AUTO_MIGRATION_SPAWN.skippedRunning);
    expect(await start()).toBe(AUTO_MIGRATION_SPAWN.skippedRunning);
    expect(watch.workers()).toBe(0);
  });

  test("a legacy machine starts no worker, start after start", async () => {
    unreadableGate();
    const watch = watchStart();
    expect(await start()).toBe(AUTO_MIGRATION_SPAWN.skippedRunning);
    expect(await start()).toBe(AUTO_MIGRATION_SPAWN.skippedRunning);
    expect(watch.workers()).toBe(0);
  });
});
