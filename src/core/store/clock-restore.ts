/**
 * Set the saved clock of this device again when its file is damaged or
 * gone (`o2b store clock restore`).
 *
 * A clock file that does not read as a clock stops every write
 * (`StoreClockDamagedError`), because a stamp issued without it could
 * order before an earlier record. This is the way out. The new clock is no
 * lower than the wall clock, every record of this device on this machine
 * (the lost clock had issued those stamps, so no bound applies) and every
 * other record the receive rule admits (at most `HLC_MAX_DRIFT_MS` ahead of
 * the wall clock; a stamp of a broken clock is not taken over).
 *
 * What it cannot see: records in a partition this machine does not hold,
 * in a shard that was lost or on a quarantined line, and a stamp taken over
 * from a device whose record is no longer here. A shard that cannot be read
 * whole may hold a later stamp, so it is a refusal that names it, and
 * `force` goes on and names it as not counted.
 *
 * A clock that reads is left as it is. Nothing here writes to the store.
 */

import { closeSync, fstatSync, readSync } from "node:fs";

import {
  HLC_MAX_DRIFT_MS,
  maxHlc,
  parseHlc,
  StoreClockDamagedError,
  type Hlc,
} from "../store-engine/index.ts";
import { raiseLostClock, readClock, type WallClock } from "./clock-store.ts";
import { LEDGER_STREAM, STORE_STREAMS, type StorePartition } from "./constants.ts";
import { streamRefs } from "./digest-streams.ts";
import { replacedShards, scanShard, type Compaction, type ShardScan } from "./reader.ts";
import { openRegularFileForRead } from "./safe-fs.ts";
import { SEEN_SHARD_MISSING_REASON, trackSeenShards } from "./seen-shards.ts";
import { listShards } from "./shard-list.ts";
import { partitionDir } from "./store-paths.ts";

/** The last moment a date can hold (ms): no stamp past it was ever issued for a shard. */
const LAST_DATE_MS = 8.64e15;

/** A shard, or a stream folder, whose stamps the restore could not count. */
export interface UncountedShard {
  /** `<partition>/<shard>`, or `<partition>/<folder>` when the folder could not be listed. */
  readonly shard: string;
  readonly reason: string;
}

/** The restore changed nothing, because the store on this machine does not read whole. */
export class ClockRestoreIncompleteError extends Error {
  constructor(readonly shards: ReadonlyArray<UncountedShard>) {
    super(
      "the clock was not set, because a later record may be where this machine cannot read: " +
        `${shards.map((s) => `${s.shard} (${s.reason})`).join("; ")}. Repair or deliver what is ` +
        "named and run the command again, or add --force to set the clock without it",
    );
    this.name = "ClockRestoreIncompleteError";
  }
}

export interface ClockRestoreInput {
  readonly root: string;
  readonly deviceStateDir: string;
  readonly device: string;
  readonly partitions: ReadonlySet<StorePartition>;
  readonly force?: boolean;
  readonly now?: WallClock;
}

export interface ClockRestoreResult {
  /** `valid`: the saved clock reads and was left as it is; `restored`: it was set. */
  readonly status: "valid" | "restored";
  readonly clock: Hlc;
  /** Where the damaged bytes are kept; `null` when the file was missing or read. */
  readonly kept: string | null;
  /** What `force` went on without. */
  readonly uncounted: ReadonlyArray<UncountedShard>;
}

/** Set this device's clock again; see the file header for what it covers. */
export function restoreClock(input: ClockRestoreInput): ClockRestoreResult {
  const { deviceStateDir, device } = input;
  const saved = readableClock(deviceStateDir, device);
  if (saved !== null) return { status: "valid", clock: saved, kept: null, uncounted: [] };
  const wall = (input.now ?? (() => Date.now()))();
  let floor: Hlc = { physical: wall, counter: 0 };
  const uncounted: UncountedShard[] = [];
  for (const partition of input.partitions) {
    scanStamps(partitionDir(input.root, partition), partition, device, uncounted, (stamp, own) => {
      const bound = own ? LAST_DATE_MS : wall + HLC_MAX_DRIFT_MS;
      if (stamp.physical <= bound) floor = maxHlc(floor, stamp);
    });
  }
  if (uncounted.length > 0 && input.force !== true) {
    throw new ClockRestoreIncompleteError(uncounted);
  }
  const { clock, kept } = raiseLostClock(deviceStateDir, device, floor);
  return { status: "restored", clock, kept, uncounted };
}

/** The saved clock when it reads, `null` when it is damaged or missing; a read error propagates. */
function readableClock(deviceStateDir: string, device: string): Hlc | null {
  try {
    return readClock(deviceStateDir, device);
  } catch (err) {
    if (err instanceof StoreClockDamagedError) return null;
    throw err;
  }
}

/** Hand every stamp of a partition to `onStamp`, and name what was not read whole. */
function scanStamps(
  partitionRoot: string,
  partition: StorePartition,
  device: string,
  uncounted: UncountedShard[],
  onStamp: (stamp: Hlc, own: boolean) => void,
): void {
  const miss = (rel: string, reason: string): void => {
    uncounted.push({ shard: `${partition}/${rel}`, reason });
  };
  let refs: ReturnType<typeof streamRefs>;
  try {
    refs = streamRefs(partitionRoot);
  } catch (err) {
    miss(LEDGER_STREAM, `the folder cannot be listed: ${(err as Error).message}`);
    refs = STORE_STREAMS.filter((stream) => stream !== LEDGER_STREAM).map((stream) => ({ stream }));
  }
  const shards = refs.flatMap((ref) => {
    try {
      return listShards(partitionRoot, ref);
    } catch (err) {
      const folder = ref.ledger === undefined ? ref.stream : `${ref.stream}/${ref.ledger}`;
      miss(folder, `the folder cannot be listed: ${(err as Error).message}`);
      return [];
    }
  });
  const compactions: Compaction[] = [];
  for (const shard of shards) {
    const own = shard.device === device;
    try {
      const scan = scanShard(shard.path, { partitionRoot }, (r) => {
        const stamp = parseHlc(r.record.hlc);
        if (stamp !== null) onStamp(stamp, own);
      });
      const reason = unknownStamp(scan, shard.path, partitionRoot);
      if (reason !== null) miss(shard.rel, reason);
      compactions.push(...scan.compactions);
    } catch (err) {
      miss(shard.rel, `it cannot be read: ${(err as Error).message}`);
    }
  }
  const listed = shards.map((shard) => shard.rel);
  for (const rel of trackSeenShards(
    partitionRoot,
    { prefix: "" },
    listed,
    replacedShards(compactions),
  )) {
    miss(rel, SEEN_SHARD_MISSING_REASON);
  }
}

/**
 * Why a scan may have passed over the stamp of a finished record, or
 * `null`. A record that waits for its body is no reason: its stamp is in
 * the line. A last line without its newline is an append that never
 * finished; one with it was finished and is damaged.
 */
function unknownStamp(scan: ShardScan, path: string, partitionRoot: string): string | null {
  const bad = scan.diagnostics.find((d) => d.torn !== true && d.quarantined !== true);
  if (bad !== undefined) return `${bad.kind} at byte ${bad.offset}: ${bad.reason}`;
  if (scan.pendingTailBytes > 0 && endsWithNewline(path, partitionRoot)) {
    return `the last line, at byte ${scan.nextOffset}, does not read as a record`;
  }
  return null;
}

function endsWithNewline(path: string, partitionRoot: string): boolean {
  const fd = openRegularFileForRead(path, partitionRoot);
  if (fd === null) return false;
  try {
    const last = Buffer.alloc(1);
    const { size } = fstatSync(fd);
    return size > 0 && readSync(fd, last, 0, 1, size - 1) === 1 && last[0] === 0x0a;
  } finally {
    closeSync(fd);
  }
}
