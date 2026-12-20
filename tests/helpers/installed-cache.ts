/**
 * The fixture of a fake Claude Code plugin install (design D8, "Fixture
 * rules"): a temporary home with `<home>/.claude/plugins/cache/<marketplace>/
 * <plugin>/`, its install record `<home>/plugins/installed_plugins.json`
 * and version folders. One fixture for every reader of the installed
 * version (the reader's own tests, the launcher and its pointer, the
 * outdated-server guard and the notice to an outdated session), so no test
 * reads the real home, the real record or the real data folder.
 *
 * The record is found from the code root a test passes. A version folder
 * made by {@link PluginCache.install} holds a `package.json` naming the
 * package at the folder's version; one made by {@link LauncherMachine.folder}
 * also holds the three scripts, which print their root, their arguments and
 * their standard input and exit as the environment names. A test that runs
 * a hook or a server from the cache copies the code into it with
 * {@link copyCodeInto}.
 */

import { chmodSync, cpSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { CLI_NAMES } from "../../src/core/install/launcher-layout.ts";

/** The three commands of the bin folder, as `src/cli/launcher-layout.ts` names them. */
export { CLI_NAMES };
import type { PlatformDirsEnv } from "../../src/core/runtime/platform-dirs.ts";

/** The package's name, as a version folder's `package.json` carries it. */
export const PACKAGE_NAME = "open-second-brain";
/** The record's key for the fixture's cache: `<plugin>@<marketplace>`. */
export const CACHE_KEY = "open-second-brain@open-second-brain";
const MARKETPLACE = "open-second-brain";
const PLUGIN = "open-second-brain";
const HOME_FOLDER = ".claude";

/** One entry of the record, as the host writes it. */
export interface RecordEntry {
  readonly scope: string;
  readonly installPath: string;
  readonly projectPath?: string;
  readonly version?: string;
}

/** The record of a plugin cache, keyed `<plugin>@<marketplace>`. */
export type RecordEntries = readonly RecordEntry[] | Record<string, readonly RecordEntry[]>;

/** A plugin cache under a Claude Code home: version folders and the record. */
export interface PluginCache {
  /** The folder every path of the fixture lies under. */
  readonly root: string;
  /** The Claude Code home. */
  readonly home: string;
  /** `<home>/.claude/plugins/cache/<marketplace>/<plugin>`, which holds the version folders. */
  readonly pluginFolder: string;
  /** `<home>/.claude/plugins/installed_plugins.json`. */
  readonly recordPath: string;
  /** The root of version folder `version`, made or not. */
  rootOf(version: string): string;
  /**
   * Makes the version folder `folder` with a `package.json` naming the
   * package at `version` (the folder's name by default), and gives its root.
   */
  install(folder: string, version?: string): string;
  /** Writes the record with `entries` under the plugin's key (or under their own keys). */
  record(entries: RecordEntries): void;
  /** Writes the record as raw text, for a record that does not parse. */
  writeRecord(text: string): void;
}

/** A whole temporary machine for the launcher, built on the same cache. */
export interface LauncherMachine {
  /** The folder every path of the fixture lies under. */
  readonly tmp: string;
  /** The user's home of the machine (`<tmp>/home`); its Claude Code home lies under it. */
  readonly home: string;
  /** `<home>/.claude/plugins/cache/<marketplace>/<plugin>` */
  readonly pluginFolder: string;
  /** `<home>/.claude/plugins/installed_plugins.json` */
  readonly recordPath: string;
  /** The root of version folder `version`, made or not. */
  rootOf(version: string): string;
  /** Writes the record with `entries` under the plugin's key. */
  record(entries: readonly RecordEntry[]): void;
  /** Writes the record as raw text, for a record that does not parse. */
  writeRecord(text: string): void;
  /** `~/.local/bin` of the machine. */
  readonly bin: string;
  /** The data folder (`$XDG_DATA_HOME`, `%LOCALAPPDATA%`). */
  readonly data: string;
  /** Reaches the fixture's home, data and bin folders on the given platform. */
  readonly dirs: PlatformDirsEnv;
  /** `open-second-brain/launcher` of the data folder, where the launcher is written. */
  readonly launcherDir: string;
  readonly projectA: string;
  readonly projectB: string;
  /** Makes the version folder `version` with its manifest and scripts, and gives its root. */
  folder(version: string): string;
}

/** Writes `<dir>/package.json` naming `name` at `version`. */
export function writePackage(dir: string, version: string, name = PACKAGE_NAME): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name, version, type: "module" }) + "\n",
  );
}

const SCRIPT = `#!/usr/bin/env bash
# a script of the fixture: prints its root, its arguments and its standard input, exits as told
printf '%s\\n' "$(dirname "$(dirname "$(realpath -- "$0")")")"
printf 'arg:%s\\n' "$@"
printf 'in:%s\\n' "$(cat)"
exit "\${FIXTURE_EXIT_CODE:-0}"
`;

/**
 * Makes the version folder `folder` under `pluginFolder`: a `package.json`
 * naming `name` (the package by default) at `version`, the folder's name by
 * default. Gives its root; the caller's folder may lie outside any cache.
 */
export function installVersionFolder(
  pluginFolder: string,
  folder: string,
  version = folder,
  name = PACKAGE_NAME,
): string {
  const dir = join(pluginFolder, folder);
  writePackage(dir, version, name);
  return dir;
}

/** The plugin cache under the Claude Code home `home`, with its folder and record paths. */
function cacheUnder(root: string, home: string): PluginCache {
  const pluginFolder = join(home, "plugins", "cache", MARKETPLACE, PLUGIN);
  const recordPath = join(home, "plugins", "installed_plugins.json");
  mkdirSync(pluginFolder, { recursive: true });
  const rootOf = (version: string): string => join(pluginFolder, version);
  const writeRecord = (text: string): void => writeFileSync(recordPath, text);
  return {
    root,
    home,
    pluginFolder,
    recordPath,
    rootOf,
    install(folder, version = folder) {
      return installVersionFolder(pluginFolder, folder, version);
    },
    record(entries) {
      const plugins: Record<string, unknown> = Array.isArray(entries)
        ? { [`${PLUGIN}@${MARKETPLACE}`]: entries }
        : (entries as Record<string, unknown>);
      writeRecord(JSON.stringify({ plugins }) + "\n");
    },
    writeRecord,
  };
}

/**
 * A plugin cache under `root` (`<root>/home/.claude`), for the readers of
 * the installed version: the record, the guard and the notice. Its
 * version folders hold a manifest and nothing else.
 */
export function makeInstalledCache(root: string, homeName = HOME_FOLDER): PluginCache {
  return cacheUnder(root, join(root, "home", homeName));
}

/**
 * A whole machine for the launcher: `mkTemp` is the caller's temp helper
 * (which removes the folder); the cache lies under the machine's home,
 * and a `PlatformDirsEnv` reaches the home, the data folder and the bin
 * folder on `platform`, so the Windows forms resolve on any host. Every
 * version folder made by {@link LauncherMachine.folder} holds scripts.
 */
export function makeLauncherMachine(
  mkTemp: (prefix: string) => string,
  platform = "linux",
): LauncherMachine {
  const tmp = realpathSync(mkTemp("o2b-launcher-"));
  const home = join(tmp, "home");
  const bin = join(home, ".local", "bin");
  const data = join(tmp, "data");
  const projectA = join(tmp, "projects", "a");
  const projectB = join(tmp, "projects", "b");
  for (const dir of [bin, data, projectA, projectB]) mkdirSync(dir, { recursive: true });
  // `%LOCALAPPDATA%` names the same folder, so a Windows `PlatformDirsEnv`
  // resolves its launcher folder on any host.
  const dirs: PlatformDirsEnv = {
    platform,
    home,
    env: { HOME: home, XDG_DATA_HOME: data, LOCALAPPDATA: data },
  };
  const cache = cacheUnder(tmp, join(home, HOME_FOLDER));
  const folder = (version: string): string => {
    const root = cache.install(version);
    mkdirSync(join(root, "scripts"), { recursive: true });
    for (const name of CLI_NAMES) {
      const file = join(root, "scripts", name);
      writeFileSync(file, SCRIPT);
      chmodSync(file, 0o755);
      // The Windows form the `.cmd` launcher hands over to.
      writeFileSync(join(root, "scripts", `${name}.cmd`), "@echo off\r\necho %~dp0 %*\r\n");
    }
    return root;
  };
  return {
    tmp,
    home,
    pluginFolder: cache.pluginFolder,
    recordPath: cache.recordPath,
    rootOf: cache.rootOf,
    record: cache.record,
    writeRecord: cache.writeRecord,
    bin,
    data,
    dirs,
    launcherDir: join(data, "open-second-brain", "launcher"),
    projectA,
    projectB,
    folder,
  };
}

/** The host's `user` entry for a version folder, at `version` when the host names one. */
export function userEntry(installPath: string, version?: string): RecordEntry {
  return { scope: "user", installPath, ...(version !== undefined ? { version } : {}) };
}

/** The host's `project` entry for a version folder in a project folder. */
export function projectEntry(
  installPath: string,
  projectPath: string,
  version?: string,
): RecordEntry {
  return {
    scope: "project",
    installPath,
    projectPath,
    ...(version !== undefined ? { version } : {}),
  };
}

/** The repository this test runs from. */
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * Copies this repository's `src` and `hooks` into `folder` with a
 * `package.json` of `version`, and links its `node_modules`, so a hook run
 * from there has that folder as its own code root and runs `version`.
 */
export function copyCodeInto(folder: string, version: string): void {
  mkdirSync(folder, { recursive: true });
  for (const part of ["src", "hooks"]) {
    cpSync(join(REPO, part), join(folder, part), { recursive: true });
  }
  writePackage(folder, version);
  symlinkSync(
    realpathSync(join(REPO, "node_modules")),
    join(folder, "node_modules"),
    process.platform === "win32" ? "junction" : "dir",
  );
}
