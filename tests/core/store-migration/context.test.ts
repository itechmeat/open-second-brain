/**
 * No lower default decides where the store migration works. The environment
 * of the process names a decoy: a home, a machine configuration and state
 * folders of its own, with a held gate, a switch marker and a binding in
 * them. Every entry is handed another machine, works there, and leaves the
 * decoy as it was, byte for byte.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  holdMigrationGate,
  migrationGatePath,
  readMigrationGate,
} from "../../../src/core/migration-gate.ts";
import { processFacts } from "../../../src/core/runtime/process-identity.ts";
import { processDirsEnv, type PlatformDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { STATE_SURFACE_ID, STATE_SURFACES } from "../../../src/core/state/surfaces.ts";
import { readAutoRemovalState } from "../../../src/core/store-migration/auto-removal-notice.ts";
import { runAutoLegacyRemoval } from "../../../src/core/store-migration/auto-removal.ts";
import { autoMigrationReport } from "../../../src/core/store-migration/auto-report.ts";
import {
  AUTO_MIGRATION_OUTCOME,
  runAutoStoreMigration,
} from "../../../src/core/store-migration/auto-worker.ts";
import { cohortStatusHere } from "../../../src/core/store-migration/cohort-here.ts";
import { gatherGate } from "../../../src/core/store-migration/gate-state.ts";
import {
  misfiledLaneIds,
  repairLaneEntryIds,
} from "../../../src/core/store-migration/lane-id-repair.ts";
import { migrateStore } from "../../../src/core/store-migration/outcome.ts";
import { rollback } from "../../../src/core/store-migration/rollback-outcome.ts";
import type { StoreMigrationHost } from "../../../src/core/store-migration/migration-host.ts";
import { SELF_HEAL_UPGRADE_OUTCOME } from "../../../src/core/store-migration/upgrade-state.ts";
import type { MigrationSite } from "../../../src/core/store-migration/place.ts";
import { forceReleaseGate, holdGateFor } from "../../../src/core/store-migration/quiesce.ts";
import {
  applyStateMigration,
  applyStateRollback,
  planStateMigration,
  planStateRollback,
} from "../../../src/core/store-migration/state-migrate.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import {
  assertStoreIdentityForWrite,
  storeIdentityPath,
} from "../../../src/core/store/store-identity.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import {
  clearSwitchMarker,
  deviceSwitchedHere,
  isStoreOnly,
  recordSwitchMarker,
} from "../../../src/core/store/store-only.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import {
  bindVaultToStore,
  vaultBindingPath,
} from "../../../src/core/vault-adapter/vault-binding.ts";
import {
  MIGRATION_HOST,
  OWNER_COPIES,
  UNDO_OPERATIONS,
  SEARCH_READS,
} from "../../helpers/store-migration-operations.ts";
import { digestVaultTree } from "../../helpers/vault-digest.ts";
import {
  dropUnparseable,
  makeMigrationBench,
  type MigrationBench,
} from "./fixtures/migration-env.ts";

setDefaultTimeout(60_000);

const DEVICE = "given-device";
const DECOY_RUN = "decoy-run";
const NOW = new Date();

let bench: MigrationBench;
let decoy: string;
let before: string;
let at: MigrationSite;
let given: { readonly root: string; readonly store: string; readonly dirs: PlatformDirsEnv };

/** Folders below `root`, as one platform's environment names them. */
function foldersBelow(root: string): Record<string, string> {
  const env = {
    HOME: join(root, "home"),
    USERPROFILE: join(root, "home"),
    XDG_STATE_HOME: join(root, "state"),
    LOCALAPPDATA: join(root, "state"),
    XDG_DATA_HOME: join(root, "data"),
    APPDATA: join(root, "data"),
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_CACHE_HOME: join(root, "cache"),
  };
  for (const folder of Object.values(env)) mkdirSync(folder, { recursive: true });
  return env;
}

/**
 * The operations of the caller that look up their own machine (the roles,
 * the managed-file upgrade) stand aside: what they read is theirs, and the
 * unit is what is judged here.
 */
const HOST: StoreMigrationHost = {
  ...MIGRATION_HOST,
  createStore: () => {
    throw new Error("the store is there already");
  },
  runUpgrade: () => ({ outcome: SELF_HEAL_UPGRADE_OUTCOME.current }),
  claimViewWriter: () => ({ claimed: true }),
  readViewWriter: () => ({ writer: DEVICE }),
  claimDreamOwner: () => null,
};

let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = { ...process.env };
  bench = makeMigrationBench("o2b-context-");
  dropUnparseable(bench.vault);

  // The decoy: what the environment of the process names.
  decoy = join(bench.fx.parent, "decoy");
  const decoyVault = join(decoy, "vault");
  const decoyStore = join(decoy, "store");
  mkdirSync(join(decoyVault, "Brain"), { recursive: true });
  const decoyConfig = join(decoy, "config.yaml");
  Object.assign(process.env, foldersBelow(decoy), {
    OPEN_SECOND_BRAIN_CONFIG: decoyConfig,
    O2B_DEVICE_ID: "decoy-device",
    [STORE_ROOT_ENV]: decoyStore,
  });
  writeFileSync(
    decoyConfig,
    `vault: ${decoyVault}\nauto_store_migration: false\nauto_legacy_removal: false\n`,
  );
  initStore({ root: decoyStore });
  const theirs = openStore({ root: decoyStore, device: "decoy-device" });
  assertStoreIdentityForWrite(decoyStore, theirs.storeId, "decoy-device");
  bindVaultToStore(decoyVault, { store: theirs });
  recordSwitchMarker(join(bench.fx.parent, "given", "store"), DEVICE);
  holdMigrationGate(decoyVault, DECOY_RUN, null);
  for (const path of [migrationGatePath(), storeIdentityPath(), vaultBindingPath()]) {
    expect(existsSync(path)).toBe(true);
  }

  // The machine the entries are handed. Its environment names no store and no device.
  const root = join(bench.fx.parent, "given");
  const dirs = { ...processDirsEnv(), home: join(root, "home"), env: foldersBelow(root) };
  given = { root, store: join(root, "store"), dirs };
  initStore({ root: given.store, dirs });
  at = {
    ...processFacts(),
    dirs,
    configPath: join(root, "config.yaml"),
    vault: () => bench.vault,
    device: () => DEVICE,
    recordedDevice: () => DEVICE,
    agent: () => "given-agent",
    storeLocation: () => ({ root: given.store, source: "config" }) as never,
    autoMigration: () => ({ enabled: true, problem: null }),
    autoLegacyRemoval: () => true,
    stateRoot: (vault) => join(root, "machine-state", vault.split("/").at(-1)!),
  };
  writeFileSync(at.configPath, `vault: ${bench.vault}\nstore_root: ${given.store}\n`);
  // What the routing of a vault write and the snapshot ask of the process
  // they ask themselves, and keep what they saw: noted before the runs.
  expect(isStoreOnly({ vault: bench.vault })).toBe(false);
  mkdirSync(join(theirs.deviceStateDir, "index"), { recursive: true });
  writeFileSync(join(theirs.deviceStateDir, "index", "store-root"), theirs.root);
  before = digestVaultTree(decoy, { mtime: true });
});

afterEach(() => {
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
  Object.assign(process.env, saved);
  bench.cleanup();
});

function expectDecoyUntouched(): void {
  expect(digestVaultTree(decoy, { mtime: true })).toBe(before);
  expect(readMigrationGate()?.run_id).toBe(DECOY_RUN);
}

const switched = (): boolean =>
  deviceSwitchedHere(
    openStore({ root: given.store, device: DEVICE, dirs: given.dirs }),
    DEVICE,
    given.dirs,
  );

describe("the machine the caller names, not the one of the environment", () => {
  test("a migration, the report of it and its rollback", () => {
    const outcome = migrateStore(bench.vault, { at, host: HOST, settleMs: 0 });
    expect(outcome).toMatchObject({ ok: true, device: DEVICE });
    expect(switched()).toBe(true);
    expect(readFileSync(vaultBindingPath(given.dirs), "utf8")).toContain(bench.vault);
    expect(existsSync(migrationGatePath(given.dirs))).toBe(false);
    expectDecoyUntouched();

    expect(cohortStatusHere(bench.vault, at, NOW)).not.toBeNull();
    expect(misfiledLaneIds(at)).toEqual([]);
    repairLaneEntryIds(bench.vault, at);
    expectDecoyUntouched();

    rollback(bench.vault, { at, ...UNDO_OPERATIONS });
    expect(switched()).toBe(false);
    expectDecoyUntouched();
  });

  test("the automatic worker, though the decoy switches it off, and the removal after it", () => {
    const run = runAutoStoreMigration(bench.vault, { at, host: HOST, settleMs: 0 });
    expect(run.outcome).toBe(AUTO_MIGRATION_OUTCOME.applied);
    expect(switched()).toBe(true);
    expectDecoyUntouched();

    runAutoLegacyRemoval(bench.vault, { at, ...UNDO_OPERATIONS });
    expect(readAutoRemovalState(bench.vault, at)).not.toBeNull();
    expect(readAutoRemovalState(bench.vault, { dirs: processDirsEnv() })).toBeNull();
    expectDecoyUntouched();
  });

  test("the state of the gate and the report, though the decoy's gate is held", () => {
    const gathered = gatherGate({ vault: bench.vault, at, asker: "start", now: NOW });
    expect(gathered.decision.act).toBe("spawn");
    autoMigrationReport({ vault: bench.vault, at });
    expectDecoyUntouched();
  });

  test("the forced release opens the gate named and leaves the decoy's", () => {
    holdGateFor(
      bench.vault,
      { ...at, pid: 2 ** 22 + 1, processStartIdentity: () => "gone" },
      "ours",
    );
    expect(readMigrationGate(given.dirs)?.run_id).toBe("ours");
    forceReleaseGate({ ...at, processAlive: () => false });
    expect(readMigrationGate(given.dirs)).toBeNull();
    expectDecoyUntouched();
  });

  test("the move of the machine state and its way back", () => {
    const surface = STATE_SURFACES.find((s) => s.id === STATE_SURFACE_ID.searchIndex)!;
    const index = surface.derive(bench.vault, null);
    mkdirSync(join(index, ".."), { recursive: true });
    writeFileSync(index, "index-bytes");
    const destination = join(given.root, "moved-state");
    // A gate for this very vault, held on the machine of the environment only.
    rmSync(migrationGatePath());
    holdMigrationGate(bench.vault, DECOY_RUN, null);
    before = digestVaultTree(decoy, { mtime: true });
    const plan = planStateMigration({
      writerLockHeldAt: SEARCH_READS.isWriterLockHeld,
      vault: bench.vault,
      destination,
      env: {},
      config: {},
      dirs: given.dirs,
    });
    applyStateMigration(plan, OWNER_COPIES, at);
    expect(existsSync(index)).toBe(false);
    applyStateRollback(planStateRollback({ destination }), OWNER_COPIES, at);
    expect(readFileSync(index, "utf8")).toBe("index-bytes");
    expectDecoyUntouched();
  });
});

test("a write into the decoy is seen", () => {
  clearSwitchMarker(join(given.store), DEVICE);
  expect(digestVaultTree(decoy, { mtime: true })).not.toBe(before);
  rmSync(decoy, { recursive: true, force: true });
});
