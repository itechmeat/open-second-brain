/**
 * Promise 6 of the store engine, as far as Part 1 names it: handles and
 * resource objects isolate state and release it. Two stores and a decoy
 * configured as the process default are read in alternation through one
 * resource object; floors, prefix memories and closes stay with the object
 * and the handle they belong to, and the legacy files share the legacy
 * default resource object with any handle given it.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { appendRecord } from "../../../src/core/store/appender.ts";
import {
  legacyFloorStore,
  legacyStoreResources,
  observedClockFloor as legacyFloor,
} from "../../../src/core/store/clock-floor.ts";
import { compareHlc } from "../../../src/core/store-engine/index.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import {
  readShard as legacyReadShard,
  scanShard as legacyScanShard,
} from "../../../src/core/store/reader.ts";
import { verifiedPrefixStats as legacyStats } from "../../../src/core/store/verified-prefixes.ts";
import {
  createStoreResources,
  flushVerifiedPrefixes,
  listShards,
  noteObservedClock,
  observedClockFloor,
  openStoreReadOnly,
  parseHlc,
  readShard,
  readShardFile,
  scanShard,
  StoreClosedError,
  verifiedPrefixStats,
} from "../../../src/core/store-engine/index.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  appendShard,
  line,
  makeStore,
  place,
  readContext,
  snapshot,
  STORE_A,
  STORE_B,
  STORE_C,
} from "./fixtures.ts";

const mkTemp = tempDirs();
const JAN = 1_767_225_600_000;
const REL = "events/dev-a/2026-01.jsonl";
const ENV = ["OPEN_SECOND_BRAIN_STORE_ROOT", "XDG_STATE_HOME", "LOCALAPPDATA"] as const;
const saved = ENV.map((name) => [name, process.env[name]] as const);
afterEach(() => {
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function storeOf(storeId: string, stamps: ReadonlyArray<number>, id: number) {
  const where = place(mkTemp, "o2b-door-iso-");
  makeStore(where.root, storeId, ["shared"]);
  stamps.forEach((physical, i) => {
    appendShard(where.root, "shared", REL, line({ device: "dev-a", physical, id: id + i }));
  });
  return where;
}

describe("two stores and a decoy in one process", () => {
  test("each read returns its own records and raises only its own floor", () => {
    const a = storeOf(STORE_A, [JAN, JAN + 9_000], 100);
    const b = storeOf(STORE_B, [JAN + 4_000], 200);
    const decoy = storeOf(STORE_C, [JAN + 99_000], 300);
    const decoyBefore = snapshot(join(decoy.root, ".."));
    const resources = createStoreResources();
    const other = createStoreResources();
    process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = decoy.root;
    process.env["XDG_STATE_HOME"] = join(decoy.storesStateDir, "..");
    const ha = openStoreReadOnly(readContext(a, resources));
    const hb = openStoreReadOnly(readContext(b, resources));
    try {
      expect(readShard(ha, "shared", REL).records.map((r) => r.record.body)).toEqual([
        { text: "record 100" },
        { text: "record 101" },
      ]);
      process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = b.root;
      expect(() => readShard(hb, "private", REL)).toThrow();
      expect(readShard(hb, "shared", REL).records.map((r) => r.record.body)).toEqual([
        { text: "record 200" },
      ]);
      ha.close();
      process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = a.root;
      const again = openStoreReadOnly(readContext(a, resources));
      expect(listShards(again, "shared", { stream: "events" }).map((e) => e.path)).toEqual([
        join(a.root, "shared", ...REL.split("/")),
      ]);
      again.close();
    } finally {
      ha.close();
      hb.close();
    }
    expect(observedClockFloor(resources, { ...a, storeId: STORE_A })?.physical).toBe(JAN + 9_000);
    expect(observedClockFloor(resources, { ...b, storeId: STORE_B })?.physical).toBe(JAN + 4_000);
    expect(observedClockFloor(resources, { ...decoy, storeId: STORE_C })).toBeNull();
    expect(observedClockFloor(other, { ...a, storeId: STORE_A })).toBeNull();
    expect(snapshot(join(decoy.root, ".."))).toEqual(decoyBefore);
    resources.close();
    other.close();
  });

  test("a copy under another root and one root under two state bases keep separate floors", () => {
    const a = storeOf(STORE_A, [JAN + 7_000], 400);
    const copy = place(mkTemp, "o2b-door-copy-");
    cpSync(a.root, copy.root, { recursive: true });
    const secondState = { root: a.root, storesStateDir: join(copy.storesStateDir, "..", "b") };
    const resources = createStoreResources();
    const handle = openStoreReadOnly(readContext(a, resources));
    readShard(handle, "shared", REL);
    handle.close();
    expect(observedClockFloor(resources, { ...a, storeId: STORE_A })?.physical).toBe(JAN + 7_000);
    expect(observedClockFloor(resources, { ...copy, storeId: STORE_A })).toBeNull();
    expect(observedClockFloor(resources, { ...secondState, storeId: STORE_A })).toBeNull();
    resources.close();
  });

  test("a read writes no clock and takes no lock: the state directory is left as it was", () => {
    const a = storeOf(STORE_A, [JAN], 500);
    const before = snapshot(join(a.storesStateDir, ".."));
    const handle = openStoreReadOnly(readContext(a));
    readShard(handle, "shared", REL);
    handle.close();
    expect(snapshot(join(a.storesStateDir, ".."))).toEqual(before);
  });
});

const lines = (n: number, id: number) =>
  Array.from({ length: n }, (_, i) =>
    line({ device: "dev-a", physical: JAN + i, id: id + i }),
  ).join("");

describe("prefix trust follows the mode chosen for each read", () => {
  test("off counts nothing; once trusts what the same object verified, a new object nothing", () => {
    const a = storeOf(STORE_A, [], 0);
    appendShard(a.root, "shared", REL, lines(5, 600));
    const resources = createStoreResources();
    const off = openStoreReadOnly(readContext(a, resources, "off"));
    readShard(off, "shared", REL);
    off.close();
    expect(verifiedPrefixStats(resources)).toEqual({
      trustedLines: 0,
      verifiedLines: 0,
      prefixHashes: 0,
      remembered: 0,
    });
    const before = snapshot(join(a.storesStateDir, ".."));
    const once = openStoreReadOnly(readContext(a, resources, "once"));
    readShard(once, "shared", REL);
    expect(verifiedPrefixStats(resources)).toMatchObject({ verifiedLines: 5, remembered: 1 });
    readShard(once, "shared", REL);
    expect(verifiedPrefixStats(resources).trustedLines).toBe(5);
    once.close();
    const fresh = createStoreResources();
    const later = openStoreReadOnly(readContext(a, fresh, "once"));
    readShard(later, "shared", REL);
    later.close();
    expect(verifiedPrefixStats(fresh)).toMatchObject({ trustedLines: 0, verifiedLines: 5 });
    expect(snapshot(join(a.storesStateDir, ".."))).toEqual(before);
  });

  test("persistent trust is written by a flush, consulted by a read-only handle, never written by it", () => {
    const a = storeOf(STORE_A, [], 0);
    const shard = appendShard(a.root, "shared", REL, lines(4, 700));
    const writer = createStoreResources();
    const partitionRoot = join(a.root, "shared");
    readShardFile(shard, {
      partitionRoot,
      storesStateDir: a.storesStateDir,
      trust: { resources: writer, prefixTrust: "persistent" },
    });
    flushVerifiedPrefixes(writer);
    const stateDir = join(a.storesStateDir, STORE_A);
    const files = readdirSync(stateDir).filter((n) => n.startsWith("verified-prefixes-"));
    expect(files).toHaveLength(1);
    const memory = join(stateDir, files[0]!);
    const written = readFileSync(memory, "utf8");
    appendFileSync(shard, lines(1, 710));
    const reader = createStoreResources();
    const handle = openStoreReadOnly(readContext(a, reader, "persistent"));
    readShard(handle, "shared", REL);
    handle.close();
    flushVerifiedPrefixes(reader);
    expect(verifiedPrefixStats(reader)).toMatchObject({ trustedLines: 4, verifiedLines: 1 });
    expect(readFileSync(memory, "utf8")).toBe(written);
    expect(verifiedPrefixStats(createStoreResources()).trustedLines).toBe(0);
  });
});

describe("close", () => {
  test("is harmless twice, ends every operation of its handle and leaves a sibling working", () => {
    const a = storeOf(STORE_A, [JAN], 800);
    const resources = createStoreResources();
    const closed = openStoreReadOnly(readContext(a, resources));
    const sibling = openStoreReadOnly(readContext(a, resources));
    closed.close();
    closed.close();
    expect(() => listShards(closed, "shared", { stream: "events" })).toThrow(StoreClosedError);
    expect(() => readShard(closed, "shared", REL)).toThrow(StoreClosedError);
    expect(() => scanShard(closed, "shared", REL, {}, () => {})).toThrow(StoreClosedError);
    expect(readShard(sibling, "shared", REL).records).toHaveLength(1);
    expect(() => readShard({ ...sibling } as typeof sibling, "shared", REL)).toThrow(TypeError);
    resources.close();
    resources.close();
    expect(() => readShard(sibling, "shared", REL)).toThrow(StoreClosedError);
    expect(() => verifiedPrefixStats(resources)).toThrow(StoreClosedError);
    expect(() => observedClockFloor(resources, { ...a, storeId: STORE_A })).toThrow(
      StoreClosedError,
    );
    sibling.close();
  });
});

describe("the legacy files share the legacy default resource object", () => {
  test("a legacy read raises the floor a door call on that object sees; a direct path read none", () => {
    const peer = JAN + 3_600_000;
    const a = storeOf(STORE_A, [peer], 900);
    const b = storeOf(STORE_A, [peer], 950);
    const shared = legacyStoreResources();
    legacyReadShard(join(a.root, "shared", ...REL.split("/")), {
      partitionRoot: join(a.root, "shared"),
    });
    const storeA = legacyFloorStore(a.root);
    expect(storeA?.storeId).toBe(STORE_A);
    expect(observedClockFloor(shared, storeA!)?.physical).toBe(peer);
    expect(observedClockFloor(createStoreResources(), storeA!)).toBeNull();
    readShardFile(join(b.root, "shared", ...REL.split("/")), {
      partitionRoot: join(b.root, "shared"),
      trust: { resources: shared, prefixTrust: "once" },
    });
    expect(observedClockFloor(shared, legacyFloorStore(b.root)!)).toBeNull();
    expect(parseHlc(`${peer}.0`)?.physical).toBe(peer);
  });

  test("a handle given that object counts in the legacy prefix statistics", () => {
    const a = storeOf(STORE_A, [JAN, JAN + 1], 990);
    const before = legacyStats().verifiedLines;
    const handle = openStoreReadOnly(readContext(a, legacyStoreResources(), "once"));
    readShard(handle, "shared", REL);
    handle.close();
    expect(legacyStats().verifiedLines).toBe(before + 2);
    expect(existsSync(join(a.storesStateDir, STORE_A))).toBe(false);
  });
});

describe("a legacy reader keeps the receive rule", () => {
  test("a write after a legacy read orders after the stamp it read; after a path read alone it does not", () => {
    const wall = JAN + 86_400_000;
    const peer = wall + 3_600_000;
    const appended = (legacy: boolean): number => {
      const root = join(mkTemp("o2b-door-receive-"), "store");
      initStore({ root });
      const peerShard = appendShard(
        root,
        "shared",
        "events/dev-p/2026-01.jsonl",
        line({ device: "dev-p", physical: peer, id: 1 }),
      );
      const partitionRoot = join(root, "shared");
      if (legacy) legacyReadShard(peerShard, { partitionRoot });
      else readShardFile(peerShard, { partitionRoot });
      const handle = openStore({ root, device: "dev-z" });
      const result = appendRecord(
        handle,
        {
          partition: "shared",
          stream: "events",
          kind: "note-set",
          agent: "tester",
          body: { n: 1 },
        },
        { now: () => wall },
      );
      return compareHlc(parseHlc(result.record.hlc)!, { physical: peer, counter: 0 });
    };
    expect(appended(true)).toBeGreaterThan(0);
    expect(appended(false)).toBeLessThan(0);
  });

  test("a write orders after a legacy read made while the store identity could not be read", () => {
    const wall = JAN + 86_400_000;
    const peer = wall + 3_600_000;
    const root = join(mkTemp("o2b-door-receive-"), "store");
    initStore({ root });
    const peerShard = appendShard(
      root,
      "shared",
      "events/dev-p/2026-01.jsonl",
      line({ device: "dev-p", physical: peer, id: 1 }),
    );
    const identity = join(root, "shared", "store.json");
    const text = readFileSync(identity, "utf8");
    writeFileSync(identity, "{ not json");
    legacyReadShard(peerShard, { partitionRoot: join(root, "shared") });
    expect(legacyFloorStore(root)).toBeNull();
    // The identity is readable again by the time the store is opened for writing.
    writeFileSync(identity, text);
    const handle = openStore({ root, device: "dev-z" });
    const result = appendRecord(
      handle,
      { partition: "shared", stream: "events", kind: "note-set", agent: "tester", body: { n: 1 } },
      { now: () => wall },
    );
    expect(
      compareHlc(parseHlc(result.record.hlc)!, { physical: peer, counter: 0 }),
    ).toBeGreaterThan(0);
  });
});

describe("a floor is the resource object's own", () => {
  test("a caller that changes its stamp afterwards lowers nothing, and the floor handed out is fixed", () => {
    const a = storeOf(STORE_A, [], 0);
    const store = { ...a, storeId: STORE_A };
    const resources = createStoreResources();
    const clock = { physical: JAN, counter: 7 };
    noteObservedClock(resources, store, clock);
    clock.counter = 0;
    expect(observedClockFloor(resources, store)).toEqual({
      physical: JAN,
      counter: 7,
    });
    const floor = observedClockFloor(resources, store) as {
      physical: number;
      counter: number;
    };
    expect(() => {
      floor.counter = 0;
    }).toThrow(TypeError);
    expect(observedClockFloor(resources, store)).toEqual({
      physical: JAN,
      counter: 7,
    });
    noteObservedClock(resources, store, { physical: JAN - 1, counter: 9 });
    expect(observedClockFloor(resources, store)).toEqual({
      physical: JAN,
      counter: 7,
    });
    resources.close();
  });
});

describe("a legacy floor survives an identity that cannot be read", () => {
  test("a store identity made unreadable after the read keeps the floor of the root", () => {
    const peer = JAN + 7_200_000;
    const a = storeOf(STORE_A, [peer], 400);
    process.env["XDG_STATE_HOME"] = join(a.storesStateDir, "..");
    legacyReadShard(join(a.root, "shared", ...REL.split("/")), {
      partitionRoot: join(a.root, "shared"),
    });
    expect(legacyFloor(a.root)?.physical).toBe(peer);
    writeFileSync(join(a.root, "shared", "store.json"), "{ not json");
    expect(legacyFloorStore(a.root)).toBeNull();
    expect(legacyFloor(a.root)?.physical).toBe(peer);
  });

  test("a record read after the identity appears in a scan raises the store's floor first", () => {
    const peer = JAN + 10_800_000;
    const a = storeOf(STORE_A, [peer, JAN], 500);
    process.env["XDG_STATE_HOME"] = join(a.storesStateDir, "..");
    const identity = join(a.root, "shared", "store.json");
    const text = readFileSync(identity, "utf8");
    writeFileSync(identity, "{ not json");
    const seen: Array<number | null> = [];
    legacyScanShard(
      join(a.root, "shared", ...REL.split("/")),
      { partitionRoot: join(a.root, "shared") },
      () => {
        const store = legacyFloorStore(a.root);
        seen.push(
          store === null
            ? null
            : (observedClockFloor(legacyStoreResources(), store)?.physical ?? -1),
        );
        // The identity is written back between the first record and the second.
        writeFileSync(identity, text);
      },
    );
    expect(seen).toEqual([null, peer]);
  });
});
