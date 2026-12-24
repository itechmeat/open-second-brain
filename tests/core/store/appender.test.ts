import { afterEach, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import {
  appendedBeforeFailure,
  appendRecord,
  appendRecords,
} from "../../../src/core/store/appender.ts";
import { PartitionUnavailableError } from "../../../src/core/store-engine/index.ts";
import { StoreIdentityError, StoreOpenError } from "../../../src/core/store-engine/index.ts";
import { LOCK_WAIT_BUDGET_ENV } from "../../../src/core/brain/sync-lockfile.ts";
import { acquireProcessLock } from "../../../src/core/store/process-lock.ts";
import { relocationLockTarget } from "../../../src/core/store/relocation-marker.ts";
import {
  BLOB_REF_KEY,
  STORE_LINE_CAP_BYTES,
  STORE_LOCKS_DIR,
} from "../../../src/core/store-engine/index.ts";
import * as localLock from "../../../src/core/store/local-lock.ts";
import { compareRecords } from "../../../src/core/store-engine/index.ts";
import { clockFilePath, observeClock, readClock } from "../../../src/core/store/clock-store.ts";
import { compareHlc, parseHlc } from "../../../src/core/store-engine/index.ts";
import { noteRootClock } from "../../../src/core/store/clock-floor.ts";
import { readShard } from "../../../src/core/store/reader.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { blobPath, shardLockTarget } from "../../../src/core/store/store-paths.ts";
import { isPathInside } from "../../../src/core/fs/index.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { ensureStore, makeTempStore, type TempStore } from "./fixtures/temp-store.ts";
import { neverHeld } from "../../helpers/held-partitions.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const NOV_2026 = Date.UTC(2026, 10, 6, 12, 0, 0);

describe("a legacy descriptor bounds its own writes", () => {
  let tmp: TempStore;
  beforeEach(() => {
    tmp = makeTempStore("o2b-store-append-descriptor-");
  });
  afterEach(() => tmp.cleanup());

  const note = (partition: "shared" | "private") => ({
    partition,
    stream: "events" as const,
    kind: "note",
    agent: "tester",
    body: { text: "bounded" },
  });

  test("a descriptor narrowed to shared writes no private record", () => {
    const opened = tmp.open("dev-a");
    expect(opened.partitions.has("private")).toBe(true);
    const narrowed = { ...opened, partitions: new Set(["shared" as const]) };
    expect(() => appendRecord(narrowed, note("private"))).toThrow(PartitionUnavailableError);
    expect(existsSync(join(tmp.root, "private", "events"))).toBe(false);
    expect(appendRecord(narrowed, note("shared")).record.body).toEqual({ text: "bounded" });
  });

  test("a copied descriptor whose root holds another store now takes no write", () => {
    const opened = tmp.open("dev-a");
    const other = "01HZX5K6V3N1A2B3C4D5E6F7H0";
    const copy = {
      ...opened,
      storeId: other,
      deviceStateDir: join(dirname(opened.deviceStateDir), other),
    };
    expect(() => appendRecord(copy, note("shared"))).toThrow(StoreIdentityError);
    expect(existsSync(join(tmp.root, "shared", "events"))).toBe(false);
  });

  test("a device state directory not named for its store is refused, not replaced", () => {
    const opened = tmp.open("dev-a");
    const elsewhere = join(dirname(opened.deviceStateDir), "elsewhere");
    const moved = { ...opened, deviceStateDir: elsewhere };
    expect(() => appendRecord(moved, note("shared"))).toThrow(StoreOpenError);
    expect(existsSync(join(tmp.root, "shared", "events"))).toBe(false);
    expect(existsSync(clockFilePath(elsewhere, "dev-a"))).toBe(false);
    expect(existsSync(clockFilePath(opened.deviceStateDir, "dev-a"))).toBe(false);
  });
});

describe("the legacy receive floor follows the write destination", () => {
  let tmp: TempStore;
  beforeEach(() => {
    tmp = makeTempStore("o2b-store-append-floor-dest-");
  });
  afterEach(() => tmp.cleanup());

  test("a root-only floor at the root the store moved to orders the next append", () => {
    const store = tmp.open("dev-a");
    const note = (text: string) => ({
      partition: "shared" as const,
      stream: "events" as const,
      kind: "note",
      agent: "tester",
      body: { text },
    });
    appendRecord(store, note("before the move"));
    const moved = join(tmp.parent, "moved");
    cpSync(tmp.root, moved, { recursive: true });
    writeFileSync(
      join(tmp.root, "relocated.json"),
      `${JSON.stringify({ store_id: store.storeId, to: moved, device: "dev-a", at: new Date().toISOString(), files: {} })}\n`,
    );
    // A peer record read at the new root while its identity could not be
    // read: the floor is kept by that root alone.
    const peer = { physical: Date.now() + 2_000, counter: 7 };
    noteRootClock(moved, peer);
    const result = appendRecord(store, note("after the move"));
    expect(result.path.startsWith(moved)).toBe(true);
    expect(compareHlc(parseHlc(result.record.hlc)!, peer)).toBeGreaterThan(0);
  });
});

describe("shard appender", () => {
  let tmp: TempStore;
  beforeEach(() => {
    tmp = makeTempStore("o2b-store-append-");
  });
  afterEach(() => tmp.cleanup());

  test("writes one verified line per record into the device's monthly shard", () => {
    const store = tmp.open("dev-a");
    const result = appendRecord(
      store,
      {
        partition: "shared",
        stream: "events",
        kind: "feedback",
        agent: "a1",
        scope: "writing",
        body: { n: 1 },
      },
      { now: () => NOV_2026 },
    );
    expect(result.rel).toBe("events/dev-a/2026-11.jsonl");
    expect(result.path).toBe(join(tmp.root, "shared", "events", "dev-a", "2026-11.jsonl"));
    const text = readFileSync(result.path, "utf8");
    expect(text.endsWith("\n")).toBe(true);
    expect(text.split("\n")).toHaveLength(2);
    const read = readShard(result.path);
    expect(read.records.map((r) => r.record)).toEqual([result.record]);
    expect(read.diagnostics).toEqual([]);
  });

  test("ledgers go one directory deeper, under their name", () => {
    const store = tmp.open("dev-a");
    const result = appendRecord(
      store,
      {
        partition: "private",
        stream: "ledgers",
        ledger: "receipts",
        kind: "receipt",
        agent: "a1",
        body: {},
      },
      { now: () => NOV_2026 },
    );
    expect(result.rel).toBe("ledgers/receipts/dev-a/2026-11.jsonl");
  });

  test("no lock or clock file is ever written inside the store", () => {
    const store = tmp.open("dev-a");
    for (let i = 0; i < 3; i++) {
      appendRecord(store, {
        partition: "shared",
        stream: "log",
        kind: "note",
        agent: "a1",
        body: { i },
      });
    }
    // Directories too: a lock is a `<target>.lock` directory while held,
    // and its parent directory stays behind after release.
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? [join(dir, e.name), ...walk(join(dir, e.name))] : [join(dir, e.name)],
      );
    const names = walk(tmp.root);
    expect(names.filter((n) => n.includes(".lock") || n.includes("clock"))).toEqual([]);
    const lockTarget = shardLockTarget(store.deviceStateDir, "shared", "log/dev-a/2026-11.jsonl");
    for (const path of [lockTarget, clockFilePath(store.deviceStateDir, "dev-a")]) {
      expect(isPathInside(path, store.deviceStateDir, process.platform)).toBe(true);
      expect(isPathInside(path, tmp.root, process.platform)).toBe(false);
    }
    expect(existsSync(store.deviceStateDir)).toBe(true);
  });

  test("a write to a partition this machine does not hold is refused with a clear message", () => {
    tmp.open("dev-a");
    // This machine syncs only the shared partition.
    neverHeld(tmp.root);
    const sharedOnly = tmp.open("dev-a");
    const write = () =>
      appendRecord(sharedOnly, {
        partition: "private",
        stream: "events",
        kind: "x",
        agent: "a",
        body: {},
      });
    expect(write).toThrow(PartitionUnavailableError);
    expect(write).toThrow(/does not hold the private partition/);
    expect(existsSync(join(tmp.root, "private"))).toBe(false);
  });

  test("a body over the line cap spills into an immutable blob named by the record's sum", () => {
    const store = tmp.open("dev-a");
    const body = { report: "r".repeat(STORE_LINE_CAP_BYTES * 2) };
    const result = appendRecord(store, {
      partition: "shared",
      stream: "events",
      kind: "report",
      agent: "a",
      body,
    });
    expect(result.spilled).toBe(true);
    const line = readFileSync(result.path, "utf8");
    expect(Buffer.byteLength(line)).toBeLessThanOrEqual(STORE_LINE_CAP_BYTES);
    expect(JSON.parse(line).body[BLOB_REF_KEY]).toBe(result.record.sum);
    expect(existsSync(blobPath(partitionDir(tmp.root, "shared"), result.record.sum))).toBe(true);
    const read = readShard(result.path, { partitionRoot: partitionDir(tmp.root, "shared") });
    expect(read.records[0]!.bodyState).toBe("blob");
    expect(read.records[0]!.record.body).toEqual(body);
  });

  test("a torn last line left by a crash stays one reported bad line and the next record is whole", () => {
    const store = tmp.open("dev-a");
    const first = appendRecord(store, {
      partition: "shared",
      stream: "events",
      kind: "x",
      agent: "a",
      body: { n: 1 },
    });
    appendFileSync(first.path, '{"v":1,"id":"01J');
    const third = appendRecord(store, {
      partition: "shared",
      stream: "events",
      kind: "x",
      agent: "a",
      body: { n: 3 },
    });
    const read = readShard(first.path);
    expect(read.records.map((r) => r.record.id)).toEqual([first.record.id, third.record.id]);
    expect(read.diagnostics.map((d) => d.kind)).toEqual(["corrupt-line"]);
  });

  test("records of one device are strictly increasing in clock order, even when the wall clock steps back", () => {
    const store = tmp.open("dev-a");
    const walls = [NOV_2026, NOV_2026 - 60_000, NOV_2026 - 120_000, NOV_2026];
    const records = walls.map(
      (wall) =>
        appendRecord(
          store,
          { partition: "shared", stream: "events", kind: "x", agent: "a", body: {} },
          { now: () => wall },
        ).record,
    );
    for (let i = 1; i < records.length; i++)
      expect(compareRecords(records[i]!, records[i - 1]!)).toBeGreaterThan(0);
  });

  test("a reply written after observing a faster machine's record folds after it", () => {
    ensureStore(tmp.root);
    const fast = openStore({ root: tmp.root, device: "fast-a", dirs: tmp.dirs("a") });
    const slow = openStore({ root: tmp.root, device: "slow-b", dirs: tmp.dirs("b") });
    const decision = appendRecord(
      fast,
      {
        partition: "shared",
        stream: "events",
        kind: "decision",
        agent: "a",
        body: { d: "use monthly shards" },
      },
      { now: () => NOV_2026 + 120_000 },
    ).record;
    // Machine B catches up on A's shard and observes every clock it ingests.
    for (const shard of listShards(partitionDir(tmp.root, "shared"), { stream: "events" })) {
      for (const { record } of readShard(shard.path).records) {
        observeClock(slow.deviceStateDir, slow.device, parseHlc(record.hlc)!, () => NOV_2026);
      }
    }
    const correction = appendRecord(
      slow,
      {
        partition: "shared",
        stream: "events",
        kind: "correction",
        agent: "b",
        body: { of: decision.id },
      },
      { now: () => NOV_2026 + 1 },
    ).record;
    expect(compareRecords(correction, decision)).toBeGreaterThan(0);
  });
});

describe("concurrent appends on one device", () => {
  let tmp: TempStore;
  beforeEach(() => {
    tmp = makeTempStore("o2b-store-concurrent-");
  });
  afterEach(() => tmp.cleanup());

  /**
   * Start `WORKERS` child processes that each append `EACH` records to one
   * device's shard at the same moment, wait for them, and check that every
   * record is there once. Returns the records and the store.
   */
  async function appendConcurrently(WORKERS: number, EACH: number, bodies: "mixed" | "small") {
    // Every worker reports ready, then all start on one go file.
    const readyDir = join(tmp.parent, "ready");
    const goFile = join(tmp.parent, "go");
    mkdirSync(readyDir, { recursive: true });
    const stateHome = join(tmp.parent, "state", "one-device");
    ensureStore(tmp.root);
    const store = openStore({
      root: tmp.root,
      device: "dev-a",
      dirs: {
        platform: process.platform,
        home: stateHome,
        env: { XDG_STATE_HOME: stateHome, LOCALAPPDATA: stateHome },
      },
    });
    const worker = join(import.meta.dir, "fixtures", "append-worker.ts");
    const children = Array.from({ length: WORKERS }, (_, i) =>
      Bun.spawn(
        [
          process.execPath,
          worker,
          tmp.root,
          "dev-a",
          stateHome,
          String(i),
          String(EACH),
          readyDir,
          goFile,
          bodies,
        ],
        { stdout: "ignore", stderr: "pipe" },
      ),
    );
    const readyBy = Date.now() + 30_000;
    while (readdirSync(readyDir).length < WORKERS && Date.now() < readyBy) await Bun.sleep(5);
    writeFileSync(goFile, "go\n");
    // stderr is drained while waiting, so a noisy worker cannot block on a full pipe.
    const [codes, errors] = await Promise.all([
      Promise.all(children.map((child) => child.exited)),
      Promise.all(children.map((child) => new Response(child.stderr).text())),
    ]);
    expect(errors.filter((e) => e.trim() !== "")).toEqual([]);
    expect(codes).toEqual(Array.from({ length: WORKERS }, () => 0));

    const shards = listShards(partitionDir(tmp.root, "shared"), { stream: "events" });
    expect(shards.map((s) => s.device)).toEqual(["dev-a"]);
    const records = shards.flatMap(
      (s) => readShard(s.path, { partitionRoot: partitionDir(tmp.root, "shared") }).records,
    );
    const diagnostics = shards.flatMap((s) => readShard(s.path).diagnostics);
    expect(diagnostics).toEqual([]);
    expect(records).toHaveLength(WORKERS * EACH);
    expect(new Set(records.map((r) => r.record.id)).size).toBe(WORKERS * EACH);
    expect(new Set(records.map((r) => r.record.hlc)).size).toBe(WORKERS * EACH);
    expect(records.every((r) => r.bodyState !== "pending")).toBe(true);
    // The workers really contended: their lines interleave in the shard
    // rather than forming one block per worker.
    const switches = records.filter(
      (r, i) => i > 0 && r.record.agent !== records[i - 1]!.record.agent,
    ).length;
    expect(switches).toBeGreaterThan(WORKERS - 1);
    return { records, store };
  }

  test("child processes produce N complete, verifiable lines and one shared blob", async () => {
    const WORKERS = 6;
    const EACH = 100;
    const { records, store } = await appendConcurrently(WORKERS, EACH, "mixed");
    const blobDirs = readdirSync(join(tmp.root, "shared", "blobs"));
    const blobs = blobDirs.flatMap((d) => readdirSync(join(tmp.root, "shared", "blobs", d)));
    // Every worker spilled the same large body, so they raced for one blob name.
    expect(blobs).toHaveLength(1);
    expect(records.filter((r) => r.bodyState === "blob")).toHaveLength(
      WORKERS * Math.ceil(EACH / 3),
    );
    expect(store.storeId).toMatch(/^[0-9A-Z]{26}$/);
  }, 60_000);

  // Windows refuses a mkdir of a lock directory its holder is still
  // removing with EPERM rather than EEXIST. Many workers appending one
  // short line at a time hand the shard lock over as often as possible,
  // which is where that answer appears; every append must still land.
  test.skipIf(process.platform !== "win32")(
    "short appends from many processes all land while the lock changes hands",
    async () => {
      const { records } = await appendConcurrently(10, 80, "small");
      expect(records.every((r) => r.bodyState !== "blob")).toBe(true);
    },
    90_000,
  );
});

describe("a record read before a write", () => {
  let tmp: TempStore;
  beforeEach(() => {
    tmp = makeTempStore("o2b-store-append-read-");
  });
  afterEach(() => tmp.cleanup());

  const INPUT = {
    partition: "shared",
    stream: "events",
    kind: "feedback",
    agent: "a1",
    body: { n: 1 },
  } as const;

  test("a peer's record stamped ahead of this clock: the next local record folds after it", () => {
    const peer = appendRecord(tmp.open("dev-b"), INPUT, { now: () => NOV_2026 + 5 * 60_000 });
    const local = tmp.open("dev-a");
    // Read, as a fold does, before the write.
    readShard(peer.path, { partitionRoot: partitionDir(tmp.root, "shared") });
    const mine = appendRecord(local, INPUT, { now: () => NOV_2026 });
    expect(compareRecords(mine.record, peer.record)).toBeGreaterThan(0);
  });

  test("a record more than a day ahead is not adopted", () => {
    const far = NOV_2026 + 2 * 24 * 60 * 60_000;
    const peer = appendRecord(tmp.open("dev-b"), INPUT, { now: () => far });
    readShard(peer.path, { partitionRoot: partitionDir(tmp.root, "shared") });
    const mine = appendRecord(tmp.open("dev-a"), INPUT, { now: () => NOV_2026 });
    expect(parseHlc(mine.record.hlc)!.physical).toBe(NOV_2026);
  });
});

const input = (stream: "log" | "events", n: number) =>
  ({ partition: "shared", stream, kind: "note", agent: "a1", body: { n } }) as const;

describe("batch append", () => {
  let tmp: TempStore;
  beforeEach(() => {
    tmp = makeTempStore("o2b-store-batch-");
  });
  afterEach(() => tmp.cleanup());

  test("writes every record in order, each shard's lines together, with rising stamps", () => {
    const store = tmp.open("dev-a");
    const inputs = [input("log", 1), input("events", 2), input("log", 3), input("log", 4)];
    const results = appendRecords(store, inputs, { now: () => NOV_2026 });
    expect(results.map((r) => r.record.body["n"])).toEqual([1, 2, 3, 4]);
    const stamps = results.map((r) => r.record.hlc);
    for (let i = 1; i < results.length; i++) {
      expect(compareRecords(results[i - 1]!.record, results[i]!.record)).toBeLessThan(0);
    }
    const log = readShard(results[0]!.path).records.map((r) => r.record.body["n"]);
    const events = readShard(results[1]!.path).records.map((r) => r.record.body["n"]);
    expect(log).toEqual([1, 3, 4]);
    expect(events).toEqual([2]);
    // The persisted clock is at the last stamp handed out, so the next
    // single append orders after the whole batch.
    expect(readClock(store.deviceStateDir, "dev-a")).toEqual(parseHlc(stamps.at(-1)!));
    const next = appendRecord(store, input("log", 5), { now: () => NOV_2026 });
    expect(compareRecords(results.at(-1)!.record, next.record)).toBeLessThan(0);
  });

  test("a batch with a record for a partition this machine lacks writes nothing", () => {
    tmp.open("dev-a");
    neverHeld(tmp.root);
    const store = tmp.open("dev-a");
    expect(() =>
      appendRecords(store, [input("log", 1), { ...input("log", 2), partition: "private" }]),
    ).toThrow(PartitionUnavailableError);
    expect(existsSync(join(tmp.root, "shared", "log"))).toBe(false);
  });

  test("a batch that fails after its first shard names the records it wrote", () => {
    const store = tmp.open("dev-a");
    const saved = process.env[LOCK_WAIT_BUDGET_ENV];
    // No wait: a relocation still running fails the batch at once.
    process.env[LOCK_WAIT_BUDGET_ENV] = "0";
    const lock: { release?: () => void } = {};
    let thrown: unknown = null;
    try {
      appendRecords(store, [input("log", 1), input("events", 2), input("log", 3)], {
        now: () => NOV_2026,
        // A relocation of this store begins between the two shards.
        afterShard: () => {
          lock.release ??= acquireProcessLock(relocationLockTarget(store.deviceStateDir));
        },
      });
    } catch (err) {
      thrown = err;
    } finally {
      lock.release?.();
      if (saved === undefined) delete process.env[LOCK_WAIT_BUDGET_ENV];
      else process.env[LOCK_WAIT_BUDGET_ENV] = saved;
    }
    expect((thrown as NodeJS.ErrnoException | null)?.code).toBe("ELOCKED");
    const written = appendedBeforeFailure(thrown);
    expect(written?.map((r) => r?.record.body["n"])).toEqual([1, undefined, 3]);
    const log = readShard(written![0]!.path).records.map((r) => r.record.id);
    expect(log).toEqual([written![0]!.record.id, written![2]!.record.id]);
    expect(existsSync(join(tmp.root, "shared", "events"))).toBe(false);
  });

  test("a shard lock whose release fails after its lines are written still names them", () => {
    const store = tmp.open("dev-a");
    const real = localLock.withLocalLock;
    let failed = false;
    const spy = spyOn(localLock, "withLocalLock").mockImplementation(((target, fn, budget) => {
      const out = real(target, fn, budget);
      if (!failed && target.startsWith(join(store.deviceStateDir, STORE_LOCKS_DIR))) {
        failed = true;
        throw new Error("the lock could not be released");
      }
      return out;
    }) as typeof real);
    let thrown: unknown = null;
    try {
      appendRecords(store, [input("log", 1), input("events", 2)], { now: () => NOV_2026 });
    } catch (err) {
      thrown = err;
    } finally {
      spy.mockRestore();
    }
    expect((thrown as Error | null)?.message).toBe("the lock could not be released");
    const written = appendedBeforeFailure(thrown);
    expect(written?.map((r) => r?.record.body["n"])).toEqual([1, undefined]);
    expect(readShard(written![0]!.path).records.map((r) => r.record.id)).toEqual([
      written![0]!.record.id,
    ]);
  });
});
