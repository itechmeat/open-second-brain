/**
 * Every entry of the migration refuses a store whose identity file names a
 * format this release does not know, before it writes to the store or to
 * the vault: another machine upgraded the store, and an old release that
 * goes on would mix records of its own format into it, or put back a tree
 * without the records it cannot read. `tests/core/store/newer-format.test.ts`
 * holds the open, the append, the initialisation and the first migration.
 */
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { defaultConfigPath } from "../../../src/core/config.ts";
import { readMigrationGate } from "../../../src/core/migration-gate.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { repairLaneEntryIds } from "../../../src/core/store-migration/lane-id-repair.ts";
import { moveStoreIntoVault } from "../../../src/core/store-migration/move-into-vault.ts";
import { importLateLegacyWrites } from "../../../src/core/store-migration/transition.ts";
import { treeSnapshot } from "../../helpers/vault-digest.ts";
import { machineOnOldDefault } from "../store/fixtures/old-default-store.ts";
import { makeFleet, type Fleet, type Machine } from "./fixtures/fleet.ts";
import { MIGRATION_STEP, runMigration } from "./fixtures/migrate.ts";
import { migrateStore, removeLegacy, rollback, runAutoLegacyRemoval } from "./fixtures/outcome.ts";
import { updateStoreMigration } from "./fixtures/update-step.ts";
import { MIGRATION_HOST } from "../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

setDefaultTimeout(60_000);

const FAST = { settleMs: 0 } as const;
const REFUSAL = /format .*update Open Second Brain/;
const LATE = "---\nid: sig-late\ntopic: late\nprinciple: Late\nagent: a\n---\nRaw.\n";

let fleet: Fleet;
let a: Machine;
beforeEach(() => {
  fleet = makeFleet(["dev-a"]);
  a = fleet.machine("dev-a");
  a.use();
});
afterEach(() => fleet.cleanup());

/** Another machine upgraded the store below `root`. */
function upgrade(root: string): void {
  for (const partition of ["shared", "private"]) {
    const path = join(root, partition, "store.json");
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), format: 2 }));
  }
}

const everything = (): string[][] => [treeSnapshot(a.vault), treeSnapshot(a.storeRoot)];

function writeLate(): void {
  const path = join(a.vault, "Brain", "inbox", "2026-11-20-late.md");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, LATE);
}

test("the resume of a stopped run", () => {
  const atStep = (step: string): void => {
    if (step === MIGRATION_STEP.verified) throw new Error("stopped");
  };
  expect(() => runMigration(a.vault, { ...FAST, hooks: { atStep } })).toThrow("stopped");
  upgrade(a.storeRoot);
  const before = everything();
  expect(() => migrateStore(a.vault, { ...FAST, resume: true })).toThrow(REFUSAL);
  expect(everything()).toEqual(before);
});

/** What a switched machine can run, each with whether it reports the refusal instead of throwing. */
const ENTRIES: ReadonlyArray<[string, (store: StoreHandle) => unknown, "throws" | "reports"]> = [
  ["the command on a switched machine", () => migrateStore(a.vault, FAST), "throws"],
  ["the rollback", () => rollback(a.vault), "throws"],
  ["the removal of the legacy tree", () => removeLegacy(a.vault), "throws"],
  ["the removal by force", () => removeLegacy(a.vault, { force: true }), "throws"],
  [
    "the late import over a store opened before the upgrade",
    (store) =>
      importLateLegacyWrites(a.vault, migrationSite(), store, "t", null, {
        preferenceText: MIGRATION_HOST.preferenceText,
      }),
    "throws",
  ],
  ["the removal worker", () => runAutoLegacyRemoval(a.vault), "reports"],
  [
    "the update",
    () =>
      updateStoreMigration(a.vault, {
        configPath: defaultConfigPath(),
        skip: false,
        dryRun: false,
      }),
    "reports",
  ],
  ["the repair of lane entry ids", () => repairLaneEntryIds(a.vault, migrationSite()), "reports"],
];

for (const [name, run, form] of ENTRIES) {
  test(name, () => {
    expect(runMigration(a.vault, FAST).ok).toBe(true);
    a.use();
    const store = a.store();
    writeLate();
    upgrade(a.storeRoot);
    const before = everything();
    if (form === "throws") expect(() => run(store)).toThrow(REFUSAL);
    else run(store);
    expect(everything()).toEqual(before);
    expect(readMigrationGate()).toBeNull();
  });
}

test("the move of the store into the vault", () => {
  const machine = machineOnOldDefault();
  try {
    machine.a.use();
    upgrade(machine.a.externalStore);
    const before = [treeSnapshot(machine.a.vault), treeSnapshot(machine.a.externalStore)];
    const result = moveStoreIntoVault({ at: migrationSite() });
    expect(result.kind).toBe("refused");
    expect(JSON.stringify(result)).toMatch(REFUSAL);
    expect([treeSnapshot(machine.a.vault), treeSnapshot(machine.a.externalStore)]).toEqual(before);
  } finally {
    machine.fleet.cleanup();
  }
});
