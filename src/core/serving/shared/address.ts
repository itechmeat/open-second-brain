/**
 * The address a shared MCP process publishes: how it appears in the folder
 * of the sockets, moves aside at a hand-over and goes away at a stop.
 *
 * On Linux and macOS the listener makes the socket file itself, under a name
 * nobody else uses, and the file then moves into place; its number tells it
 * from one a later process put there. On Windows a pipe has no file and cannot
 * be renamed, so the process listens on a pipe with a random name and publishes
 * a small file with that name and a random word (`serverAddress` of
 * `../shared-socket.ts` reads it). Either file appears whole, and only once
 * somebody listens.
 *
 * A name is only given up while it still is this process's own.
 */

import { randomBytes } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { privateFolder, SOCKET_PATH_MAX_BYTES, wholeWindowsPath } from "../shared-socket.ts";

/**
 * This machine cannot give a process an address: the listener does not come
 * up, or its file does not get into place. Nobody could reach the process.
 */
export class SharedAddressError extends Error {}

/** The address of one shared process, for as long as it lives. */
export interface OwnAddress {
  /** What the listener binds. */
  readonly listensOn: string;
  /** The word a connection's first line must carry, `null` where none is needed. */
  readonly door: string | null;
  /** The path it is published under. */
  path(): string;
  /** Publish it, once the listener is up. Throws when that cannot be done. */
  publish(): void;
  /** Move it to `path`; `false`, with nothing changed, when it cannot be. */
  moveTo(path: string): boolean;
  /** Take it away; one that is gone or another process's stays as it is. */
  remove(): void;
}

function socketAddress(first: string): OwnAddress {
  // A closing listener removes whatever lies at the path it was bound under,
  // and by then the address may be the next process's. So it is bound under a
  // name of its own, which is empty again once the file moved into place. The
  // name is shorter than a key's, so it fits wherever the address does.
  const bound = join(dirname(first), `${randomBytes(6).toString("hex")}.new`);
  let at = first;
  let number: number | null = null;
  const own = (): boolean => {
    try {
      return number !== null && lstatSync(at).ino === number;
    } catch {
      return false; // gone
    }
  };
  return {
    listensOn: bound,
    door: null,
    path: () => at,
    publish() {
      number = lstatSync(bound).ino;
      renameSync(bound, at);
    },
    moveTo(path) {
      if (Buffer.byteLength(path) > SOCKET_PATH_MAX_BYTES || !own()) return false;
      try {
        renameSync(at, path);
      } catch {
        return false;
      }
      at = path;
      return true;
    },
    remove() {
      if (own()) unlinkSync(at);
    },
  };
}

/** How often a use of the file is tried while a reader or a scanner has it open. */
const TRIES = 25;
const PAUSE_MS = 10;

/** Read or change a file that somebody may have open for a moment. */
function patiently<T>(use: () => T): T {
  for (let tried = 1; ; tried += 1) {
    try {
      return use();
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === "ENOENT" || tried === TRIES) throw error;
      Bun.sleepSync(PAUSE_MS);
    }
  }
}

function pipeAddress(first: string): OwnAddress {
  const listensOn = `\\\\.\\pipe\\o2b-${randomBytes(16).toString("hex")}`;
  const door = randomBytes(16).toString("hex");
  const text = `${listensOn}\n${door}\n`;
  let at = first;
  /** Throws when the file is there and stays closed to this process: then nobody knows whose it is. */
  const own = (): boolean => {
    try {
      return patiently(() => readFileSync(at, "utf8")) === text;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  };
  return {
    listensOn,
    door,
    path: () => at,
    publish() {
      const whole = `${at}.${process.pid}.tmp`;
      try {
        writeFileSync(whole, text, { mode: 0o600 });
        patiently(() => renameSync(whole, at));
      } catch (error) {
        try {
          rmSync(whole, { force: true });
        } catch {
          // held: `o2b update` removes it
        }
        throw error;
      }
    },
    moveTo(path) {
      try {
        if (!own()) return false;
        patiently(() => renameSync(at, path));
      } catch {
        return false;
      }
      at = path;
      return true;
    },
    remove() {
      if (own()) patiently(() => unlinkSync(at));
    },
  };
}

/** The address a process publishes under `path`, not published yet. */
export function ownAddress(path: string): OwnAddress {
  return process.platform === "win32" ? pipeAddress(path) : socketAddress(path);
}

/**
 * Make the folder of the addresses where it is missing, for this user alone:
 * `null`, or why the shared process cannot use the one that is there.
 */
export async function prepareFolder(dir: string): Promise<string | null> {
  if (process.platform === "win32") {
    // The forwarder looks nowhere then (`local_app_data` of o2b-forward-win.c).
    if (!wholeWindowsPath(dir)) {
      return `${dir} is no whole path: the environment names no folder of this user`;
    }
    const { loadWin32 } = await import("./win32.ts");
    const system = await loadWin32();
    if (system === null) return "the system library cannot be reached";
    return system.makeFolder(dir) ? system.folderProblem(dir) : `${dir} cannot be made`;
  }
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch (error) {
    return `${dir} cannot be made (${(error as NodeJS.ErrnoException).code ?? String(error)})`;
  }
  return privateFolder(dir) ? null : `${dir} is not a folder only this user can enter`;
}
