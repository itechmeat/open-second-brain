/**
 * What the session start says once about content repairs: a line counts
 * as said only when it reached the session (a digest cut by the budget
 * keeps it for the next one); the release line counts only repairs that
 * change a page; and a run of one rule leaves the fingerprint of the whole
 * registry, so the next start stays idle.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";

import { REPAIR_RULES } from "../../../src/core/repairs/registry.ts";
import type { RunReport } from "../../../src/core/repairs/runner.ts";
import { repairsAtStart, runRepairWorker } from "../../../src/core/repairs/start.ts";
import {
  markRepairLinesTold,
  repairSessionLines,
  writeRepairSummary,
} from "../../../src/core/repairs/summary.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { repairLauncher, repairsOn } from "./helpers.ts";

let ts: TestStore;
let store: StoreHandle;
let restore: () => void;

beforeEach(() => {
  ts = makeTestStore("o2b-repair-lines-");
  store = openStore({ root: ts.root, device: "test-device" });
  restore = repairsOn();
});

afterEach(() => {
  restore();
  ts.cleanup();
});

function report(results: Array<{ rule: string; wrote: number; visible: number }>): RunReport {
  return {
    runId: "r",
    dry: false,
    pending: false,
    retryAt: 0,
    visible: results.some((r) => r.visible > 0),
    results: results.map((r) => ({
      rule: r.rule,
      status: "repaired",
      targets: [],
      wrote: r.wrote,
      visible: r.visible,
      moved: 0,
      work: [],
    })),
  } as RunReport;
}

test("a line is said once only after it reached the session", () => {
  writeRepairSummary(store.deviceStateDir, report([{ rule: "a-rule", wrote: 3, visible: 3 }]), [
    { device: "old-box", version: null },
  ]);
  const first = repairSessionLines(store.deviceStateDir);
  expect(first).toHaveLength(2);
  // The digest was cut: nothing reached the session, so nothing is marked.
  expect(repairSessionLines(store.deviceStateDir)).toHaveLength(2);
  // One line reached it.
  markRepairLinesTold(store.deviceStateDir, first[0]!);
  const after = repairSessionLines(store.deviceStateDir);
  expect(after).toHaveLength(1);
  markRepairLinesTold(store.deviceStateDir, after.join("\n"));
  expect(repairSessionLines(store.deviceStateDir)).toHaveLength(0);
});

test("the release line counts only the repairs that change a page", () => {
  const summary = writeRepairSummary(
    store.deviceStateDir,
    report([
      { rule: "hidden-rule", wrote: 2, visible: 0 },
      { rule: "page-rule", wrote: 1, visible: 1 },
    ]),
    [],
  );
  expect(summary.changed).toEqual({ "page-rule": 1 });
});

test("a run of one rule leaves the next start idle", async () => {
  runRepairWorker({ render: () => {} });
  let spawned = 0;
  expect(repairsAtStart({ launcher: repairLauncher(() => (spawned += 1)) })).toBe("idle");
  const run = await runCli(["brain", "repair", "run", "--rule", REPAIR_RULES[0]!.id, "--json"]);
  expect(run.returncode).toBe(0);
  expect(repairsAtStart({ launcher: repairLauncher(() => (spawned += 1)) })).toBe("idle");
  expect(spawned).toBe(0);
});
