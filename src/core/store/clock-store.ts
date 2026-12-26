/**
 * The local hybrid logical clock of one device, persisted in the
 * device-local state directory so it survives restarts (design D3).
 *
 * Without persistence a process that starts while the wall clock is behind
 * the last stamp it issued (a clock step, a suspended VM) would issue
 * stamps that order before its own earlier records. Every tick is a read,
 * a rule from `hlc.ts` and an atomic write, under a device-local lock so
 * concurrent processes on one device never issue the same stamp; an
 * observation is the same, with the write only when the observed stamp
 * raises the saved clock.
 *
 * The file is `<device-state-dir>/clock/<device>.json`, holding
 * `{ "hlc": "<physical_ms>.<counter>" }`. Only a missing file starts from
 * zero. A file whose content is no clock is refused by name
 * (`StoreClockDamagedError`) and keeps its bytes: starting it from zero
 * would stamp by the wall clock alone, and with a wall clock behind the
 * last record a later write would order before an earlier one. The way out
 * is `o2b store clock restore` (`clock-restore.ts`). A file that exists but
 * cannot be read right now (EBUSY, EPERM, EACCES from an antivirus or
 * indexer handle on Windows) is an error for the same reason: the write
 * fails rather than the saved clock, and the remote stamps it absorbed,
 * being reset. An observation is made by a read, and a read is answered:
 * over a damaged file it saves nothing and says so once
 * ({@link observeClock}).
 *
 * Reading is receiving. Every shard read raises an in-process floor for
 * its store (`clock-floor.ts`, called by `reader.ts`), and the next tick
 * for that store takes the receive rule over the floor first.
 * So a write that replaces, removes or raises a record it (or anything
 * before it in the process) read orders after that record in every fold,
 * even when the record's device stamped it ahead of this machine's wall
 * clock. A stamp more than `HLC_MAX_DRIFT_MS` ahead is still ignored by
 * the receive rule.
 */

import { closeSync, fsyncSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { giveNewFile, makeFoldersForOwner } from "../fs/index.ts";
import { renameWithRetry } from "../fs-atomic.ts";
import { STORE_CLOCK_DIR } from "../store-engine/index.ts";
import {
  compareHlc,
  formatHlc,
  HLC_ZERO,
  maxHlc,
  readSavedClock,
  receiveHlc,
  receiveRaises,
  StoreClockDamagedError,
  unusableStamp,
  type Hlc,
} from "../store-engine/index.ts";
import { withLocalLock } from "./local-lock.ts";

/** Wall clock in milliseconds; injectable so tests can move time. */
export type WallClock = () => number;

const systemWallClock: WallClock = () => Date.now();

/** Path of the persisted clock of `device` under a device-local state directory. */
export function clockFilePath(deviceStateDir: string, device: string): string {
  return join(deviceStateDir, STORE_CLOCK_DIR, `${device}.json`);
}

/**
 * The persisted clock of `device`: the store engine's read, so both write
 * paths judge a clock file alike. `null` only when none was stored.
 */
export { readSavedClock as readClock };

/**
 * Replace the clock file with `text`: a temporary file, written and
 * flushed to disk, then renamed over the clock file. Runs under the clock
 * lock. The flush comes before the rename, so every file that is ever
 * renamed to the clock's name is already on disk: a directory entry made
 * durable later, by any process, points at a flushed file and never at an
 * empty or half-written one, which every later write would refuse.
 */
function replaceClock(path: string, text: string): void {
  const tmp = join(
    dirname(path),
    `.${basename(path)}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`,
  );
  try {
    const fd = openSync(tmp, "wx", 0o600);
    try {
      // For the owner of the state folder, whoever owns the folder of the clock.
      giveNewFile(fd, tmp, dirname(dirname(path)));
      writeFileSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameWithRetry(tmp, path);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
      // the write's or the rename's error is the answer
    }
    throw err;
  }
}

/**
 * Make the clock file's directory entry durable: the directory flush,
 * after the clock lock is released and before the update's value is
 * handed out. Ordering: the entry the update read or wrote was renamed
 * into place, a flushed file, before the release, and every rename after
 * it, by any process, is of a flushed file with a clock not behind it
 * (the clock only moves forward under the lock). The flush makes the
 * entry the directory holds now durable, so when it returns the durable
 * clock is not behind the value the update read or wrote, and no record
 * carrying a stamp from it is written before it returns: a crash can no
 * longer make a later tick reissue it or a lower one. On Windows there
 * is no directory flush; the rename is atomic there. Returns whether the
 * entry is durable (false when the flush failed).
 */
function persistClockEntry(path: string): boolean {
  if (process.platform === "win32") return true;
  try {
    const dfd = openSync(dirname(path), "r");
    try {
      fsyncSync(dfd);
    } finally {
      closeSync(dfd);
    }
    return true;
  } catch {
    // Best effort, as in `atomicWriteText`.
    return false;
  }
}

/**
 * The newest clock of each clock file whose directory entry this process
 * made durable ({@link persistClockEntry} after reading or writing that
 * clock). The clock only moves forward, so an entry read later that is
 * not ahead of it is durable already, and an observation that keeps
 * reading the same clock (a dream session's server) pays the directory
 * flush once, not on every read.
 */
const durableClocks = new Map<string, Hlc>();

/**
 * One clock step under the clock lock. The lock covers the read, the
 * rule, the write of the new file and its flush and rename; only the
 * directory flush runs after the release ({@link persistClockEntry}).
 * Every store append and every raising read on the device takes this
 * lock, so it is the most contended lock of a busy machine.
 *
 * The flush runs for the entry the step leaves, written or only read:
 * an observation that raises nothing may read an entry another process
 * renamed into place and has not flushed yet, and its value must not
 * be handed out (nor the observed stamp taken as covered) before that
 * entry is durable. It is skipped only for an entry this process has
 * already made durable ({@link durableClocks}).
 */
function update(
  deviceStateDir: string,
  device: string,
  step: (local: Hlc) => Hlc,
  keep: (local: Hlc) => boolean = () => true,
): Hlc {
  const path = clockFilePath(deviceStateDir, device);
  let entry: Hlc = HLC_ZERO;
  makeFoldersForOwner(deviceStateDir, dirname(path));
  const next = withLocalLock(path, () => {
    const local = readSavedClock(deviceStateDir, device) ?? HLC_ZERO;
    const out = step(local);
    entry = local;
    if (keep(local) && unusableStamp(out) === null) {
      replaceClock(path, `${JSON.stringify({ hlc: formatHlc(out) })}\n`);
      entry = out;
    }
    return out;
  });
  const durable = durableClocks.get(path);
  if (durable === undefined || compareHlc(entry, durable) > 0) {
    if (persistClockEntry(path)) durableClocks.set(path, entry);
  }
  return next;
}

/**
 * The damaged clock files this process has already spoken of. Read commands
 * read many shards, and a server lives for days: one line is enough.
 */
const toldDamaged = new Set<string>();

function tellDamagedOnce(path: string): void {
  if (toldDamaged.has(path)) return;
  toldDamaged.add(path);
  try {
    process.stderr.write(
      `Open Second Brain: the saved clock of this device is damaged (${path} does not read as a ` +
        "clock). Reading goes on; every write to the brain store is refused until " +
        "`o2b store clock restore` sets the clock again.\n",
    );
  } catch {
    // stderr closed: nothing left to tell
  }
}

/**
 * Whether the saved clock of `device` can stamp a write: `false` only for a
 * damaged file. For a read that would write on the way, and puts it off.
 */
export function savedClockReads(deviceStateDir: string, device: string): boolean {
  try {
    readSavedClock(deviceStateDir, device);
    return true;
  } catch (err) {
    if (err instanceof StoreClockDamagedError) return false;
    throw err;
  }
}

/**
 * Receive rule, persisted: raise the local clock after ingesting `remote`.
 * The file is written only when `remote` raises the saved clock
 * (`receiveRaises`): a stamp at or behind it is already ordered before
 * every later tick, and a reader that observes the same newest record on
 * every read (a dream session's server) then pays a lock and a read, not
 * an atomic write, per read.
 *
 * Over a damaged file nothing is saved, the file keeps its bytes and the
 * answer is `null`: the read that observes goes on. No order is lost by it,
 * since no write is stamped before the clock is restored from the records.
 */
export function observeClock(
  deviceStateDir: string,
  device: string,
  remote: Hlc,
  now: WallClock = systemWallClock,
): Hlc | null {
  let wall = 0;
  try {
    return update(
      deviceStateDir,
      device,
      (local) => {
        wall = now();
        return receiveHlc(local, remote, wall);
      },
      (local) => receiveRaises(local, remote, wall),
    );
  } catch (err) {
    if (!(err instanceof StoreClockDamagedError)) throw err;
    tellDamagedOnce(err.path);
    return null;
  }
}

/** What {@link raiseLostClock} did. */
export interface RaisedClock {
  /** The clock the file holds now. */
  readonly clock: Hlc;
  /** Where the bytes of the damaged file are kept, or `null` when there was none. */
  readonly kept: string | null;
}

/**
 * Set the clock of `device` to `floor`, or leave a higher one. The one
 * write that replaces a damaged clock file, for `clock-restore.ts`, which
 * derives the floor and has it checked here once more. The damaged bytes are copied beside the file first,
 * never moved: a stop in between leaves the refusal, not a missing clock.
 */
export function raiseLostClock(deviceStateDir: string, device: string, floor: Hlc): RaisedClock {
  const fault = unusableStamp(floor);
  if (fault !== null) throw new RangeError(`the clock was not set: ${fault}`);
  const path = clockFilePath(deviceStateDir, device);
  let kept: string | null = null;
  const clock = withLocalLock(path, () => {
    let local: Hlc | null = null;
    try {
      local = readSavedClock(deviceStateDir, device);
    } catch (err) {
      if (!(err instanceof StoreClockDamagedError)) throw err;
      kept = `${path}.damaged-${Date.now()}`;
      // Never given to the owner of the folder, nor open to them: the name can be a
      // link they made to a file only the administrator reaches, whatever its mode.
      writeFileSync(kept, readFileSync(path), { flag: "wx", mode: 0o600 });
    }
    const next = local === null ? floor : maxHlc(local, floor);
    replaceClock(path, `${JSON.stringify({ hlc: formatHlc(next) })}\n`);
    return next;
  });
  if (persistClockEntry(path)) durableClocks.set(path, clock);
  return { clock, kept };
}
