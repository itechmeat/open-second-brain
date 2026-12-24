/**
 * Two vaults in one process, each on a machine its caller names: folders,
 * configuration, device and store of its own. Each operation of the store
 * migration works on the machine it is handed and leaves the other one byte
 * identical, while the environment of the process names the other one. The
 * recovery snapshot is the exception: where it lies is asked of the process,
 * so a run and a rollback beside a switched machine have the process name
 * their own machine, as every route composes it.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { holdMigrationGate, readMigrationGate } from "../../src/core/migration-gate.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { openStoreMigration } from "../../src/core/store-migration/index.ts";
import {
  givenMachine,
  standingHost,
  type GivenMachine,
} from "../core/store-migration/fixtures/given-machine.ts";
import {
  dropUnparseable,
  makeMigrationBench,
  type MigrationBench,
} from "../core/store-migration/fixtures/migration-env.ts";
import { UNDO_OPERATIONS } from "../helpers/store-migration-operations.ts";
import { treeSnapshot } from "../helpers/vault-digest.ts";

setDefaultTimeout(60_000);

const migration = await openStoreMigration().groups("removal", "rollback", "run");

interface Side {
  readonly bench: MigrationBench;
  readonly machine: GivenMachine;
  readonly device: string;
}

let saved: Record<string, string | undefined>;
let a: Side;
let b: Side;

function makeSide(device: string): Side {
  const bench = makeMigrationBench(`o2b-two-vaults-${device}-`);
  dropUnparseable(bench.vault);
  const machine = givenMachine(join(bench.fx.parent, "given"), bench.vault, device);
  // The snapshot module looks up the machine of the process by itself and
  // notes where its index lies: noted before the runs, so no run adds it.
  const index = join(machine.store().deviceStateDir, "index");
  mkdirSync(index, { recursive: true });
  writeFileSync(join(index, "store-root"), machine.storeRoot);
  return { bench, device, machine };
}

beforeEach(() => {
  saved = { ...process.env };
  a = makeSide("machine-a");
  b = makeSide("machine-b");
});
afterEach(() => {
  b.bench.cleanup();
  a.bench.cleanup();
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
  Object.assign(process.env, saved);
});

/** The process names `side`: its folders, its configuration, its device and its store. */
function nameInEnvironment(side: Side): void {
  Object.assign(process.env, side.machine.dirs.env, {
    OPEN_SECOND_BRAIN_CONFIG: side.machine.at.configPath,
    O2B_DEVICE_ID: side.device,
    [STORE_ROOT_ENV]: side.machine.storeRoot,
  });
}

/** The vault and the machine of `side`, every file by its name with its bytes. */
const state = (side: Side): string[][] =>
  [side.bench.vault, side.machine.root].map((path) => treeSnapshot(path));

/** Run `work` on one side while the process names `named`; `other` stays as it was. */
function alone<T>(other: Side, work: () => T, named: Side = other): T {
  nameInEnvironment(named);
  const before = state(other);
  const result = work();
  expect(state(other)).toEqual(before);
  return result;
}

const migrate = ({ bench, device, machine }: Side) =>
  migration.migrateStore(bench.vault, { at: machine.at, host: standingHost(device), settleMs: 0 });

describe("two vaults in one process", () => {
  test("are migrated in turn, and one goes back while the other stays switched", () => {
    expect(alone(b, () => migrate(a))).toMatchObject({ ok: true, device: "machine-a" });
    expect([a.machine.switched(), b.machine.switched()]).toEqual([true, false]);
    expect(alone(a, () => migrate(b), b)).toMatchObject({ ok: true, device: "machine-b" });

    alone(b, () => migration.rollback(a.bench.vault, { at: a.machine.at, ...UNDO_OPERATIONS }), a);
    expect([a.machine.switched(), b.machine.switched()]).toEqual([false, true]);

    const removed = alone(a, () =>
      migration.removeLegacy(b.bench.vault, { at: b.machine.at, ...UNDO_OPERATIONS, force: true }),
    );
    expect(removed.removed).toBe(true);
  });

  test("a gate held on one machine stops no run on the other", () => {
    holdMigrationGate(a.bench.vault, "run-of-a", null, { dirs: a.machine.dirs });
    expect(alone(a, () => migrate(b)).ok).toBe(true);
    expect(readMigrationGate(a.machine.dirs)?.run_id).toBe("run-of-a");
  });
});
