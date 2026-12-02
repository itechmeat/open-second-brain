/**
 * The launcher's pointer, and who moves it (design D2.5 to D2.8).
 *
 * `keepLauncher` is the one step that writes the launcher folder: at a
 * session start (it replaces the symlink heal of 2.2.0 and 2.3.0, which
 * re-pointed the commands on PATH to whatever version's hook ran), in
 * `o2b install-cli` and in `o2b update`, for code under a plugin cache
 * only. The pointer names the root the commands on PATH run. A session
 * start sets it to its own folder only when the pointer is missing, or
 * the host's record names its folder for the machine (an update and a
 * rollback alike), or, with no usable record, to repair a dead pointer
 * whose path names a version not newer than its own. In every other case
 * it leaves the pointer: an older session after an update, a newer one
 * after a rollback, a working pointer while the record is rewritten. An
 * explicit command follows the same rules and, in addition, sets a dead
 * pointer whose path names no version, and refuses, naming the installed
 * folder, when the record names another folder.
 *
 * The folder's writes are serialized by a lock on the launcher folder
 * (`proper-lockfile`, stale after 60 seconds, `launcher-lock.ts`), which the
 * step verifies it still holds immediately before each rename, once the
 * file it publishes is complete at its temporary name; every file is
 * written to a temporary name and renamed over the old one, a script
 * counts as in order only with its body, its kind and its mode, a writer of
 * a lower format leaves the folder whole, and on Linux and macOS nothing is
 * written into a folder of another user, root's included. The bin folder
 * the step serves joins the folder's `bindirs` list before an entry of it
 * is published, so `o2b uninstall --remove-cli` (which takes the same lock)
 * keeps a launcher another bin folder still uses; a folder of a newer
 * format is left whole, its list included, so a bin folder it does not
 * list gets no entry. The step ends by moving the bin entries of a plugin
 * cache to the launcher (`launcher-entries.ts`) once the pointer works,
 * whoever set it; `o2b install-cli` publishes its own entries through the
 * `publish` option, still under the lock.
 */

import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
  type Stats,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import { readOwnRegularFile } from "../core/board/regular-file.ts";
import { installOrigin } from "../core/install/origin.ts";
import {
  applyingEntry,
  compareVersions,
  machineEntry,
  parseVersion,
  readInstallRecord,
  readSeenFile,
  type InstallRecord,
} from "../core/install/installed-version.ts";
import {
  dataBaseDir,
  processDirsEnv,
  userBinDir,
  type PlatformDirsEnv,
} from "../core/platform-dirs.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../core/version.ts";
import {
  entriesReachLauncher,
  pointEntriesAtLauncher,
  removeLauncherFolder,
  type EntryOutcome,
  type EntryOutcomeName,
  type PublishGuard,
} from "./launcher-entries.ts";
import { takeLauncherLock, type LockWait } from "./launcher-lock.ts";
import {
  BINDIRS_NAME,
  bindirsWith,
  CLI_NAMES,
  LAUNCHER_FILE_MAX_BYTES,
  LAUNCHER_FORMAT,
  launcherDir,
  realOrResolved,
  samePath,
  launcherFileName,
  launcherLineEnd,
  launcherScriptBody,
  pointerPath,
  pointerProblem,
  POINTER_MAX_BYTES,
  POINTER_NAME,
  readLauncherBindirs,
  readLauncherFormat,
  scriptOf,
} from "./launcher-layout.ts";

export { removeLauncherFolder, type PublishGuard };

export type LauncherTrigger = "session-start" | "install-cli" | "update";

export type LauncherPointerState =
  | "set"
  | "kept"
  | "refused"
  | "not-installed-version"
  | "not-plugin-cache";

export interface KeepLauncherOptions {
  /** The running code's root; `installOrigin().root` by default. */
  readonly root?: string;
  /** The version this process runs; the package version by default. */
  readonly running?: string;
  /** The working folder: the payload's `cwd` at a session start, `process.cwd()` for a command. */
  readonly cwd?: string | null;
  readonly trigger: LauncherTrigger;
  /** The machine's folders, which give the data folder and the bin folder. */
  readonly dirs?: PlatformDirsEnv;
  /** The bin folder of the entries; `userBinDir(dirs)` by default. */
  readonly bindir?: string;
  /**
   * Runs while the step still holds the launcher's lock, once the step's
   * outcome is known: `o2b install-cli` publishes its entries here, asking
   * `guard` immediately before each rename, so an uninstall (which takes
   * the same lock) never scans the bin folders between the pointer step and
   * the entries. Not called when the step was refused before it took the
   * lock.
   */
  readonly publish?: (outcome: LauncherOutcome, guard: PublishGuard) => void;
}

export interface LauncherOutcome {
  /** The launcher folder, or `null` when the data folder setting refuses it. */
  readonly dir: string | null;
  readonly pointer: LauncherPointerState;
  /** The root the pointer names after the step, or `null`. */
  readonly root: string | null;
  /** Why the pointer was refused or not moved, or `null`. */
  readonly reason: string | null;
  /** Why the record or a version folder was not trusted; empty when all were. */
  readonly reasons: readonly string[];
  /** The format the folder's scripts carried before the step; `null` when there was no script. */
  readonly format: number | null;
  /** Whether the pointer names a root that holds its own `o2b` script, whoever set it. */
  readonly works: boolean;
  /** What the step did to the bin entries; empty for `install-cli`, which does that itself. */
  readonly entries: readonly EntryOutcome[];
  /**
   * Whether the step's bin folder is on the launcher folder's list of bin
   * folders after the step (design D2.12): `o2b install-cli` publishes
   * entries only into a listed folder, so `o2b uninstall --remove-cli` of
   * another bin folder never removes the launcher under them.
   */
  readonly listed: boolean;
}

/** The `cli_links` field of `o2b update --json` (design D2.11). */
export interface CliLinksReport {
  readonly pointer: LauncherPointerState;
  readonly root: string | null;
  readonly entries: ReadonlyArray<{
    readonly name: string;
    readonly outcome: EntryOutcomeName;
    readonly target: string | null;
  }>;
  readonly reason: string | null;
}

/** The report of an outcome: the four fields of `--json`, without the step's extras. */
export function cliLinksReportOf(outcome: LauncherOutcome): CliLinksReport {
  return {
    pointer: outcome.pointer,
    root: outcome.root,
    entries: outcome.entries.map((entry) => ({
      name: entry.name,
      outcome: entry.outcome,
      target: entry.target,
    })),
    reason: outcome.reason,
  };
}

/** The one line of `o2b update`'s text: `cli links: pointer <state> (<root>); <name> <outcome>, ...`. */
export function describeCliLinks(report: CliLinksReport): string {
  const pointer = `pointer ${report.pointer}${report.root ? ` (${report.root})` : ""}`;
  const entries = report.entries.map((entry) => `${entry.name} ${entry.outcome}`).join(", ");
  const line = `cli links: ${pointer}; ${entries}`;
  return report.reason === null ? line : `${line} — ${report.reason}`;
}

/** The age after which a lock left behind counts as abandoned. */
export const LAUNCHER_LOCK_STALE_MS = 60_000;

/** How long each trigger waits for a held lock. */
const WAIT: Readonly<Record<LauncherTrigger, LockWait>> = {
  "session-start": { retries: 5, minTimeout: 200, maxTimeout: 200, factor: 1 },
  "install-cli": { retries: 10, minTimeout: 1000, maxTimeout: 1000, factor: 1 },
  update: { retries: 10, minTimeout: 1000, maxTimeout: 1000, factor: 1 },
};

const posix = process.platform !== "win32";

function effectiveUid(): number | null {
  return posix && typeof process.geteuid === "function" ? process.geteuid() : null;
}

/**
 * The root the pointer names, or `null` when there is no pointer, when it
 * is not a regular file (a symbolic link included) or its text fails the
 * rule of `pointerProblem`: what the launcher would not run, the writer
 * treats as missing, so the next step that may set it replaces it.
 */
export function readPointer(dir: string, platform: string): string | null {
  const file = join(dir, POINTER_NAME);
  let seen: Stats;
  try {
    seen = lstatSync(file);
  } catch {
    return null;
  }
  if (!seen.isFile() || seen.size > POINTER_MAX_BYTES) return null;
  const text = readSeenFile(file, seen);
  return text === null ? null : pointerPath(text, platform);
}

/** Whether `root` holds the launcher's own target, the `o2b` script of its `scripts` folder. */
export function pointerWorks(root: string | null, platform: string): boolean {
  return root !== null && root.length > 0 && existsSync(scriptOf(root, "o2b", platform));
}

/** The record's counted `user` entry, else the entry that applies to `cwd` (a project-only install). */
function pointerEntry(record: InstallRecord, cwd: string | null) {
  const machine = machineEntry(record);
  if (machine !== null || cwd === null) return machine;
  return applyingEntry(record, cwd);
}

interface Decision {
  readonly state: LauncherPointerState;
  readonly reason: string | null;
}

/**
 * The rule of D2.5: whether this step sets the pointer to its own root.
 * `usable` is whether the host's record could be used; `entry` is its
 * entry that applies to the pointer, or `null` with no usable record or
 * no such entry. The repair of a dead pointer (rule 3) applies only while
 * the record cannot be used: a usable record that names no version for
 * the pointer leaves it.
 */
function decide(input: {
  readonly trigger: LauncherTrigger;
  readonly usable: boolean;
  readonly entry: ReturnType<typeof pointerEntry>;
  readonly current: string | null;
  readonly currentWorks: boolean;
  readonly root: string;
  readonly running: string;
}): Decision {
  const { trigger, usable, entry, current, currentWorks, root, running } = input;
  const explicit = trigger !== "session-start";
  if (entry !== null) {
    if (samePath(entry.installPath, root)) {
      return { state: current !== null && samePath(current, root) ? "kept" : "set", reason: null };
    }
    if (explicit) {
      return {
        state: "not-installed-version",
        reason:
          `Open Second Brain ${entry.version} is installed for this machine at ${entry.installPath}, ` +
          `not this folder; run ${scriptOf(entry.installPath, "o2b", "posix")} install-cli from there`,
      };
    }
    if (current === null) return { state: "set", reason: null };
    return { state: "kept", reason: null };
  }
  if (current === null) return { state: "set", reason: null };
  if (currentWorks) return { state: "kept", reason: null };
  if (usable) {
    return {
      state: "kept",
      reason: `the pointer names ${current}, which is gone, and the record names no version installed for the machine or for this folder; nothing was changed`,
    };
  }
  const pointed = parseVersion(basename(current));
  if (pointed === null) {
    return explicit
      ? { state: "set", reason: null }
      : {
          state: "kept",
          reason: `the pointer names ${current}, which is gone and is named as no version`,
        };
  }
  const order = compareVersions(pointed.version, running);
  if (order !== null && order > 0) {
    return {
      state: "kept",
      reason: `the pointer names ${current}, version ${pointed.version}, newer than ${running}; the record names no installed version`,
    };
  }
  return { state: "set", reason: null };
}

/**
 * Writes `content` to `file` through a temporary name in its folder,
 * renamed over it. `guard` is asked once the temporary file is complete,
 * immediately before the rename: when it refuses, the temporary file is
 * removed, nothing is published and its reason is returned.
 */
function writeAtomic(
  file: string,
  content: string,
  mode: number,
  guard: PublishGuard,
): string | null {
  const temporary = `${file}.tmp-${randomBytes(6).toString("hex")}`;
  try {
    writeFileSync(temporary, content, { mode });
    chmodSync(temporary, mode);
    const lost = guard();
    if (lost !== null) {
      rmSync(temporary, { force: true });
      return lost;
    }
    renameSync(temporary, file);
    return null;
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

/** What a step that lost the launcher's lock reports. */
export const LAUNCHER_LOCK_LOST =
  "the launcher's lock was lost; the step stopped before its next write";

function refused(
  dir: string | null,
  reason: string,
  platform: string,
  partial: Partial<LauncherOutcome> = {},
): LauncherOutcome {
  const root = dir === null ? null : readPointer(dir, platform);
  return {
    dir,
    pointer: "refused",
    root,
    reason,
    reasons: [],
    format: dir === null ? null : readLauncherFormat(dir, platform),
    works: pointerWorks(root, platform),
    entries: [],
    listed: false,
    ...partial,
  };
}

/**
 * The one step that writes the launcher folder and moves its pointer,
 * under the rule of its trigger. Never throws for a state of the machine:
 * a refusal is an outcome with its reason.
 */
export async function keepLauncher(options: KeepLauncherOptions): Promise<LauncherOutcome> {
  const root = resolve(options.root ?? installOrigin().root);
  const running = options.running ?? OPEN_SECOND_BRAIN_VERSION;
  const cwd = options.cwd ?? null;
  const dirs = options.dirs ?? processDirsEnv();
  const platform = dirs.platform;
  const bindir = options.bindir ?? userBinDir(dirs);
  const dir = launcherDir(dirs);
  const currentBefore = dir === null ? null : readPointer(dir, platform);

  if (readInstallRecord(root).layout !== "plugin-cache") {
    return {
      dir,
      pointer: "not-plugin-cache",
      root: currentBefore,
      reason: "the running code is not under a plugin cache; its entries lead to it directly",
      reasons: [],
      format: dir === null ? null : readLauncherFormat(dir, platform),
      works: pointerWorks(currentBefore, platform),
      entries: [],
      listed: false,
    };
  }
  if (dir === null) {
    return refused(
      null,
      `the data folder ${dataBaseDir(dirs)} lies under a plugin cache, where the host replaces folders; the launcher is refused there`,
      platform,
    );
  }
  // The path the pointer would hold is the root's real path: the same rule
  // the launcher reads it with (D2.7), so nothing is written that it refuses.
  const problem = pointerProblem(`${realOrResolved(root)}${launcherLineEnd(platform)}`, platform);
  if (problem !== null) {
    return refused(
      dir,
      `the root path ${problem}, so no pointer can name it; nothing was written`,
      platform,
    );
  }

  mkdirSync(dirname(dir), { recursive: true });

  // The folder as it is, judged before the lock is taken, so that nothing
  // is done to a folder that will be refused: not a folder, or another
  // user's (design D2.8).
  const before = folderState(dir);
  if (before !== null && !before.isDirectory()) {
    return refused(
      dir,
      `the launcher folder ${dir} is not a directory; nothing was written`,
      platform,
    );
  }
  // Root gets no exemption as a writer (D2.8 exempts it only when the
  // launcher runs): a folder of another user is left whole.
  const uid = effectiveUid();
  if (before !== null && uid !== null && before.uid !== uid) {
    return refused(
      dir,
      `the launcher folder ${dir} belongs to another user; nothing was written into it`,
      platform,
    );
  }

  // The lock was lost to a heartbeat failure: the step stops before its next write.
  let compromised: Error | null = null;
  const taken = await takeLauncherLock(
    dir,
    WAIT[options.trigger],
    LAUNCHER_LOCK_STALE_MS,
    (error) => {
      compromised = error;
    },
  );
  if (!taken.ok) return refused(dir, taken.failure, platform);

  // Asked immediately before every publication: a heartbeat failure, or a
  // lock folder or token that is no longer this step's (a takeover).
  const guard: PublishGuard = () =>
    compromised !== null || !taken.lock.holds() ? LAUNCHER_LOCK_LOST : null;
  try {
    const outcome = underLock({
      dir,
      platform,
      root,
      running,
      cwd,
      trigger: options.trigger,
      bindir,
      guard,
    });
    options.publish?.(outcome, guard);
    return outcome;
  } finally {
    await taken.lock.release();
  }
}

/** The folder's own stat, or `null` when it does not exist. */
function folderState(dir: string): Stats | null {
  try {
    return lstatSync(dir);
  } catch {
    return null;
  }
}

function underLock(input: {
  readonly dir: string;
  readonly platform: string;
  readonly root: string;
  readonly running: string;
  readonly cwd: string | null;
  readonly trigger: LauncherTrigger;
  readonly bindir: string;
  /** Why the step may no longer publish, asked immediately before each rename. */
  readonly guard: PublishGuard;
}): LauncherOutcome {
  const { dir, platform, bindir } = input;
  const format = readLauncherFormat(dir, platform);

  // The record decides first: an explicit command from a folder the record
  // does not name changes nothing, not even a folder that does not exist.
  const record = readInstallRecord(input.root);
  const reasons = [
    ...(record.usable || record.text === null ? [] : [record.text]),
    ...record.skipped.map((s) => s.text),
  ];
  const entry = record.usable ? pointerEntry(record, input.cwd) : null;
  const own = realOrResolved(input.root);
  const current = readPointer(dir, platform);
  const works = pointerWorks(current, platform);
  const decision = decide({
    trigger: input.trigger,
    usable: record.usable,
    entry,
    current,
    currentWorks: works,
    root: own,
    running: input.running,
  });
  // Whether the bin folder is already on the folder's list; the step adds
  // it below once the pointer works.
  const listedBefore = readLauncherBindirs(dir).some((listedDir) => samePath(listedDir, bindir));
  const base = { dir, reasons, format, works, listed: listedBefore };
  if (decision.state === "not-installed-version") {
    return {
      ...base,
      pointer: decision.state,
      root: current,
      reason: decision.reason,
      entries: [],
    };
  }

  const before = folderState(dir);
  if (before === null) {
    try {
      mkdirSync(dir, { mode: 0o700 });
    } catch (error) {
      return refused(
        dir,
        `the launcher folder ${dir} could not be created: ${(error as Error).message ?? error}`,
        platform,
        base,
      );
    }
  }
  // A folder of a newer format is left whole, pointer, mode and list of bin
  // folders included: a bin folder the list does not name cannot join it,
  // so `install-cli` publishes no entry there and names the install-cli
  // that can list it, the newer version's.
  if (format !== null && format > LAUNCHER_FORMAT) {
    const kept = `the launcher folder holds format ${format}, written by a newer version; nothing was changed`;
    const newer =
      works && current !== null
        ? `; the pointer names ${current}, so run ${scriptOf(current, "o2b", platform)} install-cli --bindir ${bindir}`
        : `; run install-cli of the newer version with --bindir ${bindir}`;
    return {
      ...base,
      pointer: "kept",
      root: current,
      reason:
        input.trigger === "install-cli" && !listedBefore
          ? `${kept}, and ${bindir} is not on its list of bin folders, so no entry was published there${newer}`
          : kept,
      entries: [],
    };
  }
  // The modes of a folder of the user: 0700 for the folder, 0600 for a
  // pointer left in place, so the launcher's own check (D2.8) lets it run.
  // A pointer that is not a regular file (a symbolic link) reads as
  // missing, so the decision above sets it and the write below replaces it.
  if (posix) {
    if (before !== null && (before.mode & 0o777) !== 0o700) chmodSync(dir, 0o700);
    const pointerState = folderState(join(dir, POINTER_NAME));
    if (pointerState !== null && pointerState.isFile() && (pointerState.mode & 0o777) !== 0o600) {
      chmodSync(join(dir, POINTER_NAME), 0o600);
    }
  }

  // The scripts: every one of them when the folder had none, else the ones
  // whose body or mode differs, or that are not a regular file. Each write
  // asks for the lock's state once its temporary file is complete, right
  // before the rename that publishes it: a step that no longer holds the
  // lock gives up there, however long it was paused before.
  const write = (file: string, content: string, mode: number): string | null => {
    try {
      let present: string | null = null;
      let state: Stats | null = null;
      try {
        state = lstatSync(file);
      } catch {
        // absent: written below
      }
      const inOrder =
        state !== null &&
        state.isFile() &&
        !state.isSymbolicLink() &&
        (!posix || (state.mode & 0o777) === mode);
      if (inOrder) {
        // Unreadable, swapped for a FIFO, or past the cap: written again below.
        present = readOwnRegularFile(file, LAUNCHER_FILE_MAX_BYTES, { whole: true });
      }
      if (present !== content) return writeAtomic(file, content, mode, input.guard);
    } catch (error) {
      return `${file} could not be written: ${(error as Error).message ?? error}`;
    }
    return null;
  };
  for (const name of CLI_NAMES) {
    const failure = write(
      join(dir, launcherFileName(name, platform)),
      launcherScriptBody(name, platform),
      0o755,
    );
    if (failure !== null)
      return { ...base, pointer: "refused", root: current, reason: failure, entries: [] };
  }
  let after = current;
  if (decision.state === "set") {
    const failure = write(join(dir, POINTER_NAME), `${own}${launcherLineEnd(platform)}`, 0o600);
    if (failure !== null)
      return { ...base, pointer: "refused", root: current, reason: failure, entries: [] };
    after = own;
  }
  const nowWorks = pointerWorks(after, platform);
  let listed = listedBefore;
  // The bin folder joins the folder's list, under the lock, before any of
  // its entries is published: `install-cli` publishes them through its
  // `publish` option once this returns, the lock still held; the upkeep
  // moves the ones of a plugin cache below.
  if (
    nowWorks &&
    (input.trigger === "install-cli" || entriesReachLauncher(bindir, dir, platform))
  ) {
    const failure = write(join(dir, BINDIRS_NAME), bindirsWith(dir, bindir), 0o600);
    if (failure !== null)
      return { ...base, pointer: "refused", root: after, reason: failure, entries: [] };
    listed = true;
  }
  let entries: EntryOutcome[] = [];
  let stopped: string | null = null;
  if (input.trigger !== "install-cli") {
    // The entries move only once the pointer works, whoever set it.
    if (nowWorks) {
      try {
        ({ entries, stopped } = pointEntriesAtLauncher({
          dir,
          bindir,
          platform,
          guard: input.guard,
        }));
      } catch (error) {
        entries = CLI_NAMES.map((name) => ({
          name,
          outcome: "refused",
          target: null,
          error: (error as Error).message ?? String(error),
        }));
      }
    } else {
      entries = CLI_NAMES.map((name) => ({ name, outcome: "skipped", target: null, error: null }));
    }
  }
  return {
    ...base,
    pointer: decision.state,
    root: after,
    reason: stopped ?? decision.reason,
    works: nowWorks,
    entries,
    listed,
  };
}
