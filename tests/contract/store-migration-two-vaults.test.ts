/**
 * Two vaults, each with its own store and device state, worked on in one
 * process whose turns alternate: at every step boundary of a migration of
 * vault A, vault B takes a late import, a rollback or a removal, and the
 * other way round. Nothing one vault does shows in the other, and a third
 * vault that takes no turn stays as it was, byte for byte.
 *
 * No cache is dropped between the turns: a value kept by the process and
 * not by the vault is exactly what this would show.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { readMigrationGate } from "../../src/core/migration-gate.ts";
import { deviceSwitchedHere } from "../../src/core/store/store-only.ts";
import { migrationDir } from "../../src/core/store-migration/journal.ts";
import { readVaultBindings } from "../../src/core/vault-adapter/vault-binding.ts";
import {
  MIGRATION_STEP,
  runMigration,
  type MigrationHooks,
  type MigrationStep,
} from "../core/store-migration/fixtures/migrate.ts";
import {
  BENCH_DEVICE,
  makeMigrationBench,
  type MigrationBench,
} from "../core/store-migration/fixtures/migration-env.ts";
import { migrateStore, removeLegacy, rollback } from "../core/store-migration/fixtures/outcome.ts";
import { runStateOf } from "../core/store-migration/fixtures/run-state.ts";
import { digestVaultTree } from "../helpers/vault-digest.ts";

setDefaultTimeout(120_000);

const FAST = { settleMs: 0 } as const;
const STEPS = Object.values(MIGRATION_STEP);
/** Before anything is copied, before the switch, and between the switch and its end. */
const TURNS = [MIGRATION_STEP.gateClosed, MIGRATION_STEP.verified, MIGRATION_STEP.deviceSwitched];
const lateItem = (n: number): string => `Brain/inbox/2026-11-08-late-${n}.md`;

let a: MigrationBench;
let b: MigrationBench;
let decoy: MigrationBench;

/** Take one turn on `bench`: the process looks at its folders, then looks back. */
function on<T>(bench: MigrationBench, turn: () => T): T {
  const before = Object.keys(bench.env).map((key) => [key, process.env[key]] as const);
  Object.assign(process.env, bench.env);
  try {
    return turn();
  } finally {
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function writeLate(bench: MigrationBench, n: number): string {
  const rel = lateItem(n);
  const id = `sig-late-${n}`;
  bench.fx.write(rel, `---\nid: ${id}\ntopic: ${id}\nprinciple: Late ${n}\n---\nRaw.\n`);
  return rel;
}

const migrate = (bench: MigrationBench, hooks?: MigrationHooks): void =>
  on(bench, () => {
    const result = runMigration(bench.vault, {
      ...FAST,
      ...(hooks === undefined ? {} : { hooks }),
    });
    expect(result.ok).toBe(true);
    expect(result.device).toBe(BENCH_DEVICE);
  });

/** The imported records by item; the read notes the shards it saw in the device state. */
const items = (bench: MigrationBench): ReturnType<MigrationBench["byKey"]> =>
  on(bench, () => bench.byKey());

const switched = (bench: MigrationBench): boolean =>
  on(bench, () => deviceSwitchedHere(bench.store(), BENCH_DEVICE));

/** That `bench` migrated as it does alone: switched, bound to itself, each item once. */
function expectMigrated(bench: MigrationBench): void {
  on(bench, () => {
    expect(switched(bench)).toBe(true);
    expect(runStateOf(migrationDir(bench.store()))?.phase).toBe("done");
    expect(readMigrationGate()).toBeNull();
    expect(readVaultBindings().map((bound) => bound.vault)).toEqual([realpathSync(bench.vault)]);
    for (const [key, records] of bench.byKey()) expect([key, records.length]).toEqual([key, 1]);
  });
}

let decoyBefore: string;

beforeEach(() => {
  a = makeMigrationBench("o2b-two-a-");
  b = makeMigrationBench("o2b-two-b-");
  decoy = makeMigrationBench("o2b-two-decoy-");
  migrate(b);
  // Left switched, so its marker, binding and records are there to be taken for another's.
  migrate(decoy);
  decoyBefore = digestVaultTree(decoy.fx.parent, { mtime: true });
});

afterEach(() => {
  const after = digestVaultTree(decoy.fx.parent, { mtime: true });
  for (const bench of [decoy, b, a]) bench.cleanup();
  expect(after).toBe(decoyBefore);
});

describe("a migration of one vault", () => {
  test("and a late import of the other at every step boundary", () => {
    const met: MigrationStep[] = [];
    migrate(a, {
      atStep: (step) => {
        const rel = writeLate(b, met.length);
        met.push(step);
        const outcome = on(b, () => migrateStore(b.vault, FAST));
        expect(outcome).toMatchObject({ mode: "transition", ok: true, bound: true, imported: 1 });
        expect(items(b).get(rel)).toHaveLength(1);
        // A's gate and run are A's, whatever B just did.
        expect(on(b, readMigrationGate)).toBeNull();
        expect(on(a, readMigrationGate)?.vault).toBe(realpathSync(a.vault));
      },
    });
    expect(met).toEqual(STEPS);
    expectMigrated(a);
    expectMigrated(b);
    for (let n = 0; n < STEPS.length; n++) expect(items(a).has(lateItem(n))).toBe(false);
  });

  test.each(TURNS)("and a rollback of the other at %s", (at) => {
    const rel = writeLate(b, 0);
    migrate(a, {
      atStep: (step) => {
        if (step !== at) return;
        on(b, () => rollback(b.vault));
      },
    });
    expectMigrated(a);
    expect(switched(b)).toBe(false);
    on(b, () => {
      expect(runStateOf(migrationDir(b.store()))?.phase).toBe("rolled-back");
      expect(readVaultBindings()).toEqual([]);
      expect(readMigrationGate()).toBeNull();
    });
    // The late line was imported before the restore and written back after it.
    expect(existsSync(join(b.vault, ...rel.split("/")))).toBe(true);
    expect(items(a).has(rel)).toBe(false);
  });

  test.each(TURNS)("and a removal of the other at %s", (at) => {
    const rel = writeLate(b, 0);
    migrate(a, {
      atStep: (step) => {
        if (step !== at) return;
        const removal = on(b, () => removeLegacy(b.vault, { force: true }));
        expect(removal.removed).toBe(true);
      },
    });
    expectMigrated(a);
    expect(existsSync(join(a.vault, "Brain"))).toBe(true);
    expect(existsSync(join(b.vault, "Brain"))).toBe(false);
    expect(switched(b)).toBe(true);
    expect(items(b).get(rel)).toHaveLength(1);
    expect(items(a).has(rel)).toBe(false);
  });
});

describe("a rollback of one vault", () => {
  test("and a whole migration of the other inside it", () => {
    let turned = false;
    on(b, () =>
      rollback(b.vault, {
        hooks: {
          afterSwitchCleared: () => {
            turned = true;
            migrate(a);
          },
        },
      }),
    );
    expect(turned).toBe(true);
    expectMigrated(a);
    expect(switched(b)).toBe(false);
    // Rolled back while A migrated, B migrates again on its own.
    migrate(b);
    expectMigrated(b);
  });
});
