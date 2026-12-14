/**
 * The append invariants as generated properties over the door (design
 * Decision 6): unheld batches write nothing, acknowledged stamps
 * survive restart and never repeat under competition, a reply orders
 * after an admissible peer stamp it read, and a pending body is named
 * until its blob arrives. Each property counts the situations it
 * exercised and asserts the count, so a generator that stops producing
 * a situation fails loudly; the last test in the file shows such a
 * failure on a biased generator.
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

describe("unheld batches write nothing", () => {
  test("a generated batch succeeds exactly when every partition is held", () => {
    const counters = { refused: 0, accepted: 0 };
    const arb = fc.record({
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
    fc.assert(
      fc.property(arb, ({ heldPrivate, batch, wall }) => {
        const held = heldPrivate ? (["shared", "private"] as const) : (["shared"] as const);
        const f = fixture("o2b-prop-unheld-", [...held]);
        const handle = f.open();
        f.nowCell.ms = wall;
        const before = snapshot(join(f.where.root, ".."));
        const inputs = batch.map((b, i) => input(b.partition, b.spill, i));
        const admissible = batch.every((b) =>
          (held as ReadonlyArray<string>).includes(b.partition),
        );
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
      { numRuns: 30 },
    );
    expect(counters.refused).toBeGreaterThan(0);
    expect(counters.accepted).toBeGreaterThan(0);
  });
});

describe("acknowledged stamps survive restart", () => {
  test("generated appends across restarts at generated walls strictly increase", () => {
    const counters = { restarts: 0, sameWall: 0 };
    const arb = fc.record({
      walls: fc.array(fc.constantFrom(BASE, BASE + 3_600_000, BASE + 86_400_000), {
        minLength: 3,
        maxLength: 6,
      }),
      restartAt: fc.array(fc.nat({ max: 5 }), { minLength: 1, maxLength: 2 }),
    });
    fc.assert(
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
      { numRuns: 25 },
    );
    expect(counters.restarts).toBeGreaterThan(0);
  });
});

describe("competing writers never share a stamp", () => {
  test("a generated interleaving of two handles at one wall yields distinct stamps", () => {
    const counters = { runs: 0 };
    const arb = fc.record({
      choices: fc.array(fc.constantFrom(0, 1), { minLength: 4, maxLength: 8 }),
      wall: fc.constantFrom(BASE, BASE + 3_600_000),
    });
    fc.assert(
      fc.property(arb, ({ choices, wall }) => {
        counters.runs += 1;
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
      { numRuns: 25 },
    );
    expect(counters.runs).toBe(25);
  });
});

describe("a reply orders after an admissible peer stamp", () => {
  test("generated drift deltas order exactly at the bound", () => {
    const counters = { admitted: 0, beyond: 0, unread: 0 };
    const arb = fc.record({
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
    fc.assert(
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
      { numRuns: 30 },
    );
    expect(counters.admitted).toBeGreaterThan(0);
    expect(counters.beyond).toBeGreaterThan(0);
    expect(counters.unread).toBeGreaterThan(0);
  });
});

describe("a pending body is named until its blob arrives", () => {
  test("generated delivery choices complete the record exactly when the blob landed", () => {
    const counters = { pending: 0, complete: 0 };
    const arb = fc.record({ deliver: fc.boolean(), extra: fc.nat({ max: 3 }) });
    fc.assert(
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
      { numRuns: 25 },
    );
    expect(counters.pending).toBeGreaterThan(0);
    expect(counters.complete).toBeGreaterThan(0);
  });
});

describe("a generator that misses a situation fails its threshold", () => {
  test("a biased reply generator never admits, and the threshold assertion throws", () => {
    const biased = fc.constant(HLC_MAX_DRIFT_MS + 1);
    let admitted = 0;
    fc.assert(
      fc.property(biased, (delta) => {
        const f = fixture("o2b-prop-biased-", ["shared"]);
        const peerPhysical = BASE + delta;
        appendShard(
          f.where.root,
          "shared",
          "events/dev-peer/2026-01.jsonl",
          line({ device: "dev-peer", physical: peerPhysical, id: 700 }),
        );
        const reader = openStoreReadOnly(readContext(f.where, f.resources));
        readStreamRecords(reader, "shared", { stream: "events" });
        reader.close();
        const handle = f.open();
        f.nowCell.ms = BASE;
        try {
          const result = appendRecords(handle, [input("shared", false, 1)]);
          const stamp = parseHlc(result[0]!.record.hlc)!;
          if (compareHlc(stamp, { physical: peerPhysical, counter: 0 }) > 0) admitted += 1;
        } finally {
          handle.close();
        }
        f.resources.close();
      }),
      { numRuns: 5 },
    );
    expect(admitted).toBe(0);
    expect(() => {
      if (admitted === 0) throw new Error("generator never produced an admitted reply");
    }).toThrow("generator never produced an admitted reply");
  });
});
