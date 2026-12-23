/**
 * The human view folder guard: pure facts and the portable refusal that
 * reads the configured target from explicit platform directories. The
 * group `gates` of the rules handle holds the public names; a caller
 * supplies the configured folder or the directories it is read from.
 */

import { existsSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

import { landingPath, toPosix } from "../../path-safety.ts";
import {
  configuredViewTargetDirWith,
  isRetiringPageShape,
  LEGACY_VIEW_DEFAULT_DIR,
  VIEW_ABOUT_ME_PAGE,
  VIEW_DECISIONS_DIR,
  VIEW_DECISIONS_PAGE,
  VIEW_DEFAULT_DIR,
  VIEW_HISTORY_DIR,
  VIEW_PAGE_EXT,
  VIEW_PROJECTS_DIR,
  VIEW_PULSE_PAGE,
  VIEW_REPORTS_DIR,
  VIEW_RULES_PAGE,
  VIEW_SOURCES_DIR,
  VIEW_TEMP_PREFIX,
  VIEW_TOPICS_DIR,
} from "../../paths/index.ts";
import type { PlatformDirsEnv } from "../../paths/index.ts";
import { syncConflictOriginalName } from "../../brain/ledger-shards.ts";
import { isBoardFamilyPath, openedSpellings } from "./view-board.ts";

/** Whether `a` and `b` are one directory of the file system, however each is spelled. */
function sameDirectory(a: string, b: string): boolean {
  try {
    const left = statSync(a, { bigint: true });
    const right = statSync(b, { bigint: true });
    return left.ino !== 0n && left.ino === right.ino && left.dev === right.dev;
  } catch {
    return false; // one of them is not there
  }
}

/**
 * The configured view folder relative to `vault` in forward slashes
 * (`""` for the vault root), or `null` when there is none or it lies outside.
 * Neither folder has to exist: a view folder that is not there yet is
 * spelled the way its vault is (a link on the way, `/var` that is really
 * `/private/var`), or the containment test would miss it.
 * A folder whose path does not start with the vault's text is looked up by
 * the identity of the folders above it: a file system that ignores case or
 * composition opens the vault under another spelling too.
 */
export function inVault(vault: string, dir: string | null): string | null {
  if (dir === null) return null;
  const root = landingPath(vault);
  const real = landingPath(dir);
  const rel = relative(root, real);
  if (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) return toPosix(rel);
  for (let at = real; dirname(at) !== at; at = dirname(at)) {
    if (sameDirectory(at, root)) return toPosix(relative(at, real));
  }
  return null;
}

const PAGE_STEMS = [VIEW_ABOUT_ME_PAGE, VIEW_RULES_PAGE, VIEW_DECISIONS_PAGE, VIEW_PULSE_PAGE].map(
  (page) => page.slice(0, -VIEW_PAGE_EXT.length),
);

/** The view writer's folders. */
const VIEW_DIRS: ReadonlySet<string> = new Set([
  VIEW_HISTORY_DIR,
  VIEW_DECISIONS_DIR,
  VIEW_TOPICS_DIR,
  VIEW_PROJECTS_DIR,
  VIEW_REPORTS_DIR,
  VIEW_SOURCES_DIR,
]);

/** What to use instead of a note tool, per view folder. */
const INSTEAD: Readonly<Record<string, string>> = Object.freeze({
  [VIEW_TOPICS_DIR]:
    "a topic page is rendered from topic events: record them with the `brain_topic` tool " +
    "(or the `o2b topic` command) instead",
  [VIEW_PROJECTS_DIR]:
    "a project page is rendered from the project's topics: record on a topic with the " +
    "`brain_topic` tool (or `brain_note` with `topic`) instead",
  [VIEW_REPORTS_DIR]:
    "a report page is rendered from the report: write it with `brain_research_report` instead",
  [VIEW_SOURCES_DIR]:
    "a source page is rendered from the source summary: write it with `brain_ingest_source` instead",
});

/** Folders a user's own notes may share with a view at the vault root. */
const SHARED_ROOT_DIRS: ReadonlySet<string> = new Set([
  VIEW_DECISIONS_DIR,
  VIEW_TOPICS_DIR,
  VIEW_PROJECTS_DIR,
  VIEW_REPORTS_DIR,
  VIEW_SOURCES_DIR,
]);

/**
 * `path` with a sync tool's conflict-copy marker removed from its last
 * segment when that segment is a copy of a page (`brain/ledger-shards.ts`
 * knows the names), else `path` itself.
 */
function withoutCopyMarker(path: string): string {
  const parts = path.split("/");
  const original = syncConflictOriginalName(parts.at(-1)!);
  if (original === null || !original.toLowerCase().endsWith(".md")) return path;
  parts[parts.length - 1] = original;
  return parts.join("/");
}

/**
 * Whether `path`, under a top folder a view at the vault root shares with
 * the user's notes (`decisions/`, `topics/`, `reports/`, `sources/`), is the view's: a
 * page the renderer writes, a sync tool's conflict copy of one, a writer
 * temp file in a topic folder, or (with `container`) the shared folder or
 * a topic folder itself. A user's own `topics/plan.md` stays theirs.
 */
function isSharedRootViewPath(path: string, container: boolean): boolean {
  const parts = path.split("/");
  if (parts.length === 1) return container;
  const name = parts.at(-1)!;
  if (name.startsWith(VIEW_TEMP_PREFIX)) return true;
  if (isRetiringPageShape(path) || isRetiringPageShape(withoutCopyMarker(path))) {
    return true;
  }
  return (
    container &&
    parts[0] === VIEW_TOPICS_DIR &&
    parts.length === 2 &&
    isRetiringPageShape(`${path}/${parts[1]}.md`)
  );
}

/** Whether a top-level name at the vault root is one the view writer owns. */
function isViewName(name: string): boolean {
  if (name.startsWith(VIEW_TEMP_PREFIX) || name === VIEW_HISTORY_DIR) return true;
  return PAGE_STEMS.some(
    (stem) =>
      name === `${stem}${VIEW_PAGE_EXT}` ||
      name.startsWith(`${stem} (`) ||
      name.startsWith(`${stem}.sync-conflict`),
  );
}

/** A week page of the history folder, in one case: the year, then the week. */
const HISTORY_PAGE_RE = new RegExp(`^${VIEW_HISTORY_DIR}/\\d{4}-w\\d{2}\\${VIEW_PAGE_EXT}$`, "u");

/**
 * Whether `inside`, a comparable path below the view folder, names a page
 * whose edits the view reads, a sync tool's conflict copy of one or a
 * writer temp file. A user's own `history/plan.md` or `rules (chess).md`
 * is none: the view never reads it.
 */
function isEditablePage(inside: string): boolean {
  if (basename(inside).startsWith(VIEW_TEMP_PREFIX)) return true;
  const page = withoutCopyMarker(inside);
  return (
    PAGE_STEMS.some((stem) => page === `${stem}${VIEW_PAGE_EXT}`) ||
    HISTORY_PAGE_RE.test(page) ||
    isRetiringPageShape(page)
  );
}

/**
 * Whether the vault-relative `relPath` is in the view folder `viewRel`
 * (from {@link inVault}). With `container`, a folder that holds
 * the view folder counts too: moving or deleting it moves the view.
 */
export function isInViewFolder(
  viewRel: string,
  relPath: string,
  opts: { readonly container?: boolean } = {},
): boolean {
  const views = openedSpellings(viewRel);
  return [...openedSpellings(relPath)].some((path) =>
    [...views].some((view) => isInFolderSpelled(view, path, opts)),
  );
}

/** {@link isInViewFolder} for one comparable spelling of the folder and of the path. */
function isInFolderSpelled(
  view: string,
  path: string,
  opts: { readonly container?: boolean },
): boolean {
  if (view === "") {
    // The board family's names are the view's at the root (design D13 "Owned names").
    if (isBoardFamilyPath("", path)) return true;
    const top = path.split("/")[0] ?? "";
    if (SHARED_ROOT_DIRS.has(top)) return isSharedRootViewPath(path, opts.container === true);
    return isViewName(top);
  }
  if (path === view || path.startsWith(`${view}/`)) return true;
  return opts.container === true && (path === "" || view.startsWith(`${path}/`));
}

/** What the view folder guard is asked about a path. */
export interface ViewFolderQuery {
  /** A folder that holds the view folder counts too. */
  readonly container?: boolean;
  /**
   * Only a page whose edits count as the owner's: neither a board file,
   * which the view never reads, nor a note of the user's own in the folder.
   */
  readonly editable?: boolean;
}

/**
 * `relPath` relative to the view folder that owns it, or `null` when none
 * does. Two places besides the configured folder in the vault count: a
 * vault that itself lies in the view folder, and the default folder's
 * earlier name while the next pass would still rename it to the default
 * one (`view/default-folder.ts`), which makes its pages the view's.
 */
function pathInView(
  vault: string,
  relPath: string,
  dir: string | null,
  opts: ViewFolderQuery,
): string | null {
  if (dir === null) return null;
  const inside = pathInFolder(vault, relPath, dir, opts);
  if (inside !== null || basename(dir) !== VIEW_DEFAULT_DIR || existsSync(dir)) return inside;
  const earlier = join(dirname(dir), LEGACY_VIEW_DEFAULT_DIR);
  return existsSync(earlier) ? pathInFolder(vault, relPath, earlier, opts) : null;
}

/** {@link pathInView} for the one view folder `dir`, inside the vault or around it. */
function pathInFolder(
  vault: string,
  relPath: string,
  dir: string,
  opts: ViewFolderQuery,
): string | null {
  const viewRel = inVault(vault, dir);
  if (viewRel !== null) {
    return isInViewFolder(viewRel, relPath, opts) ? spelledInside(viewRel, relPath) : null;
  }
  const above = inVault(dir, vault);
  const path = above === null ? null : `${above}/${relPath}`;
  return path !== null && isInViewFolder("", path, opts) ? spelledInside("", path) : null;
}

/** {@link pathInView} of the place `relPath` reaches through the links on its way, itself included. */
function landingInView(
  vault: string,
  relPath: string,
  dir: string | null,
  opts: ViewFolderQuery,
): string | null {
  if (dir === null || relPath === "") return null;
  const landing = landingPath(join(vault, relPath));
  if (landing === join(landingPath(vault), relPath)) return null;
  return pathInView(dirname(landing), basename(landing), dir, opts);
}

/** The comparable spelling of `relPath` below the view folder `viewRel` that holds it. */
function spelledInside(viewRel: string, relPath: string): string {
  const path = [...openedSpellings(relPath)].at(-1)!;
  const view = [...openedSpellings(viewRel)].at(-1)!;
  return view === "" ? path : path.slice(view.length + 1);
}

/**
 * The refusal reason when `relPath` is in the view folder whose configured
 * directory is `dir`, or `null` when the path is free to write. The error
 * text is supplied separately when the machine config could not be read.
 */
export function viewFolderRefusalFor(
  vault: string,
  relPath: string,
  surface: string,
  dir: string | null,
  opts: ViewFolderQuery = {},
): string | null {
  const inside = pathInView(vault, relPath, dir, opts) ?? landingInView(vault, relPath, dir, opts);
  if (inside === null) return null;
  if (opts.editable === true && !isEditablePage(inside)) return null;
  const refusal = `the human view folder is written by the view writer only, not via ${surface}: ${relPath}`;
  const top = inside.split("/")[0] ?? "";
  const instead = inside.includes("/") && VIEW_DIRS.has(top) ? INSTEAD[top] : undefined;
  return instead === undefined ? refusal : `${refusal}; ${instead}`;
}

/** The refusal reason using the platform directories and config path supplied by the caller. */
export function viewFolderRefusalWith(
  vault: string,
  relPath: string,
  surface: string,
  platformDirsEnv: PlatformDirsEnv,
  opts: ViewFolderQuery & { readonly configPath?: string } = {},
): string | null {
  let dir: string | null;
  try {
    dir = configuredViewTargetDirWith(platformDirsEnv, opts.configPath);
  } catch (err) {
    return (
      `the machine config cannot be read, so ${surface} cannot check the path against the ` +
      `human view folder: ${relPath} (${err instanceof Error ? err.message : String(err)})`
    );
  }
  return viewFolderRefusalFor(vault, relPath, surface, dir, opts);
}
