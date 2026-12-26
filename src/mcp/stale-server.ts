/**
 * A long-lived `o2b mcp` server that outlived its install.
 *
 * An agent session keeps its MCP server for days. After an update the
 * server still runs the code it started with, and after the machine moved
 * its brain into the store the server still holds the layout it saw at
 * start: a server of an older release kept writing the legacy `Brain/log`
 * files on a switched machine and brought `Brain/` back into the vault.
 *
 * So before a write the server compares what it started with to what the
 * machine has now:
 *
 * - the version installed for its working folder: the `installed-version`
 *   verdict (`src/core/install/installed-version.ts`) for the code root and
 *   the working folder the server recorded at its start. In a Claude Code
 *   plugin cache it is taken from the host's checked install record, so a
 *   server is outdated when the entry that applies to its folder names
 *   another version folder (after an update or a rollback), when its own
 *   folder was replaced in place, or when its own folder is gone beside a
 *   version folder. For a checkout, a marketplace clone or a registry
 *   package the `package.json` at the root decides, as before. A server
 *   another host starts through the launcher runs from a cache folder and
 *   is judged by that cache;
 * - for a server that started on an unswitched machine whose vault held a
 *   legacy tree, whether the sticky switch marker names this machine's
 *   device now (`store-only.ts`).
 *
 * For a checkout, and only for a checkout (its origin kind,
 * `src/core/install/origin.ts`: an installed package of a registry, a
 * plugin cache and a runner cache are judged as before), it also remembers
 * at its start the paths under `src/` and `hooks/` listed in
 * `package-files.txt` at its code root, and a later look refuses the next
 * write when one of those paths is gone from the list: a relocation or a
 * pull moved the shipped files under the running code. Added paths, size
 * lines, order and paths outside `src/` and `hooks/` do not count; a list
 * that cannot be read counts as unchanged, and a read never reads the list.
 *
 * When either says so, it refuses the write and every later one, with a
 * plain message to restart the agent session. A refusal for a version ends
 * with the way the session can still reach the owner (change
 * stale-session-after-update, design D7.4): the shell bridge of the pulse
 * board, named by the full path of the installed version's own `o2b`
 * script in its `scripts` folder, taken from the verdict's folder and
 * never from what PATH leads to; on Windows no command line (the inline
 * JSON of the changes was never run through PowerShell or cmd.exe there),
 * but the restart and the documentation's section on this refusal; when
 * the script (`o2b.cmd` on Windows) is missing the sentence is left out. A server `o2b mcp` started
 * (`keepsMark`, never the short-lived server of `o2b tool-call`) keeps one
 * mark of the store it serves while it refuses for a version
 * (`src/core/pulse/outdated-marks.ts`, design D7.5), written at a refused
 * call whenever the mark is missing, so the pages count the servers that
 * cannot write the board. The sessions of a shared process keep that one
 * mark together: it names the session refused last. The look reads one record
 * of a few kilobytes, stats a few folders and reads the switch marker; it
 * runs on a write at most once a {@link STALE_SERVER_CHECK_MS}; a read
 * looks only at the day's dream check, which would start a worker that
 * writes. What cannot be read counts as unchanged: an `unknown` verdict
 * (no usable record or applying entry while the own folder is in place,
 * an own folder gone with no version folder, a root of another shape
 * under a plugin cache, an unreadable `package.json` of a checkout, a code
 * root that could not be found) is never a refusal, and the next look
 * comes a minute later.
 */

import { existsSync, lstatSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { installedVerdict, readSeenFile } from "../core/install/installed-version.ts";
import type { InstalledVerdict } from "../core/install/index.ts";
import { classifyOrigin, installOrigin } from "../core/install/origin.ts";
import {
  noteMissingPulseOperation,
  PULSE_HOST_FACTS,
} from "../core/maintenance/pulse-operations.ts";
import { openPulseStore } from "../core/pulse/handler.ts";
import { serverFolderName, serverProjectName } from "../core/pulse/outdated-facts.ts";
import {
  OUTDATED_MARK_FORMAT,
  outdatedServerMarkExists,
  writeOutdatedServerMark,
} from "../core/pulse/outdated-marks.ts";
import { ownAccount, processStartIdentity } from "../core/runtime/index.ts";
import { ownStartInstant } from "../core/runtime/index.ts";
import { hasLegacyTree, storeOnlyAnswer } from "../core/store/store-only.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../core/version.ts";
import { MCPError } from "./protocol.ts";
import { INVALID_PARAMS } from "../core/serving/index.ts";

/** The refusal token, named in the message and carried in `data`. */
export const STALE_SERVER_REFUSAL = "server_outdated";

/** A write looks at the install at most this often. */
export const STALE_SERVER_CHECK_MS = 60_000;

/** What the guard keeps of the `installed-version` verdict. */
export type ServerVerdict = Pick<InstalledVerdict, "state" | "installed" | "folder">;

/** The verdict for a code root that could not be found: never a refusal. */
const UNKNOWN_VERDICT: ServerVerdict = Object.freeze({
  state: "unknown",
  installed: null,
  folder: null,
});

/** The list of shipped paths at a code root, and the 1 MiB limit for reading it. */
const PACKAGE_FILES_NAME = "package-files.txt";
const PACKAGE_FILES_MAX_BYTES = 1024 * 1024;

/**
 * The two size-ceiling lines every complete `package-files.txt` declares
 * (`scripts/pack-manifest.ts`). A list missing either was truncated before
 * its header was complete and counts as unreadable.
 */
const PACKAGE_FILES_CEILING_LINES: readonly RegExp[] = Object.freeze([
  /^# Maximum packed size: \d+ bytes$/,
  /^# Maximum unpacked size: \d+ bytes$/,
]);

/**
 * The shipped paths under `src/` and `hooks/` in `package-files.txt` at
 * `root`, or `null` when the list cannot be read: missing, a link, not a
 * regular file, above 1 MiB or lacking either size-ceiling line. Lines
 * that start with `#` or `?` are no paths and are ignored.
 */
function readPackagePaths(root: string | null): ReadonlySet<string> | null {
  if (root === null) return null;
  const path = join(root, PACKAGE_FILES_NAME);
  let seen;
  try {
    seen = lstatSync(path);
  } catch {
    return null;
  }
  if (seen.isSymbolicLink() || !seen.isFile()) return null;
  const text = readSeenFile(path, seen, PACKAGE_FILES_MAX_BYTES);
  if (text === null) return null;
  const paths = new Set<string>();
  const ceilings = new Set<RegExp>();
  for (const raw of text.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const ceiling = PACKAGE_FILES_CEILING_LINES.find((pattern) => pattern.test(line));
    if (ceiling !== undefined) {
      ceilings.add(ceiling);
      continue;
    }
    if (line === "" || line.startsWith("#") || line.startsWith("?")) continue;
    if (line.startsWith("src/") || line.startsWith("hooks/")) paths.add(line);
  }
  if (ceilings.size !== PACKAGE_FILES_CEILING_LINES.length) return null;
  return paths;
}

/** What a server compares: the installed version and the machine's layout. */
export interface ServerFingerprint {
  /** The `installed-version` verdict for the server's code root and working folder. */
  readonly verdict: ServerVerdict;
  /** Whether this machine's device switched to the brain store (its marker or its record). */
  readonly switched: boolean;
  /** Whether the served vault holds a legacy tree (`Brain/`) an older layout writes to. */
  readonly legacy: boolean;
}

/** Where the server's code runs and what it runs, recorded at its start. */
export interface ServerInstall {
  /** The server's code root, or `null` when it could not be found. */
  readonly root: string | null;
  /** The version this process runs. */
  readonly running: string;
  /** The server's working folder, or `null` for none. */
  readonly workspaceDir: string | null;
}

/** The verdict for a server's install; `unknown` when its root is not known or cannot be judged. */
export function readServerVerdict(install: ServerInstall): ServerVerdict {
  if (install.root === null) return UNKNOWN_VERDICT;
  try {
    const { state, installed, folder } = installedVerdict({
      root: install.root,
      running: install.running,
      cwd: install.workspaceDir,
    });
    return { state, installed, folder };
  } catch {
    return UNKNOWN_VERDICT;
  }
}

/** The machine as a server of `install` serving `vault` sees it now. */
export function readServerFingerprint(
  configPath: string | undefined,
  vault: string | null,
  install: ServerInstall,
): ServerFingerprint {
  let switched = false;
  try {
    const answer = storeOnlyAnswer(
      { vault, ...(configPath !== undefined ? { configPath } : {}) },
      { persistSwitch: false },
    );
    switched = answer.reason === "device-switched";
  } catch {
    switched = false;
  }
  let legacy = false;
  try {
    legacy = hasLegacyTree(vault);
  } catch {
    legacy = false;
  }
  return { verdict: readServerVerdict(install), switched, legacy };
}

/** The running code's root, or `null` when it cannot be found. */
function ownRoot(): string | null {
  try {
    return installOrigin().root;
  } catch {
    return null;
  }
}

/** The shipped paths a process remembered; empty until {@link rememberPackagePaths} read them. */
export interface HeldPackagePaths {
  paths?: ReadonlySet<string> | null;
}

/**
 * Held for this process's own code root. Every server of the process runs
 * the code the process loaded, so a session that joins the shared process
 * later is judged by the list of its start, and a list of thousands of paths
 * is kept once and not once a session.
 */
const OWN_PATHS: HeldPackagePaths = {};

/**
 * The shipped paths held for `root`, read now when none are held yet. A
 * process whose first server comes later than its code calls this once the
 * code is loaded, or a list written in between passes for the one it runs.
 * A list that could not be read (a checkout is writing it) is read again at
 * the next call, so one failure does not end the check for every session.
 */
export function rememberPackagePaths(
  root: string | null = ownRoot(),
  held: HeldPackagePaths = OWN_PATHS,
): ReadonlySet<string> | null {
  held.paths ??=
    root !== null && classifyOrigin(root) === "checkout" ? readPackagePaths(root) : null;
  return held.paths;
}

export interface StaleServerGuardOptions {
  /** Where the paths remembered at the start are held; the process's own for its own code root. */
  readonly held?: HeldPackagePaths;
  readonly configPath?: string;
  /** The vault the server serves. */
  readonly vault?: string | null;
  /** The look at the machine (default {@link readServerFingerprint}). */
  readonly read?: () => ServerFingerprint;
  /** The version this process runs (default the one it was loaded with). */
  readonly running?: string;
  /** Wall clock (default `Date.now`). */
  readonly now?: () => number;
  /**
   * The server's code root (default `installOrigin().root`; a root that
   * cannot be found is `unknown` for the process's life).
   */
  readonly root?: string;
  /** The server's working folder, the applying entry's key (default none). */
  readonly workspaceDir?: string | null;
  /**
   * Whether a refusal for a version keeps this server's mark of the pulse
   * board's count (design D7.5): set for a server `o2b mcp` started, never
   * for the short-lived server of `o2b tool-call` (default `false`).
   */
  readonly keepsMark?: boolean;
  /**
   * The home folder, which the mark names in words and never by its name
   * (default `homedir()`).
   */
  readonly home?: string;
}

/** What a refusal for a version names: the installed version and its folder. */
interface VersionRefusal {
  readonly installed: string;
  readonly folder: string | null;
}

/** The installed folder's own script, as a shell of `platform` runs it. Pure. */
function installedScript(folder: string, platform: string): string {
  return join(folder, "scripts", platform === "win32" ? "o2b.cmd" : "o2b");
}

/**
 * The bridge command for the installed folder `folder` in a POSIX shell
 * (design D7.4): the script quoted, the changes a placeholder in single
 * quotes. Pure.
 */
export function bridgeCommandOf(folder: string): string {
  return (
    `"${installedScript(folder, "linux")}" tool-call brain_pulse --tool-arg op=write ` +
    "--tool-arg 'changes=[...]'"
  );
}

/**
 * The sentence that ends a refusal for a version (design D7.4); `""` when
 * the installed folder holds no script of `platform`. On a POSIX system it
 * names the shell bridge of the pulse board through the installed folder's
 * own script. On Windows it names no command line: `o2b tool-call` takes
 * the changes only as an inline JSON argument, whose quoting in PowerShell
 * and cmd.exe was never run there, so the sentence says that the restart
 * is what lets the session write the board again and where the
 * documentation shows the command line.
 */
export function wayToTheBoard(
  refusal: VersionRefusal | null,
  platform: string = process.platform,
): string {
  if (refusal === null || refusal.folder === null) return "";
  if (!existsSync(installedScript(refusal.folder, platform))) return "";
  if (platform === "win32") {
    return (
      " Until then, the restart is what lets this session write the pulse board again; the " +
      "board can also be written from Open Second Brain's command line, as the section " +
      '"The outdated-server refusal" of docs/mcp.md describes.'
    );
  }
  return (
    " Until then, questions, approvals and actions for the owner can still go on the pulse " +
    `board: from the project folder run ${bridgeCommandOf(refusal.folder)} in this session's shell.`
  );
}

/** Decides, write by write, whether this server is older than the machine it serves. */
export class StaleServerGuard {
  /** The guard that wrote this process's mark last: a shared process holds one guard a session. */
  static #markedBy: symbol | null = null;
  readonly #id = Symbol("guard");
  readonly #read: () => ServerFingerprint;
  readonly #now: () => number;
  readonly #running: string;
  /** The server started unswitched on a vault with a legacy tree: a switch strands it. */
  readonly #legacyAtStart: boolean;
  readonly #configPath: string | undefined;
  readonly #keepsMark: boolean;
  readonly #vault: string | null;
  readonly #workspaceDir: string | null;
  readonly #home: string;
  readonly #root: string | null;
  /** The shipped paths of the code root remembered at the start, or `null` when unreadable. */
  readonly #packagePathsAtStart: ReadonlySet<string> | null;
  /** The last fingerprint seen at a look, for a refusal that names the install. */
  #lastSeen: ServerFingerprint;
  /** The name the server's client gave in its handshake, for the mark; `null` before one. */
  #client: string | null = null;
  #lastLook = Number.NEGATIVE_INFINITY;
  #lastSourceLook = Number.NEGATIVE_INFINITY;
  #reason: string | null = null;
  /** The installed version and folder of a refusal for a version; `null` otherwise. */
  #refusal: VersionRefusal | null = null;

  constructor(options: StaleServerGuardOptions = {}) {
    const configPath = options.configPath;
    const vault = options.vault ?? null;
    this.#configPath = configPath;
    this.#keepsMark = options.keepsMark === true;
    this.#vault = vault;
    this.#workspaceDir = options.workspaceDir ?? null;
    this.#home = options.home ?? homedir();
    this.#running = options.running ?? OPEN_SECOND_BRAIN_VERSION;
    const root = options.root ?? ownRoot();
    this.#root = root;
    const install: ServerInstall = {
      root,
      running: this.#running,
      workspaceDir: options.workspaceDir ?? null,
    };
    this.#read = options.read ?? (() => readServerFingerprint(configPath, vault, install));
    this.#now = options.now ?? Date.now;
    const start = this.#read();
    this.#lastSeen = start;
    this.#legacyAtStart = !start.switched && start.legacy;
    const held = options.held ?? (options.root === undefined ? OWN_PATHS : {});
    this.#packagePathsAtStart = rememberPackagePaths(root, held);
  }

  /**
   * The name the server's client gave in its `initialize` handshake
   * (`clientInfo.name`), kept for the mark only: the pulse page shows it
   * as the host to restart, never as an identity. Text over 200 characters
   * is ignored.
   */
  noteClient(name: unknown): void {
    if (typeof name === "string" && name.trim() !== "" && name.length <= 200) {
      this.#client = name.trim();
    }
  }

  /** Why this server must not write any more, or `null` while it may. */
  reason(): string | null {
    return this.#look(true);
  }

  /** The look of a read call's dream check: it reads no shipped-path list. */
  reasonForRead(): string | null {
    return this.#look(false);
  }

  /** The look: the install and layout, and on a write the shipped-path list too. */
  #look(includeSources: boolean): string | null {
    if (this.#reason !== null) return this.#reason;
    const now = this.#now();
    const lookAtInstall = now - this.#lastLook >= STALE_SERVER_CHECK_MS;
    const lookAtSources = includeSources && now - this.#lastSourceLook >= STALE_SERVER_CHECK_MS;
    if (!lookAtInstall && !lookAtSources) return null;
    if (lookAtInstall) {
      this.#lastLook = now;
      const seen = this.#read();
      this.#lastSeen = seen;
      if (seen.verdict.state === "outdated" && seen.verdict.installed !== null) {
        this.#refusal = { installed: seen.verdict.installed, folder: seen.verdict.folder };
        this.#reason =
          `Open Second Brain ${seen.verdict.installed} is installed, but this server still runs ` +
          `${this.#running}, the version it started with`;
        return this.#reason;
      }
      if (this.#legacyAtStart && seen.switched) {
        this.#reason =
          "this machine's brain moved into the brain store after this server started, " +
          "and the server still holds the old layout";
        return this.#reason;
      }
    }
    if (lookAtSources) {
      this.#lastSourceLook = now;
      const remembered = this.#packagePathsAtStart;
      const current = remembered === null ? null : readPackagePaths(this.#root);
      if (
        remembered !== null &&
        current !== null &&
        [...remembered].some((path) => !current.has(path))
      ) {
        const installed = this.#lastSeen.verdict.installed ?? this.#running;
        const folder = this.#lastSeen.verdict.folder ?? this.#root;
        this.#refusal = { installed, folder };
        this.#reason =
          `Open Second Brain ${installed} is installed, but source files of the checkout were ` +
          `removed or moved under this server, which still runs ${this.#running}`;
      }
    }
    return this.#reason;
  }

  /**
   * The mark of this server in the device-local pulse state of its store,
   * written when it is missing (design D7.5) or names another session of
   * this process, which may have been restarted since; a write that fails is
   * made at the next refused call. Never throws.
   */
  #keepMark(refusal: VersionRefusal): void {
    try {
      const store = openPulseStore(this.#configPath, PULSE_HOST_FACTS).store;
      if (store === null) return;
      const mine = StaleServerGuard.#markedBy === this.#id;
      if (mine && outdatedServerMarkExists(store, process.pid)) return;
      const written = writeOutdatedServerMark(store, {
        format: OUTDATED_MARK_FORMAT,
        pid: process.pid,
        started: processStartIdentity(process.pid),
        running: this.#running,
        installed: refusal.installed,
        at: new Date(this.#now()).toISOString(),
        // What the pulse page names of this server, so the owner can tell
        // which session to restart (`outdated-facts.ts`): no path, only names.
        client: this.#client,
        project: serverProjectName(this.#workspaceDir, this.#vault, this.#home, PULSE_HOST_FACTS),
        folder: serverFolderName(this.#workspaceDir, {
          home: this.#home,
          account: ownAccount(),
        }),
        server_started: ownStartInstant(),
      });
      if (written) StaleServerGuard.#markedBy = this.#id;
    } catch (err) {
      noteMissingPulseOperation("o2b mcp", err);
      // the next refused call tries again
    }
  }

  /** Throw the refusal when this server must not write. */
  assertMayWrite(tool: string): void {
    const reason = this.reason();
    if (reason === null) return;
    if (this.#keepsMark && this.#refusal !== null) this.#keepMark(this.#refusal);
    throw new MCPError(
      INVALID_PARAMS,
      `${tool}: refused (${STALE_SERVER_REFUSAL}). ${reason}. Nothing was written: restart the ` +
        `agent session so it starts the installed Open Second Brain.${wayToTheBoard(this.#refusal)}`,
      Object.freeze({ code: STALE_SERVER_REFUSAL, tool, running: this.#running, reason }),
    );
  }
}
