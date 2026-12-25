/**
 * One rule for every reader that renders Brain log events to a caller
 * who may not read every record those events name.
 *
 * A log event names records in every string it carries: an evidence event
 * its preference and the artifact the rule was applied to, a dream the rules
 * it created, retired and held back, any other event the record it scopes
 * to, and a note whatever its writer put in it. Below local reach a reader
 * shows the caller the log as if a record it cannot read had never been
 * logged:
 *
 *   - an event naming such a record is dropped, and nothing counts it;
 *   - a dream is the exception, because it is shared: a vault that never
 *     had the withheld record still logged the dream for the others. It
 *     loses each entry of its lists that names a withheld record, and it is
 *     dropped when no transition, or nothing at all, is left of them.
 *     Dropping the whole dream was an oracle of its own (a count fell when a
 *     reserved preference shared a dream).
 *
 * What a string names ({@link namesOf}) is the string itself, each link in
 * it, each id of a memory record and each path to a page. A record is judged
 * by the page that has its id: under the other spelling of a retirement when
 * only that page is there, by the declared id when no page has that name
 * ({@link recordShown}). A name that no page answers to names nothing.
 *
 * The rule is asked through an {@link ArtifactRefView}, so the per-path
 * decision stays with the reach predicate and the ownership predicate;
 * this module adds no visibility rule of its own.
 */

import type { ArtifactRef, ArtifactRefView } from "./artifact-ref-view.ts";
import {
  ANCHORED_WIKILINK_RE,
  PREF_ID_PREFIX,
  RETIRED_ID_PREFIX,
  RICH_WIKILINK_RE,
  stripBrainIdPrefix,
  stripWikilinkDecoration,
} from "./wikilink.ts";
import { logEntryArtifactRefs, type BrainLogEntry, type BrainLogEntryPayload } from "./log.ts";
import type { NamedPages, RuleLife } from "./artifact-ref-resolve.ts";
import { BRAIN_LOG_EVENT_KIND } from "../paths/index.ts";
import { BRAIN_ROOT_REL } from "../fs/index.ts";

/**
 * Every spelling a preference record answers to across its retirement:
 * `pref-<slug>` before `moveToRetired` renamed it and `ret-<slug>` after.
 * {@link recordShown} says which of the two pages decides.
 */
export function recordRefs(id: string | undefined): ReadonlyArray<ArtifactRef> {
  if (id === undefined) return [];
  const slug = stripBrainIdPrefix(id);
  return [id, `${PREF_ID_PREFIX}${slug}`, `${RETIRED_ID_PREFIX}${slug}`];
}

/**
 * May the reader see the memory record `id` names? The page of that name
 * decides, or for a rule the page of its other spelling when that is the one
 * there, or the pages that declare the id when no page has the name.
 *
 * A slug can be used again, and then has a page for each rule that had it.
 * `ret-<slug>` names one of them. `pref-<slug>` is the live one today, but in
 * the log it named the one of that time, so an event at `at` is judged by the
 * page that had the id then ({@link heldThen}).
 */
export function recordShown(refs: ArtifactRefView, id: string, at?: string): boolean {
  if (refs.filtersNothing) return true;
  if (!isRecordId(id) && !refs.visible(id)) return false;
  const { pages } = refs;
  const slug = stripBrainIdPrefix(id);
  const live = `${PREF_ID_PREFIX}${slug}`;
  const isSignal = id.startsWith(SIGNAL_ID_PREFIX);
  const names = isSignal ? [id] : [live, `${RETIRED_ID_PREFIX}${slug}`];
  if (pages === undefined) return names.every(refs.visible);
  if (id !== live && pages.hasPage(id)) return refs.visible(id);
  if (!names.every((name) => pages.hasPage(name) || refs.visible(name))) return false;
  const lives = isSignal ? [] : pages.lives(slug);
  if (lives.length === 0) {
    const declaring = names.flatMap(pages.declaring);
    return declaring.length === 0 || declaring.some(refs.visible);
  }
  const isShown = ({ name }: RuleLife): boolean => refs.visible(name);
  if (lives.every(isShown)) return true;
  return at === undefined
    ? lives.some((life) => life.name === live && isShown(life))
    : (heldThen(lives, Date.parse(at))?.every(isShown) ?? false);
}

/**
 * The pages whose rule had the id at the moment `at`: the one made last by
 * then, or the first of all, and any other that was not retired before. `null`
 * when the moment or a page's own dates cannot be told.
 */
function heldThen(lives: ReadonlyArray<RuleLife>, at: number): ReadonlyArray<RuleLife> | null {
  if (Number.isNaN(at) || lives.some(({ began, ended }) => began === null || ended === null)) {
    return null;
  }
  const inOrder = lives.toSorted((a, b) => a.began! - b.began! || a.ended! - b.ended!);
  const last = inOrder.findLast(({ began }) => began! <= at) ?? inOrder[0]!;
  return inOrder.filter((life) => life === last || (life.began! <= at && at <= life.ended!));
}

const SIGNAL_ID_PREFIX = "sig-";

/** The id of a memory record in a text: neither the end of a longer word nor a part of a path. */
const RECORD_ID_RE = /(?<![\w/-])(?:pref|ret|sig)-[A-Za-z0-9][\w.-]*/gu;

/** One word of a text with a folder in it. */
const PATH_RE = /[^\s[\]()<>"'`|,;]+\/[^\s[\]()<>"'`|,;]+/gu;

/** The lines a reference points at, after its page. */
const LINE_RANGE_RE = /:[\d-]*$/u;

/** What ends a word and is no part of a name. */
const WORD_END_RE = /[.:!?-]+$/u;

const PAGE_EXT_RE = /\.md$/u;

const BRAIN_PREFIX = `${BRAIN_ROOT_REL}/`;

const isRecordId = (name: string): boolean => /^(?:pref|ret|sig)-[A-Za-z0-9][\w.-]*$/u.test(name);

/** What one string of a log event names. */
interface TextNames {
  /** The ids of memory records. */
  readonly ids: Set<string>;
  /** The targets of links and the paths, without label, heading and lines. */
  readonly pages: Set<string>;
  /**
   * The ids in a path outside the brain. Such a path may be a page of its
   * own, which then decides, or a list of ids or an old place of a record.
   */
  readonly inPaths: Map<string, ReadonlyArray<string>>;
}

/**
 * The records and pages `text` names: each `[[link]]`, each id of a memory
 * record that stands as a word of its own, and each path to a page. A label
 * is read too, since it can hold an id.
 */
function namesOf(text: string): TextNames {
  const names: TextNames = { ids: new Set(), pages: new Set(), inPaths: new Map() };
  if (text.includes("[[")) {
    for (const [, body] of text.matchAll(RICH_WIKILINK_RE)) {
      const target = stripWikilinkDecoration(body!).replace(LINE_RANGE_RE, "");
      if (target !== "" && !isRecordId(target)) addPage(names, target);
    }
  }
  if (text.includes("-")) {
    for (const [word] of text.matchAll(RECORD_ID_RE)) {
      names.ids.add(word.replace(WORD_END_RE, "").replace(PAGE_EXT_RE, ""));
    }
  }
  if (text.includes("/")) {
    for (const [word] of text.matchAll(PATH_RE)) {
      const path = stripWikilinkDecoration(word).replace(WORD_END_RE, "");
      addPath(names, path.replace(LINE_RANGE_RE, ""));
    }
  }
  return names;
}

/** What the texts judged for one view name: most rows repeat the texts of others. */
const readNames = new WeakMap<ArtifactRefView, Map<string, TextNames>>();

/** {@link namesOf}, worked out once for each text a view is asked about. */
function namesFor(refs: ArtifactRefView, text: string): TextNames {
  let known = readNames.get(refs);
  if (known === undefined) readNames.set(refs, (known = new Map()));
  let names = known.get(text);
  if (names === undefined) known.set(text, (names = namesOf(text)));
  return names;
}

function addPage(names: TextNames, page: string): void {
  names.pages.add(page);
  if (page.includes("/")) addPath(names, page);
}

/** A path that a sentence holds names a page when it leads into the brain or ends as a page does. */
function addPath(names: TextNames, path: string): void {
  const inBrain = path.startsWith(BRAIN_PREFIX);
  if (inBrain || PAGE_EXT_RE.test(path)) names.pages.add(path);
  const ids = path.replace(PAGE_EXT_RE, "").split("/").filter(isRecordId);
  if (ids.length === 0) return;
  // The page of a rule that was retired since is there under its other id.
  if (inBrain) ids.forEach((id) => names.ids.add(id));
  else names.inPaths.set(path, ids);
}

/** May the reader see the page a text names? One that is not there is nothing to hide. */
function pageShown(refs: ArtifactRefView, page: string): boolean {
  if (!refs.visible(page)) return refs.pages !== undefined && isGone(refs.pages, page);
  // A note is linked by its name alone, whatever folder it is in.
  return page.includes("/") || (refs.pages?.notes(page) ?? []).every(refs.visible);
}

/** Whether `page` spells the path of a page that is not there. */
const isGone = (pages: NamedPages, page: string): boolean =>
  PAGE_EXT_RE.test(page) && !pages.hasPath(page);

/** Whether `text` is the id of a rule, or a link to one with whatever follows it. */
function isRuleRef(text: string): boolean {
  const target = stripWikilinkDecoration(ANCHORED_WIKILINK_RE.exec(text.trim())?.[1] ?? text);
  return isRecordId(target) && !target.startsWith(SIGNAL_ID_PREFIX) && !PAGE_EXT_RE.test(target);
}

/** May the reader see everything `text`, logged at `at`, names? */
export function textShown(refs: ArtifactRefView, text: string, at?: string): boolean {
  if (refs.filtersNothing) return true;
  // The id of a rule is judged below, by the page that had it at `at`.
  if (!isRuleRef(text) && !refs.visible(text)) return false;
  const { ids, pages, inPaths } = namesFor(refs, text);
  const idShown = (id: string): boolean => recordShown(refs, id, at);
  return (
    [...ids].every(idShown) &&
    [...pages].every((page) => pageShown(refs, page)) &&
    [...inPaths].every(([path, held]) => isPage(refs, path) || held.every(idShown))
  );
}

const isPage = ({ pages }: ArtifactRefView, path: string): boolean =>
  pages !== undefined && (pages.hasPath(path) || pages.hasPath(`${path}.md`));

/**
 * May the reader see what the brain worked out about `topic`? A question or a
 * contradiction is put together from every page about it and counts them, so
 * one withheld page withholds it.
 */
function topicShown(refs: ArtifactRefView, topic: string): boolean {
  return (refs.pages?.onTopic(topic) ?? []).every(refs.visible);
}

/** The dream body keys that carry transitions, as the dream pass logs them. */
const DREAM_TRANSITION_KEYS = Object.freeze(["new_unconfirmed", "confirmed", "retired"] as const);

/** The dream body keys that carry lists beside its transitions. */
const DREAM_LIST_KEYS: ReadonlySet<string> = new Set([
  ...DREAM_TRANSITION_KEYS,
  "moved_to_processed",
  "archived_signals",
  "contradictions",
  "suppressed",
  "topic_key_contentions",
  "confidence_shifts",
  "reconciliations",
  "rollups",
  "cross_topic_rules",
]);

/**
 * The dream summary slot keys of a temporal event, in the order of
 * {@link DREAM_TRANSITION_KEYS}.
 */
export const DREAM_SUMMARY_SLOTS = Object.freeze([
  "newUnconfirmed",
  "confirmed",
  "retired",
] as const);

/**
 * Trim transition lists to the readable links. Answers `null` when the
 * lists held at least one transition and none is readable (the dream is
 * dropped), the input itself when nothing was withheld, and otherwise the
 * trimmed lists with every emptied list left out, as a dream that never
 * named the withheld record would have logged it.
 */
export function trimTransitions<K extends string>(
  refs: ArtifactRefView,
  lists: ReadonlyArray<readonly [K, ReadonlyArray<string> | undefined]>,
  at?: string,
): ReadonlyMap<K, ReadonlyArray<string>> | null | "unchanged" {
  let total = 0;
  let kept = 0;
  const out = new Map<K, ReadonlyArray<string>>();
  for (const [key, links] of lists) {
    if (links === undefined) continue;
    const readable = links.filter((link) => textShown(refs, link, at));
    total += links.length;
    kept += readable.length;
    if (readable.length > 0) out.set(key, Object.freeze(readable));
  }
  if (kept === total) return "unchanged";
  return kept === 0 ? null : out;
}

/** One entry of a dream's list as the reader may see it, `null` when it may not. */
function dreamItemAtReach(
  refs: ArtifactRefView,
  key: string,
  item: string,
  at: string,
): string | null {
  if (key === "contradictions") return topicShown(refs, item) ? item : null;
  if (textShown(refs, item, at)) return item;
  if (key !== "topic_key_contentions") return null;
  // `<topic key>: <id>, <id>`: the rules that claim one topic. Two of them
  // are a contention without the withheld one.
  const colon = item.indexOf(": ");
  const claims = item.slice(colon + 2).split(", ");
  const shown = claims.filter((id) => textShown(refs, id, at));
  return colon < 0 || shown.length < 2 ? null : `${item.slice(0, colon)}: ${shown.join(", ")}`;
}

/**
 * A dream log entry as a reader behind `refs` may see it: each list trimmed
 * to the entries that name nothing withheld, in the body's own order, so it
 * serialises as the dream that never named the withheld record. `null` when
 * it named transitions and none is readable, or when nothing is left of its
 * lists. An entry with nothing to hide is returned as it is.
 */
export function dreamEntryAtReach(
  refs: ArtifactRefView,
  entry: BrainLogEntry,
): BrainLogEntry | null {
  if (refs.filtersNothing || entry.eventType !== BRAIN_LOG_EVENT_KIND.dream) return entry;
  const body: Record<string, string | ReadonlyArray<string>> = {};
  let trimmed = false;
  for (const [key, value] of Object.entries(entry.body ?? {})) {
    const items = typeof value === "string" ? [value] : value;
    const shown = items.flatMap((item) => dreamItemAtReach(refs, key, item, entry.timestamp) ?? []);
    if (shown.length === items.length && shown.every((item, index) => item === items[index])) {
      body[key] = value;
      continue;
    }
    trimmed = true;
    if (shown.length > 0) body[key] = typeof value === "string" ? shown[0]! : Object.freeze(shown);
  }
  if (!trimmed) return entry;
  const had = (keys: ReadonlyArray<string>, held: object): boolean =>
    keys.some((key) => Object.hasOwn(held, key));
  if (had(DREAM_TRANSITION_KEYS, entry.body) && !had(DREAM_TRANSITION_KEYS, body)) return null;
  if (!had([...DREAM_LIST_KEYS], body)) return null;
  return Object.freeze({ ...entry, body: Object.freeze(body) as BrainLogEntryPayload });
}

/**
 * A log entry as a reader behind `refs` may see it, or `null`: a dream is
 * trimmed ({@link dreamEntryAtReach}), and any other entry must name nothing
 * the reader cannot read in any of its strings ({@link textShown}). An open
 * question of a dream names its rules by their topic alone.
 */
export function logEntryAtReach(refs: ArtifactRefView, entry: BrainLogEntry): BrainLogEntry | null {
  // An event of the store's `private` partition is withheld below local
  // reach whatever it names, as a private page is (review finding F333).
  if (refs.withholdsPrivate === true && entry.fromPrivatePartition === true) return null;
  if (refs.filtersNothing) return entry;
  if (entry.eventType === BRAIN_LOG_EVENT_KIND.dream) return dreamEntryAtReach(refs, entry);
  const topic = entry.eventType === BRAIN_LOG_EVENT_KIND.reconcile ? entry.body["topic"] : null;
  if (typeof topic === "string" && !topicShown(refs, topic)) return null;
  const named = logEntryArtifactRefs(entry);
  return named.every((text) => text === undefined || textShown(refs, text, entry.timestamp))
    ? entry
    : null;
}

/** The entries a reader behind `refs` may see, each in the form it may see it, in order. */
export function logEntriesAtReach(
  refs: ArtifactRefView,
  entries: ReadonlyArray<BrainLogEntry>,
): ReadonlyArray<BrainLogEntry> {
  // An event of the store's `private` partition is withheld below local
  // reach whatever it names, as a private page is (review finding F333).
  const shown = withoutPrivateEntries(entries, refs.withholdsPrivate === true);
  if (refs.filtersNothing) return shown;
  return shown.flatMap((entry) => logEntryAtReach(refs, entry) ?? []);
}

/**
 * The entries without those of the store's `private` partition when
 * `withholds` is set (a caller below local reach), all of them otherwise:
 * the one filter every counting reader applies before it counts, so a
 * number or timestamp shown to a remote caller reads as if the withheld
 * events did not exist.
 */
export function withoutPrivateEntries<T extends { readonly fromPrivatePartition?: true }>(
  entries: ReadonlyArray<T>,
  withholds: boolean,
): ReadonlyArray<T> {
  return withholds ? entries.filter((e) => e.fromPrivatePartition !== true) : entries;
}
