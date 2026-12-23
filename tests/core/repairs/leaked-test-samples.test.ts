/**
 * Repair rule `leaked-test-samples`: the signature matches the samples a
 * test run leaked and nothing real; the quarantine it writes takes the
 * samples off `decisions.md`'s year page and the history week, and the
 * review obligation off the task board's projection; the owner's undo
 * brings them back.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { vaultProjectedSources } from "../../../src/core/board/projection-sources.ts";
import { readRepairState, runRepairs } from "../../../src/core/repairs/runner.ts";
import {
  isLeakedTestSample,
  leakedTestSamplesRule,
} from "../../../src/core/repairs/rules/leaked-test-samples.ts";
import { undoRepairs } from "../../../src/core/repairs/undo.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { runViewPass } from "../../../src/core/view/render.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import { makeMachines, type Machines } from "../view/fixtures/machines.ts";
import { fixture } from "./fixtures/leaked-test-samples.ts";
import { repairsOn } from "./helpers.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";

const CLOCK = "2026-08-22T10:00:00Z";
const DAY = 86_400_000;

let m: Machines;
let a: StoreHandle;
let restore: () => void;

beforeEach(() => {
  m = makeMachines(["dev-a"], "o2b-repair-leak-");
  a = m.open("dev-a");
  restore = repairsOn();
});

afterEach(() => {
  restore();
  m.cleanup();
});

function logEvent(agent: string, timestamp: string, writtenAt: number) {
  return appendRecord(
    a,
    {
      partition: "shared",
      stream: "log",
      kind: "log-event",
      agent,
      body: {
        timestamp,
        event_type: "decision-record",
        body: { decision: "[[decision-x]]", title: "X", chosen: "Y", agent },
      },
    },
    { now: () => writtenAt },
  ).record;
}

test("the signature needs the fixture's writer, its clock to the millisecond and a later clock of its own", () => {
  const later = Date.parse(CLOCK) + 90 * DAY;
  // Written within a day of the time it states (first: the device clock never runs back).
  expect(isLeakedTestSample(logEvent("tester", CLOCK, Date.parse(CLOCK) + 3_600_000))).toBe(false);
  expect(isLeakedTestSample(logEvent("tester", CLOCK, later))).toBe(true);
  expect(isLeakedTestSample(logEvent("tester", "2026-08-22T10:00:00.000Z", later + 1))).toBe(true);
  // A real write under that name states its own moment.
  expect(isLeakedTestSample(logEvent("tester", new Date(later + 2).toISOString(), later + 2))).toBe(
    false,
  );
  // The fixture's clock under another writer.
  expect(isLeakedTestSample(logEvent("claude-agent", CLOCK, later + 3))).toBe(false);
  // One millisecond off the fixture's clock.
  expect(isLeakedTestSample(logEvent("tester", "2026-08-22T10:00:00.001Z", later + 4))).toBe(false);
});

test("its read keeps only the log events with a sample's signature, never the whole log", () => {
  const later = Date.parse(CLOCK) + 90 * DAY;
  const sample = logEvent("tester", CLOCK, later);
  const real = [
    logEvent("claude-agent", new Date(later + 1).toISOString(), later + 1),
    logEvent("tester", new Date(later + 2).toISOString(), later + 2),
  ];
  const state = readRepairState(a, [leakedTestSamplesRule], later + 10);
  const logIds = state.store!.records.filter((r) => r.kind === "log-event").map((r) => r.id);
  expect(logIds).toEqual([sample.id]);
  expect(real.some((r) => logIds.includes(r.id))).toBe(false);
});

function render(now: number) {
  claimViewWriter(a, { agent: "t", now: () => now });
  for (let i = 0; i < 2; i++) {
    runViewPass(a, {
      pulse: VIEW_PULSE,
      board: VIEW_BOARD,
      rules: VIEW_RULES,
      topics: VIEW_TOPICS,
      target: m.view("dev-a"),
      vault: null,
      agent: "t",
      now: () => now + i,
    });
  }
}

function pageText(rel: string): string {
  const path = join(m.view("dev-a"), ...rel.split("/"));
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

test("the quarantine takes the samples off the pages and the board, and the undo brings them back", () => {
  fixture.seed(a);
  const now = Date.now();
  render(now);
  expect(pageText("history/2026-W34.md")).toContain("Vector index storage location");
  const sources = () =>
    vaultProjectedSources(null, a, () => true, undefined).obligations.map((o) => o.slug);
  expect(sources()).toContain("review-decision-vector-index-storage-location");

  const report = runRepairs({ store: a, rules: [leakedTestSamplesRule] });
  expect(report.results[0]!.status).toBe("repaired");
  render(now + 10_000);
  expect(pageText("history/2026-W34.md")).not.toContain("Vector index storage location");
  expect(pageText("decisions/2026.md")).not.toContain("Vector index storage location");
  expect(sources()).not.toContain("review-decision-vector-index-storage-location");

  undoRepairs(a, { rule: leakedTestSamplesRule.id }, { agent: "owner" });
  render(now + 20_000);
  expect(pageText("history/2026-W34.md")).toContain("Vector index storage location");
  expect(sources()).toContain("review-decision-vector-index-storage-location");
});
