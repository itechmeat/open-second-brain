import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Two properties of `state.json`, the file every later run decides from:
 *
 *  - a phase this release does not know is never a finished run. The
 *    automatic path takes the file as unreadable and does nothing; the
 *    operator's command starts anew, with a run and a backup of its own;
 *  - the file is replaced whole. A write that fails before the new file is
 *    in place leaves the earlier state readable, so the next run still
 *    finds the run it must resume.
 */
import * as fs from "node:fs";
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { join } from "node:path";

import { readMigrationGate } from "../../../src/core/migration-gate.ts";
import { forgetMachineStateCache } from "../../../src/core/state/machine-state.ts";
import { deviceSwitchedHere } from "../../../src/core/store/store-only.ts";
import { readMigrationBackup } from "../../../src/core/store-migration/backup.ts";
import { gatherGate } from "../../../src/core/store-migration/gate-state.ts";
import {
  MIGRATION_STATE_FILE,
  migrationDir,
  readMigrationState,
  writeMigrationState,
} from "../../../src/core/store-migration/journal.ts";
import { runAutoStoreMigration } from "./fixtures/auto-worker.ts";
import { MIGRATION_STEP, runMigration } from "./fixtures/migrate.ts";
import {
  BENCH_DEVICE,
  dropUnparseable,
  makeMigrationBench,
  type MigrationBench,
} from "./fixtures/migration-env.ts";
import { migrateStore } from "./fixtures/outcome.ts";
import { runStateOf } from "./fixtures/run-state.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

setDefaultTimeout(60_000);

const AUTO_ENV = "OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION";
const FAST = { settleMs: 0 } as const;
const FOREIGN_RUN = "migrate-20270101T000000000Z";
let savedAuto: string | undefined;
let bench: MigrationBench;
let dir: string;

beforeEach(() => {
  savedAuto = process.env[AUTO_ENV];
  process.env[AUTO_ENV] = "true";
  bench = makeMigrationBench("o2b-run-state-durability-");
  dropUnparseable(bench.vault);
  forgetMachineStateCache();
  dir = migrationDir(bench.store());
});

afterEach(() => {
  bench.cleanup();
  if (savedAuto === undefined) delete process.env[AUTO_ENV];
  else process.env[AUTO_ENV] = savedAuto;
});

/** The run state a later release left, in a phase this release has no name for. */
function plantUnknownPhase(): string {
  const at = "2027-01-01T00:00:00.000Z";
  const text = `${JSON.stringify(
    {
      run_id: FOREIGN_RUN,
      phase: "finished-in-part",
      started_at: at,
      updated_at: at,
      backed_up: true,
    },
    null,
    2,
  )}\n`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(join(dir, MIGRATION_STATE_FILE), text);
  return text;
}

describe("a run state with a phase this release does not know", () => {
  test("is an unreadable run to the automatic path, which changes nothing", () => {
    const planted = plantUnknownPhase();
    const gate = gatherGate({
      at: migrationSite(),
      vault: bench.vault,
      asker: "worker",
      now: new Date(),
    });
    expect(gate.state.run).toEqual({ phase: "unreadable" });
    expect(gate.decision).toEqual({ act: "none", why: "run-unreadable" });

    const before = bench.records().length;
    runAutoStoreMigration(bench.vault, { ...FAST, configPath: defaultConfigPath() });
    expect(bench.records()).toHaveLength(before);
    expect(deviceSwitchedHere(bench.store(), BENCH_DEVICE)).toBe(false);
    expect(readMigrationBackup(dir)).toBeNull();
    expect(readMigrationGate()).toBeNull();
    expect(fs.readFileSync(join(dir, MIGRATION_STATE_FILE), "utf8")).toBe(planted);
  });

  test.each([false, true])(
    "is no finished run to the command, which starts anew with its own backup (resume: %p)",
    (resume) => {
      plantUnknownPhase();
      const outcome = migrateStore(bench.vault, { ...FAST, resume });
      if (outcome.mode !== "migration") throw new Error(`mode ${outcome.mode}`);
      expect(outcome.ok).toBe(true);
      expect(outcome.run_id).not.toBe(FOREIGN_RUN);
      // Its `backed_up` is not believed: this run took a backup itself.
      expect(outcome.backup?.snapshot).toMatch(/^store-migration-/);
      expect(readMigrationBackup(dir)?.snapshot).toBe(outcome.backup!.snapshot);
      expect(runStateOf(dir)).toMatchObject({ run_id: outcome.run_id, phase: "done" });
    },
  );
});

/** Every replacement of `state.json` fails before it is in place while `fails()` holds. */
function failStateReplacement(fails: () => boolean) {
  const real = fs.renameSync;
  const target = join(dir, MIGRATION_STATE_FILE);
  return spyOn(fs, "renameSync").mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
    if (String(to) === target && fails()) {
      throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    }
    real(from, to);
  }) as typeof fs.renameSync);
}

describe("a write of the run state that fails", () => {
  test("leaves the earlier state, byte for byte", () => {
    const at = "2026-11-19T00:00:00.000Z";
    const state = {
      run_id: "migrate-20261119T000000000Z",
      phase: "in-progress",
      started_at: at,
      updated_at: at,
      backed_up: false,
    } as const;
    writeMigrationState(dir, state);
    const before = fs.readFileSync(join(dir, MIGRATION_STATE_FILE), "utf8");
    const spy = failStateReplacement(() => true);
    try {
      expect(() => writeMigrationState(dir, { ...state, phase: "done" })).toThrow("ENOSPC");
    } finally {
      spy.mockRestore();
    }
    expect(fs.readFileSync(join(dir, MIGRATION_STATE_FILE), "utf8")).toBe(before);
    expect(readMigrationState(dir)).toEqual({ kind: "state", state });
  });

  test("at the last step leaves a run that is not finished, and the next command finishes it", () => {
    let last = false;
    const spy = failStateReplacement(() => last);
    try {
      expect(() =>
        runMigration(bench.vault, {
          ...FAST,
          hooks: { atStep: (step) => void (last = step === MIGRATION_STEP.viewWriter) },
        }),
      ).toThrow("ENOSPC");
    } finally {
      spy.mockRestore();
    }
    const stopped = runStateOf(dir);
    expect(stopped).toMatchObject({ phase: "in-progress", backed_up: true });

    const outcome = migrateStore(bench.vault, FAST);
    expect(outcome.ok).toBe(true);
    expect(runStateOf(dir)).toMatchObject({ run_id: stopped!.run_id, phase: "done" });
    expect(readMigrationGate()).toBeNull();
    for (const [key, records] of bench.byKey()) expect([key, records.length]).toEqual([key, 1]);
  });
});

test("a run killed after its snapshot, before anything records it, takes a new one", () => {
  const child = Bun.spawnSync(
    [
      process.execPath,
      join(import.meta.dir, "fixtures", "kill-child.ts"),
      "migrate-step",
      bench.vault,
      MIGRATION_STEP.snapshotTaken,
    ],
    { env: { ...process.env } },
  );
  // Windows reports no signal for a killed child, so the signal is asserted where it exists.
  expect(child.success, child.stderr.toString()).toBe(false);
  if (!IS_WINDOWS) expect(child.signalCode, child.stderr.toString()).toBe("SIGKILL");
  const killed = runStateOf(dir);
  expect(killed).toMatchObject({ phase: "in-progress", backed_up: false });
  expect(readMigrationBackup(dir)).toBeNull();
  const copies = (): string[] => fs.readdirSync(join(dir, "backup", "snapshot")).toSorted();
  const [orphan] = copies();
  expect(orphan).toBeString();

  const outcome = migrateStore(bench.vault, { ...FAST, resume: true });
  if (outcome.mode !== "migration") throw new Error(`mode ${outcome.mode}`);
  expect(outcome).toMatchObject({ ok: true, run_id: killed!.run_id });
  const taken = readMigrationBackup(dir)!.snapshot!;
  expect(orphan).not.toContain(taken);
  expect(copies().some((name) => name.includes(taken))).toBe(true);
  for (const [key, records] of bench.byKey()) expect([key, records.length]).toEqual([key, 1]);
});
