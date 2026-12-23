/**
 * A note an agent writes into a topic it names (change topics-by-project):
 * the check before the note is written, and the attachment after it.
 *
 *  1. {@link planNoteTopic} reads the topics as the caller may see them and
 *     finds the open topic of the caller's scope the name names
 *     (`named-topic.ts`). Anything else is refused before the note is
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
 */

import { configuredStore } from "../store/read/store-entities.ts";
import { isStoreOnly } from "../store/store-only.ts";
import { runTopicAction } from "./actions.ts";
import type { TopicState } from "./fold.ts";
import { callerTopicScope, findNamedTopic, namedTopicRefusal, topicNameOf } from "./named-topic.ts";
import { readTopics } from "./read.ts";
import { topicFolders } from "./topic-names.ts";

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
  if (configuredStore(configPath) === null) {
    throw new NoteTopicError(
      "topic: topics live in the brain store and this machine has none; nothing was written",
    );
  }
  if (!writesNotesToStore(vault, configPath)) {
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
