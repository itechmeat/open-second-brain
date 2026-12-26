/**
 * The persisted hybrid logical clock of one device, as the engine
 * reserves it (FORMAT.md, "Clock rules"): read, rule and atomic replace
 * under the device-local lock of the clock file, the directory flush
 * after the release. Only a missing file starts from zero. A file that
 * exists but cannot be read propagates its error, and one that does not
 * read as a clock is refused by name: the saved clock is never reset. The
 * legacy `src/core/store/clock-store.ts` keeps the same file protocol for
 * its readers; both take the same lock.
 */

import { closeSync, fsyncSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { giveNewFile, makeFoldersForOwner } from "../fs/index.ts";
import { STORE_CLOCK_DIR } from "./layout.ts";
import { renameOver } from "./atomic.ts";
import { StoreClockDamagedError } from "./errors.ts";
import {
  compareHlc,
  formatHlc,
  HLC_ZERO,
  parseHlc,
  receiveHlc,
  sendHlc,
  unusableStamp,
  type Hlc,
} from "./hlc.ts";
import type { ResourceState } from "./resources.ts";
import type { StoreLockServices } from "./types.ts";

/** Path of the persisted clock of `device` under a device-local state directory. */
export function clockFilePath(deviceStateDir: string, device: string): string {
  return join(deviceStateDir, STORE_CLOCK_DIR, `${device}.json`);
}

/**
 * The persisted clock of `device`, or `null` when none was stored. Any
 * read error but a missing file propagates, and content that is no clock
 * throws {@link StoreClockDamagedError}; the file is left as it is.
 */
export function readSavedClock(deviceStateDir: string, device: string): Hlc | null {
  const path = clockFilePath(deviceStateDir, device);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  const clock = parseClock(text);
  if (clock === null) throw new StoreClockDamagedError(path);
  return clock;
}

/** The stamp a clock file's text holds, or `null` when it holds no valid one. */
function parseClock(text: string): Hlc | null {
  try {
    const parsed = JSON.parse(text) as { hlc?: unknown } | null;
    const clock = typeof parsed?.hlc === "string" ? parseHlc(parsed.hlc) : null;
    return clock !== null && unusableStamp(clock) === null ? clock : null;
  } catch {
    return null;
  }
}

/** Replace the clock file with `text` (temp file, flush, rename). Runs under the clock lock. */
function replaceClock(path: string, text: string, processId: number): void {
  const tmp = join(
    dirname(path),
    `.${basename(path)}.${processId}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`,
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
    renameOver(tmp, path);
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
 * The codes a filesystem answers a directory flush with when it cannot
 * flush a directory at all: nothing more durable is possible there, so
 * the flush stays best effort on it.
 */
const DIR_FLUSH_UNSUPPORTED = new Set(["EINVAL", "ENOTSUP", "EOPNOTSUPP"]);

/**
 * Make the clock file's directory entry durable (true on Windows). False
 * only on a filesystem that cannot flush a directory; any other failure
 * throws, so no line is published with a stamp whose clock may be lost.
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
  } catch (err) {
    if (DIR_FLUSH_UNSUPPORTED.has((err as NodeJS.ErrnoException).code ?? "")) return false;
    throw err;
  }
}

/**
 * Reserve `count` consecutive send stamps for `device`: with a `floor`
 * (the newest stamp this resource object read), the receive rule takes
 * it in first. The read of the saved clock, the rule and the persisted
 * replace run under the clock lock; the wall clock is read inside it.
 */
export function reserveStamps(
  state: ResourceState,
  lock: StoreLockServices,
  deviceStateDir: string,
  device: string,
  count: number,
  wallNow: () => number,
  floor: Hlc | null,
): Hlc[] {
  const out: Hlc[] = [];
  if (count <= 0) return out;
  const path = clockFilePath(deviceStateDir, device);
  let entry: Hlc = HLC_ZERO;
  makeFoldersForOwner(deviceStateDir, dirname(path));
  lock.withLock(path, () => {
    const local = readSavedClock(deviceStateDir, device) ?? HLC_ZERO;
    const wall = wallNow();
    let at = floor === null ? local : receiveHlc(local, floor, wall);
    for (let i = 0; i < count; i += 1) {
      at = sendHlc(at, wall);
      out.push(at);
    }
    // The last stamp is the highest: when it can be read back, all can.
    const fault = unusableStamp(at);
    if (fault !== null) throw new RangeError(`no record can be stamped: ${fault}`);
    replaceClock(path, `${JSON.stringify({ hlc: formatHlc(at) })}\n`, lock.processId);
    entry = at;
  });
  const durable = state.durableClocks.get(path);
  if (durable === undefined || compareHlc(entry, durable) > 0) {
    if (persistClockEntry(path)) state.durableClocks.set(path, entry);
  }
  return out;
}
