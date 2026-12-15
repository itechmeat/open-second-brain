/**
 * The human view folder guard: pure facts and the portable refusal that
 * reads the configured target from explicit platform directories. The
 * view module re-exports the public names and keeps the host wrappers.
 */

import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";

import { toPosix } from "../../path-safety.ts";
import type { PlatformDirsEnv } from "../../paths/index.ts";
import { syncConflictOriginalName } from "../ledger-shards.ts";
import { isBoardFamilyPath } from "./view-board.ts";
import { isRetiringPageShape } from "./view-paths.ts";
import {
  VIEW_DECISIONS_PAGE,
  VIEW_HISTORY_DIR,
  VIEW_PAGE_EXT,
  VIEW_PROJECTS_DIR,
  VIEW_PULSE_PAGE,
  VIEW_REPORTS_DIR,
  VIEW_SOURCES_DIR,
  VIEW_TEMP_PREFIX,
  VIEW_TOPICS_DIR,
  VIEW_ABOUT_ME_PAGE,
} from "./view-names.ts";
import { configuredViewTargetDirWith } from "./view-target.ts";

/**
 * The real path of `path`, or of its deepest existing ancestor with the
 * missing tail appended: a view folder that does not exist yet must be
 * spelled the way its vault is (a link on the way, `/var` that is really
 * `/private/var`), or the containment test would miss it.
 */
function realOrResolved(path: string): string {
  let head = resolve(path);
  const tail: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(head), ...tail.toReversed());
    } catch {
      const parent = dirname(head);
      if (parent === head) return resolve(path);
      tail.push(basename(head));
      head = parent;
    }
  }
}

/** Case folding of the filesystems that ignore case by default. */
function fold(path: string): string {
  return process.platform === "win32" || process.platform === "darwin" ? path.toLowerCase() : path;
}

/** The configured view folder relative to `vault`, as {@link viewFolderInVault} finds it. */
export function inVault(vault: string, dir: string | null): string | null {
  if (dir === null) return null;
  const rel = relative(realOrResolved(vault), realOrResolved(dir));
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return toPosix(rel);
}

const PAGE_STEMS = [VIEW_ABOUT_ME_PAGE, VIEW_DECISIONS_PAGE, VIEW_PULSE_PAGE].map((page) =>
  page.slice(0, -VIEW_PAGE_EXT.length),
);

/** The view writer's folders. */
const VIEW_DIRS: ReadonlySet<string> = new Set([
  VIEW_HISTORY_DIR,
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
 * the user's notes (`topics/`, `reports/`, `sources/`), is the view's: a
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

/**
 * Whether the vault-relative `relPath` is in the view folder `viewRel`
 * (from {@link viewFolderInVault}). With `container`, a folder that holds
 * the view folder counts too: moving or deleting it moves the view.
 */
export function isInViewFolder(
  viewRel: string,
  relPath: string,
  opts: { readonly container?: boolean } = {},
): boolean {
  const path = fold(posix.normalize(relPath)).replace(/\/+$/, "");
  const view = fold(viewRel);
  if (view === "" || view === ".") {
    // The board family's names are the view's at the root (design D13 "Owned names").
    if (isBoardFamilyPath("", relPath)) return true;
    const top = path.split("/")[0] ?? "";
    if (SHARED_ROOT_DIRS.has(top)) return isSharedRootViewPath(path, opts.container === true);
    return isViewName(top);
  }
  if (path === view || path.startsWith(`${view}/`)) return true;
  return opts.container === true && (path === "" || view.startsWith(`${path}/`));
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
  opts: { readonly container?: boolean } = {},
): string | null {
  const viewRel = inVault(vault, dir);
  if (viewRel === null || !isInViewFolder(viewRel, relPath, opts)) return null;
  const refusal = `the human view folder is written by the view writer only, not via ${surface}: ${relPath}`;
  const instead = INSTEAD[viewFolderOf(viewRel, relPath) ?? ""];
  return instead === undefined ? refusal : `${refusal}; ${instead}`;
}

/** The refusal reason using the platform directories and config path supplied by the caller. */
export function viewFolderRefusalWith(
  vault: string,
  relPath: string,
  surface: string,
  platformDirsEnv: PlatformDirsEnv,
  opts: { readonly container?: boolean; readonly configPath?: string } = {},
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

/** The view folder (`topics`, `history`, ...) a vault-relative path inside the view sits in. */
function viewFolderOf(viewRel: string, relPath: string): string | null {
  const path = fold(posix.normalize(relPath)).replace(/\/+$/, "");
  const view = fold(viewRel);
  const inside = view === "" || view === "." ? path : path.slice(view.length + 1);
  const top = inside.split("/")[0] ?? "";
  return inside.includes("/") && VIEW_DIRS.has(top) ? top : null;
}
