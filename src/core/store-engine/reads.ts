/**
 * The reads of the door (design Decision 2): through a live handle, and by
 * path for a partition or shard that need not belong to an openable store.
 *
 * A handle read checks the handle and its resources first, then that the
 * partition is one the handle holds, then the selector, and only then
 * touches the disk. It raises the receive floor its resource object holds
 * for the handle's store before it hands each record on, and trusts
 * prefixes in the handle's mode; a read-only handle never changes the
 * persistent memory.
 *
 * A path read checks every path it is given lexically before any disk
 * access. Without `trust` it verifies every line and trusts no prefix.
 * It never raises a clock floor, records a seen shard or follows a
 * relocation; its only possible write is the eager flush of the
 * persistent prefix memory a `persistent` trust asks for.
 */

import { readdirSync, type Dirent } from "node:fs";
import { join, posix } from "node:path";

import { GC_HINT_EVERY } from "./layout.ts";
import { PartitionUnavailableError } from "./errors.ts";
import { parseHlc, compareHlc, type Hlc } from "./hlc.ts";
import {
  isPartition,
  isReadableDeviceDir,
  isShardKey,
  isShardFileName,
  LEDGER_NAME_RE,
  partitionDir,
  streamRefProblem,
  type StorePartition,
  type StreamRef,
} from "./layout.ts";
import { assertPaths, type PathField } from "./location.ts";
import { liveHandle, type HandleState } from "./open.ts";
import { raiseFloor, resourceState, storeFloorKey, type ResourceState } from "./resources.ts";
import {
  scanFile,
  type ReadRecord,
  type ScanOptions,
  type ShardRead,
  type ShardScan,
} from "./scan.ts";
import type {
  ReadOnlyStoreHandle,
  ReadShardOptions,
  ShardFileOptions,
  StoreHandle,
} from "./types.ts";

/** One shard of a stream: its device, partition-relative key and absolute path. */
export interface ShardEntry {
  readonly device: string;
  /** Path relative to the partition, `/`-separated. */
  readonly rel: string;
  /** Absolute path. */
  readonly path: string;
}

/** Native code-unit order, the order every engine key sorts by. */
function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function entries(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

/**
 * Every shard of `ref` in the partition at `partitionRoot`, in code-unit
 * order of `rel`. A shard name that is a symbolic link, or one under a
 * linked stream or ledger folder, is listed so the reader can refuse it
 * by name; a device folder that is a link is skipped; a conflict copy, a
 * temporary file or a stray folder is no shard.
 */
export function listIn(partitionRoot: string, ref: StreamRef): ShardEntry[] {
  const segments = ref.ledger === undefined ? [ref.stream] : [ref.stream, ref.ledger];
  if (ref.ledger !== undefined && !LEDGER_NAME_RE.test(ref.ledger)) return [];
  const streamDir = join(partitionRoot, ...segments);
  const out: ShardEntry[] = [];
  for (const deviceEntry of entries(streamDir)) {
    if (!deviceEntry.isDirectory() || !isReadableDeviceDir(deviceEntry.name)) continue;
    for (const file of entries(join(streamDir, deviceEntry.name))) {
      if (!(file.isFile() || file.isSymbolicLink()) || !isShardFileName(file.name)) continue;
      out.push({
        device: deviceEntry.name,
        rel: posix.join(...segments, deviceEntry.name, file.name),
        path: join(streamDir, deviceEntry.name, file.name),
      });
    }
  }
  return out.toSorted((a, b) => compareKeys(a.rel, b.rel));
}

function assertRef(ref: StreamRef): void {
  const problem = streamRefProblem(ref);
  if (problem !== null) throw new TypeError(`a stream reference ${problem}`);
}

function assertRange(options: ReadShardOptions | undefined): void {
  for (const name of ["offset", "until"] as const) {
    const value = options?.[name];
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) {
      throw new TypeError(`${name} must be a nonnegative integer`);
    }
  }
}

// ---- reads by path

/** Every shard of `ref` in the partition directory `partitionRoot`, without a handle. */
export function listShardFiles(partitionRoot: string, ref: StreamRef): ShardEntry[] {
  assertPaths([{ name: "partitionRoot", value: partitionRoot }]);
  assertRef(ref);
  return listIn(partitionRoot, ref);
}

function pathScanOptions(path: string, options: ShardFileOptions | undefined): ScanOptions {
  const fields: PathField[] = [{ name: "path", value: path }];
  if (options?.partitionRoot !== undefined) {
    fields.push({ name: "partitionRoot", value: options.partitionRoot });
  }
  if (options?.storesStateDir !== undefined) {
    fields.push({ name: "storesStateDir", value: options.storesStateDir });
  }
  assertPaths(fields);
  assertRange(options);
  const trust = options?.trust;
  let scanTrust: ScanOptions["trust"];
  if (trust !== undefined) {
    const state = resourceState(trust.resources);
    if (trust.prefixTrust === "persistent" && options?.storesStateDir === undefined) {
      throw new TypeError("persistent prefix trust needs storesStateDir");
    }
    if (trust.prefixTrust === "once" || trust.prefixTrust === "persistent") {
      scanTrust = { state, mode: trust.prefixTrust, keeps: true };
    } else if (trust.prefixTrust !== "off") {
      throw new TypeError("prefixTrust must be off, once or persistent");
    }
  }
  return {
    ...(options?.offset !== undefined ? { offset: options.offset } : {}),
    ...(options?.until !== undefined ? { until: options.until } : {}),
    ...(options?.partitionRoot !== undefined ? { partitionRoot: options.partitionRoot } : {}),
    ...(options?.storesStateDir !== undefined ? { storesStateDir: options.storesStateDir } : {}),
    ...(scanTrust !== undefined ? { trust: scanTrust } : {}),
    ...(options?.passOver !== undefined ? { passOver: options.passOver } : {}),
  };
}

/** Stream the verified records of the shard file at `path`, without a handle. */
export function scanShardFile(
  path: string,
  options: ShardFileOptions,
  onRecord: (record: ReadRecord) => void,
): ShardScan {
  const scan = pathScanOptions(path, options);
  if (typeof onRecord !== "function") throw new TypeError("onRecord must be a function");
  return scanFile(path, scan, onRecord);
}

function collect(scan: (onRecord: (record: ReadRecord) => void) => ShardScan): ShardRead {
  const records: ReadRecord[] = [];
  const result = scan((record) => {
    records.push(record);
  });
  return {
    records,
    diagnostics: result.diagnostics,
    compactions: result.compactions,
    nextOffset: result.nextOffset,
    pendingTailBytes: result.pendingTailBytes,
    size: result.size,
  };
}

/** Read and verify the shard file at `path`, without a handle. */
export function readShardFile(path: string, options?: ShardFileOptions): ShardRead {
  const scan = pathScanOptions(path, options);
  return collect((onRecord) => scanFile(path, scan, onRecord));
}

// ---- reads through a handle

function heldPartition(handle: HandleState, partition: StorePartition): string {
  if (!isPartition(partition) || !handle.held.has(partition)) {
    throw new PartitionUnavailableError(partition, handle.root);
  }
  return partitionDir(handle.root, partition);
}

/** Every shard of `ref` in a partition the handle holds. */
export function listShards(
  handle: ReadOnlyStoreHandle | StoreHandle,
  partition: StorePartition,
  ref: StreamRef,
): ShardEntry[] {
  const live = liveHandle(handle);
  const dir = heldPartition(live.handle, partition);
  assertRef(ref);
  return listIn(dir, ref);
}

function handleScan(
  handle: ReadOnlyStoreHandle | StoreHandle,
  partition: StorePartition,
  rel: string,
  options: ReadShardOptions | undefined,
): { path: string; scan: ScanOptions; receive: (record: ReadRecord) => void } {
  const live = liveHandle(handle);
  const dir = heldPartition(live.handle, partition);
  if (!isShardKey(rel)) throw new TypeError(`"${String(rel)}" is not a shard key of a partition`);
  assertRange(options);
  const state: ResourceState = live.resources;
  const mode = live.handle.prefixTrust;
  const key = storeFloorKey({
    root: live.handle.root,
    storesStateDir: live.handle.storesStateDir,
    storeId: live.handle.storeId,
  });
  const onGcHint = live.handle.onGcHint;
  let newest: Hlc | null = null;
  let handed = 0;
  return {
    path: join(dir, ...rel.split("/")),
    scan: {
      ...(options?.offset !== undefined ? { offset: options.offset } : {}),
      ...(options?.until !== undefined ? { until: options.until } : {}),
      partitionRoot: dir,
      storesStateDir: live.handle.storesStateDir,
      ...(mode === "off"
        ? {}
        : {
            trust: {
              state,
              mode,
              keeps: mode === "once" || live.handle.mode === "read-write",
            },
          }),
    },
    // Reading is receiving: the stamp raises the floor before the record
    // is handed on, so a write the caller makes for it orders after it.
    receive: (record) => {
      const clock = parseHlc(record.record.hlc);
      if (clock !== null && (newest === null || compareHlc(clock, newest) > 0)) {
        newest = clock;
        raiseFloor(state, key, clock);
      }
      // Each record handed on is garbage once the caller lets it go.
      handed += 1;
      if (onGcHint !== undefined && handed % GC_HINT_EVERY === 0) onGcHint();
    },
  };
}

/** Stream the verified records of shard `rel` of a partition the handle holds. */
export function scanShard(
  handle: ReadOnlyStoreHandle | StoreHandle,
  partition: StorePartition,
  rel: string,
  options: ReadShardOptions,
  onRecord: (record: ReadRecord) => void,
): ShardScan {
  const read = handleScan(handle, partition, rel, options);
  if (typeof onRecord !== "function") throw new TypeError("onRecord must be a function");
  return scanFile(read.path, read.scan, (record) => {
    read.receive(record);
    onRecord(record);
  });
}

/** Read and verify shard `rel` of a partition the handle holds. */
export function readShard(
  handle: ReadOnlyStoreHandle | StoreHandle,
  partition: StorePartition,
  rel: string,
  options?: ReadShardOptions,
): ShardRead {
  const read = handleScan(handle, partition, rel, options);
  return collect((onRecord) =>
    scanFile(read.path, read.scan, (record) => {
      read.receive(record);
      onRecord(record);
    }),
  );
}
