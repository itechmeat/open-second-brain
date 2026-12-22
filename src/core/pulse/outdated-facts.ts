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
 * The process table is read by the caller (`readProcessFacts` of
 * `core/runtime/process-identity.ts`, which holds the proof above); this
 * module names what it read and withholds the user's name, over the home
 * folder and the account the caller passes.
 *
 * Which vault a server of an earlier release serves is not in the process
 * table, so its project is the repository's, and none inside a folder
 * associated with a vault (whose project depends on the vault).
 */

import { realpathSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";

import { findVaultPointer, MissingOperationError } from "../paths/index.ts";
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

/** The user this check runs as, whose name no field may carry. */
export interface PulseUser {
  /** The home folder, or "" when there is none. */
  readonly home: string;
  /** The account name; `null` when it could not be read, and the home folder's name still counts. */
  readonly account: string | null;
}

/** What the caller read of a proven server in the process table, before any name is given. */
export interface RawServerFacts {
  /** The program name of the server's parent. */
  readonly parentProgram: string | null;
  /** The path of the server's working folder. */
  readonly cwd: string | null;
  /** When its process started, an ISO instant. */
  readonly started: string | null;
}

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
 * The names that would name `user`, lower-cased: the account name and the
 * last part of the home folder.
 */
function userNames(user: PulseUser): ReadonlySet<string> {
  if (user.account === undefined) {
    throw new MissingOperationError("the pulse board requires the user's account from the caller");
  }
  const names = new Set<string>();
  const last = user.home === "" ? "" : basename(resolve(user.home));
  if (last !== "") names.add(last.toLowerCase());
  if (user.account !== null && user.account !== "") names.add(user.account.toLowerCase());
  return names;
}

/**
 * The display name of host `raw` (a client's handshake name or a program
 * name): a known host by its name, another as written when it is a short
 * plain word (letters, digits, space, `.`, `_`, `-`, starting with a
 * letter) that does not name `user`, `null` otherwise. Pure.
 */
export function serverHostName(raw: unknown, user: PulseUser): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim();
  // Only the table's own names: `constructor` or `__proto__` is no host.
  const key = name.toLowerCase();
  if (Object.hasOwn(HOST_NAMES, key)) return HOST_NAMES[key] ?? null;
  if (name.length > HOST_MAX || !/^[A-Za-z][A-Za-z0-9 ._-]*$/.test(name)) return null;
  if (userNames(user).has(name.toLowerCase())) return null;
  return name;
}

/**
 * The last part of folder `dir`, `~` for the home folder of `user`; `null`
 * for none and for a folder named as `user`. Pure but for the real paths.
 */
export function serverFolderName(dir: string | null, user: PulseUser): string | null {
  if (dir === null || dir.trim() === "") return null;
  const at = realFolder(dir);
  if (user.home !== "" && at === realFolder(user.home)) return "~";
  const name = basename(at);
  if (name === "" || userNames(user).has(name.toLowerCase())) return null;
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
  home: string,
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

/** What `read` gives, `null` when it cannot be read. */
function attempt<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

/**
 * The facts of an old mark's server from what the caller read of its
 * process (`null`: nothing is known), named by the rules above: the host by
 * the parent's program, the folder by its last part, the project by the
 * repository, and nothing that names `user`.
 */
export function namedServerFacts(raw: RawServerFacts | null, user: PulseUser): OutdatedServerFacts {
  if (raw === null) return NO_SERVER_FACTS;
  return {
    host: serverHostName(raw.parentProgram, user),
    project: projectWithoutVault(raw.cwd, user.home),
    folder: serverFolderName(raw.cwd, user),
    started: raw.started,
  };
}
