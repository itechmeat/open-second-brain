/**
 * The pure human-view target resolution and its portable config read.
 * Lives in the rules module so portable callers (the view-folder guard)
 * receive platform directories and config data explicitly; `view/target.ts`
 * keeps the host wrappers and re-exports these names.
 */

import { posix, win32 } from "node:path";

import {
  discoverConfigAt,
  resolveDefaultConfigPath,
  type PlatformDirsEnv,
} from "../../paths/index.ts";
import { BRAIN_ROOT_REL } from "../path-constants.ts";
import { isPathInsideResolved } from "../../store/store-paths.ts";
import {
  VIEW_DEFAULT_DIR,
  VIEW_TARGET_CONFIG_KEY,
  VIEW_TARGET_ENV,
  VIEW_TARGET_OFF_VALUES,
} from "./view-names.ts";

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
