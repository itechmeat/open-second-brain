/**
 * What an executor needs to know about each of the seven closed questions
 * of the topics (change task-board, WP13; design D8 "The executor
 * contract"; closing review part 3 finding 13): the question the launched
 * agent is shown, the answer's shape and the decision model use that lets
 * a decision model answer it. `decide-operations.ts` registers each with
 * its operation; the executors and the status view read it from there
 * (`dreamWorkAsk`).
 *
 * The questions are the texts the MCP dream executor showed for these
 * operations before this module existed, and the shapes those
 * `isChoiceOperation` gives: a choice for `topic-route`, `topic-same`,
 * `event-kind` and `question-resolved`, the probability of yes for the
 * others. Nothing here reads or writes anything.
 */

import type { DreamWorkAsk } from "../brain/dream-queue/operations.ts";

/** The ask of each topic operation, by operation name. */
export const DECIDE_ASKS = Object.freeze({
  "topic-route": {
    question:
      "Which of the listed topics does the record belong to? Answer with one option, or `none`.",
    answer: "choice",
    use: "topic_route",
  },
  "topic-new": {
    question:
      "Is this group of records a real topic worth tracking? Answer p, the probability of yes.",
    answer: "probability",
    use: "topic_new",
  },
  "topic-same": {
    question: "Are these two topics the same topic? Answer `same` or `different`.",
    answer: "choice",
    use: "topic_same",
  },
  "event-kind": {
    question: "What kind of event is this record within its topic? Answer with one option.",
    answer: "choice",
    use: "event_kind",
  },
  "question-resolved": {
    question:
      "Does the record resolve one of the topic's open questions? Answer with its key, or `none`.",
    answer: "choice",
    use: "question_resolved",
  },
  "milestone-done": {
    question: "Do the records show the milestone is done? Answer p, the probability of yes.",
    answer: "probability",
    use: "milestone_done",
  },
  "human-readable": {
    question:
      "Is this note worth showing to a person in the history? Answer p, the probability of yes.",
    answer: "probability",
    use: "human_readable",
  },
} satisfies Readonly<Record<string, DreamWorkAsk>>);
