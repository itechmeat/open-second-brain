/**
 * The fair share and the life of an item through the queue's own take on
 * a fixture store (spec `dream-work-queue` "No kind of question starves
 * another", "An item with a life is dropped when it ends").
 */
import { testPlace } from "../../../helpers/dream-place.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";

import {
  claimDreamOwner,
  claimSettled,
  readDreamOwner,
} from "../../../../src/core/dream/owner/owner.ts";
import { DREAM_WORK_LIFE_OVER_NOTE } from "../../../../src/core/dream/queue/constants.ts";
import { registerDreamWorkOperation } from "../../../../src/core/dream/queue/operations.ts";
import {
  dreamQueueOn,
  produceWork,
  produceWorkBatch,
  readDreamWork,
  releaseWork,
  takeWorkBatch,
  type DreamQueue,
  type ProduceSpec,
} from "../../../../src/core/dream/queue/queue.ts";
import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";
import {
  FIXTURE_CLOSED,
  registerFixtureOperations,
  type FixtureOperations,
} from "../../../helpers/dream-queue-fixtures.ts";
import { makeMachines, type Machines } from "../../view/fixtures/machines.ts";

const HOUR = 60 * 60_000;
const ROUTE = "fixture-route";
const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
let clock = NOW;
const now = () => clock;

let m: Machines;
let ops: FixtureOperations;
let unregisterRoute: () => void;
let a: StoreHandle;
let q: DreamQueue;

function spec(operation: string, subject: string, occurrence: string): ProduceSpec {
  return {
    operation,
    subject,
    occurrence,
    input: subject,
    prompt_version: "1",
    schema_version: "1",
    answer_schema: { enum: ["yes", "no"] },
    after: [],
    resources: [],
    evidence: [],
    payload: { question: `about ${subject}?` },
    sources: ["shared"],
  };
}

beforeEach(() => {
  clock = NOW;
  m = makeMachines(["dev-a"], "o2b-fair-share-");
  ops = registerFixtureOperations();
  // A question with the life of the routing question's trait.
  unregisterRoute = registerDreamWorkOperation({
    name: ROUTE,
    closedPredecessor: "release",
    life: { ms: 72 * HOUR, runs: 2 },
    validate: () => null,
    currentInput: (item) => ({ input_hash: item.body.input_hash }),
    apply: () => [],
  });
  a = m.open("dev-a");
  const human = { writer: "o2b", authority: "human" as const, now: () => (clock += 1) };
  claimDreamOwner(a, "claude", human);
  claimSettled(a, readDreamOwner(a, now));
  q = dreamQueueOn(a, { place: testPlace(), vault: null, writer: "o2b", now });
});

afterEach(() => {
  unregisterRoute();
  ops.unregister();
  m.cleanup();
});

test("a run of ten takes reaches the topic questions behind thirty board items", () => {
  for (let i = 0; i < 30; i++) {
    produceWork(q, spec(FIXTURE_CLOSED, `b${i}`, `01M8Q2E2DH${String(i).padStart(6, "0")}`));
  }
  for (let i = 0; i < 10; i++) produceWork(q, spec(ROUTE, `r${i}`, `2026-12-01/01M9${i}`));
  clock += 60_000;
  const taken = takeWorkBatch(q, { run: "night-1", max: 10, share: { items: 10 } });
  const kinds = taken.items.map((i) => i.operation);
  expect(kinds).toHaveLength(10);
  expect(kinds.filter((k) => k === ROUTE)).toHaveLength(5);
});

test("a question that waited past its life is closed by the next take, with the life-over note", () => {
  const x = produceWork(q, spec(ROUTE, "rec-x", "2026-12-01/x")).id;
  const y = produceWork(q, spec(ROUTE, "rec-y", "2026-12-01/y")).id;
  // Two nights, each serving x and handing it back unanswered.
  for (const [run, at] of [
    ["night-1", NOW + 2 * HOUR],
    ["night-2", NOW + 26 * HOUR],
  ] as const) {
    clock = at;
    const got = takeWorkBatch(q, {
      run,
      max: 1,
      filter: (item) => item.id === x,
    }).items[0]!;
    releaseWork(q, {
      item: x,
      generation: got.generation,
      lease_token: got.lease_token,
      reason: "later",
    });
  }
  clock = NOW + 50 * HOUR;
  expect(readDreamWork(q.store, { now: clock }).items.get(y)).toMatchObject({
    state: "waiting",
    ready: true,
  });
  clock = NOW + 73 * HOUR;
  // The take that finds nothing to hand out still closes what ended.
  expect(takeWorkBatch(q, { run: "night-4", max: 5 }).items).toEqual([]);
  const state = readDreamWork(q.store, { now: clock });
  for (const id of [x, y]) {
    expect(state.items.get(id)).toMatchObject({
      state: "closed",
      closed: { reason: "cancelled", note: DREAM_WORK_LIFE_OVER_NOTE },
    });
  }
});

test("a take that closes hundreds of questions at the end of their life costs one batch, not one write per item", () => {
  const ids = produceWorkBatch(
    q,
    Array.from({ length: 500 }, (_, i) =>
      spec(ROUTE, `rec-${i}`, `2026-12-01/${String(i).padStart(4, "0")}`),
    ),
  ).items.map((item) => item.id);
  const first = ids[0]!;
  for (const [run, at] of [
    ["night-1", NOW + 2 * HOUR],
    ["night-2", NOW + 26 * HOUR],
  ] as const) {
    clock = at;
    const got = takeWorkBatch(q, { run, max: 1, filter: (item) => item.id === first }).items[0]!;
    releaseWork(q, {
      item: first,
      generation: got.generation,
      lease_token: got.lease_token,
      reason: "later",
    });
  }
  clock = NOW + 73 * HOUR;
  const started = performance.now();
  expect(takeWorkBatch(q, { run: "night-4", max: 5 }).items).toEqual([]);
  const took = performance.now() - started;
  const state = readDreamWork(q.store, { now: clock });
  expect(ids.every((id) => state.items.get(id)!.closed?.note === DREAM_WORK_LIFE_OVER_NOTE)).toBe(
    true,
  );
  // One write and one rebuild per item took about 0.9 s here on a RAM
  // disk (quadratic in the items); one batch takes about 0.03 s.
  expect(took).toBeLessThan(450);
});
