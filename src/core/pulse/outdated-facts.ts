/**
 * What the pulse page names of each outdated server of this machine, so
 * the owner can tell which session to restart: the host that runs it, the
 * project and the working folder it serves, and since when it runs.
 *
 * A server records these facts in its mark when it is refused
 * (`src/mcp/stale-server.ts`); a mark of an earlier release holds none of
 * them, so for a live server whose mark lacks them the facts are read from
 * the process table, on Linux only, where `/proc` answers without a
 * process start: the parent program's name, the working folder and the
 * start time. On other systems such a server is shown with what its mark
 * holds.
 *
 * The process table is read only of the server that wrote the mark: a
 * process id is reused once its process ends, so the process that holds it
 * now is described only when its start identity is the one the mark
 * recorded (a mark with none recorded cannot prove it and is never
 * described from the table), when it belongs to the user this check runs
 * as (checked before its working folder is read), and when its start
 * identity is still the recorded one after the reads; any doubt leaves
 * every fact unknown.
 *
 * Privacy: a folder is named by its last part only, and the home folder
 * itself as `~`, never a path of the machine (its last part is the user's
 * name). For the same reason no field names the user: a project whose
 * folder is the home folder (a repository or an association there) is no
 * project, and a folder or host named as the user is unknown; a project
 * the user named after themself elsewhere is their own choice and stays.
 * The working folder's path is read to name it and its project, and is
 * never kept. No environment and no session id is read; of the parent's
 * command line only its first argument is read, up to its NUL, for the
 * program name. A host is a short display name.
 *
 * Which vault a server of an earlier release serves is not in the process
 * table, so its project is the repository's, and none inside a folder
 * associated with a vault (whose project depends on the vault).
 */

import {
  closeSync,
  openSync,
  readFileSync,
  readlinkSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { homedir, userInfo } from "node:os";
import { basename, dirname, resolve } from "node:path";

import { findVaultPointer } from "../brain/portability/pointer.ts";
import { processStartIdentity } from "../store-migration/process-identity.ts";
import { pulseProjectAt } from "./identity.ts";

/** What the page names of one outdated server besides its versions. */
export interface OutdatedServerFacts {
  /** The host that runs the server ("Claude Code", "Codex"), `null` when unknown. */
  readonly host: string | null;
  /** The project of its working folder as the board names projects, `null` when none. */
  readonly project: string | null;
  /** The last part of its working folder, `~` for the home folder, `null` when unknown. */
  readonly folder: string | null;
  /** When its process started, an ISO instant, `null` when unknown. */
  readonly started: string | null;
}

/** No fact known. */
export const NO_SERVER_FACTS: OutdatedServerFacts = Object.freeze({
  host: null,
  project: null,
  folder: null,
  started: null,
});

/** The longest host name kept. */
const HOST_MAX = 40;

/**
 * The display names of the hosts the product knows, by the name a client
 * gives in its handshake or the program name its process was started as.
 */
const HOST_NAMES: Readonly<Record<string, string>> = Object.freeze({
  "claude-code": "Claude Code",
  claude: "Claude Code",
  codex: "Codex",
  "codex-mcp-client": "Codex",
  "copilot-cli": "Copilot CLI",
  cursor: "Cursor",
  "gemini-cli": "Gemini CLI",
  gemini: "Gemini CLI",
  grok: "Grok",
  hermes: "Hermes",
  kiro: "Kiro",
  openclaw: "OpenClaw",
  opencode: "OpenCode",
});

/** The real path of folder `dir`, or its resolved path when it cannot be resolved. */
function realFolder(dir: string): string {
  try {
    return realpathSync.native(dir);
  } catch {
    return resolve(dir);
  }
}

/**
 * The names that would name the user, lower-cased: the account name and
 * the last part of the home folder `home`. Never throws.
 */
function userNames(home: string): ReadonlySet<string> {
  const names = new Set<string>();
  const last = home === "" ? "" : basename(resolve(home));
  if (last !== "") names.add(last.toLowerCase());
  try {
    const account = userInfo().username;
    if (account !== "") names.add(account.toLowerCase());
  } catch {
    // no account entry: the home folder's name still counts
  }
  return names;
}

/**
 * The display name of host `raw` (a client's handshake name or a program
 * name): a known host by its name, another as written when it is a short
 * plain word (letters, digits, space, `.`, `_`, `-`, starting with a
 * letter) that does not name the user of home folder `home`, `null`
 * otherwise. Pure but for the account name.
 */
export function serverHostName(raw: unknown, home: string = homedir()): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim();
  // Only the table's own names: `constructor` or `__proto__` is no host.
  const key = name.toLowerCase();
  if (Object.hasOwn(HOST_NAMES, key)) return HOST_NAMES[key] ?? null;
  if (name.length > HOST_MAX || !/^[A-Za-z][A-Za-z0-9 ._-]*$/.test(name)) return null;
  if (userNames(home).has(name.toLowerCase())) return null;
  return name;
}

/**
 * The last part of folder `dir`, `~` for the home folder `home`; `null`
 * for none and for a folder named as the user of `home`. Pure but for the
 * real paths and the account name.
 */
export function serverFolderName(dir: string | null, home: string = homedir()): string | null {
  if (dir === null || dir.trim() === "") return null;
  const at = realFolder(dir);
  if (home !== "" && at === realFolder(home)) return "~";
  const name = basename(at);
  if (name === "" || userNames(home).has(name.toLowerCase())) return null;
  return name;
}

/**
 * The project of folder `dir` serving `vault` as the board names it;
 * `null` outside projects and for a project whose folder is the home
 * folder `home`, whose name is the user's.
 */
export function serverProjectName(
  dir: string | null,
  vault: string | null,
  home: string = homedir(),
): string | null {
  try {
    const place = pulseProjectAt(dir, vault);
    if (place === null || place.project === "outside") return null;
    if (home !== "" && place.root !== null && realFolder(place.root) === realFolder(home)) {
      return null;
    }
    return place.project.name;
  } catch {
    return null;
  }
}

/**
 * Whether real folder `dir` lies in a folder associated with a vault (a
 * `.o2b-vault.json` that names one, up the tree). The project such a
 * folder belongs to depends on the vault its server serves, which the
 * process table does not tell.
 */
function inAssociatedFolder(dir: string): boolean {
  let probe = findVaultPointer(dir);
  while (probe !== null) {
    if (probe.pointer !== null) return true;
    const parent = dirname(probe.dir);
    if (parent === probe.dir) return false;
    probe = findVaultPointer(parent);
  }
  return false;
}

/**
 * The project of server folder `dir` when the vault the server serves is
 * unknown: the repository's, and none inside an associated folder, which
 * names its project only for the vault it is associated with.
 */
function projectWithoutVault(dir: string | null, home: string): string | null {
  if (dir === null || attempt(() => inAssociatedFolder(realFolder(dir))) !== false) return null;
  return serverProjectName(dir, null, home);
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
 * The host of server `pid` whose parent is `parent`: the parent's program
 * name, read only of a parent of the same user `uid` that started no later
 * than the server and is the same process after the read.
 */
function parentHost(parent: number, serverTicks: string, uid: number, home: string): string | null {
  if (!Number.isInteger(parent) || parent <= 0 || ownerOf(parent) !== uid) return null;
  const before = startTicks(parent);
  if (before === null || BigInt(before) > BigInt(serverTicks)) return null;
  const name = programName(parent);
  return startTicks(parent) === before ? serverHostName(name, home) : null;
}

/** What {@link processServerFacts} may take besides the process: for a test. */
export interface ProcessFactsOptions {
  /** The system (default `process.platform`); only Linux is read. */
  readonly platform?: string;
  /** Reads the start identity of process `pid` (default `processStartIdentity`). */
  readonly identity?: (pid: number) => string | null;
  /** The user the process must belong to (default the user this check runs as). */
  readonly uid?: number;
  /** The home folder (default `homedir()`). */
  readonly home?: string;
}

/**
 * What `/proc` tells of live server `pid` whose mark recorded the start
 * identity `recorded`, on Linux; {@link NO_SERVER_FACTS} elsewhere, when the
 * process is not proven to be that server of this user before and after
 * the reads (see the module docblock), or when nothing can be read. Each
 * fact is read on its own, so one that cannot be read leaves the others.
 * Never throws.
 */
export function processServerFacts(
  pid: number,
  recorded: string,
  options: ProcessFactsOptions = {},
): OutdatedServerFacts {
  if ((options.platform ?? process.platform) !== "linux") return NO_SERVER_FACTS;
  const identity = options.identity ?? ((p: number) => processStartIdentity(p));
  const uid = options.uid ?? process.getuid?.();
  const home = options.home ?? homedir();
  if (uid === undefined || recorded === "") return NO_SERVER_FACTS;
  // The process that holds the id now must be the server that wrote the mark,
  if (attempt(() => identity(pid)) !== recorded) return NO_SERVER_FACTS;
  // and this user's, before its folder is read.
  if (ownerOf(pid) !== uid) return NO_SERVER_FACTS;
  const fields = attempt(() => statFields(pid));
  const ticks = fields?.[19];
  const serverTicks = ticks !== undefined && /^\d+$/.test(ticks) ? ticks : null;
  const host =
    fields === null || serverTicks === null
      ? null
      : parentHost(Number(fields[1]), serverTicks, uid, home);
  const cwd = attempt(() => readlinkSync(`/proc/${pid}/cwd`));
  const boot = attempt(bootSeconds);
  const started =
    serverTicks !== null && boot !== null
      ? new Date((boot + Number(serverTicks) / USER_HZ) * 1000).toISOString()
      : null;
  const facts: OutdatedServerFacts = {
    host,
    project: projectWithoutVault(cwd, home),
    folder: serverFolderName(cwd, home),
    started,
  };
  // A process id reused while it was read describes another process: none of it is kept.
  return attempt(() => identity(pid)) === recorded ? facts : NO_SERVER_FACTS;
}
