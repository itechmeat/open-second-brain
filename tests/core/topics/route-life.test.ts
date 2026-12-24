/**
 * A routing question has a limited life, and a record that names its
 * topic is never asked about (spec `topics` "A routing question has a
 * limited life", "Routing offers only the record's own scope").
 *
 * The shape: records of a week's work each share two words with an old
 * catch-all topic, so each waited on a routing question nobody answered,
 * and none of them could group into a new topic.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";

import { DREAM_WORK_LIFE_OVER_NOTE } from "../../../src/core/dream/queue/constants.ts";
import { foldDreamWork } from "../../../src/core/dream/queue/fold.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import type { TopicCandidate } from "../../../src/core/topics/candidates.ts";
import { TOPIC_CREATE_KIND } from "../../../src/core/topics/constants.ts";
import {
  ABSTAINED,
  STANDING_MARK,
  standingAsVerdicts,
  standingVerdicts,
} from "../../../src/core/topics/verdicts.ts";
import { testTopicOperations } from "../../helpers/topic-operations.ts";
import { dreamWorkReceipt } from "../../../src/core/dream/queue/records.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import { planTopics } from "../../../src/core/topics/plan.ts";
import { claim, closed, item, rec, T0, work } from "../brain/dream-queue/records-fixture.ts";
import { makeMachines, type Machines } from "../view/fixtures/machines.ts";
import { seedTopicRecord } from "../view/fixtures/seed.ts";

const SETTINGS = {
  minRecords: 5,
  minSessions: 2,
  quietDays: 30,
  minNotes: 1,
  minNoteSessions: 1,
  minNoteDays: 1,
};

let m: Machines;
let store: StoreHandle;
beforeEach(() => {
  m = makeMachines(["dev-a"], "o2b-route-life-");
  store = m.open("dev-a");
});
afterEach(() => m.cleanup());

function candidate(
  id: string,
  session: string,
  extra: Partial<TopicCandidate> = {},
): TopicCandidate {
  return {
    id,
    kind: "note",
    text: `release pipeline cache warmup step ${id}`,
    project: null,
    at: Number(id.replace(/\D/g, "")) || 0,
    private: false,
    topic: null,
    session,
    ...extra,
  };
}

/** A fold holding one active personal topic whose head shares the records' words. */
function catchAll(): { readonly fold: ReturnType<typeof foldTopics>; readonly topic: string } {
  const at = Date.UTC(2026, 10, 2, 9);
  const topic = newUlid(at);
  seedTopicRecord(store, at, TOPIC_CREATE_KIND, topic, {
    title: "Release pipeline and cache work",
    scope: "personal",
  });
  const records = readPartition(join(m.root("dev-a"), "shared")).flatMap((s) => s.records);
  return { fold: foldTopics(records), topic };
}

const week = (): TopicCandidate[] =>
  [1, 2, 3, 4, 5].map((i) => candidate(`w${i}`, i <= 3 ? "s1" : "s2"));

test("a record whose routing question ended is not asked again and groups with its peers", () => {
  const { fold, topic } = catchAll();
  const records = week();
  const waiting = planTopics(fold, records, SETTINGS, 0);
  expect(waiting.asks.routes.map((r) => r.record)).toEqual(records.map((r) => r.id));
  expect(waiting.asks.routes.every((r) => r.topics[0] === topic)).toBe(true);
  expect(waiting.asks.groups).toEqual([]);

  const ended = planTopics(fold, records, SETTINGS, 0, {
    ...standingAsVerdicts({
      none: new Map(),
      vetoes: new Map(),
      vetoSizes: new Map(),
      approvals: new Map(),
      same: [],
      expired: new Set(records.map((r) => r.id)),
    }),
  });
  expect(ended.asks.routes).toEqual([]);
  expect(ended.routes).toEqual([]);
  expect(ended.asks.groups.map((g) => g.members)).toEqual([records.map((r) => r.id)]);
});

test("the queue's closes at the end of a routing question's life stand as expired records", () => {
  const c = claim("dev-a", T0 - 10_000);
  const ended = item("dev-a", { operation: "topic-route", subject: "rec-1" }, T0);
  const cancelled = item("dev-a", { operation: "topic-route", subject: "rec-2" }, T0 + 1);
  const end = rec("dev-a", "dream-work-closed", {
    item: ended.body["id"],
    reason: "cancelled",
    note: DREAM_WORK_LIFE_OVER_NOTE,
    successor: null,
    authority: "agent",
  });
  const state = foldDreamWork({
    work: work([ended, cancelled, end, closed("dev-a", cancelled, "cancelled")]),
    owner: [c],
    now: T0 + 1000,
  });
  expect([...standingVerdicts(state, testTopicOperations).expired]).toEqual(["rec-1"]);
});

test("a record that names its topic is never asked about, even when this read lacks the topic", () => {
  const { fold } = catchAll();
  const named = candidate("w1", "s1", { topic: newUlid(Date.UTC(2026, 10, 3)) });
  const plan = planTopics(fold, [named, ...week().slice(1)], SETTINGS, 0);
  expect(plan.asks.routes.map((r) => r.record)).toEqual(["w2", "w3", "w4", "w5"]);
});

test("a routing answer too unsure to decide ends the question: the record stands as expired", () => {
  const c = claim("dev-a", T0 - 10_000);
  const unsure = item("dev-a", { operation: "topic-route", subject: "rec-1" }, T0);
  const leased = rec("dev-a", "dream-work-lease", {
    item: unsure.body["id"],
    generation: 1,
    lease_token: "l1",
    run: "n1",
    owner_revision: "r",
    expires_at: new Date(T0 + 900_000).toISOString(),
  });
  const body = {
    item: unsure.body["id"] as string,
    generation: 1,
    lease_token: "l1",
    input_hash: unsure.body["input_hash"] as string,
    value: { choice: "none", confidence: 0.2, provider: "agent", model: "m" },
    agent: "claude",
    model: "m",
  };
  const answered = rec("dev-a", "dream-work-answer", { ...body, receipt: dreamWorkReceipt(body) });
  const marked = rec("dev-a", "dream-work-applied", {
    item: unsure.body["id"],
    generation: 1,
    lease_token: "l1",
    receipt: answered.body["receipt"],
    effects: [ABSTAINED],
  });
  const state = foldDreamWork({
    work: work([unsure, leased, answered, marked]),
    owner: [c],
    now: T0 + 1000,
  });
  expect(state.items.get(unsure.body["id"] as string)!.state).toBe("finished");
  expect([...standingVerdicts(state, testTopicOperations).expired]).toEqual(["rec-1"]);
});

/** An item of `operation` about `subject` answered with `value` and marked `effect` at `at`. */
function finished(
  operation: string,
  subject: string,
  occurrence: string,
  input: string,
  value: Record<string, unknown>,
  effect: string,
  at: number,
) {
  const asked = item("dev-a", { operation, subject, occurrence, input }, at);
  const leased = rec(
    "dev-a",
    "dream-work-lease",
    {
      item: asked.body["id"],
      generation: 1,
      lease_token: `l-${occurrence}`,
      run: `n-${at}`,
      owner_revision: "r",
      expires_at: new Date(at + 900_000).toISOString(),
    },
    at + 1,
  );
  const body = {
    item: asked.body["id"] as string,
    generation: 1,
    lease_token: `l-${occurrence}`,
    input_hash: asked.body["input_hash"] as string,
    value,
    agent: "claude",
    model: "m",
  };
  const answered = rec(
    "dev-a",
    "dream-work-answer",
    { ...body, receipt: dreamWorkReceipt(body) },
    at + 2,
  );
  const marked = rec(
    "dev-a",
    "dream-work-applied",
    {
      item: asked.body["id"],
      generation: 1,
      lease_token: `l-${occurrence}`,
      receipt: answered.body["receipt"],
      effects: [effect],
    },
    at + 3,
  );
  return [asked, leased, answered, marked];
}

test("the newest verdict about a subject stands, whatever the queue's sort puts first", () => {
  const c = claim("dev-a", T0 - 10_000);
  const verdict = { p: 0.2, confidence: 0.8, provider: "agent", model: "m" };
  // An earlier asking again (its occurrence sorts after the bare one) was
  // vetoed; the group grew, and its newer bare asking was approved.
  const older = finished(
    "topic-new",
    "g1",
    "2026-11-01/r1/again-1",
    "five",
    verdict,
    STANDING_MARK.veto,
    T0,
  );
  const newer = finished(
    "topic-new",
    "g1",
    "2026-11-01/r1",
    "eight",
    { ...verdict, p: 0.9 },
    STANDING_MARK.approved,
    T0 + 50_000,
  );
  const state = foldDreamWork({ work: work([...older, ...newer]), owner: [c], now: T0 + 100_000 });
  const verdicts = standingVerdicts(state, testTopicOperations);
  expect(verdicts.approvals.has("g1")).toBe(true);
  expect(verdicts.vetoes.has("g1")).toBe(false);
});

test("a routing question's later end of life replaces an earlier route answer asked again", () => {
  const c = claim("dev-a", T0 - 10_000);
  const routed = finished(
    "topic-route",
    "rec-1",
    "2026-11-01/rec-1/again-1",
    "one",
    { choice: "T0", confidence: 0.9, provider: "agent", model: "m" },
    "01TOPIC",
    T0,
  );
  const later = item(
    "dev-a",
    { operation: "topic-route", subject: "rec-1", occurrence: "2026-11-01/rec-1", input: "two" },
    T0 + 50_000,
  );
  const end = rec(
    "dev-a",
    "dream-work-closed",
    {
      item: later.body["id"],
      reason: "cancelled",
      note: DREAM_WORK_LIFE_OVER_NOTE,
      successor: null,
      authority: "agent",
    },
    T0 + 60_000,
  );
  const state = foldDreamWork({
    work: work([...routed, later, end]),
    owner: [c],
    now: T0 + 100_000,
  });
  expect(standingVerdicts(state, testTopicOperations).expired.has("rec-1")).toBe(true);
});
