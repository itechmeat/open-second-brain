/**
 * What an entry of the bin folder is (design D2.9), as both the publication
 * step of the command line and the installation check of `o2b doctor`
 * judge it: absent, a real file, the launcher's, a script of a plugin-cache
 * install, or something else. On Windows an entry is the `.cmd` launcher
 * form `src/cli/install-cli-windows.ts` writes, whose marker line names its
 * target; this file reads that marker back. Nothing here writes.
 */

import { existsSync, lstatSync, readlinkSync, realpathSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

import { readRegularHead } from "../board/regular-file.ts";
import { isWindows } from "../runtime/platform-dirs.ts";
import { launcherFileName, realOrResolved, samePath, within } from "./launcher-layout.ts";
import { underPluginCache } from "./origin.ts";

/** The first words of the ownership marker line. */
export const LAUNCHER_MARKER = "rem open-second-brain launcher -> ";

/** The largest `.cmd` launcher read back: the ones this tool writes are a few hundred bytes. */
const LAUNCHER_CMD_MAX_BYTES = 64 * 1024;

/**
 * The text of `file` when it is a regular file (a link followed only to
 * one) of at most {@link LAUNCHER_CMD_MAX_BYTES}, opened without waiting;
 * `null` otherwise. The session start reads the entries of the bin folder
 * in a hook, so a FIFO or a flood at an entry's name is no launcher of
 * ours and is never waited on or read whole.
 */
export function launcherText(file: string): string | null {
  const text = readRegularHead(file, LAUNCHER_CMD_MAX_BYTES + 1, LAUNCHER_CMD_MAX_BYTES + 1);
  return text === null || Buffer.byteLength(text) > LAUNCHER_CMD_MAX_BYTES ? null : text;
}

/**
 * The target a launcher this tool wrote points at, or `null` when `file`
 * is absent, unreadable, no regular file under the cap, or not one of ours.
 */
export function launcherTarget(file: string): string | null {
  const text = launcherText(file);
  if (text === null) return null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith(LAUNCHER_MARKER)) {
      const target = line.slice(LAUNCHER_MARKER.length).trim();
      return target.length > 0 ? target : null;
    }
  }
  return null;
}

/** What an entry of the bin folder is. */
export type EntryKind = "absent" | "file" | "launcher" | "cache-script" | "other";

export interface EntryState {
  readonly kind: EntryKind;
  /** The absolute path the entry names, or `null` for an absent entry or a real file. */
  readonly target: string | null;
  /** Whether the entry names an Open Second Brain `scripts/<name>` of some install, cache or not. */
  readonly o2b: boolean;
  /** Whether the entry's target does not exist, so the entry is dangling. */
  readonly dangling: boolean;
}

/** `<anything>/scripts/<name>`: the entry an earlier release of this product wrote. */
function looksLikeScript(target: string, name: string, platform: string): boolean {
  const parts = resolve(target).split(sep);
  return (
    parts.at(-1)?.toLowerCase() === launcherFileName(name, platform).toLowerCase() &&
    parts.at(-2)?.toLowerCase() === "scripts"
  );
}

const ABSENT: EntryState = { kind: "absent", target: null, o2b: false, dangling: false };
const FILE: EntryState = { kind: "file", target: null, o2b: false, dangling: false };

/**
 * The state of the POSIX entry `link`, named `name` (a command name, or
 * the file name a listing of the bin folder gives).
 */
export function posixEntryState(link: string, name: string, launcherDir: string): EntryState {
  let raw: string;
  try {
    if (!lstatSync(link).isSymbolicLink()) return FILE;
    raw = readlinkSync(link);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? ABSENT
      : { kind: "other", target: null, o2b: false, dangling: false };
  }
  const target = resolve(dirname(link), raw);
  let real: string | null = null;
  try {
    real = realpathSync(link);
  } catch {
    // dangling
  }
  const dangling = real === null || !existsSync(real);
  const o2b = looksLikeScript(target, name, "linux");
  const state = (kind: EntryKind): EntryState => ({ kind, target, o2b, dangling });
  if (
    samePath(target, join(launcherDir, name)) ||
    within(launcherDir, target) ||
    (real !== null && within(realOrResolved(launcherDir), real))
  ) {
    return state("launcher");
  }
  return state(o2b && underPluginCache(target) ? "cache-script" : "other");
}

/**
 * The state of the Windows entry `file`, the `.cmd` launcher of the
 * command `name`, or of a file a listing of the bin folder gives, whose
 * command is not known (`null`): it is judged by its marker as it is.
 */
export function windowsEntryState(
  file: string,
  name: string | null,
  launcherDir: string,
): EntryState {
  if (!existsSync(file)) return ABSENT;
  const target = launcherTarget(file);
  if (target === null) return FILE;
  const o2b = name !== null && looksLikeScript(target, name, "win32");
  const state = (kind: EntryKind): EntryState => ({
    kind,
    target,
    o2b,
    dangling: !existsSync(target),
  });
  if (
    (name !== null && samePath(target, join(launcherDir, launcherFileName(name, "win32")))) ||
    within(launcherDir, target)
  ) {
    return state("launcher");
  }
  return state(o2b && underPluginCache(target) ? "cache-script" : "other");
}

/**
 * What the entry `name` of `bindir` is, with the launcher folder at
 * `launcherDir`: absent, a real file, the launcher's, a script of a
 * plugin-cache install, or something else.
 */
export function entryState(
  bindir: string,
  name: string,
  launcherDir: string,
  platform: string,
): EntryState {
  return isWindows({ platform })
    ? windowsEntryState(join(bindir, launcherFileName(name, "win32")), name, launcherDir)
    : posixEntryState(join(bindir, name), name, launcherDir);
}
