/**
 * The `cli_launcher` check of `o2b doctor` (design D2.16).
 *
 * Reports the launcher of a plugin-cache install as `o2b doctor` sees it:
 * whether the three entries lead to the launcher, the root its pointer
 * names and whether that root holds its scripts, the version the host's
 * record installs for the user, and why the record or a version folder is
 * not trusted when one is not. `ok` when all of that agrees; otherwise
 * `ok: false` with one message naming what differs. A machine whose
 * entries lead to a checkout, or has no entries, gets `ok` with a message
 * saying the launcher is not used: the entries are optional, and a
 * checkout never had a launcher.
 *
 * Pure in its inputs: the root, the machine's folders and the bin folder
 * arrive as options (the production defaults are the running code's root
 * and the process's own folders, its home as the environment names it),
 * and nothing here writes.
 */

import { lstatSync, readFileSync, type Stats } from "node:fs";
import { join } from "node:path";

import type { CheckResult } from "../types.ts";
import { machineEntry, readInstallRecord, type InstallRecord } from "./installed-version.ts";
import { installOrigin } from "./origin.ts";
import { isWindows, processDirsEnv, userBinDir, type PlatformDirsEnv } from "../platform-dirs.ts";
import {
  CLI_NAMES,
  LAUNCHER_FORMAT,
  launcherDir,
  launcherFileName,
  launcherScriptBody,
  POINTER_NAME,
  readLauncherFormat,
  samePath,
} from "../../cli/launcher-layout.ts";
import { entryState } from "../../cli/launcher-entries.ts";
import { pointerWorks, readPointer } from "../../cli/launcher.ts";

export const LAUNCHER_CHECK_NAME = "cli_launcher";

export interface LauncherCheckOptions {
  /** The running code's root, or `null` when it cannot be found. */
  readonly root: string | null;
  /**
   * The machine's folders; by default the running process's, with the home
   * as the environment names it (HOME, USERPROFILE on Windows).
   */
  readonly dirs?: PlatformDirsEnv;
  /** The bin folder of the entries; `~/.local/bin` by default. */
  readonly bindir?: string;
}

/** The root of the running code, or `null` when it cannot be found. */
export function runningRoot(): string | null {
  try {
    return installOrigin().root;
  } catch {
    return null;
  }
}

function notOk(message: string, fix?: string): CheckResult {
  return fix === undefined
    ? { name: LAUNCHER_CHECK_NAME, ok: false, message }
    : { name: LAUNCHER_CHECK_NAME, ok: false, message, fix };
}

function ok(message: string): CheckResult {
  return { name: LAUNCHER_CHECK_NAME, ok: true, message };
}

/** The entries that do not lead to the launcher folder, each as one clause. */
function entriesElsewhere(bindir: string, dir: string, platform: string): string[] {
  const clauses: string[] = [];
  for (const name of CLI_NAMES) {
    const state = entryState(bindir, name, dir, platform);
    if (state.kind === "launcher") continue;
    const entry = join(bindir, name);
    clauses.push(
      state.kind === "absent"
        ? `${entry} does not exist`
        : `${entry} leads to ${state.target ?? "a real file"}, not to the launcher ${dir}`,
    );
  }
  return clauses;
}

function anyEntry(bindir: string, dir: string, platform: string): boolean {
  return CLI_NAMES.some((name) => entryState(bindir, name, dir, platform).kind !== "absent");
}

function versionOf(folder: string): string {
  return folder.split(/[\\/]/).findLast((part) => part !== "") ?? folder;
}

/** What `lstat` sees of `path`, or `null` when it is not there. */
function statOf(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

/** The text of `path`, or `null` when it cannot be read. */
function textOf(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/**
 * What the launcher itself would refuse or fail on, though the entries lead
 * to it: a script missing, not a regular file, without its mode 0755 or,
 * in this version's format, with another body; on POSIX a folder or a
 * pointer another user could change, or a pointer that is a link, which
 * the script refuses to run (D2.8).
 */
function launcherFolderFaults(dir: string, platform: string): string[] {
  const found: string[] = [];
  // Modes mean something only for the POSIX form, read where the file
  // system keeps them.
  const posix = !isWindows({ platform }) && process.platform !== "win32";
  const format = readLauncherFormat(dir, platform);
  for (const name of CLI_NAMES) {
    const file = join(dir, launcherFileName(name, platform));
    const stat = statOf(file);
    if (stat === null || !stat.isFile()) {
      found.push(`the launcher script ${file} is missing or not a regular file`);
    } else if (posix && (stat.mode & 0o777) !== 0o755) {
      found.push(
        `the launcher script ${file} has mode ${(stat.mode & 0o777).toString(8)}, not 755`,
      );
    } else if (format === LAUNCHER_FORMAT && textOf(file) !== launcherScriptBody(name, platform)) {
      found.push(`the launcher script ${file} is not the one this version writes`);
    }
  }
  if (posix) {
    const folder = statOf(dir);
    const pointer = statOf(join(dir, POINTER_NAME));
    if (
      (folder !== null && (folder.mode & 0o022) !== 0) ||
      (pointer !== null && (pointer.isSymbolicLink() || (pointer.mode & 0o022) !== 0))
    ) {
      found.push(
        `the launcher folder ${dir} or its pointer could be changed by another user, or the pointer is a symbolic link, so the launcher runs nothing`,
      );
    }
  }
  return found;
}

/** What differs from a launcher in order, for a plugin-cache install. */
function differences(input: {
  readonly bindir: string;
  readonly dir: string;
  readonly platform: string;
  readonly record: InstallRecord;
  readonly trusted: string[];
}): string[] {
  const { bindir, dir, platform, record } = input;
  const found: string[] = [
    ...entriesElsewhere(bindir, dir, platform),
    ...launcherFolderFaults(dir, platform),
  ];
  const pointer = readPointer(dir, platform);
  if (pointer === null) {
    found.push(
      `the launcher folder ${dir} has no pointer the launcher can use (missing, not a regular file, or not one absolute path)`,
    );
    return found;
  }
  if (!pointerWorks(pointer, platform)) {
    found.push(`the pointer names ${pointer}, whose scripts folder holds no o2b script`);
  }
  const machine = machineEntry(record);
  if (machine !== null && !samePath(pointer, machine.installPath)) {
    found.push(
      `the pointer names ${pointer} (version ${versionOf(pointer)}) but the record installs ` +
        `${machine.version} for the user at ${machine.installPath}`,
    );
  }
  return found;
}

/**
 * The process's folders with the home as the environment names it (HOME,
 * USERPROFILE on Windows), as the board's verbs read it: Bun fixes
 * `os.homedir()` when the process starts, while the environment is the
 * one the process runs with now. With neither set, `os.homedir()`.
 */
function environmentDirs(): PlatformDirsEnv {
  const dirs = processDirsEnv();
  const named = dirs.env[isWindows(dirs) ? "USERPROFILE" : "HOME"];
  return named ? { ...dirs, home: named } : dirs;
}

/** The `cli_launcher` check. */
export function checkLauncher(options: LauncherCheckOptions): CheckResult {
  const dirs = options.dirs ?? environmentDirs();
  const bindir = options.bindir ?? userBinDir(dirs);
  const platform = dirs.platform;
  const dir = launcherDir(dirs);
  const { root } = options;
  if (root === null) {
    return notOk("the running code's root cannot be found, so the launcher cannot be checked");
  }
  if (dir === null) {
    return notOk(
      `the data folder ${dirs.env["XDG_DATA_HOME"] ?? dirs.home} lies under a plugin cache, so no launcher can live there`,
    );
  }
  if (!anyEntry(bindir, dir, platform)) {
    return ok(
      `no CLI entries in ${bindir}; the launcher is not used until \`o2b install-cli\` runs`,
    );
  }
  const record = readInstallRecord(root);
  const trusted = [
    ...(record.usable || record.text === null ? [] : [record.text]),
    ...record.skipped.map((s) => s.text),
  ];
  if (record.layout !== "plugin-cache") {
    const elsewhere = entriesElsewhere(bindir, dir, platform);
    if (elsewhere.length === 0) {
      return notOk(
        `the entries lead to the launcher ${dir}, but this code runs from ${root}, which is not a ` +
          "plugin-cache install; run `o2b install-cli` from this folder to point them at it",
        "o2b install-cli",
      );
    }
    return ok(
      `the entries lead to this install's own scripts, not to a launcher: the launcher is not used ` +
        `outside a plugin-cache install (${root})`,
    );
  }
  if (!record.usable) {
    return notOk(
      `the entries lead to the launcher ${dir}, but the installed version cannot be read: ${trusted.join("; ")}`,
    );
  }
  const found = differences({ bindir, dir, platform, record, trusted });
  if (found.length > 0) {
    const message = `the launcher is not in order: ${found.join("; ")}`;
    if (trusted.length > 0)
      return notOk(`${message}; not trusted: ${trusted.join("; ")}`, "o2b install-cli");
    return notOk(message, "o2b install-cli");
  }
  const pointer = readPointer(dir, platform) ?? "";
  const machine = machineEntry(record);
  return ok(
    `the entries lead to the launcher ${dir}; its pointer names ${pointer}` +
      (machine === null
        ? ""
        : `, the version ${machine.version} the record installs for the user`) +
      (trusted.length > 0 ? `; not trusted: ${trusted.join("; ")}` : ""),
  );
}
