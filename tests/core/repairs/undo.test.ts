/**
 * The owner's undo of content repairs across machines: an undo of one
 * machine's run also takes back the same repair another machine made of
 * the same target (one deterministic key per rule and target), and every
 * record of a run, a repair or an undo lands in its target's partition,
 * one partition per write.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { foldQuarantine, REPAIR_UNDO_KIND } from "../../../src/core/store/repair-records.ts";
import { REPAIR_RULES } from "../../../src/core/repairs/registry.ts";
import { runRepairs } from "../../../src/core/repairs/runner.ts";
import { undoRepairs } from "../../../src/core/repairs/undo.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { fixture } from "./fixtures/leaked-test-samples.ts";
import {
  cloneStore,
  newStore,
  records,
  repairsOn,
  syncInto,
  tempRoot,
  type TempRoot,
} from "./helpers.ts";

const rule = REPAIR_RULES.find((r) => r.id === "leaked-test-samples")!;

let root: TempRoot;
let restore: () => void;

beforeEach(() => {
  root = tempRoot("o2b-repair-undo-");
  restore = repairsOn();
});

afterEach(() => {
  restore();
  root.cleanup();
});

function quarantined(store: StoreHandle): string[] {
  const events = [...records(store, "shared"), ...records(store, "private")];
  return [...foldQuarantine(events)]
    .filter(([, s]) => s.quarantined)
    .map(([t]) => t)
    .toSorted();
}

describe("an undo after two machines repaired one target", () => {
  test("undoing one machine's run takes back the other machine's repair of the same targets", () => {
    const a = newStore(root.dir, "a", "machine-a");
    const targets = fixture.seed(a);
    const b = cloneStore(a, root.dir, "b", "machine-b");
    const runA = runRepairs({ store: a, rules: [rule] });
    const runB = runRepairs({ store: b, rules: [rule] });
    expect(runA.runId).not.toBe(runB.runId);
    syncInto(a, b);
    syncInto(b, a);
    expect(quarantined(a)).toEqual([...targets].toSorted());
    const undo = undoRepairs(a, { run: runA.runId }, { agent: "owner" });
    expect(undo.targets.length).toBe(targets.length);
    expect(quarantined(a)).toEqual([]);
    // Synced back, the other machine folds the same.
    syncInto(a, b);
    expect(quarantined(b)).toEqual([]);
    // And neither machine repairs the targets again.
    expect(runRepairs({ store: a, rules: [rule] }).results[0]?.wrote).toBe(0);
    expect(runRepairs({ store: b, rules: [rule] }).results[0]?.wrote).toBe(0);
  });
});

describe("partitions", () => {
  test("a run and its undo put each record in its target's partition", () => {
    const a = newStore(root.dir, "a", "machine-a");
    const targets = fixture.seed(a);
    const privateTargets = targets.filter((t) => t.includes("tension"));
    expect(privateTargets.length).toBeGreaterThan(0);
    const run = runRepairs({ store: a, rules: [rule] });
    const where = (kind: string, target: string): string[] =>
      (["shared", "private"] as const).filter((p) =>
        records(a, p).some((r) => r.kind === kind && r.body["target"] === target),
      );
    for (const t of targets) {
      expect(where("content-quarantine", t)).toEqual(
        privateTargets.includes(t) ? ["private"] : ["shared"],
      );
    }
    undoRepairs(a, { run: run.runId }, { agent: "owner" });
    for (const t of targets) {
      expect(where(REPAIR_UNDO_KIND, t)).toEqual(
        privateTargets.includes(t) ? ["private"] : ["shared"],
      );
    }
  });
});
