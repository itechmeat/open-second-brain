import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The order of a migration's steps, and what is on disk at each one. The
 * order is what makes a stop safe: the run is on record before anything is
 * copied, the backups are there before anything is imported, the import is
 * verified before anything says this machine switched, and the gate opens
 * last. A step moved past its neighbour keeps every end result of a run
 * that finishes, so only the state at the boundaries shows it.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { readMigrationGate } from "../../../src/core/migration-gate.ts";
import { SETTING_SET_KIND } from "../../../src/core/store/constants.ts";
import { DEVICE_SWITCHED_KIND, markedSwitched } from "../../../src/core/store/store-only.ts";
import { readMigrationBackup } from "../../../src/core/store-migration/backup.ts";
import { migrationDir } from "../../../src/core/store-migration/journal.ts";
import { MIGRATION_COHORT_KIND } from "../../../src/core/store/switch-facts.ts";
import { MIGRATION_DONE_KIND } from "../../../src/core/store-migration/migration-records.ts";
import { readViewWriter } from "../../helpers/view-writer.ts";
import { readVaultBindings } from "../../../src/core/vault-adapter/vault-binding.ts";
import { MIGRATION_STEP, runMigration, type MigrationHooks } from "./fixtures/migrate.ts";
import { BENCH_DEVICE, makeMigrationBench, type MigrationBench } from "./fixtures/migration-env.ts";
import { runStateOf } from "./fixtures/run-state.ts";

setDefaultTimeout(60_000);

let bench: MigrationBench;

beforeEach(() => {
  bench = makeMigrationBench("o2b-step-order-");
});

afterEach(() => {
  bench.cleanup();
});

/** What a run has left on disk at one moment. */
interface OnDisk {
  readonly gate: boolean;
  /** The phase and whether the backups are recorded, or null with no run on record. */
  readonly run: string | null;
  readonly backup: boolean;
  /** Whether any record carries the mark of an imported item. */
  readonly imported: boolean;
  readonly cohort: boolean;
  readonly done: boolean;
  readonly switched: boolean;
  readonly marker: boolean;
  readonly bound: boolean;
  readonly viewWriter: boolean;
}

const NOTHING: OnDisk = Object.freeze({
  gate: false,
  run: null,
  backup: false,
  imported: false,
  cohort: false,
  done: false,
  switched: false,
  marker: false,
  bound: false,
  viewWriter: false,
});

function onDisk(): OnDisk {
  const store = bench.store();
  const dir = migrationDir(store);
  const state = runStateOf(dir);
  const gate = readMigrationGate();
  const kinds = new Set(bench.records().map((record) => record.kind));
  const backup = readMigrationBackup(dir);
  return {
    gate: gate !== null,
    run:
      state === null ? null : `${state.phase}, ${state.backed_up ? "backed up" : "not backed up"}`,
    backup: backup?.snapshot != null && existsSync(join(backup.dir, "snapshot")),
    imported: bench.byKey().size > 0,
    cohort: kinds.has(MIGRATION_COHORT_KIND),
    done: kinds.has(MIGRATION_DONE_KIND),
    switched: kinds.has(DEVICE_SWITCHED_KIND),
    marker: markedSwitched(),
    bound: readVaultBindings().length > 0,
    viewWriter: readViewWriter(store).writer === BENCH_DEVICE,
  };
}

const BEFORE_GATE = "before the gate";
const AFTER_BACKUP = "after the backups";
const FIRST_ITEM = "first item appended";
const BEFORE_VERIFY = "before verification";
const ENDED = "ended";

/** Run the migration and note what is on disk at every boundary it names. */
function observe(): Array<[string, OnDisk]> {
  const seen: Array<[string, OnDisk]> = [];
  const note = (at: string): void => void seen.push([at, onDisk()]);
  const hooks: MigrationHooks = {
    beforeGate: () => note(BEFORE_GATE),
    afterBackup: () => note(AFTER_BACKUP),
    afterItemAppended: (count) => {
      if (count === 1) note(FIRST_ITEM);
    },
    beforeVerify: () => note(BEFORE_VERIFY),
    atStep: (step) => note(step),
  };
  expect(runMigration(bench.vault, { settleMs: 0, hooks }).ok).toBe(true);
  note(ENDED);
  return seen;
}

describe("the steps of a migration", () => {
  test("follow one order, and each one's work is on disk before the next begins", () => {
    const gated = { ...NOTHING, gate: true };
    const onRecord = { ...gated, run: "in-progress, not backed up" };
    const backedUp = { ...gated, run: "in-progress, backed up", backup: true };
    const importing = { ...backedUp, cohort: true, imported: true };
    const done = { ...importing, done: true };
    const switched = { ...done, switched: true };
    const marked = { ...switched, marker: true };
    const bound = { ...marked, bound: true };
    const claimed = { ...bound, viewWriter: true };
    expect(observe()).toEqual([
      [BEFORE_GATE, NOTHING],
      [MIGRATION_STEP.gateTaken, gated],
      [MIGRATION_STEP.gateClosed, onRecord],
      [MIGRATION_STEP.snapshotTaken, onRecord],
      [MIGRATION_STEP.backedUp, backedUp],
      [AFTER_BACKUP, backedUp],
      [FIRST_ITEM, importing],
      [BEFORE_VERIFY, importing],
      [MIGRATION_STEP.verified, importing],
      [MIGRATION_STEP.migrationDone, done],
      [MIGRATION_STEP.deviceSwitched, switched],
      [MIGRATION_STEP.switchMarker, marked],
      [MIGRATION_STEP.vaultBound, bound],
      [MIGRATION_STEP.viewWriter, claimed],
      [ENDED, { ...claimed, gate: false, run: "done, backed up" }],
    ]);
  });

  test("the operator settings are imported after the verification and before the run is recorded as done", () => {
    bench.fx.write("Brain/_brain.yaml", "schema_version: 1\nprimary_agent: claude\n");
    const settings = (): number =>
      bench.records().filter((record) => record.kind === SETTING_SET_KIND).length;
    const seen: Record<string, number> = {};
    const result = runMigration(bench.vault, {
      settleMs: 0,
      configPath: defaultConfigPath(),
      hooks: { atStep: (step) => void (seen[step] = settings()) },
    });
    expect(result.settings?.written.length).toBeGreaterThan(0);
    expect(seen[MIGRATION_STEP.verified]).toBe(0);
    expect(seen[MIGRATION_STEP.migrationDone]).toBeGreaterThan(0);
  });
});
