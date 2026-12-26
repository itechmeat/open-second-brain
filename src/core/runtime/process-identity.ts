/**
 * The start identity of a process: a string that names one process for its
 * whole life and changes when its pid is reused by another. The migration
 * gate records its holder's identity (`quiesce.ts`), so a gate left by a
 * crashed run whose pid now belongs to an unrelated process counts as
 * stale instead of blocking every gate-taking run until that process
 * exits.
 *
 *  - Linux: the boot id and the start time in clock ticks since boot from
 *    `/proc/<pid>/stat`, exact and independent of the wall clock.
 *  - Windows: the process creation time as a file time, asked of the system
 *    library ({@link windowsLook}), and of PowerShell in a runtime that
 *    cannot reach the library. Both give the same number: the file time the
 *    system keeps, in steps of 100 ns since 1601 in UTC, without rounding,
 *    so an identity recorded by one is compared with one read by the other.
 *  - Other systems (macOS, the BSDs): the start time `ps` prints, with a
 *    fixed locale and time zone so the text never varies.
 *
 * The identity is null when it cannot be read (the process is gone, the
 * tool is missing, access is denied); callers treat that as "cannot tell"
 * and never as proof either way. Only comparisons on one machine matter:
 * the gate file is device-local and never syncs.
 *
 * This is the look at a running process, host code. The rule that judges a
 * recorded holder from two identities lies in storage
 * (`core/store/holder-liveness.ts`), which takes this reader as an explicit
 * probe; the signal probe alone lies in `process-alive.ts` beside this file.
 *
 * Beside it lie the raw facts of a proven process of this user
 * ({@link readProcessFacts}) and the account name. Whoever shows them names
 * them and withholds what names the user.
 */

import { spawnSync } from "node:child_process";
import { closeSync, openSync, readFileSync, readlinkSync, readSync, statSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { basename } from "node:path";

import { commandWaitCut, waitingForCommand } from "./connection-context.ts";
import { processAlive } from "./process-alive.ts";

/** How long one external query (`ps`, PowerShell where Windows cannot be asked directly) may take. */
const QUERY_TIMEOUT_MS = 15_000;

/** Index of `starttime` (field 22) among the fields after the command name. */
const STAT_STARTTIME_INDEX = 19;

function linuxIdentity(pid: number): string | null {
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  // The command name sits in parentheses and may hold spaces or ")".
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  const ticks = fields[STAT_STARTTIME_INDEX];
  if (ticks === undefined || !/^\d+$/.test(ticks)) return null;
  let boot = "";
  try {
    boot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
  } catch {
    // Some containers hide it; the ticks alone still tell processes apart.
  }
  return `linux:${boot}:${ticks}`;
}

function query(
  command: string,
  args: ReadonlyArray<string>,
  env?: NodeJS.ProcessEnv,
  timeoutMs: number = QUERY_TIMEOUT_MS,
): string {
  const out = waitingForCommand(timeoutMs, (timeout) =>
    spawnSync(command, args, {
      encoding: "utf8",
      timeout,
      windowsHide: true,
      env: env ?? process.env,
    }),
  );
  return out.status === 0 && typeof out.stdout === "string" ? out.stdout.trim() : "";
}

/** The calls of the Windows system library that read a process's times. */
interface ProcessTimes {
  /** The creation time of process `pid`; `null` when it has ended or this user may not look. */
  readonly startOf: (pid: number) => bigint | null;
}

/** Of a handle: read the times and the exit code, and nothing else of the process. */
const QUERY_LIMITED_INFORMATION = 0x1000;
/** The exit code of a process that has none yet. */
const STILL_ACTIVE = 259;

let processTimes: ProcessTimes | null | undefined;

/**
 * The system library of Windows, loaded once; `null` where it cannot be
 * reached. The interface to it is taken from the runtime by name and not
 * imported: Node, which runs the OpenClaw bundle, has none and answers
 * with nothing, as a Bun without `process.getBuiltinModule` does.
 */
function openProcessTimes(): ProcessTimes | null {
  const { getBuiltinModule } = process as {
    readonly getBuiltinModule?: (name: string) => unknown;
  };
  const ffi = getBuiltinModule?.("bun:ffi") as typeof import("bun:ffi") | undefined;
  if (ffi === undefined) return null;
  const { ptr: pointer, u32, i32, i64_fast: handle } = ffi.FFIType;
  const kernel = ffi.dlopen("kernel32.dll", {
    OpenProcess: { args: [u32, i32, u32], returns: handle },
    GetExitCodeProcess: { args: [handle, pointer], returns: i32 },
    GetProcessTimes: { args: [handle, pointer, pointer, pointer, pointer], returns: i32 },
    CloseHandle: { args: [handle], returns: i32 },
  }).symbols;
  return {
    startOf: (pid) => {
      const opened = kernel.OpenProcess(QUERY_LIMITED_INFORMATION, 0, pid);
      if (Number(opened) === 0) return null;
      try {
        const exitCode = new Uint32Array(1);
        // Creation, exit, time in the kernel and in the program: only the first is used.
        const times = new BigUint64Array(4);
        const running =
          kernel.GetExitCodeProcess(opened, ffi.ptr(exitCode)) !== 0 &&
          exitCode[0] === STILL_ACTIVE;
        if (!running) return null;
        const read = kernel.GetProcessTimes(
          opened,
          ffi.ptr(times, 0),
          ffi.ptr(times, 8),
          ffi.ptr(times, 16),
          ffi.ptr(times, 24),
        );
        return read === 0 ? null : times[0]!;
      } finally {
        kernel.CloseHandle(opened);
      }
    },
  };
}

/**
 * What the system library says of process `pid`; `undefined` where it
 * cannot be asked. It answers in microseconds, where a PowerShell takes half
 * a second and, in an environment without the variables it expects, as long
 * as it is let.
 *
 *  - A process that has ended while another one still holds a handle to it
 *    has no identity, as it is not alive to the signal probe either.
 *  - A reused pid has the creation time of the process that has it now.
 *  - A process this user may not open has none: its holder is unknown, and
 *    PowerShell, which opens it the same way, is not asked.
 *  - A Bun built for another processor and run under emulation reads the
 *    same times. Where its runtime has no such interface, PowerShell answers.
 */
function windowsLook(pid: number): string | null | undefined {
  if (processTimes === undefined) {
    try {
      processTimes = openProcessTimes();
    } catch {
      processTimes = null;
    }
  }
  if (processTimes === null) return undefined;
  const created = processTimes.startOf(pid);
  return created === null ? null : `win32:${created}`;
}

function windowsIdentity(pid: number, timeoutMs: number): string | null {
  const seen = windowsLook(pid);
  if (seen !== undefined) return seen;
  const out = query(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToFileTimeUtc()`,
    ],
    undefined,
    timeoutMs,
  );
  return /^\d+$/.test(out) ? `win32:${out}` : null;
}

function psIdentity(pid: number, timeoutMs: number): string | null {
  const out = query(
    // By its path on macOS: a caller with a poor PATH still gets an answer.
    process.platform === "darwin" ? "/bin/ps" : "ps",
    ["-o", "lstart=", "-p", String(pid)],
    {
      ...process.env,
      LC_ALL: "C",
      TZ: "UTC",
    },
    timeoutMs,
  );
  return out === "" ? null : `ps:${out.replace(/\s+/g, " ")}`;
}

let own: string | null | undefined;

/**
 * The start identity of process `pid`, or null when it cannot be read.
 * `timeoutMs` bounds one external query (PowerShell, ps; default 15 s):
 * a caller with a deadline of its own passes a shorter bound.
 */
export function processStartIdentity(
  pid: number,
  timeoutMs: number = QUERY_TIMEOUT_MS,
): string | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  // This process's identity never changes: read it once.
  if (pid === process.pid && own !== undefined) return own;
  let identity: string | null;
  try {
    if (process.platform === "linux") identity = linuxIdentity(pid);
    else if (process.platform === "win32") identity = windowsIdentity(pid, timeoutMs);
    else identity = psIdentity(pid, timeoutMs);
  } catch {
    identity = null;
  }
  // No answer within less than the limit is asked for again.
  if (pid === process.pid && (identity !== null || !commandWaitCut(timeoutMs))) {
    own = identity;
  }
  return identity;
}

/** The name of this machine, or `""` when it cannot be read. */
function hostName(): string {
  try {
    return hostname();
  } catch {
    return "";
  }
}

/** This process, and its looks at other ones, as an operation takes them from its caller. */
export function processFacts() {
  return {
    pid: process.pid,
    hostName,
    processAlive,
    processStartIdentity,
    releaseAtExit: (release: () => void): void => {
      process.once("exit", release);
    },
  };
}

/** The start of this process, an ISO instant. */
export function ownStartInstant(now: number = Date.now()): string {
  return new Date(now - Math.round(process.uptime() * 1000)).toISOString();
}

/** The clock ticks a second of `/proc` counts (`USER_HZ`, 100 on every Linux the product runs on). */
const USER_HZ = 100;

/** The fields after a `/proc/<pid>/stat` line's command name. */
function statFields(pid: number): string[] {
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  // The command name sits in parentheses and may hold spaces or ")".
  return stat.slice(stat.lastIndexOf(")") + 2).split(" ");
}

/** The boot time of this machine in seconds since the epoch, from `/proc/stat`. */
function bootSeconds(): number | null {
  const line = /^btime (\d+)$/m.exec(readFileSync("/proc/stat", "utf8"));
  return line === null ? null : Number(line[1]);
}

/** The longest first argument read: a path is no longer on Linux. */
const FIRST_ARGUMENT_MAX = 4096;

/**
 * The first argument in NUL-separated argument file `file` (a
 * `/proc/<pid>/cmdline`), read a byte at a time up to its NUL, so no byte
 * of a later argument (which may carry a secret) is ever read; `null` when
 * it is longer than a path can be. Throws when the file cannot be read.
 */
export function firstArgument(file: string): string | null {
  const fd = openSync(file, "r");
  try {
    const bytes = Buffer.alloc(FIRST_ARGUMENT_MAX);
    for (let at = 0; at < FIRST_ARGUMENT_MAX; at += 1) {
      if (readSync(fd, bytes, at, 1, null) === 0 || bytes[at] === 0) {
        return bytes.subarray(0, at).toString("utf8");
      }
    }
    return null;
  } finally {
    closeSync(fd);
  }
}

/** The program name process `pid` was started as: the last part of its first argument, else its command name. */
function programName(pid: number): string | null {
  try {
    const first = firstArgument(`/proc/${pid}/cmdline`) ?? "";
    const name = basename(first);
    if (name !== "") return name;
  } catch {
    // fall back to the command name
  }
  try {
    return readFileSync(`/proc/${pid}/comm`, "utf8").trim() || null;
  } catch {
    return null;
  }
}

function attempt<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

/** The user that owns process `pid`, from its `/proc` folder; `null` when it cannot be read. */
const ownerOf = (pid: number): number | null => attempt(() => statSync(`/proc/${pid}`).uid);

/** The start of process `pid` in clock ticks since boot, `null` when it cannot be read. */
function startTicks(pid: number): string | null {
  const ticks = attempt(() => statFields(pid))?.[19];
  return ticks !== undefined && /^\d+$/.test(ticks) ? ticks : null;
}

/**
 * The program name of the parent `parent` of a server started at
 * `serverTicks`, read only of a parent of the same user `uid` that started
 * no later than the server and is the same process after the read.
 */
function parentProgram(parent: number, serverTicks: string, uid: number): string | null {
  if (!Number.isInteger(parent) || parent <= 0 || ownerOf(parent) !== uid) return null;
  const before = startTicks(parent);
  if (before === null || BigInt(before) > BigInt(serverTicks)) return null;
  const name = programName(parent);
  return startTicks(parent) === before ? name : null;
}

/** The account name this process runs as, `null` when there is no account entry. */
export function ownAccount(): string | null {
  return attempt(() => userInfo().username);
}

/** What {@link readProcessFacts} may take besides the process: for a test. */
export interface ProcessFactsOptions {
  /** The system (default `process.platform`); only Linux is read. */
  readonly platform?: string;
  /** Reads the start identity of process `pid` (default {@link processStartIdentity}). */
  readonly identity?: (pid: number) => string | null;
  /** The user the process must belong to (default the user this check runs as). */
  readonly uid?: number;
}

/** What the process table holds of a proven process, before any name is given. */
export interface ProcessFacts {
  /** The program name of its parent. */
  readonly parentProgram: string | null;
  /** The path of its working folder. */
  readonly cwd: string | null;
  /** When it started, an ISO instant. */
  readonly started: string | null;
}

/**
 * What `/proc` holds of live process `pid` whose recorded start identity is
 * `recorded`, on Linux; `null` elsewhere and when the process is not proven
 * to be that one, of this user, before and after the reads. Each fact is
 * read on its own, so one that cannot be read leaves the others. Never
 * throws.
 */
export function readProcessFacts(
  pid: number,
  recorded: string,
  options: ProcessFactsOptions = {},
): ProcessFacts | null {
  if ((options.platform ?? process.platform) !== "linux") return null;
  const identity = options.identity ?? ((p: number) => processStartIdentity(p));
  const uid = options.uid ?? process.getuid?.();
  if (uid === undefined || recorded === "") return null;
  // The process that holds the id now must be the one the record names,
  if (attempt(() => identity(pid)) !== recorded) return null;
  // and this user's, before its folder is read.
  if (ownerOf(pid) !== uid) return null;
  const fields = attempt(() => statFields(pid));
  const ticks = fields?.[19];
  const serverTicks = ticks !== undefined && /^\d+$/.test(ticks) ? ticks : null;
  const program =
    fields === null || serverTicks === null
      ? null
      : parentProgram(Number(fields[1]), serverTicks, uid);
  const cwd = attempt(() => readlinkSync(`/proc/${pid}/cwd`));
  const boot = attempt(bootSeconds);
  const started =
    serverTicks !== null && boot !== null
      ? new Date((boot + Number(serverTicks) / USER_HZ) * 1000).toISOString()
      : null;
  // A process id reused while it was read describes another process: none of it is kept.
  return attempt(() => identity(pid)) === recorded
    ? { parentProgram: program, cwd, started }
    : null;
}
