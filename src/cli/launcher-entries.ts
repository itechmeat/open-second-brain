/**
 * The bin entries of a plugin-cache install (design D2.9).
 *
 * `~/.local/bin/o2b`, `o2b-hook` and `vault-log` (`.cmd` on Windows) lead
 * to the launcher's scripts of the same name, never into a version folder
 * of a plugin cache: an entry into a cache folder is what every session
 * start of 2.2.0 and 2.3.0 re-points to its own version, which is the
 * downgrade this launcher ends. Once the launcher's scripts are in place
 * and its pointer names a root that holds its own `o2b` script, an entry that
 * leads to, or dangles into, `<…>/plugins/cache/<marketplace>/<plugin>/
 * <folder>/scripts/<name>` is moved to the launcher through a link made at
 * a temporary name and renamed over the entry, so no command run meanwhile
 * sees a missing or half-written entry. An entry into the launcher folder,
 * a checkout, a stable folder, a foreign file, a real file and a missing
 * entry stay as they are: the session start never creates.
 */

import {
  existsSync,
  lstatSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join, resolve } from "node:path";

import { readOwnRegularFile } from "../core/board/regular-file.ts";
import { atomicWriteFileSync } from "../core/fs-atomic.ts";
import {
  entryState,
  posixEntryState,
  windowsEntryState,
} from "../core/install/launcher-entry-state.ts";
import {
  CLI_NAMES,
  LAUNCHER_FILE_MAX_BYTES,
  launcherFileName,
  samePath,
} from "../core/install/launcher-layout.ts";
import { isWindows } from "../core/runtime/platform-dirs.ts";
import { launcherBody } from "./install-cli-windows.ts";

/** What happened, or would have had to happen, to one entry. */
export type EntryOutcomeName = "moved" | "unchanged" | "skipped" | "refused";

export interface EntryOutcome {
  readonly name: string;
  readonly outcome: EntryOutcomeName;
  /** What the entry leads to after the step, or `null` when it is absent or a real file. */
  readonly target: string | null;
  /** Why a move was refused, or `null`. */
  readonly error: string | null;
}

/**
 * Whether the entry `name` of `bindir` is exactly what an explicit install
 * writes: on POSIX a link whose stored target is `launcherFile`, on
 * Windows the marker form whose whole body is the one for `launcherFile`;
 * and `launcherFile` exists. A same-looking entry is never taken on trust.
 */
export function entryIsExactly(
  bindir: string,
  name: string,
  launcherFile: string,
  platform: string,
): boolean {
  if (!existsSync(launcherFile)) return false;
  const entry = join(bindir, launcherFileName(name, platform));
  try {
    if (isWindows({ platform })) {
      const text = readOwnRegularFile(entry, LAUNCHER_FILE_MAX_BYTES, { whole: true });
      return text !== null && text === launcherBody(launcherFile);
    }
    if (!lstatSync(entry).isSymbolicLink()) return false;
    return samePath(resolve(dirname(entry), readlinkSync(entry)), launcherFile);
  } catch {
    return false;
  }
}

/**
 * Whether an entry of `bindir` named as a command leads to the launcher or
 * is one the upkeep moves there: the bin folder then belongs in the
 * launcher's list of bin folders.
 */
export function entriesReachLauncher(
  bindir: string,
  launcherDir: string,
  platform: string,
): boolean {
  return CLI_NAMES.some((name) => {
    const kind = entryState(bindir, name, launcherDir, platform).kind;
    return kind === "launcher" || kind === "cache-script";
  });
}

/**
 * Whether any file of `bindir` leads to the launcher folder, working or
 * dangling. Each file the listing gives is judged under its own name, as
 * it is: on Windows that name already ends in `.cmd`, so it is never
 * turned into a command's file name again. A temporary entry a step is
 * publishing counts too, so the folder it leads to stays.
 */
export function anyEntryLeadsToLauncher(
  bindir: string,
  launcherDir: string,
  platform: string,
): boolean {
  let files: string[];
  try {
    files = readdirSync(bindir);
  } catch {
    return false;
  }
  const windows = isWindows({ platform });
  return files.some((file) => {
    const path = join(bindir, file);
    const state = windows
      ? windowsEntryState(path, null, launcherDir)
      : posixEntryState(path, file, launcherDir);
    return state.kind === "launcher";
  });
}

/**
 * Why a step may no longer publish (it lost the launcher's lock), or
 * `null` while it may. Asked immediately before each rename.
 */
export type PublishGuard = () => string | null;

/** A guard that never refuses, for a caller that holds no lock. */
const ALWAYS: PublishGuard = () => null;

/** Thrown when the guard refuses a publication: the step stops there. */
export class PublicationRefused extends Error {}

function refuseUnless(guard: PublishGuard): void {
  const lost = guard();
  if (lost !== null) throw new PublicationRefused(lost);
}

/**
 * Makes the entry `name` of `bindir` lead to the launcher's script of that
 * name: on POSIX a link made at a temporary name and renamed over the
 * entry, on Windows a `.cmd` launcher written atomically, so no command run
 * meanwhile sees a missing or half-written entry. `guard` is asked once the
 * temporary entry exists, immediately before the rename; when it refuses,
 * the temporary entry is removed and {@link PublicationRefused} is thrown.
 * The entry must be absent or one of ours: the callers decide that. Throws
 * when it cannot be done.
 */
export function linkEntryToLauncher(
  bindir: string,
  name: string,
  launcherDir: string,
  platform: string,
  guard: PublishGuard = ALWAYS,
): string {
  const launcherFile = join(launcherDir, launcherFileName(name, platform));
  const entry = join(bindir, launcherFileName(name, platform));
  if (isWindows({ platform })) {
    atomicWriteFileSync(entry, launcherBody(launcherFile), {
      beforeRename: () => refuseUnless(guard),
      // The Windows form rides out sharing violations as Windows needs, and
      // the guard is asked again before each attempt.
      retry: { platform: platform as NodeJS.Platform },
    });
  } else {
    const temporary = join(bindir, `.o2b-launcher-${randomBytes(6).toString("hex")}`);
    symlinkSync(launcherFile, temporary);
    try {
      refuseUnless(guard);
      renameSync(temporary, entry);
    } catch (error) {
      rmSync(temporary, { force: true });
      throw error;
    }
  }
  return launcherFile;
}

/**
 * Points the entry `name` at the launcher when it is a cache install's
 * script; returns what happened. Never creates an entry.
 */
export function pointEntryAtLauncher(
  bindir: string,
  name: string,
  launcherDir: string,
  platform: string,
  guard: PublishGuard = ALWAYS,
): EntryOutcome {
  const state = entryState(bindir, name, launcherDir, platform);
  if (state.kind === "launcher")
    return { name, outcome: "unchanged", target: state.target, error: null };
  if (state.kind !== "cache-script")
    return { name, outcome: "skipped", target: state.target, error: null };
  try {
    return {
      name,
      outcome: "moved",
      target: linkEntryToLauncher(bindir, name, launcherDir, platform, guard),
      error: null,
    };
  } catch (error) {
    if (error instanceof PublicationRefused) throw error;
    return {
      name,
      outcome: "refused",
      target: state.target,
      error: (error as Error).message ?? String(error),
    };
  }
}

/**
 * Moves every cache entry of `bindir` to the launcher, one outcome per
 * command name. When `guard` refuses a move, that entry and every later
 * one is refused unmoved, and `stopped` gives the guard's reason.
 */
export function pointEntriesAtLauncher(input: {
  readonly dir: string;
  readonly bindir: string;
  readonly platform: string;
  readonly guard?: PublishGuard;
}): { readonly entries: EntryOutcome[]; readonly stopped: string | null } {
  const entries: EntryOutcome[] = [];
  for (const name of CLI_NAMES) {
    try {
      entries.push(
        pointEntryAtLauncher(input.bindir, name, input.dir, input.platform, input.guard),
      );
    } catch (error) {
      if (!(error instanceof PublicationRefused)) throw error;
      for (const rest of CLI_NAMES.slice(entries.length)) {
        const state = entryState(input.bindir, rest, input.dir, input.platform);
        entries.push({
          name: rest,
          outcome: "refused",
          target: state.target,
          error: error.message,
        });
      }
      return { entries, stopped: error.message };
    }
  }
  return { entries, stopped: null };
}

/**
 * Removes the launcher folder. The caller removes the entries that lead to
 * it first, so nothing is left dangling, and holds the launcher's lock: the
 * lock folder and its token beside the launcher folder go only with that
 * lock's release, which leaves them to a holder that took the lock over.
 */
export function removeLauncherFolder(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
}
