/**
 * The decisions pages of the human view: `decisions.md` with the last
 * {@link VIEW_DECISIONS_RECENT_DAYS} days, and one page per year
 * (`decisions/<YYYY>.md`) with the older months.
 *
 * Two kinds of line:
 *
 *  - a recorded decision (`decision-record`, `decision-resolved`): one line
 *    per decision, "<day>: <title>: <choice>", from the dated entries the
 *    history pages share (`pages.ts` `viewEntries`, which merges a
 *    resolve's two events and drops a decision whose page was forgotten);
 *  - the owner's decision on the pulse board: a question or an approval
 *    that carries the owner's own answer, "<day>: <item summary>:
 *    <answer>", grouped by its project. A withdrawn item, and an item ended
 *    without the owner's words, is no line. The text is the board's, as
 *    written.
 *
 * Shape: month headings, newest first; inside a month the recorded
 * decisions first, then the board answers under their project's heading.
 * The window is counted from the render's clock, so a line moves to its
 * year page once it is older than the window.
 *
 * Privacy: the board lives in `shared` only, and an item whose summary or
 * answer carries a `<private>` region is left out, as every other record
 * family's text is.
 *
 * Editing: a line of either kind takes the generic correction of the
 * view (`corrections.ts`): a reworded line shows the user's words, a
 * deleted one is hidden on this page. A deleted board answer line hides
 * the line here and changes nothing on the board.
 */

import { DAY_MS } from "../store/constants.ts";
import { compareRecords, type StoreRecord } from "../store-engine/index.ts";
import { compareCodeUnits } from "../store/compare.ts";
import { textCarriesPrivateRegion, valueCarriesPrivateRegion } from "../store/private-region.ts";
import type { FoldedItem } from "../pulse/index.ts";
import { VIEW_DECISIONS_DIR, VIEW_DECISIONS_PAGE, VIEW_PAGE_EXT } from "../paths/index.ts";
import { VIEW_DECISIONS_RECENT_DAYS } from "./constants.ts";
import type { ViewStrings } from "./i18n.ts";
import type { ViewPulseOperations } from "./ports.ts";
import {
  FIXED_LINE_KEY_PREFIX,
  idLine,
  linkLabel,
  relativeLink,
  shownTopics,
  type PageLine,
  type PageModel,
  type ViewEntry,
} from "./pages.ts";
import { plainText } from "../text/index.ts";

const BLANK: PageLine = { key: null, text: "" };

/** One owner decision on the pulse board. */
export interface BoardDecision {
  /** `pulse:<item id>`. */
  readonly key: string;
  /** UTC day of the owner's answer, `YYYY-MM-DD`. */
  readonly day: string;
  /** When the answer was recorded, ms. */
  readonly at: number;
  /** The project's name as the board names it; `null` for outside projects. */
  readonly project: string | null;
  readonly text: string;
}

/** "<summary>: <answer>", with no colon after a summary that ends in its own punctuation. */
function answerText(summary: string, answer: string): string {
  return /[?:!.]$/u.test(summary) ? `${summary} ${answer}` : `${summary}: ${answer}`;
}

/** The owner's decision an item holds, or null when it holds none. */
function boardDecisionOf(item: FoldedItem, project: string | null): BoardDecision | null {
  if (item.fields.kind !== "question" && item.fields.kind !== "approval") return null;
  if (item.state === "withdrawn") return null;
  // The owner's own words: an answer record, or a close the owner wrote
  // with an answer. A close an agent wrote is not the owner's words.
  const answer = item.answers.filter((a) => a.authority === "human").at(-1);
  if (answer === undefined) return null;
  const summary = plainText(item.fields.summary);
  const said = plainText(answer.text);
  if (summary === "" || said === "") return null;
  if (textCarriesPrivateRegion(item.fields.summary) || textCarriesPrivateRegion(answer.text)) {
    return null;
  }
  return {
    key: `pulse:${item.id}`,
    day: new Date(answer.at).toISOString().slice(0, 10),
    at: answer.at,
    project,
    text: answerText(summary, said),
  };
}

/**
 * The owner's decisions on the pulse board of the shared records `shared`
 * (the board's stream among them), folded at `now`.
 */
export function boardDecisions(
  shared: ReadonlyArray<StoreRecord>,
  now: number,
  pulse: Pick<
    ViewPulseOperations,
    "PULSE_OUTSIDE_ID" | "foldPulse" | "isPulseRecordKind" | "isPulseV2RecordKind"
  >,
): BoardDecision[] {
  const records = shared.filter(
    (r) =>
      (pulse.isPulseRecordKind(r.kind) || pulse.isPulseV2RecordKind(r.kind)) &&
      !valueCarriesPrivateRegion(r.body),
  );
  if (records.length === 0) return [];
  const fold = pulse.foldPulse(records, { now });
  const out: BoardDecision[] = [];
  for (const item of fold.items.values()) {
    const group = fold.groups.get(item.project);
    const outside = item.projectId === pulse.PULSE_OUTSIDE_ID || group?.kind === "outside";
    const name = outside ? null : (group?.name ?? item.project);
    const decision = boardDecisionOf(item, name);
    if (decision !== null) out.push(decision);
  }
  return out;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** The page of the year archive of `year`. */
export function decisionsYearPage(year: string): string {
  return `${VIEW_DECISIONS_DIR}/${year}${VIEW_PAGE_EXT}`;
}

/** One line of a month, before it is placed. */
interface Line {
  readonly key: string;
  readonly day: string;
  readonly at: number;
  readonly order: StoreRecord | null;
  readonly text: string;
  /** `undefined`: a recorded decision; `null`: outside projects; else the project. */
  readonly project?: string | null;
}

function newestFirst(a: Line, b: Line): number {
  if (a.at !== b.at) return b.at - a.at;
  if (a.order !== null && b.order !== null) return compareRecords(b.order, a.order);
  return compareCodeUnits(a.key, b.key);
}

/** The lines of the months in `lines`, newest month first. */
function monthLines(lines: ReadonlyArray<Line>, strings: ViewStrings): PageLine[] {
  const months = new Map<string, Line[]>();
  for (const line of lines) {
    const month = line.day.slice(0, 7);
    months.set(month, [...(months.get(month) ?? []), line]);
  }
  const out: PageLine[] = [];
  for (const month of [...months.keys()].toSorted((a, b) => compareCodeUnits(b, a))) {
    const all = months.get(month)!;
    const year = month.slice(0, 4);
    const name = MONTHS[Number(month.slice(5, 7)) - 1] ?? month;
    out.push(BLANK, { key: `h:month:${month}`, text: `## ${name} ${year}` }, BLANK);
    for (const line of all.filter((l) => l.project === undefined).toSorted(newestFirst)) {
      out.push({ key: line.key, text: `- ${line.day}: ${line.text}` });
    }
    const board = all.filter((l) => l.project !== undefined);
    const projects = [...new Set(board.map((l) => l.project as string | null))].toSorted((a, b) =>
      a === null ? 1 : b === null ? -1 : compareCodeUnits(a, b),
    );
    for (const project of projects) {
      const title = project ?? strings.outsideProjects;
      // One blank line between blocks, never two.
      if (out.at(-1)?.text !== "") out.push(BLANK);
      out.push({ key: `h:month:${month}:project:${project ?? ""}`, text: `### ${title}` }, BLANK);
      for (const line of board.filter((l) => l.project === project).toSorted(newestFirst)) {
        out.push({ key: line.key, text: `- ${line.day}: ${line.text}` });
      }
    }
  }
  return out;
}

/** A topic a decision line is held by (`view-links.ts` `TopicRef`). */
export interface DecisionTopic {
  readonly id: string;
  readonly title: string;
  readonly page: string;
}

/** How many days of its decisions one topic's line names; the rest are counted. */
const TOPIC_DAYS_SHOWN = 6;

/**
 * The closing section of a decisions page: one fixed line per topic that
 * holds a decision the page shows, linking the topic and naming the days
 * of those decisions, newest first. The decision lines themselves, and the
 * month order, stay as they are: a reader finds a decision's topic by its
 * day here, one click from the topic's page.
 */
function byTopicLines(
  page: string,
  lines: ReadonlyArray<Line>,
  decisionTopic: ReadonlyMap<string, ReadonlyArray<DecisionTopic>>,
  strings: ViewStrings,
): PageLine[] {
  const byTopic = new Map<string, { topic: DecisionTopic; days: string[] }>();
  for (const line of lines) {
    // A decision whose events several topics hold is listed under each.
    for (const topic of decisionTopic.get(line.key) ?? []) {
      const entry = byTopic.get(topic.id) ?? { topic, days: [] };
      entry.days.push(line.day);
      byTopic.set(topic.id, entry);
    }
  }
  if (byTopic.size === 0) return [];
  const out: PageLine[] = [
    BLANK,
    { key: `${FIXED_LINE_KEY_PREFIX}h:by-topic`, text: `## ${strings.decisionsByTopic}` },
    BLANK,
  ];
  const entries = [...byTopic.values()];
  const { shown, more } = shownTopics(
    entries.map((e) => ({ topic: e.topic, weight: e.days.length })),
  );
  const daysOf = new Map(entries.map((e) => [e.topic.id, e.days]));
  for (const topic of shown) {
    const days = daysOf.get(topic.id)!;
    const newest = [...new Set(days)].toSorted((a, b) => compareCodeUnits(b, a));
    const link = `[${linkLabel(topic.title)}](${relativeLink(page, topic.page)})`;
    out.push({
      key: `${FIXED_LINE_KEY_PREFIX}by-topic:${topic.id}`,
      text: `- ${strings.decisionsOfTopic(
        link,
        newest.slice(0, TOPIC_DAYS_SHOWN).join(", "),
        Math.max(0, newest.length - TOPIC_DAYS_SHOWN),
      )}`,
    });
  }
  if (more > 0) {
    out.push({
      key: `${FIXED_LINE_KEY_PREFIX}by-topic-more`,
      text: `- ${strings.topicsMore(more)}`,
    });
  }
  return out;
}

/**
 * `decisions.md` and the year pages: the recorded decisions among
 * `entries` and the owner's board decisions, the last
 * {@link VIEW_DECISIONS_RECENT_DAYS} days before `now` on the page, the
 * older ones on their year's page.
 */
export function decisionsPages(
  storeId: string,
  entries: ReadonlyArray<ViewEntry>,
  board: ReadonlyArray<BoardDecision>,
  strings: ViewStrings,
  now: number,
  decisionTopic: ReadonlyMap<string, ReadonlyArray<DecisionTopic>> = new Map(),
): PageModel[] {
  const lines: Line[] = [];
  for (const entry of entries) {
    if (entry.kind !== "decision") continue;
    const marks = [
      ...(entry.resolved === true ? [strings.decisionResolved] : []),
      ...(entry.review !== undefined ? [strings.reviewOn(entry.review)] : []),
    ];
    const suffix = marks.length === 0 ? "" : ` (${marks.join(", ")})`;
    lines.push({
      key: entry.key,
      day: entry.day,
      at: entry.at,
      order: entry.order,
      text: `${entry.text}${suffix}`,
    });
  }
  for (const decision of board) {
    lines.push({
      key: decision.key,
      day: decision.day,
      at: decision.at,
      order: null,
      text: decision.text,
      project: decision.project,
    });
  }
  const since = new Date(now - VIEW_DECISIONS_RECENT_DAYS * DAY_MS).toISOString().slice(0, 10);
  const recent = lines.filter((l) => l.day >= since);
  const older = lines.filter((l) => l.day < since);
  const years = [...new Set(older.map((l) => l.day.slice(0, 4)))].toSorted((a, b) =>
    compareCodeUnits(b, a),
  );

  const page: PageLine[] = [idLine(storeId, VIEW_DECISIONS_PAGE), BLANK];
  page.push({ key: "h:title", text: `# ${strings.decisionsTitle}` }, BLANK);
  page.push({ key: "p:intro", text: strings.decisionsIntro });
  if (recent.length === 0) {
    page.push(BLANK, {
      key: "p:empty",
      text: older.length === 0 ? strings.decisionsEmpty : strings.decisionsRecentEmpty,
    });
  }
  page.push(...monthLines(recent, strings));
  if (years.length > 0) {
    const links = years.map((y) => `[${y}](${decisionsYearPage(y)})`).join(", ");
    page.push(BLANK, { key: "p:older", text: strings.decisionsOlder(links) });
  }
  page.push(...byTopicLines(VIEW_DECISIONS_PAGE, recent, decisionTopic, strings));
  const pages: PageModel[] = [{ page: VIEW_DECISIONS_PAGE, lines: page }];
  for (const year of years) {
    const path = decisionsYearPage(year);
    const out: PageLine[] = [idLine(storeId, path), BLANK];
    out.push({ key: "h:title", text: `# ${strings.decisionsYearTitle(year)}` }, BLANK);
    out.push({ key: "p:intro", text: strings.decisionsYearIntro });
    const ofYear = older.filter((l) => l.day.startsWith(`${year}-`));
    out.push(...monthLines(ofYear, strings));
    out.push(BLANK, {
      key: "p:back",
      text: `[${strings.decisionsBack}](../${VIEW_DECISIONS_PAGE})`,
    });
    out.push(...byTopicLines(path, ofYear, decisionTopic, strings));
    pages.push({ page: path, lines: out });
  }
  return pages;
}
