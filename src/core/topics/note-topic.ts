/**
 * A note an agent writes into a topic it names (change topics-by-project):
 * the check before the note is written, and the attachment after it.
 *
 *  1. {@link planNoteTopic} reads the topics as the caller may see them and
 *     finds the open topic of the caller's scope the name names
 *     (`findNamedTopic`). Anything else is refused before the note is
 *     written: no store, a machine that still writes notes to the vault's
 *     day log (no topic can hold such a note), a topic read that is not
 *     whole, a name that names no open topic or several. The refusal lists
 *     the open topics.
 *  2. The caller writes the note.
 *  3. {@link attachNoteToTopic} assigns the note to the topic with the
 *     agent's authority (`brain_topic` action `assign`), so the topic holds
 *     it at once, without a nightly question, and its activity moves (a
 *     dormant topic wakes). A failure here leaves the note written and
 *     says why it is not attached; the outcome names the note either way
 *     (`note`), so the caller can assign it with `brain_topic` instead of
 *     writing it again.
 *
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
import { lookAtConfiguredStore } from "../store/read/store-entities.ts";
import { isStoreOnly } from "../store/store-only.ts";
import { runTopicAction } from "./actions.ts";
import type { TopicFold, TopicState } from "./fold.ts";
import {
  TOPIC_OPEN_STATUSES,
  TOPIC_PERSONAL_SCOPE,
  TOPIC_PROJECT_SCOPE_PREFIX,
} from "./constants.ts";
import { readTopics } from "./read.ts";
import { topicFolders, topicSlug } from "./topic-names.ts";

/** A topic name refused before the note is written. */
export class NoteTopicError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoteTopicError";
  }
}

/** The topic a note will be attached to. */
export interface NoteTopicPlan {
  readonly topic: TopicState;
  /** The name an agent passes for it (its page name, else its slug). */
  readonly name: string;
}

/** What became of the attachment. */
export type NoteTopicOutcome =
  | {
      readonly attached: true;
      readonly id: string;
      readonly name: string;
      readonly title: string;
      /** The note's record id. */
      readonly note: string;
      /** The assignment's record id. */
      readonly record: string;
    }
  | {
      readonly attached: false;
      readonly id: string;
      readonly name: string;
      readonly title: string;
      /** The note's record id, when the note went to the store. */
      readonly note?: string;
      readonly reason: string;
    };

/**
 * The open topic of the caller's scope (`project`, or the personal scope
 * without one) that `name` names; throws {@link NoteTopicError} with the
 * scope's open topics when it names none or several. Nothing is written.
 */
export function planNoteTopic(
  name: string,
  project: string | null | undefined,
  configPath: string | undefined,
  vault: string | null = null,
): NoteTopicPlan {
  const look = lookAtConfiguredStore(configPath);
  if (look === "absent") {
    throw new NoteTopicError(
      "topic: topics live in the brain store and this machine has none; nothing was written",
    );
  }
  if (look === "present" && !writesNotesToStore(vault, configPath)) {
    throw new NoteTopicError(
      "topic: this machine still writes notes to the vault's day log, not to the brain store, " +
        "so no topic can hold one; nothing was written, write the note without a topic",
    );
  }
  const read = readTopics(configPath);
  if (read.unreadable.length > 0) {
    throw new NoteTopicError(
      "topic: the topics could not be read whole, so the topic could not be checked; nothing " +
        "was written, try again or write the note without a topic",
    );
  }
  const scope = callerTopicScope(project);
  const result = findNamedTopic(read.fold, scope, name);
  if (result.found === null) {
    throw new NoteTopicError(`topic: ${namedTopicRefusal(name, scope, result, read.fold)}`);
  }
  return { topic: result.found, name: topicNameOf(result.found, topicFolders(read.fold)) };
}

/** Whether a note written now goes to the brain store (a store-only machine). */
function writesNotesToStore(vault: string | null, configPath: string | undefined): boolean {
  try {
    return isStoreOnly({ vault, ...(configPath !== undefined ? { configPath } : {}) });
  } catch {
    return false;
  }
}

/** The id, name and title of topic `id`: the planned topic's, or read again for another. */
function destination(
  plan: NoteTopicPlan,
  id: string,
  configPath: string | undefined,
): { readonly id: string; readonly name: string; readonly title: string } {
  if (id === plan.topic.id) return { id, name: plan.name, title: plan.topic.title };
  try {
    const fold = readTopics(configPath).fold;
    const topic = fold.topics.get(id);
    if (topic !== undefined) {
      return { id, name: topicNameOf(topic, topicFolders(fold)), title: topic.title };
    }
  } catch {
    // The id alone still names where the note went.
  }
  return { id, name: id, title: "" };
}

/** Attach the note `record` to the planned topic; never throws. */
export function attachNoteToTopic(
  plan: NoteTopicPlan,
  record: string | undefined,
  context: {
    readonly configPath?: string;
    readonly agent?: string;
    readonly servedVault?: string | null;
  },
): NoteTopicOutcome {
  const head = { id: plan.topic.id, name: plan.name, title: plan.topic.title };
  if (record === undefined) {
    return {
      ...head,
      attached: false,
      reason:
        "the note was written to the vault's day log, not to the brain store, so no topic can hold it",
    };
  }
  try {
    const answer = runTopicAction(
      { action: "assign", topic: plan.topic.id, record },
      {
        ...(context.configPath !== undefined ? { configPath: context.configPath } : {}),
        ...(context.agent !== undefined ? { agent: context.agent } : {}),
        ...(context.servedVault !== undefined ? { servedVault: context.servedVault } : {}),
      },
    );
    const written = (answer["records"] as string[] | undefined)?.[0];
    if (written === undefined) {
      return { ...head, attached: false, note: record, reason: "the assignment wrote no record" };
    }
    // The topic the assignment named: another process may have merged the
    // planned one away since the plan, and the assignment then went to
    // the topic it was merged into.
    const went = typeof answer["topic"] === "string" ? answer["topic"] : plan.topic.id;
    return {
      ...destination(plan, went, context.configPath),
      attached: true,
      note: record,
      record: written,
    };
  } catch (err) {
    return {
      ...head,
      attached: false,
      note: record,
      reason: (err as Error).message ?? String(err),
    };
  }
}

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
