/**
 * The fair share of a take, the life of an item and the stale holder
 * rule (spec `dream-work-queue` "No kind of question starves another",
 * "A stale holder does not block the queue", "An item with a life is
 * dropped when it ends").
 *
 * The shape this reproduces: a real brain's queue held private board
 * items whose occurrence is a board item id (`01M8...`) and shared topic
 * questions whose occurrence is a day and a record id (`2026-12-...`).
 * Walked in the queue's own order, every board item came first, and each
 * night's run spent its whole time budget on them: the topic questions
 * got no lease for weeks.
 */
import { describe, expect, test } from "bun:test";

import { fairTakeOrder } from "../../../../src/core/brain/dream-queue/fair-share.ts";
import {
  foldDreamWork,
  type DreamWorkTraits,
} from "../../../../src/core/brain/dream-queue/fold.ts";
import type { StoreRecord } from "../../../../src/core/store/envelope.ts";
import { claim, closed, idOf, item, rec, T0, work } from "./records-fixture.ts";

const HOUR = 60 * 60_000;
const LIFE = { ms: 72 * HOUR, runs: 2 };

const traits = (op: string): DreamWorkTraits | undefined =>
  op === "route" ? { closedPredecessor: "release", life: LIFE } : { closedPredecessor: "release" };

function fold(records: ReadonlyArray<StoreRecord>, now: number) {
  const owner = records.filter((r) => r.kind.startsWith("dream-owner-"));
  const rest = records.filter((r) => !r.kind.startsWith("dream-owner-"));
  return foldDreamWork({ work: work(rest), owner, now, operations: traits });
}

/** A lease of `of` under `run` at `at`, live for a quarter hour. */
function leaseIn(run: string, of: StoreRecord, generation: number, at: number): StoreRecord {
  return rec(
    "dev-a",
    "dream-work-lease",
    {
      item: idOf(of),
      generation,
      lease_token: `${run}-${generation}`,
      run,
      owner_revision: "r",
      expires_at: new Date(at + 15 * 60_000).toISOString(),
    },
    at,
  );
}

/** The release that ends a lease of `of` at `at`. */
function releaseIn(run: string, of: StoreRecord, generation: number, at: number): StoreRecord {
  return rec(
    "dev-a",
    "dream-work-attempt",
    {
      item: idOf(of),
      generation,
      lease_token: `${run}-${generation}`,
      outcome: "released",
      reason: "not answered in this session",
      retry_at: null,
    },
    at,
  );
}

/** The ready items of a fold, in the queue's own order. */
const readyInQueueOrder = (state: ReturnType<typeof fold>): string[] =>
  state.order.filter((id) => state.items.get(id)!.ready);

describe("the fair share of a run", () => {
  // Thirty board items written first, with board ids as occurrences, then
  // ten topic questions dated by their records.
  const c = claim("dev-a", T0 - 10_000);
  const board = Array.from({ length: 30 }, (_, i) =>
    item(
      "dev-a",
      {
        operation: "board",
        subject: `b${i}`,
        occurrence: `01M8Q2E2DH${String(i).padStart(6, "0")}`,
      },
      T0 + i,
    ),
  );
  const routes = Array.from({ length: 10 }, (_, i) =>
    item(
      "dev-a",
      { operation: "route", subject: `r${i}`, occurrence: `2026-12-0${(i % 9) + 1}/01M9${i}` },
      T0 + 100 + i,
    ),
  );
  const records = [c, ...board, ...routes];

  test("the queue's own order puts every board item before every topic question", () => {
    const state = fold(records, T0 + HOUR);
    const first = readyInQueueOrder(state).slice(0, 10);
    expect(first.every((id) => state.items.get(id)!.body.operation === "board")).toBe(true);
  });

  test("a run's first ten items are half board, half topic questions", () => {
    const state = fold(records, T0 + HOUR);
    const order = fairTakeOrder(state, (i) => i.ready, { run: "night-1", items: 10 });
    const kinds = order.slice(0, 10).map((id) => state.items.get(id)!.body.operation);
    expect(kinds.filter((k) => k === "route")).toHaveLength(5);
    expect(kinds.filter((k) => k === "board")).toHaveLength(5);
    // Every item is offered once.
    expect(new Set(order).size).toBe(40);
  });

  test("a kind with nothing ready gives its share away", () => {
    const state = fold([c, ...board], T0 + HOUR);
    const order = fairTakeOrder(state, (i) => i.ready, { run: "night-1", items: 10 });
    expect(order.slice(0, 10).every((id) => state.items.get(id)!.body.operation === "board")).toBe(
      true,
    );
  });

  test("what the run already took counts against its kind", () => {
    // The run already leased four board items: the next six come from the
    // topic questions until both kinds stand level.
    const taken = board.slice(0, 4).map((b, i) => leaseIn("night-1", b, 1, T0 + 200 + i));
    const state = fold([...records, ...taken], T0 + 210);
    const order = fairTakeOrder(state, (i) => i.ready, { run: "night-1", items: 10 });
    const kinds = order.slice(0, 4).map((id) => state.items.get(id)!.body.operation);
    expect(kinds).toEqual(["route", "route", "route", "route"]);
    // Another run's leases do not count against this one.
    const other = fairTakeOrder(state, (i) => i.ready, { run: "night-2", items: 10 });
    expect(other.slice(0, 2).map((id) => state.items.get(id)!.body.operation)).toEqual([
      "board",
      "route",
    ]);
  });

  test("time a kind's leases were out counts against its share of the run's time", () => {
    // One board item was out for 12 minutes of a 20-minute run: its kind
    // used 60 % of the time, so the topic questions come first until their
    // leases match it.
    const out = leaseIn("night-1", board[0]!, 1, T0 + 1000);
    const back = releaseIn("night-1", board[0]!, 1, T0 + 1000 + 12 * 60_000);
    const state = fold([...records, out, back], T0 + 13 * 60_000);
    expect(state.runs.get("night-1")!.get("board")).toEqual({ takes: 1, busy_ms: 12 * 60_000 });
    const order = fairTakeOrder(state, (i) => i.ready, {
      run: "night-1",
      items: 100,
      timeMs: 20 * 60_000,
    });
    const kinds = order.slice(0, 10).map((id) => state.items.get(id)!.body.operation);
    expect(kinds.every((k) => k === "route")).toBe(true);
  });

  test("within a kind the item first asked comes first, whatever its occurrence", () => {
    const young = item(
      "dev-a",
      { operation: "route", subject: "young", occurrence: "0000/a" },
      T0 + 500,
    );
    const old = item(
      "dev-a",
      { operation: "route", subject: "old", occurrence: "9999/z" },
      T0 + 400,
    );
    const state = fold([c, young, old], T0 + HOUR);
    expect(fairTakeOrder(state, (i) => i.ready, { run: "x" })).toEqual([idOf(old), idOf(young)]);
  });
});

describe("the life of an item", () => {
  const c = claim("dev-a", T0 - 10_000);
  const x = item("dev-a", { operation: "route", subject: "x" }, T0);
  const y = item("dev-a", { operation: "route", subject: "y" }, T0 + 1);
  /** A run at `at` that leased x and released it: a run that served routing questions. */
  const night = (run: string, generation: number, at: number): StoreRecord[] => [
    leaseIn(run, x, generation, at),
    releaseIn(run, x, generation, at + 60_000),
  ];

  test("an item ends only after both its time and two runs that served its kind", () => {
    const one = [c, x, y, ...night("n1", 1, T0 + 2 * HOUR)];
    const two = [...one, ...night("n2", 2, T0 + 26 * HOUR)];
    // Two runs, but not 72 hours yet.
    expect(fold(two, T0 + 50 * HOUR).items.get(idOf(y))).toMatchObject({
      ready: true,
      served_runs: 2,
      life_over: false,
    });
    // 72 hours, but one run only (the machine was off).
    expect(fold(one, T0 + 100 * HOUR).items.get(idOf(y))).toMatchObject({
      ready: true,
      served_runs: 1,
      life_over: false,
    });
    // Both: never offered again.
    expect(fold(two, T0 + 73 * HOUR).items.get(idOf(y))).toMatchObject({
      ready: false,
      life_over: true,
    });
  });

  test("a run that served the kind before the item was asked does not count", () => {
    const late = item("dev-a", { operation: "route", subject: "late" }, T0 + 30 * HOUR);
    const records = [
      c,
      x,
      late,
      ...night("n1", 1, T0 + 2 * HOUR),
      ...night("n2", 2, T0 + 26 * HOUR),
    ];
    expect(fold(records, T0 + 200 * HOUR).items.get(idOf(late))).toMatchObject({
      served_runs: 0,
      life_over: false,
    });
  });

  test("an item asked again keeps the birth of the first asking", () => {
    const again = item(
      "dev-a",
      { operation: "route", subject: "x", input: "changed" },
      T0 + 40 * HOUR,
    );
    const records = [
      c,
      x,
      ...night("n1", 1, T0 + 2 * HOUR),
      ...night("n2", 2, T0 + 26 * HOUR),
      closed("dev-a", x, "superseded", idOf(again), T0 + 40 * HOUR + 1),
      again,
    ];
    const state = fold(records, T0 + 73 * HOUR);
    expect(state.items.get(idOf(again))).toMatchObject({ born: T0, life_over: true });
  });

  test("a question asked again after the queue closed its asking keeps the birth of the first asking", () => {
    const first = item(
      "dev-a",
      { operation: "route", subject: "q", occurrence: "2026-12-01/q" },
      T0,
    );
    const again = item(
      "dev-a",
      { operation: "route", subject: "q", occurrence: "2026-12-01/q/again-1" },
      T0 + 60 * HOUR,
    );
    const records = [
      c,
      x,
      first,
      closed("dev-a", first, "cancelled", null, T0 + 10 * HOUR),
      ...night("n1", 1, T0 + 2 * HOUR),
      ...night("n2", 2, T0 + 26 * HOUR),
      again,
    ];
    expect(fold(records, T0 + 73 * HOUR).items.get(idOf(again))).toMatchObject({
      born: T0,
      served_runs: 2,
      life_over: true,
    });
  });

  test("an operation without a life never ends", () => {
    const b = item("dev-a", { operation: "board", subject: "b" }, T0);
    const records = [c, b, ...night("n1", 1, T0 + 2 * HOUR), ...night("n2", 2, T0 + 26 * HOUR)];
    expect(fold(records, T0 + 1000 * HOUR).items.get(idOf(b))).toMatchObject({
      ready: true,
      life_over: false,
    });
  });
});

describe("a stale holder", () => {
  const c = claim("dev-a", T0 - 10_000);
  const head = item("dev-a", { operation: "board", subject: "head", resources: ["record:r1"] }, T0);
  const later = item(
    "dev-a",
    { operation: "board", subject: "later", resources: ["record:r1"] },
    T0 + 50 * HOUR,
  );

  test("blocks a later item on its resource while it is fresh", () => {
    const state = fold([c, head, later], T0 + 71 * HOUR);
    expect(state.items.get(idOf(later))).toMatchObject({ ready: false, blocked_by: [idOf(head)] });
    expect(state.items.get(idOf(head))!.ready).toBe(true);
  });

  test("waits behind it once it is 72 hours old with no lease", () => {
    const state = fold([c, head, later], T0 + 72 * HOUR);
    expect(state.items.get(idOf(later))).toMatchObject({ ready: true, blocked_by: [] });
    expect(state.items.get(idOf(head))).toMatchObject({ ready: false, blocked_by: [idOf(later)] });
  });

  test("keeps its resource while a live lease holds it", () => {
    const out = leaseIn("n1", head, 1, T0 + 72 * HOUR - 60_000);
    const state = fold([c, head, later, out], T0 + 72 * HOUR);
    expect(state.items.get(idOf(head))!.state).toBe("leased");
    expect(state.items.get(idOf(later))).toMatchObject({ ready: false, blocked_by: [idOf(head)] });
  });

  /** Five failed attempts of `of`, the last at `at`: the item is parked. */
  const parkAt = (of: StoreRecord, at: number): StoreRecord[] =>
    [1, 2, 3, 4, 5].flatMap((g) => [
      leaseIn("p1", of, g, at - (6 - g) * 60_000),
      rec(
        "dev-a",
        "dream-work-attempt",
        {
          item: idOf(of),
          generation: g,
          lease_token: `p1-${g}`,
          outcome: "failed",
          reason: "failed for a test",
          retry_at: null,
        },
        at - (6 - g) * 60_000 + 1_000,
      ),
    ]);

  test("a parked holder waits behind a waiting one when both are 72 hours old", () => {
    const parked = parkAt(head, T0 + 60 * HOUR);
    const state = fold([c, head, later, ...parked], T0 + 130 * HOUR);
    expect(state.items.get(idOf(head))!.state).toBe("parked");
    expect(state.items.get(idOf(later))).toMatchObject({ ready: true, blocked_by: [] });
    expect(state.items.get(idOf(head))!.blocked_by).toEqual([idOf(later)]);
  });

  test("an item of an unknown operation waits behind a waiting one when both are 72 hours old", () => {
    const gone = item("dev-a", { operation: "newer", subject: "g", resources: ["record:r1"] }, T0);
    const state = foldKnown([c, gone, later], T0 + 130 * HOUR);
    expect(state.items.get(idOf(later))).toMatchObject({ ready: true, blocked_by: [] });
    expect(state.items.get(idOf(gone))!.blocked_by).toEqual([idOf(later)]);
  });

  test("a retried item does not take the resource a live lease of a later item holds", () => {
    const parked = parkAt(head, T0 + 10 * HOUR);
    const out = leaseIn("n2", later, 1, T0 + 60 * HOUR);
    const again = rec(
      "dev-a",
      "dream-work-retry",
      { item: idOf(head), authority: "human" },
      T0 + 60 * HOUR + 1_000,
    );
    const state = fold([c, head, later, ...parked, out, again], T0 + 60 * HOUR + 2_000);
    expect(state.items.get(idOf(later))!.state).toBe("leased");
    expect(state.items.get(idOf(head))!.state).toBe("waiting");
    expect(state.items.get(idOf(head))).toMatchObject({ ready: false, blocked_by: [idOf(later)] });
  });
});

const use = (state: ReturnType<typeof fold>, run: string, op: string) =>
  state.runs.get(run)?.get(op);

describe("the time a run used", () => {
  const c = claim("dev-a", T0 - 10_000);

  test("a lease whose item is closed while it is out stops counting at the close", () => {
    const x = item("dev-a", { operation: "board", subject: "x" }, T0);
    const out = leaseIn("n1", x, 1, T0 + 1_000);
    const shut = closed("dev-a", x, "superseded", null, T0 + 6_000);
    const refused = rec(
      "dev-a",
      "dream-work-attempt",
      {
        item: idOf(x),
        generation: 1,
        lease_token: "n1-1",
        outcome: "refused",
        reason: "the input changed while the item was out",
        retry_at: null,
      },
      T0 + 6_001,
    );
    const state = fold([c, x, out, shut, refused], T0 + 20 * 60_000);
    expect(use(state, "n1", "board")).toEqual({ takes: 1, busy_ms: 5_000 });
  });

  test("leases of one kind out at once in one run count their time once", () => {
    const xs = Array.from({ length: 5 }, (_, i) =>
      item("dev-a", { operation: "board", subject: `p${i}` }, T0 + i),
    );
    const leases = xs.map((x) => leaseIn("n1", x, 1, T0 + 1_000));
    const ends = xs.map((x) => releaseIn("n1", x, 1, T0 + 61_000));
    const state = fold([c, ...xs, ...leases, ...ends], T0 + HOUR);
    expect(use(state, "n1", "board")).toEqual({ takes: 5, busy_ms: 60_000 });
  });

  test("leases of one kind one after another add their times", () => {
    const xs = Array.from({ length: 3 }, (_, i) =>
      item("dev-a", { operation: "board", subject: `s${i}` }, T0 + i),
    );
    const records = xs.flatMap((x, i) => [
      leaseIn("n1", x, 1, T0 + 1_000 + i * 20_000),
      releaseIn("n1", x, 1, T0 + 11_000 + i * 20_000),
    ]);
    const state = fold([c, ...xs, ...records], T0 + HOUR);
    expect(use(state, "n1", "board")).toEqual({ takes: 3, busy_ms: 30_000 });
  });
});

const known = (op: string): DreamWorkTraits | undefined =>
  op === "newer" ? undefined : { closedPredecessor: "release" };

const foldKnown = (records: ReadonlyArray<StoreRecord>, now: number) =>
  foldDreamWork({
    work: work(records.filter((r) => !r.kind.startsWith("dream-owner-"))),
    owner: records.filter((r) => r.kind.startsWith("dream-owner-")),
    now,
    operations: known,
  });

describe("a holder of an operation this build does not know", () => {
  const c = claim("dev-a", T0 - 10_000);
  const head = item("dev-a", { operation: "newer", subject: "head", resources: ["record:r1"] }, T0);
  const later = item(
    "dev-a",
    { operation: "board", subject: "later", resources: ["record:r1"] },
    T0 + HOUR,
  );

  test("keeps its resource while a live lease holds it", () => {
    const out = leaseIn("n1", head, 1, T0 + 2 * HOUR);
    const state = foldKnown([c, head, later, out], T0 + 2 * HOUR + 60_000);
    expect(state.items.get(idOf(head))!.state).toBe("leased");
    expect(state.items.get(idOf(later))).toMatchObject({ ready: false, blocked_by: [idOf(head)] });
  });

  test("waits behind a fresh item when nothing holds it", () => {
    const state = foldKnown([c, head, later], T0 + 2 * HOUR);
    expect(state.items.get(idOf(later))).toMatchObject({ ready: true, blocked_by: [] });
  });
});
