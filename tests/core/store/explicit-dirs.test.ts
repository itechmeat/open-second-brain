/**
 * The storage adapters under explicit platform folders: a call that is
 * handed `dirs` reads and writes this machine's records there, and nothing
 * under the folders the environment names. The environment points at a
 * decoy in every case, and the decoy's state folder has to stay empty.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import {
  assertNoMigrationInProgress,
  holdMigrationGate,
  MigrationGateHeldError,
  MigrationInProgressError,
  migrationGatePath,
  migrationGateRefusal,
  readMigrationGate,
  readMigrationGateProgress,
  recordMigrationGateProgress,
  releaseMigrationGate,
} from "../../../src/core/migration-gate.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import type { PlatformDirsEnv } from "../../../src/core/paths/index.ts";
import { STORE_IDENTITY_FILE } from "../../../src/core/store-engine/index.ts";
import {
  isHeldPartitionMarked,
  recordHeldPartitions,
} from "../../../src/core/store/held-ledger.ts";
import { migrationAvailability } from "../../../src/core/store/migration-availability.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { inspectStore } from "../../../src/core/store/store-inspect.ts";
import { laneLockTarget } from "../../../src/core/store/lane-fold-cache.ts";
import { ledgerPath as quarantineLedgerPath } from "../../../src/core/store/shard-quarantine.ts";
import {
  addQuarantine,
  releaseQuarantine,
} from "../../../src/core/store/shard-quarantine-write.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import {
  assertStoreIdentityForWrite,
  readStoreBindings,
  storeIdentityPath,
} from "../../../src/core/store/store-identity.ts";
import {
  clearSwitchMarker,
  deviceSwitchedHere,
  markedSwitched,
  recordSwitchMarker,
} from "../../../src/core/store/store-only.ts";
import { HeldPartitionLostError } from "../../../src/core/store-engine/index.ts";
import { heldPartitionsChecked, openStore } from "../../../src/core/store/store-open.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import {
  resolveConfiguredStoreRoot,
  stateDirsOf,
  storesStateDir,
  vaultStoreRoot,
} from "../../../src/core/store/store-paths.ts";
import {
  carryLateWrites,
  lateWritesPending,
  pendingRelocation,
  relocateStore,
  type RelocationPlace,
} from "../../../src/core/store/store-relocation.ts";
import {
  storeWrite,
  StoreWriteError,
  storeWriteStatusPath,
} from "../../../src/core/store/store-write.ts";
import {
  bindVaultToStore,
  readVaultBindings,
  unbindVaultFromStore,
  vaultBindingPath,
  vaultBindingStatus,
} from "../../../src/core/vault-adapter/vault-binding.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import {
  lateLine,
  machineOnOldDefault,
  ownEventsShard,
  type OldDefaultMachine,
} from "./fixtures/old-default-store.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const RUN = "01KZZZZZZZZZZZZZZZZZZZZZZW";
const DEVICE = "dev-a";

let machine: OldDefaultMachine;
let dirs: PlatformDirsEnv;
let configPath: string;
let decoyState: string;

beforeEach(() => {
  machine = machineOnOldDefault();
  const ambient = processDirsEnv();
  dirs = { ...ambient, env: { ...ambient.env } };
  configPath = process.env["OPEN_SECOND_BRAIN_CONFIG"]!;
  const decoy = join(machine.fleet.parent, "decoy");
  decoyState = join(decoy, "state");
  for (const [key, folder] of Object.entries({
    HOME: "home",
    USERPROFILE: "home",
    XDG_STATE_HOME: "state",
    LOCALAPPDATA: "state",
    XDG_DATA_HOME: "data",
    APPDATA: "data",
    XDG_CONFIG_HOME: "config",
    XDG_CACHE_HOME: "cache",
  })) {
    process.env[key] = join(decoy, folder);
    mkdirSync(join(decoy, folder), { recursive: true });
  }
  process.env["O2B_DEVICE_ID"] = "decoy";
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = join(decoy, "config", "config.yaml");
});

afterEach(() => {
  machine.fleet.cleanup();
});

function decoyFiles(): string[] {
  return readdirSync(decoyState, { recursive: true }).map(String);
}

describe("the migration gate under explicit folders", () => {
  test("is held, reported, refused by and released in them, for the holder named", () => {
    const { vault } = machine.a;
    holdMigrationGate(vault, RUN, "start-1", { pid: 4242, dirs });
    expect(readMigrationGate(dirs)).toMatchObject({ run_id: RUN, pid: 4242, started: "start-1" });
    expect(readMigrationGate()).toBeNull();

    recordMigrationGateProgress(RUN, "verified", { journaled: 1, planned: 2 }, dirs);
    expect(readMigrationGateProgress(RUN, dirs)?.progress).toBe("verified");
    expect(readMigrationGateProgress(RUN)).toBeNull();

    expect(migrationGateRefusal(vault, dirs)?.progress).toContain("verified");
    expect(() => assertNoMigrationInProgress(vault, dirs)).toThrow(MigrationInProgressError);
    expect(() => assertNoMigrationInProgress(vault)).not.toThrow();
    expect(() => holdMigrationGate(join(vault, "..", "other"), RUN, null, { dirs })).toThrow(
      MigrationGateHeldError,
    );

    releaseMigrationGate(vault, RUN);
    expect(existsSync(migrationGatePath(dirs))).toBe(true);
    releaseMigrationGate(vault, RUN, dirs);
    expect(existsSync(migrationGatePath(dirs))).toBe(false);
    expect(readMigrationGateProgress(RUN, dirs)).toBeNull();
    expect(decoyFiles()).toEqual([]);
  });
});

describe("the records of this machine under explicit folders", () => {
  test("the switch marker is written, answered from and cleared there", () => {
    const root = join(machine.fleet.parent, "no-store");
    const store = { root, partitions: new Set<never>() };
    recordSwitchMarker(root, DEVICE, dirs);
    expect(deviceSwitchedHere(store, DEVICE, dirs)).toBe(true);
    expect(deviceSwitchedHere(store, DEVICE)).toBe(false);
    clearSwitchMarker(root, DEVICE, dirs);
    expect(deviceSwitchedHere(store, DEVICE, dirs)).toBe(false);
    expect(decoyFiles()).toEqual([]);
  });

  test("a switch recorded there is no answer for the folders of this process", () => {
    const { a } = machine;
    process.env["O2B_DEVICE_ID"] = DEVICE;
    const root = resolveConfiguredStoreRoot(configPath, a.vault).root;
    recordSwitchMarker(root, DEVICE, dirs);
    expect(markedSwitched({ configPath })).toBe(false);
  });

  test("the vault binding is made, matched and dropped there", () => {
    const { a } = machine;
    const store = openStore({ root: a.externalStore, device: DEVICE, dirs });
    unbindVaultFromStore(store.root, dirs);
    expect(readVaultBindings(vaultBindingPath(dirs))).toEqual([]);
    expect(bindVaultToStore(a.vault, { store, dirs })?.device).toBe(DEVICE);
    expect(vaultBindingStatus(a.vault, { configPath, dirs }).state).toBe("match");
    expect(vaultBindingStatus(a.vault, { configPath }).state).toBe("unbound");
    unbindVaultFromStore(store.root);
    expect(readVaultBindings(vaultBindingPath(dirs))).toHaveLength(1);
    expect(decoyFiles()).toEqual([]);
  });

  test("a partition held there and lost refuses the check", () => {
    const { a } = machine;
    recordHeldPartitions(a.externalStore, ["shared"], dirs);
    rmSync(join(a.externalStore, "shared", STORE_IDENTITY_FILE));
    expect(() => heldPartitionsChecked(a.externalStore, dirs)).toThrow(HeldPartitionLostError);
    expect(() => heldPartitionsChecked(a.externalStore)).not.toThrow();
    expect(isHeldPartitionMarked(a.externalStore, "shared")).toBe(false);
  });

  test("the store identity is bound and checked there, also after a check elsewhere", () => {
    const { a } = machine;
    const store = openStore({ root: a.externalStore, device: DEVICE, dirs });
    rmSync(storeIdentityPath(dirs), { force: true });
    assertStoreIdentityForWrite(store.root, store.storeId, DEVICE, dirs);
    expect(readStoreBindings(storeIdentityPath(dirs)).map((b) => b.root)).toEqual([store.root]);
    expect(decoyFiles()).toEqual([]);
    // The binding of the other folders is a check of its own.
    assertStoreIdentityForWrite(store.root, store.storeId, DEVICE);
    expect(readStoreBindings().map((b) => b.root)).toEqual([store.root]);
  });

  test("a store write to an open store checks the binding there", () => {
    const { a } = machine;
    const store = openStore({ root: a.externalStore, device: DEVICE, dirs });
    writeFileSync(
      storeIdentityPath(dirs),
      JSON.stringify({
        bindings: [{ root: store.root, store_id: RUN, device: DEVICE, bound_at: "" }],
      }),
    );
    let built = 0;
    const write = (): unknown =>
      storeWrite(
        () => {
          built++;
          return { stream: "events", kind: "test", body: { text: "one" } } as never;
        },
        { store, vault: null },
        dirs,
      );
    expect(write).toThrow(StoreWriteError);
    expect(built).toBe(1);
    expect(storeWriteStatusPath(dirs).startsWith(storesStateDir(dirs))).toBe(true);
    expect(decoyFiles()).toEqual([]);
  });

  test("the availability of a migration is judged there", () => {
    const { a } = machine;
    const here = migrationAvailability({
      vault: a.vault,
      configPath,
      device: DEVICE,
      dirs,
    });
    expect(here).toMatchObject({ storeExists: true, switched: true, error: null });
    expect(migrationAvailability({ vault: a.vault, configPath })).toMatchObject({
      storeExists: false,
    });
    expect(decoyFiles()).toEqual([]);
  });
});

describe("the reads of a store under the folders it was opened with", () => {
  test("an open store names the folders, an inspected one names none", () => {
    const store = openStore({ root: machine.a.externalStore, device: DEVICE, dirs });
    expect(stateDirsOf(store)).toEqual({ storesStateDir: storesStateDir(dirs) });
    expect(stateDirsOf({})).toBeUndefined();
    expect(stateDirsOf({ storeId: store.storeId, deviceStateDir: "/elsewhere/other" })).toBe(
      undefined,
    );
  });

  test("a shard seen there and gone is named there, and is unknown to other folders", () => {
    const store = openStore({ root: machine.a.externalStore, device: DEVICE, dirs });
    const own = { dirs: stateDirsOf(store) };
    const root = partitionDir(store.root, "shared");
    expect(readPartition(root, own).length).toBeGreaterThan(0);
    const before = readStreamRecords(store.root, "shared", { stream: "events" }, own);
    expect(before.unreadable).toEqual([]);
    rmSync(ownEventsShard(store.root));
    expect(
      readStreamRecords(store.root, "shared", { stream: "events" }, own).unreadable,
    ).toHaveLength(1);
    expect(decoyFiles()).toEqual([]);
    expect(readStreamRecords(store.root, "shared", { stream: "events" }).unreadable).toEqual([]);
  });

  test("a line set aside there is skipped there only", () => {
    const store = openStore({ root: machine.a.externalStore, device: DEVICE, dirs });
    const own = stateDirsOf(store);
    const line = {
      partition: "shared",
      shard: "events/dev-a/x.jsonl",
      offset: 0,
      sha256: "0".repeat(64),
      kind: "corrupt-line",
      reason: "fixture",
    } as const;
    expect(addQuarantine(store.root, line, new Date(), own)).toBe("quarantined");
    expect(existsSync(quarantineLedgerPath(store.root, dirs))).toBe(true);
    expect(existsSync(quarantineLedgerPath(store.root))).toBe(false);
    expect(releaseQuarantine(store.root, "shared", line.shard, 0, own)).toBe("released");
    expect(decoyFiles()).toEqual([]);
  });

  test("a store is made and inspected there, and a lane lock lies there", () => {
    const root = join(machine.fleet.parent, "fresh-store");
    const made = initStore({ root, dirs });
    expect(inspectStore(root, dirs)?.storeId).toBe(made.storeId);
    expect(laneLockTarget("/lane", "", dirs)).not.toBe(laneLockTarget("/lane"));
    expect(decoyFiles()).toEqual([]);
  });
});

describe("the move of the store under an explicit place", () => {
  /** The machine of the fixture, whose folders the environment does not name. */
  const place = (): RelocationPlace => ({
    dirs,
    vault: () => machine.a.vault,
    storeLocation: () => resolveConfiguredStoreRoot(configPath, machine.a.vault, dirs),
    recordedDevice: () => DEVICE,
  });

  test("moves the store owed there, binds it there, and carries late lines there", () => {
    const { a } = machine;
    const owed = pendingRelocation(place());
    expect(owed).toMatchObject({ from: a.externalStore, to: a.vaultStore });
    // The environment names a machine that owes nothing.
    expect(relocateStore({ place: migrationSite(configPath) }).kind).toBe("not-needed");

    const outcome = relocateStore({ place: place() });
    expect(outcome.kind).toBe("relocated");
    expect(readStoreBindings(storeIdentityPath(dirs)).map((b) => b.root)).toContain(a.vaultStore);
    expect(readVaultBindings(vaultBindingPath(dirs)).map((b) => b.root)).toContain(a.vaultStore);
    expect(deviceSwitchedHere({ root: a.vaultStore, partitions: new Set() }, DEVICE, dirs)).toBe(
      true,
    );

    const old = ownEventsShard(a.externalStore);
    appendFileSync(old, lateLine(old, RUN));
    expect(lateWritesPending(migrationSite(configPath))).toBe(false);
    expect(lateWritesPending(place())).toBe(true);
    expect(carryLateWrites(place())).toEqual({ carried: 1, waiting: 0 });
    expect(lateWritesPending(place())).toBe(false);
    expect(readFileSync(ownEventsShard(a.vaultStore), "utf8")).toContain(RUN);
    expect(decoyFiles()).toEqual([]);
  });

  test("a place that owes nothing moves nothing", () => {
    const { a } = machine;
    const outcome = relocateStore({
      place: {
        ...place(),
        storeLocation: () => ({ ...place().storeLocation(), relocationPending: false }),
      },
    });
    expect(outcome.kind).toBe("not-needed");
    expect(existsSync(vaultStoreRoot(a.vault))).toBe(false);
  });
});
