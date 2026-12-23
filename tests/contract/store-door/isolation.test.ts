/**
 * Promise 6, restated for the completed door (design Decision 6): the
 * explicit state the door runs under is the whole state it has. Two
 * stores interleaved in one process keep separate clocks, floors,
 * ledgers and prefix memories; a copied store identity at another root
 * is another store to a floor; a sibling handle's close touches
 * nothing; changing the process environment between operations changes
 * nothing; and a closed handle or resource refuses every operation.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { DEVICE_ID_ENV } from "../../../src/core/config.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import {
  appendRecord,
  createStoreResources,
  listShards,
  observedClockFloor,
  openStore,
  openStoreReadOnly,
  readShard,
  readStreamRecords,
  scanShard,
  StoreClosedError,
} from "../../../src/core/store-engine/index.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  appendShard,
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
const REL = "events/dev-a/2026-01.jsonl";

const savedEnv = new Map<string, string | undefined>();
afterEach(() => {
  for (const [name, value] of savedEnv) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  savedEnv.clear();
});

function input(text: string) {
  return {
    partition: "shared" as const,
    stream: "events" as const,
    kind: "note-set",
    agent: "tester",
    body: { text },
  };
}

describe("two stores in one process", () => {
  test("interleaved appends, reads, refusals and closes never cross", () => {
    const a = place(mkTemp, "o2b-door-iso-a-");
    const b = place(mkTemp, "o2b-door-iso-b-");
    initDoor(a, { storeId: STORE_A });
    initDoor(b, { partitions: ["shared"], storeId: STORE_A });
    const resA = createStoreResources();
    const resB = createStoreResources();
    const ha = openStore(writeContext(a, { resources: resA, now: () => JAN }));
    const hb = openStore(writeContext(b, { resources: resB, now: () => JAN }));
    try {
      const ra = appendRecord(ha, input("in a"));
      const rb = appendRecord(hb, input("in b"));
      expect(ra.path).toContain(join(a.root, "shared"));
      expect(rb.path).toContain(join(b.root, "shared"));
      // B does not hold private: refusal writes nothing in either store.
      const beforeA = snapshot(a.root);
      const beforeB = snapshot(b.root);
      expect(() => appendRecord(hb, { ...input("refused"), partition: "private" })).toThrow();
      expect(snapshot(a.root)).toEqual(beforeA);
      expect(snapshot(b.root)).toEqual(beforeB);
      // Reads see only their own store's lines.
      expect(readShard(ha, "shared", REL).records.map((r) => r.record.body)).toEqual([
        { text: "in a" },
      ]);
      expect(readShard(hb, "shared", REL).records.map((r) => r.record.body)).toEqual([
        { text: "in b" },
      ]);
      // Closing A leaves B appendable.
      ha.close();
      const rb2 = appendRecord(hb, input("still b"));
      expect(rb2.record.body).toEqual({ text: "still b" });
    } finally {
      ha.close();
      hb.close();
      resA.close();
      resB.close();
    }
  });

  test("a copied identity at another root has its own floor", () => {
    const a = place(mkTemp, "o2b-door-iso-copy-a-");
    initDoor(a, { storeId: STORE_A });
    const bRoot = join(a.root, "..", "copy-store");
    cpSync(a.root, bRoot, { recursive: true });
    const b = { root: bRoot, storesStateDir: a.storesStateDir };
    const resources = createStoreResources();
    appendShard(
      a.root,
      "shared",
      "events/dev-peer/2026-01.jsonl",
      line({ device: "dev-peer", physical: JAN + 3_600_000, id: 55 }),
    );
    const reader = openStoreReadOnly(readContext(a, resources));
    readShard(reader, "shared", "events/dev-peer/2026-01.jsonl");
    reader.close();
    const floorA = observedClockFloor(resources, { ...a, storeId: STORE_A });
    const floorB = observedClockFloor(resources, { ...b, storeId: STORE_A });
    expect(floorA?.physical).toBe(JAN + 3_600_000);
    expect(floorB).toBeNull();
    resources.close();
  });

  test("changing the process environment between operations changes nothing", () => {
    const a = place(mkTemp, "o2b-door-iso-env-");
    initDoor(a, { storeId: STORE_A });
    const resources = createStoreResources();
    const handle = openStore(writeContext(a, { resources, now: () => JAN }));
    try {
      appendRecord(handle, input("before"));
      for (const name of ["XDG_STATE_HOME", STORE_ROOT_ENV, DEVICE_ID_ENV]) {
        if (!savedEnv.has(name)) savedEnv.set(name, process.env[name]);
        process.env[name] = join(a.root, "..", "decoy");
      }
      const second = appendRecord(handle, input("after"));
      expect(second.path).toContain(join(a.root, "shared"));
      const read = readStreamRecords(handle, "shared", { stream: "events" });
      expect(read.records.map((r) => r.body)).toEqual([{ text: "before" }, { text: "after" }]);
      expect(existsSync(join(a.root, "..", "decoy"))).toBe(false);
    } finally {
      handle.close();
      resources.close();
    }
  });
});

describe("siblings, closes and prefixes", () => {
  test("a read-only sibling's close flushes nothing; the writer's close flushes", () => {
    const a = place(mkTemp, "o2b-door-iso-prefix-");
    initDoor(a, { storeId: STORE_A });
    const resources = createStoreResources();
    const nowCell = { ms: JAN };
    const writer = openStore(
      writeContext(a, { resources, now: () => nowCell.ms, prefixTrust: "persistent" }),
    );
    appendRecord(writer, input("seed"));
    const deviceStateDir = join(a.storesStateDir, STORE_A);
    const memoryFiles = () =>
      existsSync(deviceStateDir)
        ? readdirSync(deviceStateDir).filter((n) => n.startsWith("verified-prefixes"))
        : [];
    const memoryFile = join(deviceStateDir, "verified-prefixes.json");
    scanShard(writer, "shared", REL, {}, () => {});
    const reader = openStoreReadOnly(readContext(a, resources, "persistent"));
    scanShard(reader, "shared", REL, {}, () => {});
    reader.close();
    expect(memoryFiles()).toEqual([]);
    writer.close();
    expect(memoryFiles()).toHaveLength(1);
    void memoryFile;
    resources.close();
  });

  test("every operation refuses after close; resources refuse a new open", () => {
    const a = place(mkTemp, "o2b-door-iso-closed-");
    initDoor(a, { storeId: STORE_A });
    const resources = createStoreResources();
    const handle = openStore(writeContext(a, { resources, now: () => JAN }));
    const reader = openStoreReadOnly(readContext(a, resources));
    handle.close();
    reader.close();
    expect(() => handle.close()).not.toThrow();
    expect(() => appendRecord(handle, input("x"))).toThrow(StoreClosedError);
    expect(() => listShards(handle, "shared", { stream: "events" })).toThrow(StoreClosedError);
    expect(() => readShard(handle, "shared", REL)).toThrow(StoreClosedError);
    expect(() => scanShard(handle, "shared", REL, {}, () => {})).toThrow(StoreClosedError);
    expect(() => readStreamRecords(handle, "shared", { stream: "events" })).toThrow(
      StoreClosedError,
    );
    expect(() => readStreamRecords(reader, "shared", { stream: "events" })).toThrow(
      StoreClosedError,
    );
    resources.close();
    expect(() => openStore(writeContext(a, { now: () => JAN }))).not.toThrow();
    const closed = createStoreResources();
    closed.close();
    expect(() => openStore(writeContext(a, { resources: closed, now: () => JAN }))).toThrow(
      StoreClosedError,
    );
    expect(() => openStoreReadOnly(readContext(a, closed))).toThrow(StoreClosedError);
  });
});
