/**
 * Two queues of the session capture hook, both device-local folders of one
 * file per item: the capture outbox (second half of this file, with its
 * own description there) and the anticipatory refresh queue described here.
 *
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
import type { CaptureEntry, CaptureSettings, ReadCaptureEntry } from "./capture-entry.ts";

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
  return workerWanted(
    () => join(anticipatoryQueueDir(vault), WORKER_LOCK_NAME),
    ANTICIPATORY_WORKER_STALE_MS,
  );
}

function workerWanted(lockTarget: () => string, staleMs: number): boolean {
  try {
    const seen = readProcessLockHolder(lockTarget());
    if (seen.kind !== "record") return true;
    // The gate's two judgements: the pid probe alone on Windows, the
    // identity too elsewhere (a live pid is at best `unknown` without it).
    const liveness = gateHolderLiveness(
      seen.holder,
      process.platform === "win32" ? "cheap" : "exact",
      HOLDER_PROBES,
    );
    if (liveness === "dead") return true;
    return Date.now() - seen.holder.at > staleMs;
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
  return takeQueueLock(
    join(dir, WORKER_LOCK_NAME),
    "anticipatory refresh worker lock",
    ANTICIPATORY_WORKER_LOCK_BUDGET_MS,
  );
}

function takeQueueLock(target: string, label: string, budgetMs: number): (() => void) | null {
  try {
    const release = acquireProcessLock(target, {
      label,
      remedy: "leave the queue as it is; the next session capture hook starts a worker",
      budgetMs,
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

// ----- The capture outbox ----------------------------------------------------

/*
 * Every event the session capture hook receives, until it is captured.
 *
 * The hook writes one entry (`capture-entry.ts`) and returns; a worker
 * takes the entries oldest first and captures each. The capture itself is
 * a function the worker passes in, so this file knows files, locks and
 * attempts and nothing of what an event becomes.
 *
 *   <outbox>/<time>-<kind>-<session>-<id>.json        waits, no attempt counted
 *   <outbox>/<time>-<kind>-<session>-<id>-a<N>.json   N attempts counted
 *   <outbox>/parked/<key>.json, <key>.note            set aside, and why
 *   <outbox>/locks/                                   the worker's lock, one lock per session
 *
 * `kind` is `end` for a session end and `event` otherwise, `session` a hash
 * of the session's id: what a reader needs is in the listing, so no reader
 * opens an entry. Names hold digits, small letters and `-` only, so a file
 * system that ignores case tells them apart.
 *
 * One entry goes through these steps (`takeEntry`); a crash is possible
 * between any two of them:
 *
 *   lock      take the lock of the entry's session; whoever captures holds it
 *   read      read and close the file; set aside what is no entry
 *   claim     rename it to its next attempt
 *   capture   in this process, or in a child when its settings differ
 *   endParts  of a session end: its two other parts, in the same process
 *   remove    captured: the file goes
 *   takeBack  refused by the store: rename it to the attempt before
 *   park      the third failure, or the third crash: set it aside
 *
 * An attempt counts from the claim, so a worker that dies during a capture
 * has spent one. The count does not say whether an earlier attempt wrote
 * the event's lifecycle line (a refusal behind the line takes its attempt
 * back), so a capture looks for that line every time.
 *
 * The lock is the session's and not the entry's: an end and its second
 * firing captured at the same time would each miss the line of the other.
 */

/** Entries that may wait at once. A full outbox makes the hook capture inline. */
export const CAPTURE_OUTBOX_MAX_ENTRIES = 256;

/** The largest entry, in bytes. A larger event is captured inline. */
export const CAPTURE_ENTRY_MAX_BYTES = 1024 * 1024;

/** How long an entry may wait, and how long one that was set aside is kept. */
export const CAPTURE_ENTRY_MAX_AGE_MS = 14 * 24 * 60 * 60_000;

/** Attempts an entry gets before it is set aside. */
export const CAPTURE_MAX_ATTEMPTS = 3;

/** The time one worker has. */
export const CAPTURE_WORKER_CEILING_MS = 10 * 60_000;

/** A live worker older than this is not waited for by a hook ({@link ANTICIPATORY_WORKER_STALE_MS}). */
const CAPTURE_WORKER_STALE_MS = CAPTURE_WORKER_CEILING_MS + 60_000;

/** How long a worker waits for the lock of a session: its holder captures and will finish. */
const SESSION_LOCK_BUDGET_MS = 250;

const LOCKS_DIR = "locks";
const PARKED_DIR = "parked";
const OUTBOX_WORKER_LOCK = "worker";
const NOTE_SUFFIX = ".note";
const NO_SESSION = "none";
const ENTRY_KEY_RE = /^(\d{13})-(end|event)-([0-9a-f]{16}|none)-[0-9a-f]{32}/;
const ENTRY_NAME_RE = new RegExp(`${ENTRY_KEY_RE.source}(?:-a([1-9]))?\\.json$`);

const SESSION_LOCK_RE = /^([0-9a-f]{16}|none)\./;

/** One file of the outbox, as its name describes it. */
interface Slot {
  readonly name: string;
  /** The name without attempt and suffix: the same for the entry's whole life. */
  readonly key: string;
  readonly at: number;
  readonly kind: "end" | "event";
  /** {@link captureSessionKey} of its session, or `null`. */
  readonly session: string | null;
  /** Attempts counted so far. */
  readonly attempts: number;
}

function slotOf(name: string): Slot | null {
  const match = ENTRY_NAME_RE.exec(name);
  if (match === null) return null;
  return {
    name,
    key: ENTRY_KEY_RE.exec(name)![0],
    at: Number(match[1]),
    kind: match[2] as "end" | "event",
    session: match[3] === NO_SESSION ? null : match[3]!,
    attempts: Number(match[4] ?? 0),
  };
}

function nameAt(key: string, attempts: number): string {
  return `${key}${attempts === 0 ? "" : `-a${attempts}`}${REQUEST_SUFFIX}`;
}

/** The names in `dir`; none when it does not exist. Any other failure is the caller's to see. */
function namesIn(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

/** The entries of `dir`, oldest first; a file with another name is not the outbox's. */
function slotsIn(dir: string): Slot[] {
  return namesIn(dir)
    .map(slotOf)
    .filter((slot): slot is Slot => slot !== null)
    .toSorted((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** The short name of a session in the outbox. */
export function captureSessionKey(sessionId: string): string {
  return createHash("sha256").update(sessionId.trim()).digest("hex").slice(0, 16);
}

function entryKey(entry: CaptureEntry): string {
  const session = entry.payload?.["session_id"];
  const time = String(Math.max(0, Date.parse(entry.at))).padStart(13, "0");
  const known = typeof session === "string" && session.trim() !== "";
  return `${time}-${entry.kind}-${known ? captureSessionKey(session) : NO_SESSION}-${entry.id}`;
}

export type CaptureEntryWrite =
  | { readonly written: true; readonly name: string }
  | {
      readonly written: false;
      readonly reason: "full" | "too-large" | "failed";
      readonly error?: unknown;
    };

/**
 * Put `entry` into the outbox `dir`. Nothing is written when it says so:
 * the hook then captures the event itself. Never throws, and removes no
 * waiting entry.
 */
export function writeCaptureEntry(dir: string, entry: CaptureEntry): CaptureEntryWrite {
  const body = JSON.stringify(entry);
  if (Buffer.byteLength(body) > CAPTURE_ENTRY_MAX_BYTES) {
    return { written: false, reason: "too-large" };
  }
  const name = `${entryKey(entry)}${REQUEST_SUFFIX}`;
  const tmp = join(dir, `${name}${TMP_SUFFIX}`);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (slotsIn(dir).length >= CAPTURE_OUTBOX_MAX_ENTRIES)
      return { written: false, reason: "full" };
    writeFileSync(tmp, body, { mode: 0o600, flag: "wx" });
    renameSync(tmp, join(dir, name));
    return { written: true, name };
  } catch (error) {
    removeQuietly(tmp);
    return { written: false, reason: "failed", error };
  }
}

/** Whether a hook should start a worker for the outbox `dir` ({@link anticipatoryWorkerWanted}). */
export function captureWorkerWanted(dir: string): boolean {
  return workerWanted(() => join(dir, LOCKS_DIR, OUTBOX_WORKER_LOCK), CAPTURE_WORKER_STALE_MS);
}

/** What the outbox holds, read from its listings alone. */
export interface CaptureOutboxState {
  readonly waiting: number;
  readonly parked: number;
  /** Epoch milliseconds of the oldest waiting event, or `null`. */
  readonly oldestWaitingAt: number | null;
  readonly oldestParkedAt: number | null;
  /** The session ends that wait or are being captured, oldest first. */
  readonly ends: ReadonlyArray<{ readonly session: string | null; readonly at: number }>;
}

/** Look at the outbox `dir`. Throws when a folder is there and cannot be listed. */
export function inspectCaptureOutbox(dir: string): CaptureOutboxState {
  const waiting = slotsIn(dir);
  const parked = slotsIn(join(dir, PARKED_DIR));
  return {
    waiting: waiting.length,
    parked: parked.length,
    oldestWaitingAt: waiting[0]?.at ?? null,
    oldestParkedAt: parked[0]?.at ?? null,
    ends: waiting.filter((slot) => slot.kind === "end").map(({ session, at }) => ({ session, at })),
  };
}

/**
 * How a capture ended, when it did not throw. `refused`: the store refused
 * a write for a cause that passes, so the entry waits and no attempt is
 * spent; an error of such a cause that a step throws means the same.
 * Everything else that keeps an event from being captured is thrown.
 */
export type CaptureOutcome = "done" | "refused";

/** An entry a capture receives: its payload is an object. */
export type CapturableEntry = Extract<ReadCaptureEntry, { readonly kind: "entry" }>["entry"];

export interface CaptureContext {
  /** The file as it is named during this attempt. */
  readonly name: string;
  /**
   * The times (epoch milliseconds) of the session's other entries that are
   * no end, waiting or set aside, oldest first; read anew at each call. An
   * end with one of them between it and the nearest other end is no second
   * firing of it.
   */
  readonly othersAt: () => ReadonlyArray<number>;
  /**
   * Whether one of {@link othersAt} is later than this entry: the session
   * was resumed. A later end proves nothing, it may be a second firing.
   * The entries that already left the outbox are the log's to know.
   */
  readonly resumed: () => boolean;
}

/** What the outbox reads of the result of a capture (`captureSessionLifecycleEvent`). */
export interface CaptureResult {
  /** The store refused a part of the event for a cause that passes. */
  readonly refused: boolean;
  /** The session runs again, by the outbox or by the log. */
  readonly resumed: boolean;
}

/** The two steps of one attempt, in the process that holds the session's lock. */
export interface CaptureSteps {
  /** Looks for the event's line first: an earlier attempt may have written it. */
  readonly capture: (entry: CapturableEntry, context: CaptureContext) => Promise<CaptureResult>;
  /**
   * The two other parts of a session end, also of a second firing and of
   * one whose line stands. `resumed` is asked again right before them.
   */
  readonly endParts: (entry: CapturableEntry, result: CaptureResult) => Promise<CaptureOutcome>;
}

/** The steps an entry recorded under this process's own settings and folder goes through, and the rest. */
export interface DrainCaptureOutboxOptions extends CaptureSteps {
  /**
   * Captures an entry of other settings or another folder, in a child
   * process started with them. The child calls {@link captureClaimedEntry}
   * with the `name` of the context, and this returns its answer: `gone`
   * when the entry was not there for it.
   */
  readonly captureApart: (
    entry: CapturableEntry,
    context: CaptureContext,
  ) => Promise<CaptureOutcome | "gone">;
  /** This process's settings and folder. */
  readonly own: { readonly settings: CaptureSettings; readonly cwd: string };
  /**
   * Epoch milliseconds after which no further entry is taken (default: now
   * plus {@link CAPTURE_WORKER_CEILING_MS}, less a margin for the last one).
   */
  readonly deadline?: number;
  readonly now?: () => number;
}

/** What one run of the worker came to, in entries. */
export interface CaptureDrainResult {
  readonly captured: number;
  readonly refused: number;
  /** Failed and still waiting for a further attempt. */
  readonly failed: number;
  readonly parked: number;
  readonly expired: number;
  /** Failures of the outbox itself: a file that could not be read, renamed or removed. */
  readonly faults: ReadonlyArray<unknown>;
}

/**
 * How an entry is read and compared. Loaded by whoever takes entries: a
 * hook that only looks at the queue does without the module.
 */
type EntryForm = typeof import("./capture-entry.ts");

function loadEntryForm(): Promise<EntryForm> {
  return import("./capture-entry.ts");
}

interface Run {
  readonly dir: string;
  readonly form: EntryForm;
  readonly steps: CaptureSteps;
  /** The place this process captures itself, and how the others are captured; `null`: all here. */
  readonly elsewhere: {
    readonly ownPlace: string;
    readonly captureApart: DrainCaptureOutboxOptions["captureApart"];
  } | null;
  readonly now: () => number;
  /** Keys this run is through with. */
  readonly met: Set<string>;
  /** Keys left for the next pass: refused, behind a refusal, or of a session captured elsewhere. */
  readonly held: Set<string>;
  /** The settings and folders whose store refused a write in this pass. */
  readonly closedPlaces: Set<string>;
  /** Sessions another process captured an entry of in this pass. */
  readonly busySessions: Set<string | null>;
  readonly count: { captured: number; refused: number; failed: number; parked: number };
  readonly faults: unknown[];
}

/** Why an entry was set aside when no error says it. */
const PARKED_MALFORMED = "MalformedEntry";
const PARKED_CRASHED = "CaptureCrashed";

/** What an entry that waited past {@link CAPTURE_ENTRY_MAX_AGE_MS} is counted as. */
class CaptureEntryExpired extends Error {
  override readonly name = "CaptureEntryExpired";
}

/** The lock of a session's entries; those without a session share one. */
function lockSession(dir: string, session: string | null): (() => void) | null {
  return takeQueueLock(
    join(dir, LOCKS_DIR, session ?? NO_SESSION),
    "session capture lock",
    SESSION_LOCK_BUDGET_MS,
  );
}

const ERROR_CODE_RE = /^[A-Z][A-Z0-9_]{1,63}$/;
const ERROR_NAME_RE = /^[A-Za-z][A-Za-z0-9]{0,63}$/;

/** The class of an error: its system code, else its name; never a part of its message. */
function errorClass(error: unknown): string {
  if (!(error instanceof Error)) return "Error";
  const { code } = error as { readonly code?: unknown };
  if (typeof code === "string" && ERROR_CODE_RE.test(code)) return code;
  return ERROR_NAME_RE.test(error.name) ? error.name : "Error";
}

/** Set an entry aside. The note is written first: an entry is never parked without its reason. */
function parkEntry(run: Run, slot: Slot, reason: string): void {
  const parked = join(run.dir, PARKED_DIR);
  mkdirSync(parked, { recursive: true, mode: 0o700 });
  const note = JSON.stringify({ error: reason, at: new Date(run.now()).toISOString() });
  writeFileSync(join(parked, `${slot.key}${NOTE_SUFFIX}`), note, { mode: 0o600 });
  renameSync(join(run.dir, slot.name), join(parked, `${slot.key}${REQUEST_SUFFIX}`));
  run.count.parked += 1;
}

/** The entry of the file `path`; `null` when the file is gone. The file is closed on return. */
function readSlot(form: EntryForm, path: string): ReadCaptureEntry | null {
  try {
    if (statSync(path).size > CAPTURE_ENTRY_MAX_BYTES) return { kind: "malformed" };
    return form.readCaptureEntry(readFileSync(path, "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

function contextOf(dir: string, slot: Slot): CaptureContext {
  const othersAt = (): number[] => {
    if (slot.session === null) return [];
    return [...slotsIn(dir), ...slotsIn(join(dir, PARKED_DIR))]
      .filter((other) => other.session === slot.session && other.kind === "event")
      .filter((other) => other.key !== slot.key)
      .map((other) => other.at)
      .toSorted((a, b) => a - b);
  };
  return { name: slot.name, othersAt, resumed: () => othersAt().some((at) => at > slot.at) };
}

/** An entry claimed for one attempt; `release` gives up its lock. */
interface Claim {
  readonly entry: CapturableEntry;
  readonly place: string;
  /** The file under its attempt name. */
  readonly slot: Slot;
  /** Attempts counted before this one. */
  readonly before: number;
  readonly release: () => void;
}

/**
 * The steps lock, read and claim. `null` when there is nothing to capture
 * now: another process captures an entry of its session, a later version
 * wrote it, its store refused a write in this pass, or it was set aside
 * here.
 */
function claimEntry(run: Run, listed: Slot): Claim | null {
  const release = run.busySessions.has(listed.session)
    ? null
    : lockSession(run.dir, listed.session);
  if (release === null) {
    // The later entries of the session wait too, so its order holds.
    run.busySessions.add(listed.session);
    run.held.add(listed.key);
    return null;
  }
  let claim: Claim | null = null;
  try {
    const path = join(run.dir, listed.name);
    const read = readSlot(run.form, path);
    if (read === null || read.kind === "newer") return null;
    const before = listed.attempts;
    if (read.kind === "malformed" || before >= CAPTURE_MAX_ATTEMPTS) {
      parkEntry(run, listed, read.kind === "malformed" ? PARKED_MALFORMED : PARKED_CRASHED);
      return null;
    }
    const place = run.form.capturePlaceOf(read.entry);
    if (run.closedPlaces.has(place)) {
      run.held.add(listed.key);
      return null;
    }
    const name = nameAt(listed.key, before + 1);
    renameSync(path, join(run.dir, name));
    claim = {
      entry: read.entry,
      place,
      slot: { ...listed, name, attempts: before + 1 },
      before,
      release,
    };
    return claim;
  } finally {
    if (claim === null) release();
  }
}

/**
 * The steps remove, takeBack and park, of a worker that captures here or
 * whose child has answered. `gone`: the child found another process at the
 * session, or no entry; its capture did not begin and spends no attempt.
 */
function settleEntry(
  run: Run,
  claim: Claim,
  outcome: CaptureOutcome | "gone" | { readonly failure: unknown },
): void {
  const { slot, place, before } = claim;
  const path = join(run.dir, slot.name);
  if (outcome === "done") {
    run.count.captured += 1;
    removeEntry(path);
  } else if (outcome === "gone") {
    run.busySessions.add(slot.session);
    run.held.add(slot.key);
    if (existsSync(path)) renameSync(path, join(run.dir, nameAt(slot.key, before)));
  } else if (outcome === "refused") {
    run.closedPlaces.add(place);
    run.held.add(slot.key);
    run.count.refused += 1;
    renameSync(path, join(run.dir, nameAt(slot.key, before)));
  } else if (before + 1 >= CAPTURE_MAX_ATTEMPTS) {
    parkEntry(run, slot, errorClass(outcome.failure));
  } else {
    run.count.failed += 1;
  }
}

/** The step capture, and for a session end the step endParts. The session's lock is held. */
async function captureEntry(
  steps: CaptureSteps,
  entry: CapturableEntry,
  slot: Slot,
  context: CaptureContext,
): Promise<CaptureOutcome> {
  try {
    const result = await steps.capture(entry, context);
    if (result.refused) return "refused";
    if (slot.kind !== "end") return "done";
    // Asked again: the session may have been resumed since the capture looked.
    const resumed = result.resumed || context.resumed();
    return await steps.endParts(entry, { ...result, resumed });
  } catch (error) {
    if (await waitsForItsPlace(error)) return "refused";
    throw error;
  }
}

/**
 * Whether `error` says that the place of an event refuses it for a cause
 * that passes: the event waits then, and no attempt is spent. Asked for
 * what a step throws, such as settings that cannot be read, and by the
 * parts of a session end that run as processes of their own.
 */
export async function waitsForItsPlace(error: unknown): Promise<boolean> {
  const { isTemporaryRefusal } = await import("../store/write-refusal.ts");
  return isTemporaryRefusal(error);
}

/**
 * Take one entry through its steps (see the head of this part). A failure
 * of the outbox itself leaves the entry where it is and is thrown.
 */
async function takeEntry(run: Run, listed: Slot): Promise<void> {
  const claim = claimEntry(run, listed);
  if (claim === null) return;
  const { entry, slot } = claim;
  const apart =
    run.elsewhere === null || claim.place === run.elsewhere.ownPlace
      ? null
      : run.elsewhere.captureApart;
  // A child holds the lock itself while it captures, so an entry whose
  // child outlives this worker is left alone by the next one.
  if (apart !== null) claim.release();
  let release: (() => void) | null = apart === null ? claim.release : null;
  try {
    const context = contextOf(run.dir, slot);
    let outcome: CaptureOutcome | "gone" | { readonly failure: unknown };
    try {
      outcome =
        apart === null
          ? await captureEntry(run.steps, entry, slot, context)
          : await apart(entry, context);
    } catch (failure) {
      outcome = { failure };
    }
    if (apart !== null) release = lockSession(run.dir, slot.session);
    if (release === null) run.busySessions.add(slot.session);
    // A child that did not answer and still holds the lock still captures.
    // One that answered is through with the entry, whoever has the lock now.
    if (release === null && typeof outcome === "object") return;
    settleEntry(run, claim, outcome);
  } finally {
    release?.();
  }
}

/** Remove the file `path`; whether it was there. */
function removeEntry(path: string): boolean {
  try {
    unlinkSync(path);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}

/** {@link takeEntry}, its failure kept: one entry never ends a run. */
async function takeEntrySafely(run: Run, slot: Slot): Promise<void> {
  run.met.add(slot.key);
  try {
    await takeEntry(run, slot);
  } catch (fault) {
    run.faults.push(fault);
  }
}

function newRun(
  dir: string,
  form: EntryForm,
  steps: CaptureSteps,
  elsewhere: Run["elsewhere"],
  now: () => number,
): Run {
  return {
    dir,
    form,
    steps,
    elsewhere,
    now,
    met: new Set(),
    held: new Set(),
    closedPlaces: new Set(),
    busySessions: new Set(),
    count: { captured: 0, refused: 0, failed: 0, parked: 0 },
    faults: [],
  };
}

/**
 * The worker's loop over the outbox `dir`: take the worker's lock (return
 * at once when another worker holds it), take every entry oldest first,
 * each once, release the lock and look again.
 *
 * An entry that arrived meanwhile starts a further pass, as the hook that
 * wrote it saw a worker and started none. To the entries that wait for a
 * store that pass is the next hook run: they are asked again. One that
 * failed keeps its remaining attempts for the next worker.
 */
export async function drainCaptureOutbox(
  dir: string,
  options: DrainCaptureOutboxOptions,
): Promise<CaptureDrainResult> {
  const form = await loadEntryForm();
  const run = newRun(
    dir,
    form,
    options,
    { ownPlace: form.capturePlaceOf(options.own), captureApart: options.captureApart },
    options.now ?? Date.now,
  );
  const deadline =
    options.deadline ??
    run.now() + CAPTURE_WORKER_CEILING_MS - ANTICIPATORY_WORKER_DEADLINE_MARGIN_MS;
  const result = (expired: number): CaptureDrainResult => ({
    ...run.count,
    expired,
    faults: run.faults,
  });
  const pending = (): Slot[] => slotsIn(dir).filter((slot) => !run.met.has(slot.key));
  if (namesIn(dir).length === 0) return result(0);
  for (;;) {
    const release = takeQueueLock(
      join(dir, LOCKS_DIR, OUTBOX_WORKER_LOCK),
      "capture outbox worker lock",
      ANTICIPATORY_WORKER_LOCK_BUDGET_MS,
    );
    if (release === null) return result(0);
    try {
      for (const slot of pending()) {
        if (run.now() >= deadline) break;
        // oxlint-disable-next-line no-await-in-loop -- one entry at a time, oldest first
        await takeEntrySafely(run, slot);
      }
    } finally {
      // Released BEFORE the last look, so a hook that writes after the
      // release sees no lock and starts a worker of its own.
      release();
    }
    if (run.now() >= deadline || pending().length === 0) break;
    for (const key of run.held) run.met.delete(key);
    run.held.clear();
    run.closedPlaces.clear();
    run.busySessions.clear();
  }
  return result(await keepHouse(run));
}

/**
 * Capture the one entry `name` in this process, without the worker's lock:
 * for the hook that wrote it, whose worker could not be started.
 */
export async function captureWaitingEntry(
  dir: string,
  name: string,
  steps: CaptureSteps,
): Promise<CaptureDrainResult> {
  const slot = slotOf(name);
  if (slot === null) throw new Error("not the name of a captured event");
  const run = newRun(dir, await loadEntryForm(), steps, null, Date.now);
  await takeEntrySafely(run, slot);
  return { ...run.count, expired: 0, faults: run.faults };
}

/**
 * The child's side of `captureApart`: capture the entry a worker claimed,
 * holding its lock. The worker counts, removes or sets aside. `gone` when
 * the entry is no longer there under that name or another process
 * captures it.
 */
export async function captureClaimedEntry(
  dir: string,
  name: string,
  steps: CaptureSteps,
): Promise<CaptureOutcome | "gone"> {
  const slot = slotOf(name);
  if (slot === null || slot.attempts === 0) {
    throw new Error("not the name of a claimed event");
  }
  const release = lockSession(dir, slot.session);
  if (release === null) return "gone";
  try {
    const read = readSlot(await loadEntryForm(), join(dir, slot.name));
    if (read === null) return "gone";
    if (read.kind !== "entry") throw new Error("a claimed event is no longer readable");
    return await captureEntry(steps, read.entry, slot, contextOf(dir, slot));
  } finally {
    release();
  }
}

/**
 * Remove what nobody will take: entries past their age, the oldest parked
 * ones past the limit, files and locks a killed process left. What expires
 * is counted where every skipped write is. Returns the expired entries.
 */
async function keepHouse(run: Run): Promise<number> {
  const { dir } = run;
  const parkedDir = join(dir, PARKED_DIR);
  // An event from the future (the clock was moved back) has not expired.
  const over = (slot: Slot): boolean => run.now() - slot.at > CAPTURE_ENTRY_MAX_AGE_MS;
  let expired = 0;
  try {
    for (const slot of slotsIn(dir).filter(over)) {
      const release = lockSession(dir, slot.session);
      if (release === null) continue;
      try {
        if (removeEntry(join(dir, slot.name))) expired += 1;
      } finally {
        release();
      }
    }
    const parked = slotsIn(parkedDir);
    const kept = parked.filter((slot) => !over(slot)).slice(-CAPTURE_OUTBOX_MAX_ENTRIES);
    for (const slot of parked) {
      if (kept.includes(slot)) continue;
      if (removeEntry(join(parkedDir, slot.name))) expired += 1;
    }
    const noted = new Set([...kept, ...slotsIn(dir)].map((slot) => slot.key));
    for (const name of namesIn(parkedDir)) {
      if (name.endsWith(NOTE_SUFFIX) && !noted.has(name.slice(0, -NOTE_SUFFIX.length))) {
        removeEntry(join(parkedDir, name));
      }
    }
    // What a process left that died holding a lock no entry asks for any
    // more: taking the lock takes it over.
    const waiting = new Set(slotsIn(dir).map((slot) => slot.session));
    const locked = namesIn(join(dir, LOCKS_DIR)).flatMap((name) => {
      const session = SESSION_LOCK_RE.exec(name)?.[1];
      return session === undefined ? [] : [session === NO_SESSION ? null : session];
    });
    for (const session of new Set(locked)) {
      if (!waiting.has(session)) lockSession(dir, session)?.();
    }
    sweepStaleTmp(dir);
  } catch (fault) {
    run.faults.push(fault);
  }
  if (expired > 0) {
    // Loaded here: the hook that only writes an entry never needs it.
    const { recordSkippedWrite } = await import("../store/store-write.ts");
    for (let i = 0; i < expired; i++) {
      recordSkippedWrite(new CaptureEntryExpired("a captured event waited too long and expired"));
    }
  }
  return expired;
}
