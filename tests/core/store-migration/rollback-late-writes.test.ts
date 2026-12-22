/**
 * What another process of the machine writes to the store while a rollback
 * runs, after the rollback read the store: it is written back into the
 * legacy tree too, or the report names it, and nothing is written twice.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { migrationDir, ROLLBACK_JOURNAL_FILE } from "../../../src/core/store-migration/journal.ts";
import type { RollbackResult } from "../../../src/core/store-migration/rollback.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { deviceSwitchedHere } from "../../../src/core/store/store-only.ts";
import { onlyInStoreWarning } from "../../../src/cli/brain/verbs/migrate-store-forms.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { makeFleet, type Fleet, type Machine } from "./fixtures/fleet.ts";
import { runMigration } from "./fixtures/migrate.ts";
import { rollback } from "./fixtures/outcome.ts";
import { treeOf } from "./fixtures/stopped-fs.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const MAIN = join(import.meta.dir, "..", "..", "..", "src", "cli", "main.ts");
const LATE_WRITER = join(import.meta.dir, "fixtures", "late-writer.ts");
const KILL_CHILD = join(import.meta.dir, "fixtures", "kill-child.ts");

let fleet: Fleet | null = null;
afterEach(() => {
  fleet?.cleanup();
  fleet = null;
});

/** A switched machine that wrote one preference edit and one note after the switch. */
function switched(): Machine {
  fleet = makeFleet(["dev-a"]);
  const a = fleet.machine("dev-a");
  a.use();
  expect(runMigration(a.vault, { settleMs: 0 }).ok).toBe(true);
  appendRecord(a.store(), {
    partition: "shared",
    stream: "events",
    kind: "preference-set",
    agent: "t",
    body: {
      authority: "human",
      preference: "pref-open",
      fields: { principle: "Open rule, edited" },
    },
  });
  o2b(a, "note", "written before the rollback");
  return a;
}

function run(argv: string[]): string {
  const child = Bun.spawnSync([process.execPath, ...argv], {
    env: { ...process.env },
    stderr: "pipe",
  });
  expect([child.exitCode, child.exitCode === 0 ? "" : child.stderr.toString()]).toEqual([0, ""]);
  return child.stdout.toString();
}

/** One command of a second process, which answers ok. */
function o2b(a: Machine, ...args: string[]): void {
  run([MAIN, "brain", ...args, "--agent", "other", "--vault", a.vault]);
}

const late = (a: Machine, form: "log" | "topic", text: string): string =>
  run([LATE_WRITER, a.storeRoot, "dev-a", form, text]);

function deadEnd(a: Machine): void {
  run([
    ...[MAIN, "brain", "dead-end", "record", "--approach", "late approach"],
    ...["--reason", "late reason", "--vault", a.vault],
  ]);
}

/** How often `text` stands in the legacy tree, the snapshots aside. */
function inTree(a: Machine, text: string): number {
  return [...treeOf(join(a.vault, "Brain"))]
    .filter(([rel]) => rel.endsWith(".jsonl") || rel.startsWith("dead-ends/"))
    .reduce((sum, [, body]) => sum + body.split(text).length - 1, 0);
}

const idsOf = (a: Machine, text: string): string[] =>
  a
    .records()
    .filter((r) => JSON.stringify(r.body).includes(text))
    .map((r) => r.id);

/** The legacy pages, without the vault's own identity, the log and what the late writer adds. */
function pages(a: Machine): Map<string, string> {
  return new Map(
    [...treeOf(join(a.vault, "Brain"))].filter(
      ([rel]) => !/^(\.|vault-id\.json|log\/|dead-ends\/)/.test(rel),
    ),
  );
}

function expectWrittenBack(a: Machine, result: RollbackResult, text: string): void {
  expect(inTree(a, text)).toBeGreaterThan(0);
  const ids = idsOf(a, text);
  expect(ids.length).toBeGreaterThan(0);
  for (const id of ids) expect(result.replayed.filter((x) => x === id)).toEqual([id]);
  expect(result.only_in_store).toEqual([]);
}

/** How many records an undisturbed rollback of {@link switched} writes back, and its pages. */
function undisturbed(): { count: number; pages: Map<string, string> } {
  const a = switched();
  const { replayed } = rollback(a.vault);
  const found = { count: replayed.length, pages: pages(a) };
  fleet!.cleanup();
  fleet = null;
  return found;
}

describe("a record another process writes while the rollback runs", () => {
  test("after the first or the last record was written back, reaches the tree once", () => {
    const plain = undisturbed();
    expect(plain.count).toBeGreaterThan(1);
    for (const at of [1, plain.count]) {
      const a = switched();
      const result = rollback(a.vault, {
        hooks: {
          afterReplayed: (n) => {
            if (n !== at) return;
            o2b(a, "note", "late note");
            deadEnd(a);
          },
        },
      });
      expectWrittenBack(a, result, "late note");
      expect(inTree(a, "late note")).toBe(1);
      expectWrittenBack(a, result, "late approach");
      expect(readdirSync(join(a.vault, "Brain", "dead-ends")).join()).toContain("late-approach");
      // What the first read judged is not written back again.
      expect(new Set(result.replayed).size).toBe(result.replayed.length);
      expect(inTree(a, "written before the rollback")).toBe(1);
      expect(pages(a)).toEqual(plain.pages);
      fleet!.cleanup();
      fleet = null;
    }
  });

  test("leaves the page of a signal forgotten and captured again where it was written", () => {
    const a = switched();
    const path = "Brain/inbox/2026-11-08-again.md";
    const capture = (principle: string): void => {
      appendRecord(a.store(), {
        partition: "shared",
        stream: "events",
        kind: "signal",
        agent: "t",
        body: {
          id: "sig-again",
          path,
          staged: false,
          frontmatter: { id: "sig-again", topic: "again", principle },
          raw: "After.",
        },
      });
    };
    capture("First rule");
    appendRecord(a.store(), {
      partition: "shared",
      stream: "events",
      kind: "signal-removed",
      agent: "t",
      body: { authority: "human", signal: "sig-again" },
    });
    capture("Second rule");
    const result = rollback(a.vault, {
      hooks: {
        afterReplayed: (n) => {
          if (n === 1) late(a, "log", "late note");
        },
      },
    });
    expectWrittenBack(a, result, "late note");
    expect(readFileSync(join(a.vault, ...path.split("/")), "utf8")).toContain("Second rule");
  });

  test("with no legacy form, is counted", () => {
    const a = switched();
    let id = "";
    const result = rollback(a.vault, {
      hooks: {
        afterReplayed: (n) => {
          if (n === 1) id = late(a, "topic", "late topic");
        },
      },
    });
    expect(id).not.toBe("");
    expect(result.no_legacy_form["topic-create"]).toBe(1);
    expect(result.no_legacy_form["device-unswitched"]).toBeUndefined();
    expect(result.only_in_store).toEqual([]);
  });

  test("after the last read, is named with the way to get it", () => {
    const a = switched();
    let id = "";
    const result = rollback(a.vault, {
      hooks: { afterLastRead: () => (id = late(a, "log", "too late")) },
    });
    expect(result.only_in_store).toEqual([{ id, kind: "log-event" }]);
    expect(inTree(a, "too late")).toBe(0);
    const told = onlyInStoreWarning(result.only_in_store).join("\n");
    expect(told).toContain(id);
    expect(told).toContain("o2b brain migrate-store");
    expect(onlyInStoreWarning([])).toEqual([]);
    expect(onlyInStoreWarning(null).join()).toContain("could not be read");
  });
});

describe("a rollback stopped in its second read", () => {
  test("a shard it cannot read is not said to leave the machine switched, and the next run ends it", () => {
    const a = switched();
    let shard = "";
    let whole = "";
    const stop = (): unknown =>
      rollback(a.vault, {
        hooks: {
          afterReplayed: (n) => {
            if (n === 1) o2b(a, "note", "late note");
          },
          afterSwitchCleared: () => {
            const dir = join(a.storeRoot, "shared", "log");
            shard = readdirSync(dir, { recursive: true })
              .map((rel) => join(dir, String(rel)))
              .find((path) => path.endsWith(".jsonl"))!;
            whole = readFileSync(shard, "utf8");
            writeFileSync(shard, whole.replace('"kind"', '"kinb"'));
          },
        },
      });
    let message = "";
    try {
      stop();
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain("cannot be read in full");
    expect(message).not.toContain("stays switched");
    expect(message).toContain("back on the legacy layout");
    expect(deviceSwitchedHere(a.store(), "dev-a")).toBe(false);
    // Run again while the shard is still cut: the same, never "nothing was restored".
    expect(() => rollback(a.vault)).toThrow(/back on the legacy layout/);
    writeFileSync(shard, whole);
    const result = rollback(a.vault);
    expectWrittenBack(a, result, "late note");
    expect(inTree(a, "late note")).toBe(1);
    expect(inTree(a, "written before the rollback")).toBe(1);
  });

  test("killed after a late record was written back, the next run writes the rest once", () => {
    const plain = undisturbed();
    for (const past of [1, 2]) {
      const a = switched();
      const child = Bun.spawnSync(
        [process.execPath, KILL_CHILD, "rollback-late", a.vault, String(plain.count + past), MAIN],
        { env: { ...process.env }, stderr: "pipe" },
      );
      expect([child.exitCode === 3, child.success]).toEqual([false, false]);
      a.use();
      const journal = join(migrationDir(a.store()), ROLLBACK_JOURNAL_FILE);
      const before = readFileSync(journal, "utf8").split("\n");
      const result = rollback(a.vault);
      expect(result.replayed.filter((id) => before.includes(id))).toEqual([]);
      expect(inTree(a, "late note one")).toBe(1);
      expect(inTree(a, "late note two")).toBe(1);
      expect(inTree(a, "written before the rollback")).toBe(1);
      expect(pages(a)).toEqual(plain.pages);
      // The rollback's own records are gone; `rollback-kept` holds the user's copies.
      const left = readdirSync(migrationDir(a.store())).filter((n) => /^rollback[^/]*\./.test(n));
      expect(left).toEqual([]);
      fleet!.cleanup();
      fleet = null;
    }
  });
});
