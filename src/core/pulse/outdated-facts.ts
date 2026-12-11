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
 * Privacy: a folder is named by its last part only, and the home folder
 * itself as `~`, never a path of the machine (its last part is the user's
 * name). No command line, no environment and no session id is read or
 * shown; the only argument read is the program name the parent was
 * started as. A host is a short display name.
 */

import { readFileSync, readlinkSync } from "node:fs";
import { homedir } from "node:os";
import { basename, resolve } from "node:path";

import { pulseProjectOf } from "./identity.ts";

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

/**
 * The display name of host `raw` (a client's handshake name or a program
 * name): a known host by its name, another as written when it is a short
 * plain word (letters, digits, space, `.`, `_`, `-`, starting with a
 * letter), `null` otherwise. Pure.
 */
export function serverHostName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim();
  const known = HOST_NAMES[name.toLowerCase()];
  if (known !== undefined) return known;
  if (name.length > HOST_MAX || !/^[A-Za-z][A-Za-z0-9 ._-]*$/.test(name)) return null;
  return name;
}

/** The last part of folder `dir`, `~` for the home folder `home`; `null` for none. Pure. */
export function serverFolderName(dir: string | null, home: string = homedir()): string | null {
  if (dir === null || dir.trim() === "") return null;
  const at = resolve(dir);
  if (home !== "" && at === resolve(home)) return "~";
  const name = basename(at);
  return name === "" ? null : name;
}

/** The project of folder `dir` serving `vault` as the board names it, `null` outside projects. */
export function serverProjectName(dir: string | null, vault: string | null): string | null {
  try {
    const project = pulseProjectOf(dir, vault);
    return project === null || project === "outside" ? null : project.name;
  } catch {
    return null;
  }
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

/** The program name process `pid` was started as: the last part of its first argument, else its command name. */
function programName(pid: number): string | null {
  try {
    const first = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0")[0] ?? "";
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

/**
 * What `/proc` tells of live process `pid`, on Linux; {@link NO_SERVER_FACTS}
 * elsewhere or when nothing can be read. Each fact is read on its own, so
 * one that cannot be read leaves the others. Never throws.
 */
export function processServerFacts(
  pid: number,
  platform: string = process.platform,
): OutdatedServerFacts {
  if (platform !== "linux") return NO_SERVER_FACTS;
  const fields = attempt(() => statFields(pid));
  const parent = fields === null ? null : Number(fields[1]);
  const host =
    parent !== null && Number.isInteger(parent) && parent > 0
      ? serverHostName(programName(parent))
      : null;
  const cwd = attempt(() => readlinkSync(`/proc/${pid}/cwd`));
  const ticks = fields === null ? null : fields[19];
  const boot = attempt(bootSeconds);
  const started =
    ticks !== undefined && ticks !== null && /^\d+$/.test(ticks) && boot !== null
      ? new Date((boot + Number(ticks) / USER_HZ) * 1000).toISOString()
      : null;
  return {
    host,
    project: serverProjectName(cwd, null),
    folder: serverFolderName(cwd),
    started,
  };
}
