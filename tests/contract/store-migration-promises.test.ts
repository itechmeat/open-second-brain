/**
 * The seven promises of the contract page
 * `docs/modules/core/store-migration.md`, one part each, through the door of
 * `core/store-migration` and the operations its callers hand over. The
 * independence of two vaults in one process has a file of its own,
 * `store-migration-two-vaults.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { appendRecord } from "../../src/core/store/appender.ts";
import { holdMigrationGate, readMigrationGate } from "../../src/core/migration-gate.ts";
import { MissingOperationError } from "../../src/core/paths/index.ts";
import {
  openStoreMigration,
  type RemovalOperations,
  type StoreMigrationHost,
} from "../../src/core/store-migration/index.ts";
import {
  dropUnparseable,
  makeMigrationBench,
  type MigrationBench,
} from "../core/store-migration/fixtures/migration-env.ts";
import { treeOf } from "../core/store-migration/fixtures/stopped-fs.ts";
import { readOwnStartIdentity } from "../helpers/own-start-identity.ts";
import { MIGRATION_HOST, UNDO_OPERATIONS } from "../helpers/store-migration-operations.ts";
import { migrationSite } from "../helpers/store-migration-site.ts";
import { digestVaultTree } from "../helpers/vault-digest.ts";

setDefaultTimeout(60_000);

const migration = await openStoreMigration().groups(
  "gate",
  "removal",
  "rollback",
  "run",
  "transition",
);

let bench: MigrationBench;
beforeEach(() => {
  readOwnStartIdentity();
  bench = makeMigrationBench("o2b-migration-promises-");
});
afterEach(() => bench.cleanup());

type RunOptions = Parameters<typeof migration.migrateStore>[1];

const migrate = (options: Partial<RunOptions> = {}, of: MigrationBench = bench) =>
  migration.migrateStore(of.vault, {
    at: migrationSite(),
    host: MIGRATION_HOST,
    settleMs: 0,
    ...options,
  });

const rollback = () => migration.rollback(bench.vault, { at: migrationSite(), ...UNDO_OPERATIONS });

const remove = () =>
  migration.removeLegacy(bench.vault, { at: migrationSite(), ...UNDO_OPERATIONS, force: true });

/** Where a run keeps its records and its backups. */
const migrationFolder = (): string => join(bench.store().deviceStateDir, "migration");

/** How many records each legacy item has in the store. */
const counts = (of: MigrationBench = bench): Array<readonly [string, number]> =>
  [...of.byKey()].map(([key, records]) => [key, records.length] as const).toSorted();

/** Every file of the legacy tree, by path, with its bytes. */
const legacyTree = (): Map<string, string> => treeOf(join(bench.vault, "Brain"));

/** The files of `before` that are gone from `after` or hold other bytes there. */
const changed = (before: Map<string, string>, after: Map<string, string>): string[] =>
  [...before].filter(([path, bytes]) => after.get(path) !== bytes).map(([path]) => path);

function writeSignal(id: string): string {
  const path = join(bench.vault, "Brain", "inbox", `2026-11-07-${id}.md`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `---\nid: ${id}\ntopic: ${id}\nprinciple: ${id}\n---\n`);
  return path;
}

describe("the promises of the store migration", () => {
  test("1: one run per machine works under the gate, and a second one is refused before it writes", () => {
    holdMigrationGate(bench.vault, "other-run");
    const before = treeOf(bench.fx.parent);
    expect(() => migrate()).toThrow(migration.MigrationGateBusyError);
    expect(treeOf(bench.fx.parent)).toEqual(before);
    expect(readMigrationGate()?.run_id).toBe("other-run");
  });

  test("1: the rollback and the removal keep to the gate as well", () => {
    expect(migrate().ok).toBe(true);
    holdMigrationGate(bench.vault, "other-run");
    const before = digestVaultTree(bench.vault, { mtime: true });
    expect(rollback).toThrow(migration.MigrationGateBusyError);
    expect(remove).toThrow(migration.MigrationGateBusyError);
    expect(digestVaultTree(bench.vault, { mtime: true })).toBe(before);
  });

  test("2: a run stopped half way and continued holds each item once, as an unbroken run does", () => {
    let seen = 0;
    expect(() =>
      migrate({
        hooks: {
          afterShardAppended: () => {
            seen += 1;
            if (seen === 2) throw new Error("stopped by the test");
          },
        },
      }),
    ).toThrow("stopped by the test");
    const partial = bench.byKey().size;
    expect(partial).toBeGreaterThan(0);
    expect(migrate({ resume: true }).ok).toBe(true);
    const once = counts();
    expect(once.length).toBeGreaterThan(partial);
    expect(migrate()).toMatchObject({ ok: true, imported: 0 });
    expect(counts()).toEqual(once);
    expect(once.filter(([, records]) => records !== 1)).toEqual([]);
  });

  test("3: the backups stand, verified, before the first item is imported", () => {
    const seen: Array<number | boolean> = [];
    const secret = readFileSync(join(bench.vault, ".open-second-brain", "secrets", "keyfile"));
    const outcome = migrate({
      hooks: {
        afterBackup: () => {
          const copy = join(
            migrationFolder(),
            "backup",
            "files",
            ".open-second-brain",
            "secrets",
            "keyfile",
          );
          seen.push(bench.byKey().size, existsSync(copy) && readFileSync(copy).equals(secret));
        },
      },
    });
    expect(outcome.ok).toBe(true);
    expect(seen).toEqual([0, true]);
  });

  test("3: a backup that cannot be made stops the run before anything is imported", () => {
    const dir = migrationFolder();
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "backup"), "a file where the backup folder goes");
    const before = legacyTree();
    expect(() => migrate()).toThrow("backup");
    expect(bench.byKey().size).toBe(0);
    expect(changed(before, legacyTree())).toEqual([]);
  });

  test("4: the removal keeps every file that is no rebuildable view, byte for byte, outside the vault", () => {
    expect(migrate().ok).toBe(true);
    writeSignal("late");
    const before = legacyTree();
    const removed = remove();
    if (!removed.removed) throw new Error(`not removed: ${removed.reason}`);
    expect(existsSync(join(bench.vault, "Brain"))).toBe(false);
    const archived = treeOf(join(removed.archive, "Brain"));
    const missing = changed(before, archived);
    expect(missing.map((path) => `Brain/${path}`).toSorted()).toEqual(
      removed.skipped.filter((path) => path.startsWith("Brain/")).toSorted(),
    );
    // Only what the brain renders by itself is let go: here the pages of the log.
    expect(missing.filter((path) => !/^log\/[^/]+\.md$/.test(path))).toEqual([]);
    // The late page is in the store as well as in the archive.
    expect(counts().filter(([key]) => key.includes("late"))).toHaveLength(1);
  });

  test("5: what is written to the old layout after the switch arrives once", () => {
    expect(migrate().ok).toBe(true);
    const before = counts();
    writeSignal("late");
    expect(migrate()).toMatchObject({ mode: "transition", imported: 1 });
    expect(migrate()).toMatchObject({ mode: "transition", imported: 0 });
    const transition = migration.runAutoTransition({
      at: migrationSite(),
      preferenceText: MIGRATION_HOST.preferenceText,
      store: bench.store(),
      vault: bench.vault,
      agent: "t",
      vaultId: null,
      trigger: "dream",
    });
    expect(transition).not.toMatchObject({ imported: 1 });
    expect(counts()).toHaveLength(before.length + 1);
    expect(counts().filter(([, records]) => records !== 1)).toEqual([]);
  });

  test("6: a rollback gives the legacy tree back with what was written since, once", () => {
    const before = legacyTree();
    expect(migrate().ok).toBe(true);
    const at = Date.now() + 60_000;
    appendRecord(
      bench.store(),
      {
        partition: "shared",
        stream: "events",
        kind: "signal",
        agent: "t",
        body: {
          id: "sig-after",
          path: "Brain/inbox/2026-11-08-after.md",
          staged: false,
          frontmatter: { id: "sig-after", topic: "after", principle: "Written after the switch" },
          raw: "After.",
        },
      },
      { now: () => at },
    );
    // A page no record holds, lost since the switch, comes back with the rest.
    unlinkSync(join(bench.vault, "Brain", "log", "2026-11-01.dev-a.md"));
    rollback();
    const after = legacyTree();
    expect(changed(before, after)).toEqual([]);
    const since = [...after].filter(([, bytes]) => bytes.includes("sig-after"));
    expect(since.map(([path]) => path)).toEqual(["inbox/2026-11-08-after.md"]);
    expect(rollback).toThrow(migration.RollbackRefusedError);
    expect(legacyTree()).toEqual(after);
  });

  test("7: a missing operation is refused by its name before anything is written", () => {
    dropUnparseable(bench.vault);
    const before = digestVaultTree(bench.fx.parent, { mtime: true });
    const { claimDreamOwner: _claim, ...host } = MIGRATION_HOST;
    expect(() => migrate({ host: host as StoreMigrationHost })).toThrow(MissingOperationError);
    expect(() => migrate({ host: host as StoreMigrationHost })).toThrow("claimDreamOwner");
    const { readProceduralState: _read, ...operations } = UNDO_OPERATIONS;
    expect(() =>
      migration.removeLegacy(bench.vault, {
        at: migrationSite(),
        ...(operations as unknown as RemovalOperations),
      }),
    ).toThrow("readProceduralState");
    expect(digestVaultTree(bench.fx.parent, { mtime: true })).toBe(before);
  });
});
