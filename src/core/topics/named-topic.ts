/**
 * A topic an agent names while it works (change topics-by-project, advice
 * section 2): `brain_note` and `o2b brain note` take an optional `topic`,
 * the slug, page name, title or id of an open topic of the caller's own
 * project (the personal scope when the caller works in no project). Such
 * a note is attached at once, with the agent's authority, and the topic's
 * activity moves with it; a dormant topic wakes.
 *
 * A name never creates a topic: one that names no open topic of that
 * scope, or names several, is refused before anything is written, and the
 * refusal lists the open topics of the scope, so the agent can name one or
 * leave the note unattached. A new topic still opens only through the
 * nightly bar (`plan.ts` `opensTopic`) or an explicit `brain_topic`
 * `create`.
 *
 * Pure: the caller reads the fold and writes.
 */

import { compareCodeUnits } from "../store/compare.ts";
import { topicFolders, topicSlug } from "../view/topic-pages.ts";
import {
  TOPIC_OPEN_STATUSES,
  TOPIC_PERSONAL_SCOPE,
  TOPIC_PROJECT_SCOPE_PREFIX,
} from "./constants.ts";
import type { TopicFold, TopicState } from "./fold.ts";

/** How many open topics a refusal lists. */
export const NAMED_TOPIC_LIST_MAX = 20;

/** The topic scope of a caller working in `project` (or in none). */
export function callerTopicScope(project: string | null | undefined): string {
  return project === null || project === undefined || project === ""
    ? TOPIC_PERSONAL_SCOPE
    : `${TOPIC_PROJECT_SCOPE_PREFIX}${project}`;
}

/** The open topics of `scope`, newest activity first: not merged, not done or closed. */
export function openTopicsOf(fold: TopicFold, scope: string): TopicState[] {
  return [...fold.topics.values()]
    .filter((t) => t.mergedInto === null && t.scope === scope && TOPIC_OPEN_STATUSES.has(t.status))
    .toSorted((a, b) => b.updatedAt - a.updatedAt || compareCodeUnits(a.id, b.id));
}

/**
 * The name an agent passes for `topic`: its page name for a shared topic
 * (the folder's last segment), else the slug of its first title.
 */
export function topicNameOf(topic: TopicState, folders: ReadonlyMap<string, string>): string {
  const folder = folders.get(topic.id);
  return folder !== undefined
    ? folder.split("/").at(-1)!
    : topicSlug(topic.firstTitle === "" ? topic.title : topic.firstTitle);
}

export type NamedTopicResult =
  | { readonly found: TopicState }
  | { readonly found: null; readonly reason: "unknown" | "ambiguous"; readonly open: TopicState[] };

/**
 * The open topic of `scope` that `name` names, the first tier that names
 * exactly one: its id; its page name (so the names a refusal lists for two
 * topics of one title each name their own); the slug of its title or first
 * title, when the name has a letter or a digit (`---` slugs to `untitled`
 * and names nothing). A name that matches no open topic of the scope, or
 * several in the tier it reaches, is no topic.
 */
export function findNamedTopic(fold: TopicFold, scope: string, name: string): NamedTopicResult {
  const open = openTopicsOf(fold, scope);
  const wanted = name.trim();
  if (wanted === "") return { found: null, reason: "unknown", open };
  const byId = open.find((t) => t.id.toUpperCase() === wanted.toUpperCase());
  if (byId !== undefined) return { found: byId };
  const folders = topicFolders(fold);
  const byPage = open.filter((t) => topicNameOf(t, folders) === wanted.toLowerCase());
  if (byPage.length === 1) return { found: byPage[0]! };
  const slug = topicSlug(wanted);
  const bySlug = /[\p{L}\p{N}]/u.test(wanted)
    ? open.filter(
        (t) =>
          topicSlug(t.title) === slug || (t.firstTitle !== "" && topicSlug(t.firstTitle) === slug),
      )
    : [];
  if (byPage.length === 0 && bySlug.length === 1) return { found: bySlug[0]! };
  const matched = byPage.length > 0 || bySlug.length > 0;
  return { found: null, reason: matched ? "ambiguous" : "unknown", open };
}

/** The refusal text of a name that is no open topic of the scope. */
export function namedTopicRefusal(
  name: string,
  scope: string,
  result: Extract<NamedTopicResult, { found: null }>,
  fold: TopicFold,
): string {
  const folders = topicFolders(fold);
  const where =
    scope === TOPIC_PERSONAL_SCOPE
      ? "the personal scope"
      : `project ${scope.slice(TOPIC_PROJECT_SCOPE_PREFIX.length)}`;
  const head =
    result.reason === "ambiguous"
      ? `topic "${name}" names more than one open topic of ${where}`
      : `topic "${name}" names no open topic of ${where}`;
  const listed = result.open.slice(0, NAMED_TOPIC_LIST_MAX);
  const list =
    listed.length === 0
      ? "it has no open topic"
      : `its open topics: ${listed
          .map((t) => {
            const named = topicNameOf(t, folders);
            // Two open topics of one name (private ones have no page), the
            // other perhaps past the list: the id tells them apart.
            const twin = result.open.some((o) => o !== t && topicNameOf(o, folders) === named);
            return `${named} (${t.title}${twin ? `, ${t.id}` : ""})`;
          })
          .join(
            "; ",
          )}${result.open.length > listed.length ? `; and ${result.open.length - listed.length} more` : ""}`;
  return `${head}; nothing was written. A name never creates a topic: ${list}. Name one of them, or write the note without a topic.`;
}
