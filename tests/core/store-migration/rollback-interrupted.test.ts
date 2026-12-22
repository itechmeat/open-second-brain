/**
 * A rollback stopped while it restores the legacy tree: whatever the stop
 * left, the rollback run again ends with every page as it was before the
 * migration, takes no half copied page for an edit, and loses no edit made
 * between the two runs.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { writeVaultIdentity } from "../../../src/core/brain/vault-identity.ts";
import { migrationGatePath, readMigrationGate } from "../../../src/core/migration-gate.ts";
import { migrationDir, readMigrationState } from "../../../src/core/store-migration/journal.ts";
import type { RollbackResult } from "../../../src/core/store-migration/rollback.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { makeFleet, type Fleet, type Machine } from "./fixtures/fleet.ts";
import { runMigration } from "./fixtures/migrate.ts";
import { rollback } from "./fixtures/outcome.ts";
import { cutInHalf, stopFs, treeOf, type StoppedFs } from "./fixtures/stopped-fs.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const PAGE = "preferences/pref-open.md";
const LOG = "log/2026-11-01.dev-a.jsonl";

let fleet: Fleet | null = null;
let faults: StoppedFs | null = null;
afterEach(() => {
  faults?.restore();
  faults = null;
  fleet?.cleanup();
  fleet = null;
});

interface Migrated {
  readonly a: Machine;
  readonly brain: string;
  /** The legacy tree before the migration. */
  readonly before: Map<string, string>;
  /** Files the migration itself added to the tree. */
  readonly own: ReadonlyArray<string>;
}

function migrated(): Migrated {
  fleet = makeFleet(["dev-a"]);
  const a = fleet.machine("dev-a");
  a.use();
  writeVaultIdentity(a.vault);
  const brain = join(a.vault, "Brain");
  const before = treeOf(brain);
  expect(runMigration(a.vault, { settleMs: 0 }).ok).toBe(true);
  const own = [...legacyTree(brain).keys()].filter((rel) => !before.has(rel));
  return { a, brain, before, own };
}

/** The legacy tree now, without the snapshot archives. */
function legacyTree(brain: string): Map<string, string> {
  return new Map([...treeOf(brain)].filter(([rel]) => !rel.startsWith(".snapshots/")));
}

function expectRestored(m: Migrated, result: RollbackResult, edits: Record<string, string> = {}) {
  const now = legacyTree(m.brain);
  // The log row of the migration's own snapshot, written after the switch.
  for (const rel of m.own) now.delete(rel);
  for (const [rel, text] of m.before) {
    if (edits[rel] === undefined) expect([rel, now.get(rel)]).toEqual([rel, text]);
  }
  expect([...now.keys()].toSorted()).toEqual(
    [...new Set([...m.before.keys(), ...Object.keys(edits)])].toSorted(),
  );
  for (const [rel, wanted] of Object.entries(edits)) expect(now.get(rel)).toContain(wanted);
  // No legacy page came back as a record written after the switch.
  const written = new Map(m.a.records().map((r) => [r.id, r.kind]));
  const pages = result.replayed.filter((id) => written.get(id) !== "log-event");
  expect(pages.length).toBe(Object.keys(edits).length);
  expect(readMigrationGate()).toBeNull();
}

/** The gate a killed rollback leaves: its own run id, a process that is gone. */
function leaveDeadGate(m: Migrated): void {
  const read = readMigrationState(migrationDir(m.a.store()));
  if (read.kind !== "state") throw new Error("no migration state");
  writeFileSync(
    migrationGatePath(),
    JSON.stringify({
      vault: m.a.vault,
      run_id: `rollback-${read.state.run_id}`,
      since: "2026-11-08T10:00:00.000Z",
      pid: 0,
    }),
  );
}

function drop(m: Migrated, ...names: string[]): void {
  for (const name of names) rmSync(join(m.brain, name), { recursive: true, force: true });
}

const edited = (m: Migrated, rel: string): string =>
  m.before.get(rel)!.replace("Open rule", "Open rule edited between the runs");

describe("the tree a rollback of an earlier release left when it stopped", () => {
  test("every entry removed", () => {
    const m = migrated();
    drop(m, ...new Set([...m.before.keys()].map((rel) => rel.split("/")[0]!)));
    leaveDeadGate(m);
    expect([...legacyTree(m.brain).keys()]).toEqual([]);
    expectRestored(m, rollback(m.a.vault));
  });

  test("some entries missing", () => {
    const m = migrated();
    drop(m, "log", "inbox", "vault-id.json");
    expectRestored(m, rollback(m.a.vault));
  });

  for (const gate of [true, false]) {
    test(`one page half copied and later entries missing, gate ${gate ? "left" : "opened"}`, () => {
      const m = migrated();
      const records = m.a.records().length;
      drop(m, "log", "inbox");
      cutInHalf(join(m.brain, ...PAGE.split("/")));
      const half = readFileSync(join(m.brain, ...PAGE.split("/")), "utf8");
      if (gate) leaveDeadGate(m);

      const result = rollback(m.a.vault);

      expectRestored(m, result);
      // The page was never taken for an edit: only the switch back is new.
      expect(m.a.records().length).toBe(records + 1);
      // What stood there is kept and named, in case it was an edit after all.
      expect(result.legacy_tree_kept).not.toBeNull();
      expect(readFileSync(join(result.legacy_tree_kept!, ...PAGE.split("/")), "utf8")).toBe(half);
    });
  }

  test("a page of full length whose tail was never written", () => {
    const m = migrated();
    const page = join(m.brain, ...PAGE.split("/"));
    const size = readFileSync(page).length;
    cutInHalf(page);
    truncateSync(page, size);
    leaveDeadGate(m);
    expectRestored(m, rollback(m.a.vault));
  });

  test("a half copied log, and an edit of another page made since", () => {
    const m = migrated();
    drop(m, "inbox");
    cutInHalf(join(m.brain, ...LOG.split("/")));
    leaveDeadGate(m);
    m.a.write(`Brain/${PAGE}`, edited(m, PAGE));
    expectRestored(m, rollback(m.a.vault), { [PAGE]: "Open rule edited between the runs" });
  });
});

test("a page another machine shortened after the switch keeps its edit", () => {
  const m = migrated();
  const text = m.before.get("pinned.md")!;
  const shorter = text.slice(0, text.indexOf(" today."));
  m.a.write("Brain/pinned.md", shorter);
  rollback(m.a.vault);
  const now = readFileSync(join(m.brain, "pinned.md"), "utf8");
  expect(now).toContain(shorter);
  expect(now).not.toContain("today");
});

describe("a rollback stopped at each change of the restore, twice, then finished", () => {
  /** Run the rollback, stopped at change `at`; false when it had fewer changes. */
  const stopped = (m: Migrated, at: number): boolean => {
    faults = stopFs(at, [m.brain]);
    try {
      rollback(m.a.vault);
    } catch (error) {
      if (!faults.stopped()) throw error;
    }
    const was = faults.stopped();
    faults.restore();
    faults = null;
    return was;
  };

  for (const edit of [false, true]) {
    test(edit ? "an edit between the runs survives" : "nothing else changes", () => {
      let reached = 0;
      for (let at = 1; ; at += edit ? 11 : 7) {
        const m = migrated();
        if (!stopped(m, at)) break;
        reached += 1;
        const edits: Record<string, string> = {};
        const page = join(m.brain, ...PAGE.split("/"));
        if (edit) {
          mkdirSync(dirname(page), { recursive: true });
          writeFileSync(page, edited(m, PAGE));
          edits[PAGE] = "Open rule edited between the runs";
        }
        stopped(m, at + 1);
        // The second stop may already have been past the end.
        if (existsSync(migrationDir(m.a.store()))) {
          const state = readMigrationState(migrationDir(m.a.store()));
          if (state.kind === "state" && state.state.phase !== "rolled-back") {
            expectRestored(m, rollback(m.a.vault), edits);
          }
        }
        fleet!.cleanup();
        fleet = null;
      }
      expect(reached).toBeGreaterThan(1);
    });
  }
});
