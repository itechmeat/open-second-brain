/**
 * Relocation, durability and failure boundaries of the door append:
 * a handle opened through a redirect writes where the open settled,
 * a batch whose store keeps moving refuses instead of spinning, every
 * durable write is flushed (the shard line and the clock temp), a
 * multi-shard batch stopped by a filesystem failure or by the legacy
 * `afterShard` hook names what landed, interleaved inputs keep their
 * order per shard, and an engine append waits out a legacy lock hold
 * and takes over an expired one under the shared stale rule.
 */
import { describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import {
  appendRecords as legacyAppendRecords,
  appendedBeforeFailure as legacyAppendedBeforeFailure,
} from "../../../src/core/store/appender.ts";
import { shardLockTarget } from "../../../src/core/store/store-paths.ts";
import {
  appendedBeforeFailure,
  appendRecord,
  appendRecords,
  createStoreResources,
  openStore,
  parseHlc,
  readShard,
  RelocatedStoreUnavailableError,
  StoreIdentityError,
  type AppendInput,
  type StoreHandle,
  type StoreResources,
} from "../../../src/core/store-engine/index.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  initDoor,
  makeStore,
  place,
  STORE_A,
  STORE_B,
  writeContext,
  type Place,
} from "./fixtures.ts";

const mkTemp = tempDirs();
const JAN = Date.UTC(2026, 0, 15, 12, 0, 0);
const REL = "events/dev-a/2026-01.jsonl";
const LOCAL_LOCK = join(import.meta.dir, "../../../src/core/store/local-lock.ts");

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

interface Fixture {
  readonly where: Place;
  readonly resources: StoreResources;
  open(extra?: Parameters<typeof writeContext>[1]): StoreHandle;
}

function fixture(prefix: string): Fixture {
  const where = place(mkTemp, prefix);
  initDoor(where, { storeId: STORE_A });
  const resources = createStoreResources();
  return {
    where,
    resources,
    open: (extra = {}) => openStore(writeContext(where, { resources, now: () => JAN, ...extra })),
  };
}

function marker(storeId: string, to: string): string {
  return `${JSON.stringify({ store_id: storeId, to, device: "dev-a", at: "2026-01-15T12:00:00.000Z", files: {} })}\n`;
}

describe("a handle opened through a redirect", () => {
  test("writes where the open settled, at the new root", () => {
    const parent = mkTemp("o2b-door-opened-relocated-");
    const oldRoot = join(parent, "old");
    const newRoot = join(parent, "new");
    const storesStateDir = join(parent, "state", "stores");
    makeStore(oldRoot, STORE_A);
    makeStore(newRoot, STORE_A);
    writeFileSync(join(oldRoot, "relocated.json"), marker(STORE_A, newRoot));
    const resources = createStoreResources();
    const handle = openStore(
      writeContext({ root: oldRoot, storesStateDir }, { resources, now: () => JAN }),
    );
    expect(handle.root).toBe(newRoot);
    try {
      const first = appendRecord(handle, input());
      const second = appendRecord(handle, input({ body: { text: "again" } }));
      expect(first.path).toBe(join(newRoot, "shared", ...REL.split("/")));
      expect(second.path).toBe(first.path);
      expect(readShard(handle, "shared", REL).records.map((r) => r.record.id)).toEqual([
        first.record.id,
        second.record.id,
      ]);
      expect(existsSync(join(oldRoot, "shared", ...REL.split("/")))).toBe(false);
    } finally {
      handle.close();
    }
    resources.close();
  });

  test("a store that keeps moving under one batch refuses instead of spinning", () => {
    const parent = mkTemp("o2b-door-oscillating-");
    const oldRoot = join(parent, "old");
    const newRoot = join(parent, "new");
    const storesStateDir = join(parent, "state", "stores");
    makeStore(oldRoot, STORE_A);
    makeStore(newRoot, STORE_A);
    const resources = createStoreResources();
    const markerPath = join(oldRoot, "relocated.json");
    let present = false;
    const base = writeContext({ root: oldRoot, storesStateDir }, { resources, now: () => JAN });
    const handle = openStore({
      ...base,
      withLock: <T>(target: string, fn: () => T, budgetMs?: number): T => {
        if (target.includes(join("locks"))) {
          present = !present;
          if (present) writeFileSync(markerPath, marker(STORE_A, newRoot));
          else rmSync(markerPath, { force: true });
        }
        return base.withLock(target, fn, budgetMs);
      },
    });
    try {
      expect(() => appendRecord(handle, input())).toThrow(RelocatedStoreUnavailableError);
      expect(() => appendRecord(handle, input())).toThrow(/keeps moving/);
    } finally {
      handle.close();
    }
    resources.close();
  }, 30_000);
});

describe("a destination changed under a batch is admitted again", () => {
  test("an admission that refuses the new root stops the rest and names what landed", () => {
    const parent = mkTemp("o2b-door-readmit-");
    const oldRoot = join(parent, "old");
    const newRoot = join(parent, "new");
    const storesStateDir = join(parent, "state", "stores");
    makeStore(oldRoot, STORE_A);
    makeStore(newRoot, STORE_A);
    const resources = createStoreResources();
    const admitted: string[] = [];
    const refusal = new Error("the new root is not admitted");
    const base = writeContext(
      { root: oldRoot, storesStateDir },
      {
        resources,
        now: () => JAN,
        admission: {
          assertWriteAllowed: (target) => {
            admitted.push(target.root);
            if (target.root === newRoot) throw refusal;
            return true;
          },
        },
      },
    );
    let moved = false;
    const handle = openStore({
      ...base,
      withLock: <T>(target: string, fn: () => T, budgetMs?: number): T => {
        if (!moved && target.includes(join("locks", "private"))) {
          moved = true;
          writeFileSync(join(oldRoot, "relocated.json"), marker(STORE_A, newRoot));
        }
        return base.withLock(target, fn, budgetMs);
      },
    });
    let caught: unknown;
    try {
      appendRecords(handle, [
        input({ body: { text: "landed" } }),
        input({ partition: "private", body: { text: "moved" } }),
      ]);
    } catch (err) {
      caught = err;
    } finally {
      handle.close();
    }
    resources.close();
    expect(caught).toBe(refusal);
    expect(admitted).toEqual([oldRoot, newRoot]);
    const done = appendedBeforeFailure(caught);
    expect(done![0]!.record.body).toEqual({ text: "landed" });
    expect(done![1]).toBeUndefined();
    expect(existsSync(join(newRoot, "private", ...REL.split("/")))).toBe(false);
    expect(existsSync(join(oldRoot, "private", ...REL.split("/")))).toBe(false);
  }, 30_000);
});

describe("the store identity at the written root", () => {
  /** A handle whose shard lock runs `meanwhile` once before the locked work. */
  function openWithShardWait(f: Fixture, meanwhile: () => void): StoreHandle {
    const base = writeContext(f.where, { resources: f.resources, now: () => JAN });
    let ran = false;
    return openStore({
      ...base,
      withLock: <T>(target: string, fn: () => T, budgetMs?: number): T => {
        if (!ran && target.includes(join("locks", "shared"))) {
          ran = true;
          meanwhile();
        }
        return base.withLock(target, fn, budgetMs);
      },
    });
  }

  const shard = (f: Fixture) => join(f.where.root, "shared", ...REL.split("/"));

  test("a store replaced before the append is refused before any stamp is reserved", () => {
    const f = fixture("o2b-door-identity-before-");
    const handle = f.open();
    try {
      rmSync(join(f.where.root, "shared"), { recursive: true });
      makeStore(f.where.root, STORE_B, ["shared"]);
      expect(() => appendRecord(handle, input())).toThrow(StoreIdentityError);
      expect(existsSync(shard(f))).toBe(false);
      expect(existsSync(join(f.where.storesStateDir, STORE_A, "clock"))).toBe(false);
    } finally {
      handle.close();
    }
    f.resources.close();
  });

  test("a store replaced while the append waits for the shard lock takes no line", () => {
    const f = fixture("o2b-door-identity-replaced-");
    const handle = openWithShardWait(f, () => {
      rmSync(join(f.where.root, "shared"), { recursive: true });
      makeStore(f.where.root, STORE_B, ["shared"]);
    });
    try {
      expect(() => appendRecord(handle, input())).toThrow(StoreIdentityError);
      expect(existsSync(shard(f))).toBe(false);
    } finally {
      handle.close();
    }
    f.resources.close();
  });

  test("a partition folder removed while the append waits is not created again", () => {
    const f = fixture("o2b-door-identity-removed-");
    const handle = openWithShardWait(f, () => {
      rmSync(join(f.where.root, "shared"), { recursive: true });
    });
    try {
      expect(() => appendRecord(handle, input())).toThrow(StoreIdentityError);
      expect(existsSync(join(f.where.root, "shared"))).toBe(false);
    } finally {
      handle.close();
    }
    f.resources.close();
  });
});

describe("durable writes are flushed", () => {
  test("the shard line, the clock temp and the clock directory are fsynced before the append returns", () => {
    // The descriptor-to-path lookup below reads /proc, which only Linux has.
    if (process.platform !== "linux") return;
    const f = fixture("o2b-door-fsync-");
    const handle = f.open();
    const paths: string[] = [];
    const realFsync = fs.fsyncSync;
    const spy = spyOn(fs, "fsyncSync").mockImplementation((fd: number) => {
      try {
        paths.push(readlinkSync(`/proc/self/fd/${fd}`));
      } catch {
        // A descriptor already closed names nothing; the flush still ran.
      }
      return realFsync(fd);
    });
    try {
      appendRecord(handle, input());
    } finally {
      spy.mockRestore();
      handle.close();
    }
    f.resources.close();
    expect(paths.some((p) => p.endsWith(join("events", "dev-a", "2026-01.jsonl")))).toBe(true);
    expect(paths.some((p) => p.includes(join("clock")) && p.endsWith(".tmp"))).toBe(true);
    // The directory that holds the clock is flushed after the replace, so
    // the new entry survives a power loss and no stamp is issued twice.
    expect(paths.some((p) => p.endsWith(join("/", "clock")) && !p.endsWith(".tmp"))).toBe(true);
  });

  /** Append once while the flush of the clock's directory fails with `code`. */
  function appendWithClockDirFlushFailing(prefix: string, code: string) {
    const f = fixture(prefix);
    const handle = f.open();
    const realFsync = fs.fsyncSync;
    const spy = spyOn(fs, "fsyncSync").mockImplementation((fd: number) => {
      let path = "";
      try {
        path = readlinkSync(`/proc/self/fd/${fd}`);
      } catch {
        // A descriptor that names nothing is flushed as usual.
      }
      if (path.endsWith(join("/", "clock"))) {
        throw Object.assign(new Error(`${code}: clock directory flush`), { code });
      }
      return realFsync(fd);
    });
    let caught: unknown;
    try {
      appendRecord(handle, input());
    } catch (err) {
      caught = err;
    } finally {
      spy.mockRestore();
      handle.close();
    }
    f.resources.close();
    return { caught, shard: join(f.where.root, "shared", ...REL.split("/")) };
  }

  test("a clock whose directory entry cannot be flushed publishes no line", () => {
    if (process.platform !== "linux") return;
    const { caught, shard } = appendWithClockDirFlushFailing("o2b-door-clock-flush-", "EIO");
    expect((caught as NodeJS.ErrnoException | undefined)?.code).toBe("EIO");
    expect(appendedBeforeFailure(caught)).toBeNull();
    expect(existsSync(shard)).toBe(false);
  });

  test("a filesystem that cannot flush a directory at all still takes the append", () => {
    if (process.platform !== "linux") return;
    const { caught, shard } = appendWithClockDirFlushFailing("o2b-door-clock-noflush-", "EINVAL");
    expect(caught).toBeUndefined();
    expect(readFileSync(shard, "utf8")).toContain("hello");
  });
});

const SECOND_SHARD_TEXT = "refused";

describe("failure boundaries of a multi-shard batch", () => {
  test("a filesystem failure on the second shard names the first landed input", () => {
    const f = fixture("o2b-door-fs-stop-");
    const handle = f.open();
    const boom = new Error("disk stopped");
    const realWrite = fs.writeSync;
    // The second shard's line is told apart by its bytes, which holds on
    // every platform (no descriptor-to-path lookup).
    const spy = spyOn(fs, "writeSync").mockImplementation(((fd: number, ...rest: unknown[]) => {
      const data = rest[0];
      if (Buffer.isBuffer(data) && data.includes(SECOND_SHARD_TEXT)) throw boom;
      return (realWrite as (...args: unknown[]) => number)(fd, ...rest);
    }) as typeof fs.writeSync);
    let caught: unknown;
    try {
      appendRecords(handle, [
        input({ body: { text: "landed" } }),
        input({ partition: "private", body: { text: SECOND_SHARD_TEXT } }),
      ]);
    } catch (err) {
      caught = err;
    } finally {
      spy.mockRestore();
      handle.close();
    }
    expect(caught).toBe(boom);
    const done = appendedBeforeFailure(caught);
    expect(done![0]!.record.body).toEqual({ text: "landed" });
    expect(done![1]).toBeUndefined();
    // The refused shard was opened but no line reached it.
    const refusedPath = join(f.where.root, "private", ...REL.split("/"));
    expect(existsSync(refusedPath) ? readFileSync(refusedPath, "utf8") : "").not.toContain(
      SECOND_SHARD_TEXT,
    );
    f.resources.close();
  });

  test("a failure after the first shard is fsynced still names its landed input", () => {
    const f = fixture("o2b-door-after-fsync-");
    const handle = f.open();
    const boom = new Error("close failed after the flush");
    const realWrite = fs.writeSync;
    const realClose = fs.closeSync;
    let shardFd: number | null = null;
    const writeSpy = spyOn(fs, "writeSync").mockImplementation(((
      fd: number,
      ...rest: unknown[]
    ) => {
      const data = rest[0];
      if (Buffer.isBuffer(data) && data.includes(SECOND_SHARD_TEXT)) shardFd = fd;
      return (realWrite as (...args: unknown[]) => number)(fd, ...rest);
    }) as typeof fs.writeSync);
    const closeSpy = spyOn(fs, "closeSync").mockImplementation((fd: number) => {
      realClose(fd);
      if (fd === shardFd) throw boom;
    });
    let caught: unknown;
    try {
      appendRecords(handle, [input({ body: { text: SECOND_SHARD_TEXT } })]);
    } catch (err) {
      caught = err;
    } finally {
      writeSpy.mockRestore();
      closeSpy.mockRestore();
      handle.close();
    }
    expect(caught).toBe(boom);
    const done = appendedBeforeFailure(caught);
    expect(done![0]!.record.body).toEqual({ text: SECOND_SHARD_TEXT });
    f.resources.close();
  });

  test("the legacy afterShard stop through the adapter names the landed input", () => {
    const f = fixture("o2b-door-after-shard-");
    const legacyStore = {
      root: f.where.root,
      storeId: STORE_A,
      device: "dev-a",
      deviceStateDir: join(f.where.storesStateDir, STORE_A),
      partitions: new Set<"shared" | "private">(["shared", "private"]),
    };
    const boom = new Error("stop after first shard");
    let caught: unknown;
    try {
      legacyAppendRecords(
        legacyStore,
        [
          input({ body: { text: "landed" } }),
          input({ partition: "private", body: { text: "refused" } }),
        ] as never,
        {
          now: () => JAN,
          afterShard: () => {
            throw boom;
          },
        },
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toBe(boom);
    const done = legacyAppendedBeforeFailure(caught);
    expect(done![0]!.record.body).toEqual({ text: "landed" });
    expect(done![1]).toBeUndefined();
    expect(existsSync(join(f.where.root, "private", ...REL.split("/")))).toBe(false);
    f.resources.close();
  });

  test("interleaved inputs keep input order in results and per-shard order on disk", () => {
    const f = fixture("o2b-door-interleaved-");
    const handle = f.open();
    try {
      const results = appendRecords(handle, [
        input({ body: { text: "a-shared" } }),
        input({ partition: "private", body: { text: "b-private" } }),
        input({ body: { text: "z".repeat(20_000) } }),
        input({ partition: "private", body: { text: "d-private" } }),
      ]);
      expect(results.map((r) => r.record.body["text"])).toEqual([
        "a-shared",
        "b-private",
        "z".repeat(20_000),
        "d-private",
      ]);
      expect(results.map((r) => r.spilled)).toEqual([false, false, true, false]);
      expect(readShard(handle, "shared", REL).records.map((r) => r.record.body["text"])).toEqual([
        "a-shared",
        "z".repeat(20_000),
      ]);
      expect(readShard(handle, "private", REL).records.map((r) => r.record.body["text"])).toEqual([
        "b-private",
        "d-private",
      ]);
      const stamps = results.map((r) => parseHlc(r.record.hlc)!);
      for (let i = 1; i < stamps.length; i++) {
        expect(stamps[i]!.counter).toBeGreaterThan(stamps[i - 1]!.counter);
      }
    } finally {
      handle.close();
    }
    f.resources.close();
  });
});

function sleepSyncMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

describe("lock interplay", () => {
  test("an engine append waits until a legacy hold on the shard lock is released", async () => {
    const f = fixture("o2b-door-lock-wait-");
    const handle = f.open();
    const target = shardLockTarget(handle.deviceStateDir, "shared", REL);
    const parent = mkTemp("o2b-door-lock-holder-");
    const script = join(parent, "hold.ts");
    const ready = join(parent, "ready");
    writeFileSync(
      script,
      [
        `import { writeFileSync } from "node:fs";`,
        `import { withLocalLock } from ${JSON.stringify(pathToFileURL(LOCAL_LOCK).href)};`,
        `const [target, readyFile] = process.argv.slice(2);`,
        `withLocalLock(target, () => {`,
        `  writeFileSync(readyFile, "held\\n");`,
        `  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600);`,
        `});`,
        ``,
      ].join("\n"),
    );
    const child = Bun.spawn([process.execPath, "run", script, target, ready], {
      stdout: "inherit",
      stderr: "inherit",
    });
    try {
      const deadline = Date.now() + 15_000;
      while (!existsSync(ready)) {
        if (Date.now() > deadline) throw new Error("the holder never took the lock");
        sleepSyncMs(10);
      }
      const started = Date.now();
      const result = appendRecord(handle, input());
      expect(Date.now() - started).toBeGreaterThanOrEqual(400);
      expect(result.record.body).toEqual({ text: "hello" });
    } finally {
      await child.exited;
      handle.close();
    }
    f.resources.close();
  }, 60_000);

  test("an expired shard lock is taken over by the engine and by the legacy writer", () => {
    const f = fixture("o2b-door-lock-expired-");
    const handle = f.open();
    const target = shardLockTarget(handle.deviceStateDir, "shared", REL);
    const ageLock = () => {
      mkdirSync(`${target}.lock`, { recursive: true });
      const old = new Date(Date.now() - 120_000);
      utimesSync(`${target}.lock`, old, old);
    };
    try {
      ageLock();
      const door = appendRecord(handle, input({ body: { text: "door takeover" } }));
      expect(door.record.body).toEqual({ text: "door takeover" });
      const legacyStore = {
        root: f.where.root,
        storeId: STORE_A,
        device: "dev-a",
        deviceStateDir: join(f.where.storesStateDir, STORE_A),
        partitions: new Set<"shared" | "private">(["shared", "private"]),
      };
      ageLock();
      const legacy = legacyAppendRecords(
        legacyStore,
        [input({ body: { text: "legacy takeover" } })],
        {
          now: () => JAN,
        },
      );
      expect(legacy[0]!.record.body).toEqual({ text: "legacy takeover" });
      expect(readShard(handle, "shared", REL).records).toHaveLength(2);
    } finally {
      handle.close();
    }
    f.resources.close();
  });
});
