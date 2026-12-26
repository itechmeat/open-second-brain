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
import {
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

import { spendingSynchronousCommand } from "../../lock-wait-allowance.ts";
import { openPulse } from "../../pulse/index.ts";

/** The wake signal, loaded with this file: the listener and its callers are synchronous. */
export const { pokePulseWake, pulseStateFolder, pulseWakeHeld, pulseWakePath } =
  await openPulse().wake();

const IS_WINDOWS = process.platform === "win32";

/** The byte the channel's close writes to wake its own pending read. */
const WAKE_BYTE = Buffer.from([1]);

/** A channel the service listens on. */
export interface PulseWakeChannel {
  /**
   * Stop listening and remove the channel; with `keepChannel`, leave the
   * pipe in place: a service whose place another start took leaves the
   * channel that start listens on.
   */
  close(options?: { readonly keepChannel?: boolean }): void;
  /**
   * Remove the pipe this channel listened on, when the path still holds
   * that very pipe (after {@link close} with `keepChannel`, once the
   * caller knows under its lock that no other start took its place).
   * Nothing to remove on Windows, where the pipe ends with its server.
   */
  remove(): void;
}

/** Whether `path` is a named pipe now. */
function isPipe(path: string): boolean {
  try {
    return lstatSync(path).isFIFO();
  } catch {
    return false;
  }
}

/** How long `mkfifo` may take. */
const MAKE_PIPE_TIMEOUT_MS = 5_000;

/** Make the pipe at `path`, replacing whatever else is there; `false` when it cannot be made. */
function makePipe(path: string): boolean {
  if (isPipe(path)) return true;
  try {
    rmSync(path, { force: true });
    const made = spendingSynchronousCommand(MAKE_PIPE_TIMEOUT_MS, (timeout) =>
      spawnSync("mkfifo", ["-m", "600", path], { stdio: "ignore", timeout }),
    );
    return made.status === 0 && isPipe(path);
  } catch {
    return false;
  }
}

/** The POSIX channel: a pipe read by a stream; `null` when the pipe cannot be made or opened. */
function listenPipe(deviceStateDir: string, onWake: () => void): PulseWakeChannel | null {
  const path = pulseWakePath(deviceStateDir);
  try {
    mkdirSync(pulseStateFolder(deviceStateDir), { recursive: true });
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
  // The pipe this channel opened, so a removal never takes another one made at the path since.
  let identity: string | null = null;
  try {
    const st = fstatSync(fd);
    identity = `${st.dev}:${st.ino}`;
  } catch {
    // unknown: the channel is then never removed by `remove`
  }
  const removeOwn = (): void => {
    try {
      const st = lstatSync(path);
      if (identity !== null && st.isFIFO() && `${st.dev}:${st.ino}` === identity) {
        rmSync(path, { force: true });
      }
    } catch {
      // gone already, or the next start replaces it
    }
  };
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
      removeOwn();
    },
    remove: removeOwn,
  };
}

/**
 * A pipe server listening at `path` (the Windows channel). Its listen
 * ends after this returns: a listen that fails then (the name is served
 * by another process, access is refused), or a server that stops serving
 * while the channel is open, calls `onLost` once, so the caller knows no
 * channel proves it and no local write wakes it.
 */
export function listenWakeServer(
  path: string,
  onWake: () => void,
  onLost: () => void,
): PulseWakeChannel | null {
  let open = true;
  let lost = false;
  const lose = (): void => {
    if (!open || lost) return;
    lost = true;
    onLost();
  };
  let server: Server;
  try {
    server = createServer((socket) => {
      socket.on("data", () => {
        if (open) onWake();
      });
      socket.on("error", () => socket.destroy());
    });
    server.on("error", lose);
    server.on("close", lose);
    server.listen(path);
  } catch {
    return null;
  }
  return {
    close() {
      if (!open) return;
      open = false;
      server.close();
    },
    remove() {
      // The pipe of the system's namespace ends with its server.
    },
  };
}

/** The Windows channel: a pipe server of the system's pipe namespace. */
function listenWindowsPipe(
  deviceStateDir: string,
  onWake: () => void,
  onLost: () => void,
): PulseWakeChannel | null {
  return listenWakeServer(pulseWakePath(deviceStateDir), onWake, onLost);
}

/**
 * Listen on the wake channel of the board whose device-local state is
 * `deviceStateDir`, calling `onWake` for every byte; `null` when no
 * channel can be made (the service then keeps its interval alone). On
 * Windows the pipe server's listen ends after this returns: `onLost` is
 * called once when it fails then, or when the server stops serving while
 * the channel is open (the POSIX pipe is made and opened before this
 * returns, and never calls it).
 */
export function listenPulseWake(
  deviceStateDir: string,
  onWake: () => void,
  onLost: () => void = () => undefined,
): PulseWakeChannel | null {
  return IS_WINDOWS
    ? listenWindowsPipe(deviceStateDir, onWake, onLost)
    : listenPipe(deviceStateDir, onWake);
}
