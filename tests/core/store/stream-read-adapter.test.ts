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
import { COMPACTED_KIND, STORE_IDENTITY_FILE } from "../../../src/core/store/constants.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { partitionDir } from "../../../src/core/store/store-paths.ts";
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

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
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

  test("a compaction record with no `into` does not hide a shard gone since it was read", () => {
    env = makeStoreEnv("o2b-adapter-half-compaction-", { legacyTree: false });
    const old = append(env, "note", { text: "old" }, OCT);
    events(env);
    append(env, COMPACTED_KIND, { replaces: [OCT_SHARD] }, NOV);
    rmSync(old);
    expect(events(env).unreadable).toEqual([OCT_SHARD]);
  });
});
