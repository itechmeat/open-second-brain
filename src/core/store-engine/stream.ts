/**
 * Read the records of one stream of one partition through a handle (the
 * door's stream read): every shard of the stream in listing order,
 * every verified record whose body is known. A record whose body is a
 * pending blob is left out and named; a shard that cannot be read, that
 * was read only in part, or that this machine read before and that is
 * gone is named unreadable, never thrown, so one bad shard never hides
 * the rest. What a function of the caller throws leaves the read as it
 * is: it says nothing about the shard. There are no kept tails at the door: every shard is scanned
 * whole (or to its byte boundary) through the handle's scan, which
 * raises the resource object's floor before each record is handed on.
 */

import { BLOB_REF_KEY, GC_HINT_EVERY } from "../store/constants.ts";
import { PartitionUnavailableError } from "./errors.ts";
import { compareHlc, parseHlc, type Hlc } from "./hlc.ts";
import {
  isPartition,
  partitionDir,
  streamRefProblem,
  type StorePartition,
  type StreamRef,
} from "./layout.ts";
import { liveHandle, type HandleState } from "./open.ts";
import { listIn } from "./reads.ts";
import { raiseFloor, storeFloorKey, type ResourceState } from "./resources.ts";
import {
  scanFile,
  type Compaction,
  type ReadRecord,
  type ShardDiagnostic,
  type ShardScan,
} from "./scan.ts";
import { trackSeenShards } from "./seen.ts";
import type { ReadOnlyStoreHandle, StoreHandle, StreamRead, StreamReadOptions } from "./types.ts";

/** What a function of the caller threw, on its way out of a shard scan. */
class CallerThrow {
  constructor(readonly cause: unknown) {}
}

/** Run a function of the caller: what it throws leaves the read, it is no fault of the shard. */
function fromCaller<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    throw new CallerThrow(err);
  }
}

/** One shard as a stream read sees it. */
interface ShardPass {
  readonly records: ReadonlyArray<ReadRecord>;
  readonly compactions: ReadonlyArray<Compaction>;
  readonly diagnostics: ReadonlyArray<ShardDiagnostic>;
  readonly gapPending: number;
  readonly anyPending: number;
}

function monthOf(rel: string): string {
  return rel.slice(rel.lastIndexOf("/") + 1).slice(0, 7);
}

/** The partition-relative folder of a stream: `events`, `ledgers/<name>`. */
function streamPrefix(ref: StreamRef): string {
  return ref.ledger !== undefined ? `${ref.stream}/${ref.ledger}` : ref.stream;
}

/** The shard-relative paths every compaction replaced. */
function replacedShards(compactions: ReadonlyArray<Compaction>): ReadonlySet<string> {
  const out = new Set<string>();
  for (const compaction of compactions) for (const rel of compaction.replaces) out.add(rel);
  return out;
}

/** Whether a pass opens a gap: pending bodies or a diagnostic that is neither torn nor quarantined. */
function hasGap(pass: ShardPass): boolean {
  return (
    pass.gapPending > 0 || pass.diagnostics.some((d) => d.torn !== true && d.quarantined !== true)
  );
}

/** Scan one shard through the handle's trust and floor, keeping the records `keep` passes. */
function scanKeeping(
  state: HandleState,
  resources: ResourceState,
  path: string,
  partitionRoot: string,
  options: StreamReadOptions,
  until: number | undefined,
  hint: { rows: number },
): ShardPass {
  const records: ReadRecord[] = [];
  let anyPending = 0;
  const mode = state.prefixTrust;
  const key = storeFloorKey({
    root: state.root,
    storesStateDir: state.storesStateDir,
    storeId: state.storeId,
  });
  let newest: Hlc | null = null;
  const scan: ShardScan = scanFile(
    path,
    {
      partitionRoot,
      storesStateDir: state.storesStateDir,
      ...(until !== undefined ? { until } : {}),
      ...(mode === "off"
        ? {}
        : {
            trust: {
              state: resources,
              mode,
              keeps: mode === "once" || state.mode === "read-write",
            },
          }),
    },
    (record) => {
      const clock = parseHlc(record.record.hlc);
      if (clock !== null && (newest === null || compareHlc(clock, newest) > 0)) {
        newest = clock;
        raiseFloor(resources, key, clock);
      }
      const kept = fromCaller(() => {
        options.checkpoint?.();
        hint.rows += 1;
        if (hint.rows % GC_HINT_EVERY === 0) state.onGcHint?.();
        return options.keep === undefined || options.keep(record.record);
      });
      if (record.bodyState === "pending") anyPending += 1;
      if (kept) records.push(record);
    },
  );
  return {
    records,
    compactions: scan.compactions,
    diagnostics: scan.diagnostics,
    gapPending: scan.pending,
    anyPending,
  };
}

/** Every record of `ref` in `partition` through a live handle of either mode. */
export function readStreamRecords(
  handle: ReadOnlyStoreHandle | StoreHandle,
  partition: StorePartition,
  ref: StreamRef,
  options: StreamReadOptions = {},
): StreamRead {
  const live = liveHandle(handle);
  const state = live.handle;
  if (!isPartition(partition) || !state.held.has(partition)) {
    throw new PartitionUnavailableError(partition, state.root);
  }
  const problem = streamRefProblem(ref);
  if (problem !== null) throw new TypeError(`a stream reference ${problem}`);
  const partitionRoot = partitionDir(state.root, partition);
  const records: Array<StreamRead["records"][number]> = [];
  const unreadable: string[] = [];
  const pendingBlobs: string[] = [];
  let shards: ReturnType<typeof listIn>;
  try {
    shards = listIn(partitionRoot, ref);
  } catch {
    return {
      records,
      unreadable: [streamPrefix(ref)],
      skippedPending: false,
      pendingBlobs: [],
      pendingKinds: new Map(),
    };
  }
  options.onListing?.(shards.map((shard) => shard.rel));
  const compactions: Compaction[] = [];
  let skippedPending = false;
  const pendingKinds = new Map<string, number>();
  const seenBlobs = new Set<string>();
  const hint = { rows: 0 };
  for (const shard of shards) {
    if (options.device !== undefined && shard.device !== options.device) continue;
    if (options.month !== undefined && !options.month(monthOf(shard.rel))) continue;
    const until = options.until?.get(shard.rel);
    if (options.until !== undefined && until === undefined) continue;
    options.checkpoint?.();
    let pass: ShardPass;
    try {
      pass = scanKeeping(state, live.resources, shard.path, partitionRoot, options, until, hint);
    } catch (err) {
      if (err instanceof CallerThrow) throw err.cause;
      unreadable.push(shard.rel);
      continue;
    }
    if (pass.diagnostics.some((d) => d.kind === "not-a-file")) {
      unreadable.push(shard.rel);
      continue;
    }
    if (hasGap(pass)) unreadable.push(shard.rel);
    compactions.push(...pass.compactions);
    for (const entry of pass.records) {
      if (entry.bodyState !== "pending") {
        records.push(entry.record);
        continue;
      }
      skippedPending = true;
      pendingKinds.set(entry.record.kind, (pendingKinds.get(entry.record.kind) ?? 0) + 1);
      const sha = entry.record.body[BLOB_REF_KEY] as string;
      if (!seenBlobs.has(sha)) {
        seenBlobs.add(sha);
        pendingBlobs.push(sha);
      }
    }
  }
  const gone = trackSeenShards(live.resources, state.lock ?? NO_LOCK, {
    storesStateDir: state.storesStateDir,
    root: state.root,
    storeId: state.storeId,
    partition,
    scope: {
      prefix: `${streamPrefix(ref)}/`,
      ...(options.device !== undefined ? { device: options.device } : {}),
      ...(options.month !== undefined ? { month: options.month } : {}),
    },
    listed: shards.map((shard) => shard.rel),
    replaced: replacedShards(compactions),
    record: state.recordSeen,
  });
  return {
    records,
    unreadable: [...unreadable, ...gone],
    skippedPending,
    pendingBlobs,
    pendingKinds,
  };
}

/** Seen recording needs locks only when it records; a read-only handle never flushes. */
const NO_LOCK: import("./types.ts").StoreLockServices = {
  withLock: (_target, fn) => fn(),
  processLockHeld: () => false,
  awaitProcessLock: () => {},
  processId: 0,
};
