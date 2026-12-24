/**
 * The bar a group of records passes before a new-topic question is asked
 * (spec `topics` "A new topic is opened only for lasting, living work").
 * A topic is something large that grows for weeks, such as a product
 * feature: a group qualifies only with notes or decisions of its own (at
 * least three; rule signals never count), from work spread over time (at
 * least three sessions on three distinct days), still alive (its newest
 * note or decision within the quiet period). A group below the bar is
 * looked at again when it gains records.
 */
import { expect, test } from "bun:test";

import { DAY_MS } from "../../../src/core/store/constants.ts";
import type { TopicCandidate } from "../../../src/core/topics/candidates.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import { planTopics } from "../../../src/core/topics/plan.ts";
import type { PlanSettings } from "../../../src/core/dream/index.ts";

const SETTINGS: PlanSettings = {
  minRecords: 5,
  minSessions: 2,
  quietDays: 30,
  minNotes: 3,
  minNoteSessions: 3,
  minNoteDays: 3,
};
const NOW = Date.UTC(2026, 11, 12, 12);
const SUBJECT = "Shard compaction keeps monthly shard files small";

let serial = 0;
/** A record of the shard compaction work, `daysAgo` days before NOW, in `session`. */
function record(
  daysAgo: number,
  session: string,
  kind: TopicCandidate["kind"] = "note",
): TopicCandidate {
  serial += 1;
  return {
    id: `c${String(serial).padStart(4, "0")}`,
    kind,
    text: `${SUBJECT} ${kind} ${serial}`,
    project: null,
    session,
    at: NOW - daysAgo * DAY_MS,
    private: false,
    topic: null,
  };
}

const asked = (records: ReadonlyArray<TopicCandidate>, settings = SETTINGS) =>
  planTopics(foldTopics([]), records, settings, NOW).asks.groups;

/** Five notes from three sessions on three days, the newest two days old. */
const lasting = (): TopicCandidate[] => [
  record(10, "s1"),
  record(10, "s1"),
  record(6, "s2"),
  record(6, "s2"),
  record(2, "s3"),
];

test("a group of lasting, living work is asked about", () => {
  const records = lasting();
  expect(asked(records).map((g) => g.members)).toEqual([records.map((r) => r.id)]);
});

test("fewer than three notes or decisions refuse, whatever the signals", () => {
  const records = [
    record(10, "s1"),
    record(6, "s2"),
    record(2, "s3", "signal"),
    record(2, "s3", "signal"),
    record(1, "s3", "signal"),
  ];
  expect(asked(records)).toEqual([]);
  // A decision counts as a note does.
  expect(asked([...records, record(1, "s3", "decision")])).toHaveLength(1);
});

test("notes and decisions from fewer than three sessions refuse", () => {
  const records = [
    record(10, "s1"),
    record(10, "s1"),
    record(6, "s1"),
    record(6, "s2"),
    record(2, "s2"),
    // A third session of signals only adds nothing.
    record(1, "s3", "signal"),
  ];
  expect(asked(records)).toEqual([]);
});

test("notes and decisions on fewer than three days refuse", () => {
  const records = [
    record(6, "s1"),
    record(6, "s2"),
    record(6, "s2"),
    record(2, "s3"),
    record(2, "s3"),
    record(1, "s4", "signal"),
  ];
  expect(asked(records)).toEqual([]);
});

test("a group whose newest note or decision is older than the quiet period refuses", () => {
  const records = [
    record(80, "s1"),
    record(70, "s2"),
    record(60, "s2"),
    record(50, "s3"),
    record(31, "s3"),
    // A fresh signal does not make it alive.
    record(1, "s4", "signal"),
  ];
  expect(asked(records)).toEqual([]);
});

test("an old group that gains fresh notes on later days becomes askable", () => {
  const old = [record(80, "s1"), record(70, "s2"), record(60, "s2"), record(50, "s3")];
  expect(asked(old)).toEqual([]);
  // One fresh note: alive, but still one day of fresh work.
  expect(asked([...old, record(3, "s4")])).toHaveLength(1);
});

test("five fresh signals alone are never asked, from any number of sessions and days", () => {
  const signals = [0, 1, 2, 3, 4].map((i) => record(i + 1, `s${i}`, "signal"));
  expect(asked(signals)).toEqual([]);
});

test("the numbers are settings", () => {
  const records = lasting();
  expect(asked(records, { ...SETTINGS, minNotes: 6 })).toEqual([]);
  expect(asked(records, { ...SETTINGS, minNoteSessions: 4 })).toEqual([]);
  expect(asked(records, { ...SETTINGS, minNoteDays: 4 })).toEqual([]);
  expect(asked(records, { ...SETTINGS, quietDays: 1 })).toEqual([]);
});

test("the plan names the groups below the bar when it creates nothing", () => {
  const records = [
    record(80, "s1"),
    record(70, "s2"),
    record(60, "s2"),
    record(50, "s3"),
    record(40, "s3"),
  ];
  const plan = planTopics(foldTopics([]), records, SETTINGS, NOW);
  expect(plan.asks.groups).toEqual([]);
  expect(plan.shortfall).toMatchObject({ belowBar: 1 });
});
