/**
 * The wake channel of the pulse board's watch service (design D13,
 * "Revision and live update"; spec `pulse-watch` "A local board write
 * wakes the service").
 *
 * A board write on this machine (the tool, the command, the session-end
 * hook) writes one byte to the channel after its records are appended;
 * the service, which listens beside its interval timer, runs one check
 * at once, so the page and the web page follow a local write without
 * waiting for the interval. A write that finds no channel writes nothing,
 * waits for nothing and fails nothing: the interval catches the change.
 *
 * On Linux and macOS the channel is a named pipe (a FIFO) in the board's
 * device-local folder, `pulse/wake`, mode 0600, made by the service at its
 * start and removed when it stops. A writer opens it for writing without
 * blocking: with no reader the open fails at once (`ENXIO`), with no file
 * it fails at once (`ENOENT`), and a full pipe refuses the byte at once;
 * a path that holds anything but a pipe is never written. A pipe and not
 * a socket file, because a board write is synchronous and a socket cannot
 * be written from this runtime without waiting for its connection. On
 * Windows the channel is a named pipe of the system's pipe namespace whose
 * name is derived from the device-local folder.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  createReadStream,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  rmSync,
  writeSync,
} from "node:fs";
import { createServer, type Server } from "node:net";
import { join } from "node:path";

import { PULSE_STATE_DIR, PULSE_WAKE_FILE } from "./constants.ts";

const IS_WINDOWS = process.platform === "win32";

/** The byte a poke writes. */
const WAKE_BYTE = Buffer.from([1]);

/** The channel of the board whose device-local state is `deviceStateDir`. */
export function pulseWakePath(deviceStateDir: string): string {
  if (!IS_WINDOWS) return join(deviceStateDir, PULSE_STATE_DIR, PULSE_WAKE_FILE);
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

/** A channel the service listens on. */
export interface PulseWakeChannel {
  /**
   * Stop listening and remove the channel; with `keepChannel`, leave the
   * pipe in place: a service whose place another start took leaves the
   * channel that start listens on.
   */
  close(options?: { readonly keepChannel?: boolean }): void;
}

/** Whether `path` is a named pipe now. */
function isPipe(path: string): boolean {
  try {
    return lstatSync(path).isFIFO();
  } catch {
    return false;
  }
}

/** Make the pipe at `path`, replacing whatever else is there; `false` when it cannot be made. */
function makePipe(path: string): boolean {
  if (isPipe(path)) return true;
  try {
    rmSync(path, { force: true });
    const made = spawnSync("mkfifo", ["-m", "600", path], { stdio: "ignore", timeout: 5000 });
    return made.status === 0 && isPipe(path);
  } catch {
    return false;
  }
}

/** The POSIX channel: a pipe read by a stream; `null` when the pipe cannot be made or opened. */
function listenPipe(deviceStateDir: string, onWake: () => void): PulseWakeChannel | null {
  const path = pulseWakePath(deviceStateDir);
  try {
    mkdirSync(join(deviceStateDir, PULSE_STATE_DIR), { recursive: true });
  } catch {
    return null;
  }
  if (!makePipe(path)) return null;
  let fd: number;
  try {
    // Read and write: the service's own write end keeps the pipe from
    // reading as ended between two writers, and lets it wake its own read
    // when it stops.
    fd = openSync(path, constants.O_RDWR);
  } catch {
    rmSync(path, { force: true });
    return null;
  }
  let open = true;
  const stream = createReadStream("", { fd, autoClose: true, highWaterMark: 64 });
  stream.on("data", () => {
    if (open) onWake();
  });
  stream.on("error", () => {
    // A read that fails leaves the interval to catch the changes.
  });
  return {
    close(options = {}) {
      if (!open) return;
      open = false;
      // The pending read is woken by a byte of the service's own, so the
      // stream closes its descriptor at once and holds no thread.
      try {
        writeSync(fd, WAKE_BYTE);
      } catch {
        // already closed
      }
      stream.destroy();
      if (options.keepChannel === true) return;
      try {
        if (isPipe(path)) rmSync(path, { force: true });
      } catch {
        // the next start replaces it
      }
    },
  };
}

/** The Windows channel: a pipe server of the system's pipe namespace. */
function listenWindowsPipe(deviceStateDir: string, onWake: () => void): PulseWakeChannel | null {
  let open = true;
  let server: Server;
  try {
    server = createServer((socket) => {
      socket.on("data", () => {
        if (open) onWake();
      });
      socket.on("error", () => socket.destroy());
    });
    server.on("error", () => {
      // A pipe that cannot be served leaves the interval to catch the changes.
    });
    server.listen(pulseWakePath(deviceStateDir));
  } catch {
    return null;
  }
  return {
    close() {
      if (!open) return;
      open = false;
      server.close();
    },
  };
}

/**
 * Listen on the wake channel of the board whose device-local state is
 * `deviceStateDir`, calling `onWake` for every byte; `null` when no
 * channel can be made (the service then keeps its interval alone).
 */
export function listenPulseWake(
  deviceStateDir: string,
  onWake: () => void,
): PulseWakeChannel | null {
  return IS_WINDOWS
    ? listenWindowsPipe(deviceStateDir, onWake)
    : listenPipe(deviceStateDir, onWake);
}
