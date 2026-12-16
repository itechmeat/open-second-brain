/**
 * The only page paths the view writer ever touches on disk (review
 * finding: a forged `view-render` record). A page path comes from store
 * records any device that syncs `shared` can write, so it is checked
 * twice before any file operation:
 *
 *  1. against the exact shape the renderer produces for its folders
 *     (`topics/<name>/<name>.md` and `<name> archive.md`, and the names
 *     an earlier release gave them, `topics/<YYYY-MM-DD>-<slug>/topic.md`
 *     and `archive.md`,
 *     `reports/<entry>.md`, `sources/<entry>.md`, `decisions/<YYYY>.md`):
 *     forward slashes only,
 *     no `..`, no backslash, no empty segment, no drive or root;
 *  2. by resolving it under the view folder and requiring the result to
 *     stay strictly inside that folder, on the host's own path rules, as
 *     text and on disk (no symbolic link below the view folder, and the
 *     real path of the page's folder inside the real view folder).
 *
 * A path that fails either check is never read, captured, ingested,
 * moved or removed.
 */

import { lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import {
  VIEW_DECISIONS_DIR,
  VIEW_PAGE_EXT,
  VIEW_PROJECTS_DIR,
  VIEW_REPORTS_DIR,
  VIEW_SOURCES_DIR,
  VIEW_TOPIC_ARCHIVE_PAGE,
  VIEW_TOPIC_ARCHIVE_SUFFIX,
  VIEW_TOPIC_ARCHIVE_SUFFIX_SPACED,
  VIEW_TOPIC_PAGE,
  VIEW_TOPICS_DIR,
} from "./constants.ts";
import { RESERVED_DEVICE_NAME_RE } from "../topics/constants.ts";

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
export { RESERVED_DEVICE_NAME_RE } from "../topics/constants.ts";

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
  let folder = dirname(file);
  while (folder !== root && isLink(folder) === null) folder = dirname(folder);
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
