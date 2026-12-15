/**
 * Topic page names: the slug of a title and the folder and page paths a
 * topic takes, shared by topic naming and the human view.
 */

import { scopedRuleKey } from "../brain/scoped-rule-key.ts";
import { PRIVATE_REGION_PLACEHOLDER, stripPrivateRegions } from "../redactor.ts";
import { compareCodeUnits } from "../store/compare.ts";
import {
  RESERVED_DEVICE_NAME_RE,
  TOPIC_PROJECT_SCOPE_PREFIX,
  VIEW_PAGE_EXT,
  VIEW_TOPIC_ARCHIVE_SUFFIX,
  VIEW_TOPICS_DIR,
} from "./constants.ts";
import type { TopicFold, TopicState } from "./fold.ts";

/** Longest slug of a topic folder, in code points. */
const SLUG_MAX = 48;

/** The rules a topic page leaves out, and counts. */
export interface TopicRuleView {
  /** Record ids of signal captures: an item whose id is one is derived from a rule. */
  readonly sources: ReadonlySet<string>;
  /** Topic id to how many distinct rules were learned in the records it holds. */
  readonly learned: ReadonlyMap<string, number>;
}

/** What naming needs of the page options of the view. */
export interface TopicNameOptions {
  /**
   * Show private topics too: for a local caller's read of one topic (the
   * topic tool, `o2b://topic/{id}`), never for the view.
   */
  readonly includePrivate?: boolean;
}

/**
 * The slug of a title: lowercase letters and digits of any script, joined
 * by hyphens; a `<private>` region gives no word. A title with none is
 * `untitled`.
 */
export function topicSlug(title: string): string {
  const words = stripPrivateRegions(title)
    .replaceAll(PRIVATE_REGION_PLACEHOLDER, " ")
    .normalize("NFC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const slug = [...words.join("-")].slice(0, SLUG_MAX).join("").replace(/-+$/, "");
  return slug === "" ? "untitled" : slug;
}

/**
 * Names no topic takes as they are (it takes them with the tail of its id):
 * the other pages of the view and their folders, the names an earlier
 * release gave a topic's pages, and the shapes of a history week, a year
 * of decisions and a board card, so a file name is never two pages' in a
 * notes application that names pages by file name.
 */
const RESERVED_NAMES: ReadonlySet<string> = new Set([
  "about-me",
  "rules",
  "decisions",
  "pulse",
  "board",
  "history",
  "topics",
  "hubs",
  "reports",
  "sources",
  "topic",
  "archive",
  // The name of a title with no word: two such topics never share it.
  "untitled",
]);

/**
 * Shapes no topic takes as they are: a year, a history week, the product's
 * and the board's own prefixes, and a name ending in the archive suffix
 * (another topic's archive page has that file name).
 */
const RESERVED_SHAPE_RE = /^(?:\d{4}|\d{4}-w\d{2}|o2b-.*|board-.*|.*-archive)$/u;

/**
 * The key two names collide under on a file system that ignores case (the
 * default on Windows and macOS): final and medial sigma, for one, are
 * both lowercase and one name there.
 */
function caseBlind(name: string): string {
  return name.toUpperCase().toLowerCase();
}

/** The topics a page is rendered for: existing, not merged away, not private. */
export function renderedTopics(fold: TopicFold, options: TopicNameOptions = {}): TopicState[] {
  return [...fold.topics.values()]
    .filter((t) => t.mergedInto === null && (options.includePrivate === true || !t.private))
    .toSorted((a, b) => a.createdAt - b.createdAt || compareCodeUnits(a.id, b.id));
}

/**
 * The view folder of each rendered topic, relative to the view:
 * `topics/<name>`, its page `<name>.md` and its archive `<name> archive.md`.
 * The name is the slug of the topic's first title, so a rename keeps the
 * page where it is (links into it, and a notes application's graph, stay
 * whole for the weeks a topic lives); the creation day is on the page, not
 * in the name. A name another topic made earlier holds, a hub's name, a
 * name whose archive page would have a hub's name, or a reserved one
 * ({@link RESERVED_NAMES}), takes the tail of the topic's id; a counter
 * after that keeps even such a name unique.
 */
export function topicFolders(fold: TopicFold, options: TopicNameOptions = {}): Map<string, string> {
  const out = new Map<string, string>();
  // A hub's name is taken: a topic named after a project gives way to its
  // hub, and so does a topic whose archive page would take a hub's name
  // (`atlas` beside the hub `atlas-archive`).
  const hubs = new Set([...projectHubNames(fold).values()].map(caseBlind));
  const taken = new Set(hubs);
  const clash = (name: string): boolean =>
    taken.has(caseBlind(name)) || hubs.has(caseBlind(`${name}${VIEW_TOPIC_ARCHIVE_SUFFIX}`));
  for (const topic of renderedTopics(fold, options)) {
    const slug = topicSlug(topic.firstTitle === "" ? topic.title : topic.firstTitle);
    const tail = topic.id.slice(-6).toLowerCase();
    // A device name Windows reserves is refused there as a file or a folder.
    const reserved =
      RESERVED_NAMES.has(slug) ||
      RESERVED_SHAPE_RE.test(slug) ||
      RESERVED_DEVICE_NAME_RE.test(slug);
    let name = clash(slug) || reserved ? `${slug}-${tail}` : slug;
    for (let n = 2; clash(name); n++) name = `${slug}-${tail}-${n}`;
    taken.add(caseBlind(name));
    out.set(topic.id, `${VIEW_TOPICS_DIR}/${name}`);
  }
  return out;
}

/**
 * The file name (without `.md`) of the hub page of every project a
 * rendered shared topic belongs to, project key to name, in key order
 * (`project-hubs.ts`). A key Windows reserves takes `-project`. Names are
 * given oldest project first (by its oldest rendered topic), so a project
 * that comes later and would share a file name with one already there
 * (`con` beside `con-project`, two keys one name where case is ignored)
 * takes `-2`, `-3`, and no hub that exists is renamed. A topic page never
 * takes a hub's name ({@link topicFolders}).
 */
export function projectHubNames(fold: TopicFold): Map<string, string> {
  const oldest = new Map<string, number>();
  for (const topic of renderedTopics(fold)) {
    if (!topic.scope.startsWith(TOPIC_PROJECT_SCOPE_PREFIX)) continue;
    const project = topic.scope.slice(TOPIC_PROJECT_SCOPE_PREFIX.length);
    // Only a project key names a file: a scope that keys to nothing (a
    // hand-written `project:/../`) is kept as written, so its topic is
    // shown with no hub rather than a hub outside `hubs/`.
    if (project === "" || scopedRuleKey(project) !== project) continue;
    const seen = oldest.get(project);
    if (seen === undefined || topic.createdAt < seen) oldest.set(project, topic.createdAt);
  }
  const byAge = [...oldest].toSorted(([a, x], [b, y]) => x - y || compareCodeUnits(a, b));
  const taken = new Set<string>();
  const named = new Map<string, string>();
  for (const [key] of byAge) {
    const base = RESERVED_DEVICE_NAME_RE.test(key) ? `${key}-project` : key;
    let name = base;
    for (let n = 2; taken.has(caseBlind(name)); n++) name = `${base}-${n}`;
    taken.add(caseBlind(name));
    named.set(key, name);
  }
  return new Map([...named].toSorted(([a], [b]) => compareCodeUnits(a, b)));
}

/** The page of a topic in `folder`: `<name>.md`. */
export function topicPagePath(folder: string): string {
  return `${folder}/${folder.split("/").at(-1)!}${VIEW_PAGE_EXT}`;
}

/** The archive page of a topic in `folder`: `<name>-archive.md`. */
export function topicArchivePath(folder: string): string {
  return `${folder}/${folder.split("/").at(-1)!}${VIEW_TOPIC_ARCHIVE_SUFFIX}${VIEW_PAGE_EXT}`;
}
