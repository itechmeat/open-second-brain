/**
 * The anticipatory refresh queue (`src/core/brain/anticipatory-queue.ts`):
 * the hand-off between the session capture hook and its refresh worker.
 * Requests are written atomically, processed oldest first, one worker
 * per vault, and a request that arrives while the worker is finishing is
 * still processed before the drain returns.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  anticipatoryCachePath,
  refreshAnticipatoryCache,
} from "../../../src/core/brain/anticipatory-cache.ts";
import {
  ANTICIPATORY_LOCK_STALE_MS,
  ANTICIPATORY_QUEUE_MAX,
  ANTICIPATORY_WORKER_CEILING_MS,
  anticipatoryQueueDir,
  anticipatoryWorkerWanted,
  drainAnticipatoryQueue,
  enqueueAnticipatoryRefresh,
  type AnticipatoryRefresh,
  type AnticipatoryRefreshRequest,
} from "../../../src/core/brain/anticipatory-queue.ts";
import { recordLineageObservation } from "../../../src/core/brain/lineage/ledger.ts";
import { captureSessionLifecycleEvent } from "../../../src/core/brain/session-lifecycle.ts";
import { makeStoreEnv, type StoreEnv } from "../../core/store/fixtures/store-env.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

const T0 = new Date("2026-06-10T12:00:00Z");
const SESSION = "queue-session-1";

/** A store env with a bootstrapped vault (the fixture's legacy `Brain/` tree). */
function vaultEnv(): StoreEnv {
  const e = makeStoreEnv("o2b-anticipatory-queue-");
  // Held before anything else can throw, so afterEach removes it.
  env = e;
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
  return readdirSync(dir).filter((name) => name.endsWith(suffix));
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

function lockPath(vault: string): string {
  return join(anticipatoryQueueDir(vault), "worker.lock");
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
  test("true with no lock, false with a fresh lock, true with a stale lock", () => {
    const { vault } = vaultEnv();
    expect(anticipatoryWorkerWanted(vault)).toBe(true);
    enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, now: T0 }); // makes the directory
    const lock = lockPath(vault);
    writeFileSync(lock, "");
    expect(anticipatoryWorkerWanted(vault)).toBe(false);
    const stale = new Date(Date.now() - ANTICIPATORY_LOCK_STALE_MS - 60_000);
    utimesSync(lock, stale, stale);
    expect(anticipatoryWorkerWanted(vault)).toBe(true);
    expect(ANTICIPATORY_LOCK_STALE_MS).toBe(ANTICIPATORY_WORKER_CEILING_MS + 60_000);
  });
});

describe("drainAnticipatoryQueue", () => {
  test("drains two requests of one session in enqueue order", () => {
    const { vault } = vaultEnv();
    const later = new Date(T0.getTime() + 30_000);
    enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, signalText: "first", now: T0 });
    enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, signalText: "second", now: later });
    const { calls, refresh } = recordingRefresh();
    expect(drainAnticipatoryQueue(vault, refresh)).toBe(2);
    expect(calls).toEqual([
      { sessionId: SESSION, signalText: "first", now: T0 },
      { sessionId: SESSION, signalText: "second", now: later },
    ]);
    expect(queueFiles(vault, ".json")).toEqual([]);
    expect(existsSync(lockPath(vault))).toBe(false);
  });

  test("the real refresh through the queue writes what two inline calls write", () => {
    const { vault } = vaultEnv();
    const later = new Date(T0.getTime() + 30_000);
    const first: AnticipatoryRefreshRequest = {
      sessionId: SESSION,
      signalText: "debugging the indexer",
      now: T0,
    };
    const second: AnticipatoryRefreshRequest = { sessionId: SESSION, now: later };
    // Inline, on this very vault (its stamp tokens depend on its own
    // files' times, so a twin vault would differ by a stamp, not content).
    expect(refreshAnticipatoryCache(vault, first).refreshed).toBe(true);
    expect(refreshAnticipatoryCache(vault, second).refreshed).toBe(false);
    const inlineBytes = readFileSync(anticipatoryCachePath(vault, "root-1"), "utf8");
    rmSync(anticipatoryCachePath(vault, "root-1"));

    expect(enqueueAnticipatoryRefresh(vault, first)).toBe(true);
    expect(enqueueAnticipatoryRefresh(vault, second)).toBe(true);
    const results: boolean[] = [];
    drainAnticipatoryQueue(vault, (target, request) => {
      results.push(refreshAnticipatoryCache(target, request).refreshed);
    });
    // First rebuilds, second is debounced inside the TTL: as two inline calls.
    expect(results).toEqual([true, false]);
    // The same `now` inputs give the same bytes.
    expect(readFileSync(anticipatoryCachePath(vault, "root-1"), "utf8")).toBe(inlineBytes);
  });

  test("a held fresh lock leaves the queue untouched and returns 0", () => {
    const { vault } = vaultEnv();
    enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, now: T0 });
    writeFileSync(lockPath(vault), "");
    const { calls, refresh } = recordingRefresh();
    expect(drainAnticipatoryQueue(vault, refresh)).toBe(0);
    expect(calls).toEqual([]);
    expect(queueFiles(vault, ".json")).toHaveLength(1);
    // The lock is the other worker's: it is still there.
    expect(existsSync(lockPath(vault))).toBe(true);
  });

  test("a stale lock is taken over", () => {
    const { vault } = vaultEnv();
    enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, now: T0 });
    const lock = lockPath(vault);
    writeFileSync(lock, "");
    const stale = new Date(Date.now() - ANTICIPATORY_LOCK_STALE_MS - 60_000);
    utimesSync(lock, stale, stale);
    const { calls, refresh } = recordingRefresh();
    expect(drainAnticipatoryQueue(vault, refresh)).toBe(1);
    expect(calls).toHaveLength(1);
    expect(existsSync(lock)).toBe(false);
  });

  test("a request of another vault is dropped and never passed to the refresh", () => {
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
    expect(drainAnticipatoryQueue(vault, refresh)).toBe(1);
    expect(calls.map((call) => call.sessionId)).toEqual([SESSION]);
    expect(queueFiles(vault, ".json")).toEqual([]);
  });

  test("a request enqueued during the last refresh is processed before the drain returns", () => {
    const { vault } = vaultEnv();
    enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, signalText: "first", now: T0 });
    const later = new Date(T0.getTime() + 30_000);
    const { calls, refresh } = recordingRefresh((index) => {
      if (index === 1) {
        expect(existsSync(lockPath(vault))).toBe(true);
        enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, signalText: "late", now: later });
      }
    });
    expect(drainAnticipatoryQueue(vault, refresh)).toBe(2);
    expect(calls.map((call) => call.signalText)).toEqual(["first", "late"]);
    expect(queueFiles(vault, ".json")).toEqual([]);
    expect(existsSync(lockPath(vault))).toBe(false);
  });

  test("a failing refresh does not stop the drain", () => {
    const { vault } = vaultEnv();
    enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, now: T0 });
    enqueueAnticipatoryRefresh(vault, { sessionId: SESSION, now: new Date(T0.getTime() + 30_000) });
    let calls = 0;
    const processed = drainAnticipatoryQueue(vault, () => {
      calls += 1;
      throw new Error("refresh failed");
    });
    expect(processed).toBe(2);
    expect(calls).toBe(2);
    expect(queueFiles(vault, ".json")).toEqual([]);
    expect(existsSync(lockPath(vault))).toBe(false);
  });

  test("an empty queue returns 0 and leaves no lock", () => {
    const { vault } = vaultEnv();
    const { calls, refresh } = recordingRefresh();
    expect(drainAnticipatoryQueue(vault, refresh)).toBe(0);
    expect(calls).toEqual([]);
    expect(existsSync(lockPath(vault))).toBe(false);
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
    expect(existsSync(anticipatoryCachePath(vault, "root-1"))).toBe(false);
  });

  test("a callback that refuses leaves the inline refresh as it was", async () => {
    const { vault } = vaultEnv();
    await captureSessionLifecycleEvent(
      vault,
      { ...prompt, cwd: vault },
      {
        agent: "claude",
        now: T0,
        deferAnticipatoryRefresh: () => false,
      },
    );
    expect(existsSync(anticipatoryCachePath(vault, "root-1"))).toBe(true);
  });
});
