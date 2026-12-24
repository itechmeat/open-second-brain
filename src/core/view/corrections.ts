/**
 * Human edits of view pages as store records (spec `human-view` "Human
 * edits flow back"; task 2.8).
 *
 * An edit is the difference between the merge base (the last rendered
 * text, with the key of every line) and what the user left on disk. Each
 * changed line becomes one human record:
 *
 *  - a rule line of `about-me.md` or `rules.md` reworded: a `preference-set` of that
 *    preference's `principle`; deleted (or emptied): a `preference-set`
 *    that retires it. The page is the user's own account of their rules,
 *    so the change lands on the rule itself;
 *  - any other generated line reworded: a `view-correction` of that line's
 *    key with the user's text; deleted: a `view-correction` that hides it;
 *  - a line the user added: a `view-addition` placed after the nearest
 *    generated line above it;
 *  - a line of a topic page (keyed `t:<topic id>:...`): the topic record
 *    that says the same thing (`topic-edits.ts`), so the edit lands on
 *    the topic and follows it through a rename; a topic line that module
 *    does not map takes the generic correction above, and a line it
 *    refuses refuses the whole edit (see {@link reviewedEdits}).
 *
 * The id comment line, blank layout lines and fixed lines (a link or a
 * count the renderer derives, `pages.ts` `FIXED_LINE_KEY_PREFIX`) are
 * never mapped: an edit of a fixed line is ignored, and the next render
 * writes it again. The next
 * render folds the corrections back in (see {@link applyCorrections}), so
 * summary pages (the history, the profile) keep the user's corrections.
 * Corrections fold like every register: authority, then the later clock.
 */

import { shellWord } from "../shell-quote.ts";
import { AUTHORITY_FIELD } from "../store-engine/index.ts";
import { OWNER_STATEMENT_FLAG, PREFERENCE_SET_KIND } from "../store/constants.ts";
import { compareRecords, type StoreRecord } from "../store-engine/index.ts";
import {
  authorityRank,
  recordAuthority,
  RegisterSet,
  TOMBSTONE,
  type RegisterEntry,
} from "../store/fold.ts";
import { prepareRecords } from "../store-engine/index.ts";
import {
  VIEW_ADDITION_KIND,
  VIEW_CORRECTION_KIND,
  VIEW_RENDER_KIND,
  VIEW_RULE_PAGES,
} from "./constants.ts";
import { VIEW_DECISIONS_DIR, VIEW_DECISIONS_PAGE } from "../paths/index.ts";
import { VIEW_STRINGS } from "./i18n.ts";
import { withoutRuleMarks } from "./rule-pages.ts";
import type { EditRecord } from "./edit-record.ts";
import { alignable, diffLines } from "./line-diff.ts";
import {
  ID_LINE_KEY,
  isFixedLineKey,
  isPassingFixedLineKey,
  type PageLine,
  type PageModel,
} from "./pages.ts";
import {
  isTopicEditRefusal,
  topicAddition,
  topicCorrection,
  type TopicEditCheck,
} from "./topic-edits.ts";

export type { EditRecord } from "./edit-record.ts";

/** Retired status a deleted rule line sets. */
const RETIRED = "retired";

const PREF_KEY_PREFIX = "pref:";
const ADDITION_KEY_PREFIX = "add:";
const LIST_MARKER_RE = /^\s*(?:[-*+]|\d+[.)])\s+/;
/** A list marker with nothing after it is an emptied line too. */
const BARE_LIST_MARKER_RE = /^\s*(?:[-*+]|\d+[.)])(?:\s+|$)/;
/** How the id comment line starts, kept as written or retyped. */
const ID_LINE_START = "<!-- open-second-brain-view";

/**
 * Deleted keyed lines from which one ingest is refused, as a share of the
 * page's keyed lines (and at least this many): a page a sync tool or an
 * app truncated would otherwise retire every rule with human authority.
 * The minimum is deliberate: on a page with one or two keyed lines,
 * deleting them all is an edit a user makes on purpose (removing their
 * last rule), and refusing it would leave no way to make it from the
 * page; a truncation there retires at most two rules, which the page's
 * history and the store keep.
 */
const MASS_DELETION_MIN = 3;
const MASS_DELETION_SHARE = 0.5;

interface Addition {
  readonly id: string;
  readonly after: string | null;
  readonly text: string;
}

/** The record that decided a correction, and its authority. */
type CorrectionWinner = Pick<RegisterEntry<string>, "record" | "authority">;

/** The corrections of one page. */
export interface PageCorrections {
  /** Line key to the user's text, or `null` when the user hid the line. */
  readonly overrides: ReadonlyMap<string, string | null>;
  /**
   * Line key to the record that decided its override, where the fold knows
   * it: a correction carried from another path is weighed against it as
   * one register ({@link withEarlierPages}).
   */
  readonly winners?: ReadonlyMap<string, CorrectionWinner>;
  /** Added lines, in fold order. */
  readonly additions: ReadonlyArray<Addition>;
}

const EMPTY: PageCorrections = { overrides: new Map(), additions: [] };

/** Fold correction and addition records into corrections per page. */
export function foldCorrections(
  input: Iterable<StoreRecord>,
  owners: ReadonlyMap<string, string> = new Map(),
): ReadonlyMap<string, PageCorrections> {
  const { records } = prepareRecords(input);
  const registers = new RegisterSet<string>();
  const additions = new Map<string, Addition[]>();
  for (const record of records) {
    const authority = recordAuthority(record);
    const page = record.body["page"];
    if (authority === null || typeof page !== "string") continue;
    if (record.kind === VIEW_CORRECTION_KIND) {
      const key = record.body["key"];
      const text = record.body["text"];
      const hidden = record.body["hidden"] === true;
      if (typeof key !== "string" || (!hidden && typeof text !== "string")) continue;
      registers.offer(`${page}\u0000${key}`, {
        record,
        authority,
        value: hidden ? TOMBSTONE : (text as string),
      });
    } else if (record.kind === VIEW_ADDITION_KIND) {
      // A line the user added: an addition of any other authority is not one.
      if (authority !== "human") continue;
      const after = record.body["after"];
      const text = record.body["text"];
      if (typeof text !== "string" || (after !== null && typeof after !== "string")) continue;
      const list = additions.get(page) ?? [];
      // The same line added after the same anchor twice (a conflict copy
      // and the page both carry it, or an ingest that ran again after a
      // crash) is one addition; added for two topics that held the path in
      // turn, it is one for each (`owners`, from {@link additionTopics}).
      if (list.some((a) => sameAddition(a, { id: record.id, after, text }, owners))) continue;
      additions.set(page, [...list, { id: record.id, after, text }]);
    }
  }
  const out = new Map<
    string,
    {
      overrides: Map<string, string | null>;
      winners: Map<string, CorrectionWinner>;
      additions: Addition[];
    }
  >();
  const entry = (page: string) => {
    let e = out.get(page);
    if (e === undefined) {
      e = { overrides: new Map(), winners: new Map(), additions: [] };
      out.set(page, e);
    }
    return e;
  };
  for (const composite of registers.keys()) {
    const [page, key] = composite.split("\u0000") as [string, string];
    const state = registers.get(composite)!;
    entry(page).overrides.set(key, state.removed ? null : state.value);
    entry(page).winners.set(key, state.winner);
  }
  for (const [page, list] of additions) entry(page).additions.push(...list);
  return out;
}

/**
 * Whether two additions are the same line: the same text after the same
 * anchor, added for the same topic (`owners`: an addition's id to the
 * topic whose page stood at its path; none for a page of no topic).
 */
function sameAddition(a: Addition, b: Addition, owners: ReadonlyMap<string, string>): boolean {
  return a.after === b.after && a.text === b.text && owners.get(a.id) === owners.get(b.id);
}

/** A year page of the decisions (`decisions/<YYYY>.md`). */
const DECISIONS_YEAR_PAGE_RE = new RegExp(`^${VIEW_DECISIONS_DIR}/\\d{4}\\.md$`, "u");

/**
 * The corrections a page shows. A decision moves from `decisions.md` to
 * its year page once it is older than the window, under the same key, so
 * a year page reads the decisions page's deletions and rewordings as its
 * base layer, its own corrections over them: a line the owner deleted or
 * reworded stays so when it moves.
 */
function correctionsOf(page: string, all: ReadonlyMap<string, PageCorrections>): PageCorrections {
  const own = all.get(page) ?? EMPTY;
  if (!DECISIONS_YEAR_PAGE_RE.test(page)) return own;
  const base = all.get(VIEW_DECISIONS_PAGE);
  if (base === undefined || base.overrides.size === 0) return own;
  const overrides = new Map(base.overrides);
  for (const [key, value] of own.overrides) overrides.set(key, value);
  return { overrides, additions: own.additions };
}

/**
 * `all` with the corrections and additions recorded on each page's
 * earlier paths (`earlier`: a live page to the paths it had before, such
 * as a topic page an earlier build named `topics/<day>-<slug>/topic.md`)
 * carried to it: a line the user added there, or a fixed line hidden
 * there, stays on the page under its new name. Corrections of one line
 * recorded on several of those paths fold as one register: the stronger
 * authority, then the later record, wherever it was recorded, so a page
 * that returns to a path it had before keeps a correction made since on
 * another (a line hidden there stays hidden). The same line
 * added for two topics is kept once for each (`owners`, from
 * {@link additionTopics}), so the filter by topic that follows still
 * finds the page's own.
 */
export function withEarlierPages(
  all: ReadonlyMap<string, PageCorrections>,
  earlier: ReadonlyMap<string, ReadonlyArray<string>>,
  owners: ReadonlyMap<string, string> = new Map(),
): ReadonlyMap<string, PageCorrections> {
  if (earlier.size === 0) return all;
  const out = new Map(all);
  for (const [page, paths] of earlier) {
    const overrides = new Map<string, string | null>();
    const winners = new Map<string, CorrectionWinner>();
    const additions: Addition[] = [];
    for (const path of [...paths, page]) {
      const c = all.get(path);
      if (c === undefined) continue;
      for (const [key, value] of c.overrides) {
        const winner = c.winners?.get(key);
        if (!overrides.has(key) || correctionBeats(winner, winners.get(key))) {
          overrides.set(key, value);
          if (winner === undefined) winners.delete(key);
          else winners.set(key, winner);
        }
      }
      for (const a of c.additions) {
        if (!additions.some((b) => sameAddition(a, b, owners))) additions.push(a);
      }
    }
    if (overrides.size > 0 || additions.length > 0) {
      out.set(page, { overrides, winners, additions });
    }
  }
  return out;
}

/**
 * Whether a correction decided by `next` takes a line from one decided by
 * `current`, as a register would: the stronger authority, then the later
 * record in fold order. A correction whose record is not known takes it,
 * as the path read later did before.
 */
function correctionBeats(
  next: CorrectionWinner | undefined,
  current: CorrectionWinner | undefined,
): boolean {
  if (next === undefined || current === undefined) return true;
  const rank = authorityRank(next.authority) - authorityRank(current.authority);
  return rank !== 0 ? rank > 0 : compareRecords(next.record, current.record) >= 0;
}

/**
 * Per line the user added (by its record id), the topic whose page stood
 * at the addition's path when it was recorded: the topic of the newest
 * render record of that path before it, in the store's order. A path can
 * pass from one topic to another (a topic made earlier that syncs in late
 * takes the name), and the line belongs to the topic it was added to.
 */
export function additionTopics(input: Iterable<StoreRecord>): ReadonlyMap<string, string> {
  const { records } = prepareRecords(input);
  const shown = new Map<string, string>();
  const out = new Map<string, string>();
  for (const record of records) {
    const page = record.body["page"];
    if (typeof page !== "string") continue;
    if (record.kind === VIEW_RENDER_KIND) {
      const topic = record.body["topic"];
      if (typeof topic === "string") shown.set(page, topic);
      else shown.delete(page);
    } else if (record.kind === VIEW_ADDITION_KIND) {
      const topic = shown.get(page);
      if (topic !== undefined) out.set(record.id, topic);
    }
  }
  return out;
}

/**
 * `all` with each topic page's additions narrowed to its own topic's
 * (`pageTopic`: a live page to its topic; `owners`, from
 * {@link additionTopics}): a line added to another topic's page at the
 * same path, or carried from an earlier path that held another topic, is
 * not shown. A line whose topic is unknown (no render named one) stays.
 */
export function withinTopics(
  all: ReadonlyMap<string, PageCorrections>,
  pageTopic: ReadonlyMap<string, string>,
  owners: ReadonlyMap<string, string>,
): ReadonlyMap<string, PageCorrections> {
  const out = new Map(all);
  for (const [page, topic] of pageTopic) {
    const c = all.get(page);
    if (c === undefined) continue;
    const additions = c.additions.filter((a) => (owners.get(a.id) ?? topic) === topic);
    if (additions.length !== c.additions.length) out.set(page, { ...c, additions });
  }
  return out;
}

/** The page with the user's corrections and additions applied. */
export function applyCorrections(
  model: PageModel,
  all: ReadonlyMap<string, PageCorrections>,
): PageModel {
  const corrections = correctionsOf(model.page, all);
  const byAnchor = new Map<string | null, Addition[]>();
  const keys = new Set(model.lines.flatMap((l) => (l.key === null ? [] : [l.key])));
  for (const add of corrections.additions) keys.add(`${ADDITION_KEY_PREFIX}${add.id}`);
  for (const add of corrections.additions) {
    const anchor = add.after !== null && keys.has(add.after) ? add.after : null;
    byAnchor.set(anchor, [...(byAnchor.get(anchor) ?? []), add]);
  }
  const lines: PageLine[] = [];
  const emit = (line: PageLine): void => {
    // A fixed line is always the renderer's own: no correction applies to it.
    const override =
      line.key !== null && !isFixedLineKey(line.key)
        ? corrections.overrides.get(line.key)
        : undefined;
    if (override === null) {
      // hidden, but what was added after it still shows
    } else {
      lines.push(override === undefined ? line : { key: line.key, text: override });
    }
    if (line.key === null) return;
    for (const add of byAnchor.get(line.key) ?? []) {
      emit({ key: `${ADDITION_KEY_PREFIX}${add.id}`, text: add.text });
    }
  };
  for (const line of model.lines) emit(line);
  for (const add of byAnchor.get(null) ?? []) {
    emit({ key: `${ADDITION_KEY_PREFIX}${add.id}`, text: add.text });
  }
  return { ...model, lines };
}

function correction(page: string, key: string, text: string | null): EditRecord {
  if (VIEW_RULE_PAGES.has(page) && key.startsWith(PREF_KEY_PREFIX)) {
    const preference = key.slice(PREF_KEY_PREFIX.length);
    // The marks a rule page adds after a rule are not the rule's words.
    const fields =
      text === null
        ? { status: RETIRED }
        : { principle: withoutRuleMarks(text.replace(LIST_MARKER_RE, "").trim(), VIEW_STRINGS) };
    return {
      stream: "events",
      kind: PREFERENCE_SET_KIND,
      body: { [AUTHORITY_FIELD]: "human", preference, fields },
    };
  }
  return {
    stream: "events",
    kind: VIEW_CORRECTION_KIND,
    body:
      text === null
        ? { [AUTHORITY_FIELD]: "human", page, key, hidden: true }
        : { [AUTHORITY_FIELD]: "human", page, key, text },
  };
}

function addition(page: string, after: string | null, text: string): EditRecord {
  return {
    stream: "events",
    kind: VIEW_ADDITION_KIND,
    body: { [AUTHORITY_FIELD]: "human", page, after, text },
  };
}

/** What the edit of a page turned into: its records, and why lines were refused. */
export interface EditOutcome {
  readonly records: EditRecord[];
  readonly refusals: string[];
}

/** Push the records of one changed keyed line: a topic record when it maps, else a correction. */
function correctionRecords(
  out: EditOutcome,
  page: string,
  key: string,
  before: string,
  text: string | null,
  topics: TopicEditCheck,
): void {
  const edit = topicCorrection(key, before, text, topics);
  if (edit === null) out.records.push(correction(page, key, text));
  else if (isTopicEditRefusal(edit)) out.refusals.push(edit.refused);
  else out.records.push(...edit);
}

/** The records of one added line: a topic item when its anchor is in one, else an addition. */
function additionRecords(
  page: string,
  anchor: string | null,
  text: string,
  topics: TopicEditCheck,
): EditRecord[] {
  return topicAddition(anchor, text, topics) ?? [addition(page, anchor, text)];
}

/**
 * The key of the nearest keyed line at or above `index`, the id line and
 * the fixed lines that come and go with the records (a link to a week,
 * which leaves the section when newer weeks come) excluded: an added line
 * stays below a line that stands, such as its section's heading.
 */
function anchorAt(keys: ReadonlyArray<string | null>, index: number): string | null {
  for (let i = index; i >= 0; i--) {
    const key = keys[i];
    if (key !== null && key !== undefined && key !== ID_LINE_KEY && !isPassingFixedLineKey(key)) {
      return key;
    }
  }
  return null;
}

/**
 * The human records that turn `base` (with its line keys) into `edited`.
 * Line endings and a byte order mark are normalised first, so a phone app
 * that rewrites the whole file in its own style yields only the lines it
 * really changed. A line refused (see {@link reviewedEdits}) gives no
 * record.
 */
export function editRecords(
  page: string,
  base: ReadonlyArray<string>,
  baseKeys: ReadonlyArray<string | null>,
  edited: ReadonlyArray<string>,
  topics: TopicEditCheck,
): EditRecord[] {
  return editOutcome(page, base, baseKeys, edited, topics).records;
}

export function editOutcome(
  page: string,
  base: ReadonlyArray<string>,
  baseKeys: ReadonlyArray<string | null>,
  edited: ReadonlyArray<string>,
  topics: TopicEditCheck,
): EditOutcome {
  const result: EditOutcome = { records: [], refusals: [] };
  const out = result.records;
  for (const hunk of diffLines(base, edited)) {
    let anchor = anchorAt(baseKeys, hunk.baseStart - 1);
    const { pairs, extra } = hunkPairs(hunk, base, baseKeys, edited);
    for (let p = 0; p < pairs.length; p++) {
      const other = pairs[p]!;
      if (other === null) {
        // A line the hunk deletes.
        const key = baseKeys[hunk.baseStart + p] ?? null;
        if (key !== null && key !== ID_LINE_KEY && !isFixedLineKey(key)) {
          correctionRecords(result, page, key, base[hunk.baseStart + p]!, null, topics);
        }
        continue;
      }
      const key = baseKeys[hunk.baseStart + p] ?? null;
      const text = edited[other]!.trimEnd();
      if (key === ID_LINE_KEY) {
        // Text typed over the id comment (an editor that hides comments)
        // is the user's, kept as an addition at the top.
        if (text.trim() !== "" && !text.trimStart().startsWith(ID_LINE_START)) {
          out.push(addition(page, null, text));
        }
        continue;
      }
      if (key === null) {
        if (text.trim() !== "") out.push(...additionRecords(page, anchor, text, topics));
        continue;
      }
      // A fixed line reworded or emptied is not the user's to change: the
      // next render writes it again.
      if (isFixedLineKey(key)) continue;
      // A line cleared down to its list marker is emptied too.
      const emptied = text.replace(BARE_LIST_MARKER_RE, "").trim() === "";
      const before = base[hunk.baseStart + p]!;
      correctionRecords(result, page, key, before, emptied ? null : text, topics);
      anchor = key;
    }
    for (const other of extra) {
      const text = edited[other]!.trimEnd();
      if (text.trim() !== "") out.push(...additionRecords(page, anchor, text, topics));
    }
  }
  return result;
}

/** A blank line of `base` beside a fixed line: it goes and comes back with it. */
function blankBesideFixed(
  base: ReadonlyArray<string>,
  baseKeys: ReadonlyArray<string | null>,
  b: number,
): boolean {
  return (
    baseKeys[b] === null &&
    base[b] === "" &&
    (isFixedLineKey(baseKeys[b - 1]) || isFixedLineKey(baseKeys[b + 1]))
  );
}

/** The level of a Markdown heading line (`## A` is 2), or 0 for any other line. */
function headingLevel(line: string): number {
  const m = /^(#{1,6})[ \t]/u.exec(line);
  return m === null ? 0 : m[1]!.length;
}

/**
 * The fixed headings of a hunk that the edit rewords, each with the edited
 * line that stands in its place, in order: a fixed heading and a later
 * edited line that is a heading of the same level. Only when no line of the
 * hunk that is the user's is a heading of that level, so the edited heading
 * can only be the fixed one reworded, and only when each stretch before a
 * match has at least as many base lines as edited ones, so every line
 * before it pairs in the hunk as it would without the match.
 */
function rewordedHeadings(
  hunk: {
    readonly baseStart: number;
    readonly baseEnd: number;
    readonly otherStart: number;
    readonly otherEnd: number;
  },
  base: ReadonlyArray<string>,
  baseKeys: ReadonlyArray<string | null>,
  edited: ReadonlyArray<string>,
): ReadonlyArray<readonly [number, number]> {
  const userLevels = new Set<number>();
  for (let b = hunk.baseStart; b < hunk.baseEnd; b++) {
    if (!isFixedLineKey(baseKeys[b])) userLevels.add(headingLevel(base[b]!));
  }
  const matches: Array<readonly [number, number]> = [];
  let lastBase = hunk.baseStart - 1;
  let lastOther = hunk.otherStart - 1;
  for (let b = hunk.baseStart; b < hunk.baseEnd; b++) {
    const level = headingLevel(base[b]!);
    if (!isFixedLineKey(baseKeys[b]) || level === 0 || userLevels.has(level)) continue;
    for (let o = lastOther + 1; o < hunk.otherEnd; o++) {
      if (headingLevel(edited[o]!) !== level) continue;
      if (b - lastBase - 1 < o - lastOther - 1) break;
      matches.push([b, o]);
      lastBase = b;
      lastOther = o;
      break;
    }
  }
  return matches;
}

/**
 * How one hunk's lines pair: per base line of the hunk, the edited line
 * that stands in its place (its index in `edited`), or `null` when the
 * hunk deletes it; and the edited lines left over, which are added. Lines
 * pair in order. When the hunk has fewer edited lines than base lines, a
 * fixed heading the edit rewords (an edited heading of the same level,
 * {@link rewordedHeadings}) pairs with that edited line, and in each
 * stretch around it the deleted lines are its fixed lines first, then the
 * blank lines beside them, then the last ones: a fixed line comes back
 * with the next render whatever was typed in its place, so a line the user
 * typed is never paired with one and lost (a heading deleted and the line
 * below it reworded keep the reworded line), and a heading reworded with
 * the user's line below it deleted deletes that line. Both the records of
 * an edit ({@link editOutcome}) and the restore of the fixed lines
 * ({@link withFixedLinesRestored}) read a hunk this one way.
 */
function hunkPairs(
  hunk: {
    readonly baseStart: number;
    readonly baseEnd: number;
    readonly otherStart: number;
    readonly otherEnd: number;
  },
  base: ReadonlyArray<string>,
  baseKeys: ReadonlyArray<string | null>,
  edited: ReadonlyArray<string>,
): { readonly pairs: ReadonlyArray<number | null>; readonly extra: ReadonlyArray<number> } {
  const shrinks = hunk.baseEnd - hunk.baseStart > hunk.otherEnd - hunk.otherStart;
  const matches = shrinks ? rewordedHeadings(hunk, base, baseKeys, edited) : [];
  const pairs: Array<number | null> = [];
  let baseFrom = hunk.baseStart;
  let otherFrom = hunk.otherStart;
  for (const [b, o] of matches) {
    pairs.push(...stretchPairs(baseFrom, b, otherFrom, o, base, baseKeys));
    pairs.push(o);
    baseFrom = b + 1;
    otherFrom = o + 1;
  }
  const otherEnd = Math.min(hunk.otherEnd, otherFrom + (hunk.baseEnd - baseFrom));
  pairs.push(...stretchPairs(baseFrom, hunk.baseEnd, otherFrom, otherEnd, base, baseKeys));
  const extra: number[] = [];
  for (let other = otherEnd; other < hunk.otherEnd; other++) extra.push(other);
  return { pairs, extra };
}

/**
 * The pairs of base lines `baseStart` to `baseEnd` with edited lines
 * `otherStart` to `otherEnd`, which are no more: the base lines left over
 * are deleted, fixed lines first, then the blank lines beside them, then
 * the last ones.
 */
function stretchPairs(
  baseStart: number,
  baseEnd: number,
  otherStart: number,
  otherEnd: number,
  base: ReadonlyArray<string>,
  baseKeys: ReadonlyArray<string | null>,
): Array<number | null> {
  const dropped = new Set<number>();
  const drop = baseEnd - baseStart - (otherEnd - otherStart);
  if (drop > 0) {
    const take = (pick: (b: number) => boolean): void => {
      for (let b = baseStart; b < baseEnd && dropped.size < drop; b++) {
        if (!dropped.has(b) && pick(b)) dropped.add(b);
      }
    };
    take((b) => isFixedLineKey(baseKeys[b]));
    take((b) => blankBesideFixed(base, baseKeys, b));
    for (let b = baseEnd - 1; b >= baseStart && dropped.size < drop; b--) dropped.add(b);
  }
  const pairs: Array<number | null> = [];
  let other = otherStart;
  for (let b = baseStart; b < baseEnd; b++) pairs.push(dropped.has(b) ? null : other++);
  return pairs;
}

/** Why an edit was stored as bytes only, not turned into records. */
export type EditRefusal = "unalignable" | "mass-deletion" | "refused-line" | "earlier-version";

/** What the render report says of each refusal; a refused line says its own reason. */
const REFUSAL_DETAIL: Readonly<
  Record<Exclude<EditRefusal, "refused-line" | "earlier-version">, string>
> = {
  unalignable: "the page changed too much to be read line by line",
  "mass-deletion": "it deletes most of the page's lines",
};

/** The owner's command that applies a refused large edit of `page` (`accept.ts`). */
export function viewAcceptCommand(page: string): string {
  return `o2b view accept ${shellWord(page)} ${OWNER_STATEMENT_FLAG}`;
}

/** Whether a kept version's refusal was for deleting most of the page's lines. */
export function refusedAsMassDeletion(detail: string | null): boolean {
  return detail !== null && detail.includes(REFUSAL_DETAIL["mass-deletion"]);
}

/** Whether `record` retires or hides what its line showed. */
export function isDeletionRecord(record: EditRecord): boolean {
  return isDeletion(record);
}

/** A refused edit: no record, the reason, and the sentence the render report shows. */
interface Refused {
  readonly records: EditRecord[];
  readonly refusal: EditRefusal;
  readonly detail: string;
}

function refused(refusal: EditRefusal, why: string): Refused {
  return {
    records: [],
    refusal,
    detail: `an edit was not applied and is kept for o2b view recover: ${why}`,
  };
}

/**
 * The refusal of every edit of a page an earlier version rendered: its
 * words may be another language's, so none of it is read; the render
 * report says so in one line and names how to see it.
 */
function earlierVersion(page: string): Refused {
  return {
    records: [],
    refusal: "earlier-version",
    detail:
      "an edit made on a page an earlier version rendered was kept for recovery and not " +
      `applied; o2b view recover ${shellWord(page)} shows it`,
  };
}

/**
 * {@link editRecords}, refused (no record, `refusal` and `detail` set)
 * when the edit cannot be trusted line by line: the base was rendered by
 * an earlier version (`earlierVersion`: its render record carries no
 * `fixed_words` stamp, so its words may be another language's and none is
 * read), the pages differ too much to align (lines would pair by position
 * and land on the wrong keys), the edit deletes most of the page's keyed
 * lines (a truncated file), or a line of it is refused (a topic status
 * the view does not name).
 */
export function reviewedEdits(
  page: string,
  base: ReadonlyArray<string>,
  baseKeys: ReadonlyArray<string | null>,
  edited: ReadonlyArray<string>,
  topics: TopicEditCheck,
  options: { readonly earlierVersion?: boolean } = {},
): {
  readonly records: EditRecord[];
  readonly refusal: EditRefusal | null;
  readonly detail?: string;
} {
  if (options.earlierVersion === true) return earlierVersion(page);
  if (!alignable(base, edited)) return refused("unalignable", REFUSAL_DETAIL.unalignable);
  const { records, refusals } = editOutcome(page, base, baseKeys, edited, topics);
  if (refusals.length > 0) return refused("refused-line", [...new Set(refusals)].join("; "));
  const keyed = baseKeys.filter(
    (k) => k !== null && k !== ID_LINE_KEY && !isFixedLineKey(k),
  ).length;
  const deleted = records.filter(isDeletion).length;
  if (deleted >= MASS_DELETION_MIN && deleted > keyed * MASS_DELETION_SHARE) {
    return refused(
      "mass-deletion",
      `${REFUSAL_DETAIL["mass-deletion"]}; if you meant it, ${viewAcceptCommand(page)} ` +
        "shows what it changes and applies it",
    );
  }
  return { records, refusal: null };
}

function isDeletion(record: EditRecord): boolean {
  if (record.kind === VIEW_CORRECTION_KIND) return record.body["hidden"] === true;
  // A topic item's tombstone, or an undo of a goal proposal.
  if (record.stream === "topics") return record.body["removed"] === true || record.kind === "undo";
  const fields = record.body["fields"] as Record<string, unknown> | undefined;
  return record.kind === PREFERENCE_SET_KIND && fields?.["status"] === RETIRED;
}

/**
 * `edited` with every fixed line of `base` (`pages.ts` `isFixedLineKey`)
 * as the render left it: a fixed line reworded is reworded back, one
 * deleted is put back where it stood, with the blank lines beside it that
 * were deleted with it (a section deleted whole comes back with its
 * spacing); every other change stays. The merge
 * that keeps a user's edit of a line the render did not change then never
 * keeps an edit of a fixed line, so the next render writes it again.
 */
export function withFixedLinesRestored(
  base: ReadonlyArray<string>,
  baseKeys: ReadonlyArray<string | null>,
  edited: ReadonlyArray<string>,
): string[] {
  if (!baseKeys.some(isFixedLineKey)) return [...edited];
  const out: string[] = [];
  let at = 0;
  for (const hunk of diffLines(base, edited)) {
    out.push(...edited.slice(at, hunk.otherStart));
    const { pairs, extra } = hunkPairs(hunk, base, baseKeys, edited);
    pairs.forEach((other, p) => {
      const b = hunk.baseStart + p;
      if (other !== null) {
        out.push(isFixedLineKey(baseKeys[b]) ? base[b]! : edited[other]!);
      } else if (isFixedLineKey(baseKeys[b]) || blankBesideFixed(base, baseKeys, b)) {
        out.push(base[b]!);
      }
    });
    out.push(...extra.map((other) => edited[other]!));
    at = hunk.otherEnd;
  }
  out.push(...edited.slice(at));
  return out;
}

/** Split page text into lines: BOM dropped, CRLF and CR read as LF, one trailing newline ignored. */
export function pageLines(text: string): string[] {
  const normal = text.replace(/^\uFEFF/, "").replaceAll(/\r\n?/g, "\n");
  const trimmed = normal.endsWith("\n") ? normal.slice(0, -1) : normal;
  return trimmed === "" ? [] : trimmed.split("\n");
}
