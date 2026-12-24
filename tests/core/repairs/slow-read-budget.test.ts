/**
 * The pass budget bounds the rules' own work, not the store read.
 *
 * On a large store, or a slow disk, one read of what the rules need can
 * take the whole budget (10 s). Counted against the budget, it let only
 * the first rule of the registry run in every pass, and the rest stayed
 * owed for good. This file makes every stream read take eleven seconds of
 * a test clock and holds that every rule still runs, and that a rule's
 * own work still stops the pass at the budget.
 */

import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import * as streamRead from "../../../src/core/store/read/stream-read.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import type { RepairRule } from "../../../src/core/repairs/types.ts";
import { PRODUCT_AUTHORITY } from "../../../src/core/store/repair-records.ts";
import { repairsOn } from "./helpers.ts";

let clock = 1_000_000;
let slowRead = false;
const realRead = streamRead.readStreamRecords;
await mock.module("../../../src/core/store/read/stream-read.ts", () => ({
  ...streamRead,
  readStreamRecords: (...args: Parameters<typeof realRead>) => {
    if (slowRead) clock += 11_000;
    return realRead(...args);
  },
}));
const { runRepairs } = await import("../../../src/core/repairs/runner.ts");

let ts: TestStore;
let store: StoreHandle;
let restore: () => void;

beforeEach(() => {
  ts = makeTestStore("o2b-repair-slow-read-");
  store = openStore({ root: ts.root, device: "test-device" });
  restore = repairsOn();
  slowRead = false;
});

afterEach(() => {
  slowRead = false;
  restore();
  ts.cleanup();
});

function rule(id: string, work = 0): RepairRule {
  let fixed = false;
  return {
    id,
    since: "2.6.3",
    scope: "shared-store",
    kind: "mechanical-safe",
    cost: "background",
    writes: { kinds: ["content-quarantine"], local: [] },
    after: [],
    reads: [{ stream: "events", kinds: ["preference-set"] }],
    olderReaders: "a kind an older release does not know",
    summary: "a rule of the tests",
    detect: () => {
      clock += work;
      return fixed ? [] : [{ target: `record:${id}`, partition: "shared", detail: {} }];
    },
    plan: (v) => {
      fixed = true;
      return {
        records: v.map((x) => ({
          target: x.target,
          partition: "shared" as const,
          stream: "events" as const,
          kind: "content-quarantine",
          body: { authority: PRODUCT_AUTHORITY, target: x.target, quarantined: true, reason: "t" },
        })),
        moves: [],
        work: [],
      };
    },
  };
}

test("a store read longer than the budget still lets every rule run in one pass", () => {
  slowRead = true;
  const rules = [rule("rule-a"), rule("rule-b"), rule("rule-c")];
  const report = runRepairs({ store, rules, now: () => clock });
  expect(report.results.map((r) => r.status)).toEqual(["repaired", "repaired", "repaired"]);
  expect(report.pending).toBe(false);
  // The reads did take the test clock past the budget, more than once.
  expect(clock - 1_000_000).toBeGreaterThan(20_000);
});

test("a rule's own work that spends the budget still leaves the rest for the next pass", () => {
  const rules = [rule("rule-a", 11_000), rule("rule-b"), rule("rule-c")];
  const report = runRepairs({ store, rules, now: () => clock });
  expect(report.results.map((r) => r.status)).toEqual(["repaired", "over-budget", "over-budget"]);
  expect(report.pending).toBe(true);
});
