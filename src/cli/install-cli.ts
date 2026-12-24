/**
 * Install (and remove) the CLI entries of `o2b`, `o2b-hook`, `o2b-mcp` and
 * `vault-log` in `~/.local/bin`. On native Windows the same verbs write `.cmd`
 * launchers instead - see `install-cli-windows.ts`.
 *
 * Two shapes of install, two shapes of entry (design D2.10, D2.12):
 *
 * - From a plugin-cache install, the entries lead to the launcher
 *   (`launcher.ts`), which runs what its pointer names. The pointer step
 *   runs first under the rule of an explicit command; it refuses, naming
 *   the installed folder, when the host's record names another folder.
 *   The entries are published while that step still holds the launcher's
 *   lock, and `o2b uninstall --remove-cli` takes the same lock around its
 *   removal, so neither sees the other half done.
 * - From a checkout or a registry package, the entries lead to that
 *   install's `scripts/<name>` directly, as before; an entry that led to
 *   the launcher moves to the checkout, and the launcher folder is left
 *   in place.
 *
 * An entry is reclaimed when it is ours (it dangles, or names any Open
 * Second Brain `scripts/<name>`, or the launcher); a foreign link and a
 * real file are refused with exit 1. The session start calls
 * {@link keepCliLauncher}: the pointer step of `launcher.ts`, whose last
 * step moves the entries of a plugin cache to the launcher. It never
 * creates an entry.
 */

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  realpathSync,
  statSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { readInstallRecord } from "../core/install/installed-version.ts";
import { processDirsEnv, userBinDir } from "../core/runtime/platform-dirs.ts";
import type { PlatformDirsEnv } from "../core/paths/index.ts";
import type { InstallResult, UninstallResult } from "../core/types.ts";
import { installCliWindows, uninstallCliWindows } from "./install-cli-windows.ts";
import { entryState } from "../core/install/launcher-entry-state.ts";
import {
  CLI_NAMES,
  launcherDir,
  launcherFileName,
  samePath,
  within,
} from "../core/install/launcher-layout.ts";
import {
  anyEntryLeadsToLauncher,
  entryIsExactly,
  linkEntryToLauncher,
  PublicationRefused,
  removeLauncherFolder,
  type PublishGuard,
} from "./launcher-entries.ts";
import { takeLauncherLockSync } from "./launcher-lock.ts";
import { readLauncherBindirs } from "./launcher-layout.ts";
import {
  keepLauncher,
  LAUNCHER_LOCK_LOST,
  LAUNCHER_LOCK_STALE_MS,
  type LauncherOutcome,
} from "./launcher.ts";

export { CLI_NAMES };

export interface InstallCliOptions {
  /** The bin folder of the entries; `~/.local/bin` by default. */
  readonly bindir?: string;
  /** The machine's folders; the running process's by default. */
  readonly dirs?: PlatformDirsEnv;
  /** The code the command runs from; this package's root by default. */
  readonly root?: string;
  /** The version the code runs; the package version by default. */
  readonly running?: string;
  /** The working folder, for a project-only install; the process's by default. */
  readonly cwd?: string | null;
}

export type InstallCliResult = InstallResult & { readonly launcher: LauncherOutcome | null };

function repoRoot(): string {
  // src/cli/install-cli.ts -> repo/
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
}

function isLink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Whether the symlink resolves to an existing file (i.e. is not dangling). */
function linkResolves(link: string): boolean {
  try {
    return existsSync(realpathSync(link));
  } catch {
    return false;
  }
}

/**
 * Does an absolute path look like one of OUR CLI scripts from some Open Second
 * Brain checkout, i.e. `<anything>/scripts/<name>`? Used to decide whether a
 * non-current symlink is safe to reclaim (ours, just stale) vs. owned by an
 * unrelated tool (leave it alone).
 */
function looksLikeO2bScript(absTarget: string, name: string): boolean {
  const parts = absTarget.split(sep);
  return parts.at(-1) === name && parts.at(-2) === "scripts";
}

/** Absolute form of a symlink's stored target (resolved against the link dir). */
function absoluteTarget(link: string): string | null {
  try {
    return resolve(dirname(link), readlinkSync(link));
  } catch {
    return null;
  }
}

/**
 * Explicit `install-cli` may reclaim a symlink that is dangling or that points
 * at any O2B checkout's `scripts/<name>` (the user ran install-cli on purpose,
 * so re-pointing to the running checkout is the intent). It must NOT clobber a
 * symlink owned by an unrelated tool or a real file.
 */
function canReclaimOnInstall(link: string, name: string): boolean {
  if (!linkResolves(link)) return true; // dangling
  const abs = absoluteTarget(link);
  return abs !== null && looksLikeO2bScript(abs, name);
}

function safeRealpath(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

/**
 * `o2b install-cli` from a plugin-cache install (design D2.10): the pointer
 * step, then each entry created, or moved to the launcher when it is ours
 * (absent, dangling, or naming any Open Second Brain `scripts/<name>`, or
 * on Windows a launcher of ours whose target is gone or such a script), or
 * refused when it is foreign or a real file, as from a checkout.
 */
async function installCliThroughLauncher(
  options: InstallCliOptions,
  root: string,
  dir: string,
  dirs: PlatformDirsEnv,
): Promise<InstallCliResult> {
  const platform = dirs.platform;
  // The entries are published while the pointer step still holds the
  // launcher's lock (design D2.12): an uninstall from another bin folder
  // takes the same lock, so it never scans the bin folders between the
  // step that listed this one and the entries that make it count.
  let published: Omit<InstallCliResult, "launcher"> | null = null;
  const launcher = await keepLauncher({
    root,
    running: options.running,
    cwd: options.cwd ?? process.cwd(),
    trigger: "install-cli",
    dirs,
    bindir: dir,
    publish: (outcome, guard) => {
      published = publishEntries(outcome, dir, platform, guard);
    },
  });
  return { ...(published ?? stoppedBy(launcher, dir)), launcher };
}

/** The result of an install that published nothing, with the step's reason. */
function stoppedBy(launcher: LauncherOutcome, dir: string): Omit<InstallCliResult, "launcher"> {
  const reason =
    launcher.reason ??
    `the launcher's pointer names ${launcher.root ?? "no root"}, which holds no scripts/o2b; no entry was changed`;
  return { bindir: dir, outcomes: [], errors: [reason] };
}

/**
 * The entries of `dir`, under the launcher's lock: each created, or moved
 * to the launcher when it is ours, or refused when foreign or a real file.
 * Nothing when the step refused, names another installed folder, left a
 * pointer that does not work, or could not list `dir` among the launcher's
 * bin folders. `guard` is asked before each rename; when
 * the lock was lost the remaining entries are left as they are.
 */
function publishEntries(
  launcher: LauncherOutcome,
  dir: string,
  platform: string,
  guard: PublishGuard,
): Omit<InstallCliResult, "launcher"> {
  // A bin folder the launcher folder does not list (a folder of a newer
  // format, which this version leaves whole) gets no entry.
  if (
    launcher.pointer === "not-installed-version" ||
    launcher.pointer === "refused" ||
    !launcher.works ||
    !launcher.listed ||
    launcher.dir === null
  ) {
    return stoppedBy(launcher, dir);
  }
  const home = launcher.dir;
  const entryFile = (name: string): string => join(dir, launcherFileName(name, platform));
  const outcomes: Array<readonly [string, string]> = [];
  const errors: string[] = [];
  mkdirSync(dir, { recursive: true });
  for (const name of CLI_NAMES) {
    const state = entryState(dir, name, home, platform);
    const expected = join(home, launcherFileName(name, platform));
    const line = `launcher: ${entryFile(name)} → ${expected} (pointer: ${launcher.root})`;
    // Done only when the entry leads to exactly the launcher's script of
    // its name, and that script is there; an entry into the launcher
    // folder that dangles or names another file is written again.
    if (state.kind === "launcher" && entryIsExactly(dir, name, expected, platform)) {
      outcomes.push([name, line]);
      continue;
    }
    if (state.kind === "file") {
      const msg = `error: ${entryFile(name)} exists and is not an Open Second Brain ${platform === "win32" ? "launcher" : "script"}, not overwriting`;
      outcomes.push([name, msg]);
      errors.push(msg);
      continue;
    }
    if (state.kind !== "absent" && state.kind !== "launcher" && !state.dangling && !state.o2b) {
      const msg = `error: ${entryFile(name)} already points to ${state.target} (not an Open Second Brain ${platform === "win32" ? "launcher" : "script"}), not overwriting`;
      outcomes.push([name, msg]);
      errors.push(msg);
      continue;
    }
    try {
      linkEntryToLauncher(dir, name, home, platform, guard);
      outcomes.push([name, line]);
    } catch (exc) {
      const msg =
        exc instanceof PublicationRefused
          ? `error: ${entryFile(name)} was not changed: ${exc.message}`
          : `error: could not point ${entryFile(name)} at the launcher: ${(exc as Error).message ?? exc}`;
      outcomes.push([name, msg]);
      errors.push(msg);
      if (exc instanceof PublicationRefused) break;
    }
  }
  return { bindir: dir, outcomes, errors };
}

export async function installCli(options: InstallCliOptions = {}): Promise<InstallCliResult> {
  const dirs = options.dirs ?? processDirsEnv();
  const dir = options.bindir ?? userBinDir(dirs);
  const root = resolve(options.root ?? repoRoot());
  if (readInstallRecord(root).layout === "plugin-cache") {
    return installCliThroughLauncher(options, root, dir, dirs);
  }
  const scripts = join(root, "scripts");
  const launcher = launcherDir(dirs);
  if (dirs.platform === "win32") {
    const result = installCliWindows(CLI_NAMES, scripts, dir, launcher);
    return { ...result, launcher: null };
  }
  mkdirSync(dir, { recursive: true });

  const outcomes: Array<readonly [string, string]> = [];
  const errors: string[] = [];

  for (const name of CLI_NAMES) {
    const link = join(dir, name);
    const source = join(scripts, name);
    if (!existsSync(source) || !statSync(source).isFile()) {
      const msg = `error: script 'scripts/${name}' not found in ${root}`;
      outcomes.push([name, msg]);
      errors.push(msg);
      continue;
    }

    if (isLink(link)) {
      if (safeRealpath(link) === safeRealpath(source)) {
        outcomes.push([name, `exists: ${link} → ${source}`]);
      } else if (canReclaimOnInstall(link, name) || leadsToLauncher(link, launcher)) {
        // Stale O2B symlink (e.g. pointing at a removed/old plugin version), a
        // dangling link, or the launcher's entry: re-point it to the running
        // checkout instead of forcing the user to delete it by hand.
        const fromLauncher = leadsToLauncher(link, launcher);
        try {
          unlinkSync(link);
          symlinkSync(source, link);
          outcomes.push([
            name,
            fromLauncher
              ? `repointed: ${link} → ${source} (launcher folder ${launcher} left in place)`
              : `repointed: ${link} → ${source}`,
          ]);
        } catch (exc) {
          const msg = `error: could not repoint symlink ${link}: ${(exc as Error).message ?? exc}`;
          outcomes.push([name, msg]);
          errors.push(msg);
        }
      } else {
        const existing = safeRealpath(link);
        // Conflict with a symlink owned by an unrelated tool: refuse, and
        // report as an error so cmdInstallCli exits non-zero.
        const msg = `error: ${link} already points to ${existing} (not an Open Second Brain script), not overwriting`;
        outcomes.push([name, msg]);
        errors.push(msg);
      }
    } else if (existsSync(link)) {
      const msg = `error: ${link} exists and is not a symlink, not overwriting`;
      outcomes.push([name, msg]);
      errors.push(msg);
    } else {
      try {
        symlinkSync(source, link);
        outcomes.push([name, `created: ${link} → ${source}`]);
      } catch (exc) {
        const msg = `error: could not create symlink ${link}: ${(exc as Error).message ?? exc}`;
        outcomes.push([name, msg]);
        errors.push(msg);
      }
    }
  }
  return { bindir: dir, outcomes, errors, launcher: null };
}

/** Whether the entry `link` leads to the launcher folder at `launcher`, working or dangling. */
function leadsToLauncher(link: string, launcher: string | null): boolean {
  if (launcher === null) return false;
  const abs = absoluteTarget(link);
  return abs !== null && within(launcher, abs);
}

export interface UninstallCliOptions {
  readonly bindir?: string;
  readonly dirs?: PlatformDirsEnv;
}

/** How long `o2b uninstall --remove-cli` waits for a held launcher lock: as `o2b install-cli` does. */
const UNINSTALL_LOCK_WAIT = { retries: 10, minTimeout: 1000, maxTimeout: 1000, factor: 1 };

export function uninstallCli(options: UninstallCliOptions = {}): UninstallResult {
  const dirs = options.dirs ?? processDirsEnv();
  const dir = options.bindir ?? userBinDir(dirs);
  const root = repoRoot();
  const launcher = launcherDir(dirs);
  const platform = dirs.platform;
  const removeEntries = (): UninstallResult =>
    platform === "win32"
      ? uninstallCliWindows(CLI_NAMES, join(root, "scripts"), dir, launcher)
      : uninstallPosix(CLI_NAMES, join(root, "scripts"), dir, launcher);
  if (launcher === null || !existsSync(launcher)) return removeEntries();
  // The entries, the scan of the listed bin folders and the removal of the
  // launcher folder happen under the launcher's lock (design D2.12), the
  // lock every step that publishes an entry holds through its publication,
  // so no entry is published between the scan and the removal.
  let compromised: Error | null = null;
  const taken = takeLauncherLockSync(
    launcher,
    UNINSTALL_LOCK_WAIT,
    LAUNCHER_LOCK_STALE_MS,
    (error) => {
      compromised = error;
    },
  );
  if (!taken.ok) {
    // The entries that lead to the launcher can go; the folder another step
    // is writing stays, and the run says so.
    const result = removeEntries();
    const msg = `error: ${taken.failure}; the launcher folder ${launcher} was left in place; run o2b uninstall --remove-cli again`;
    return {
      ...result,
      outcomes: [...result.outcomes, ["launcher", msg]],
      errors: [...result.errors, msg],
    };
  }
  try {
    return removeUnderLock(removeEntries(), dir, launcher, platform, () =>
      compromised !== null || !taken.lock.holds() ? LAUNCHER_LOCK_LOST : null,
    );
  } finally {
    taken.lock.release();
  }
}

/** The launcher folder's removal, once this bin folder's entries are gone, under the lock. */
function removeUnderLock(
  result: UninstallResult,
  dir: string,
  launcher: string,
  platform: string,
  guard: PublishGuard,
): UninstallResult {
  const outcomes = [...result.outcomes];
  // This bin folder and every other one the launcher lists (design D2.12):
  // the folder stays while any of them still holds an entry that leads to it.
  const listed = readLauncherBindirs(launcher).filter((other) => !samePath(other, dir));
  const using = [dir, ...listed].filter((bindir) =>
    anyEntryLeadsToLauncher(bindir, launcher, platform),
  );
  if (using.length > 0) {
    outcomes.push([
      "launcher",
      `left in place: ${launcher}; ${using.join(", ")} still ${using.length === 1 ? "holds an entry" : "hold entries"} that ${using.length === 1 ? "leads" : "lead"} to it`,
    ]);
    return { ...result, outcomes };
  }
  const lost = guard();
  if (lost !== null) {
    const msg = `error: the launcher folder ${launcher} was left in place: ${lost}`;
    outcomes.push(["launcher", msg]);
    return { ...result, outcomes, errors: [...result.errors, msg] };
  }
  try {
    removeLauncherFolder(launcher);
    outcomes.push(["launcher", `removed: ${launcher}`]);
  } catch (exc) {
    const msg = `error: could not remove ${launcher}: ${(exc as Error).message ?? exc}`;
    outcomes.push(["launcher", msg]);
    return { ...result, outcomes, errors: [...result.errors, msg] };
  }
  return { ...result, outcomes };
}

/** POSIX: removes the entries that lead to the launcher or into this install's `scripts/`. */
function uninstallPosix(
  names: ReadonlyArray<string>,
  repoScripts: string,
  dir: string,
  launcher: string | null,
): UninstallResult {
  const outcomes: Array<readonly [string, string]> = [];
  const errors: string[] = [];

  for (const name of names) {
    const link = join(dir, name);
    if (!isLink(link)) {
      if (existsSync(link)) {
        outcomes.push([name, `skipped: ${link} is not a symlink — refusing to remove`]);
      } else {
        outcomes.push([name, `skipped: ${link} does not exist`]);
      }
      continue;
    }

    let target: string;
    try {
      target = realpathSync(link);
    } catch {
      // dangling: its stored target decides
      const abs = absoluteTarget(link);
      if (abs === null) {
        outcomes.push([name, `skipped: ${link} cannot be read — refusing to remove`]);
        continue;
      }
      target = abs;
    }

    const repoScriptsReal = safeRealpath(repoScripts);
    const intoLauncher = launcher !== null && within(launcher, target);
    if (!intoLauncher && !target.startsWith(repoScriptsReal + sep) && target !== repoScriptsReal) {
      outcomes.push([
        name,
        `skipped: ${link} → ${target} is outside this repo's scripts/ — refusing to remove`,
      ]);
      continue;
    }

    try {
      unlinkSync(link);
      outcomes.push([name, `removed: ${link}`]);
    } catch (exc) {
      const msg = `error: cannot unlink ${link}: ${(exc as Error).message ?? exc}`;
      outcomes.push([name, msg]);
      errors.push(msg);
    }
  }
  return { bindir: dir, outcomes, errors };
}

/**
 * The session start's upkeep of the commands on PATH (design D2.5, D2.9):
 * the pointer step of the launcher, which ends by moving the entries of a
 * plugin cache to the launcher once the pointer works. Best-effort: an
 * outcome, never a throw, for every state of the machine.
 */
export function keepCliLauncher(
  options: Pick<InstallCliOptions, "root" | "cwd" | "dirs" | "bindir"> = {},
): Promise<LauncherOutcome> {
  const dirs = options.dirs ?? processDirsEnv();
  return keepLauncher({
    root: options.root,
    trigger: "session-start",
    cwd: options.cwd ?? null,
    dirs,
    bindir: options.bindir ?? userBinDir(dirs),
  });
}

export function renderInstallResult(result: InstallCliResult): string {
  const lines: string[] = [];
  lines.push(`o2b install-cli — ${result.bindir}`);
  lines.push("-".repeat(40));
  if (result.launcher !== null) {
    const { launcher } = result;
    lines.push(
      `  launcher: pointer ${launcher.pointer}${launcher.root ? ` (${launcher.root})` : ""}`,
    );
    for (const reason of launcher.reasons) lines.push(`  launcher: not trusted: ${reason}`);
    if (launcher.reason !== null) lines.push(`  launcher: ${launcher.reason}`);
  }
  for (const [name, msg] of result.outcomes) {
    lines.push(`  ${name}: ${msg}`);
  }
  if (result.errors.length > 0) {
    lines.push("");
    lines.push(`${result.errors.length} error(s).`);
  }
  return lines.join("\n").replace(/\s+$/g, "") + "\n";
}

export function renderUninstallResult(result: UninstallResult): string {
  const lines: string[] = [];
  lines.push(`o2b uninstall --remove-cli — ${result.bindir}`);
  lines.push("-".repeat(40));
  for (const [name, msg] of result.outcomes) {
    lines.push(`  ${name}: ${msg}`);
  }
  if (result.errors.length > 0) {
    lines.push("");
    lines.push(`${result.errors.length} error(s).`);
  }
  return lines.join("\n").replace(/\s+$/g, "") + "\n";
}
