/**
 * Set the saved clock of this device again when its file is damaged or
 * gone (`o2b store clock restore`).
 *
 * A clock file that does not read as a clock stops every write
 * (`StoreClockDamagedError`), because a stamp issued without it could
 * order before an earlier record. This is the way out. The new clock is no
 * lower than the wall clock, every record of this device on this machine
 * (the lost clock had issued those stamps, so no drift bound applies) and every
 * other record the receive rule admits (at most `HLC_MAX_DRIFT_MS` ahead of
 * the wall clock; a stamp of a broken clock is not taken over).
 *
 * What it cannot see: records in a partition this machine does not hold,
 * in a shard that was lost or on a quarantined line, and a stamp taken over
 * from a device whose record is no longer here. A shard that cannot be read
 * whole may hold a later stamp, so it is a refusal that names it, and
 * `force` goes on and names it as not counted. The same holds for a record
 * of this device whose stamp cannot be one it issued: the month of the
 * stamp is always the month its shard is named by. A record of another
 * device whose stamp is not taken over is named and is no refusal.
 *
 * One damaged line is understood: an older release went past the largest
 * counter a stamp can hold and wrote a line no reader accepts. Its
 * millisecond is known, so the clock goes past it, the line is named and
 * stays as it is.
 *
 * A clock that reads is left as it is. Nothing here writes to the store.
 */

import { closeSync, fstatSync, readSync } from "node:fs";
import { basename } from "node:path";

import {
  HLC_MAX_DRIFT_MS,
  maxHlc,
  parseHlc,
  StoreClockDamagedError,
  unusableStamp,
  verifyEnvelope,
  type Hlc,
} from "../store-engine/index.ts";
import { raiseLostClock, readClock, type WallClock } from "./clock-store.ts";
import { LEDGER_STREAM, STORE_STREAMS, type StorePartition } from "../store-engine/index.ts";
import { streamRefs } from "./digest-streams.ts";
import { replacedShards, scanShard } from "./reader.ts";
import type { Compaction, ShardScan } from "../store-engine/index.ts";
import { openRegularFileForRead } from "./safe-fs.ts";
import { SEEN_SHARD_MISSING_REASON, trackSeenShards } from "./seen-shards.ts";
import { listShards } from "./shard-list.ts";
import { partitionDir } from "../store-engine/index.ts";
import { shardMonth } from "./store-paths.ts";

/** A shard, or a stream folder, whose stamps the restore could not count. */
export interface UncountedShard {
  /** `<partition>/<shard>`, or `<partition>/<folder>` when the folder could not be listed. */
  readonly shard: string;
  readonly reason: string;
}

/** Records of other devices in one shard whose stamps were not taken over. */
export interface LeftOutRecords {
  readonly shard: string;
  readonly records: number;
  readonly reason: string;
}

/** The restore changed nothing, because the store on this machine does not tell the clock whole. */
export class ClockRestoreIncompleteError extends Error {
  constructor(readonly shards: ReadonlyArray<UncountedShard>) {
    super(
      "the clock was not set, because this device may have written or taken over a later stamp " +
        `than the ones that count: ${shards.map((s) => `${s.shard} (${s.reason})`).join("; ")}. Repair or ` +
        "deliver what is named and run the command again, or add --force to set the clock " +
        "without it",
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
  /** Records of other devices whose stamps were not taken over. */
  readonly leftOut: ReadonlyArray<LeftOutRecords>;
  /** Lines no reader accepts that the clock went past all the same. */
  readonly unreadable: ReadonlyArray<UncountedShard>;
  /** How far the clock was set ahead of the wall clock when that is past the drift bound, else 0. */
  readonly aheadMs: number;
}

/** What a scan of the store found, beside the stamps it handed on. */
interface Findings {
  readonly uncounted: UncountedShard[];
  readonly leftOut: LeftOutRecords[];
  readonly unreadable: UncountedShard[];
}

/** Set this device's clock again; see the file header for what it covers. */
export function restoreClock(input: ClockRestoreInput): ClockRestoreResult {
  const { deviceStateDir, device } = input;
  const found: Findings = { uncounted: [], leftOut: [], unreadable: [] };
  const saved = readableClock(deviceStateDir, device);
  if (saved !== null) return { status: "valid", clock: saved, kept: null, ...found, aheadMs: 0 };
  const wall = (input.now ?? (() => Date.now()))();
  let floor: Hlc = { physical: wall, counter: 0 };
  for (const partition of input.partitions) {
    scanStamps(partitionDir(input.root, partition), partition, device, wall, found, (stamp) => {
      floor = maxHlc(floor, stamp);
    });
  }
  if (found.uncounted.length > 0 && input.force !== true) {
    throw new ClockRestoreIncompleteError(found.uncounted);
  }
  const { clock, kept } = raiseLostClock(deviceStateDir, device, floor);
  const ahead = clock.physical - wall;
  return {
    status: "restored",
    clock,
    kept,
    ...found,
    aheadMs: ahead > HLC_MAX_DRIFT_MS ? ahead : 0,
  };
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

/** Hand every stamp of a partition that counts to `take`, and note in `found` what does not. */
function scanStamps(
  partitionRoot: string,
  partition: StorePartition,
  device: string,
  wall: number,
  found: Findings,
  take: (stamp: Hlc) => void,
): void {
  const miss = (rel: string, reason: string): void => {
    found.uncounted.push({ shard: `${partition}/${rel}`, reason });
  };
  /** The folders that could not be listed: their entry stands for every shard in them. */
  const unlisted: string[] = [];
  const missFolder = (folder: string, err: unknown): void => {
    unlisted.push(`${folder}/`);
    miss(folder, `the folder cannot be listed: ${(err as Error).message}`);
  };
  let refs: ReturnType<typeof streamRefs>;
  try {
    refs = streamRefs(partitionRoot);
  } catch (err) {
    missFolder(LEDGER_STREAM, err);
    refs = STORE_STREAMS.filter((stream) => stream !== LEDGER_STREAM).map((stream) => ({ stream }));
  }
  const shards = refs.flatMap((ref) => {
    try {
      return listShards(partitionRoot, ref);
    } catch (err) {
      missFolder(ref.ledger === undefined ? ref.stream : `${ref.stream}/${ref.ledger}`, err);
      return [];
    }
  });
  const compactions: Compaction[] = [];
  for (const shard of shards) {
    const own = shard.device === device;
    const name = `${partition}/${shard.rel}`;
    const named = basename(shard.rel).slice(0, "YYYY-MM".length);
    const elsewhere = { records: 0, months: new Set<string>() };
    let beyond = 0;
    const weigh = (stamp: Hlc): boolean => {
      const month = monthOf(stamp);
      if (month !== named) {
        elsewhere.records += 1;
        elsewhere.months.add(month);
        return false;
      }
      if (!own && stamp.physical > wall + HLC_MAX_DRIFT_MS) {
        beyond += 1;
        return false;
      }
      take(stamp);
      return true;
    };
    try {
      const scan = scanShard(shard.path, { partitionRoot }, (r) => {
        const stamp = parseHlc(r.record.hlc);
        if (stamp !== null) weigh(stamp);
      });
      let whole = true;
      for (const at of finishedFaults(scan, shard.path, partitionRoot)) {
        const past = pastLargestCounter(shard.path, partitionRoot, at.offset, shard.device);
        if (past === null) {
          if (whole) miss(shard.rel, at.reason);
          whole = false;
        } else if (weigh({ physical: past.physical, counter: 0 })) {
          take({ physical: past.physical + 1, counter: 0 });
          found.unreadable.push({
            shard: name,
            reason:
              `the line at byte ${at.offset} is stamped ${past.hlc}, past the largest counter, ` +
              "so no reader accepts it; the clock was set past it and the line stays as it is",
          });
        }
      }
      compactions.push(...scan.compactions);
    } catch (err) {
      miss(shard.rel, `it cannot be read: ${(err as Error).message}`);
    }
    if (elsewhere.records > 0) {
      const reason =
        `${counted(elsewhere.records)} stamped for ${[...elsewhere.months].join(", ")}, not for ${named} as ` +
        "the shard is, so the stamp is not one its device issued";
      if (own) miss(shard.rel, reason);
      else found.leftOut.push({ shard: name, records: elsewhere.records, reason });
    }
    if (beyond > 0) {
      found.leftOut.push({
        shard: name,
        records: beyond,
        reason:
          `${counted(beyond)} stamped more than a day ahead of this machine's date ` +
          `(${new Date(wall).toISOString().slice(0, 10)}), and no such stamp is taken over from ` +
          "another device; check the date, and if it is behind, correct it: the clock follows it",
      });
    }
  }
  const listed = shards.map((shard) => shard.rel);
  for (const rel of trackSeenShards(
    partitionRoot,
    { prefix: "" },
    listed,
    replacedShards(compactions),
  )) {
    if (!unlisted.some((folder) => rel.startsWith(folder))) miss(rel, SEEN_SHARD_MISSING_REASON);
  }
}

function counted(records: number): string {
  return records === 1 ? "1 record is" : `${records} records are`;
}

/** The month a stamp belongs to, or a word for one no shard is named by. */
function monthOf(stamp: Hlc): string {
  return unusableStamp(stamp) === null ? shardMonth(stamp.physical) : "a year past 9999";
}

/** A finished line whose stamp a scan did not hand on. */
interface LineFault {
  readonly offset: number;
  readonly reason: string;
}

/**
 * Where a scan may have passed over the stamp of a finished record. A
 * record that waits for its body is none: its stamp is in the line. A last
 * line without its newline is an append that never finished; one with it
 * was finished and is damaged.
 */
function finishedFaults(scan: ShardScan, path: string, partitionRoot: string): LineFault[] {
  const faults: LineFault[] = scan.diagnostics
    .filter((d) => d.torn !== true && d.quarantined !== true)
    .map((d) => ({ offset: d.offset, reason: `${d.kind} at byte ${d.offset}: ${d.reason}` }));
  if (scan.pendingTailBytes > 0 && endsWithNewline(path, partitionRoot)) {
    faults.push({
      offset: scan.nextOffset,
      reason: `the last line, at byte ${scan.nextOffset}, does not read as a record`,
    });
  }
  return faults;
}

/** A counter of more digits than a stamp takes: what an older release wrote after the largest one. */
const PAST_LARGEST_COUNTER = /^(0|[1-9]\d{0,15})\.[1-9]\d{10,15}$/;

/**
 * The stamp of the line at `offset` when its counter is past the largest
 * one and nothing else is wrong with the line, or `null`.
 */
function pastLargestCounter(
  path: string,
  partitionRoot: string,
  offset: number,
  device: string,
): { readonly hlc: string; readonly physical: number } | null {
  const text = lineAt(path, partitionRoot, offset);
  if (text === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const hlc = (value as { hlc?: unknown } | null)?.hlc;
  const match = typeof hlc === "string" ? PAST_LARGEST_COUNTER.exec(hlc) : null;
  if (match === null) return null;
  const check = verifyEnvelope({ ...(value as object), hlc: `${match[1]}.0` });
  if (!check.ok || check.record.device !== device) return null;
  return { hlc: hlc as string, physical: Number(match[1]) };
}

/** The most of one line that is read: far past the cap a writer keeps a line under. */
const LINE_READ_MAX_BYTES = 1024 * 1024;

/** The line that begins at `offset`, without its newline, or `null` when it has none in reach. */
function lineAt(path: string, partitionRoot: string, offset: number): string | null {
  const fd = openRegularFileForRead(path, partitionRoot);
  if (fd === null) return null;
  try {
    const size = Math.min(LINE_READ_MAX_BYTES, fstatSync(fd).size - offset);
    if (size <= 0) return null;
    const bytes = Buffer.alloc(size);
    const read = readSync(fd, bytes, 0, size, offset);
    const end = bytes.subarray(0, read).indexOf(0x0a);
    return end < 0 ? null : bytes.toString("utf8", 0, end);
  } finally {
    closeSync(fd);
  }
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
