/**
 * Where the human view is written (spec `human-view` "Configurable
 * target"): a folder inside the vault, any other folder, or none.
 *
 * The target comes from `OPEN_SECOND_BRAIN_VIEW_TARGET`, then the
 * `view_target` machine-config key, then the default: the `o2b-memory`
 * folder of the vault the machine config names (`vault`). With none of
 * them, or with `none` (or `off`) as the value, there is no view, and
 * every brain operation still works. It is device-local config because a
 * folder path differs per machine, and only the view writer reads it. A
 * relative config value anchors to the config file's directory, the way
 * `store_root` does.
 *
 * A target inside the store root is refused: the store holds records
 * only, and a page written into a synced partition would reach every
 * machine as a file the readers do not know. The vault is a valid target,
 * except its `Brain/` tree. Paths are built with the rules of the
 * source's platform, so a resolver handed another platform's source
 * answers as that platform would.
 *
 * The calculation here takes its source explicitly and reads no process
 * state; the host reader in `core/config.ts` supplies the running
 * process's source and re-exports the same names.
 */

import { posix, win32 } from "node:path";

import { BRAIN_ROOT_REL } from "../fs/index.ts";
import { isPathInsideResolved } from "../fs/index.ts";
import { VIEW_TARGET_ENV } from "./config-values.ts";
import { discoverConfigAt, resolveDefaultConfigPath } from "./config-file.ts";
import type { PlatformDirsEnv } from "./platform-dirs.ts";

/**
 * Machine-config key that names the human view folder. No key: the
 * vault's {@link VIEW_DEFAULT_DIR} when the config names a vault, else no
 * view; `none` or `off`: no view.
 */
export const VIEW_TARGET_CONFIG_KEY = "view_target";

/**
 * The view folder of a machine whose config names a vault and no
 * `view_target`: this folder of the vault. Not `Brain/`, which stays the
 * legacy tree's name until the legacy tree leaves, and is read by every
 * release before the brain store.
 */
export const VIEW_DEFAULT_DIR = "o2b-memory";

/** The default view folder of release 2.0.1 and before. The view writer
 * renames it to {@link VIEW_DEFAULT_DIR} on update, on the machine that
 * writes the view, and only when the folder holds pages the view wrote.
 */
export const LEGACY_VIEW_DEFAULT_DIR = "brain-view";

/** `view_target` values that turn the human view off (case-insensitive). */
export const VIEW_TARGET_OFF_VALUES: ReadonlyArray<string> = Object.freeze(["none", "off"]);

export type ViewTargetOrigin = "env" | "config" | "default";

export interface ViewTarget {
  readonly dir: string;
  readonly origin: ViewTargetOrigin;
}

/** A configured view folder the view writer cannot use. */
export class ViewTargetError extends Error {
  /** The refused folder and the setting that named it. */
  readonly target: { readonly path: string; readonly origin: ViewTargetOrigin };
  constructor(message: string, target: { path: string; origin: ViewTargetOrigin }) {
    super(message);
    this.target = target;
    this.name = "ViewTargetError";
  }
}

/** What the target is resolved from: the environment, the home folder and the machine config. */
export interface ViewTargetSource {
  readonly platform: string;
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Parsed machine config (`key: value`). */
  readonly config: Readonly<Record<string, string>>;
  /** Path of the machine config file; a relative value anchors to its directory. */
  readonly configPath: string;
}

/**
 * The resolved view folder operations host code hands to portable
 * callers: the folder the machine config names, and the checked target
 * of a store. A portable module receives this record from its caller and
 * reads no environment or configuration file itself.
 */
export interface ViewTargetHost {
  /** The platform of this process (`process.platform`). */
  readonly platform: string;
  /** The configured view folder of this process at `configPath`, or `null` when none. */
  configuredViewTargetDir(configPath?: string): string | null;
  /** The checked view folder of `storeRoot` and `vault`, or `null` when none. */
  resolveViewTargetDir(
    storeRoot: string,
    configPath: string | undefined,
    vault: string | null,
  ): string | null;
}

/** The path rules of the source's platform, not the host's (as `store-paths.ts` does). */
function pathsFor(platform: string): typeof posix {
  return platform === "win32" ? win32 : posix;
}

function expandHome(value: string, source: ViewTargetSource): string {
  if (value === "~") return source.home;
  if (value.startsWith("~/") || (source.platform === "win32" && value.startsWith("~\\"))) {
    return pathsFor(source.platform).join(source.home, value.slice(2));
  }
  return value;
}

function settingName(origin: ViewTargetOrigin): string {
  if (origin === "env") return `the ${VIEW_TARGET_ENV} environment variable`;
  if (origin === "default") return `the default, the vault's ${VIEW_DEFAULT_DIR} folder`;
  return `\`${VIEW_TARGET_CONFIG_KEY}\` in the machine config`;
}

function turnedOff(value: string): boolean {
  return VIEW_TARGET_OFF_VALUES.includes(value.toLowerCase());
}

/** The vault the machine config names (`vault`), resolved, or null. */
function configuredVault(source: ViewTargetSource): string | null {
  const vault = source.config["vault"]?.trim();
  if (!vault) return null;
  const paths = pathsFor(source.platform);
  const expanded = expandHome(vault, source);
  return paths.isAbsolute(expanded) ? paths.normalize(expanded) : null;
}

/**
 * The view folder `source` names, without checking it: `null` when none
 * is configured. {@link resolveViewTargetFrom} adds the store check.
 */
export function configuredViewTarget(source: ViewTargetSource): ViewTarget | null {
  const paths = pathsFor(source.platform);
  const env = source.env[VIEW_TARGET_ENV]?.trim();
  if (env) {
    if (turnedOff(env)) return null;
    return { dir: paths.resolve(expandHome(env, source)), origin: "env" };
  }
  const configured = source.config[VIEW_TARGET_CONFIG_KEY]?.trim();
  if (configured && turnedOff(configured)) return null;
  if (!configured) {
    // A machine with a vault and no word about the view gets one, in the
    // vault, so the pages appear where the person already looks.
    const vault = configuredVault(source);
    return vault === null ? null : { dir: paths.join(vault, VIEW_DEFAULT_DIR), origin: "default" };
  }
  const expanded = expandHome(configured, source);
  return {
    dir: paths.isAbsolute(expanded)
      ? paths.normalize(expanded)
      : paths.resolve(paths.dirname(source.configPath), expanded),
    origin: "config",
  };
}

/**
 * The view folder `source` names, or `null` when none is configured.
 * Throws {@link ViewTargetError} when it lies inside the store root, or
 * inside the `Brain/` tree of `vault`: a switched machine writes no byte
 * there, and the migration and the removal scan it.
 */
export function resolveViewTargetFrom(
  source: ViewTargetSource,
  storeRoot: string,
  vault: string | null = null,
): ViewTarget | null {
  const target = configuredViewTarget(source);
  if (target === null) return null;
  if (
    vault !== null &&
    isPathInsideResolved(
      target.dir,
      pathsFor(source.platform).join(vault, BRAIN_ROOT_REL),
      source.platform,
    )
  ) {
    throw new ViewTargetError(
      `the human view folder ${target.dir} (from ${settingName(target.origin)}) is inside the ` +
        `vault's ${BRAIN_ROOT_REL}/ tree, which belongs to the brain. Point the view at another ` +
        `folder of the vault, outside ${BRAIN_ROOT_REL}/`,
      { path: target.dir, origin: target.origin },
    );
  }
  if (isPathInsideResolved(target.dir, storeRoot, source.platform)) {
    throw new ViewTargetError(
      `the human view folder ${target.dir} (from ${settingName(target.origin)}) is inside the ` +
        `brain store ${storeRoot}; the store holds records only. Point the view at a folder ` +
        "outside the store, for example one inside the vault",
      { path: target.dir, origin: target.origin },
    );
  }
  return target;
}

/**
 * The view folder resolved from an explicit environment record and config
 * path, without the store check: what the view-folder guard reads. Throws
 * {@link ConfigReadError} when the config file exists but cannot be read.
 */
export function configuredViewTargetDirWith(
  source: PlatformDirsEnv,
  configPath?: string,
): string | null {
  const path = configPath ?? resolveDefaultConfigPath(source);
  const config = discoverConfigAt(path).data;
  return (
    configuredViewTarget({
      platform: source.platform,
      home: source.home,
      env: source.env,
      config,
      configPath: path,
    })?.dir ?? null
  );
}
