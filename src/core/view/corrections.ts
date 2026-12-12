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
import { AUTHORITY_FIELD, PREFERENCE_SET_KIND } from "../store/constants.ts";
import type { StoreRecord } from "../store/envelope.ts";
import { prepareRecords, recordAuthority, RegisterSet, TOMBSTONE } from "../store/fold.ts";
import {
  VIEW_ADDITION_KIND,
  VIEW_CORRECTION_KIND,
  VIEW_DECISIONS_DIR,
  VIEW_DECISIONS_PAGE,
  VIEW_RULE_PAGES,
} from "./constants.ts";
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
import { isTopicEditRefusal, topicAddition, topicCorrection } from "./topic-edits.ts";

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

/** The corrections of one page. */
export interface PageCorrections {
  /** Line key to the user's text, or `null` when the user hid the line. */
  readonly overrides: ReadonlyMap<string, string | null>;
  /** Added lines, in fold order. */
  readonly additions: ReadonlyArray<Addition>;
}

const EMPTY: PageCorrections = { overrides: new Map(), additions: [] };

/** Fold correction and addition records into corrections per page. */
export function foldCorrections(
  input: Iterable<StoreRecord>,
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
      // crash) is one addition.
      if (list.some((a) => a.after === after && a.text === text)) continue;
      additions.set(page, [...list, { id: record.id, after, text }]);
    }
  }
  const out = new Map<string, { overrides: Map<string, string | null>; additions: Addition[] }>();
  const entry = (page: string) => {
    let e = out.get(page);
    if (e === undefined) {
      e = { overrides: new Map(), additions: [] };
      out.set(page, e);
    }
    return e;
  };
  for (const composite of registers.keys()) {
    const [page, key] = composite.split("\u0000") as [string, string];
    const state = registers.get(composite)!;
    entry(page).overrides.set(key, state.removed ? null : state.value);
  }
  for (const [page, list] of additions) entry(page).additions.push(...list);
  return out;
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
 * there, stays on the page under its new name. A correction recorded on
 * the live path wins over one recorded on an earlier path.
 */
export function withEarlierPages(
  all: ReadonlyMap<string, PageCorrections>,
  earlier: ReadonlyMap<string, ReadonlyArray<string>>,
): ReadonlyMap<string, PageCorrections> {
  if (earlier.size === 0) return all;
  const out = new Map(all);
  for (const [page, paths] of earlier) {
    const overrides = new Map<string, string | null>();
    const additions: Addition[] = [];
    for (const path of [...paths, page]) {
      const c = all.get(path);
      if (c === undefined) continue;
      for (const [key, value] of c.overrides) overrides.set(key, value);
      for (const a of c.additions) {
        if (!additions.some((b) => b.after === a.after && b.text === a.text)) additions.push(a);
      }
    }
    if (overrides.size > 0 || additions.length > 0) out.set(page, { overrides, additions });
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
): void {
  const edit = topicCorrection(key, before, text);
  if (edit === null) out.records.push(correction(page, key, text));
  else if (isTopicEditRefusal(edit)) out.refusals.push(edit.refused);
  else out.records.push(...edit);
}

/** The records of one added line: a topic item when its anchor is in one, else an addition. */
function additionRecords(page: string, anchor: string | null, text: string): EditRecord[] {
  return topicAddition(anchor, text) ?? [addition(page, anchor, text)];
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
): EditRecord[] {
  return editOutcome(page, base, baseKeys, edited).records;
}

export function editOutcome(
  page: string,
  base: ReadonlyArray<string>,
  baseKeys: ReadonlyArray<string | null>,
  edited: ReadonlyArray<string>,
): EditOutcome {
  const result: EditOutcome = { records: [], refusals: [] };
  const out = result.records;
  for (const hunk of diffLines(base, edited)) {
    let anchor = anchorAt(baseKeys, hunk.baseStart - 1);
    const baseLen = hunk.baseEnd - hunk.baseStart;
    const otherLen = hunk.otherEnd - hunk.otherStart;
    const paired = Math.min(baseLen, otherLen);
    for (let p = 0; p < paired; p++) {
      const key = baseKeys[hunk.baseStart + p] ?? null;
      const text = edited[hunk.otherStart + p]!.trimEnd();
      if (key === ID_LINE_KEY) {
        // Text typed over the id comment (an editor that hides comments)
        // is the user's, kept as an addition at the top.
        if (text.trim() !== "" && !text.trimStart().startsWith(ID_LINE_START)) {
          out.push(addition(page, null, text));
        }
        continue;
      }
      if (key === null) {
        if (text.trim() !== "") out.push(...additionRecords(page, anchor, text));
        continue;
      }
      // A fixed line reworded or emptied is not the user's to change: the
      // next render writes it again.
      if (isFixedLineKey(key)) continue;
      // A line cleared down to its list marker is emptied too.
      const emptied = text.replace(BARE_LIST_MARKER_RE, "").trim() === "";
      const before = base[hunk.baseStart + p]!;
      correctionRecords(result, page, key, before, emptied ? null : text);
      anchor = key;
    }
    for (let p = paired; p < baseLen; p++) {
      const key = baseKeys[hunk.baseStart + p] ?? null;
      if (key !== null && key !== ID_LINE_KEY && !isFixedLineKey(key)) {
        correctionRecords(result, page, key, base[hunk.baseStart + p]!, null);
      }
    }
    for (let p = paired; p < otherLen; p++) {
      const text = edited[hunk.otherStart + p]!.trimEnd();
      if (text.trim() !== "") out.push(...additionRecords(page, anchor, text));
    }
  }
  return result;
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
  return `o2b view accept ${shellWord(page)}`;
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
  options: { readonly earlierVersion?: boolean } = {},
): {
  readonly records: EditRecord[];
  readonly refusal: EditRefusal | null;
  readonly detail?: string;
} {
  if (options.earlierVersion === true) return earlierVersion(page);
  if (!alignable(base, edited)) return refused("unalignable", REFUSAL_DETAIL.unalignable);
  const { records, refusals } = editOutcome(page, base, baseKeys, edited);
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
    const baseLen = hunk.baseEnd - hunk.baseStart;
    const otherLen = hunk.otherEnd - hunk.otherStart;
    const paired = Math.min(baseLen, otherLen);
    for (let p = 0; p < paired; p++) {
      const b = hunk.baseStart + p;
      out.push(isFixedLineKey(baseKeys[b]) ? base[b]! : edited[hunk.otherStart + p]!);
    }
    for (let p = paired; p < baseLen; p++) {
      const b = hunk.baseStart + p;
      const blankBesideFixed =
        baseKeys[b] === null &&
        base[b] === "" &&
        (isFixedLineKey(baseKeys[b - 1]) || isFixedLineKey(baseKeys[b + 1]));
      if (isFixedLineKey(baseKeys[b]) || blankBesideFixed) out.push(base[b]!);
    }
    out.push(...edited.slice(hunk.otherStart + paired, hunk.otherEnd));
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
