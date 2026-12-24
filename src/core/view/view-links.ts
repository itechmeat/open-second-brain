/**
 * The links between the brain's pages that carry meaning (spec
 * `human-view` "Pages link by meaning"), all derived from the records the
 * render already holds, with no model:
 *
 *  - a topic and the history weeks that show the records it holds (a note
 *    or a decision event the week page has a line for);
 *  - a history week and the topics whose records it shows;
 *  - a decision line and every topic that holds one of its decision
 *    events (a decision recorded under one topic and resolved under
 *    another is listed under both).
 *
 * Only rendered topics take part (`topic-pages.ts` `topicFolders`: shared,
 * not merged away), and a link names only a page the render writes, so
 * every link resolves. A topic is linked to another only by a `link`
 * record (`topic-pages.ts`), never here. Pure.
 */

import { compareCodeUnits } from "../store/compare.ts";
import type { TopicFold } from "../topics/index.ts";
import { historyPagePath, isoWeek, type ViewEntry } from "./pages.ts";
import { plainText } from "../text/index.ts";
import type { ViewTopicOperations } from "./ports.ts";

/** A rendered topic as a link names it. */
export interface TopicRef {
  readonly id: string;
  readonly title: string;
  /** Its page, view-relative. */
  readonly page: string;
}

/** A topic a history week links: the lines of that week that show its records. */
export interface WeekTopicRef extends TopicRef {
  readonly lines: number;
}

export interface ViewLinks {
  /** Topic id to the history week pages that show its records, newest first. */
  readonly topicWeeks: ReadonlyMap<string, ReadonlyArray<string>>;
  /** History week page to the topics whose records it shows, by title. */
  readonly weekTopics: ReadonlyMap<string, ReadonlyArray<WeekTopicRef>>;
  /** Decision line key (`rec:<id>`) to the topics that hold its decision events, in topic order. */
  readonly decisionTopic: ReadonlyMap<string, ReadonlyArray<TopicRef>>;
}

/** The record ids an entry's line shows: its own key's record and those merged into it. */
function entryRecords(entry: ViewEntry): string[] {
  const own = entry.key.startsWith("rec:") ? [entry.key.slice(4)] : [];
  return [...own, ...(entry.records ?? [])];
}

/** The links of one render: `entries` of its history and decision pages, `folders` of its topics. */
export function viewLinks(
  entries: ReadonlyArray<ViewEntry>,
  fold: TopicFold,
  folders: ReadonlyMap<string, string>,
  topics: Pick<ViewTopicOperations, "heldRecordIds" | "topicPagePath">,
): ViewLinks {
  const lineOf = new Map<string, ViewEntry>();
  for (const entry of entries) {
    if (entry.kind !== "note" && entry.kind !== "decision") continue;
    for (const id of entryRecords(entry)) if (!lineOf.has(id)) lineOf.set(id, entry);
  }
  const refs = new Map<string, TopicRef>();
  for (const [id, folder] of folders) {
    const topic = fold.topics.get(id);
    if (topic !== undefined) {
      refs.set(id, { id, title: plainText(topic.title), page: topics.topicPagePath(folder) });
    }
  }
  const topicWeeks = new Map<string, string[]>();
  const weekTopics = new Map<string, WeekTopicRef[]>();
  const decisionTopic = new Map<string, TopicRef[]>();
  for (const ref of refs.values()) {
    // Per week, the distinct lines that show the topic's records.
    const weeks = new Map<string, Set<string>>();
    for (const id of topics.heldRecordIds(fold, ref.id)) {
      const entry = lineOf.get(id);
      if (entry === undefined) continue;
      const { year, week } = isoWeek(entry.day);
      const page = historyPagePath(year, week);
      const lines = weeks.get(page) ?? new Set<string>();
      lines.add(entry.key);
      weeks.set(page, lines);
      if (entry.kind === "decision") {
        const holders = decisionTopic.get(entry.key) ?? [];
        if (!holders.some((h) => h.id === ref.id)) holders.push(ref);
        decisionTopic.set(entry.key, holders);
      }
    }
    if (weeks.size === 0) continue;
    const newestFirst = [...weeks.keys()].toSorted((a, b) => compareCodeUnits(b, a));
    topicWeeks.set(ref.id, newestFirst);
    for (const week of newestFirst) {
      const list = weekTopics.get(week) ?? [];
      list.push({ ...ref, lines: weeks.get(week)!.size });
      weekTopics.set(week, list);
    }
  }
  for (const [week, list] of weekTopics) {
    weekTopics.set(
      week,
      list.toSorted((a, b) => compareCodeUnits(a.title, b.title) || compareCodeUnits(a.id, b.id)),
    );
  }
  return { topicWeeks, weekTopics, decisionTopic };
}
