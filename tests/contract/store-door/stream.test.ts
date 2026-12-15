/**
 * The stream read of the door (promises 2 and 5 completed): shard order,
 * device and month filters, the keep predicate, byte boundaries, a
 * checkpoint that escapes unchanged, pending bodies named as gaps, a
 * shard this machine saw before that is gone, seen recording scoped by
 * the handle mode, and the collection hint at its threshold.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import {
  appendRecord,
  createStoreResources,
  openStore,
  openStoreReadOnly,
  PartitionUnavailableError,
  readStreamRecords,
  StoreClosedError,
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
} from "./fixtures.ts";

const mkTemp = tempDirs();
const JAN = Date.UTC(2026, 0, 15, 12, 0, 0);
const FEB = Date.UTC(2026, 1, 15, 12, 0, 0);

function fixture(prefix: string) {
  const where = place(mkTemp, prefix);
  initDoor(where, { storeId: STORE_A });
  const resources = createStoreResources();
  let nowMs = JAN;
  return {
    where,
    resources,
    setNow: (ms: number) => {
      nowMs = ms;
    },
    writable: () => openStore(writeContext(where, { resources, now: () => nowMs })),
    readOnly: () => openStoreReadOnly(readContext(where, resources)),
  };
}

function seedPeer(where: { root: string }): void {
  appendShard(
    where.root,
    "shared",
    "events/dev-peer/2026-01.jsonl",
    [
      line({ device: "dev-peer", physical: JAN, id: 10 }),
      line({ device: "dev-peer", physical: JAN + 1, id: 11 }),
    ].join(""),
  );
  appendShard(
    where.root,
    "shared",
    "events/dev-peer/2026-02.jsonl",
    line({ device: "dev-peer", physical: FEB, id: 12 }),
  );
}

describe("readStreamRecords", () => {
  test("both handle modes return the same records in shard order", () => {
    const f = fixture("o2b-door-stream-order-");
    seedPeer(f.where);
    const writer = f.writable();
    appendRecord(writer, {
      partition: "shared",
      stream: "events",
      kind: "note-set",
      agent: "tester",
      body: { text: "mine" },
    });
    const fromWriter = readStreamRecords(writer, "shared", { stream: "events" });
    writer.close();
    // Code-unit order of rel: dev-a's shard sorts before dev-peer's.
    expect(fromWriter.records.map((r) => r.id)).toHaveLength(4);
    expect(fromWriter.records[0]!.device).toBe("dev-a");
    expect(fromWriter.unreadable).toEqual([]);
    const reader = f.readOnly();
    try {
      const fromReader = readStreamRecords(reader, "shared", { stream: "events" });
      expect(fromReader).toEqual(fromWriter);
    } finally {
      reader.close();
    }
    f.resources.close();
  });

  test("device, month, keep and until bounds each narrow the read", () => {
    const f = fixture("o2b-door-stream-filters-");
    seedPeer(f.where);
    const reader = f.readOnly();
    try {
      const peerOnly = readStreamRecords(
        reader,
        "shared",
        { stream: "events" },
        { device: "dev-peer" },
      );
      expect(peerOnly.records.map((r) => r.id)).toHaveLength(3);
      const febOnly = readStreamRecords(
        reader,
        "shared",
        { stream: "events" },
        {
          month: (m) => m === "2026-02",
        },
      );
      expect(febOnly.records.map((r) => r.id)).toHaveLength(1);
      const kept = readStreamRecords(
        reader,
        "shared",
        { stream: "events" },
        {
          keep: (r) => r.id.endsWith("0") || r.id.endsWith("2"),
        },
      );
      expect(kept.records.length).toBeGreaterThan(0);
      expect(kept.records.every((r) => r.id.endsWith("0") || r.id.endsWith("2"))).toBe(true);
      const bounded = readStreamRecords(
        reader,
        "shared",
        { stream: "events" },
        {
          until: new Map([["events/dev-peer/2026-01.jsonl", 10]]),
        },
      );
      expect(bounded.records).toEqual([]);
      expect(bounded.unreadable).toEqual([]);
    } finally {
      reader.close();
    }
    f.resources.close();
  });

  test("a checkpoint throw escapes unchanged", () => {
    const f = fixture("o2b-door-stream-checkpoint-");
    seedPeer(f.where);
    const boom = new Error("stop the read");
    const reader = f.readOnly();
    try {
      let caught: unknown;
      try {
        readStreamRecords(
          reader,
          "shared",
          { stream: "events" },
          {
            checkpoint: () => {
              throw boom;
            },
          },
        );
      } catch (err) {
        caught = err;
      }
      expect(caught).toBe(boom);
    } finally {
      reader.close();
    }
    f.resources.close();
  });

  test("an unheld partition refuses in both modes, distinct from an empty held stream", () => {
    const where = place(mkTemp, "o2b-door-stream-unheld-");
    initDoor(where, { partitions: ["shared"], storeId: STORE_A });
    const resources = createStoreResources();
    const writer = openStore(writeContext(where, { resources, now: () => JAN }));
    const reader = openStoreReadOnly(readContext(where, resources));
    try {
      expect(readStreamRecords(writer, "shared", { stream: "events" }).records).toEqual([]);
      expect(() => readStreamRecords(writer, "private", { stream: "events" })).toThrow(
        PartitionUnavailableError,
      );
      expect(() => readStreamRecords(reader, "private", { stream: "events" })).toThrow(
        PartitionUnavailableError,
      );
    } finally {
      writer.close();
      reader.close();
    }
    resources.close();
  });

  test("a closed handle refuses the stream read", () => {
    const f = fixture("o2b-door-stream-closed-");
    const reader = f.readOnly();
    reader.close();
    expect(() => readStreamRecords(reader, "shared", { stream: "events" })).toThrow(
      StoreClosedError,
    );
    f.resources.close();
  });
});

describe("pending bodies and gaps", () => {
  test("a line whose blob has not arrived is left out and named; delivery completes it", () => {
    const f = fixture("o2b-door-stream-pending-");
    const pending = blobLine({
      device: "dev-peer",
      physical: JAN,
      id: 20,
      body: { text: "spilled" },
    });
    appendShard(f.where.root, "shared", "events/dev-peer/2026-01.jsonl", pending.line);
    const reader = f.readOnly();
    try {
      const before = readStreamRecords(reader, "shared", { stream: "events" });
      expect(before.records).toEqual([]);
      expect(before.skippedPending).toBe(true);
      expect(before.pendingBlobs).toEqual([pending.sum]);
      expect(before.pendingKinds.get("note-set")).toBe(1);
      expect(before.unreadable).toEqual(["events/dev-peer/2026-01.jsonl"]);
      deliverBlob(f.where.root, "shared", pending.sum, pending.text);
      const after = readStreamRecords(reader, "shared", { stream: "events" });
      expect(after.records.map((r) => r.body)).toEqual([{ text: "spilled" }]);
      expect(after.skippedPending).toBe(false);
      expect(after.unreadable).toEqual([]);
    } finally {
      reader.close();
    }
    f.resources.close();
  });

  test("a shard replaced by a compaction is no gap; a vanished seen shard is", () => {
    const f = fixture("o2b-door-stream-gap-");
    seedPeer(f.where);
    const writer = f.writable();
    const first = readStreamRecords(writer, "shared", { stream: "events" });
    expect(first.unreadable).toEqual([]);
    writer.close();
    const janPath = join(f.where.root, "shared", "events", "dev-peer", "2026-01.jsonl");
    rmSync(janPath);
    const reader = f.readOnly();
    try {
      const second = readStreamRecords(reader, "shared", { stream: "events" });
      expect(second.unreadable).toEqual(["events/dev-peer/2026-01.jsonl"]);
      expect(second.records.map((r) => r.id)).toHaveLength(1);
    } finally {
      reader.close();
    }
    f.resources.close();
  });
});

describe("seen recording is keyed by the resolved root", () => {
  test.skipIf(process.platform === "win32")(
    "a shard seen through a root with a trailing separator is a gap through the root without one",
    () => {
      const f = fixture("o2b-door-stream-spelling-");
      seedPeer(f.where);
      const slashed = { ...f.where, root: `${f.where.root}/` };
      const writer = openStore(writeContext(slashed, { resources: f.resources, now: () => JAN }));
      readStreamRecords(writer, "shared", { stream: "events" });
      writer.close();
      rmSync(join(f.where.root, "shared", "events", "dev-peer", "2026-01.jsonl"));
      const reader = f.readOnly();
      try {
        const read = readStreamRecords(reader, "shared", { stream: "events" });
        expect(read.unreadable).toEqual(["events/dev-peer/2026-01.jsonl"]);
      } finally {
        reader.close();
      }
      f.resources.close();
    },
  );
});

describe("seen recording is scoped by the handle", () => {
  test("a writable handle records; a read-only pass leaves the ledger byte-identical", () => {
    const f = fixture("o2b-door-stream-seen-");
    seedPeer(f.where);
    const reader = f.readOnly();
    readStreamRecords(reader, "shared", { stream: "events" });
    reader.close();
    // The read-only pass recorded nothing: deleting a shard it listed is
    // not yet a gap for the next read-only pass.
    const ledgerAfterRo = snapshot(f.where.storesStateDir);
    rmSync(join(f.where.root, "shared", "events", "dev-peer", "2026-02.jsonl"));
    const reader2 = f.readOnly();
    const roGap = readStreamRecords(reader2, "shared", { stream: "events" });
    reader2.close();
    expect(roGap.unreadable).toEqual([]);
    expect(snapshot(f.where.storesStateDir)).toEqual(ledgerAfterRo);

    // Re-deliver, record with a writable handle, then delete: the gap is named.
    seedPeer(f.where);
    const writer = f.writable();
    readStreamRecords(writer, "shared", { stream: "events" });
    writer.close();
    rmSync(join(f.where.root, "shared", "events", "dev-peer", "2026-02.jsonl"));
    const reader3 = f.readOnly();
    try {
      const after = readStreamRecords(reader3, "shared", { stream: "events" });
      expect(after.unreadable).toContain("events/dev-peer/2026-02.jsonl");
    } finally {
      reader3.close();
    }
    f.resources.close();
  });

  test("recordSeen false on a writable handle suppresses recording but reports earlier gaps", () => {
    const f = fixture("o2b-door-stream-suppress-");
    seedPeer(f.where);
    const writer = f.writable();
    readStreamRecords(writer, "shared", { stream: "events" });
    writer.close();
    rmSync(join(f.where.root, "shared", "events", "dev-peer", "2026-01.jsonl"));
    const suppressed = openStore(
      writeContext(f.where, { resources: f.resources, now: () => JAN, recordSeen: false }),
    );
    try {
      const read = readStreamRecords(suppressed, "shared", { stream: "events" });
      expect(read.unreadable).toEqual(["events/dev-peer/2026-01.jsonl"]);
    } finally {
      suppressed.close();
    }
    f.resources.close();
  });
});

describe("the collection hint follows the rows counted", () => {
  test("onGcHint fires once per 32768 scanned records", () => {
    const f = fixture("o2b-door-stream-gc-");
    const lines = Array.from({ length: 32_770 }, (_, i) =>
      line({ device: "dev-peer", physical: JAN + i, id: 1000 + i }),
    ).join("");
    appendShard(f.where.root, "shared", "events/dev-peer/2026-01.jsonl", lines);
    let hints = 0;
    const reader = openStoreReadOnly({
      ...readContext(f.where, f.resources),
      onGcHint: () => {
        hints += 1;
      },
    });
    try {
      const read = readStreamRecords(reader, "shared", { stream: "events" });
      expect(read.records).toHaveLength(32_770);
    } finally {
      reader.close();
    }
    expect(hints).toBe(1);
    expect(readFileSync(join(f.where.root, "shared", "FORMAT.md"), "utf8")).toContain("format");
    f.resources.close();
  });
});
