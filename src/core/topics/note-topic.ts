/**
 * A note an agent writes into a topic it names (change topics-by-project):
 * the check before the note is written, and the attachment after it.
 *
 *  1. {@link planNoteTopic} reads the topics as the caller may see them and
 *     finds the open topic of the caller's scope the name names
 *     (`named-topic.ts`). Anything else is refused before the note is
 *     written: no store, a topic read that is not whole, a name that names
 *     no open topic or several. The refusal lists the open topics.
 *  2. The caller writes the note.
 *  3. {@link attachNoteToTopic} assigns the note to the topic with the
 *     agent's authority (`brain_topic` action `assign`), so the topic holds
 *     it at once, without a nightly question, and its activity moves (a
 *     dormant topic wakes). A failure here leaves the note written and
 *     says why it is not attached.
 */

import { configuredStore } from "../store/read/store-entities.ts";
import { runTopicAction } from "./actions.ts";
import type { TopicState } from "./fold.ts";
import { callerTopicScope, findNamedTopic, namedTopicRefusal, topicNameOf } from "./named-topic.ts";
import { readTopics } from "./read.ts";
import { topicFolders } from "../view/topic-pages.ts";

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
      readonly record: string;
    }
  | {
      readonly attached: false;
      readonly id: string;
      readonly name: string;
      readonly title: string;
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
): NoteTopicPlan {
  if (configuredStore(configPath) === null) {
    throw new NoteTopicError(
      "topic: topics live in the brain store and this machine has none; nothing was written",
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

/** Attach the note `record` to the planned topic; never throws. */
export function attachNoteToTopic(
  plan: NoteTopicPlan,
  record: string | undefined,
  context: { readonly configPath?: string; readonly agent?: string },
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
      },
    );
    const written = (answer["records"] as string[] | undefined)?.[0];
    return written === undefined
      ? { ...head, attached: false, reason: "the assignment wrote no record" }
      : { ...head, attached: true, record: written };
  } catch (err) {
    return { ...head, attached: false, reason: (err as Error).message ?? String(err) };
  }
}
