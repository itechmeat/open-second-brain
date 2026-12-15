/**
 * The shards this machine has seen, as a stream read records them: a
 * device-local ledger beside the store's state, so a shard read before
 * and gone now is named unreadable rather than read as absent. Shards a
 * compaction replaced and shards of a retired device leave the ledger
 * without a report. The file, its name and its shape are the legacy
 * ledger's (`src/core/store/seen-shards.ts`), so both readers share one
 * record of what this machine saw; the pending queue and the back-off
 * live in the resource object, not at module scope.
 */

import { mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { SEEN_SHARDS_FILE, STORE_PARTITIONS } from "../store/constants.ts";
import { publishText } from "./atomic.ts";
import type { StoreRecord } from "./envelope.ts";
import { latestRetirements } from "./retirement.ts";
import type { ResourceState, SeenChange } from "./resources.ts";
import { listIn } from "./reads.ts";
import { scanFile } from "./scan.ts";
import { readStoreId } from "./identity.ts";
import { deviceStateDirOf, partitionDir, rootKey, type StorePartition } from "./layout.ts";
import type { StoreLockServices } from "./types.ts";

/** What part of a partition a listing covered. */
export interface SeenScope {
  readonly prefix: string;
  readonly device?: string;
  readonly month?: (month: string) => boolean;
}

/** Longest wait of a tracking update for the ledger lock. */
const TRACK_LOCK_BUDGET_MS = 500;

/** How long a tracking update that found the lock busy keeps the process off it. */
const TRACK_BACKOFF_MS = 10_000;

/** The most changes kept for one ledger path while its lock stays busy. */
const SEEN_PENDING_MAX = 1_000;

type Ledger = Map<StorePartition, Set<string>>;

function isPartitionName(value: string): value is StorePartition {
  return (STORE_PARTITIONS as ReadonlyArray<string>).includes(value);
}

function parseLedger(text: string): Ledger {
  const out: Ledger = new Map();
  try {
    const parsed = JSON.parse(text) as { shards?: Record<string, unknown> };
    for (const [partition, rels] of Object.entries(parsed.shards ?? {})) {
      if (!isPartitionName(partition) || !Array.isArray(rels)) continue;
      out.set(partition, new Set(rels.filter((r): r is string => typeof r === "string")));
    }
  } catch {
    // A ledger that cannot be read only loses tracking; it is rewritten.
  }
  return out;
}

function loadLedger(path: string): Ledger {
  try {
    return parseLedger(readFileSync(path, "utf8"));
  } catch {
    return new Map();
  }
}

/**
 * The device-local ledger file of the store `storeId` at `root`, keyed by
 * the resolved root as the legacy ledger is, so every spelling the lexical
 * check accepts (a trailing separator) names one ledger.
 */
export function seenLedgerPath(storesStateDir: string, storeId: string, root: string): string {
  const key = rootKey(resolve(root)).slice(0, 16);
  const name = SEEN_SHARDS_FILE.replace(/\.json$/, `-${key}.json`);
  return join(deviceStateDirOf(storesStateDir, storeId), name);
}

function deviceOf(rel: string): string {
  const parts = rel.split("/");
  return parts[parts.length - 2] ?? "";
}

function monthOfRel(rel: string): string {
  return rel.slice(rel.lastIndexOf("/") + 1).slice(0, 7);
}

/** The devices a human retired, from the `settings` shards of `shared` under the store root. */
function retiredDevices(root: string, storesStateDir: string): Set<string> {
  const sharedRoot = partitionDir(root, "shared");
  const records: StoreRecord[] = [];
  try {
    for (const shard of listIn(sharedRoot, { stream: "settings" })) {
      try {
        scanFile(shard.path, { partitionRoot: sharedRoot, storesStateDir }, (r) => {
          if (r.bodyState !== "pending") records.push(r.record);
        });
      } catch {
        // an unreadable settings shard names no retirement
      }
    }
  } catch {
    return new Set();
  }
  return new Set(latestRetirements(records).keys());
}

/** Apply `changes` to `ledger`, leaving out partitions this machine no longer holds. */
function applyChanges(root: string, ledger: Ledger, changes: ReadonlyArray<SeenChange>): void {
  const held = new Map<string, boolean>();
  for (const change of changes) {
    let holds = held.get(change.partition);
    if (holds === undefined) {
      try {
        holds = readStoreId(partitionDir(root, change.partition as StorePartition)) !== null;
      } catch {
        holds = false;
      }
      held.set(change.partition, holds);
    }
    if (!holds) continue;
    const own = ledger.get(change.partition as StorePartition) ?? new Set<string>();
    for (const rel of change.fresh) own.add(rel);
    for (const rel of change.expected) own.delete(rel);
    ledger.set(change.partition as StorePartition, own);
  }
}

function serialise(ledger: Ledger): string {
  const shards: Record<string, string[]> = {};
  for (const [partition, rels] of [...ledger].toSorted(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    shards[partition] = [...rels].toSorted();
  }
  return `${JSON.stringify({ version: 1, shards }, null, 2)}\n`;
}

/** The modification time of the ledger's lock directory, or null when none is held. */
function lockHolderStamp(path: string): number | null {
  try {
    return statSync(`${path}.lock`).mtimeMs;
  } catch {
    return null;
  }
}

/** Try to write every queued change; never throws. */
function flushPending(
  state: ResourceState,
  lock: StoreLockServices,
  root: string,
  path: string,
): void {
  const until = state.seenBusyUntil.get(path);
  if (until !== undefined && Date.now() < until) return;
  const queued = state.seenPending.get(path) ?? [];
  if (queued.length === 0) return;
  const holder = lockHolderStamp(path);
  try {
    lock.withLock(
      path,
      () => {
        const ledger = loadLedger(path);
        applyChanges(root, ledger, queued);
        mkdirSync(dirname(path), { recursive: true });
        publishText(path, serialise(ledger));
      },
      TRACK_LOCK_BUDGET_MS,
    );
    state.seenPending.delete(path);
    state.seenBusyUntil.delete(path);
  } catch (err) {
    const after = lockHolderStamp(path);
    if (
      (err as NodeJS.ErrnoException | null)?.code === "ELOCKED" &&
      holder !== null &&
      after === holder &&
      Date.now() - after >= TRACK_LOCK_BUDGET_MS
    ) {
      state.seenBusyUntil.set(path, Date.now() + TRACK_BACKOFF_MS);
    }
  }
}

/** Arguments of {@link trackSeenShards}. */
export interface TrackSeenArgs {
  readonly storesStateDir: string;
  readonly root: string;
  readonly storeId: string;
  readonly partition: StorePartition;
  readonly scope: SeenScope;
  readonly listed: ReadonlyArray<string>;
  readonly replaced: ReadonlySet<string>;
  /** False: report earlier gaps but record nothing (a read-only or suppressed handle). */
  readonly record: boolean;
}

/**
 * Record the shards `listed` as seen and return the shards of `scope`
 * this machine saw before that the listing no longer finds, sorted.
 * With `record` false nothing is queued or written.
 */
export function trackSeenShards(
  state: ResourceState,
  lock: StoreLockServices,
  args: TrackSeenArgs,
): string[] {
  const path = seenLedgerPath(args.storesStateDir, args.storeId, args.root);
  const seen = new Set(loadLedger(path).get(args.partition) ?? []);
  for (const change of state.seenPending.get(path) ?? []) {
    if (change.partition !== args.partition) continue;
    for (const rel of change.fresh) seen.add(rel);
    for (const rel of change.expected) seen.delete(rel);
  }
  const present = new Set(args.listed);
  const fresh = args.listed.filter((rel) => !seen.has(rel));
  let missing = [...seen].filter(
    (rel) =>
      rel.startsWith(args.scope.prefix) &&
      !present.has(rel) &&
      (args.scope.device === undefined || deviceOf(rel) === args.scope.device) &&
      (args.scope.month === undefined || args.scope.month(monthOfRel(rel))),
  );
  let expected: string[] = missing.filter((rel) => args.replaced.has(rel));
  missing = missing.filter((rel) => !args.replaced.has(rel));
  if (missing.length > 0) {
    const retired = retiredDevices(args.root, args.storesStateDir);
    expected = [...expected, ...missing.filter((rel) => retired.has(deviceOf(rel)))];
    missing = missing.filter((rel) => !retired.has(deviceOf(rel)));
  }
  if (args.record) {
    if (fresh.length > 0 || expected.length > 0) {
      const queued = state.seenPending.get(path) ?? [];
      queued.push({ partition: args.partition, fresh, expected });
      if (queued.length > SEEN_PENDING_MAX) queued.splice(0, queued.length - SEEN_PENDING_MAX);
      state.seenPending.set(path, queued);
    }
    flushPending(state, lock, args.root, path);
  }
  return missing.toSorted();
}
