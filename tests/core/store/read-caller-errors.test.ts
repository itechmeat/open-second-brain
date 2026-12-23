/**
 * What a caller's own function throws leaves the store's readers as the
 * same value: the stream reader (through the engine, through its own loop
 * and through kept tails), the reader from recorded positions and the
 * reader of a dream window on both sides of its boundary. None of them
 * names the shard as unreadable for it. And the filters of the log and of
 * a window judge a verified record of an odd shape instead of throwing.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { LOG_EVENT_KIND, PREFERENCE_EVIDENCE_KIND } from "../../../src/core/store/constants.ts";
import type { StorePartition } from "../../../src/core/store-engine/index.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { readShardsFrom, EMPTY_DIGEST } from "../../../src/core/store/read/shards-from.ts";
import { readStreamRecords, type ShardTails } from "../../../src/core/store/read/stream-read.ts";
import { effectiveTimeOf, visibleInView } from "../../../src/core/store/read/read-view.ts";
import type { StoreReadView } from "../../../src/core/store/read/read-view.ts";
import { readStreamViewed } from "../../../src/core/store/read/viewed-read.ts";
import { readStoreLogEventsReport } from "../../../src/core/store/read/log-events.ts";
import { blobLine, line, record } from "../../contract/store-door/fixtures.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "./fixtures/store-env.ts";

const JAN = Date.UTC(2026, 0, 15, 12, 0, 0);
const REL = "events/dev-peer/2026-01.jsonl";
const EVENTS = { stream: "events" } as const;
const PARTITION: StorePartition = "shared";

let env: StoreEnv;

beforeEach(() => {
  env = makeStoreEnv("o2b-caller-errors-", { legacyTree: false });
});
afterEach(() => env.cleanup());

function shardPath(rel: string): string {
  return join(env.storeRoot, PARTITION, ...rel.split("/"));
}

function seed(text: string, rel = REL): string {
  const path = shardPath(rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

function recordLine(id: number): string {
  return line({ device: "dev-peer", physical: JAN + id, id });
}

function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error("nothing was thrown");
}

const own = new Error("the filter's own");
const fail = (): never => {
  throw own;
};

describe("the stream reader", () => {
  test("a filter's error leaves a read the engine answers", () => {
    seed(recordLine(1));
    const read = () => readStreamRecords(env.storeRoot, PARTITION, EVENTS, { keep: fail });
    expect(thrownBy(read)).toBe(own);
  });

  test("a filter's error leaves a read the reader's own loop answers", () => {
    seed(recordLine(1));
    // A partition without a readable identity is never opened by the engine.
    writeFileSync(join(env.storeRoot, PARTITION, "store.json"), "{");
    const read = () => readStreamRecords(env.storeRoot, PARTITION, EVENTS, { keep: fail });
    expect(thrownBy(read)).toBe(own);
  });

  test("a checkpoint's error before a record leaves a read, whichever loop answers it", () => {
    seed(recordLine(1) + recordLine(2));
    const read = () => {
      let calls = 0;
      // The first call is made before the shard is opened.
      const checkpoint = (): void => void ((calls += 1) > 1 && fail());
      return readStreamRecords(env.storeRoot, PARTITION, EVENTS, { checkpoint });
    };
    expect(thrownBy(read)).toBe(own);
    // Without a readable identity the reader's own loop answers, not the engine.
    writeFileSync(join(env.storeRoot, PARTITION, "store.json"), "{");
    expect(thrownBy(read)).toBe(own);
  });

  test("a filter's error on the first read keeps no tail, and the next read is whole", () => {
    seed(recordLine(1) + recordLine(2));
    const tails: ShardTails = new Map();
    const read = (keep?: () => boolean) =>
      readStreamRecords(env.storeRoot, PARTITION, EVENTS, {
        tails,
        ...(keep !== undefined ? { keep } : {}),
      });
    expect(thrownBy(() => read(fail))).toBe(own);
    expect(tails.size).toBe(0);
    const again = read();
    expect(again.records).toHaveLength(2);
    expect(again.unreadable).toEqual([]);
  });

  test("a filter's error on an appended suffix leaves the read, and the next read has every record", () => {
    const path = seed(recordLine(1));
    const tails: ShardTails = new Map();
    const read = (keep?: () => boolean) =>
      readStreamRecords(env.storeRoot, PARTITION, EVENTS, {
        tails,
        ...(keep !== undefined ? { keep } : {}),
      });
    expect(read().records).toHaveLength(1);
    expect(tails.size).toBe(1);
    appendFileSync(path, recordLine(2));
    expect(thrownBy(() => read(fail))).toBe(own);
    const again = read();
    expect(again.records).toHaveLength(2);
    expect(again.unreadable).toEqual([]);
  });
});

describe("the reader from recorded positions", () => {
  test("a filter's error is no gap", () => {
    seed(recordLine(1));
    const read = () =>
      readShardsFrom({
        root: env.storeRoot,
        partitions: [PARTITION],
        streams: [EVENTS],
        positions: [],
        keep: fail,
      });
    expect(thrownBy(read)).toBe(own);
  });
});

describe("the reader of a dream window", () => {
  function viewAt(offset: number): StoreReadView {
    return {
      token: `caller-errors-${offset}`,
      boundary: [
        {
          partition: PARTITION,
          stream: "events",
          device: "dev-peer",
          shard: REL,
          offset,
          prefix_hash: EMPTY_DIGEST,
        },
      ],
      instant: new Date(JAN + 86_400_000),
      effective: new Map(),
    };
  }

  test("a filter's error leaves the read below the boundary", () => {
    const path = seed(recordLine(1));
    const view = viewAt(statSync(path).size);
    const read = () => readStreamViewed(env.storeRoot, PARTITION, EVENTS, view, { keep: fail });
    expect(thrownBy(read)).toBe(own);
  });

  test("a filter's error leaves the read beyond the boundary", () => {
    const path = seed(recordLine(1));
    const view = viewAt(statSync(path).size);
    appendFileSync(path, recordLine(2));
    const second = record({ device: "dev-peer", physical: JAN + 2, id: 2 }).id;
    const keep = (r: StoreRecord): boolean => (r.id === second ? fail() : true);
    const read = () => readStreamViewed(env.storeRoot, PARTITION, EVENTS, view, { keep });
    expect(thrownBy(read)).toBe(own);
  });

  test("a filter's error leaves it for a record beyond the boundary whose body has not arrived", () => {
    const path = seed(recordLine(1));
    const view = viewAt(statSync(path).size);
    const pending = blobLine({ device: "dev-peer", physical: JAN + 2, id: 2 });
    appendFileSync(path, pending.line);
    const second = record({ device: "dev-peer", physical: JAN + 2, id: 2 }).id;
    const keep = (r: StoreRecord): boolean => (r.id === second ? fail() : true);
    const read = () => readStreamViewed(env.storeRoot, PARTITION, EVENTS, view, { keep });
    expect(thrownBy(read)).toBe(own);
  });

  test("an application whose stamp no date can hold is later than the window", () => {
    const evidence = record({
      device: "dev-peer",
      physical: 9_000_000_000_000_000,
      id: 4,
      kind: PREFERENCE_EVIDENCE_KIND,
      body: { pref: "pref-one" },
    });
    const view = viewAt(0);
    expect(() => effectiveTimeOf(view, evidence)).not.toThrow();
    expect(visibleInView(view, evidence)).toBe(false);
    // A window compares the day as text too: a year of more digits begins with `+`.
    expect(effectiveTimeOf(view, evidence)! > new Date(JAN).toISOString()).toBe(true);
  });
});

describe("the log filter", () => {
  test("an event whose type is an object matches no type and hides no other event", () => {
    switchDevice(env.storeRoot);
    const event = (id: number, type: unknown): string =>
      line({
        device: "dev-peer",
        physical: JAN + id,
        id,
        kind: LOG_EVENT_KIND,
        body: {
          event_type: type,
          timestamp: new Date(JAN + id).toISOString(),
          body: {},
        },
      });
    seed(event(1, { toString: null }) + event(2, "apply-evidence"), "log/dev-peer/2026-01.jsonl");
    const read = readStoreLogEventsReport(
      { from: "2026-01-01", to: "2026-01-31" },
      {},
      { eventTypes: new Set(["apply-evidence"]) },
    );
    expect(read?.unreadable).toEqual([]);
    expect(read?.events).toHaveLength(1);
  });
});
