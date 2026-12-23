/**
 * Promises 1, 3 and 4 of the store engine and the failure boundaries of
 * design Decision 6, through the door: appends belong to their device and
 * partition, acknowledged sends survive restart and order after admissible
 * reads, a batch refused before publication writes nothing, a partial
 * batch names its completed inputs after close, and a legacy lock holder
 * and an engine append meet under one stale rule in both directions.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";

import { appendRecord as legacyAppendRecord } from "../../../src/core/store/appender.ts";
import { buildRecord } from "../../../src/core/store/envelope.ts";
import { withLocalLock } from "../../../src/core/store/local-lock.ts";
import { readShard as legacyReadShard } from "../../../src/core/store/reader.ts";
import { shardLockTarget } from "../../../src/core/store/store-paths.ts";
import {
  appendedBeforeFailure,
  appendedByThisProcess,
  appendRecord,
  appendRecords,
  compareHlc,
  createStoreResources,
  EnvelopeError,
  HLC_MAX_DRIFT_MS,
  LockBusyError,
  openStore,
  openStoreReadOnly,
  ownAppendCount,
  PartitionUnavailableError,
  parseHlc,
  listShards,
  readSavedClock,
  readShard,
  RelocatedStoreUnavailableError,
  StoreClosedError,
  StoreUnsafePathError,
  type AppendInput,
  type StoreHandle,
  type StoreResources,
} from "../../../src/core/store-engine/index.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  appendShard,
  initDoor,
  line,
  place,
  readContext,
  recordId,
  snapshot,
  STORE_A,
  STORE_C,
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

/** A short lock budget for the contention cases, restored after each. */
function lockBudget(ms: number): void {
  for (const name of ["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"]) {
    if (!savedEnv.has(name)) savedEnv.set(name, process.env[name]);
    process.env[name] = String(ms);
  }
}

function input(over: Partial<AppendInput> = {}): AppendInput {
  return {
    partition: "shared",
    stream: "events",
    kind: "note-set",
    agent: "tester",
    body: { text: "hello" },
    ...over,
  };
}

/** A place with a store both partitions hold, a mutable clock and its resources. */
function fixture(
  prefix: string,
  partitions: ReadonlyArray<"shared" | "private"> = ["shared", "private"],
) {
  const where = place(mkTemp, prefix);
  initDoor(where, { partitions, storeId: STORE_A });
  const resources = createStoreResources();
  let nowMs = JAN;
  const open = (extra: Parameters<typeof writeContext>[1] = {}): StoreHandle =>
    openStore(writeContext(where, { resources, now: () => nowMs, ...extra }));
  return {
    where,
    resources,
    open,
    setNow: (ms: number) => {
      nowMs = ms;
    },
  };
}

describe("an append belongs to its device and partition", () => {
  test("one append is readable through the door and through the legacy reader", () => {
    const f = fixture("o2b-door-append-basic-");
    const handle = f.open();
    try {
      const result = appendRecord(handle, input());
      expect(result.rel).toBe(REL);
      expect(result.path).toBe(join(f.where.root, "shared", ...REL.split("/")));
      expect(result.spilled).toBe(false);
      expect(result.record.device).toBe("dev-a");
      expect(result.record.hlc).toBe(`${JAN}.0`);
      expect(readShard(handle, "shared", REL).records.map((r) => r.record)).toEqual([
        result.record,
      ]);
    } finally {
      handle.close();
    }
    const legacy = legacyReadShard(join(f.where.root, "shared", ...REL.split("/")));
    expect(legacy.records.map((r) => r.record.body)).toEqual([{ text: "hello" }]);
    f.resources.close();
  });

  test("UTC month rollover puts each send in its month's shard", () => {
    const f = fixture("o2b-door-append-month-");
    const handle = f.open();
    try {
      f.setNow(Date.UTC(2026, 11, 31, 23, 59, 59));
      const dec = appendRecord(handle, input());
      f.setNow(Date.UTC(2027, 0, 1, 0, 0, 1));
      const jan = appendRecord(handle, input({ body: { text: "new year" } }));
      expect(dec.rel).toBe("events/dev-a/2026-12.jsonl");
      expect(jan.rel).toBe("events/dev-a/2027-01.jsonl");
    } finally {
      handle.close();
    }
    f.resources.close();
  });

  test("a named ledger goes deeper; a malformed ledger name writes nothing", () => {
    const f = fixture("o2b-door-append-ledger-");
    const handle = f.open();
    try {
      const ok = appendRecord(handle, input({ stream: "ledgers", ledger: "pending" }));
      expect(ok.rel).toBe("ledgers/pending/dev-a/2026-01.jsonl");
      const before = snapshot(f.where.root);
      expect(() =>
        appendRecord(handle, input({ stream: "ledgers", ledger: "Pending!" })),
      ).toThrow();
      expect(snapshot(f.where.root)).toEqual(before);
    } finally {
      handle.close();
    }
    f.resources.close();
  });

  test("a stream the reader does not know, or a ledger name off the ledgers stream, writes nothing", () => {
    const f = fixture("o2b-door-append-stream-");
    const handle = f.open();
    try {
      const before = snapshot(join(f.where.root, ".."));
      for (const bad of [
        { stream: "event" },
        { stream: "events", ledger: "pending" },
        { stream: "ledgers" },
      ]) {
        expect(() => appendRecord(handle, input(bad as Partial<AppendInput>))).toThrow(TypeError);
      }
      expect(snapshot(join(f.where.root, ".."))).toEqual(before);
    } finally {
      handle.close();
    }
    f.resources.close();
  });

  test("a line at the cap stays inline and one byte over spills its body into a blob", () => {
    const f = fixture("o2b-door-append-cap-");
    const handle = f.open();
    try {
      const probe = buildRecord({
        hlc: { physical: JAN, counter: 0 },
        device: "dev-a",
        agent: "tester",
        kind: "note-set",
        body: { text: "" },
        id: recordId(900),
      });
      const overhead = Buffer.byteLength(`${JSON.stringify(probe)}\n`);
      const cap = 16 * 1024;
      const atCap = appendRecord(handle, input({ body: { text: "x".repeat(cap - overhead) } }));
      expect(atCap.spilled).toBe(false);
      const over = appendRecord(handle, input({ body: { text: "y".repeat(cap - overhead + 1) } }));
      expect(over.spilled).toBe(true);
      const read = readShard(handle, "shared", REL);
      expect(read.records.map((r) => r.record.body)).toEqual([
        { text: "x".repeat(cap - overhead) },
        { text: "y".repeat(cap - overhead + 1) },
      ]);
      expect(read.records.map((r) => r.bodyState)).toEqual(["inline", "blob"]);
    } finally {
      handle.close();
    }
    f.resources.close();
  });

  test("an invalid kind refuses with EnvelopeError and writes no line", () => {
    const f = fixture("o2b-door-append-kind-");
    const handle = f.open();
    try {
      const before = snapshot(f.where.root);
      expect(() => appendRecord(handle, input({ kind: "Bad Kind" }))).toThrow(EnvelopeError);
      expect(snapshot(f.where.root)).toEqual(before);
    } finally {
      handle.close();
    }
    f.resources.close();
  });

  test("an invalid kind may use stamps up, and publishes neither a line nor its spilled body", () => {
    const f = fixture("o2b-door-append-kind-stamps-");
    const handle = f.open();
    try {
      const first = appendRecord(handle, input());
      const before = snapshot(f.where.root);
      const bad = input({ kind: "Bad Kind", body: { text: "z".repeat(20_000) } });
      expect(() => appendRecords(handle, [input(), bad])).toThrow(EnvelopeError);
      expect(snapshot(f.where.root)).toEqual(before);
      // Stamps may be lost, never given twice: the saved clock is a clock
      // no older than the last acknowledged stamp, and the next one follows it.
      const saved = readSavedClock(handle.deviceStateDir, "dev-a")!;
      expect(compareHlc(saved, parseHlc(first.record.hlc)!)).toBeGreaterThanOrEqual(0);
      const next = appendRecord(handle, input());
      expect(compareHlc(parseHlc(next.record.hlc)!, saved)).toBeGreaterThan(0);
    } finally {
      handle.close();
    }
    f.resources.close();
  });

  test("a spilled body beside a symlinked stream folder: refused, no line, nothing through the link", () => {
    const f = fixture("o2b-door-append-link-spill-");
    const outside = join(f.where.root, "..", "outside");
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "keep.txt"), "keep\n");
    symlinkSync(outside, join(f.where.root, "shared", "events"), "dir");
    const handle = f.open();
    try {
      const before = snapshot(outside);
      expect(() => appendRecord(handle, input({ body: { text: "z".repeat(20_000) } }))).toThrow(
        StoreUnsafePathError,
      );
      expect(snapshot(outside)).toEqual(before);
      // The body is published before the line that names it, so its blob
      // may stay behind; no line of any shard names it.
      const files = [...snapshot(f.where.root).keys()];
      expect(files.filter((name) => name.endsWith(".jsonl"))).toEqual([]);
      expect(files.filter((name) => name.startsWith("private/"))).toEqual([
        "private/FORMAT.md",
        "private/store.json",
      ]);
    } finally {
      handle.close();
    }
    f.resources.close();
  });

  test("a symlinked stream folder refuses the write and nothing lands through it", () => {
    const f = fixture("o2b-door-append-link-");
    const outside = join(f.where.root, "..", "outside");
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "keep.txt"), "keep\n");
    symlinkSync(outside, join(f.where.root, "shared", "events"), "dir");
    const handle = f.open();
    try {
      expect(() => appendRecord(handle, input())).toThrow(StoreUnsafePathError);
    } finally {
      handle.close();
    }
    f.resources.close();
    expect(readFileSync(join(outside, "keep.txt"), "utf8")).toBe("keep\n");
    expect(existsSync(join(outside, "dev-a"))).toBe(false);
  });
});

describe("a batch is refused before anything is published", () => {
  test("an unheld last input leaks no line, no blob and no clock advance", () => {
    const f = fixture("o2b-door-batch-unheld-", ["shared"]);
    const handle = f.open();
    try {
      const before = snapshot(join(f.where.root, ".."));
      expect(() =>
        appendRecords(handle, [
          input({ body: { text: "z".repeat(20_000) } }),
          input({ partition: "private" }),
        ]),
      ).toThrow(PartitionUnavailableError);
      expect(snapshot(join(f.where.root, ".."))).toEqual(before);
    } finally {
      handle.close();
    }
    f.resources.close();
  });

  test("an admission refusal propagates and writes nothing; a non-true verdict refuses", () => {
    const boom = new Error("refused by requirement");
    const f = fixture("o2b-door-batch-admission-");
    const refused = f.open({
      admission: {
        assertWriteAllowed: () => {
          throw boom;
        },
      },
    });
    try {
      const before = snapshot(join(f.where.root, ".."));
      let caught: unknown;
      try {
        appendRecords(refused, [input(), input({ partition: "private" })]);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBe(boom);
      expect(snapshot(join(f.where.root, ".."))).toEqual(before);
    } finally {
      refused.close();
    }

    const lax = f.open({
      admission: { assertWriteAllowed: () => false as never },
    });
    try {
      expect(() => appendRecord(lax, input())).toThrow(TypeError);
    } finally {
      lax.close();
    }
    const asyncVerdict = f.open({
      admission: { assertWriteAllowed: () => Promise.resolve(true) as never },
    });
    try {
      expect(() => appendRecord(asyncVerdict, input())).toThrow(TypeError);
    } finally {
      asyncVerdict.close();
    }
    f.resources.close();
  });

  test("a forged handle, a mutated partition set and a read-only handle take no append", () => {
    const f = fixture("o2b-door-batch-forged-");
    const handle = f.open();
    const readOnly = openStoreReadOnly(readContext(f.where, f.resources));
    try {
      expect(() => appendRecord({} as never, input())).toThrow(TypeError);
      expect(() => appendRecord(readOnly as never, input())).toThrow(TypeError);
      expect(() => appendRecords(readOnly as never, [])).toThrow(TypeError);
      expect(appendRecords(handle, [])).toEqual([]);
      (handle.partitions as Set<string>).add("private");
      (handle.partitions as Set<string>).delete("shared");
      const priv = appendRecord(handle, input({ partition: "private" }));
      expect(priv.record.body).toEqual({ text: "hello" });
    } finally {
      handle.close();
      readOnly.close();
    }
    f.resources.close();
  });

  test("an admission that adds a partition to the set it is handed confers no write to it", () => {
    const f = fixture("o2b-door-batch-admission-mutation-", ["shared"]);
    const handle = f.open({
      admission: {
        assertWriteAllowed: (target) => {
          (target.partitions as Set<string>).add("private");
          return true;
        },
      },
    });
    try {
      const before = snapshot(join(f.where.root, ".."));
      expect(() => appendRecord(handle, input({ partition: "private" }))).toThrow(
        PartitionUnavailableError,
      );
      expect(snapshot(join(f.where.root, ".."))).toEqual(before);
      expect(() => readShard(handle, "private", REL)).toThrow(PartitionUnavailableError);
    } finally {
      handle.close();
    }
    f.resources.close();
  });

  test("every operation on a closed handle refuses, and close is idempotent", () => {
    const f = fixture("o2b-door-batch-closed-");
    const handle = f.open();
    handle.close();
    expect(() => handle.close()).not.toThrow();
    expect(() => appendRecord(handle, input())).toThrow(StoreClosedError);
    expect(() => appendRecords(handle, [])).toThrow(StoreClosedError);
    expect(() => readShard(handle, "shared", REL)).toThrow(StoreClosedError);
    f.resources.close();
  });
});

describe("acknowledged sends survive restart and order after admissible reads", () => {
  test("a send after reopen orders strictly after the acknowledged sends before it", () => {
    const f = fixture("o2b-door-restart-");
    const first = f.open();
    const a = appendRecord(first, input({ body: { text: "one" } }));
    const b = appendRecord(first, input({ body: { text: "two" } }));
    first.close();
    f.resources.close();

    const reopened = f.open({ resources: createStoreResources() });
    try {
      const c = appendRecord(reopened, input({ body: { text: "three" } }));
      const stamps = [a, b, c].map((r) => parseHlc(r.record.hlc)!);
      expect(stamps[1]!.counter).toBeGreaterThan(stamps[0]!.counter);
      expect(stamps[2]!.physical).toBe(JAN);
      expect(stamps[2]!.counter).toBeGreaterThan(stamps[1]!.counter);
    } finally {
      reopened.close();
    }
  });

  test("two writers of one device at a fixed wall never share a stamp", () => {
    const f = fixture("o2b-door-concurrent-");
    const one = f.open({ resources: createStoreResources() });
    const two = f.open({ resources: createStoreResources() });
    try {
      const seen = new Set<string>();
      for (let i = 0; i < 3; i++) {
        for (const handle of [one, two]) {
          const r = appendRecord(handle, input({ body: { text: "same" } }));
          expect(seen.has(r.record.hlc)).toBe(false);
          seen.add(r.record.hlc);
        }
      }
      expect(seen.size).toBe(6);
      expect(readShard(one, "shared", REL).records).toHaveLength(6);
    } finally {
      one.close();
      two.close();
    }
    f.resources.close();
  });

  test("a reply at the drift boundary orders after the peer; one unit beyond does not", () => {
    for (const [label, ahead, admitted] of [
      ["at", HLC_MAX_DRIFT_MS, true],
      ["past", HLC_MAX_DRIFT_MS + 1, false],
    ] as const) {
      const f = fixture(`o2b-door-reply-${label}-`);
      const peerPhysical = JAN + ahead;
      appendShard(
        f.where.root,
        "shared",
        "events/dev-peer/2026-01.jsonl",
        line({ device: "dev-peer", physical: peerPhysical, id: 700 }),
      );
      const reader = openStoreReadOnly(readContext(f.where, f.resources));
      readShard(reader, "shared", "events/dev-peer/2026-01.jsonl");
      reader.close();
      const writer = f.open();
      try {
        const reply = appendRecord(writer, input({ body: { text: "reply" } }));
        const stamp = parseHlc(reply.record.hlc)!;
        if (admitted) {
          expect(stamp.physical).toBe(peerPhysical);
          expect(stamp.counter).toBe(1);
        } else {
          expect(stamp.physical).toBe(JAN);
          expect(stamp.physical).toBeLessThan(peerPhysical);
        }
      } finally {
        writer.close();
      }
      f.resources.close();
    }
  });

  test("an unreadable saved clock aborts the append and writes nothing; retry advances", () => {
    const f = fixture("o2b-door-clock-unreadable-");
    const handle = f.open();
    const first = appendRecord(handle, input({ body: { text: "first" } }));
    const clockFile = join(handle.deviceStateDir, "clock", "dev-a.json");
    const saved = readFileSync(clockFile, "utf8");
    // The read itself fails, as an indexer holding the file open makes it
    // fail: the same error must reach the caller, the saved clock bytes
    // must stand, and no line may land. A clock read that quietly became
    // "no clock" would append successfully here and reissue stamps.
    const denied = Object.assign(new Error("permission denied"), { code: "EACCES" });
    const realRead = fs.readFileSync;
    const spy = spyOn(fs, "readFileSync").mockImplementation(((
      path: fs.PathOrFileDescriptor,
      ...rest: unknown[]
    ) => {
      if (typeof path === "string" && path === clockFile) throw denied;
      return (realRead as (...args: unknown[]) => unknown)(path, ...rest);
    }) as typeof fs.readFileSync);
    let caught: unknown;
    try {
      const before = snapshot(f.where.root);
      try {
        appendRecord(handle, input({ body: { text: "second" } }));
      } catch (err) {
        caught = err;
      }
      expect(snapshot(f.where.root)).toEqual(before);
    } finally {
      spy.mockRestore();
    }
    expect(caught).toBe(denied);
    expect((caught as NodeJS.ErrnoException).code).toBe("EACCES");
    expect(readFileSync(clockFile, "utf8")).toBe(saved);
    try {
      const second = appendRecord(handle, input({ body: { text: "second" } }));
      expect(parseHlc(second.record.hlc)!.counter).toBeGreaterThan(
        parseHlc(first.record.hlc)!.counter,
      );
    } finally {
      handle.close();
    }
    f.resources.close();
  });

  test("a writable open records the held partitions in the machine ledger", () => {
    const f = fixture("o2b-door-held-recorded-");
    const ledgerDir = join(f.where.storesStateDir, "held-partitions");
    rmSync(ledgerDir, { recursive: true, force: true });
    const handle = f.open();
    try {
      const key = createHash("sha256").update(resolve(f.where.root)).digest("hex").slice(0, 32);
      for (const partition of ["shared", "private"]) {
        const file = join(ledgerDir, `${key}.${partition}`);
        expect(existsSync(file)).toBe(true);
        expect(readFileSync(file, "utf8")).toContain(f.where.root);
      }
    } finally {
      handle.close();
    }
    f.resources.close();
  });
});

describe("a partial batch names its completed inputs after close", () => {
  test("an observer stop after the first shard: positions, non-enumerability and retry", () => {
    let calls = 0;
    const boom = new Error("stop after first shard");
    const f = fixture("o2b-door-partial-");
    const handle = f.open({
      onShardAppended: () => {
        calls += 1;
        throw boom;
      },
    });
    let caught: unknown;
    try {
      appendRecords(handle, [
        input({ body: { text: "kept" } }),
        input({ partition: "private", body: { text: "lost" } }),
      ]);
    } catch (err) {
      caught = err;
    } finally {
      handle.close();
    }
    expect(calls).toBe(1);
    expect(caught).toBe(boom);
    const done = appendedBeforeFailure(caught);
    expect(done).toHaveLength(2);
    expect(done![1]).toBeUndefined();
    expect(done![0]!.record.body).toEqual({ text: "kept" });
    // The snapshot rides on the error itself, not enumerable with its fields.
    const symbols = Object.getOwnPropertySymbols(caught as object);
    expect(symbols.length).toBeGreaterThan(0);
    expect(
      symbols.every(
        (s) => Object.getOwnPropertyDescriptor(caught as object, s)?.enumerable === false,
      ),
    ).toBe(true);
    expect(appendedBeforeFailure(new Error("unrelated"))).toBeNull();
    expect(appendedBeforeFailure("a string")).toBeNull();

    // The observer still throws after close; the error keeps its snapshot.
    expect(appendedBeforeFailure(caught)).toEqual(done);

    const reopened = f.open();
    try {
      expect(readShard(reopened, "shared", REL).records.map((r) => r.record.body)).toEqual([
        { text: "kept" },
      ]);
      expect(listShards(reopened, "private", { stream: "events" })).toEqual([]);
      const retry = appendRecord(reopened, input({ partition: "private", body: { text: "lost" } }));
      expect(retry.record.body).toEqual({ text: "lost" });
    } finally {
      reopened.close();
    }
    f.resources.close();
  });
});

describe("own-append evidence follows the resource object", () => {
  test("chains of this process's appends are seen only by its own resources", () => {
    const f = fixture("o2b-door-own-");
    const handle = f.open();
    let firstStamp: { size: number; mtimeNs: bigint; ctimeNs: bigint };
    let secondResultPath = "";
    try {
      const before = ownAppendCount(f.resources);
      const r1 = appendRecord(handle, input({ body: { text: "a" } }));
      expect(ownAppendCount(f.resources)).toBe(before + 1);
      const st1 = statSync(r1.path, { bigint: true });
      firstStamp = { size: Number(st1.size), mtimeNs: st1.mtimeNs, ctimeNs: st1.ctimeNs };
      expect(appendedByThisProcess(f.resources, r1.path, null, firstStamp)).toBe(true);
      const r2 = appendRecord(handle, input({ body: { text: "b" } }));
      secondResultPath = r2.path;
      const st2 = statSync(r2.path, { bigint: true });
      const secondStamp = { size: Number(st2.size), mtimeNs: st2.mtimeNs, ctimeNs: st2.ctimeNs };
      expect(appendedByThisProcess(f.resources, r2.path, firstStamp, secondStamp)).toBe(true);

      const other = createStoreResources();
      expect(appendedByThisProcess(other, r2.path, firstStamp, secondStamp)).toBe(false);
      expect(ownAppendCount(other)).toBe(0);
      other.close();

      // An outside append breaks the chain.
      fs.appendFileSync(r2.path, line({ device: "dev-a", physical: JAN + 5, id: 950 }));
      const st3 = statSync(r2.path, { bigint: true });
      const thirdStamp = { size: Number(st3.size), mtimeNs: st3.mtimeNs, ctimeNs: st3.ctimeNs };
      expect(appendedByThisProcess(f.resources, r2.path, firstStamp, thirdStamp)).toBe(false);
      void secondResultPath;
    } finally {
      handle.close();
    }
    f.resources.close();
  });
});

describe("legacy and door writes meet under one lock", () => {
  test("a legacy holder of the shard and clock targets makes the engine append refuse busy", () => {
    lockBudget(150);
    const f = fixture("o2b-door-lock-held-");
    const handle = f.open();
    try {
      const shardTarget = shardLockTarget(handle.deviceStateDir, "shared", REL);
      expect(() => withLocalLock(shardTarget, () => appendRecord(handle, input()))).toThrow(
        LockBusyError,
      );
      const clockTarget = join(handle.deviceStateDir, "clock", "dev-a.json");
      expect(() => withLocalLock(clockTarget, () => appendRecord(handle, input()))).toThrow(
        LockBusyError,
      );
      expect(listShards(handle, "shared", { stream: "events" })).toEqual([]);
    } finally {
      handle.close();
    }
    f.resources.close();
  });

  test("a legacy waiter is refused busy while the engine append holds the shard lock", () => {
    lockBudget(150);
    const f = fixture("o2b-door-lock-reverse-");
    const handle = f.open();
    const realFsync = fs.fsyncSync;
    let refused: unknown;
    const target = shardLockTarget(handle.deviceStateDir, "shared", REL);
    const spy = spyOn(fs, "fsyncSync").mockImplementation((fd: number) => {
      realFsync(fd);
      if (refused !== undefined) return;
      try {
        // Free at the clock flush that precedes the shard lock: take and
        // release it, and try again at the next flush.
        withLocalLock(target, () => {}, 50);
      } catch (err) {
        refused = err;
      }
    });
    try {
      appendRecord(handle, input());
    } finally {
      spy.mockRestore();
      handle.close();
    }
    expect(refused).toBeInstanceOf(LockBusyError);
    f.resources.close();
  });

  test("a legacy waiter is refused busy while the engine reserves stamps, and gets the clock lock after", () => {
    lockBudget(150);
    const f = fixture("o2b-door-clock-lock-reverse-");
    const handle = f.open();
    const target = join(handle.deviceStateDir, "clock", "dev-a.json");
    const realRename = fs.renameSync;
    let refused: unknown;
    const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (to === target) {
        try {
          withLocalLock(target, () => {}, 50);
        } catch (err) {
          refused = err;
        }
      }
      realRename(from, to);
    });
    try {
      const first = appendRecord(handle, input());
      expect(refused).toBeInstanceOf(LockBusyError);
      expect(withLocalLock(target, () => "taken", 50)).toBe("taken");
      const second = appendRecord(handle, input());
      expect(compareHlc(parseHlc(second.record.hlc)!, parseHlc(first.record.hlc)!)).toBe(1);
    } finally {
      spy.mockRestore();
      handle.close();
    }
    f.resources.close();
  });

  test("a legacy append is readable through the door, and a door append through the legacy reader", () => {
    const f = fixture("o2b-door-legacy-bridge-");
    const legacyStore = {
      root: f.where.root,
      storeId: STORE_A,
      device: "dev-a",
      deviceStateDir: join(f.where.storesStateDir, STORE_A),
      partitions: new Set<"shared" | "private">(["shared", "private"]),
    };
    const legacyResult = legacyAppendRecord(legacyStore, input({ body: { text: "from legacy" } }), {
      now: () => JAN,
    });
    const handle = f.open();
    try {
      expect(readShard(handle, "shared", REL).records.map((r) => r.record.id)).toEqual([
        legacyResult.record.id,
      ]);
      const doorResult = appendRecord(handle, input({ body: { text: "from door" } }));
      const legacyRead = legacyReadShard(doorResult.path);
      expect(legacyRead.records.map((r) => r.record.id)).toContain(doorResult.record.id);
    } finally {
      handle.close();
    }
    f.resources.close();
  });
});

describe("a destination replaced while waiting refuses the rest of the batch", () => {
  test("after the first shard, a swapped destination identity refuses the second input", () => {
    const a = place(mkTemp, "o2b-door-swap-a-");
    initDoor(a, { storeId: STORE_A });
    const b = place(mkTemp, "o2b-door-swap-b-");
    const resources = createStoreResources();
    let swapped = false;
    const handle = openStore(
      writeContext(a, {
        resources,
        now: () => JAN,
        onShardAppended: () => {
          if (swapped) return;
          swapped = true;
          for (const partition of ["shared", "private"] as const) {
            writeFileSync(
              join(b.root, partition, "store.json"),
              `${JSON.stringify({ store_id: STORE_C, format: 1 })}\n`,
            );
          }
        },
      }),
    );
    expect(handle.root).toBe(a.root);
    // The store moves to b after the open, as a waiting write would meet it.
    cpSync(a.root, b.root, { recursive: true });
    writeFileSync(
      join(a.root, "relocated.json"),
      `${JSON.stringify({
        store_id: STORE_A,
        to: b.root,
        device: "dev-a",
        at: "2026-01-15T12:00:00.000Z",
        files: {},
      })}\n`,
    );
    let caught: unknown;
    try {
      appendRecords(handle, [
        input({ body: { text: "landed" } }),
        input({ partition: "private", body: { text: "refused" } }),
      ]);
    } catch (err) {
      caught = err;
    } finally {
      handle.close();
    }
    expect(swapped).toBe(true);
    expect(caught).toBeInstanceOf(RelocatedStoreUnavailableError);
    const done = appendedBeforeFailure(caught);
    expect(done![0]!.record.body).toEqual({ text: "landed" });
    expect(done![1]).toBeUndefined();
    const atB = readFileSync(join(b.root, "shared", ...REL.split("/")), "utf8");
    expect(atB).toContain("landed");
    expect(atB).not.toContain("refused");
    expect(existsSync(join(a.root, "private", ...REL.split("/")))).toBe(false);
    resources.close();
  });
});
