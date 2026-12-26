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
 * ({@link recordShown}). A name inside a text that no page answers to names
 * nothing. A string that is the path of a page and nothing else is withheld
 * when no page is there: the page may have been withheld before it was moved or
 * deleted, and nothing says so any more ({@link retiredSinceShown}). Without
 * the ending `.md` such a string cannot be told from a label with a slash.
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
  stripBrainIdPrefix,
  stripWikilinkDecoration,
} from "./wikilink.ts";
import { logEntryArtifactRefs, type BrainLogEntry, type BrainLogEntryPayload } from "./log.ts";
import {
  destinationOf,
  hiddenNotes,
  linkTargets,
  markdownTargets,
  type NamedPages,
  recordNames,
  type RuleLife,
} from "./artifact-ref-resolve.ts";
import { BRAIN_LOG_EVENT_KIND } from "../paths/index.ts";
import { BRAIN_ROOT_REL } from "../fs/index.ts";
import { BRAIN_PREFERENCES_REL, BRAIN_RETIRED_REL } from "./path-constants.ts";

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
  const { pages } = refs;
  const slug = stripBrainIdPrefix(id);
  const live = `${PREF_ID_PREFIX}${slug}`;
  const isSignal = id.startsWith(SIGNAL_ID_PREFIX);
  const names = isSignal ? [id] : [live, `${RETIRED_ID_PREFIX}${slug}`];
  const lives = isSignal ? [] : (pages?.lives(slug) ?? []);
  // Below local reach a rule is judged by its time whatever its id holds.
  const isTimed = isRecordId(id) || (refs.withholdsPrivate === true && lives.length > 0);
  if (!isTimed && !refs.visible(id)) return false;
  if (pages === undefined) return names.every(refs.visible);
  if (id !== live && pages.hasPage(id)) return refs.visible(id);
  if (!names.every((name) => pages.hasPage(name) || refs.visible(name))) return false;
  if (lives.length === 0) {
    const declaring = names.flatMap(pages.declaring);
    // A page that cannot be read may be the one that declares it.
    return declaring.length === 0
      ? pages.unread().every(refs.visible)
      : declaring.some(refs.visible);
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

/**
 * The id of a memory record in a text: neither the end of a longer word nor a
 * part of a path. An underscore may be emphasis around it.
 */
const RECORD_ID_RE = /(?<![\p{L}\p{N}/-])(?:pref|ret|sig)-[\p{L}\p{N}][\p{L}\p{M}\p{N}_.-]*/gu;

// A log text can come from another machine and be of any length: each pattern
// here begins at the first character of a run alone, and so reads it once.

/** What stands between two closing brackets or line ends, when a link ends there. */
const TO_LINK_END_RE = /(?<![^\]\n])[^\]\n]+\]\]/gu;

/** One word of a text; one with a folder in it is a path. */
const WORD_RE = /[^\s[\]()<>"'`|,;]+/gu;

/** The lines a reference points at, after its page. */
const LINE_RANGE_RE = /:[\d-]*$/u;

/** A path to a page, in any letter case and with whatever lines. */
const PAGE_PATH_RE = /\.md(?::|$)/iu;

/** An address that opens a note in Obsidian, up to the next space or quote. */
const OBSIDIAN_ADDRESS_RE = /obsidian:[^\s<>"`\]]+/giu;

/** What ends a word and is no part of a name. */
const WORD_END_RE = /(?<![.:!?-])[.:!?-]+$/u;

/** {@link WORD_END_RE} with the underscores that close an emphasis, which can end a name too. */
const EMPHASIS_END_RE = /(?<![_.:!?-])[_.:!?-]+$/u;

/** The marks of an emphasis around a word. */
const EMPHASIS_RE = /^[*_]+|(?<![*_])[*_]+$/gu;

/** What is left of a line up to the next file name of a page: a name can hold spaces. */
const TO_PAGE_END_RE = /[^\n]{0,255}?\.md(?![\p{L}\p{N}])/iuy;

/** Where a word begins, also behind a quote or a bracket. */
const WORD_START_RE = /(?<=^|[\s"'`([{<])[^\s"'`([{<]/gu;

/** The most words before a path that are read as the start of its first folder. */
const FOLDER_WORDS = 5;

/** The most words after a path into the brain that are read as the rest of its name. */
const NAME_WORDS = 8;

/** What follows a path up to the next space, and one more word with the space before it. */
const NEXT_WORD_RE = /[^\S\n]*\S+/uy;

/** The marks behind a name that are taken off one by one, before all of them. */
const END_MARKS = 4;

const END_MARK_RE = /[\p{P}\p{S}]$/u;

const ALL_END_MARKS_RE = /(?<![\p{P}\p{S}])[\p{P}\p{S}]+$/u;

/** The most characters a file system lets one name have. */
const MAX_NAME_CHARS = 255;

const PAGE_EXT_RE = /\.md$/u;

const BRAIN_PREFIX = `${BRAIN_ROOT_REL}/`;

/** The page of a live rule. */
const RULE_PAGE_RE = new RegExp(`^${BRAIN_PREFERENCES_REL}/(${PREF_ID_PREFIX}[^/]+)\\.md$`, "u");

const isRecordId = (name: string): boolean =>
  /^(?:pref|ret|sig)-[\p{L}\p{N}][\p{L}\p{M}\p{N}_.-]*$/u.test(name);

/** A name that stands alone can be an id with any character a slug can hold (`validateSlug`). */
const WHOLE_ID_RE = /^(?:pref|ret|sig)-[^\\/\r\n]+$/u;

/** The same in any letter case, as a page is called by its name. */
const WHOLE_ID_NAME_RE = new RegExp(WHOLE_ID_RE.source, "iu");

/** What one string of a log event names. */
interface TextNames {
  /** The string as the name of one page, in each of its spellings. */
  readonly values: ReadonlySet<string>;
  /** The ids of memory records. */
  readonly ids: Set<string>;
  /** The targets of links and the paths, without label, heading and lines. */
  readonly pages: Set<string>;
  /** What each link calls its target, which need not be a path of its own. */
  readonly destinations: Set<string>;
  /** What a path is when its name holds the words around it: a page only if one is there. */
  readonly spaced: Set<string>;
  /**
   * The ids in a path outside the brain. Such a path may be a page of its
   * own, which then decides, or a list of ids or an old place of a record.
   */
  readonly inPaths: Map<string, ReadonlyArray<string>>;
}

/** Escaped characters, read run by run: one that cannot be read leaves the others. */
const ESCAPES_RE = /(?:%[0-9a-f]{2})+/giu;

const unescaped = (run: string): string => {
  try {
    return decodeURIComponent(run);
  } catch {
    return run;
  }
};

/**
 * `text` and what else spells the same names: without the escapes of a Markdown
 * destination, with each accented letter as one character or as two, since a
 * page may have either in its name, and for a reader `afar` with the separators
 * of Windows as those of a link. The one before the bar of a table row is none.
 */
function spellingsOf(text: string, afar: boolean): ReadonlySet<string> {
  const plain = text.includes("%") ? [text, text.replace(ESCAPES_RE, unescaped)] : [text];
  if (afar && text.includes("\\")) {
    plain.push(...plain.map((one) => one.replace(/\\(?!\|)/gu, "/")));
  }
  return new Set(plain.flatMap((one) => [one, one.normalize("NFC"), one.normalize("NFD")]));
}

/** What `text` names, in each of its spellings. */
function namesOf(text: string, afar: boolean): TextNames {
  const values = new Set<string>();
  const names: TextNames = {
    values,
    ids: new Set(),
    pages: new Set(),
    destinations: new Set(),
    spaced: new Set(),
    inPaths: new Map(),
  };
  for (const spelling of spellingsOf(text, afar)) {
    values.add(spelling).add(pathOf(spelling));
    addNames(names, spelling);
  }
  return names;
}

/**
 * Adds the records and pages `text` names: each `[[link]]`, each id of a memory
 * record that stands as a word of its own, and each path to a page. A label
 * is read too, since it can hold an id.
 */
function addNames(names: TextNames, text: string): void {
  const addWhole = (name: string): void => {
    if (WHOLE_ID_RE.test(name)) names.ids.add(name.replace(PAGE_EXT_RE, ""));
  };
  addWhole(text);
  const whole = targetOf(text).trim();
  if (WHOLE_ID_NAME_RE.test(whole)) names.destinations.add(whole);
  if (text.includes("[[")) {
    for (const [part] of text.matchAll(TO_LINK_END_RE)) {
      const open = part.indexOf("[[");
      if (open < 0) continue;
      const called = stripWikilinkDecoration(part.slice(open + 2, -2));
      const target = called.replace(LINE_RANGE_RE, "");
      addWhole(target);
      // A note can have the form of an id, or an ending like a line, in its name.
      names.destinations.add(called).add(target);
      if (target !== "" && !isRecordId(target)) addPage(names, target);
    }
  }
  for (const rest of text.split("](").slice(1)) {
    for (const target of markdownTargets(rest)) names.destinations.add(target);
  }
  for (const [address] of text.matchAll(OBSIDIAN_ADDRESS_RE)) {
    // A parenthesis or a mark at the end is one of the address or of the sentence.
    for (const each of [address, destinationOf(address)]) {
      names.destinations.add(each).add(each.replace(ALL_END_MARKS_RE, ""));
    }
  }
  if (text.includes("-")) {
    for (const [word] of text.matchAll(RECORD_ID_RE)) {
      for (const end of [WORD_END_RE, EMPHASIS_END_RE]) {
        names.ids.add(word.replace(end, "").replace(PAGE_EXT_RE, ""));
      }
    }
  }
  if (text.includes("/")) {
    for (const { 0: word, index } of text.matchAll(WORD_RE)) {
      const slash = word.indexOf("/", 1);
      if (slash < 0 || slash === word.length - 1) continue;
      const spelled = stripWikilinkDecoration(word).replace(WORD_END_RE, "");
      if (PAGE_PATH_RE.test(spelled)) names.destinations.add(spelled);
      const path = spelled.replace(LINE_RANGE_RE, "");
      addPath(names, path);
      // Emphasis around a path is no part of it, but a name can begin or end so too.
      const plain = path.replace(EMPHASIS_RE, "").replace(LINE_RANGE_RE, "");
      if (plain !== path) addPath(names, plain);
      const lead = /^[*_]*/u.exec(path)![0].length;
      for (const skipped of new Set([0, lead])) {
        const from = path.slice(skipped);
        for (const page of spacedPages(text, index + skipped, from)) names.spaced.add(page);
        for (const page of namesFrom(text, index + skipped, from)) names.spaced.add(page);
      }
    }
  }
}

/**
 * The pages `path` may be the start of, one word after another, when it ends
 * without `.md`. No page is looked for beyond the length a file name can have.
 */
function namesFrom(text: string, index: number, path: string): ReadonlyArray<string> {
  if (!path.startsWith(BRAIN_PREFIX) || PAGE_EXT_RE.test(path)) return [];
  const pages: string[] = [];
  const add = (each: string): number => pages.push(PAGE_EXT_RE.test(each) ? each : `${each}.md`);
  let name = path;
  const isTooLong = (): boolean => name.length - name.lastIndexOf("/") - 1 > MAX_NAME_CHARS;
  if (isTooLong()) return [];
  NEXT_WORD_RE.lastIndex = index + path.length;
  for (let count = 0; count < NAME_WORDS; count++) {
    const word = NEXT_WORD_RE.exec(text)?.[0].slice(0, MAX_NAME_CHARS + 1);
    if (word === undefined) break;
    // The name can also end inside the word, before a quote, a bracket or a bar.
    for (const { index: cut } of word.matchAll(/["'`()[\]{}<>|]/gu)) {
      add(`${name}${word.slice(0, cut)}`);
    }
    name += word;
    // A mark at the end is one of the name or of the sentence around it.
    let ended = name;
    add(ended);
    for (let marks = 0; marks < END_MARKS && END_MARK_RE.test(ended); marks++) {
      ended = ended.replace(END_MARK_RE, "");
      add(ended);
    }
    add(ended.replace(ALL_END_MARKS_RE, ""));
    if (isTooLong()) break;
  }
  return pages;
}

/**
 * The longer names `path`, found at `index` of `text`, may be a part of: up to
 * the next `.md` of the line, and from one of the words before it, since the
 * first folder can hold spaces too.
 */
function spacedPages(text: string, index: number, path: string): ReadonlyArray<string> {
  let page = path;
  if (!PAGE_EXT_RE.test(path)) {
    TO_PAGE_END_RE.lastIndex = index + path.length;
    const rest = TO_PAGE_END_RE.exec(text)?.[0];
    if (rest === undefined) return [];
    page = path + rest;
  }
  const pages = page === path ? [] : [page];
  if (path.startsWith(BRAIN_PREFIX)) return pages;
  const before = text
    .slice(Math.max(0, index - 255), index)
    .split("\n")
    .at(-1)!;
  const starts = [...before.matchAll(WORD_START_RE)].slice(-FOLDER_WORDS);
  return [...pages, ...starts.map((start) => before.slice(start.index) + page)];
}

/** What the texts judged for one view name: most rows repeat the texts of others. */
const readNames = new WeakMap<ArtifactRefView, Map<string, TextNames>>();

/** {@link namesOf}, worked out once for each text a view is asked about. */
function namesFor(refs: ArtifactRefView, text: string): TextNames {
  let known = readNames.get(refs);
  if (known === undefined) readNames.set(refs, (known = new Map()));
  let names = known.get(text);
  if (names === undefined) known.set(text, (names = namesOf(text, refs.withholdsPrivate === true)));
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

/**
 * May the reader see the rule whose page was at `path` at the moment `at` and
 * has been retired since? Its retired page answers for the time it was live. For
 * any other page that is gone nobody can tell, and the answer is no: the id of a
 * signal can be used again too, and no page says when.
 */
function retiredSinceShown(refs: ArtifactRefView, path: string, at?: string): boolean {
  const { pages } = refs;
  const id = RULE_PAGE_RE.exec(path)?.[1];
  if (pages === undefined || id === undefined || at === undefined || !isGone(pages, path)) {
    return false;
  }
  const lives = pages.lives(stripBrainIdPrefix(id));
  if (lives.some(({ began, ended }) => began === null || ended === null)) return false;
  const moment = Date.parse(at);
  const held = lives.filter(({ began, ended }) => began! <= moment && moment <= ended!);
  return held.length > 0 && held.every(({ name }) => refs.visible(name));
}

/** May the reader see the page a text names? One that is not there is nothing to hide. */
function pageShown(refs: ArtifactRefView, page: string, at?: string): boolean {
  if (callsRule(refs, page)) return calledShown(refs, page, at);
  if (!refs.visible(page)) {
    if (refs.pages === undefined || !isGone(refs.pages, page)) return false;
    // A memory page keeps its name in the folder it moved to.
    const name = page.slice(page.lastIndexOf("/") + 1).replace(PAGE_EXT_RE, "");
    return refs.pages.hasPage(name) ? refs.visible(name) : calledShown(refs, page, at);
  }
  // A note is linked by its name alone, whatever folder it is in.
  return (
    (refs.withholdsPrivate === true ||
      page.includes("/") ||
      (refs.pages?.notes(page) ?? []).every(refs.visible)) &&
    calledShown(refs, page, at)
  );
}

/** Where the page of the rule `name` is, live or retired. */
const rulePageOf = (name: string): string =>
  `${name.startsWith(RETIRED_ID_PREFIX) ? BRAIN_RETIRED_REL : BRAIN_PREFERENCES_REL}/${name}.md`;

/**
 * The ids of memory records `target` may call, by the id alone or by the place
 * of its page. With a colon it is an id and its lines, unless a page is called so.
 */
const recordsCalled = (pages: NamedPages, target: string): ReadonlyArray<string> =>
  recordNames(target).filter(
    (id) => WHOLE_ID_RE.test(id) && (!id.includes(":") || pages.hasPage(id)),
  );

/**
 * Whether `target` calls a rule that has or had a page: below local reach the
 * page of its time is asked then, before the one that is there today. A whole path
 * where no page is left stays with {@link retiredSinceShown}.
 */
const callsRule = (refs: ArtifactRefView, target: string): boolean =>
  refs.withholdsPrivate === true &&
  refs.pages !== undefined &&
  !(RULE_PAGE_RE.test(target) && isGone(refs.pages, target)) &&
  recordsCalled(refs.pages, target).some(
    (id) => refs.pages!.lives(stripBrainIdPrefix(id)).length > 0,
  );

/** The {@link hiddenNotes} of each view. */
const hiddenFrom = new WeakMap<ArtifactRefView, ReturnType<typeof hiddenNotes>>();

/**
 * May a reader below local reach see each note that a link, or a field that
 * holds a reference and nothing else, calls `target`?
 * A retired rule has its old id as an alias: {@link recordShown} judges the pages
 * it had. It asks for the id as it is written, so one in another letter case is
 * the name of a note here.
 */
function calledShown(refs: ArtifactRefView, target: string, at?: string): boolean {
  const { pages } = refs;
  if (refs.withholdsPrivate !== true || pages === undefined) return true;
  const ids = recordsCalled(pages, target);
  if (!ids.every((id) => recordShown(refs, id, at))) return false;
  let hidden = hiddenFrom.get(refs);
  if (hidden === undefined) hiddenFrom.set(refs, (hidden = hiddenNotes(pages, refs.visible)));
  const lives = ids.flatMap((id) => pages.lives(stripBrainIdPrefix(id)));
  const rulePages = new Set(lives.map(({ name }) => rulePageOf(name)));
  return hidden(target).every((rel) => rulePages.has(rel));
}

/**
 * May the reader see the artifact an event at `at` is about? The field names it
 * and holds no sentence, so a plain name in it is one of a note too. An event of
 * the timeline has lost the brackets of a link, so a path in it is asked as one.
 */
export function artifactShown(refs: ArtifactRefView, artifact: string, at?: string): boolean {
  return textShown(refs, artifact, at) && calledShown(refs, targetOf(artifact), at);
}

/** Whether `page` spells the path of a page that is not there. */
const isGone = (pages: NamedPages, page: string): boolean =>
  PAGE_EXT_RE.test(page) && !pages.hasPath(page);

/** What a text leads to when all of it is one reference. */
const targetOf = (text: string): string =>
  stripWikilinkDecoration(ANCHORED_WIKILINK_RE.exec(text.trim())?.[1] ?? text);

/** {@link targetOf} without the lines it points at. */
const pathOf = (text: string): string => targetOf(text).replace(LINE_RANGE_RE, "");

/** Whether `text` is the path of a page and no link. */
const isPagePath = (text: string): boolean =>
  !ANCHORED_WIKILINK_RE.test(text.trim()) && PAGE_EXT_RE.test(pathOf(text));

/** Whether `text` is the id of a rule, or a reference to one with whatever follows it. */
function isRuleRef(refs: ArtifactRefView, text: string): boolean {
  const target = targetOf(text).replace(/(?<!\.md):[\d-]*$/u, "");
  if (isRecordId(target)) return !target.startsWith(SIGNAL_ID_PREFIX) && !PAGE_EXT_RE.test(target);
  const called = linkTargets(text);
  return (called.length > 0 ? called : [target]).every((each) => callsRule(refs, each));
}

/** May the reader see everything `text`, logged at `at`, names? */
export function textShown(refs: ArtifactRefView, text: string, at?: string): boolean {
  if (refs.filtersNothing) return true;
  const { values, ids, pages, destinations, spaced, inPaths } = namesFor(refs, text);
  // The id of a rule is judged below, by the page that had it at `at`.
  const valueShown = (value: string): boolean =>
    refs.visible(value) || retiredSinceShown(refs, pathOf(value), at);
  // When the text as it stands leads to a page, another spelling of it names
  // one only when that is there too.
  const isNoPage = (value: string): boolean =>
    refs.pages?.hasPath(pathOf(text)) === true && isGone(refs.pages, pathOf(value));
  if (
    !isRuleRef(refs, text) &&
    !(
      [text, pathOf(text)].every(valueShown) &&
      [...values].every((value) => valueShown(value) || isNoPage(value))
    )
  ) {
    return false;
  }
  const idShown = (id: string): boolean => recordShown(refs, id, at);
  return (
    [...ids].every(idShown) &&
    [...pages].every((page) => pageShown(refs, page, at)) &&
    [...destinations].every((target) => calledShown(refs, target, at)) &&
    [...spaced].every((page) =>
      refs.pages?.hasPath(page) === false ? calledShown(refs, page, at) : pageShown(refs, page, at),
    ) &&
    [...inPaths].every(([path, held]) => {
      const page = [path, `${path}.md`].find((each) => refs.pages?.hasPath(each) === true);
      return page === undefined ? held.every(idShown) : refs.visible(page);
    })
  );
}

/**
 * May the reader see what the brain worked out about `topic`? A question or a
 * contradiction is put together from every page about it and counts them, so
 * one withheld page withholds it.
 */
function topicShown(refs: ArtifactRefView, topic: string): boolean {
  if (refs.pages === undefined) return true;
  // A page that cannot be read may be about this topic too.
  return [...refs.pages.onTopic(topic), ...refs.pages.unread()].every(refs.visible);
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

/**
 * What a list of a dream says about every use of a rule, after the rule: how
 * many there were, when, and the bands of confidence they gave.
 */
const FIGURES_IN: Readonly<Record<string, RegExp>> = {
  confidence_shifts: / \w+ -> \w+(?: \([^()]*\))?$/u,
  reconciliations: / <- applied .*$/su,
};

/** What a merge says about every use and every signal of its two rules. */
const MERGE_FIGURES: ReadonlySet<string> = new Set(["signal_union", "applied_sum", "violated_sum"]);

/**
 * A merge as a reader below local reach may see it. A row does not say which
 * uses its figures count, so nobody there is shown them; the figures of the
 * rule itself are worked out for each reader.
 */
function mergeAtReach(refs: ArtifactRefView, entry: BrainLogEntry): BrainLogEntry {
  if (refs.withholdsPrivate !== true) return entry;
  const kept = Object.entries(entry.body).filter(([key]) => !MERGE_FIGURES.has(key));
  return Object.freeze({ ...entry, body: Object.freeze(Object.fromEntries(kept)) });
}

/** One entry of a dream's list as the reader may see it, `null` when it may not. */
function dreamItemAtReach(
  refs: ArtifactRefView,
  key: string,
  item: string,
  at: string,
): string | null {
  if (key === "contradictions") return topicShown(refs, item) ? item : null;
  if (textShown(refs, item, at)) {
    const figures = refs.withholdsPrivate === true ? FIGURES_IN[key] : undefined;
    return figures === undefined ? item : item.replace(figures, "");
  }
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
  // The body holds a list where the key was repeated. A path without a link is
  // that page alone, and is judged below with the other texts.
  const artifacts = [entry.body["artifact"] ?? []].flat();
  if (!artifacts.every((each) => isPagePath(each) || artifactShown(refs, each, entry.timestamp))) {
    return null;
  }
  const named = logEntryArtifactRefs(entry);
  if (!named.every((text) => text === undefined || textShown(refs, text, entry.timestamp))) {
    return null;
  }
  return entry.eventType === BRAIN_LOG_EVENT_KIND.merge ? mergeAtReach(refs, entry) : entry;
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
