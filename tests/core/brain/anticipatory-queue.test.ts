/**
 * The anticipatory refresh queue (`src/core/delivery/anticipatory-queue.ts`):
 * the hand-off between the session capture hook and its refresh worker.
 * Requests are written atomically, processed oldest first, one worker
 * per vault, and a request that arrives while the worker is finishing is
 * still processed before the drain returns.
 *
 * A request is removed only after its refresh: the worker marks it in
 * flight (`.a1.json`, `.a2.json`, ...), refreshes, then removes it. A
 * worker killed in between leaves the request for the next one, up to
 * three attempts. The worker never debounces and never moves the cache
 * back in event time (`queued: true` of `refreshAnticipatoryCache`), so
 * the cache the queue leaves is never staler than the inline order would
 * have left it. The worker lock is the product's process lock, judged by
 * its holder's process, never by age alone.
 *
 * The capture outbox of the same file is killed at every step at the end
 * of this file; its other rules are in
 * `tests/core/delivery/capture-outbox.test.ts`.
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

import {
  anticipatoryCachePath,
  refreshAnticipatoryCache,
} from "../../../src/core/delivery/anticipatory-cache.ts";
import {
  ANTICIPATORY_QUEUE_MAX,
  ANTICIPATORY_REQUEST_MAX_ATTEMPTS,
  ANTICIPATORY_WORKER_CEILING_MS,
  anticipatoryQueueDir,
  anticipatoryWorkerWanted,
  drainAnticipatoryQueue,
  enqueueAnticipatoryRefresh,
  type AnticipatoryRefresh,
  type AnticipatoryRefreshRequest,
} from "../../../src/core/delivery/anticipatory-queue.ts";
import { recordLineageObservation } from "../../../src/core/audit/lineage/ledger.ts";
import { brainDirs, brainConfigPath } from "../../../src/core/brain/paths.ts";
import { captureSessionLifecycleEvent } from "../../../src/core/brain/session-lifecycle.ts";
import { processStartIdentity } from "../../../src/core/runtime/process-identity.ts";
import { makeStoreEnv, type StoreEnv } from "../../core/store/fixtures/store-env.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../../helpers/platform.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { stampReads, searchOperations } from "../../helpers/search-ports.ts";
import { endPartsOf, linesOf } from "../delivery/fixtures/capture-stand-in.ts";
import {
  DAY,
  entryOf,
  makeScratch,
  MINUTE,
  parkedIn,
  put,
  type Scratch,
  T0 as OUTBOX_T0,
  waitingIn,
} from "../delivery/fixtures/outbox.ts";
import { POISON, workOutbox } from "./fixtures/capture-outbox-worker.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

const T0 = new Date("2026-06-10T12:00:00Z");
const SESSION = "queue-session-1";

/**
 * The mtime every file the pack's stamp covers is given on a fixture
 * vault: two fixture vaults built the same way then stamp equally, so a
 * cache built on one is byte-identical to a cache built on the other.
 */
const TWIN_STAMP_TIME = new Date(1_700_000_000_000);

/** A store env with a bootstrapped vault (the fixture's legacy `Brain/` tree), its stamp files set to one time. */
function makeVaultEnv(): StoreEnv {
  const e = makeStoreEnv("o2b-anticipatory-queue-");
  // Held before anything else can throw, so afterEach removes it.
  env = e;
  const dirs = brainDirs(e.vault);
  for (const path of [
    brainConfigPath(e.vault),
    ...[dirs.preferences, dirs.retired].flatMap(listFiles),
  ]) {
    utimesSync(path, TWIN_STAMP_TIME, TWIN_STAMP_TIME);
  }
  return e;
}

function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map((name) => join(dir, name));
}

/** A store env whose vault knows the session's lineage root (`root-1`). */
function vaultEnv(): StoreEnv {
  const e = makeVaultEnv();
  recordLineageObservation(e.vault, {
    sessionId: SESSION,
    at: T0.toISOString(),
    event: "SessionStart",
    lineage: { rootId: "root-1", parentId: "root-1", depth: 0, source: "payload" },
  });
  return e;
}

function queueFiles(vault: string, suffix: string): string[] {
  const dir = anticipatoryQueueDir(vault);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(suffix))
    .toSorted();
}

/** A refresh that records every call, and optionally enqueues on a given call. */
function recordingRefresh(onCall?: (index: number) => void): {
  calls: Array<{ sessionId: string; signalText: string | undefined; now: Date }>;
  refresh: AnticipatoryRefresh;
} {
  const calls: Array<{ sessionId: string; signalText: string | undefined; now: Date }> = [];
  let index = 0;
  return {
    calls,
    refresh: (_vault, request) => {
      calls.push({
        sessionId: request.sessionId,
        signalText: request.signalText,
        now: request.now,
      });
      index += 1;
      onCall?.(index);
    },
  };
}

/**
 * The refresh the refresh worker runs: the real one, with the queued
 * flag (`queued: true`): never debounced, never back in event time.
 */
const queuedRefresh: AnticipatoryRefresh = async (vault, request) => {
  await refreshAnticipatoryCache(
    vault,
    {
      searchOperations,
      stampReads,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      ...request,
      queued: true,
    },
    defaultConfigPath(),
  );
};

function workerHolderPath(vault: string): string {
  return join(anticipatoryQueueDir(vault), "refresh-worker.holder");
}

/** A worker lock holder record, as `acquireProcessLock` writes it. */
function writeWorkerHolder(
  vault: string,
  holder: { readonly pid: number; readonly started: string | null; readonly at: number },
): string {
  const path = workerHolderPath(vault);
  mkdirSync(anticipatoryQueueDir(vault), { recursive: true });
  writeFileSync(path, JSON.stringify({ ...holder, token: "a-token" }));
  return path;
}

/** The name a request takes while its first attempt is in flight. */
function inFlight(name: string): string {
  return name.replace(/\.json$/, ".a1.json");
}

/** A clock that counts how often the drain asks it, on the real time. */
function countingClock(): { now: () => number; reads: () => number } {
  let reads = 0;
  return { now: () => ((reads += 1), Date.now()), reads: () => reads };
}

/** The vault's queue directory, made (the first enqueue makes it otherwise). */
function queueDir(vault: string): string {
  const dir = anticipatoryQueueDir(vault);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** A queue entry the worker cannot advance, sorted before any real request of `T0`. */
const STUCK_NAME = "0000000000001-1-aaaaaaaaaaaa.json";

/**
 * The drain under a deadline of a few seconds: the valid request is
 * refreshed, and the drain returns long before the deadline instead of
 * passing over the entry it cannot advance until the deadline. The clock
 * is asked once on entry, once per entry met and once at the last look:
 * a bounded count, not one per pass of a busy loop.
 */
async function assertReturnsPromptly(vault: string, stuckPath: string): Promise<void> {
  enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, signalText: "valid", now: T0 });
  const clock = countingClock();
  const { calls, refresh } = recordingRefresh();
  const start = Date.now();
  expect(
    await drainAnticipatoryQueue(vault, refresh, { deadline: start + 3_000, now: clock.now }),
  ).toBe(1);
  expect(Date.now() - start).toBeLessThan(1_000);
  expect(calls).toEqual([{ sessionId: SESSION, signalText: "valid", now: T0 }]);
  expect(clock.reads()).toBeLessThanOrEqual(8);
  // Left for whoever can advance it; the lock is free for the next worker.
  expect(existsSync(stuckPath)).toBe(true);
  expect(existsSync(workerHolderPath(vault))).toBe(false);
  expect(anticipatoryWorkerWanted(vault)).toBe(true);
}

function cachePath(vault: string): string {
  return anticipatoryCachePath(vault, defaultConfigPath(), "root-1");
}

function cacheSignal(vault: string): string | undefined {
  return (JSON.parse(readFileSync(cachePath(vault), "utf8")) as { signal?: string }).signal;
}

/** A preference page under `Brain/preferences/`, the way the cache tests make the pack's stamp drift. */
function writePref(vault: string, slug: string, body: string, mtimeSeconds: number): void {
  const path = join(vault, "Brain", "preferences", `pref-${slug}.md`);
  writeFileSync(
    path,
    [
      "---",
      `id: pref-${slug}`,
      `topic: ${slug}`,
      "principle: p",
      "tier: core",
      "---",
      "",
      body,
    ].join("\n"),
  );
  utimesSync(path, mtimeSeconds, mtimeSeconds);
}

describe("enqueueAnticipatoryRefresh", () => {
  test("writes one request file with the request's fields and leaves no .tmp", () => {
    const { vault } = vaultEnv();
    const now = new Date("2026-06-10T12:00:05.000Z");
    expect(enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, signalText: "warm", now })).toBe(
      true,
    );
    const files = queueFiles(vault, ".json");
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{13}-\d+-[0-9a-f]{12}\.json$/);
    expect(files[0]!.startsWith(`${now.getTime()}-`)).toBe(true);
    expect(queueFiles(vault, ".tmp")).toEqual([]);
    expect(JSON.parse(readFileSync(join(anticipatoryQueueDir(vault), files[0]!), "utf8"))).toEqual({
      vault,
      sessionId: SESSION,
      signalText: "warm",
      now: now.toISOString(),
    });
  });

  test("a request without signal text carries no signalText field", () => {
    const { vault } = vaultEnv();
    expect(enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, now: T0 })).toBe(true);
    const [file] = queueFiles(vault, ".json");
    expect(JSON.parse(readFileSync(join(anticipatoryQueueDir(vault), file!), "utf8"))).toEqual({
      vault,
      sessionId: SESSION,
      now: T0.toISOString(),
    });
  });

  test(`a queue of ${ANTICIPATORY_QUEUE_MAX} requests takes no more`, () => {
    const { vault } = vaultEnv();
    for (let i = 0; i < ANTICIPATORY_QUEUE_MAX; i++) {
      expect(
        enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, now: new Date(T0.getTime() + i) }),
      ).toBe(true);
    }
    expect(queueFiles(vault, ".json")).toHaveLength(ANTICIPATORY_QUEUE_MAX);
    expect(enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, now: T0 })).toBe(false);
    expect(queueFiles(vault, ".json")).toHaveLength(ANTICIPATORY_QUEUE_MAX);
  });
});

describe("anticipatoryWorkerWanted", () => {
  test("true with no holder record", () => {
    const { vault } = vaultEnv();
    expect(anticipatoryWorkerWanted(vault)).toBe(true);
    enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, now: T0 }); // makes the directory
    expect(anticipatoryWorkerWanted(vault)).toBe(true);
  });

  test("false while a live young holder runs", () => {
    const { vault } = vaultEnv();
    writeWorkerHolder(vault, {
      pid: process.pid,
      started: processStartIdentity(process.pid),
      at: Date.now(),
    });
    expect(anticipatoryWorkerWanted(vault)).toBe(false);
  });

  test("true when the holder's pid is gone", () => {
    const { vault } = vaultEnv();
    const dead = Bun.spawnSync([process.execPath, "-e", ""]);
    writeWorkerHolder(vault, { pid: dead.pid, started: null, at: Date.now() });
    expect(anticipatoryWorkerWanted(vault)).toBe(true);
  });

  test(`true while a live holder is older than the ceiling plus 60 s (${ANTICIPATORY_WORKER_CEILING_MS} ms ceiling)`, () => {
    const { vault } = vaultEnv();
    const tooOld = Date.now() - ANTICIPATORY_WORKER_CEILING_MS - 60_000 - 1;
    writeWorkerHolder(vault, {
      pid: process.pid,
      started: processStartIdentity(process.pid),
      at: tooOld,
    });
    expect(anticipatoryWorkerWanted(vault)).toBe(true);
  });

  test("true when the holder record cannot be read", () => {
    const { vault } = vaultEnv();
    const path = workerHolderPath(vault);
    mkdirSync(anticipatoryQueueDir(vault), { recursive: true });
    writeFileSync(path, "{not a record");
    expect(anticipatoryWorkerWanted(vault)).toBe(true);
  });

  // A worker killed whose pid now names another process: its record is
  // dead all the same, and a hook must not wait for the stale limit before
  // it starts a worker (nor skip the fallback drain) for a queued request.
  // The identity query is a PowerShell process on Windows, too slow for a
  // hook: there the pid probe alone decides, and this record reads as live.
  test.skipIf(IS_WINDOWS)(
    "true when the holder's pid is alive but names another process now",
    () => {
      const { vault } = vaultEnv();
      writeWorkerHolder(vault, {
        pid: process.pid,
        started: "another-process-entirely",
        at: Date.now(),
      });
      expect(anticipatoryWorkerWanted(vault)).toBe(true);
    },
  );

  // No identity was recorded (a record written where none could be read):
  // the pid probe alone cannot tell, so the age rule stands.
  test("false for a young live holder whose start identity was not recorded", () => {
    const { vault } = vaultEnv();
    writeWorkerHolder(vault, { pid: process.pid, started: null, at: Date.now() });
    expect(anticipatoryWorkerWanted(vault)).toBe(false);
  });
});

describe("drainAnticipatoryQueue", () => {
  test("drains two requests of one session in enqueue order", async () => {
    const { vault } = vaultEnv();
    const later = new Date(T0.getTime() + 30_000);
    enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, signalText: "first", now: T0 });
    enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, signalText: "second", now: later });
    const { calls, refresh } = recordingRefresh();
    expect(await drainAnticipatoryQueue(vault, refresh)).toBe(2);
    expect(calls).toEqual([
      { sessionId: SESSION, signalText: "first", now: T0 },
      { sessionId: SESSION, signalText: "second", now: later },
    ]);
    expect(queueFiles(vault, ".json")).toEqual([]);
    expect(existsSync(workerHolderPath(vault))).toBe(false);
  });

  test("a single request through the queue writes what one inline call writes on a twin vault", async () => {
    const request: AnticipatoryRefreshRequest = {
      sessionId: SESSION,
      signalText: "debugging the indexer",
      now: T0,
    };
    // Inline, on a twin vault: built by the same fixture with the same
    // stamp file times, so its pack stamps and reads the same.
    const twin = vaultEnv();
    expect(
      (
        await refreshAnticipatoryCache(
          twin.vault,
          {
            searchOperations,
            stampReads,
            ...request,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
          },
          defaultConfigPath(),
        )
      ).refreshed,
    ).toBe(true);
    const inlineBytes = readFileSync(cachePath(twin.vault), "utf8");
    expect(cacheSignal(twin.vault)).toBe("debugging the indexer");
    twin.cleanup();
    env = undefined;

    const { vault } = vaultEnv();
    expect(enqueueAnticipatoryRefresh(vault, request)).toBe(true);
    expect(await drainAnticipatoryQueue(vault, queuedRefresh)).toBe(1);
    expect(queueFiles(vault, ".json")).toEqual([]);
    // The same input gives the same bytes.
    expect(readFileSync(cachePath(vault), "utf8")).toBe(inlineBytes);
  });

  describe("the worker's refresh is never staler than inline (queued: true)", () => {
    // The reviewer's case: event A, then a preference changes, then
    // event B inside the TTL. Inline, A's cache carries the old stamp, B
    // sees the drift and rebuilds with B's signal. The worker builds A
    // after the change, so B finds nothing to refuse: with the debounce it
    // kept A's signal, staler than inline.
    test("a later request inside the TTL rebuilds with its own signal", async () => {
      const { vault } = vaultEnv();
      const later = new Date(T0.getTime() + 60_000);
      enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, signalText: "first", now: T0 });
      writePref(vault, "moved", "a body", 1_700_000_500);
      enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, signalText: "second", now: later });
      expect(await drainAnticipatoryQueue(vault, queuedRefresh)).toBe(2);
      expect(cacheSignal(vault)).toBe("second");
    });

    // The design's counter-example to "a cache written after the event
    // cannot debounce it": the worker builds A (with the new stamp) BEFORE
    // event B, and B falls inside the TTL. A rule by the cache's write
    // time debounces B (the cache predates the event) and keeps A's
    // signal; only a worker that never debounces ends with B's.
    test("a request inside the TTL after the worker built the previous one rebuilds", async () => {
      const { vault } = vaultEnv();
      // Real times: event A half a minute ago, its cache written now.
      const a = new Date(Date.now() - 30_000);
      enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, signalText: "first", now: a });
      writePref(vault, "moved", "a body", 1_700_000_500);
      expect(await drainAnticipatoryQueue(vault, queuedRefresh)).toBe(1);
      expect(cacheSignal(vault)).toBe("first");
      // Event B: after the cache file was written, inside the TTL.
      const b = new Date(statSync(cachePath(vault)).mtimeMs + 1);
      expect(b.getTime() - a.getTime()).toBeLessThan(120_000);
      enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, signalText: "second", now: b });
      expect(await drainAnticipatoryQueue(vault, queuedRefresh)).toBe(1);
      expect(cacheSignal(vault)).toBe("second");
    });

    test("a request older than the cache on disk never moves it back in event time", async () => {
      const { vault } = vaultEnv();
      // An inline refresh (the dedup worker, the CLI) for the later event.
      const later = new Date(T0.getTime() + 120_000);
      expect(
        (
          await refreshAnticipatoryCache(
            vault,
            {
              searchOperations,
              stampReads,
              platformDirsEnv: processDirsEnv(),
              protectToOwner: restrictToOwner,
              sessionId: SESSION,
              signalText: "later",
              now: later,
            },
            defaultConfigPath(),
          )
        ).refreshed,
      ).toBe(true);
      const before = readFileSync(cachePath(vault), "utf8");
      const earlier = new Date(T0.getTime() + 60_000);
      enqueueAnticipatoryRefresh(vault, {
        sessionId: SESSION,
        signalText: "earlier",
        now: earlier,
      });
      expect(await drainAnticipatoryQueue(vault, queuedRefresh)).toBe(1);
      expect(readFileSync(cachePath(vault), "utf8")).toBe(before);
      expect(cacheSignal(vault)).toBe("later");
      expect(queueFiles(vault, ".json")).toEqual([]);
    });
  });

  describe("the worker lock", () => {
    test("a live holder is never taken over by age: 0, the queue untouched", async () => {
      const { vault } = vaultEnv();
      enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, now: T0 });
      const path = writeWorkerHolder(vault, {
        pid: process.pid,
        started: processStartIdentity(process.pid),
        at: Date.now() - 3_600_000,
      });
      const old = new Date(Date.now() - 3_600_000);
      utimesSync(path, old, old);
      const { calls, refresh } = recordingRefresh();
      expect(await drainAnticipatoryQueue(vault, refresh)).toBe(0);
      expect(calls).toEqual([]);
      expect(queueFiles(vault, ".json")).toHaveLength(1);
      // The lock is the other worker's: it is still there.
      expect(existsSync(path)).toBe(true);
    });

    test("a holder whose pid is gone is taken over", async () => {
      const { vault } = vaultEnv();
      enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, now: T0 });
      const dead = Bun.spawnSync([process.execPath, "-e", ""]);
      writeWorkerHolder(vault, { pid: dead.pid, started: null, at: Date.now() - 3_600_000 });
      const { calls, refresh } = recordingRefresh();
      expect(await drainAnticipatoryQueue(vault, refresh)).toBe(1);
      expect(calls).toHaveLength(1);
      expect(existsSync(workerHolderPath(vault))).toBe(false);
    });

    test("a holder whose pid now names another process is taken over", async () => {
      const { vault } = vaultEnv();
      enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, now: T0 });
      writeWorkerHolder(vault, {
        pid: process.pid,
        started: "another-process-entirely",
        at: Date.now(),
      });
      const { calls, refresh } = recordingRefresh();
      expect(await drainAnticipatoryQueue(vault, refresh)).toBe(1);
      expect(calls).toHaveLength(1);
      expect(existsSync(workerHolderPath(vault))).toBe(false);
    });
  });

  describe("the deadline", () => {
    test("past it between two requests, the second stays queued and the lock is free", async () => {
      const { vault } = vaultEnv();
      enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, signalText: "first", now: T0 });
      enqueueAnticipatoryRefresh(vault, {
        sessionId: SESSION,
        signalText: "second",
        now: new Date(T0.getTime() + 1_000),
      });
      const start = Date.now();
      let clock = start;
      const { calls, refresh } = recordingRefresh(() => {
        clock = start + 10_000; // the first refresh ran past the deadline
      });
      const processed = await drainAnticipatoryQueue(vault, refresh, {
        deadline: start + 5_000,
        now: () => clock,
      });
      expect(processed).toBe(1);
      expect(calls.map((call) => call.signalText)).toEqual(["first"]);
      expect(queueFiles(vault, ".json")).toHaveLength(1);
      expect(existsSync(workerHolderPath(vault))).toBe(false);
      expect(anticipatoryWorkerWanted(vault)).toBe(true);
      // The next worker takes the rest.
      expect(await drainAnticipatoryQueue(vault, refresh)).toBe(1);
      expect(queueFiles(vault, ".json")).toEqual([]);
    });

    test("a deadline already passed takes nothing and leaves the queue", async () => {
      const { vault } = vaultEnv();
      enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, now: T0 });
      const { calls, refresh } = recordingRefresh();
      expect(await drainAnticipatoryQueue(vault, refresh, { deadline: Date.now() - 1 })).toBe(0);
      expect(calls).toEqual([]);
      expect(queueFiles(vault, ".json")).toHaveLength(1);
    });

    test("a throw inside the loop releases the lock", async () => {
      const { vault } = vaultEnv();
      enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, now: T0 });
      enqueueAnticipatoryRefresh(vault, {
        sessionId: SESSION,
        now: new Date(T0.getTime() + 1_000),
      });
      let reads = 0;
      const { refresh } = recordingRefresh();
      const processed = await drainAnticipatoryQueue(vault, refresh, {
        deadline: T0.getTime(),
        now: () => {
          reads += 1;
          // The entry check and the check before the first request read the
          // clock; the one before the second request throws.
          if (reads === 3) throw new Error("the clock failed");
          return 0;
        },
      });
      expect(processed).toBe(1);
      expect(queueFiles(vault, ".json")).toHaveLength(1);
      expect(existsSync(workerHolderPath(vault))).toBe(false);
      expect(anticipatoryWorkerWanted(vault)).toBe(true);
    });
  });

  describe("a request is removed only after its refresh", () => {
    test("the in-flight request is on disk while its refresh runs, and in queue order", async () => {
      const { vault } = vaultEnv();
      enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, signalText: "first", now: T0 });
      enqueueAnticipatoryRefresh(vault, {
        sessionId: SESSION,
        signalText: "second",
        now: new Date(T0.getTime() + 1_000),
      });
      const [first, second] = queueFiles(vault, ".json");
      const seen: string[][] = [];
      const { refresh } = recordingRefresh(() => {
        seen.push(queueFiles(vault, ".json").toSorted());
      });
      expect(await drainAnticipatoryQueue(vault, refresh)).toBe(2);
      // The attempt suffix keeps the key, so the in-flight request stays
      // in its place of the queue order.
      expect(seen).toEqual([[inFlight(first!), second!], [inFlight(second!)]]);
      expect(queueFiles(vault, ".json")).toEqual([]);
    });

    test("a request already on its last attempt is dropped without a refresh", async () => {
      const { vault } = vaultEnv();
      const dir = anticipatoryQueueDir(vault);
      enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, now: T0 });
      const last = ANTICIPATORY_REQUEST_MAX_ATTEMPTS;
      expect(last).toBe(3);
      writeFileSync(
        join(dir, `${T0.getTime()}-1-000000000000.a${last}.json`),
        JSON.stringify({ vault, sessionId: "poison", now: T0.toISOString() }),
      );
      const { calls, refresh } = recordingRefresh();
      expect(await drainAnticipatoryQueue(vault, refresh)).toBe(1);
      expect(calls.map((call) => call.sessionId)).toEqual([SESSION]);
      expect(queueFiles(vault, ".json")).toEqual([]);
    });

    test("a failing refresh removes its request and the next one is processed", async () => {
      const { vault } = vaultEnv();
      enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, now: T0 });
      enqueueAnticipatoryRefresh(vault, {
        sessionId: SESSION,
        now: new Date(T0.getTime() + 30_000),
      });
      let calls = 0;
      const processed = await drainAnticipatoryQueue(vault, (_target, request) => {
        calls += 1;
        expect(queueFiles(vault, ".json").some((name) => name.endsWith(".a1.json"))).toBe(true);
        if (calls === 1) {
          throw new Error("refresh failed");
        }
        expect(request.now.getTime()).toBe(T0.getTime() + 30_000);
      });
      expect(processed).toBe(2);
      expect(calls).toBe(2);
      expect(queueFiles(vault, ".json")).toEqual([]);
      expect(existsSync(workerHolderPath(vault))).toBe(false);
    });

    // SIGKILL of its own process is not a portable way to end a child on
    // Windows, so the kill itself is proven on the other platforms only.
    test.skipIf(IS_WINDOWS)(
      "a worker killed mid-refresh leaves the request in flight for the next one",
      async () => {
        const { vault } = vaultEnv();
        enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, signalText: "again", now: T0 });
        const child = join(import.meta.dir, "fixtures", "anticipatory-queue-kill-child.ts");
        const killed = Bun.spawnSync({
          cmd: [process.execPath, "run", child, vault],
          env: process.env,
          stdout: "pipe",
          stderr: "pipe",
        });
        expect(killed.exitCode).not.toBe(0);
        // The request is still queued, marked as its first attempt.
        expect(queueFiles(vault, ".json")).toHaveLength(1);
        expect(queueFiles(vault, ".json")[0]).toMatch(/\.a1\.json$/);

        const { calls, refresh } = recordingRefresh();
        expect(await drainAnticipatoryQueue(vault, refresh)).toBe(1);
        expect(calls).toEqual([{ sessionId: SESSION, signalText: "again", now: T0 }]);
        expect(queueFiles(vault, ".json")).toEqual([]);
        expect(existsSync(workerHolderPath(vault))).toBe(false);
      },
    );
  });

  test("a request of another vault is dropped and never passed to the refresh", async () => {
    const { vault } = vaultEnv();
    const other = "/nowhere/another-vault";
    const dir = anticipatoryQueueDir(vault);
    enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, now: T0 });
    writeFileSync(
      join(dir, `${T0.getTime() + 1}-1-000000000000.json`),
      JSON.stringify({ vault: other, sessionId: "foreign", now: T0.toISOString() }),
    );
    writeFileSync(join(dir, `${T0.getTime() + 2}-1-000000000000.json`), "{not json");
    const { calls, refresh } = recordingRefresh();
    expect(await drainAnticipatoryQueue(vault, refresh)).toBe(1);
    expect(calls.map((call) => call.sessionId)).toEqual([SESSION]);
    expect(queueFiles(vault, ".json")).toEqual([]);
  });

  describe("the vault as the hook spells it", () => {
    // The request stores `resolve(vault)`; a vault configured as
    // `VAULT_DIR=/x/vault/` reaches the hook with the slash, since
    // `resolveVault` keeps the env value. One queue either way (its key is
    // a digest of the resolved path), and the drain compares and refreshes
    // with the resolved path: with the slash as given, every request read
    // as another vault's and was dropped unrefreshed.
    test.each([
      [
        "the plain path enqueued, the slashed path drained",
        (v: string) => v,
        (v: string) => `${v}/`,
      ],
      [
        "the slashed path enqueued, the plain path drained",
        (v: string) => `${v}/`,
        (v: string) => v,
      ],
    ])(
      "%s: the request is refreshed and the queue is empty",
      async (_case, enqueueVault, drainVault) => {
        const { vault } = vaultEnv();
        expect(
          enqueueAnticipatoryRefresh(enqueueVault(vault), {
            sessionId: SESSION,
            signalText: "warm",
            now: T0,
          }),
        ).toBe(true);
        // The resolved path names the same cache file as the slashed one, so
        // the worker's refresh lands where the inline refresh would.
        expect(anticipatoryCachePath(`${vault}/`, defaultConfigPath(), "root-1")).toBe(
          anticipatoryCachePath(vault, defaultConfigPath(), "root-1"),
        );
        const targets: string[] = [];
        const { calls } = recordingRefresh();
        expect(
          await drainAnticipatoryQueue(drainVault(vault), (target, request) => {
            targets.push(target);
            calls.push({
              sessionId: request.sessionId,
              signalText: request.signalText,
              now: request.now,
            });
          }),
        ).toBe(1);
        expect(calls).toEqual([{ sessionId: SESSION, signalText: "warm", now: T0 }]);
        expect(targets).toEqual([resolve(vault)]);
        expect(queueFiles(vault, ".json")).toEqual([]);
        expect(existsSync(workerHolderPath(vault))).toBe(false);
      },
    );
  });

  describe("a pass that changes nothing ends the drain", () => {
    test("an entry that is a directory", async () => {
      const { vault } = vaultEnv();
      const dir = queueDir(vault);
      mkdirSync(join(dir, STUCK_NAME));
      await assertReturnsPromptly(vault, join(dir, STUCK_NAME));
    });

    // A file mode 000 cannot be built on Windows (chmod keeps it readable)
    // nor read as denied by root.
    test.skipIf(CHMOD_CANNOT_DENY)("an entry that cannot be read", async () => {
      const { vault } = vaultEnv();
      const dir = queueDir(vault);
      const dark = join(dir, STUCK_NAME);
      writeFileSync(
        dark,
        JSON.stringify({ vault: resolve(vault), sessionId: SESSION, now: T0.toISOString() }),
      );
      chmodSync(dark, 0o000);
      try {
        await assertReturnsPromptly(vault, dark);
      } finally {
        chmodSync(dark, 0o600); // so the fixture can be removed
      }
    });
  });

  describe("a request that is not a plain object (null, a number, a string, an array)", () => {
    test("each is dropped, the valid request after them is processed, the lock is free", async () => {
      const { vault } = vaultEnv();
      const dir = anticipatoryQueueDir(vault);
      enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, signalText: "valid", now: T0 });
      const bad = ["null", "42", '"x"', "[]"];
      bad.forEach((text, i) => {
        const key = `${T0.getTime() - 10_000 + i}-1-000000000000`;
        writeFileSync(join(dir, `${key}.json`), text);
      });
      const { calls, refresh } = recordingRefresh();
      expect(await drainAnticipatoryQueue(vault, refresh)).toBe(1);
      expect(calls).toEqual([{ sessionId: SESSION, signalText: "valid", now: T0 }]);
      expect(queueFiles(vault, ".json")).toEqual([]);
      expect(existsSync(workerHolderPath(vault))).toBe(false);
      expect(anticipatoryWorkerWanted(vault)).toBe(true);
    });
  });

  test("a request enqueued during the last refresh is processed before the drain returns", async () => {
    const { vault } = vaultEnv();
    enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, signalText: "first", now: T0 });
    const later = new Date(T0.getTime() + 30_000);
    const { calls, refresh } = recordingRefresh((index) => {
      if (index === 1) {
        expect(existsSync(workerHolderPath(vault))).toBe(true);
        enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, signalText: "late", now: later });
      }
    });
    expect(await drainAnticipatoryQueue(vault, refresh)).toBe(2);
    expect(calls.map((call) => call.signalText)).toEqual(["first", "late"]);
    expect(queueFiles(vault, ".json")).toEqual([]);
    expect(existsSync(workerHolderPath(vault))).toBe(false);
  });

  test("an empty queue returns 0 and leaves no lock", async () => {
    const { vault } = vaultEnv();
    const { calls, refresh } = recordingRefresh();
    expect(await drainAnticipatoryQueue(vault, refresh)).toBe(0);
    expect(calls).toEqual([]);
    expect(existsSync(workerHolderPath(vault))).toBe(false);
    // No mutex, no holder record: nothing of the lock stays behind.
    const dir = anticipatoryQueueDir(vault);
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
  });
});

describe("captureSessionLifecycleEvent with deferAnticipatoryRefresh", () => {
  const prompt = {
    hook_event_name: "UserPromptSubmit",
    session_id: SESSION,
    prompt: "an ordinary prompt with no marker",
    cwd: "",
  };

  test("a callback that takes the request saves the inline refresh", async () => {
    const { vault } = vaultEnv();
    const seen: unknown[] = [];
    await captureSessionLifecycleEvent(
      vault,
      { ...prompt, cwd: vault },
      {
        searchOperations,
        stampReads,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        protectToOwner: restrictToOwner,
        configPath: defaultConfigPath(),
        env: process.env,
        agent: "claude",
        now: T0,
        deferAnticipatoryRefresh: (request) => {
          seen.push(request);
          return true;
        },
      },
    );
    expect(seen).toEqual([{ sessionId: SESSION, signalText: prompt.prompt, now: T0 }]);
    // The fixture's lineage: the session's root is `root-1`.
    expect(existsSync(anticipatoryCachePath(vault, defaultConfigPath(), "root-1"))).toBe(false);
  });

  test("a callback that refuses leaves the inline refresh as it was", async () => {
    const { vault } = vaultEnv();
    await captureSessionLifecycleEvent(
      vault,
      { ...prompt, cwd: vault },
      {
        searchOperations,
        stampReads,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        protectToOwner: restrictToOwner,
        configPath: defaultConfigPath(),
        env: process.env,
        agent: "claude",
        now: T0,
        deferAnticipatoryRefresh: () => false,
      },
    );
    expect(existsSync(anticipatoryCachePath(vault, defaultConfigPath(), "root-1"))).toBe(true);
  });
});

/*
 * The outbox under SIGKILL. Each scenario is played once to its end, which
 * numbers the changes the worker makes to its files, and then once for
 * every number with a worker that dies right before that change. A second
 * worker finishes, and what is left must be what the undisturbed run left.
 */
describe.skipIf(IS_WINDOWS)("a capture worker killed between any two writes", () => {
  const CHILD = join(import.meta.dir, "fixtures", "capture-outbox-kill-child.ts");
  const PRELOAD = join(import.meta.dir, "fixtures", "kill-step-preload.ts");
  const AT_ONCE = 8;
  const KILL_TEST_MS = 120_000;

  interface Played {
    /** The changes made, the one the process died before included. */
    readonly steps: string[];
    readonly killed: boolean;
  }

  async function play(place: Scratch, args: ReadonlyArray<string>, killAt = 0): Promise<Played> {
    const stepsTo = join(place.root, "steps");
    const child = Bun.spawn([process.execPath, "--preload", PRELOAD, CHILD, ...args], {
      env: {
        ...process.env,
        // Device state of its own: the children run side by side.
        XDG_STATE_HOME: join(place.root, "state"),
        LOCALAPPDATA: join(place.root, "state"),
        KILL_AT: String(killAt),
        STEPS_TO: stepsTo,
      },
      stdout: "ignore",
      stderr: "pipe",
    });
    const stderr = await new Response(child.stderr).text();
    await child.exited;
    const killed = child.signalCode === "SIGKILL";
    if (!killed && child.exitCode !== 0) throw new Error(stderr);
    const steps = existsSync(stepsTo) ? readFileSync(stepsTo, "utf8").trimEnd().split("\n") : [];
    return { steps, killed };
  }

  /**
   * A process killed while it takes or releases a lock leaves the short
   * mutex of the lock, which counts as abandoned after a minute: until
   * then every worker leaves at once. The second worker comes later.
   */
  function letTheMutexAge({ outbox }: Scratch): void {
    const locks = join(outbox, "locks");
    if (!existsSync(locks)) return;
    const old = new Date(Date.now() - 2 * MINUTE);
    for (const name of readdirSync(locks)) utimesSync(join(locks, name), old, old);
  }

  /** What a reader of the store and of the outbox finds. An end part may run twice: both are idempotent. */
  function outcome({ outbox, store }: Scratch): unknown {
    const facts = join(store, "facts");
    return {
      facts: existsSync(facts) ? readdirSync(facts).toSorted() : [],
      lines: linesOf(store),
      pulse: [...new Set(endPartsOf(store, "pulse"))].toSorted(),
      gaps: [...new Set(endPartsOf(store, "gaps"))].toSorted(),
      waiting: waitingIn(outbox),
      parked: parkedIn(outbox),
      other: readdirSync(outbox)
        .filter((name) => !name.endsWith(".json") && name !== "parked" && name !== "locks")
        .toSorted(),
      locks: existsSync(join(outbox, "locks")) ? readdirSync(join(outbox, "locks")) : [],
    };
  }

  /**
   * Play `prepare` with a kill at every step, `between` before the second
   * worker, and hold each outcome against the undisturbed one. Returns how
   * often each step was the one the worker died before.
   */
  async function killEverywhere(
    prepare: (place: Scratch) => Promise<void>,
    between: (place: Scratch) => void = () => undefined,
  ): Promise<ReadonlyMap<string, number>> {
    const template = makeScratch();
    const hits = new Map<string, number>();
    const run = async (killAt: number): Promise<{ played: Played; left: unknown }> => {
      const place = makeScratch();
      try {
        cpSync(template.root, place.root, { recursive: true, preserveTimestamps: true });
        const played = await play(place, ["drain", place.outbox, place.store], killAt);
        letTheMutexAge(place);
        between(place);
        expect((await workOutbox(place.outbox, place.store)).faults).toEqual([]);
        return { played, left: outcome(place) };
      } finally {
        place.cleanup();
      }
    };
    try {
      await prepare(template);
      const clean = await run(0);
      const count = clean.played.steps.length;
      const kills = Array.from({ length: count }, (_, i) => i + 1);
      for (let from = 0; from < count; from += AT_ONCE) {
        const batch = kills.slice(from, from + AT_ONCE);
        for (const { played, left } of await Promise.all(batch.map(run))) {
          const step = played.steps.at(-1)!;
          expect({ step, killed: played.killed, left }).toEqual({
            step,
            killed: true,
            left: clean.left,
          });
          hits.set(step, (hits.get(step) ?? 0) + 1);
        }
      }
      // Every change the undisturbed run made was once the one a worker died before.
      expect([...hits.values()].reduce((sum, n) => sum + n, 0)).toBe(count);
      expect(clean.played.steps.filter((step) => !hits.has(step))).toEqual([]);
      return hits;
    } finally {
      template.cleanup();
    }
  }

  const stepsLike = (hits: ReadonlyMap<string, number>, shape: RegExp): number =>
    [...hits].filter(([step]) => shape.test(step)).reduce((sum, [, n]) => sum + n, 0);

  test(
    "stores every event once",
    async () => {
      vaultEnv();
      const hits = await killEverywhere(async ({ outbox }) => {
        await put(outbox, { at: OUTBOX_T0, prompt: "use tabs" });
        await put(outbox, {
          at: OUTBOX_T0 + 1,
          prompt: "theirs",
          session: "s2",
          vault: "/vault/b",
        });
        await put(outbox, { at: OUTBOX_T0 + 2, event: "SessionEnd" });
        await put(outbox, { at: OUTBOX_T0 + 3, event: "SessionEnd" });
        await put(outbox, { at: OUTBOX_T0 + 4, event: "SessionEnd", session: "s3" });
        await put(outbox, { at: OUTBOX_T0 + 5, event: "SessionStart", session: "s3" });
      });
      expect(stepsLike(hits, /^renameSync outbox\/#-(end|event)-#-#\.json$/)).toBe(6);
      expect(stepsLike(hits, /^unlinkSync outbox\/#-(end|event)-#-#-a1\.json$/)).toBe(6);
      expect(stepsLike(hits, /^appendFileSync store\/lines$/)).toBe(5);
      expect(stepsLike(hits, /^appendFileSync store\/(pulse|gaps)$/)).toBe(5);
    },
    KILL_TEST_MS,
  );

  test(
    "keeps every refused event, also one whose line is written",
    async () => {
      vaultEnv();
      const hits = await killEverywhere(
        async ({ outbox, store }) => {
          await put(outbox, { at: OUTBOX_T0, prompt: "use tabs" });
          await put(outbox, { at: OUTBOX_T0 + 1, event: "SessionEnd" });
          await put(outbox, { at: OUTBOX_T0 + 2, prompt: "held back", session: "s2" });
          writeFileSync(join(store, "parts-closed"), "");
        },
        ({ store }) => rmSync(join(store, "parts-closed")),
      );
      // Taken back: the attempt goes from the name.
      expect(stepsLike(hits, /^renameSync outbox\/#-end-#-#-a1\.json$/)).toBe(1);
    },
    KILL_TEST_MS,
  );

  test(
    "sets aside with a note, and sweeps what is over",
    async () => {
      vaultEnv();
      const hits = await killEverywhere(async ({ outbox }) => {
        const poison = await put(outbox, { at: OUTBOX_T0, prompt: POISON });
        renameSync(
          join(outbox, poison.name),
          join(outbox, poison.name.replace(".json", "-a2.json")),
        );
        const torn = await put(outbox, { at: OUTBOX_T0 + 1, session: "s2" });
        writeFileSync(join(outbox, torn.name), "{torn");
        const { name } = await put(outbox, { at: OUTBOX_T0 - 20 * DAY, session: "s3" });
        const parked = join(outbox, "parked");
        mkdirSync(parked);
        renameSync(join(outbox, name), join(parked, name));
        writeFileSync(join(parked, name.replace(".json", ".note")), "{}");
        const tmp = join(outbox, "left.json.tmp");
        writeFileSync(tmp, "{");
        const old = new Date(Date.now() - 11 * MINUTE);
        utimesSync(tmp, old, old);
      });
      expect(stepsLike(hits, /^writeFileSync parked\/.*\.note$/)).toBe(2);
      expect(stepsLike(hits, /^renameSync outbox\/#-event-#-#(-a3)?\.json$/)).toBe(2);
      expect(stepsLike(hits, /^unlinkSync parked\//)).toBe(2);
      expect(stepsLike(hits, /^unlinkSync outbox\/left\.json\.tmp$/)).toBe(1);
    },
    KILL_TEST_MS,
  );

  test("a hook killed while it writes leaves a whole entry or none", async () => {
    const entry = await entryOf({ prompt: "use tabs" });
    const seen: number[] = [];
    const clean = makeScratch();
    try {
      const { steps } = await play(clean, ["write", clean.outbox, JSON.stringify(entry)]);
      expect(steps.map((step) => step.split(" ")[0])).toEqual([
        "mkdirSync",
        "writeFileSync",
        "renameSync",
      ]);
      for (let killAt = 1; killAt <= steps.length + 1; killAt++) {
        const place = makeScratch();
        try {
          await play(place, ["write", place.outbox, JSON.stringify(entry)], killAt);
          const names = waitingIn(place.outbox);
          for (const name of names) {
            const text = readFileSync(join(place.outbox, name), "utf8");
            expect(JSON.parse(text)).toEqual(entry);
          }
          seen.push(names.length);
        } finally {
          place.cleanup();
        }
      }
    } finally {
      clean.cleanup();
    }
    expect(seen).toEqual([0, 0, 0, 1]);
  }, 30_000);
});
