/**
 * Promise 5 of the store engine: reads distinguish verified data from
 * gaps, and preparation converges whatever the delivery order. Every case
 * is a synthetic shard read through a handle or by path.
 */
import { describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";

import { GC_HINT_EVERY } from "../../../src/core/store-engine/index.ts";
import { bodyChecksum } from "../../../src/core/store-engine/index.ts";
import {
  openStoreReadOnly,
  prepareRecords,
  readShard,
  readShardFile,
  scanShard,
  type StoreRecord,
} from "../../../src/core/store-engine/index.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  appendShard,
  blobLine,
  deliverBlob,
  line,
  makeStore,
  place,
  readContext,
  record,
  STORE_A,
} from "./fixtures.ts";

const mkTemp = tempDirs();
const JAN = 1_767_225_600_000;
const REL = "events/dev-a/2026-01.jsonl";

function storeWith(text: string) {
  const where = place(mkTemp, "o2b-door-read-");
  makeStore(where.root, STORE_A);
  const path = appendShard(where.root, "shared", REL, text);
  return { where, path, partitionRoot: join(where.root, "shared") };
}

describe("a shard read tells verified records from gaps", () => {
  test("a torn line in the middle is marked torn, a damaged one is not", () => {
    const first = line({ device: "dev-a", physical: JAN, id: 1 });
    const torn = first.slice(0, 40);
    const damaged = line({ device: "dev-a", physical: JAN + 1, id: 2 }).replace(
      "record 2",
      "record X",
    );
    const last = line({ device: "dev-a", physical: JAN + 2, id: 3 });
    const { path, partitionRoot } = storeWith(`${first}${torn}\n${damaged}${last}`);
    const read = readShardFile(path, { partitionRoot });
    expect(read.records.map((r) => r.record.id)).toHaveLength(2);
    expect(read.diagnostics.map((d) => [d.kind, d.torn === true])).toEqual([
      ["corrupt-line", true],
      ["corrupt-line", false],
    ]);
    expect(read.diagnostics[1]!.reason).toBe("checksum mismatch");
  });

  test("an unfinished last line is held back and read once when it completes", () => {
    const first = line({ device: "dev-a", physical: JAN, id: 4 });
    const second = line({ device: "dev-a", physical: JAN + 1, id: 5 });
    const { where, path, partitionRoot } = storeWith(`${first}${second.slice(0, -1)}`);
    const handle = openStoreReadOnly(readContext(where));
    try {
      const before = readShard(handle, "shared", REL);
      expect(before.records).toHaveLength(1);
      expect(before.nextOffset).toBe(Buffer.byteLength(first));
      expect(before.pendingTailBytes).toBe(Buffer.byteLength(second) - 1);
      expect(before.diagnostics).toEqual([]);
      appendFileSync(path, "\n");
      const after = readShard(handle, "shared", REL, { offset: before.nextOffset });
      expect(after.records.map((r) => r.record.id)).toEqual([
        record({ device: "dev-a", physical: 0, id: 5 }).id,
      ]);
      expect(after.pendingTailBytes).toBe(0);
    } finally {
      handle.close();
    }
    expect(readShardFile(path, { partitionRoot }).records).toHaveLength(2);
  });

  test("a newer version and a record of another device are skipped and named", () => {
    const newer = JSON.stringify({ ...record({ device: "dev-a", physical: JAN, id: 6 }), v: 2 });
    const foreign = line({ device: "dev-b", physical: JAN, id: 7 });
    const ok = line({ device: "dev-a", physical: JAN, id: 8 });
    const { path, partitionRoot } = storeWith(`${newer}\n${foreign}${ok}`);
    const read = readShardFile(path, { partitionRoot });
    expect(read.records).toHaveLength(1);
    expect(read.diagnostics.map((d) => d.kind)).toEqual(["unknown-version", "corrupt-line"]);
    expect(read.diagnostics[1]!.reason).toContain("dev-b");
  });

  test("a body in a blob is pending until the blob is delivered", () => {
    const spilled = blobLine({ device: "dev-a", physical: JAN, id: 9, body: { text: "large" } });
    const { where, path, partitionRoot } = storeWith(spilled.line);
    const pending = readShardFile(path, { partitionRoot });
    expect(pending.records[0]!.bodyState).toBe("pending");
    let counted = 0;
    const handle = openStoreReadOnly(readContext(where));
    try {
      const scan = scanShard(handle, "shared", REL, {}, () => {
        counted += 1;
      });
      expect([scan.records, scan.pending, counted]).toEqual([1, 1, 1]);
      deliverBlob(where.root, "shared", spilled.sum, spilled.text);
      const delivered = readShard(handle, "shared", REL);
      expect(delivered.records[0]!.bodyState).toBe("blob");
      expect(delivered.records[0]!.record.body).toEqual({ text: "large" });
    } finally {
      handle.close();
    }
    expect(readShardFile(path).records[0]!.bodyState).toBe("pending");
  });

  test("a quarantine mark applies on a matching line hash only, with the state directory", () => {
    const bad = line({ device: "dev-a", physical: JAN, id: 10 }).replace("record 10", "record Y");
    const good = line({ device: "dev-a", physical: JAN, id: 11 });
    const { where, path, partitionRoot } = storeWith(`${bad}${good}`);
    const ledger = (sha256: string) => {
      const key = createHash("sha256").update(resolve(where.root)).digest("hex").slice(0, 32);
      const dir = join(where.storesStateDir, "shard-quarantine");
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, `${key}.json`),
        JSON.stringify({
          version: 1,
          lines: [
            {
              partition: "shared",
              shard: REL,
              offset: 0,
              sha256,
              kind: "corrupt-line",
              reason: "a test",
              quarantined_at: "2026-01-01T00:00:00Z",
            },
          ],
        }),
      );
    };
    ledger(createHash("sha256").update(bad).digest("hex"));
    const marked = readShardFile(path, { partitionRoot, storesStateDir: where.storesStateDir });
    expect(marked.diagnostics[0]!.quarantined).toBe(true);
    expect(readShardFile(path, { partitionRoot }).diagnostics[0]!.quarantined).toBeUndefined();
    ledger("0".repeat(64));
    const stale = readShardFile(path, { partitionRoot, storesStateDir: where.storesStateDir });
    expect(stale.diagnostics[0]!.quarantined).toBeUndefined();
  });

  test("offsets and limits bound a read, and an offset past the end is named", () => {
    const lines = [1, 2, 3].map((n) => line({ device: "dev-a", physical: JAN + n, id: 20 + n }));
    const { path } = storeWith(lines.join(""));
    const firstEnd = Buffer.byteLength(lines[0]!);
    expect(readShardFile(path, { offset: firstEnd }).records).toHaveLength(2);
    expect(readShardFile(path, { until: firstEnd * 2 }).records).toHaveLength(2);
    const past = readShardFile(path, { offset: firstEnd * 10 });
    expect(past.diagnostics.map((d) => d.kind)).toEqual(["offset-past-end"]);
  });
});

function permutations<T>(items: ReadonlyArray<T>, limit: number): T[][] {
  const out: T[][] = [];
  const walk = (rest: T[], acc: T[]): void => {
    if (out.length >= limit) return;
    if (rest.length === 0) {
      out.push(acc);
      return;
    }
    rest.forEach((item, i) => walk([...rest.slice(0, i), ...rest.slice(i + 1)], [...acc, item]));
  };
  walk([...items], []);
  return out;
}

describe("a handle read hints the collector", () => {
  test("once per scan for every GC_HINT_EVERY records it hands on", () => {
    const one = line({ device: "dev-a", physical: JAN, id: 1 });
    const { where } = storeWith(one.repeat(GC_HINT_EVERY + 1));
    let hints = 0;
    const handle = openStoreReadOnly({ ...readContext(where), onGcHint: () => (hints += 1) });
    let handed = 0;
    scanShard(handle, "shared", REL, {}, () => (handed += 1));
    expect([handed, hints]).toEqual([GC_HINT_EVERY + 1, 1]);
    expect(readShard(handle, "shared", REL).records).toHaveLength(GC_HINT_EVERY + 1);
    expect(hints).toBe(2);
    handle.close();
  });
});

describe("preparation converges whatever the delivery order", () => {
  const base = record({ device: "dev-a", physical: JAN, id: 30, body: { n: 1 } });
  const conflicting: StoreRecord = { ...base, body: { n: 2 }, sum: bodyChecksum({ n: 2 }) };
  const sameBody = record({ device: "dev-b", physical: JAN, id: 31, body: { n: 1 } });
  const later = record({ device: "dev-a", physical: JAN + 5, id: 32 });
  const spilled = JSON.parse(
    blobLine({ device: "dev-c", physical: JAN, id: 33 }).line,
  ) as StoreRecord;
  const delivery = [base, base, conflicting, sameBody, later, later, spilled];

  test("the same winners, order, pending records, conflicts and duplicate counts", () => {
    const expected = prepareRecords(delivery);
    expect(expected.records.map((r) => r.id)).toEqual([base.id, sameBody.id, later.id]);
    expect(expected.pending.map((r) => r.id)).toEqual([spilled.id]);
    expect(expected.conflicts).toEqual([{ id: base.id, versions: 2 }]);
    expect(expected.duplicates).toBe(2);
    for (const order of [...permutations(delivery, 400), delivery.toReversed()]) {
      expect(prepareRecords(order)).toEqual(expected);
    }
  });
});
