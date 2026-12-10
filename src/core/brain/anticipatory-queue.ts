/**
 * The anticipatory refresh queue: the hand-off between the session
 * capture hook (`hooks/session-capture.ts`) and its refresh worker
 * (`hooks/session-capture.ts --anticipate`).
 *
 * Why. On a large store the inline refresh of the anticipatory cache
 * (`refreshAnticipatoryCache`) is most of what an ordinary prompt waits
 * for on `session-capture`, and no hook reads the cache: only `o2b brain
 * anticipate` and the MCP tool `brain_anticipatory_context` do. So in
 * hook mode the capture puts the request on disk and returns, and a
 * detached worker refreshes the cache from the store as it stands after
 * the hook's own appends, a few hundred milliseconds later. Nothing is
 * coalesced or reordered, so for a given sequence of requests the cache
 * ends as it would have inline (prompt N rebuilds, N+1 is debounced).
 *
 * Where. One directory per vault under the device-local store state
 * (`anticipatoryQueueDir`), never synced, this user's own state: one
 * `*.json` file per request, written to `<name>.tmp` and renamed, so a
 * worker never sees a partial file; and `worker.lock`, held by the one
 * worker the vault runs at a time.
 *
 * Ordering guarantee. The hook enqueues BEFORE it looks at the worker
 * lock, and the worker releases the lock BEFORE it looks at the queue a
 * last time (re-taking the lock and continuing when a request arrived).
 * So a request is never left behind by a worker that was about to exit,
 * and two workers never refresh the same vault at once.
 *
 * Every function here never throws: the queue is an enhancement, and the
 * hook refreshes inline whenever the hand-off fails.
 */

import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

import { removeStaleLockSync } from "./sync-lockfile.ts";
import { storesStateDir } from "../store/store-paths.ts";

/** A pending refresh, as the hook captured it: the event's own `now`. */
export interface AnticipatoryRefreshRequest {
  readonly sessionId: string;
  readonly signalText?: string;
  readonly now: Date;
}

/**
 * The refresh the worker runs per request (`refreshAnticipatoryCache` in
 * the worker; anything a test needs). Errors are the caller's to see:
 * the drain catches them and goes on.
 */
export type AnticipatoryRefresh = (vault: string, request: AnticipatoryRefreshRequest) => unknown;

/**
 * Requests a queue holds at most. A queue this long is treated as
 * broken (no worker drains it): the hook refreshes inline, the old cost,
 * and nothing is lost.
 */
export const ANTICIPATORY_QUEUE_MAX = 64;

/** The refresh worker has no host deadline, but it must still end. */
export const ANTICIPATORY_WORKER_CEILING_MS = 120_000;

/** A worker lock older than this belongs to a worker that died; it is taken over. */
export const ANTICIPATORY_LOCK_STALE_MS = ANTICIPATORY_WORKER_CEILING_MS + 60_000;

/** A `.tmp` a hook never renamed (it was killed in between) is removed after this. */
const TMP_STALE_MS = 10 * 60_000;

const LOCK_NAME = "worker.lock";
const REQUEST_SUFFIX = ".json";
const TMP_SUFFIX = ".tmp";

/** The queue directory of `vault`, under the device-local store state. */
export function anticipatoryQueueDir(vault: string): string {
  const key = createHash("sha256").update(resolve(vault)).digest("hex").slice(0, 16);
  return join(storesStateDir(), "anticipatory-queue", key);
}

interface StoredRequest {
  readonly vault: unknown;
  readonly sessionId: unknown;
  readonly signalText?: unknown;
  readonly now: unknown;
}

function requestFiles(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith(REQUEST_SUFFIX))
      .toSorted();
  } catch {
    return [];
  }
}

/**
 * Put one refresh request on `vault`'s queue. Returns false when the
 * queue is full or the request could not be written, so the caller
 * refreshes inline instead. Never throws.
 */
export function enqueueAnticipatoryRefresh(
  vault: string,
  request: AnticipatoryRefreshRequest,
): boolean {
  let tmp: string | undefined;
  try {
    const dir = anticipatoryQueueDir(vault);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (requestFiles(dir).length >= ANTICIPATORY_QUEUE_MAX) return false;
    const eventMs = request.now.getTime();
    // The name orders the queue: event time, then the writing process,
    // then a random tail that keeps two writes of one millisecond apart.
    const name = `${String(eventMs).padStart(13, "0")}-${process.pid}-${randomBytes(6).toString("hex")}${REQUEST_SUFFIX}`;
    const body = JSON.stringify({
      vault: resolve(vault),
      sessionId: request.sessionId,
      ...(request.signalText !== undefined ? { signalText: request.signalText } : {}),
      now: request.now.toISOString(),
    });
    tmp = join(dir, `${name}${TMP_SUFFIX}`);
    writeFileSync(tmp, body, { mode: 0o600 });
    renameSync(tmp, join(dir, name));
    return true;
  } catch {
    if (tmp !== undefined) {
      try {
        unlinkSync(tmp);
      } catch {
        // nothing to clean
      }
    }
    return false;
  }
}

/**
 * Whether a hook should start a refresh worker for `vault`: true when no
 * worker holds the lock, or the lock is older than
 * {@link ANTICIPATORY_LOCK_STALE_MS} (its worker died). True on any error:
 * a worker that finds the lock held exits at once, so starting one costs
 * little, and a request must not wait on a lock nobody can read. Never
 * throws.
 */
export function anticipatoryWorkerWanted(vault: string): boolean {
  try {
    const lock = join(anticipatoryQueueDir(vault), LOCK_NAME);
    return Date.now() - statSync(lock).mtimeMs > ANTICIPATORY_LOCK_STALE_MS;
  } catch {
    return true;
  }
}

/** Whether the worker lock is older than {@link ANTICIPATORY_LOCK_STALE_MS}. */
function workerLockAbandoned(st: { readonly mtimeMs: bigint }): boolean {
  return Date.now() - Number(st.mtimeMs) > ANTICIPATORY_LOCK_STALE_MS;
}

/**
 * Take the worker lock without waiting; returns its release, or null
 * when another worker holds it. A lock older than
 * {@link ANTICIPATORY_LOCK_STALE_MS} is removed through
 * `removeStaleLockSync`, so of two workers that both judged it abandoned
 * only one removes it. The release removes the lock only while it is
 * still the file this worker created (`acquireWorkerLock` in
 * `hooks/session-capture.ts`).
 */
function takeWorkerLock(dir: string): (() => void) | null {
  const path = join(dir, LOCK_NAME);
  for (let attempt = 0; attempt < 2; attempt++) {
    let fd = -1;
    try {
      fd = openSync(path, "wx", 0o600);
    } catch {
      if (attempt === 0) removeStaleLockSync(path, workerLockAbandoned);
      continue;
    }
    let mine: { readonly dev: bigint; readonly ino: bigint } | null = null;
    try {
      mine = fstatSync(fd, { bigint: true });
    } catch {
      // unknown identity: release falls back to removing the name
    } finally {
      closeSync(fd);
    }
    return () => {
      try {
        const now = lstatSync(path, { bigint: true });
        if (mine !== null && mine.ino !== 0n && (now.dev !== mine.dev || now.ino !== mine.ino)) {
          return; // taken over and re-acquired by another worker: theirs now
        }
        unlinkSync(path);
      } catch {
        // already gone
      }
    };
  }
  return null;
}

/** Remove `.tmp` files older than {@link TMP_STALE_MS}. Never throws. */
function sweepStaleTmp(dir: string): void {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.endsWith(TMP_SUFFIX)) continue;
    const path = join(dir, name);
    try {
      if (Date.now() - statSync(path).mtimeMs > TMP_STALE_MS) unlinkSync(path);
    } catch {
      // already gone
    }
  }
}

/** One pass over the queue: every request present now, oldest first. */
function drainPass(dir: string, vault: string, refresh: AnticipatoryRefresh): number {
  let processed = 0;
  for (const name of requestFiles(dir)) {
    const path = join(dir, name);
    let text: string;
    try {
      text = readFileSync(path, "utf8");
      unlinkSync(path);
    } catch {
      continue; // unreadable, or taken by another pass
    }
    let stored: StoredRequest;
    try {
      stored = JSON.parse(text) as StoredRequest;
    } catch {
      continue; // a file that does not parse is dropped
    }
    if (
      stored.vault !== resolve(vault) ||
      typeof stored.sessionId !== "string" ||
      typeof stored.now !== "string"
    ) {
      continue; // another vault's request, or not a request
    }
    const now = new Date(stored.now);
    if (Number.isNaN(now.getTime())) continue;
    processed += 1;
    try {
      refresh(vault, {
        sessionId: stored.sessionId,
        ...(typeof stored.signalText === "string" ? { signalText: stored.signalText } : {}),
        now,
      });
    } catch {
      // The cache is an enhancement, never a blocker: as the inline refresh.
    }
  }
  return processed;
}

/**
 * The worker loop: take the lock (return 0 without touching the queue
 * when another worker holds it), process every request oldest first,
 * release the lock, and look once more - a request that arrived while
 * the worker was finishing is taken before this returns (re-take the
 * lock and continue, or return when it cannot be taken). Returns how
 * many requests were processed. Never throws.
 */
export function drainAnticipatoryQueue(vault: string, refresh: AnticipatoryRefresh): number {
  let processed = 0;
  try {
    const dir = anticipatoryQueueDir(vault);
    let release = takeWorkerLock(dir);
    if (release === null) return 0;
    for (;;) {
      processed += drainPass(dir, vault, refresh);
      // Release BEFORE the last look, so a hook that enqueues after the
      // release sees no lock and starts a worker of its own.
      release();
      sweepStaleTmp(dir);
      if (requestFiles(dir).length === 0) return processed;
      release = takeWorkerLock(dir);
      if (release === null) return processed; // another worker took it
    }
  } catch {
    return processed;
  }
}
