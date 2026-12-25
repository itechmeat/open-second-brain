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
 * except its `Brain/` tree and its folders of version control and keys.
 * Paths are built with the rules of the
 * source's platform, so a resolver handed another platform's source
 * answers as that platform would.
 *
 * The calculation here takes its source explicitly and reads no process
 * state; the host reader in `core/config.ts` supplies the running
 * process's source and re-exports the same names.
 *
 * The file also holds the names of the pages and folders the view writes
 * and the checks of a page path, which the view and the guard of the note
 * tools must agree on. `pageFileInside` and `retiringPageFile` read the
 * file system: they look for links on the way to the page. Every other
 * check here reads its arguments alone.
 */

import { lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, resolve, sep, win32 } from "node:path";

import {
  BRAIN_ROOT_REL,
  inCoreFolder,
  inVault,
  relativeInside,
  isPathInsideResolved,
} from "../fs/index.ts";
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

/** Whether `dir` lies in the fixed core of `vault`, as written or where its links lead. */
function inCoreOf(vault: string, dir: string, platform: string): boolean {
  if (inCoreFolder(relativeInside(dir, vault, platform) ?? "")) return true;
  // Links of another platform's paths cannot be read here.
  return platform === process.platform && inCoreFolder(inVault(vault, dir) ?? "");
}

/**
 * The view folder `source` names, or `null` when none is configured.
 * Throws {@link ViewTargetError} when it lies inside the store root, or
 * inside the `Brain/` tree of `vault`: a switched machine writes no byte
 * there, and the migration and the removal scan it. A version control or
 * key folder of `vault` is refused too, by its name and through a link.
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
  if (vault !== null && inCoreOf(vault, target.dir, source.platform)) {
    throw new ViewTargetError(
      `the human view folder ${target.dir} (from ${settingName(target.origin)}) lies in a version ` +
        "control or key folder of the vault, where no page is written. Point the view at another " +
        "folder",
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

/** The profile page: who the owner is, only the rules about the owner as a person. */
export const VIEW_ABOUT_ME_PAGE = "about-me.md";

/** Every confirmed rule, by whom it is about (the person, a project, the environment). */
export const VIEW_RULES_PAGE = "rules.md";

/** The decisions page. */
export const VIEW_DECISIONS_PAGE = "decisions.md";

/** Folder of the decisions pages per year, `decisions/<YYYY>.md`: decisions older than the window. */
export const VIEW_DECISIONS_DIR = "decisions";

/**
 * The pulse board's page: rendered from the board's device-local
 * snapshot (`src/core/view/pulse-page.ts`), read-only, never read back
 * as data.
 */
export const VIEW_PULSE_PAGE = "pulse.md";

/** Folder of the weekly history pages, `history/<YYYY>-W<ww>.md`. */
export const VIEW_HISTORY_DIR = "history";

/**
 * Folder of the topic pages: `topics/<name>/<name>.md` and its archive
 * `topics/<name>/<name> archive.md`, `<name>` the slug of the topic's first
 * title (`topic-pages.ts` `topicFolders`).
 */
export const VIEW_TOPICS_DIR = "topics";

/**
 * The page of one topic as an earlier release named it, in a folder
 * `topics/<YYYY-MM-DD>-<slug>/`: recognized only to retire it (and to move
 * the user's files out of its folder).
 */
export const VIEW_TOPIC_PAGE = "topic.md";

/**
 * What a topic's archive page adds to the topic's name: `<name>-archive.md`.
 * No space: the first line's marker is a space-separated list of
 * `key=value` fields, and a recovery command names the page as one word.
 */
export const VIEW_TOPIC_ARCHIVE_SUFFIX = "-archive";

/**
 * The archive suffix this release first wrote (`<name> archive.md`), never
 * released: such a page is recognized only to retire it.
 */
export const VIEW_TOPIC_ARCHIVE_SUFFIX_SPACED = " archive";

/** The companion archive of a topic page as an earlier release named it (see {@link VIEW_TOPIC_PAGE}). */
export const VIEW_TOPIC_ARCHIVE_PAGE = "archive.md";

/**
 * Folder of the project hub pages, `hubs/<name>.md`: one page per project
 * whose shared topics the view renders, `<name>` the project key
 * (`project-hubs.ts`). Not `projects/`: a vault's own notes often keep
 * that folder, and a view written at the vault root shares its folders.
 */
export const VIEW_PROJECTS_DIR = "hubs";

/** Folder of the research report pages, `reports/<entry>.md`. */
export const VIEW_REPORTS_DIR = "reports";

/** Folder of the source summary pages, `sources/<entry>.md`. */
export const VIEW_SOURCES_DIR = "sources";

/** The folder of the view in the device state of a store; `core/topics` keeps the writer role there too. */
export const VIEW_STATE_DIR = "view";
/** Extension of every view page. */
export const VIEW_PAGE_EXT = ".md";

/**
 * Prefix of the view writer's own short-lived files in the view folder: the
 * new page before its rename and the replaced page right after it. A sync
 * setup should ignore names that start with it.
 */
export const VIEW_TEMP_PREFIX = ".o2b-view-";

/**
 * The board family's names in the view folder (change task-board, design
 * D13 "Owned names", D18, D22): the common board, its base, the folder of
 * item notes and the folder of project pages. With a name already taken
 * the family uses each with {@link VIEW_BOARD_PREFIX} for good ("A name
 * already taken"). Membership is decided by `isBoardFamilyPath`
 * (`board-names.ts`), never by these names alone.
 */
export const VIEW_BOARD_PAGE = "board.md";

export const VIEW_BOARD_BASE = "board.base";

export const VIEW_BOARD_CARDS_DIR = "board-cards";

export const VIEW_BOARD_PROJECTS_DIR = "board-projects";

export const VIEW_BOARD_PREFIX = "o2b-";

/*
 * The only page paths the view writer ever touches on disk. A page path
 * comes from store records any device that syncs `shared` can write, so it
 * is checked twice before any file operation:
 *
 *  1. against the exact shape the renderer produces for its folders
 *     (`topics/<name>/<name>.md` and `<name>-archive.md`, and the names
 *     an earlier release gave them, `topics/<YYYY-MM-DD>-<slug>/topic.md`
 *     and `archive.md`, `hubs/<name>.md`, `reports/<entry>.md`,
 *     `sources/<entry>.md`, `decisions/<YYYY>.md`): forward slashes only,
 *     no `..`, no backslash, no empty segment, no drive or root;
 *  2. by resolving it under the view folder and requiring the result to
 *     stay strictly inside that folder, on the host's own path rules, as
 *     text and on disk (no symbolic link below the view folder, and the
 *     real path of the page's folder inside the real view folder).
 *
 * A path that fails either check is never read, captured, ingested,
 * moved or removed.
 */

/** A topic folder: a slug of letters and digits of any script, hyphen-joined. */
const TOPIC_FOLDER_RE = /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u;
/** A topic folder as an earlier release named it: the creation day, then the slug. */
const DATED_TOPIC_FOLDER_RE = /^\d{4}-\d{2}-\d{2}-[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u;
const DATED_TOPIC_PAGE_RE = /^(?:topic|archive)\.md$/;
/** A report or source entry file: the lane entry id the renderer accepts, then `.md`. */
const ENTRY_PAGE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*\.md$/;
/** A project hub page: a project key (letters, marks, digits joined by `-`), then `.md`. */
const HUB_PAGE_RE = /^[\p{L}\p{M}\p{N}]+(?:-[\p{L}\p{M}\p{N}]+)*\.md$/u;
/** A decisions year page: the year, then `.md`. */
const YEAR_PAGE_RE = /^\d{4}\.md$/;
/** Names Windows reserves for devices, refused with any extension. */
export const RESERVED_DEVICE_NAME_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

/** Whether `page` has the exact shape of a page the renderer writes in a retiring folder. */
export function isRetiringPageShape(page: string): boolean {
  if (page.includes("\\") || page.includes("\u0000")) return false;
  const parts = page.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return false;
  if (parts[0] === VIEW_TOPICS_DIR) {
    return parts.length === 3 && topicPageKind(parts[1]!, parts[2]!) !== null;
  }
  if (parts[0] === VIEW_DECISIONS_DIR) return parts.length === 2 && YEAR_PAGE_RE.test(parts[1]!);
  if (parts[0] === VIEW_PROJECTS_DIR) {
    return (
      parts.length === 2 &&
      parts[1]!.length <= 140 &&
      HUB_PAGE_RE.test(parts[1]!) &&
      !RESERVED_DEVICE_NAME_RE.test(parts[1]!)
    );
  }
  if (parts[0] === VIEW_REPORTS_DIR || parts[0] === VIEW_SOURCES_DIR) {
    return (
      parts.length === 2 &&
      parts[1]!.length <= 140 &&
      ENTRY_PAGE_RE.test(parts[1]!) &&
      !RESERVED_DEVICE_NAME_RE.test(parts[1]!)
    );
  }
  return false;
}

/**
 * What the file `name` in topic folder `folder` is: the topic's page
 * (`<folder>.md`, or `topic.md` in a dated folder of an earlier release),
 * its archive (`<folder> archive.md`, or `archive.md` there), or `null`.
 */
function topicPageKind(folder: string, name: string): "page" | "archive" | null {
  if (!TOPIC_FOLDER_RE.test(folder)) return null;
  if (name === `${folder}${VIEW_PAGE_EXT}`) return "page";
  if (name === `${folder}${VIEW_TOPIC_ARCHIVE_SUFFIX}${VIEW_PAGE_EXT}`) return "archive";
  if (name === `${folder}${VIEW_TOPIC_ARCHIVE_SUFFIX_SPACED}${VIEW_PAGE_EXT}`) return "archive";
  if (DATED_TOPIC_FOLDER_RE.test(folder) && DATED_TOPIC_PAGE_RE.test(name)) {
    return name === VIEW_TOPIC_PAGE ? "page" : "archive";
  }
  return null;
}

/** The topic page or archive `page` (a view-relative path) is, or `null`. */
function topicPathKind(page: string): "page" | "archive" | null {
  const parts = page.split("/");
  return parts.length === 3 && parts[0] === VIEW_TOPICS_DIR
    ? topicPageKind(parts[1]!, parts[2]!)
    : null;
}

/** Whether `page` is a topic's page, by this release's name or an earlier one's. */
export function isTopicMainPage(page: string): boolean {
  return topicPathKind(page) === "page";
}

/** Whether `page` is a topic's archive page, by this release's name or an earlier one's. */
export function isTopicArchivePage(page: string): boolean {
  return topicPathKind(page) === "archive";
}

/** The names a topic folder's own pages may have: this release's and an earlier one's. */
export function topicPageNames(folder: string): ReadonlySet<string> {
  return new Set([
    `${folder}${VIEW_PAGE_EXT}`,
    `${folder}${VIEW_TOPIC_ARCHIVE_SUFFIX}${VIEW_PAGE_EXT}`,
    `${folder}${VIEW_TOPIC_ARCHIVE_SUFFIX_SPACED}${VIEW_PAGE_EXT}`,
    VIEW_TOPIC_PAGE,
    VIEW_TOPIC_ARCHIVE_PAGE,
  ]);
}

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/** Whether `path` exists and is a symbolic link (or, on Windows, a junction). */
function isLink(path: string): boolean | null {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return null; // absent: nothing below it exists either
  }
}

/**
 * The nearest folder above `file` that exists, `root` at the latest, or
 * `null` when the walk ends at the root of the file system without either.
 */
function presentFolder(root: string, file: string): string | null {
  for (let at = dirname(file); at !== dirname(at); at = dirname(at)) {
    if (at === root || isLink(at) !== null) return at;
  }
  return dirname(root) === root ? root : null;
}

/**
 * The file of view page `page` under the view folder `target`, or `null`
 * when it would resolve to the folder itself or outside it, as text or on
 * disk: no folder below the view folder, nor the page itself, may be a
 * symbolic link, and the real path of the page's folder must stay inside
 * the real path of the view folder. The view folder itself may be a link.
 */
export function pageFileInside(target: string, page: string): string | null {
  const root = resolve(target);
  const file = resolve(root, ...page.split("/"));
  if (!inside(root, file)) return null;
  let at = root;
  for (const part of relative(root, file).split(sep)) {
    at = join(at, part);
    const link = isLink(at);
    if (link === null) break;
    if (link) return null;
  }
  let realRoot: string;
  try {
    realRoot = realpathSync(root);
  } catch {
    return file; // no view folder yet: nothing below it can be a link
  }
  const folder = presentFolder(root, file);
  if (folder === null) return null;
  if (folder === root) return file;
  try {
    return inside(realRoot, realpathSync(folder)) ? file : null;
  } catch {
    return null;
  }
}

/** The file of a page in a retiring folder, when both checks pass; `null` otherwise. */
export function retiringPageFile(target: string, page: string): string | null {
  return isRetiringPageShape(page) ? pageFileInside(target, page) : null;
}
