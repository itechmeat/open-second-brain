/**
 * The wake signal of the pulse board's watch service: the path of the
 * channel, the byte a board write pokes and the proof that a service holds
 * it open. The listener itself lives in `web-wake.ts`; the pulse writers
 * take these operations from this file, so their imports stay inside the
 * board.
 */

import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, writeSync } from "node:fs";
import { join } from "node:path";

import { PULSE_STATE_DIR, PULSE_WAKE_FILE } from "./constants.ts";

const IS_WINDOWS = process.platform === "win32";

/** The byte a poke writes. */
const WAKE_BYTE = Buffer.from([1]);

/** The board's own folder inside the device-local state `deviceStateDir`. */
export function pulseStateFolder(deviceStateDir: string): string {
  return join(deviceStateDir, PULSE_STATE_DIR);
}

/** The channel of the board whose device-local state is `deviceStateDir`. */
export function pulseWakePath(deviceStateDir: string): string {
  if (!IS_WINDOWS) return join(pulseStateFolder(deviceStateDir), PULSE_WAKE_FILE);
  const id = createHash("sha256").update(deviceStateDir, "utf8").digest("hex").slice(0, 24);
  return `\\\\.\\pipe\\open-second-brain-pulse-wake-${id}`;
}

/**
 * Wake the watch service of the board whose device-local state is
 * `deviceStateDir`, when one listens: one byte, no reply, nothing awaited.
 * Never throws.
 */
export function pokePulseWake(deviceStateDir: string): void {
  let fd: number | null = null;
  try {
    const path = pulseWakePath(deviceStateDir);
    if (IS_WINDOWS) {
      fd = openSync(path, "w");
    } else {
      fd = openSync(path, constants.O_WRONLY | constants.O_NONBLOCK);
      // Only a pipe takes the byte: a file left at the path is never written.
      if (!fstatSync(fd).isFIFO()) return;
    }
    writeSync(fd, WAKE_BYTE);
  } catch {
    // No service listens, the pipe is full or the path is gone: the interval catches the change.
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // already gone
      }
    }
  }
}

/**
 * Whether a watch service holds the wake channel of the board whose
 * device-local state is `deviceStateDir` open for reading now: the proof
 * that a service runs which costs no write (stage 0 of the resident
 * process work), for a reader that cannot read the start identity of the
 * process the state file names. Only the running service opens the
 * channel for reading, and holds it for its whole life.
 *
 * On Linux and macOS a pipe opened for writing without blocking opens only
 * while it has a reader (`ENXIO` otherwise); nothing is written, and the
 * reader sees no byte. On Windows the pipe of the system's namespace
 * exists only while its server listens: a client opens it (a busy pipe,
 * `EBUSY`, exists too) and closes it again without a byte. Never throws.
 */
export function pulseWakeHeld(deviceStateDir: string): boolean {
  let fd: number | null = null;
  try {
    const path = pulseWakePath(deviceStateDir);
    if (IS_WINDOWS) {
      fd = openSync(path, "w");
      return true;
    }
    fd = openSync(path, constants.O_WRONLY | constants.O_NONBLOCK);
    return fstatSync(fd).isFIFO();
  } catch (err) {
    return IS_WINDOWS && (err as NodeJS.ErrnoException | null)?.code === "EBUSY";
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // already gone
      }
    }
  }
}
