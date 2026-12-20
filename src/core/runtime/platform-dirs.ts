/**
 * Per-user base directories for the files this tool owns, per platform.
 *
 * The computation is a fact of the kernel paths module
 * (`core/paths/platform-dirs.ts`), which takes an explicit environment
 * record and reads no process state. This host face keeps the
 * zero-argument forms that resolve against the running process and
 * delegates here, over the same layout: POSIX keeps the XDG layout with
 * `$HOME/.config`, `$HOME/.local/share`, `$HOME/.local/state`,
 * `$HOME/.cache` as defaults; Windows keeps `%LOCALAPPDATA%` when no
 * `XDG_*_HOME` variable wins. Not everything reads it yet: the codegraph
 * resync recipe emits a bash script that expands the state variable
 * itself at cron time on a POSIX host, where it agrees by construction.
 */

import { homedir } from "node:os";

import {
  APP_DIR_NAME,
  cacheBaseDir as cacheBaseDirFrom,
  configBaseDir as configBaseDirFrom,
  dataBaseDir as dataBaseDirFrom,
  decisionModelStateDir as decisionModelStateDirFrom,
  describeBaseDir as describeBaseDirFor,
  isWindows as isWindowsPlatform,
  noVaultRootFrom,
  stateBaseDir as stateBaseDirFrom,
  stateRootDir as stateRootDirFrom,
  userBinDir as userBinDirFrom,
  windowsLocalAppData as windowsLocalAppDataFrom,
  windowsRoamingAppData as windowsRoamingAppDataFrom,
} from "../paths/index.ts";
import type { BaseKind, PlatformDirsEnv } from "../paths/index.ts";

export { APP_DIR_NAME };
export type { PlatformDirsEnv };

/** The running process as a {@link PlatformDirsEnv}. */
export function processDirsEnv(): PlatformDirsEnv {
  return { platform: process.platform, home: homedir(), env: process.env };
}

/** True on native Windows (not WSL, which reports `linux`). */
export function isWindows(source: Pick<PlatformDirsEnv, "platform"> = process): boolean {
  return isWindowsPlatform(source);
}

/** `%LOCALAPPDATA%`, or `%USERPROFILE%\AppData\Local` when unset. */
export function windowsLocalAppData(source: PlatformDirsEnv): string {
  return windowsLocalAppDataFrom(source);
}

/** `%APPDATA%` (Roaming), or `%USERPROFILE%\AppData\Roaming` when unset. */
export function windowsRoamingAppData(source: PlatformDirsEnv): string {
  return windowsRoamingAppDataFrom(source);
}

/** Base directory for user configuration: `$XDG_CONFIG_HOME`, else `%LOCALAPPDATA%` on Windows, else `$HOME/.config`. */
export function configBaseDir(source: PlatformDirsEnv = processDirsEnv()): string {
  return configBaseDirFrom(source);
}

/** Base directory for user data (`$XDG_DATA_HOME` / `%LOCALAPPDATA%` / `~/.local/share`). */
export function dataBaseDir(source: PlatformDirsEnv = processDirsEnv()): string {
  return dataBaseDirFrom(source);
}

/** Base directory for user state (`$XDG_STATE_HOME` / `%LOCALAPPDATA%` / `~/.local/state`). */
export function stateBaseDir(source: PlatformDirsEnv = processDirsEnv()): string {
  return stateBaseDirFrom(source);
}

/** Base directory for user cache (`$XDG_CACHE_HOME` / `%LOCALAPPDATA%` / `~/.cache`). */
export function cacheBaseDir(source: PlatformDirsEnv = processDirsEnv()): string {
  return cacheBaseDirFrom(source);
}

/**
 * This tool's own root under the state base directory:
 * `<stateBaseDir>/open-second-brain`.
 */
export function stateRootDir(source: PlatformDirsEnv = processDirsEnv()): string {
  return stateRootDirFrom(source);
}

/** Machine-side state directory for the decision-model feature. */
export function decisionModelStateDir(source: PlatformDirsEnv = processDirsEnv()): string {
  return decisionModelStateDirFrom(source);
}

/** Directory `o2b install-cli` publishes launchers into: `~/.local/bin` on every platform. */
export function userBinDir(source: PlatformDirsEnv = processDirsEnv()): string {
  return userBinDirFrom(source);
}

/** The same directories written for humans, with the variables unexpanded. */
export function describeBaseDir(kind: BaseKind, platform: string = process.platform): string {
  return describeBaseDirFor(kind, platform);
}

/**
 * The stand-in vault path of a machine with no vault: a path below the
 * state root that is never created.
 */
export function noVaultRoot(): string {
  return noVaultRootFrom(processDirsEnv());
}
