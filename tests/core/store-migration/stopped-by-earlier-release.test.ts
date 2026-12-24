/**
 * A migration release 2.6.4 began and did not finish is finished by this
 * one: from every step at which that release could be stopped, on the
 * bytes it left (`fixtures/stopped-release.ts`). Before the switch the
 * operator resumes the run; after it, the next command finishes the
 * switch. Either way every item is in the store once, the run keeps its
 * id and its backup, and the gate is open.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { resetFreezeMarkerCache } from "../../../src/core/store/freeze-gate.ts";
import { resetVaultIdentityPins } from "../../../src/core/brain/vault-identity.ts";
import { readMigrationGate } from "../../../src/core/migration-gate.ts";
import { forgetMachineStateCache } from "../../../src/core/state/machine-state.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import { DEVICE_SWITCHED_KIND, deviceSwitchedHere } from "../../../src/core/store/store-only.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { readMigrationBackup } from "../../../src/core/store-migration/backup.ts";
import { migrationDir } from "../../../src/core/store-migration/journal.ts";
import { migratedMark } from "../../../src/core/store/lane-records.ts";
import { MIGRATION_COHORT_KIND } from "../../../src/core/store/switch-facts.ts";
import { MIGRATION_DONE_KIND } from "../../../src/core/store-migration/migration-records.ts";
import { readVaultBindings } from "../../../src/core/vault-adapter/vault-binding.ts";
import { MIGRATION_STEP } from "./fixtures/migrate.ts";
import { migrateStore } from "./fixtures/outcome.ts";
import { runStateOf } from "./fixtures/run-state.ts";
import {
  BEFORE_ITS_JOURNAL_ROW,
  STOPPED_DEVICE,
  STOPPED_VAULT_FILES,
  STOPPED_VAULT_ITEMS,
  stoppedEnvironment,
  stopsOf,
  unpackStop,
} from "./fixtures/stopped-release.ts";

setDefaultTimeout(60_000);

const RELEASE = "2.6.4";
const FAST = { settleMs: 0 } as const;

/** The stops, by what the release had recorded when it was stopped. */
const BEFORE_THE_RUN = [MIGRATION_STEP.gateTaken];
const BEFORE_THE_BACKUP = [MIGRATION_STEP.gateClosed];
const BEFORE_THE_SWITCH = [
  MIGRATION_STEP.backedUp,
  BEFORE_ITS_JOURNAL_ROW,
  MIGRATION_STEP.verified,
  MIGRATION_STEP.migrationDone,
];
const AFTER_THE_SWITCH = [
  MIGRATION_STEP.deviceSwitched,
  MIGRATION_STEP.switchMarker,
  MIGRATION_STEP.vaultBound,
  MIGRATION_STEP.viewWriter,
];

let root: string;
let saved: Map<string, string | undefined>;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "o2b-stopped-release-")));
  const env = stoppedEnvironment(root);
  saved = new Map(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  forget();
});

afterEach(() => {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  forget();
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function forget(): void {
  resetFreezeMarkerCache();
  resetVaultIdentityPins();
  forgetMachineStateCache();
}

const store = () => openStore({ root: join(root, "store"), device: STOPPED_DEVICE });

const records = () =>
  ["shared", "private"].flatMap((partition) =>
    readPartition(join(root, "store", partition)).flatMap((shard) => shard.all),
  );

/** How often each item of the vault is in the store; the run's own log row is left out. */
function itemCounts(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const record of records()) {
    const key = migratedMark(record)?.key;
    if (key !== undefined && STOPPED_VAULT_ITEMS.includes(key)) out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

const ONCE_EACH = Object.fromEntries(STOPPED_VAULT_ITEMS.map((key) => [key, 1]));

/** That the machine is migrated, whole and once, and its legacy files are untouched. */
function expectFinished(vault: string): void {
  const handle = store();
  expect(itemCounts()).toEqual(ONCE_EACH);
  const kinds = records().map((record) => record.kind);
  for (const kind of [MIGRATION_COHORT_KIND, MIGRATION_DONE_KIND, DEVICE_SWITCHED_KIND]) {
    expect([kind, kinds.filter((k) => k === kind).length]).toEqual([kind, 1]);
  }
  expect(deviceSwitchedHere(handle, STOPPED_DEVICE)).toBe(true);
  expect(runStateOf(migrationDir(handle))?.phase).toBe("done");
  expect(readMigrationGate()).toBeNull();
  expect(readVaultBindings().map((bound) => bound.vault)).toEqual([vault]);
  for (const [rel, text] of Object.entries(STOPPED_VAULT_FILES)) {
    expect([rel, readFileSync(join(vault, ...rel.split("/")), "utf8")]).toEqual([rel, text]);
  }
}

describe("a migration release 2.6.4 was stopped in", () => {
  test("the fixture holds every step of the run, each with the gate closed", () => {
    expect(stopsOf(RELEASE).toSorted()).toEqual(
      [
        ...BEFORE_THE_RUN,
        ...BEFORE_THE_BACKUP,
        ...BEFORE_THE_SWITCH,
        ...AFTER_THE_SWITCH,
      ].toSorted(),
    );
    unpackStop(RELEASE, MIGRATION_STEP.gateTaken, root);
    expect(readMigrationGate()?.run_id).toMatch(/^migrate-/);
  });

  test.each(BEFORE_THE_RUN)("at %s, with no run on record, starts one", (stop) => {
    const vault = unpackStop(RELEASE, stop, root);
    expect(runStateOf(migrationDir(store()))).toBeNull();
    expect(migrateStore(vault, FAST)).toMatchObject({ mode: "migration", ok: true });
    expectFinished(vault);
  });

  test.each([...BEFORE_THE_BACKUP, ...BEFORE_THE_SWITCH])("at %s is resumed", (stop) => {
    const vault = unpackStop(RELEASE, stop, root);
    const dir = migrationDir(store());
    const run = runStateOf(dir)!;
    const backup = readMigrationBackup(dir);
    expect(run.phase).toBe("in-progress");
    expect(run.backed_up).toBe(!BEFORE_THE_BACKUP.some((at) => at === stop));
    expect(() => migrateStore(vault, FAST)).toThrow(/interrupted migration .* is waiting/);

    const outcome = migrateStore(vault, { ...FAST, resume: true });
    expect(outcome).toMatchObject({ mode: "migration", ok: true, run_id: run.run_id });
    expectFinished(vault);
    // The release noted no hash of its snapshot, so nothing shows that the
    // copy is whole. The device has not switched: the backup is taken again,
    // of the same files of the same vault.
    if (backup !== null) {
      expect(backup.snapshot_sha256).toBeUndefined();
      expect(readMigrationBackup(dir)).toEqual({
        ...backup,
        snapshot: expect.any(String),
        snapshot_sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      });
    }
  });

  test.each(AFTER_THE_SWITCH)("at %s has its switch finished", (stop) => {
    const vault = unpackStop(RELEASE, stop, root);
    const dir = migrationDir(store());
    const run = runStateOf(dir)!;
    const backup = readMigrationBackup(dir);
    expect(run.phase).toBe("in-progress");
    expect(backup).not.toBeNull();
    expect(migrateStore(vault, FAST)).toMatchObject({ mode: "transition", ok: true, bound: true });
    expect(runStateOf(dir)?.run_id).toBe(run.run_id);
    expect(readMigrationBackup(dir)).toEqual(backup);
    expectFinished(vault);
  });
});
