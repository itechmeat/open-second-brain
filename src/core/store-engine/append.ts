/**
 * The appends of the door (design Decisions 2, 3 and 5): one batch, one
 * clock reservation, blobs complete before the lines that name them,
 * each shard's lines in one write under its lock, results in input
 * order. The root a batch writes to is settled before the reservation
 * (following one relocation from the root the open settled on) and
 * rechecked under each shard lock; a destination replaced while waiting
 * refuses the rest of the batch. A failure after publication carries the
 * completed results on the error itself, readable after close through
 * {@link appendedBeforeFailure}.
 */

import { closeSync, fstatSync, fsyncSync, openSync, readSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";

import { makeFoldersForOwner } from "../fs/index.ts";
import {
  BLOB_REF_BYTES_KEY,
  BLOB_REF_KEY,
  STORE_LINE_CAP_BYTES,
  STORE_LOCKS_DIR,
  STORE_TMP_DIR,
} from "./layout.ts";
import { writeBlob } from "./blob-write.ts";
import { reserveStamps } from "./clock.ts";
import { canonicalBodyText, type StoreRecord } from "./envelope.ts";
import { buildRecord } from "./record-build.ts";
import {
  PartitionUnavailableError,
  RecordTooLargeError,
  RelocatedStoreUnavailableError,
  StoreIdentityError,
} from "./errors.ts";
import { readStoreId } from "./identity.ts";
import type { Hlc } from "./hlc.ts";
import { compareHlc } from "./hlc.ts";
import {
  isPartition,
  partitionDir,
  shardRelPath,
  streamRefProblem,
  type StorePartition,
  type StreamRef,
} from "./layout.ts";
import { liveHandle, type HandleState } from "./open.ts";
import { followRelocation } from "./relocation.ts";
import { noteOwnAppend, storeFloorKey, type ResourceState } from "./resources.ts";
import type { AppendInput, AppendResult, AppendStamp, StoreHandle } from "./types.ts";
import { ensureStoreDir, openShardForAppend } from "./write-fs.ts";

export type { AppendInput, AppendResult, AppendStamp } from "./types.ts";

const NEWLINE = 0x0a;

/** How many times one batch may re-settle its target after a move before it refuses. */
const MAX_RESETTLES = 8;

/** The snapshot key {@link appendedBeforeFailure} reads: attached non-enumerably to the thrown error. */
const FAILURE_SNAPSHOT: unique symbol = Symbol("store-append-completed");

interface WritableState {
  readonly state: HandleState;
  readonly resources: ResourceState;
  readonly device: string;
  readonly deviceStateDir: string;
}

/** The live writable state of `handle`: liveness first, then the mode, before any other work. */
function writableState(handle: unknown): WritableState {
  const live = liveHandle(handle);
  const state = live.handle;
  if (state.mode !== "read-write" || state.device === undefined || state.lock === undefined) {
    throw new TypeError("a read-only store handle takes no append");
  }
  return {
    state,
    resources: live.resources,
    device: state.device,
    deviceStateDir: state.deviceStateDir,
  };
}

/** The device-local lock a relocation of this store holds. */
function relocationTarget(deviceStateDir: string): string {
  return join(deviceStateDir, "relocation");
}

/**
 * Where writes go now: the root the open settled on, or the root its
 * store moved to from there (one hop). Anchoring at the settled root,
 * not at the root handed to the open, is what a handle opened through a
 * redirect needs: from the handed root the move can only ever answer
 * "moved" to the settled root, so a target there could never stand.
 */
interface WriteTarget {
  readonly root: string;
  readonly held: ReadonlySet<StorePartition>;
}

function settleTarget(w: WritableState): WriteTarget {
  const { state, deviceStateDir } = w;
  state.lock!.awaitProcessLock(relocationTarget(deviceStateDir));
  const followed = followRelocation(state.root, state.storeId);
  if (followed.kind === "refused") {
    throw new RelocatedStoreUnavailableError(followed.root, followed.state);
  }
  if (followed.kind === "none") return { root: state.root, held: state.held };
  const held = new Set([...state.held].filter((p) => followed.held.has(p)));
  return { root: followed.to, held };
}

/**
 * Whether `target` still takes an append to `partition`, checked under
 * the shard lock: no relocation runs and the settled root's marker names
 * no move, or it still names this target holding this partition.
 */
function targetStands(w: WritableState, target: WriteTarget, partition: StorePartition): boolean {
  const { state, deviceStateDir } = w;
  if (target.root === state.root && state.lock!.processLockHeld(relocationTarget(deviceStateDir))) {
    return false;
  }
  const now = followRelocation(state.root, state.storeId);
  if (target.root === state.root) return now.kind === "none";
  return now.kind === "moved" && now.to === target.root && now.held.has(partition);
}

/**
 * Refuse unless `partition` at the target root carries this store's
 * identity: a root whose store was replaced, or whose partition folder
 * was removed, takes no line (a missing folder would otherwise be created
 * again without an identity).
 */
function assertTargetIdentity(
  w: WritableState,
  target: WriteTarget,
  partition: StorePartition,
): void {
  const dir = partitionDir(target.root, partition);
  const found = readStoreId(dir);
  if (found === w.state.storeId) return;
  throw new StoreIdentityError(
    `${dir} ${found === null ? "carries no store identity" : `belongs to store ${found}`} ` +
      `instead of store ${w.state.storeId}; the record was not written`,
  );
}

/** The newest floor `resources` holds for this store at either root of a redirect. */
function combinedFloor(w: WritableState, target: WriteTarget): Hlc | null {
  const { state, resources } = w;
  const roots = new Set([state.root, state.openedRoot, target.root]);
  let floor: Hlc | null = null;
  for (const root of roots) {
    const key = storeFloorKey({
      root,
      storesStateDir: state.storesStateDir,
      storeId: state.storeId,
    });
    const known = resources.floors.get(key);
    if (known !== undefined && (floor === null || compareHlc(known, floor) > 0)) floor = known;
  }
  return floor;
}

function fsyncDirBestEffort(dir: string): void {
  try {
    const fd = openSync(dir, "r");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    // Directory fsync is a best-effort durability step; some platforms refuse it.
  }
}

function stampOf(stat: ReturnType<typeof fstatSync>): AppendStamp {
  const big = stat as unknown as { size: bigint; mtimeNs: bigint; ctimeNs: bigint };
  return { size: Number(big.size), mtimeNs: big.mtimeNs, ctimeNs: big.ctimeNs };
}

/**
 * Append `bytes` to the shard at `path`, first closing a torn last line
 * with a newline, fsynced before this returns. `onDurable` runs as soon
 * as the flush succeeds, so a later bookkeeping failure (the closing
 * stat or close) still leaves the landed lines named. The append is
 * recorded as evidence of `resources` between the stamps it saw and left.
 */
function appendLine(
  w: WritableState,
  partitionRoot: string,
  path: string,
  bytes: Buffer,
  onDurable: () => void,
): void {
  ensureStoreDir(partitionRoot, dirname(path));
  const fd = openShardForAppend(path, dirname(partitionRoot));
  let created = false;
  try {
    const pre = fstatSync(fd, { bigint: true });
    const size = Number(pre.size);
    created = size === 0;
    let payload = bytes;
    if (size > 0) {
      const last = Buffer.alloc(1);
      readSync(fd, last, 0, 1, size - 1);
      if (last[0] !== NEWLINE) payload = Buffer.concat([Buffer.from([NEWLINE]), bytes]);
    }
    let written = 0;
    while (written < payload.length) {
      written += writeSync(fd, payload, written, payload.length - written);
    }
    fsyncSync(fd);
    onDurable();
    const post = fstatSync(fd, { bigint: true });
    noteOwnAppend(w.resources, path, stampOf(pre), stampOf(post));
  } finally {
    closeSync(fd);
  }
  if (created) fsyncDirBestEffort(dirname(path));
}

/** One prepared line of a batch. */
interface PreparedLine {
  readonly result: AppendResult;
  readonly bytes: Buffer;
  readonly partition: StorePartition;
  /** The body text the line's blob reference names; null inline. */
  readonly blob: string | null;
}

function lineBytes(record: StoreRecord): Buffer {
  return Buffer.from(`${JSON.stringify(record)}\n`, "utf8");
}

function shardMonth(physicalMs: number): string {
  return new Date(physicalMs).toISOString().slice(0, 7);
}

/** The shard path of one input at `targetRoot`, validating stream, ledger and device. */
function prepareLine(
  w: WritableState,
  target: WriteTarget,
  input: AppendInput,
  hlc: Hlc,
): PreparedLine {
  const state = w.state;
  const ref: StreamRef =
    input.ledger === undefined
      ? { stream: input.stream }
      : { stream: input.stream, ledger: input.ledger };
  const month = shardMonth(hlc.physical);
  const rel = shardRelPath(ref, w.device, month);
  const record = buildRecord(
    {
      hlc,
      device: w.device,
      agent: input.agent,
      kind: input.kind,
      scope: input.scope ?? null,
      topic: input.topic ?? null,
      body: input.body,
    },
    () => state.nextRecordId!(hlc.physical),
  );
  let bytes = lineBytes(record);
  let blob: string | null = null;
  if (bytes.length > STORE_LINE_CAP_BYTES) {
    const text = canonicalBodyText(record.body);
    const reference = {
      [BLOB_REF_KEY]: record.sum,
      [BLOB_REF_BYTES_KEY]: Buffer.byteLength(text, "utf8"),
    };
    bytes = lineBytes({ ...record, body: reference });
    if (bytes.length > STORE_LINE_CAP_BYTES) throw new RecordTooLargeError(bytes.length);
    blob = text;
  }
  const path = join(partitionDir(target.root, input.partition), ...rel.split("/"));
  return {
    result: { record, path, rel, spilled: blob !== null },
    bytes,
    partition: input.partition,
    blob,
  };
}

/** The prepared lines grouped by shard, in order of first appearance. */
function groupByShard(lines: ReadonlyArray<PreparedLine>): PreparedLine[][] {
  const byShard = new Map<string, PreparedLine[]>();
  for (const line of lines) {
    const at = `${line.partition}\u0000${line.result.rel}`;
    const group = byShard.get(at);
    if (group === undefined) byShard.set(at, [line]);
    else group.push(line);
  }
  return [...byShard.values()];
}

/** The device-local lock target of one shard. */
function shardLockTarget(deviceStateDir: string, partition: StorePartition, rel: string): string {
  return join(deviceStateDir, STORE_LOCKS_DIR, partition, ...rel.split("/"));
}

/** Attach the completed positions to `err` itself, wrapping only when it cannot carry them. */
function withSnapshot(err: unknown, results: ReadonlyArray<AppendResult | undefined>): unknown {
  const snapshot = [...results];
  if (typeof err === "object" && err !== null) {
    try {
      Object.defineProperty(err, FAILURE_SNAPSHOT, {
        value: snapshot,
        enumerable: false,
        configurable: true,
      });
      return err;
    } catch {
      // A non-extensible error cannot carry the snapshot: wrap it below.
    }
  }
  const wrapped = new Error(
    err instanceof Error
      ? err.message
      : "a store append failed after part of the batch was written",
    { cause: err },
  );
  Object.defineProperty(wrapped, FAILURE_SNAPSHOT, {
    value: snapshot,
    enumerable: false,
    configurable: true,
  });
  return wrapped;
}

/**
 * The results of the records a failed append wrote before it threw
 * `error`, by original input position (undefined for a record it did not
 * write), or null when it wrote none. Needs no live handle.
 */
export function appendedBeforeFailure(
  error: unknown,
): ReadonlyArray<AppendResult | undefined> | null {
  if (typeof error !== "object" || error === null) return null;
  const found = (error as { readonly [FAILURE_SNAPSHOT]?: unknown })[FAILURE_SNAPSHOT];
  return Array.isArray(found) ? (found as ReadonlyArray<AppendResult | undefined>) : null;
}

/** The mandatory write admission of `inputs` at `target`; throws its refusal. */
function admit(w: WritableState, target: WriteTarget, inputs: readonly AppendInput[]): void {
  const verdict: unknown = w.state.admission!.assertWriteAllowed(
    {
      root: target.root,
      storeId: w.state.storeId,
      // A copy: the set the batch is checked against stays private.
      partitions: new Set(target.held),
      device: w.device,
      deviceStateDir: w.deviceStateDir,
    },
    inputs,
  );
  if (verdict !== true) {
    throw new TypeError("assertWriteAllowed must return true after its checks succeed");
  }
}

/** Append one record to this device's shard of the given stream. */
export function appendRecord(handle: StoreHandle, input: AppendInput): AppendResult {
  return appendRecords(handle, [input])[0]!;
}

/**
 * Append several records, in order, as one batch: admission first, then
 * one clock reservation for all of them, blobs complete before any line
 * names them, and each shard's lines in one write under its lock. A
 * batch refused for a partition this machine does not hold writes
 * nothing. A failure after some shards were written throws with its
 * completed results attached (see {@link appendedBeforeFailure}).
 */
export function appendRecords(handle: StoreHandle, inputs: readonly AppendInput[]): AppendResult[] {
  const w = writableState(handle);
  if (inputs.length === 0) return [];
  // The reader's own rule: a key it would never list is never written.
  for (const input of inputs) {
    const problem = streamRefProblem(input);
    if (problem !== null) throw new TypeError(`a stream reference ${problem}`);
  }
  const state = w.state;
  let target = settleTarget(w);
  admit(w, target, inputs);
  for (const input of inputs) {
    if (!isPartition(input.partition) || !target.held.has(input.partition)) {
      throw new PartitionUnavailableError(input.partition, target.root);
    }
  }
  for (const partition of new Set(inputs.map((input) => input.partition))) {
    assertTargetIdentity(w, target, partition);
  }
  let stamps = reserveStamps(
    w.resources,
    state.lock!,
    w.deviceStateDir,
    w.device,
    inputs.length,
    state.now,
    combinedFloor(w, target),
  );
  let lines = inputs.map((input, i) => prepareLine(w, target, input, stamps[i]!));
  const results: Array<AppendResult | undefined> = lines.map(() => undefined);
  let done = 0;
  // A batch whose target keeps failing to stand is re-settled, never
  // retried without end: no input, however the store moves under it,
  // can spin this loop.
  let resettles = 0;
  try {
    while (done < lines.length) {
      const byShard = groupByShard(lines.filter((_, i) => results[i] === undefined));
      let moved = false;
      for (const group of byShard) {
        const first = group[0]!;
        const lock = shardLockTarget(w.deviceStateDir, first.partition, first.result.rel);
        makeFoldersForOwner(w.deviceStateDir, dirname(lock));
        let wrote: boolean;
        {
          wrote = state.lock!.withLock(lock, () => {
            if (!targetStands(w, target, first.partition)) return false;
            assertTargetIdentity(w, target, first.partition);
            for (const line of group) {
              if (line.blob === null) continue;
              writeBlob(partitionDir(target.root, line.partition), line.blob, {
                tempDir: join(w.deviceStateDir, STORE_TMP_DIR),
                processId: state.lock!.processId,
              });
            }
            appendLine(
              w,
              partitionDir(target.root, first.partition),
              first.result.path,
              Buffer.concat(group.map((line) => line.bytes)),
              () => {
                // Recorded once the lines are durable: a failure after the
                // flush, including the lock release, still names them.
                for (const line of group) results[lines.indexOf(line)] = line.result;
                done += group.length;
              },
            );
            return true;
          });
        }
        // A lock service that throws after its work is durable (its own
        // release failure, reported by the service) ends the batch like
        // any other failure after publication: the outer catch names
        // what landed. The production binding reports release failures
        // itself and returns the value, so appends then stand as written.
        if (!wrote) {
          moved = true;
          break;
        }
        state.onShardAppended?.(first.result.rel);
      }
      if (moved) {
        resettles += 1;
        if (resettles > MAX_RESETTLES) {
          throw new RelocatedStoreUnavailableError(target.root, {
            kind: "unavailable",
            to: target.root,
            found: "the store keeps moving while one batch is appended",
          });
        }
        const from = target.root;
        target = settleTarget(w);
        const left = lines.filter((_, i) => results[i] === undefined);
        const leftInputs = left.map((line) => inputs[lines.indexOf(line)]!);
        // A changed destination is admitted again for what is left; a
        // refusal there ends the batch with the landed results named.
        if (target.root !== from) admit(w, target, leftInputs);
        for (const input of leftInputs) {
          if (!target.held.has(input.partition)) {
            throw new PartitionUnavailableError(input.partition, target.root);
          }
        }
        const floor = combinedFloor(w, target);
        if (floor !== null && left.some((l) => compareHlc(stamps[lines.indexOf(l)]!, floor) <= 0)) {
          const again = reserveStamps(
            w.resources,
            state.lock!,
            w.deviceStateDir,
            w.device,
            left.length,
            state.now,
            floor,
          );
          stamps = stamps.map((stamp, i) => {
            const at = left.indexOf(lines[i]!);
            return at < 0 ? stamp : again[at]!;
          });
        }
        const fresh = left.map((line) =>
          prepareLine(w, target, inputs[lines.indexOf(line)]!, stamps[lines.indexOf(line)]!),
        );
        lines = lines.map((line) => {
          const at = left.indexOf(line);
          return at < 0 ? line : fresh[at]!;
        });
      }
    }
  } catch (err) {
    if (done > 0) throw withSnapshot(err, results);
    throw err;
  }
  return results as AppendResult[];
}
