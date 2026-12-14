/**
 * `o2b install-cli` on native Windows: `.cmd` launchers instead of symlinks.
 *
 * A symlink on Windows needs Developer Mode or an elevated token, and
 * `cmd.exe` cannot run the bash launchers a POSIX symlink would point at.
 * So each CLI name gets a three-line batch file in the bin directory that
 * hands over to the checkout's own `scripts\<name>.cmd`:
 *
 *     @echo off
 *     rem open-second-brain launcher -> C:\...\scripts\o2b.cmd
 *     "C:\...\scripts\o2b.cmd" %*
 *
 * Jumping to another batch file without `call` transfers control, so the
 * target's exit code and stdin (the MCP stdio stream) pass straight
 * through. The `rem` line is the ownership marker: it is how install and
 * uninstall tell a launcher this tool wrote from a file somebody else put
 * there, the job `readlink` does on POSIX. The policy mirrors the symlink
 * one exactly - create, repoint our own stale launcher, refuse a foreign
 * file, uninstall only a launcher that points into this checkout or into
 * the launcher folder of a plugin-cache install (`launcher.ts`), which
 * `o2b install-cli` of a checkout reclaims and `--remove-cli` removes first.
 */

import { existsSync, mkdirSync, unlinkSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

import { atomicWriteFileSync } from "../core/fs-atomic.ts";
import {
  LAUNCHER_MARKER,
  launcherTarget,
  launcherText,
} from "../core/install/launcher-entry-state.ts";
import { within } from "../core/install/launcher-layout.ts";
import type { InstallResult, UninstallResult } from "../core/types.ts";

/** File name of the launcher for CLI name `name`. */
export function launcherFileName(name: string): string {
  return `${name}.cmd`;
}

/**
 * The launcher body that hands over to `target`. CRLF: it is a batch file.
 *
 * cmd.exe expands `%` on every line it runs, quotes or not, so a `%` in
 * the checkout path is doubled on the command line (`%%` is a literal
 * `%`). The marker line keeps the path as it is: `rem` runs nothing, and
 * the marker is read back as text by {@link launcherTarget}.
 */
export function launcherBody(target: string): string {
  return [
    "@echo off",
    `${LAUNCHER_MARKER}${target}`,
    `"${target.replaceAll("%", "%%")}" %*`,
    "",
  ].join("\r\n");
}

/**
 * Whether `file` holds exactly the body this version writes for `target`.
 * The marker names the target; the command line below it is what runs.
 */
function isCurrentBody(file: string, target: string): boolean {
  return launcherText(file) === launcherBody(target);
}

function samePath(a: string, b: string): boolean {
  // NTFS is case-insensitive; compare the way the filesystem does.
  return resolve(a).toLowerCase() === resolve(b).toLowerCase();
}

/** `<anything>\scripts\<name>.cmd` - a launcher target from some O2B checkout. */
function looksLikeO2bLauncherTarget(target: string, name: string): boolean {
  const parts = resolve(target).split(sep);
  return (
    parts[parts.length - 1]?.toLowerCase() === launcherFileName(name).toLowerCase() &&
    parts[parts.length - 2]?.toLowerCase() === "scripts"
  );
}

/** Where the checkout's own `scripts\<name>.cmd` lives, or `null` if absent. */
function sourceFor(scriptsDir: string, name: string): string | null {
  const path = join(scriptsDir, launcherFileName(name));
  return existsSync(path) ? resolve(path) : null;
}

function write(file: string, target: string): void {
  mkdirSync(dirname(file), { recursive: true });
  atomicWriteFileSync(file, launcherBody(target));
}

export function installCliWindows(
  names: ReadonlyArray<string>,
  scriptsDir: string,
  dir: string,
  launcherDir: string | null = null,
): InstallResult {
  mkdirSync(dir, { recursive: true });
  const outcomes: Array<readonly [string, string]> = [];
  const errors: string[] = [];

  for (const name of names) {
    const file = join(dir, launcherFileName(name));
    const source = sourceFor(scriptsDir, name);
    if (source === null) {
      const msg = `error: launcher 'scripts\\${launcherFileName(name)}' not found in ${scriptsDir}`;
      outcomes.push([name, msg]);
      errors.push(msg);
      continue;
    }
    const current = launcherTarget(file);
    const leadsToLauncher =
      current !== null && launcherDir !== null && within(launcherDir, current);
    try {
      if (current !== null && samePath(current, source) && isCurrentBody(file, current)) {
        outcomes.push([name, `exists: ${file} → ${source}`]);
      } else if (current !== null && samePath(current, source)) {
        // Ours and pointing here, but not the body this version writes (an
        // older format, or a hand-edited command line): rewrite it.
        write(file, source);
        outcomes.push([name, `updated: ${file} → ${source}`]);
      } else if (leadsToLauncher) {
        // The launcher of a plugin-cache install: the entries follow its
        // pointer; from a checkout they follow the checkout. The launcher
        // folder itself is left in place.
        write(file, source);
        outcomes.push([
          name,
          `repointed: ${file} → ${source} (launcher folder ${launcherDir} left in place)`,
        ]);
      } else if (
        current !== null &&
        (!existsSync(current) || looksLikeO2bLauncherTarget(current, name))
      ) {
        write(file, source);
        outcomes.push([name, `repointed: ${file} → ${source}`]);
      } else if (current !== null) {
        const msg = `error: ${file} already points to ${current} (not an Open Second Brain launcher), not overwriting`;
        outcomes.push([name, msg]);
        errors.push(msg);
      } else if (existsSync(file)) {
        const msg = `error: ${file} exists and is not an Open Second Brain launcher, not overwriting`;
        outcomes.push([name, msg]);
        errors.push(msg);
      } else {
        write(file, source);
        outcomes.push([name, `created: ${file} → ${source}`]);
      }
    } catch (exc) {
      const msg = `error: could not write launcher ${file}: ${(exc as Error).message ?? exc}`;
      outcomes.push([name, msg]);
      errors.push(msg);
    }
  }
  return { bindir: dir, outcomes, errors };
}

export function uninstallCliWindows(
  names: ReadonlyArray<string>,
  scriptsDir: string,
  dir: string,
  launcherDir: string | null = null,
): UninstallResult {
  const outcomes: Array<readonly [string, string]> = [];
  const errors: string[] = [];
  const root = resolve(scriptsDir).toLowerCase();
  for (const name of names) {
    const file = join(dir, launcherFileName(name));
    if (!existsSync(file)) {
      outcomes.push([name, `skipped: ${file} does not exist`]);
      continue;
    }
    const current = launcherTarget(file);
    if (current === null) {
      outcomes.push([
        name,
        `skipped: ${file} is not an Open Second Brain launcher — refusing to remove`,
      ]);
      continue;
    }
    const intoLauncher = launcherDir !== null && within(launcherDir, current);
    if (
      !intoLauncher &&
      !resolve(current)
        .toLowerCase()
        .startsWith(root + sep)
    ) {
      outcomes.push([name, `skipped: ${file} points to ${current}, not this checkout`]);
      continue;
    }
    try {
      unlinkSync(file);
      outcomes.push([name, `removed: ${file}`]);
    } catch (exc) {
      const msg = `error: could not remove ${file}: ${(exc as Error).message ?? exc}`;
      outcomes.push([name, msg]);
      errors.push(msg);
    }
  }
  return { bindir: dir, outcomes, errors };
}
