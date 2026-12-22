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
 * the hook's own appends, a few hundred milliseconds later.
 *
 * Never staler than inline. The worker does not coalesce: it rebuilds the
 * cache for every request it processes, with the `queued` flag of
 * `refreshAnticipatoryCache` (no TTL debounce), so for a given sequence
 * of requests the cache ends with the latest processed event's signal,
 * built from sources no older than the inline refresh would have read at
 * that event. It never moves the cache back in event time either: a
 * request whose event time is earlier than the cache on disk was built
 * for (another writer got there first) is skipped. Fresher is fine; a
 * debounce by write time is not, since the worker cannot know the
 * sources as they were at an event's own moment.
 *
 * Removed only after its refresh. A request is marked in flight by a
 * rename (`<key>.json` to `<key>.a1.json`, then `.a2`, `.a3`: the key
 * keeps the queue order), refreshed, and only then unlinked. A worker
 * killed between two steps leaves the request for the next one; a
 * request that killed three workers in a row is dropped, so one that
 * kills its worker cannot block the queue for ever.
 *
 * Where. One directory per vault under the device-local store state
 * (`anticipatoryQueueDir`), never synced, this user's own state: one
 * `*.json` file per request, written to `<name>.tmp` and renamed, so a
 * worker never sees a partial file. The worker lock is the product's
 * process lock (`acquireProcessLock`: holder file `refresh-worker.holder`
 * under the mutex `refresh-worker.lock`): its holder is judged by its
 * process, a dead pid or a reused one is taken over, and a live one is
 * never taken over by age alone.
 *
 * Ordering guarantee. The hook enqueues BEFORE it looks at the worker
 * lock, and the worker releases the lock BEFORE it looks at the queue a
 * last time (re-taking the lock and continuing when a request arrived).
 * So a request is never left behind by a worker that was about to exit,
 * and two workers never refresh the same vault at once. A worker that
 * stops at its deadline skips the last look: the rest stays queued and
 * the next hook starts a worker for it.
 *
 * A pass that changes nothing ends the worker. An entry a pass met and
 * could not advance (it cannot be read or renamed, a drop cannot be
 * removed) is remembered by name; when the last look finds nothing but
 * such names, the worker returns instead of passing over them again until
 * its deadline. The entries stay queued for the next worker.
 *
 * Every function here never throws: the queue is an enhancement, and the
 * hook refreshes inline whenever the hand-off fails.
 */

import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

import { processAlive } from "../runtime/process-alive.ts";
import { processStartIdentity } from "../runtime/process-identity.ts";
import { gateHolderLiveness, type HolderProbes } from "../store/holder-liveness.ts";
import { acquireProcessLock, readProcessLockHolder } from "../store/process-lock.ts";
import { storesStateDir } from "../store/store-paths.ts";

/** The two looks at a running process the liveness rule of storage judges a holder with. */
const HOLDER_PROBES: HolderProbes = {
  alive: (pid) => processAlive(pid),
  identity: (pid, timeoutMs) => processStartIdentity(pid, timeoutMs),
};

/** A pending refresh, as the hook captured it: the event's own `now`. */
export interface AnticipatoryRefreshRequest {
  readonly sessionId: string;
  readonly signalText?: string;
  readonly now: Date;
}

/**
 * The refresh the worker runs per request (`refreshAnticipatoryCache`
 * with its `queued` flag, in the worker; anything a test needs). Errors
 * are the caller's to see: the drain catches them and goes on.
 */
export type AnticipatoryRefresh = (
  vault: string,
  request: AnticipatoryRefreshRequest,
) => unknown | Promise<unknown>;

/**
 * Requests a queue holds at most. A queue this long is treated as
 * broken (no worker drains it): the hook refreshes inline, the old cost,
 * and nothing is lost.
 */
export const ANTICIPATORY_QUEUE_MAX = 64;

/** The refresh worker has no host deadline, but it must still end. */
export const ANTICIPATORY_WORKER_CEILING_MS = 120_000;

/**
 * How far in front of the ceiling the worker stops starting requests:
 * the ceiling cannot interrupt a synchronous refresh, so the deadline is
 * checked between requests and the last one must still fit.
 */
export const ANTICIPATORY_WORKER_DEADLINE_MARGIN_MS = 10_000;

/**
 * A live worker older than this (the ceiling plus a minute) is not
 * waited for by a hook: the hook starts a worker of its own, which does
 * the exact check and returns at once when the holder still runs.
 * Starting one is not a takeover.
 */
export const ANTICIPATORY_WORKER_STALE_MS = ANTICIPATORY_WORKER_CEILING_MS + 60_000;

/**
 * How long a worker waits for a holder it may not take over. Short: the
 * request stays queued and the next hook starts a worker for it.
 */
export const ANTICIPATORY_WORKER_LOCK_BUDGET_MS = 1_000;

/**
 * Attempts a request gets before it is dropped. An attempt that died (a
 * worker killed between marking the request in flight and removing it)
 * leaves the attempt count in the name; a request that killed a worker
 * on every attempt is dropped, as one that cannot be processed must not
 * block the queue for ever.
 */
export const ANTICIPATORY_REQUEST_MAX_ATTEMPTS = 3;

/** A `.tmp` a hook never renamed (it was killed in between) is removed after this. */
const TMP_STALE_MS = 10 * 60_000;

/** The worker lock's name under the queue directory (`refresh-worker.holder`, `refresh-worker.lock`). */
const WORKER_LOCK_NAME = "refresh-worker";
const REQUEST_SUFFIX = ".json";
const TMP_SUFFIX = ".tmp";
/** The attempt count of an in-flight request's name: `<key>.a<N>`. */
const ATTEMPT_PATTERN = /^(.*)\.a([1-9]\d*)$/;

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

/**
 * The request files of `dir`, oldest first. The name sorts by event
 * time, then by the writing process; an in-flight name (`<key>.aN.json`)
 * keeps its key, so the request stays in its place.
 */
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
 * worker holds the lock, when the holder's record cannot be read, when
 * the holder's process is gone or its pid now names another process
 * (outside Windows, see below), or when a live holder is older than
 * {@link ANTICIPATORY_WORKER_STALE_MS}. True on any error: a worker that
 * finds the lock held returns at once, so starting one costs little, and
 * a request must not wait on a lock nobody can read. Never throws.
 *
 * Cheap by design: the holder file is read and its pid probed (signal
 * 0). Only a live pid is judged further, by its recorded start identity
 * (`holderLiveness`): a worker killed whose pid was reused is gone, and
 * waiting for the stale limit on it left a queued request with neither a
 * worker nor the hook's fallback drain. On Windows the identity is a
 * PowerShell query, too slow for a hook, so the pid probe alone decides
 * there and such a holder reads as live until the stale limit. The
 * worker's own check through `acquireProcessLock` is exact on every
 * platform.
 */
export function anticipatoryWorkerWanted(vault: string): boolean {
  try {
    const seen = readProcessLockHolder(join(anticipatoryQueueDir(vault), WORKER_LOCK_NAME));
    if (seen.kind !== "record") return true;
    // The gate's two judgements: the pid probe alone on Windows, the
    // identity too elsewhere (a live pid is at best `unknown` without it).
    const liveness = gateHolderLiveness(
      seen.holder,
      process.platform === "win32" ? "cheap" : "exact",
      HOLDER_PROBES,
    );
    if (liveness === "dead") return true;
    return Date.now() - seen.holder.at > ANTICIPATORY_WORKER_STALE_MS;
  } catch {
    return true;
  }
}

/**
 * Take the worker lock without waiting long; returns its release, or
 * null when another worker holds it or it could not be taken, in which
 * case the queue is not touched. The holder is judged by its process
 * (`acquireProcessLock`): a dead pid, or a reused one, is taken over; a
 * live one keeps the lock however old, also when its start identity
 * cannot be read (`unknownHolderIsLive`: age alone never takes a lock
 * from a process that runs). Only a record that cannot be read, which
 * means its writer died mid-write, goes by age.
 */
function takeWorkerLock(dir: string): (() => void) | null {
  try {
    const release = acquireProcessLock(join(dir, WORKER_LOCK_NAME), {
      label: "anticipatory refresh worker lock",
      remedy: "leave the queue as it is; the next session capture hook starts a worker",
      budgetMs: ANTICIPATORY_WORKER_LOCK_BUDGET_MS,
      unknownHolderIsLive: true,
    });
    return () => {
      try {
        release();
      } catch {
        // The mutex stayed busy. The record names this process, which is
        // on its way out; the next worker takes the lock over once it is gone.
      }
    };
  } catch {
    return null;
  }
}

/** Remove a file that may already be gone. */
function removeQuietly(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    // already gone
  }
}

/** Drop a request file; returns whether it is gone (also when it already was). */
function dropRequest(path: string): boolean {
  removeQuietly(path);
  let gone = false;
  try {
    gone = !existsSync(path);
  } catch {
    // a path that cannot be stat'd is left alone
  }
  return gone;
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

/**
 * The request a queue file holds, or null when it is not one: a file
 * that does not parse, or parses to anything but an object (`null`, a
 * number, a string, an array), a request of another vault, or one
 * without a session and an event time.
 */
function parseRequest(text: string, vault: string): AnticipatoryRefreshRequest | null {
  let stored: unknown;
  try {
    stored = JSON.parse(text);
  } catch {
    return null;
  }
  if (stored === null || typeof stored !== "object" || Array.isArray(stored)) return null;
  const { vault: storedVault, sessionId, signalText, now } = stored as StoredRequest;
  if (storedVault !== vault || typeof sessionId !== "string" || typeof now !== "string")
    return null;
  const at = new Date(now);
  if (Number.isNaN(at.getTime())) return null;
  return {
    sessionId,
    ...(typeof signalText === "string" ? { signalText } : {}),
    now: at,
  };
}

/** What a pass came to with one request file. */
type RequestOutcome =
  /** Marked in flight, refreshed and removed. */
  | "refreshed"
  /** Gone from the queue without a refresh: not a request, or on its last attempt. */
  | "dropped"
  /** Met and left as it was: the pass could not advance it. */
  | "stuck";

/**
 * Process one request file; returns how it ended ({@link
 * RequestOutcome}). In this order: read; parse and drop what is not a
 * request; drop a request already on its last attempt; rename it to its
 * next attempt (in flight); refresh; remove the in-flight file.
 *
 * Why repeating a refresh is safe (a worker killed between two of these
 * steps leaves the request for the next one): the worker's refresh is a
 * pure function of the request and of the store as it stands, and it
 * replaces one cache file by an atomic rename. Under the `queued` flag a
 * repeat of the same event time rebuilds and an older event is skipped;
 * the prune it runs is rate-limited and idempotent; it writes no store.
 *
 * The whole handling sits in its own try, so one bad request never ends
 * the pass; the refresh has a try of its own because its errors are
 * swallowed (the cache is an enhancement, as the inline refresh does)
 * while the request is removed all the same.
 */
async function processRequest(
  dir: string,
  vault: string,
  name: string,
  refresh: AnticipatoryRefresh,
): Promise<RequestOutcome> {
  const path = join(dir, name);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return "stuck"; // unreadable, or taken by another pass
  }
  const request = parseRequest(text, vault);
  if (request === null) {
    return dropRequest(path) ? "dropped" : "stuck"; // not a request: dropped
  }
  const stem = name.slice(0, -REQUEST_SUFFIX.length);
  const match = ATTEMPT_PATTERN.exec(stem);
  const key = match === null ? stem : match[1]!;
  const attempt = match === null ? 0 : Number(match[2]);
  if (attempt >= ANTICIPATORY_REQUEST_MAX_ATTEMPTS) {
    return dropRequest(path) ? "dropped" : "stuck"; // every attempt died: dropped
  }
  const inFlight = join(dir, `${key}.a${attempt + 1}${REQUEST_SUFFIX}`);
  try {
    renameSync(path, inFlight);
  } catch {
    return "stuck"; // taken by another pass, or gone
  }
  try {
    await refresh(vault, request);
  } catch {
    // The cache is an enhancement, never a blocker: as the inline refresh.
  } finally {
    removeQuietly(inFlight);
  }
  return "refreshed";
}

/**
 * One pass over the queue: every request present now, oldest first, none
 * started past the deadline. Returns whether the pass stopped at the
 * deadline (requests left in the queue); `tally` counts the requests
 * whose refresh ran, also when the pass is left by a throw. Every name
 * the pass could not advance is put into `stuck`, and every name it
 * took off the queue is removed from it.
 */
async function drainPass(
  dir: string,
  vault: string,
  refresh: AnticipatoryRefresh,
  deadline: number,
  now: () => number,
  tally: { processed: number },
  stuck: Set<string>,
): Promise<boolean> {
  for (const name of requestFiles(dir)) {
    // Before each request: a refresh cannot be interrupted, so this is
    // the one place the worker's time is checked.
    if (now() >= deadline) return true;
    let outcome: RequestOutcome = "stuck"; // a throw left it where it was
    try {
      outcome = await processRequest(dir, vault, name, refresh);
    } catch {
      // One request never ends the pass.
    }
    if (outcome === "refreshed") tally.processed += 1;
    if (outcome === "stuck") stuck.add(name);
    else stuck.delete(name);
  }
  return false;
}

export interface DrainAnticipatoryQueueOptions {
  /**
   * Epoch milliseconds after which no further request is started (default:
   * now plus the worker ceiling, less {@link ANTICIPATORY_WORKER_DEADLINE_MARGIN_MS}).
   * The rest stays queued for the next worker.
   */
  readonly deadline?: number;
  /** Clock of the deadline (default `Date.now`). */
  readonly now?: () => number;
}

/**
 * The worker loop: take the lock (return 0 without touching the queue
 * when another worker holds it), process every request oldest first,
 * release the lock, and look once more - a request that arrived while
 * the worker was finishing is taken before this returns (re-take the
 * lock and continue, or return when it cannot be taken). The look
 * continues only for a name no pass left stuck: a new arrival, or one a
 * pass renamed (an in-flight retry); a queue of names the passes could
 * not advance ends the worker, which would otherwise pass over them
 * until its deadline. Between two requests the deadline is checked:
 * past it, the worker stops with the rest left in the queue and no last
 * look. `vault` is resolved once, so it names the queue, the requests
 * (which store the resolved path) and the refresh the same whichever
 * way round the caller spells it. Returns how many requests were
 * processed. Never throws, and releases the lock on every path.
 */
export async function drainAnticipatoryQueue(
  vault: string,
  refresh: AnticipatoryRefresh,
  options: DrainAnticipatoryQueueOptions = {},
): Promise<number> {
  const now = options.now ?? Date.now;
  const deadline =
    options.deadline ??
    now() + ANTICIPATORY_WORKER_CEILING_MS - ANTICIPATORY_WORKER_DEADLINE_MARGIN_MS;
  const tally = { processed: 0 };
  // The names the passes met and could not advance.
  const stuck = new Set<string>();
  try {
    // A deadline already passed (a hook's fallback drain that waited too
    // long): nothing is taken, not even the lock.
    if (now() >= deadline) return 0;
    const target = resolve(vault);
    const dir = anticipatoryQueueDir(target);
    let release: (() => void) | null = takeWorkerLock(dir);
    if (release === null) return 0;
    try {
      for (;;) {
        if (await drainPass(dir, target, refresh, deadline, now, tally, stuck))
          return tally.processed;
        // Release BEFORE the last look, so a hook that enqueues after the
        // release sees no lock and starts a worker of its own.
        release();
        release = null;
        sweepStaleTmp(dir);
        const left = requestFiles(dir);
        if (left.length === 0 || now() >= deadline) return tally.processed;
        if (left.every((name) => stuck.has(name))) return tally.processed;
        release = takeWorkerLock(dir);
        if (release === null) return tally.processed; // another worker took it
      }
    } finally {
      release?.();
    }
  } catch {
    return tally.processed;
  }
}
