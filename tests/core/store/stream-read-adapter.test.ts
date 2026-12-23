/**
 * The legacy stream reader answers through the engine's stream read and
 * keeps what it answered before: a store the engine open refuses for a
 * reason outside the read partition still reads that partition, and a
 * compaction record that is not a whole compaction (no `into`) does not
 * hide a shard gone since this machine read it.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { chmodSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { appendRecord } from "../../../src/core/store/appender.ts";
import { COMPACTED_KIND, STORE_IDENTITY_FILE } from "../../../src/core/store-engine/index.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "./fixtures/store-env.ts";

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

const NOV = Date.UTC(2026, 10, 6, 9);
const OCT = Date.UTC(2026, 9, 6, 9);
const DEVICE = "dev-b";
const OCT_SHARD = `events/${DEVICE}/2026-10.jsonl`;

function append(e: StoreEnv, kind: string, body: Record<string, unknown>, at: number): string {
  return appendRecord(
    openStore({ root: e.storeRoot, device: DEVICE }),
    { partition: "shared", stream: "events", kind, agent: "t", body },
    { now: () => at },
  ).path;
}

const events = (e: StoreEnv) => readStreamRecords(e.storeRoot, "shared", { stream: "events" });

describe("the legacy stream reader over the engine read", () => {
  test("a corrupt identity of the other partition still reads the asked one", () => {
    env = makeStoreEnv("o2b-adapter-sibling-id-", { legacyTree: false });
    append(env, "note", { text: "kept" }, NOV);
    writeFileSync(join(partitionDir(env.storeRoot, "private"), STORE_IDENTITY_FILE), "{");
    const read = events(env);
    expect(read.records.map((r) => r.body["text"])).toEqual(["kept"]);
    expect(read.unreadable).toEqual([]);
  });

  test("another partition's identity holding JSON null still reads the asked one", () => {
    env = makeStoreEnv("o2b-adapter-sibling-null-", { legacyTree: false });
    append(env, "note", { text: "kept" }, NOV);
    writeFileSync(join(partitionDir(env.storeRoot, "private"), STORE_IDENTITY_FILE), "null\n");
    const read = events(env);
    expect(read.records.map((r) => r.body["text"])).toEqual(["kept"]);
    expect(read.unreadable).toEqual([]);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "another partition's unreadable identity file still reads the asked one",
    () => {
      env = makeStoreEnv("o2b-adapter-sibling-eacces-", { legacyTree: false });
      append(env, "note", { text: "kept" }, NOV);
      const identity = join(partitionDir(env.storeRoot, "private"), STORE_IDENTITY_FILE);
      chmodSync(identity, 0o000);
      try {
        const read = events(env);
        expect(read.records.map((r) => r.body["text"])).toEqual(["kept"]);
        expect(read.unreadable).toEqual([]);
      } finally {
        chmodSync(identity, 0o600);
      }
    },
  );

  test("a shard delivered while the read runs is recorded with the records it returned", () => {
    env = makeStoreEnv("o2b-adapter-listing-race-", { legacyTree: false });
    append(env, "note", { text: "october" }, OCT);
    const late = append(env, "note", { text: "november" }, NOV);
    const aside = `${env.storeRoot}-late.jsonl`;
    renameSync(late, aside);
    const identity = join(partitionDir(env.storeRoot, "shared"), STORE_IDENTITY_FILE);
    const original = fs.readFileSync;
    let delivered = false;
    // The first read of the identity comes after this reader listed the
    // stream and before the engine lists it: sync delivers the shard then.
    const spy = spyOn(fs, "readFileSync").mockImplementation(((
      path: fs.PathOrFileDescriptor,
      options?: unknown,
    ) => {
      if (!delivered && path === identity) {
        delivered = true;
        renameSync(aside, late);
      }
      return original(path, options as never);
    }) as typeof fs.readFileSync);
    let first: ReturnType<typeof events>;
    try {
      first = events(env);
    } finally {
      spy.mockRestore();
    }
    expect(delivered).toBe(true);
    expect(first.records.map((r) => r.body["text"]).toSorted()).toEqual(["november", "october"]);
    rmSync(late);
    expect(events(env).unreadable).toEqual([`events/${DEVICE}/2026-11.jsonl`]);
  });

  /**
   * Read the events while a late shard is delivered after this reader's
   * own listing and before the engine lists the stream, and `meanwhile`
   * runs once: before the engine scans its first shard, or with `after`
   * right after the late shard's record was read.
   */
  function readWithLateShard(
    prefix: string,
    meanwhile: (late: string, aside: string) => void,
    after: "before-scan" | "late-record-read" = "before-scan",
  ) {
    const e = makeStoreEnv(prefix, { legacyTree: false });
    env = e;
    append(e, "note", { text: "october" }, OCT);
    const late = append(e, "note", { text: "november" }, NOV);
    const aside = `${e.storeRoot}-late.jsonl`;
    renameSync(late, aside);
    const identity = join(partitionDir(e.storeRoot, "shared"), STORE_IDENTITY_FILE);
    const original = fs.readFileSync;
    let delivered = false;
    const spy = spyOn(fs, "readFileSync").mockImplementation(((
      path: fs.PathOrFileDescriptor,
      options?: unknown,
    ) => {
      if (!delivered && path === identity) {
        delivered = true;
        renameSync(aside, late);
      }
      return original(path, options as never);
    }) as typeof fs.readFileSync);
    let ran = false;
    try {
      const once = () => {
        if (delivered && !ran) {
          ran = true;
          meanwhile(late, aside);
        }
      };
      const read = readStreamRecords(
        e.storeRoot,
        "shared",
        { stream: "events" },
        after === "before-scan"
          ? { checkpoint: once }
          : {
              keep: (record) => {
                if (record.body["text"] === "november") once();
                return true;
              },
            },
      );
      expect(delivered && ran).toBe(true);
      return { read, late };
    } finally {
      spy.mockRestore();
    }
  }

  test("a shard that appears and is gone again within the read is answered as the tree is now", () => {
    const { read } = readWithLateShard("o2b-adapter-transient-", (late, aside) =>
      renameSync(late, aside),
    );
    // Neither listing of this reader holds the shard and no file stands for
    // it: a read of the tree as it is after the read names nothing either.
    expect(read.records.map((r) => r.body["text"])).toEqual(["october"]);
    expect(read.unreadable).toEqual([]);
    expect(events(env!).unreadable).toEqual([]);
  });

  test("a late shard read by the engine and gone before the second listing returns no record", () => {
    const { read, late } = readWithLateShard(
      "o2b-adapter-late-read-gone-",
      (shard, aside) => renameSync(shard, aside),
      "late-record-read",
    );
    // The engine listed and read the late shard, which was gone again as
    // soon as its record was read, so neither listing of this reader holds
    // it. A record returned from it would sit in no seen ledger, and its
    // loss would go unreported: the read is answered from the tree as it
    // stands, with no record of that shard and no gap, now or later.
    expect(fs.existsSync(late)).toBe(false);
    expect(read.records.map((r) => r.body["text"])).toEqual(["october"]);
    expect(read.unreadable).toEqual([]);
    expect(events(env!).unreadable).toEqual([]);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a late shard whose scan fails while it stands is named unreadable",
    () => {
      const { read, late } = readWithLateShard("o2b-adapter-late-unreadable-", (shard) =>
        chmodSync(shard, 0o000),
      );
      try {
        expect(read.records.map((r) => r.body["text"])).toEqual(["october"]);
        expect(read.unreadable).toEqual([`events/${DEVICE}/2026-11.jsonl`]);
      } finally {
        chmodSync(late, 0o600);
      }
    },
  );

  test("a compaction record with no `into` does not hide a shard gone since it was read", () => {
    env = makeStoreEnv("o2b-adapter-half-compaction-", { legacyTree: false });
    const old = append(env, "note", { text: "old" }, OCT);
    events(env);
    append(env, COMPACTED_KIND, { replaces: [OCT_SHARD] }, NOV);
    rmSync(old);
    expect(events(env).unreadable).toEqual([OCT_SHARD]);
  });
});
