/**
 * The conformance suite of the content repairs: every registered rule,
 * driven through its golden fixture (`fixtures/<rule id>.ts`), holds:
 *
 *  1. it finds exactly the fixture's targets;
 *  2. running twice appends nothing new;
 *  3. two clones repaired separately and synced in either direction fold
 *     to the same state, with one repair per target, and a run after the
 *     sync writes nothing;
 *  4. old-shape records an older machine appends afterwards are repaired,
 *     and nothing repaired before is touched again;
 *  5. a violating record that carries the owner's authority is left as it
 *     is;
 *  6. no tombstone is ever emitted;
 *  7. the owner's undo restores the folded state, and a later run does
 *     not apply the rule there again;
 *  8. a dry run writes no byte and names the same targets as a run;
 *  9. nothing private reaches a shared shard: a private target's repair
 *     lands in `private`, and a shared record names no private record;
 * 10. what a rule emits is read without error by the folds a reader that
 *     does not know it uses, and never applied by them.
 *
 * A device-local rule is held to 1, 2, 6, 8 and its own move-aside check.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { foldPreferences } from "../../../src/core/store/fold-preferences.ts";
import { foldSettings } from "../../../src/core/store/fold-settings.ts";
import { recordAuthority } from "../../../src/core/store/fold.ts";
import { prepareRecords } from "../../../src/core/store-engine/index.ts";
import { foldLaneEntries } from "../../../src/core/store/lane-records.ts";
import { REPAIR_RECORD_KINDS } from "../../../src/core/repairs/records.ts";
import { repairOf } from "../../../src/core/store/repair-records.ts";
import { REPAIR_RULES } from "../../../src/core/repairs/registry.ts";
import { runRepairs, TOMBSTONE_KINDS } from "../../../src/core/repairs/runner.ts";
import { undoRepairs } from "../../../src/core/repairs/undo.ts";
import type { RepairRule } from "../../../src/core/repairs/types.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import {
  allRecords,
  cloneStore,
  newStore,
  observed,
  records,
  repairRecords,
  repairsOn,
  syncInto,
  tempRoot,
  treeBytes,
  type TempRoot,
} from "./helpers.ts";
import type { RepairFixture } from "./fixtures/types.ts";

const FIXTURES: Record<string, RepairFixture> = {
  "leaked-test-samples": (await import("./fixtures/leaked-test-samples.ts")).fixture,
  "rules-without-subject": (await import("./fixtures/rules-without-subject.ts")).fixture,
  "rule-subjects-follow-rules": (await import("./fixtures/rule-subjects-follow-rules.ts")).fixture,
  "rule-states-follow-rules": (await import("./fixtures/rule-states-follow-rules.ts")).fixture,
  "obsolete-local-files": (await import("./fixtures/obsolete-local-files.ts")).fixture,
  "topics-by-project": (await import("./fixtures/topics-by-project.ts")).fixture,
};

let root: TempRoot;
let restore: () => void;

beforeEach(() => {
  root = tempRoot();
  restore = repairsOn();
});

afterEach(() => {
  restore();
  root.cleanup();
});

/** One pass of `rule` alone. */
function run(store: StoreHandle, rule: RepairRule, dryRun = false) {
  const report = runRepairs({ store, rules: [rule], dryRun, budgetMs: 60_000 });
  const result = report.results.find((r) => r.rule === rule.id)!;
  expect(result.error).toBeUndefined();
  return { report, result };
}

function lineCount(store: StoreHandle): number {
  return allRecords(store).length;
}

test("every registered rule has a golden fixture", () => {
  for (const rule of REPAIR_RULES) expect(FIXTURES[rule.id]?.rule).toBe(rule.id);
});

for (const rule of REPAIR_RULES) {
  const fixture = FIXTURES[rule.id]!;
  const local = rule.scope === "device-local";

  describe(`repair rule ${rule.id}`, () => {
    test("finds exactly the fixture's targets, and a second run appends nothing", () => {
      const store = newStore(root.dir, "a", "machine-a");
      const targets = fixture.seed(store);
      const first = run(store, rule).result;
      expect([...first.targets].toSorted()).toEqual([...targets].toSorted());
      const lines = lineCount(store);
      const second = run(store, rule).result;
      expect(second.wrote).toBe(0);
      expect(second.moved).toBe(0);
      expect(lineCount(store)).toBe(lines);
    });

    test("a dry run writes no byte and names the same targets as a run", () => {
      const store = newStore(root.dir, "a", "machine-a");
      fixture.seed(store);
      const storeBefore = treeBytes(store.root);
      const localBefore = treeBytes(store.deviceStateDir);
      const dry = run(store, rule, true).result;
      expect(treeBytes(store.root)).toEqual(storeBefore);
      expect(treeBytes(store.deviceStateDir)).toEqual(localBefore);
      const real = run(store, rule).result;
      expect([...dry.targets].toSorted()).toEqual([...real.targets].toSorted());
      expect(dry.wrote).toBe(real.wrote);
      expect(dry.moved).toBe(real.moved);
    });

    test("never emits a tombstone, and writes only what it declared", () => {
      const store = newStore(root.dir, "a", "machine-a");
      fixture.seed(store);
      run(store, rule);
      for (const r of repairRecords(store)) {
        expect(TOMBSTONE_KINDS.has(r.kind)).toBe(false);
        expect(rule.writes.kinds).toContain(r.kind);
        expect(repairOf(r)?.rule).toBe(rule.id);
        expect(r.body["authority"]).not.toBe("human");
      }
    });

    if (local) {
      test("moves the file aside instead of deleting it", () => {
        const store = newStore(root.dir, "a", "machine-a");
        const targets = fixture.seed(store);
        run(store, rule);
        for (const t of targets) {
          const rel = t.slice("local:".length);
          expect(existsSync(join(store.deviceStateDir, rel))).toBe(false);
          const day = new Date().toISOString().slice(0, 10);
          expect(existsSync(join(store.deviceStateDir, "repairs", "attic", day, rel))).toBe(true);
        }
      });
      return;
    }

    test("two clones repaired apart and synced either way fold alike, one repair per target", () => {
      const a = newStore(root.dir, "a", "machine-a");
      const targets = fixture.seed(a);
      const b = cloneStore(a, root.dir, "b", "machine-b");
      run(a, rule);
      run(b, rule);
      syncInto(b, a);
      syncInto(a, b);
      expect(observed(a)).toBe(observed(b));
      // One repair per target in the fold: records of one target share their key.
      const keys = new Map<string, Set<string>>();
      for (const r of repairRecords(a)) {
        const p = repairOf(r)!;
        const set = keys.get(p.key) ?? new Set<string>();
        set.add(String((r.body["repair"] as Record<string, unknown>)["target"]));
        keys.set(p.key, set);
      }
      for (const set of keys.values()) expect(set.size).toBe(1);
      expect(keys.size).toBeLessThanOrEqual(targets.length);
      const lines = lineCount(a);
      expect(run(a, rule).result.wrote).toBe(0);
      expect(lineCount(a)).toBe(lines);
    });

    test("an older machine's late records are repaired, and nothing repaired before is touched", () => {
      if (fixture.olderMachine === undefined) return;
      const store = newStore(root.dir, "a", "machine-a");
      fixture.seed(store);
      run(store, rule);
      const before = new Set(repairRecords(store).map((r) => r.id));
      const fresh = fixture.olderMachine(store);
      const again = run(store, rule).result;
      const pendingFirst = new Set(again.work.map((w) => w.target));
      // Every new target is found; old targets come back only as work left for agents.
      for (const t of fresh) expect(again.targets).toContain(t);
      for (const t of again.targets) expect(fresh.includes(t) || pendingFirst.has(t)).toBe(true);
      const added = repairRecords(store).filter((r) => !before.has(r.id));
      for (const r of added) {
        expect(fresh).toContain(String((r.body["repair"] as Record<string, unknown>)["target"]));
      }
    });

    test("a violating record of the owner's authority is left as it is", () => {
      if (fixture.ownerHeld === undefined) return;
      const store = newStore(root.dir, "a", "machine-a");
      fixture.seed(store);
      const target = fixture.ownerHeld(store);
      run(store, rule);
      const touched = repairRecords(store).map((r) =>
        String((r.body["repair"] as Record<string, unknown>)["target"]),
      );
      expect(touched).not.toContain(target);
    });

    test("the owner's undo restores the folded state, and a later run leaves it", () => {
      const store = newStore(root.dir, "a", "machine-a");
      fixture.seed(store);
      const before = observed(store);
      const { report } = run(store, rule);
      if (report.results[0]!.wrote === 0) return;
      expect(observed(store)).not.toBe(before);
      const undone = undoRepairs(store, { run: report.runId }, { agent: "owner" });
      expect(undone.wrote).toBeGreaterThan(0);
      for (const r of records(store, "shared").concat(records(store, "private"))) {
        if (r.kind === "repair-undo") expect(r.body["authority"]).toBe("human");
      }
      expect(observed(store)).toBe(before);
      const lines = lineCount(store);
      expect(run(store, rule).result.wrote).toBe(0);
      expect(lineCount(store)).toBe(lines);
      expect(observed(store)).toBe(before);
    });

    test("nothing private reaches a shared shard", () => {
      const store = newStore(root.dir, "a", "machine-a");
      fixture.seed(store);
      const privateIds = new Set(
        [
          ...records(store, "private"),
          ...records(store, "private", "log"),
          ...records(store, "private", "topics"),
        ].map((r) => r.id),
      );
      const { result } = run(store, rule);
      const shared = records(store, "shared").concat(
        records(store, "shared", "settings"),
        records(store, "shared", "topics"),
      );
      const privateRepairs = records(store, "private")
        .concat(records(store, "private", "topics"))
        .filter((r) => repairOf(r) !== null);
      for (const r of shared) {
        const text = JSON.stringify(r.body);
        for (const id of privateIds) expect(text.includes(id)).toBe(false);
        expect(text.includes("<private>")).toBe(false);
      }
      // Every target the fixture placed in `private` was repaired there.
      const privateTargets = result.targets.filter((t) =>
        privateRepairs.some((r) => (r.body["repair"] as Record<string, unknown>)["target"] === t),
      );
      for (const t of privateTargets) {
        expect(
          shared.some(
            (r) => (r.body["repair"] as Record<string, unknown> | undefined)?.["target"] === t,
          ),
        ).toBe(false);
      }
    });

    test("what it emits is read by a reader that does not know it, and never applied", () => {
      const store = newStore(root.dir, "a", "machine-a");
      fixture.seed(store);
      run(store, rule);
      const emitted = repairRecords(store);
      expect(emitted.length).toBeGreaterThan(0);
      // The format's folds take them without throwing.
      expect(() => prepareRecords(emitted)).not.toThrow();
      expect(() => foldPreferences(emitted)).not.toThrow();
      expect(() => foldSettings(emitted)).not.toThrow();
      expect(() => foldLaneEntries(emitted)).not.toThrow();
      for (const r of emitted) {
        // A kind an older reader does not know, or an authority the
        // format's register refuses: either way it applies nothing.
        const unknownKind = (REPAIR_RECORD_KINDS as ReadonlyArray<string>).includes(r.kind);
        expect(unknownKind || recordAuthority(r) === null).toBe(true);
      }
    });
  });
}
