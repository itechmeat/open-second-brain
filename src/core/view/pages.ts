/**
 * The minimal human view pages (design D7, D13 phase 2; task 2.9):
 * `about-me.md`, `history/<YYYY>-W<ww>.md` and `decisions.md`, built from
 * store records only, never from the legacy `Brain/` tree.
 *
 * Every page is a list of lines, each with a key naming what the line
 * shows (`pref:<id>`, `rec:<record id>`, a heading), so an edit the user
 * makes to a line can be mapped back to the record it came from. Page
 * shape:
 *
 *  - the first line is one HTML comment with the store id and the page;
 *  - no frontmatter, and no Obsidian-only links: a `[[target|alias]]` in
 *    quoted text is written as its plain text;
 *  - headings, introductions and labels are fixed English words
 *    (`i18n.ts`); quoted source text (a rule's principle, a note, a
 *    decision's choice) is kept as written, in any language.
 *
 * What a page shows:
 *
 *  - about-me and rules (`rule-pages.ts`): the confirmed rules about the
 *    owner as a person, and every confirmed rule by whom it is about;
 *  - decisions (`decisions-page.ts`): `decision-record` and
 *    `decision-resolved` log events, one line per decision, each as
 *    "<title>: <choice>" (an older event without a title is named by its
 *    decision page's), and the owner's answers on the pulse board;
 *  - history: per ISO week (UTC), day by day, the notes (`note` log events),
 *    decisions, and the rules confirmed that day.
 *
 * Privacy: pages are rendered from the `shared` partition only, and a
 * shared record that carries a `<private>` region is left out of the fold,
 * so nothing private reaches a page a machine without the private
 * partition, or a phone that syncs only the view, can see. A rule whose
 * later versions are private (a private edit of a shared rule) shows its
 * last shared version: text the shared partition already holds, and so
 * every machine of the store already sees.
 */

import { posix } from "node:path";

import {
  DAY_MS,
  LEDGER_ROW_KIND,
  LOG_EVENT_KIND,
  PREFERENCE_EVIDENCE_KIND,
} from "../store/constants.ts";
import { compareRecords, type StoreRecord } from "../store-engine/index.ts";
import {
  foldPreferences,
  preferenceRecordAuthority,
  type PreferenceState,
} from "../store/fold-preferences.ts";
import { parseHlc } from "../store-engine/index.ts";
import { valueCarriesPrivateRegion } from "../store/private-region.ts";
import { compareCodeUnits } from "../store/compare.ts";
import type { DecisionTitles } from "../topics/index.ts";
import { VIEW_HISTORY_DIR, VIEW_PAGE_EXT } from "./constants.ts";
import type { ViewTopicOperations } from "./ports.ts";
import type { ViewStrings } from "./i18n.ts";
import { plainText } from "../text/index.ts";

export { plainText } from "../text/index.ts";

/** One line of a page and the key of what it shows (`null`: layout only). */
export interface PageLine {
  readonly key: string | null;
  readonly text: string;
}

/** A page: its path relative to the view folder (`/`-separated) and its lines. */
export interface PageModel {
  readonly page: string;
  readonly lines: ReadonlyArray<PageLine>;
  /** The topic a topic page or archive shows. */
  readonly topic?: string;
}

/** Key of the id comment line; never mapped to a record. */
export const ID_LINE_KEY = "#id";

/**
 * Prefix of the key of a fixed line: a line the renderer derives in full
 * from other records (a link to a week or a topic, a count) and that says
 * nothing of its own. An edit of such a line, or its deletion, is not
 * ingested: no record is written, and the next render writes the line
 * again. A line the user adds next to one is theirs, as anywhere.
 */
export const FIXED_LINE_KEY_PREFIX = "fixed:";

/**
 * A relative Markdown link destination from page `from` to page `to`, both
 * view-relative (`/`-separated): `../topics/x/x.md` from a history week. A
 * space is written `%20`, so the destination needs no angle brackets and
 * resolves in a notes application and in any Markdown reader alike.
 */
export function relativeLink(from: string, to: string): string {
  return posix.relative(posix.dirname(from), to).replaceAll(" ", "%20");
}

/**
 * `text` as the text of a Markdown link: a backslash and a bracket are
 * escaped, so a title such as `[v2] Search index` never closes the link
 * early.
 */
export function linkLabel(text: string): string {
  return text.replaceAll(/[\\[\]]/gu, (c) => `\\${c}`);
}

/**
 * How many topics a history week, or a decisions page, links; the rest
 * are counted in one line. Those with the most lines on the page come
 * first, so a week of an import or a busy sprint stays a page of the
 * week, not an index of every topic.
 */
export const PAGE_TOPICS_SHOWN = 10;

/**
 * The topics a page links out of `all`, each with its weight on the page:
 * the {@link PAGE_TOPICS_SHOWN} heaviest (then by title, then id), shown
 * by title; and how many are left out.
 */
export function shownTopics<T extends { readonly id: string; readonly title: string }>(
  all: ReadonlyArray<{ readonly topic: T; readonly weight: number }>,
): { readonly shown: T[]; readonly more: number } {
  const heaviest = all
    .toSorted(
      (a, b) =>
        b.weight - a.weight ||
        compareCodeUnits(a.topic.title, b.topic.title) ||
        compareCodeUnits(a.topic.id, b.topic.id),
    )
    .slice(0, PAGE_TOPICS_SHOWN)
    .map((x) => x.topic);
  return {
    shown: heaviest.toSorted(
      (a, b) => compareCodeUnits(a.title, b.title) || compareCodeUnits(a.id, b.id),
    ),
    more: Math.max(0, all.length - PAGE_TOPICS_SHOWN),
  };
}

/** Whether `key` names a fixed line ({@link FIXED_LINE_KEY_PREFIX}). */
export function isFixedLineKey(key: string | null | undefined): boolean {
  return typeof key === "string" && key.startsWith(FIXED_LINE_KEY_PREFIX);
}

/** A fixed line that stands while its page does: a section heading, a topic's opening day. */
const STANDING_FIXED_KEY_RE = /(?:^fixed:|:)h:[^:]*$|:opened$/u;

/**
 * Whether `key` names a fixed line that comes and goes with the records (a
 * link to a week, a topic or a neighbour, a count): a line the user adds
 * below one is anchored to the nearest line that stands, never to it.
 */
export function isPassingFixedLineKey(key: string | null | undefined): boolean {
  return isFixedLineKey(key) && !STANDING_FIXED_KEY_RE.test(key!);
}

/** Log event types the pages show. */
const NOTE_EVENT = "note";
/** A model verdict on whether a note belongs in the weekly history (design D10). */
const HISTORY_VERDICT_KIND = "history-verdict";
const DECISION_RECORD_EVENT = "decision-record";
const DECISION_RESOLVED_EVENT = "decision-resolved";

/** The log event types a page shows ({@link viewEntries}). */
const VIEW_EVENT_TYPES: ReadonlySet<unknown> = new Set([
  NOTE_EVENT,
  DECISION_RECORD_EVENT,
  DECISION_RESOLVED_EVENT,
]);

/**
 * Whether the render needs `record`: every record but a ledger row, which
 * no page shows, and a log event no page shows. A migrated store's log is
 * mostly events of other types (evidence, sessions, injections) and its
 * ledgers hold a row per injection, so the render's read keeps neither.
 */
export function isViewInput(
  record: StoreRecord,
  topics: Pick<ViewTopicOperations, "isDecisionEvent">,
): boolean {
  if (record.kind === LEDGER_ROW_KIND) return false;
  return (
    record.kind !== LOG_EVENT_KIND ||
    VIEW_EVENT_TYPES.has(record.body["event_type"]) ||
    // Topic pages show a held decision's outcome (`topics/held-decisions.ts`).
    topics.isDecisionEvent(record)
  );
}

/**
 * What a pass keeps of each record it reads ({@link isViewInput}). Past
 * `readUntilMs` on the pass's clock the read ends in an error: a read of
 * the whole store is one synchronous step, which no timer can end.
 */
export function viewInputs(options: {
  readonly topics: Pick<ViewTopicOperations, "isDecisionEvent">;
  readonly now?: () => number;
  readonly readUntilMs?: number;
}): (record: StoreRecord) => boolean {
  const { topics, readUntilMs: until } = options;
  const now = options.now ?? Date.now;
  return (record) => {
    if (until !== undefined && now() > until) {
      throw new Error("the pass ran out of its time while it read the store");
    }
    return isViewInput(record, topics);
  };
}

/** The confirmed and retired statuses of a preference. */
const CONFIRMED = "confirmed";
const RETIRED = "retired";

/** The id comment line of `page`. */
export function idLine(storeId: string, page: string): PageLine {
  return {
    key: ID_LINE_KEY,
    text: `<!-- open-second-brain-view store=${storeId} page=${page} -->`,
  };
}

const BLANK: PageLine = { key: null, text: "" };

function principleOf(state: PreferenceState): string | null {
  const principle = state.fields["principle"];
  return typeof principle === "string" && plainText(principle) !== "" ? plainText(principle) : null;
}

/**
 * Every preference as the `shared` partition alone folds it: a record that
 * carries a `<private>` region is left out of the fold, and records in
 * `private` are never read, so a private edit of a shared rule leaves the
 * page showing the rule's last shared version.
 */
export function sharedPreferences(shared: ReadonlyArray<StoreRecord>): PreferenceState[] {
  const usable = shared.filter(
    (r) => r.kind === PREFERENCE_EVIDENCE_KIND || !valueCarriesPrivateRegion(r.body),
  );
  return [...foldPreferences(usable).preferences.values()];
}

/** The confirmed preferences with a principle, in id order. */
export function confirmedPreferences(prefs: ReadonlyArray<PreferenceState>): PreferenceState[] {
  return prefs.filter(
    (p) => p.exists && p.fields["status"] === CONFIRMED && principleOf(p) !== null,
  );
}

/** A dated entry of the history and decisions pages. */
export interface ViewEntry {
  readonly key: string;
  /** UTC day, `YYYY-MM-DD`. */
  readonly day: string;
  readonly kind: "note" | "decision" | "rule" | "retired";
  readonly text: string;
  readonly review?: string;
  /** A decision that closed an open decision (`decision-resolved`). */
  readonly resolved?: boolean;
  /** The ids of later records shown by this entry's line (decision events of one decision). */
  readonly records?: ReadonlyArray<string>;
  /** Fold position, for a stable order within a day. */
  readonly order: StoreRecord;
  /**
   * When it happened, in ms: the time the record's body states (a log
   * event's `timestamp`, a rule's `confirmed_at`, a retirement's
   * `retired_at`), else its clock. A record imported by the store
   * migration carries the clock of the import, so only the body's time
   * says when the legacy event happened.
   */
  readonly at: number;
}

/** The time a body states, else the record's clock, in ms. */
function momentOf(record: StoreRecord, timestamp: unknown): number {
  if (typeof timestamp === "string") {
    const ms = Date.parse(timestamp);
    if (Number.isFinite(ms)) return ms;
  }
  return parseHlc(record.hlc)!.physical;
}

function dayOf(record: StoreRecord, timestamp: unknown): string {
  return new Date(momentOf(record, timestamp)).toISOString().slice(0, 10);
}

function textField(body: unknown, field: string): string | null {
  if (typeof body !== "object" || body === null) return null;
  const value = (body as Record<string, unknown>)[field];
  return typeof value === "string" && plainText(value) !== "" ? plainText(value) : null;
}

/**
 * The text of a decision entry: "<title>: <choice>", since the option
 * chosen alone ("one markdown page") does not say what was decided. The
 * title is the event's own `title` field; an event written before decision
 * events carried one is named by the title of the decision page it links,
 * a shared one (`topics/decision-titles.ts`), and reads as its choice only
 * when no such page is held. A title that ends in its own punctuation (a
 * question) gets no colon. Topic pages name a held decision by the same
 * rule.
 */
function decisionEntryText(
  payload: unknown,
  choiceField: string,
  titles: DecisionTitles,
  topics: Pick<ViewTopicOperations, "decisionEventTitle">,
): string | null {
  const choice = textField(payload, choiceField);
  const fields =
    typeof payload === "object" && payload !== null ? (payload as Record<string, unknown>) : {};
  const named = topics.decisionEventTitle(fields, titles, false);
  const title = named === null || plainText(named) === "" ? null : plainText(named);
  if (choice === null || title === null) return choice;
  return /[?:!.]$/u.test(title) ? `${title} ${choice}` : `${title}: ${choice}`;
}

/**
 * The record that retired `pref`, when the user did (an edit of the
 * profile page, or a command): the winning `status` is `retired` and its
 * record has human authority. Retirements by an agent or by dream are not
 * history a person needs to read.
 */
function humanRetirement(pref: PreferenceState): StoreRecord | null {
  if (!pref.exists || pref.fields["status"] !== RETIRED || principleOf(pref) === null) return null;
  const winner = pref.history.find((r) => r.id === pref.fieldWinners["status"]);
  // A state copy (`rule-states-follow-rules`) ranks as the record it copies.
  return winner !== undefined && preferenceRecordAuthority(winner) === "human" ? winner : null;
}

/**
 * Notes and decisions from shared log events, the day each confirmed rule
 * was confirmed, and the day the user retired a rule. `prefs` is every
 * shared preference ({@link sharedPreferences}).
 */
/**
 * The note records the weekly history leaves out: the newest
 * `history-verdict` record per note (design D10, `human_readable`)
 * decides - a model verdict with `keep: false` hides the note, a later
 * `keep: true` brings it back. Decisions and confirmed rules are never
 * named by a verdict and never hidden.
 */
function historyHiddenNotes(shared: ReadonlyArray<StoreRecord>): Set<string> {
  const hidden = new Set<string>();
  for (const record of shared) {
    if (record.kind !== HISTORY_VERDICT_KIND) continue;
    const note = record.body["record"];
    if (typeof note !== "string") continue;
    if (record.body["keep"] === false) hidden.add(note);
    else hidden.delete(note);
  }
  return hidden;
}

export function viewEntries(
  shared: ReadonlyArray<StoreRecord>,
  prefs: ReadonlyArray<PreferenceState>,
  /**
   * The decision page titles of the same read (`decision-titles.ts`, every
   * shared version folded, none when the read missed a version): an older
   * decision event is named by its page's title, and an event whose page
   * was forgotten (removed or tombstoned) is not shown.
   */
  titles: DecisionTitles,
  topics: Pick<ViewTopicOperations, "decisionEventTitle">,
): ViewEntry[] {
  const entries: ViewEntry[] = [];
  const hiddenNotes = historyHiddenNotes(shared);
  // One entry per decision: the events that name the same decision page
  // (a resolve writes a `decision-record` and a `decision-resolved` for
  // it) give one line, keyed by the first of them.
  const decisionAt = new Map<string, number>();
  for (const record of shared) {
    if (record.kind !== LOG_EVENT_KIND || valueCarriesPrivateRegion(record.body)) continue;
    const type = record.body["event_type"];
    const payload = record.body["body"];
    const day = dayOf(record, record.body["timestamp"]);
    const at = momentOf(record, record.body["timestamp"]);
    const key = `rec:${record.id}`;
    if (type === NOTE_EVENT) {
      const text = textField(payload, "text");
      if (text !== null && !hiddenNotes.has(record.id)) {
        entries.push({ key, day, kind: "note", text, order: record, at });
      }
    } else if (type === DECISION_RECORD_EVENT || type === DECISION_RESOLVED_EVENT) {
      const link =
        typeof payload === "object" && payload !== null
          ? (payload as Record<string, unknown>)["decision"]
          : undefined;
      // A forgotten decision leaves every page that names it.
      if (titles.gone(link)) continue;
      const text = decisionEntryText(
        payload,
        type === DECISION_RECORD_EVENT ? "chosen" : "choice",
        titles,
        topics,
      );
      if (text === null) continue;
      const review = textField(payload, "review_date") ?? undefined;
      const resolved = type === DECISION_RESOLVED_EVENT;
      const page = typeof link === "string" && link.trim() !== "" ? link.trim() : null;
      const held = page === null ? undefined : decisionAt.get(page);
      if (held !== undefined) {
        const first = entries[held]!;
        entries[held] = {
          ...first,
          ...(first.review === undefined && review !== undefined ? { review } : {}),
          ...(resolved ? { resolved: true } : {}),
          records: [...(first.records ?? []), record.id],
        };
        continue;
      }
      if (page !== null) decisionAt.set(page, entries.length);
      entries.push({
        key,
        day,
        kind: "decision",
        text,
        ...(review !== undefined ? { review } : {}),
        ...(resolved ? { resolved: true } : {}),
        order: record,
        at,
      });
    }
  }
  for (const pref of prefs) {
    const retiredBy = humanRetirement(pref);
    if (retiredBy !== null) {
      const retiredAt = (retiredBy.body["fields"] as Record<string, unknown> | undefined)?.[
        "retired_at"
      ];
      entries.push({
        key: `retired:${pref.id}`,
        day: dayOf(retiredBy, retiredAt),
        kind: "retired",
        text: principleOf(pref)!,
        order: retiredBy,
        at: momentOf(retiredBy, retiredAt),
      });
      continue;
    }
    if (confirmedPreferences([pref]).length === 0) continue;
    // The record whose confirmation holds now (the status field's winner),
    // not the first that ever confirmed it: a rule confirmed, retired and
    // confirmed again is new on the day of the confirmation in force.
    const confirmedBy = pref.history.find((r) => r.id === pref.fieldWinners["status"]);
    if (confirmedBy === undefined) continue;
    const confirmedAt = (confirmedBy.body["fields"] as Record<string, unknown>)["confirmed_at"];
    entries.push({
      key: `rule:${pref.id}`,
      day: dayOf(confirmedBy, confirmedAt),
      kind: "rule",
      text: principleOf(pref)!,
      order: confirmedBy,
      at: momentOf(confirmedBy, confirmedAt),
    });
  }
  return entries;
}

/** The history line text of one entry, by its kind. */
function historyLabel(strings: ViewStrings, entry: ViewEntry): string {
  switch (entry.kind) {
    case "decision":
      return strings.historyDecision(entry.text);
    case "rule":
      return strings.historyRule(entry.text);
    case "retired":
      return strings.historyRetired(entry.text);
    case "note":
      return entry.text;
  }
}

/** ISO 8601 week of a UTC day: its week-numbering year and week. */
export function isoWeek(day: string): { year: number; week: number } {
  const date = new Date(`${day}T00:00:00Z`);
  const weekday = (date.getUTCDay() + 6) % 7; // Monday 0
  const thursday = new Date(date.getTime() + (3 - weekday) * DAY_MS);
  const year = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Weekday = (jan4.getUTCDay() + 6) % 7;
  const week1Monday = jan4.getTime() - jan4Weekday * DAY_MS;
  const week = Math.floor((thursday.getTime() - week1Monday) / (7 * DAY_MS)) + 1;
  return { year, week };
}

/** Page path of the history week `year`-W`week`. */
export function historyPagePath(year: number, week: number): string {
  return `${VIEW_HISTORY_DIR}/${year}-W${String(week).padStart(2, "0")}${VIEW_PAGE_EXT}`;
}

/** A topic a history week links (`view-links.ts` `TopicRef`). */
interface WeekTopic {
  readonly id: string;
  readonly title: string;
  readonly page: string;
  /** The lines of the week that show its records: the busiest topics are linked. */
  readonly lines: number;
}

/**
 * One history page per ISO week that has entries. Each closes with two
 * fixed parts: the topics whose records the week shows (`weekTopics`, by
 * week page), and links to the nearest earlier and later weeks that have
 * a page.
 */
export function historyPages(
  storeId: string,
  entries: ReadonlyArray<ViewEntry>,
  strings: ViewStrings,
  weekTopics: ReadonlyMap<string, ReadonlyArray<WeekTopic>> = new Map(),
  weekHubs: ReadonlyMap<
    string,
    ReadonlyArray<{ readonly project: string; readonly page: string }>
  > = new Map(),
): PageModel[] {
  const weeks = new Map<string, { year: number; week: number; entries: ViewEntry[] }>();
  for (const entry of entries) {
    const { year, week } = isoWeek(entry.day);
    const path = historyPagePath(year, week);
    const bucket = weeks.get(path) ?? { year, week, entries: [] };
    bucket.entries.push(entry);
    weeks.set(path, bucket);
  }
  const pages: PageModel[] = [];
  const ordered = [...weeks].toSorted(([a], [b]) => compareCodeUnits(a, b));
  for (const [index, [path, bucket]] of ordered.entries()) {
    const lines: PageLine[] = [idLine(storeId, path), BLANK];
    lines.push({ key: "h:title", text: `# ${strings.historyTitle(bucket.year, bucket.week)}` });
    lines.push(BLANK, { key: "p:intro", text: strings.historyIntro });
    const days = bucket.entries.toSorted(
      (a, b) => compareCodeUnits(a.day, b.day) || a.at - b.at || compareRecords(a.order, b.order),
    );
    let current: string | null = null;
    for (const entry of days) {
      if (entry.day !== current) {
        current = entry.day;
        const weekday = strings.weekdays[(new Date(`${entry.day}T00:00:00Z`).getUTCDay() + 6) % 7];
        lines.push(
          BLANK,
          { key: `h:day:${entry.day}`, text: `## ${weekday}, ${entry.day}` },
          BLANK,
        );
      }
      lines.push({ key: entry.key, text: `- ${historyLabel(strings, entry)}` });
    }
    const topics = weekTopics.get(path) ?? [];
    if (topics.length > 0) {
      const { shown, more } = shownTopics(topics.map((t) => ({ topic: t, weight: t.lines })));
      lines.push(
        BLANK,
        { key: `${FIXED_LINE_KEY_PREFIX}h:topics`, text: `## ${strings.historyTopics}` },
        BLANK,
        ...shown.map((topic) => ({
          key: `${FIXED_LINE_KEY_PREFIX}topic:${topic.id}`,
          text: `- [${linkLabel(topic.title)}](${relativeLink(path, topic.page)})`,
        })),
        ...(more > 0
          ? [{ key: `${FIXED_LINE_KEY_PREFIX}topics-more`, text: `- ${strings.topicsMore(more)}` }]
          : []),
      );
    }
    // The hubs of the projects those topics belong to (change topics-by-project).
    const hubs = weekHubs.get(path) ?? [];
    if (hubs.length > 0) {
      lines.push(
        BLANK,
        { key: `${FIXED_LINE_KEY_PREFIX}h:projects`, text: `## ${strings.historyProjects}` },
        BLANK,
        ...hubs.map((hub) => ({
          key: `${FIXED_LINE_KEY_PREFIX}project:${hub.project}`,
          text: `- [${linkLabel(plainText(hub.project))}](${relativeLink(path, hub.page)})`,
        })),
      );
    }
    const weekLink = (other: string): string =>
      `[${other.split("/").at(-1)!.replace(/\.md$/u, "")}](${relativeLink(path, other)})`;
    const earlier = ordered[index - 1]?.[0];
    const later = ordered[index + 1]?.[0];
    const neighbours = [
      ...(earlier !== undefined ? [strings.historyEarlier(weekLink(earlier))] : []),
      ...(later !== undefined ? [strings.historyLater(weekLink(later))] : []),
    ];
    if (neighbours.length > 0) {
      lines.push(BLANK, { key: `${FIXED_LINE_KEY_PREFIX}weeks`, text: neighbours.join("; ") });
    }
    pages.push({ page: path, lines });
  }
  return pages;
}
