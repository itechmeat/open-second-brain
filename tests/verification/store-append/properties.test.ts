/**
 * The append invariants as generated properties over the door (design
 * Decision 6): unheld batches write nothing, acknowledged stamps
 * survive restart and never repeat under competition, a reply orders
 * after an admissible peer stamp it read, and a pending body is named
 * until its blob arrives. Each property counts the situations it
 * exercised and ends in {@link requireSituations}, the one threshold
 * assertion; the last describe shows, for every property, a biased
 * generator that misses one of its situations failing that same
 * assertion.
 */
import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { join } from "node:path";

import {
  appendRecords,
  compareHlc,
  createStoreResources,
  HLC_MAX_DRIFT_MS,
  openStore,
  openStoreReadOnly,
  PartitionUnavailableError,
  parseHlc,
  readStreamRecords,
  type StoreHandle,
  type StoreResources,
} from "../../../src/core/store-engine/index.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  appendShard,
  blobLine,
  deliverBlob,
  initDoor,
  line,
  place,
  readContext,
  snapshot,
  STORE_A,
  writeContext,
  type Place,
} from "../../contract/store-door/fixtures.ts";

const mkTemp = tempDirs();
const BASE = Date.UTC(2026, 0, 15, 12, 0, 0);
/** The one seed of every property run, so a run and its thresholds reproduce exactly. */
const PROPERTY_SEED = 20_261_215;

/**
 * The threshold every property ends in: each named situation must have
 * been exercised at least once, or the generator (not the door) is
 * wrong and the run must say so.
 */
function requireSituations(name: string, counts: Readonly<Record<string, number>>): void {
  for (const [situation, count] of Object.entries(counts)) {
    if (count <= 0) {
      throw new Error(`the ${name} generator never produced ${situation}`);
    }
  }
}

interface Fixture {
  readonly where: Place;
  readonly resources: StoreResources;
  readonly nowCell: { ms: number };
  open(): StoreHandle;
}

function fixture(prefix: string, held: ReadonlyArray<"shared" | "private">): Fixture {
  const where = place(mkTemp, prefix);
  initDoor(where, { partitions: held, storeId: STORE_A });
  const resources = createStoreResources();
  const nowCell = { ms: BASE };
  return {
    where,
    resources,
    nowCell,
    open: () => openStore(writeContext(where, { resources, now: () => nowCell.ms })),
  };
}

function input(partition: "shared" | "private", spill: boolean, n: number) {
  return {
    partition,
    stream: "events" as const,
    kind: "note-set",
    agent: "tester",
    body: { text: spill ? "z".repeat(20_000) : `n${n}` },
  };
}

interface UnheldCase {
  readonly heldPrivate: boolean;
  readonly batch: ReadonlyArray<{
    readonly partition: "shared" | "private";
    readonly spill: boolean;
  }>;
  readonly wall: number;
}

const unheldArb: fc.Arbitrary<UnheldCase> = fc.record({
  heldPrivate: fc.boolean(),
  batch: fc.array(
    fc.record({
      partition: fc.constantFrom<"shared" | "private">("shared", "private"),
      spill: fc.boolean(),
    }),
    { minLength: 1, maxLength: 4 },
  ),
  wall: fc.constantFrom(BASE, BASE + 86_400_000),
});

async function runUnheld(
  arb: fc.Arbitrary<UnheldCase>,
  counters: { refused: number; accepted: number },
  numRuns: number,
): Promise<void> {
  await fc.assert(
    fc.property(arb, ({ heldPrivate, batch, wall }) => {
      const held = heldPrivate ? (["shared", "private"] as const) : (["shared"] as const);
      const f = fixture("o2b-prop-unheld-", [...held]);
      const handle = f.open();
      f.nowCell.ms = wall;
      const before = snapshot(join(f.where.root, ".."));
      const inputs = batch.map((b, i) => input(b.partition, b.spill, i));
      const admissible = batch.every((b) => (held as ReadonlyArray<string>).includes(b.partition));
      let caught: unknown;
      try {
        appendRecords(handle, inputs);
      } catch (err) {
        caught = err;
      } finally {
        handle.close();
      }
      if (admissible) {
        counters.accepted += 1;
        expect(caught).toBeUndefined();
      } else {
        counters.refused += 1;
        expect(caught).toBeInstanceOf(PartitionUnavailableError);
        expect(snapshot(join(f.where.root, ".."))).toEqual(before);
      }
      f.resources.close();
    }),
    { numRuns, seed: PROPERTY_SEED },
  );
}

describe("unheld batches write nothing", () => {
  test("a generated batch succeeds exactly when every partition is held", async () => {
    const counters = { refused: 0, accepted: 0 };
    await runUnheld(unheldArb, counters, 30);
    requireSituations("unheld batch", counters);
  });
});

interface RestartCase {
  readonly walls: ReadonlyArray<number>;
  readonly restartAt: ReadonlyArray<number>;
}

const restartArb: fc.Arbitrary<RestartCase> = fc.record({
  walls: fc.array(fc.constantFrom(BASE, BASE, BASE + 3_600_000, BASE + 86_400_000), {
    minLength: 3,
    maxLength: 6,
  }),
  restartAt: fc.array(fc.nat({ max: 5 }), { minLength: 1, maxLength: 2 }),
});

async function runRestart(
  arb: fc.Arbitrary<RestartCase>,
  counters: { restarts: number; sameWall: number },
  numRuns: number,
): Promise<void> {
  await fc.assert(
    fc.property(arb, ({ walls, restartAt }) => {
      const f = fixture("o2b-prop-restart-", ["shared", "private"]);
      let resources = f.resources;
      let handle: StoreHandle = openStore(
        writeContext(f.where, { resources, now: () => f.nowCell.ms }),
      );
      const stamps: string[] = [];
      try {
        walls.forEach((wall, i) => {
          if (restartAt.includes(i)) {
            counters.restarts += 1;
            handle.close();
            resources.close();
            resources = createStoreResources();
            handle = openStore(writeContext(f.where, { resources, now: () => f.nowCell.ms }));
          }
          if (i > 0 && wall === walls[i - 1]) counters.sameWall += 1;
          f.nowCell.ms = wall;
          const result = appendRecords(handle, [input("shared", false, i)]);
          stamps.push(result[0]!.record.hlc);
        });
      } finally {
        handle.close();
        resources.close();
      }
      for (let i = 1; i < stamps.length; i++) {
        expect(compareHlc(parseHlc(stamps[i]!)!, parseHlc(stamps[i - 1]!)!)).toBeGreaterThan(0);
      }
    }),
    { numRuns, seed: PROPERTY_SEED },
  );
}

describe("acknowledged stamps survive restart", () => {
  test("generated appends across restarts at generated walls strictly increase", async () => {
    const counters = { restarts: 0, sameWall: 0 };
    await runRestart(restartArb, counters, 30);
    requireSituations("restart", counters);
  });
});

interface ConcurrentCase {
  readonly choices: ReadonlyArray<0 | 1>;
  readonly wall: number;
}

const concurrentArb: fc.Arbitrary<ConcurrentCase> = fc.record({
  choices: fc.array(fc.constantFrom(0, 1), { minLength: 4, maxLength: 8 }),
  wall: fc.constantFrom(BASE, BASE + 3_600_000),
});

async function runConcurrent(
  arb: fc.Arbitrary<ConcurrentCase>,
  counters: { mixed: number },
  numRuns: number,
): Promise<void> {
  await fc.assert(
    fc.property(arb, ({ choices, wall }) => {
      if (choices.includes(0) && choices.includes(1)) counters.mixed += 1;
      const f = fixture("o2b-prop-concurrent-", ["shared"]);
      const resourcesA = createStoreResources();
      const resourcesB = createStoreResources();
      const handles = [
        openStore(writeContext(f.where, { resources: resourcesA, now: () => wall })),
        openStore(writeContext(f.where, { resources: resourcesB, now: () => wall })),
      ];
      const stamps = new Set<string>();
      try {
        choices.forEach((choice, i) => {
          const result = appendRecords(handles[choice]!, [input("shared", false, i)]);
          stamps.add(result[0]!.record.hlc);
        });
        expect(stamps.size).toBe(choices.length);
        const read = readStreamRecords(handles[0]!, "shared", { stream: "events" });
        expect(read.records).toHaveLength(choices.length);
      } finally {
        handles[0]!.close();
        handles[1]!.close();
        resourcesA.close();
        resourcesB.close();
        f.resources.close();
      }
    }),
    { numRuns, seed: PROPERTY_SEED },
  );
}

describe("competing writers never share a stamp", () => {
  test("a generated interleaving of two handles at one wall yields distinct stamps", async () => {
    const counters = { mixed: 0 };
    await runConcurrent(concurrentArb, counters, 25);
    requireSituations("competing writers", counters);
  });
});

interface ReplyCase {
  readonly delta: number;
  readonly readFirst: boolean;
}

const replyArb: fc.Arbitrary<ReplyCase> = fc.record({
  delta: fc.constantFrom(
    0,
    3_600_000,
    HLC_MAX_DRIFT_MS - 1,
    HLC_MAX_DRIFT_MS,
    HLC_MAX_DRIFT_MS + 1,
    HLC_MAX_DRIFT_MS * 2,
  ),
  readFirst: fc.boolean(),
});

async function runReply(
  arb: fc.Arbitrary<ReplyCase>,
  counters: { admitted: number; beyond: number; unread: number },
  numRuns: number,
): Promise<void> {
  await fc.assert(
    fc.property(arb, ({ delta, readFirst }) => {
      const f = fixture("o2b-prop-reply-", ["shared"]);
      const peerPhysical = BASE + delta;
      appendShard(
        f.where.root,
        "shared",
        "events/dev-peer/2026-01.jsonl",
        line({ device: "dev-peer", physical: peerPhysical, id: 700 }),
      );
      if (readFirst) {
        const reader = openStoreReadOnly(readContext(f.where, f.resources));
        try {
          readStreamRecords(reader, "shared", { stream: "events" });
        } finally {
          reader.close();
        }
      }
      const handle = f.open();
      f.nowCell.ms = BASE;
      try {
        const result = appendRecords(handle, [input("shared", false, 1)]);
        const stamp = parseHlc(result[0]!.record.hlc)!;
        const ordered = compareHlc(stamp, { physical: peerPhysical, counter: 0 }) > 0;
        const expectOrdered = readFirst && delta <= HLC_MAX_DRIFT_MS;
        if (expectOrdered) counters.admitted += 1;
        else if (readFirst) counters.beyond += 1;
        else counters.unread += 1;
        expect(ordered).toBe(expectOrdered);
      } finally {
        handle.close();
      }
      f.resources.close();
    }),
    { numRuns, seed: PROPERTY_SEED },
  );
}

describe("a reply orders after an admissible peer stamp", () => {
  test("generated drift deltas order exactly at the bound", async () => {
    const counters = { admitted: 0, beyond: 0, unread: 0 };
    await runReply(replyArb, counters, 30);
    requireSituations("reply", counters);
  });
});

interface PendingCase {
  readonly deliver: boolean;
  readonly extra: number;
}

const pendingArb: fc.Arbitrary<PendingCase> = fc.record({
  deliver: fc.boolean(),
  extra: fc.nat({ max: 3 }),
});

async function runPending(
  arb: fc.Arbitrary<PendingCase>,
  counters: { pending: number; complete: number },
  numRuns: number,
): Promise<void> {
  await fc.assert(
    fc.property(arb, ({ deliver, extra }) => {
      const f = fixture("o2b-prop-pending-", ["shared"]);
      const pending = blobLine({
        device: "dev-peer",
        physical: BASE,
        id: 800,
        body: { text: "spilled body" },
      });
      const extras = Array.from({ length: extra }, (_, i) =>
        line({ device: "dev-peer", physical: BASE + i + 1, id: 810 + i }),
      ).join("");
      appendShard(
        f.where.root,
        "shared",
        "events/dev-peer/2026-01.jsonl",
        `${extras}${pending.line}`,
      );
      if (deliver) deliverBlob(f.where.root, "shared", pending.sum, pending.text);
      const reader = openStoreReadOnly(readContext(f.where, f.resources));
      try {
        const read = readStreamRecords(reader, "shared", { stream: "events" });
        const mine = read.records.find((r) => r.body["text"] === "spilled body");
        if (deliver) {
          counters.complete += 1;
          expect(mine?.body).toEqual({ text: "spilled body" });
          expect(read.skippedPending).toBe(false);
        } else {
          counters.pending += 1;
          expect(mine).toBeUndefined();
          expect(read.skippedPending).toBe(true);
          expect(read.pendingBlobs).toContain(pending.sum);
          expect(read.unreadable).toContain("events/dev-peer/2026-01.jsonl");
        }
        expect(read.records).toHaveLength(extra + (deliver ? 1 : 0));
      } finally {
        reader.close();
      }
      f.resources.close();
    }),
    { numRuns, seed: PROPERTY_SEED },
  );
}

describe("a pending body is named until its blob arrives", () => {
  test("generated delivery choices complete the record exactly when the blob landed", async () => {
    const counters = { pending: 0, complete: 0 };
    await runPending(pendingArb, counters, 25);
    requireSituations("pending body", counters);
  });
});

describe("a generator that misses a situation fails its threshold", () => {
  test("unheld: a generator that never refuses fails the refused threshold", async () => {
    const counters = { refused: 0, accepted: 0 };
    await runUnheld(
      fc.constant<UnheldCase>({
        heldPrivate: true,
        batch: [{ partition: "shared", spill: false }],
        wall: BASE,
      }),
      counters,
      5,
    );
    expect(counters.refused).toBe(0);
    expect(() => requireSituations("unheld batch", counters)).toThrow(/never produced/);
  });

  test("restart: a generator with no repeated wall fails the sameWall threshold", async () => {
    const counters = { restarts: 0, sameWall: 0 };
    await runRestart(
      fc.constant<RestartCase>({
        walls: [BASE, BASE + 3_600_000, BASE + 7_200_000, BASE + 10_800_000],
        restartAt: [0],
      }),
      counters,
      5,
    );
    expect(counters.sameWall).toBe(0);
    expect(() => requireSituations("restart", counters)).toThrow(/never produced/);
  });

  test("competing writers: a one-handle generator fails the interleaving threshold", async () => {
    const counters = { mixed: 0 };
    await runConcurrent(
      fc.constant<ConcurrentCase>({ choices: [0, 0, 0, 0], wall: BASE }),
      counters,
      5,
    );
    expect(counters.mixed).toBe(0);
    expect(() => requireSituations("competing writers", counters)).toThrow(/never produced/);
  });

  test("reply: a biased generator never admits, and the threshold assertion throws", async () => {
    const counters = { admitted: 0, beyond: 0, unread: 0 };
    await runReply(
      fc.constant<ReplyCase>({ delta: HLC_MAX_DRIFT_MS + 1, readFirst: true }),
      counters,
      5,
    );
    expect(counters.admitted).toBe(0);
    expect(() => requireSituations("reply", counters)).toThrow(/never produced/);
  });

  test("pending: a generator that always delivers fails the pending threshold", async () => {
    const counters = { pending: 0, complete: 0 };
    await runPending(fc.constant<PendingCase>({ deliver: true, extra: 0 }), counters, 5);
    expect(counters.pending).toBe(0);
    expect(() => requireSituations("pending body", counters)).toThrow(/never produced/);
  });
});
