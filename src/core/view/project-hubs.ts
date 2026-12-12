/**
 * One hub page per project (change topics-by-project, advice sections 1
 * and 7): `hubs/<name>.md`, the place a person opens to see a
 * project's living work. It is rendered from the topic fold and the
 * render's own entries and links, with no model:
 *
 *  1. the living topics of the project (active, waiting, blocked, on
 *     hold), newest activity first;
 *  2. its dormant topics, then the topics done or closed lately;
 *  3. the decisions its topics hold from the last weeks, newest first,
 *     each with the topic that holds it, and a link to every decision;
 *  4. the history weeks its topics' records show, newest first.
 *
 * Only shared, rendered topics take part (`topic-pages.ts`
 * `topicFolders`), so private content never reaches a hub and every link
 * resolves. A project has a hub while one of its topics is rendered. A
 * hub is no dump: it holds links and counts, never a note. Every line but
 * the id line is a fixed line (`pages.ts` `FIXED_LINE_KEY_PREFIX`): an
 * edit of one writes nothing and the next render writes it again; a line
 * the user adds is kept as theirs.
 *
 * `<name>` is the project key, letters, marks and digits of any script
 * joined by `-`, which every file system takes; a key Windows reserves as
 * a device name (`con`, `aux`) takes `-project`. Pure: the windows of
 * "lately" are measured from the render's clock, so an idle render at
 * the same clock writes the same bytes.
 */

import { compareCodeUnits } from "../store/compare.ts";
import { TOPIC_PROJECT_SCOPE_PREFIX } from "../topics/constants.ts";
import type { TopicFold, TopicState } from "../topics/fold.ts";
import { VIEW_DECISIONS_PAGE, VIEW_PAGE_EXT, VIEW_PROJECTS_DIR } from "./constants.ts";
import type { ViewStrings } from "./i18n.ts";
import { RESERVED_DEVICE_NAME_RE } from "./page-path.ts";
import {
  FIXED_LINE_KEY_PREFIX,
  idLine,
  linkLabel,
  plainText,
  relativeLink,
  type PageLine,
  type PageModel,
  type ViewEntry,
} from "./pages.ts";
import { lineText, renderedTopics, topicPagePath } from "./topic-pages.ts";
import type { TopicRef } from "./view-links.ts";

/** How many topics a hub lists per section; the rest are counted. */
export const HUB_TOPICS_SHOWN = 20;
/** How many dormant or lately closed topics a hub lists; the rest are counted. */
export const HUB_QUIET_SHOWN = 10;
/** How many decisions a hub lists. */
export const HUB_DECISIONS_SHOWN = 12;
/** How many history weeks a hub links; the earlier ones are counted. */
export const HUB_WEEKS_SHOWN = 8;
/** The window of "lately" for decisions, in days before the render. */
export const HUB_DECISION_DAYS = 28;
/** The window of "lately" for closed topics, in days before the render. */
export const HUB_CLOSED_DAYS = 42;
/** Longest decision text on a hub line, in code points. */
const HUB_DECISION_TEXT_MAX = 160;

const DAY_MS = 86_400_000;
const LIVING: ReadonlySet<string> = new Set(["active", "waiting", "blocked", "on-hold"]);
const BLANK: PageLine = { key: null, text: "" };

/** The project key of a topic scope, or `null` for the personal scope. */
export function scopeProject(scope: string): string | null {
  return scope.startsWith(TOPIC_PROJECT_SCOPE_PREFIX)
    ? scope.slice(TOPIC_PROJECT_SCOPE_PREFIX.length)
    : null;
}

/**
 * The key two names collide under on a file system that ignores case (the
 * default on Windows and macOS): final and medial sigma are one name there.
 */
function caseBlind(name: string): string {
  return name.toUpperCase().toLowerCase();
}

/**
 * The hub page of every project a rendered topic belongs to, project key
 * to view-relative page, in key order. A key Windows reserves takes
 * `-project`. Names are given oldest project first (by its oldest rendered
 * topic), so a project that comes later and would share a file name with
 * one already there (`con` beside `con-project`, two keys one name where
 * case is ignored) takes `-2`, `-3`, and no hub that exists is renamed.
 */
export function projectHubPages(fold: TopicFold): Map<string, string> {
  const oldest = new Map<string, number>();
  for (const topic of renderedTopics(fold)) {
    const project = scopeProject(topic.scope);
    if (project === null || project === "") continue;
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
    named.set(key, `${VIEW_PROJECTS_DIR}/${name}${VIEW_PAGE_EXT}`);
  }
  return new Map([...named].toSorted(([a], [b]) => compareCodeUnits(a, b)));
}

/** A hub a history week links. */
export interface HubRef {
  readonly project: string;
  readonly page: string;
}

/** Per history week, the hubs of the topics it links, in key order. */
export function weekHubs(
  weekTopics: ReadonlyMap<string, ReadonlyArray<TopicRef>>,
  fold: TopicFold,
  hubs: ReadonlyMap<string, string>,
): Map<string, HubRef[]> {
  const out = new Map<string, HubRef[]>();
  for (const [week, topics] of weekTopics) {
    const projects = new Set<string>();
    for (const ref of topics) {
      const topic = fold.topics.get(ref.id);
      const project = topic === undefined ? null : scopeProject(topic.scope);
      if (project !== null && hubs.has(project)) projects.add(project);
    }
    if (projects.size === 0) continue;
    out.set(
      week,
      [...projects]
        .toSorted(compareCodeUnits)
        .map((project) => ({ project, page: hubs.get(project)! })),
    );
  }
  return out;
}

function dayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function byActivity(a: TopicState, b: TopicState): number {
  return b.updatedAt - a.updatedAt || compareCodeUnits(a.id, b.id);
}

export interface HubInput {
  readonly storeId: string;
  readonly fold: TopicFold;
  /** Topic id to its view folder (`topicFolders`). */
  readonly folders: ReadonlyMap<string, string>;
  /** Project key to its hub page (`projectHubPages`). */
  readonly hubs: ReadonlyMap<string, string>;
  /** The entries of the render's history and decision pages. */
  readonly entries: ReadonlyArray<ViewEntry>;
  /** Decision line key to the topics that hold it (`view-links.ts`). */
  readonly decisionTopic: ReadonlyMap<string, ReadonlyArray<TopicRef>>;
  /** Topic id to its history weeks, newest first (`view-links.ts`). */
  readonly topicWeeks: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly strings: ViewStrings;
  /** The render's clock, in ms. */
  readonly now: number;
}

/** Every project's hub page. */
export function projectHubPagesOf(input: HubInput): PageModel[] {
  const byProject = new Map<string, TopicState[]>();
  for (const topic of renderedTopics(input.fold)) {
    const project = scopeProject(topic.scope);
    if (project === null || !input.hubs.has(project) || !input.folders.has(topic.id)) continue;
    byProject.set(project, [...(byProject.get(project) ?? []), topic]);
  }
  return [...input.hubs].map(([project, page]) =>
    hubPage(input, project, page, byProject.get(project) ?? []),
  );
}

/** The key of a hub's fixed line. */
function fixed(key: string): string {
  return `${FIXED_LINE_KEY_PREFIX}hub:${key}`;
}

function hubPage(
  input: HubInput,
  project: string,
  page: string,
  topics: ReadonlyArray<TopicState>,
): PageModel {
  const { strings } = input;
  const link = (topic: TopicState): string =>
    `[${linkLabel(plainText(topic.title))}](${relativeLink(page, topicPagePath(input.folders.get(topic.id)!))})`;
  const topicLine = (topic: TopicState): PageLine => ({
    key: fixed(`topic:${topic.id}`),
    text: `- ${strings.hubTopicLine(link(topic), strings.topicStatus[topic.status], dayOf(topic.updatedAt))}`,
  });
  const lines: PageLine[] = [idLine(input.storeId, page), BLANK];
  lines.push({ key: fixed("h:title"), text: `# ${strings.hubTitle(plainText(project))}` });
  lines.push(BLANK, { key: fixed("h:intro"), text: strings.hubIntro });

  const section = (key: string, heading: string, body: ReadonlyArray<PageLine>): void => {
    if (body.length === 0) return;
    lines.push(BLANK, { key: fixed(`h:${key}`), text: `## ${heading}` }, BLANK, ...body);
  };
  const capped = (key: string, list: ReadonlyArray<TopicState>, max: number): PageLine[] => [
    ...list.slice(0, max).map(topicLine),
    ...(list.length > max
      ? [{ key: fixed(`${key}-more`), text: `- ${strings.topicsMore(list.length - max)}` }]
      : []),
  ];

  const living = topics.filter((t) => LIVING.has(t.status)).toSorted(byActivity);
  const dormant = topics.filter((t) => t.status === "dormant").toSorted(byActivity);
  const closedSince = input.now - HUB_CLOSED_DAYS * DAY_MS;
  const closed = topics
    .filter((t) => (t.status === "done" || t.status === "closed") && t.updatedAt >= closedSince)
    .toSorted(byActivity);
  section("living", strings.hubLiving, capped("living", living, HUB_TOPICS_SHOWN));
  section("dormant", strings.hubDormant, capped("dormant", dormant, HUB_QUIET_SHOWN));
  section("closed", strings.hubClosed, capped("closed", closed, HUB_QUIET_SHOWN));

  // Decisions of the last weeks that a topic of this project holds.
  const own = new Set(topics.map((t) => t.id));
  const since = input.now - HUB_DECISION_DAYS * DAY_MS;
  const decisions = input.entries
    .filter((e) => e.kind === "decision" && e.at >= since && e.at <= input.now)
    .map((e) => ({
      entry: e,
      holder: (input.decisionTopic.get(e.key) ?? []).find((t) => own.has(t.id)),
    }))
    .filter((d): d is { entry: ViewEntry; holder: TopicRef } => d.holder !== undefined)
    .toSorted((a, b) => b.entry.at - a.entry.at || compareCodeUnits(a.entry.key, b.entry.key));
  if (decisions.length > 0) {
    const shown = decisions.slice(0, HUB_DECISIONS_SHOWN);
    section("decisions", strings.hubDecisions, [
      ...shown.map(({ entry, holder }) => ({
        key: fixed(`decision:${entry.key}`),
        text: `- ${strings.hubDecisionLine(
          entry.day,
          lineText(entry.text, HUB_DECISION_TEXT_MAX),
          `[${linkLabel(holder.title)}](${relativeLink(page, holder.page)})`,
        )}`,
      })),
      {
        key: fixed("decisions-all"),
        text: `- ${strings.hubAllDecisions(`[${VIEW_DECISIONS_PAGE.replace(/\.md$/u, "")}](${relativeLink(page, VIEW_DECISIONS_PAGE)})`)}`,
      },
    ]);
  }

  // The history weeks of its topics, newest first.
  const weeks = new Set<string>();
  for (const topic of topics)
    for (const week of input.topicWeeks.get(topic.id) ?? []) weeks.add(week);
  const newest = [...weeks].toSorted((a, b) => compareCodeUnits(b, a));
  section("weeks", strings.hubWeeks, [
    ...newest.slice(0, HUB_WEEKS_SHOWN).map((week) => ({
      key: fixed(`week:${week}`),
      text: `- [${week.split("/").at(-1)!.replace(/\.md$/u, "")}](${relativeLink(page, week)})`,
    })),
    ...(newest.length > HUB_WEEKS_SHOWN
      ? [
          {
            key: fixed("weeks-more"),
            text: `- ${strings.topicWeeksMore(newest.length - HUB_WEEKS_SHOWN)}`,
          },
        ]
      : []),
  ]);
  return { page, lines };
}
