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
 * others. The eighth operation, the wording of a new topic, stands below
 * them with its texts, its shape and its item. Nothing here reads or
 * writes anything.
 */

import {
  openDream,
  type DreamQueueGroup,
  type DreamWorkAsk,
  type DreamWorkItem,
  type ProduceSpec,
} from "../dream/index.ts";
import type {
  DecisionModelOperationsGroup,
  DecisionModelQuestionsGroup,
  DecisionModelTopicQuestionsGroup,
} from "../decision-model/index.ts";
import { requireOperationFacts } from "../paths/index.ts";
import type { TopicVerdictOperations } from "./verdicts.ts";
import type { StorePartition } from "../store-engine/index.ts";
import type { PlanAskedGroup } from "./plan.ts";
import { TOPIC_TITLE_MAX } from "./records.ts";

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

// ----- The wording of a new topic ----------------------------------------------

/**
 * The wording of a new topic (change `dream-launched-agent`, design D6):
 * the title and goal of a topic a qualifying group becomes, written only
 * by the launched agent. One item per qualifying group, produced with the
 * group's `topic-new` item and coming after it; topic planning applies the
 * answer (`appliedBy: "planning"`) when it creates the topic, and creates
 * no topic without it. The operation is registered beside the closed
 * questions (`decide-operations.ts`), which own the question state.
 */
export const TOPIC_WORDING_OPERATION = "topic-wording";
/** Longest goal a wording may carry, in characters. */
export const TOPIC_WORDING_GOAL_MAX = 1000;

const ANSWER_SCHEMA = Object.freeze({
  type: "object",
  description: "the topic's title (one line) and its goal (what the work aims at)",
  properties: {
    title: { type: "string", maxLength: TOPIC_TITLE_MAX },
    goal: { type: "string", maxLength: TOPIC_WORDING_GOAL_MAX },
  },
  required: ["title", "goal"],
});

const PROMPT =
  "These records form a new topic of work. Write the topic's title (one line, a few words) " +
  "and its goal (one or two sentences: what the work aims at). Answer with the value " +
  '{ "title": ..., "goal": ... }.';

/** Why `value` is not a wording, or `null`. */
export function wordingRejection(value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return "the answer is an object with a title and a goal";
  }
  const v = value as Record<string, unknown>;
  const title = v["title"];
  const goal = v["goal"];
  if (typeof title !== "string" || title.trim() === "" || /[\r\n]/.test(title)) {
    return "the title is a non-empty single line";
  }
  if (title.length > TOPIC_TITLE_MAX)
    return `the title is longer than ${TOPIC_TITLE_MAX} characters`;
  if (typeof goal !== "string" || goal.trim() === "") return "the goal is not empty";
  if (goal.length > TOPIC_WORDING_GOAL_MAX) {
    return `the goal is longer than ${TOPIC_WORDING_GOAL_MAX} characters`;
  }
  return null;
}

/** What a wording item is made of, for one group. */
export interface WordingGroup {
  readonly group: PlanAskedGroup;
  readonly members: ReadonlyArray<{ readonly id: string; readonly text: string }>;
  readonly occurrence: string;
  /** The id of the group's `topic-new` item, when the group still asks it. */
  readonly after: string | null;
}

export const TOPIC_WORDING_PROMPT = PROMPT;

export function wordingInput(members: WordingGroup["members"]): Record<string, unknown> {
  return { members: members.map((m) => ({ id: m.id, text: m.text })) };
}

/** The produce spec of a group's wording item. */
export function wordingProduceSpec(entry: WordingGroup): ProduceSpec {
  const sources: StorePartition[] = entry.group.private ? ["private"] : ["shared"];
  const payload = { ...wordingInput(entry.members), prompt: PROMPT };
  return {
    operation: TOPIC_WORDING_OPERATION,
    subject: entry.group.key,
    occurrence: entry.occurrence,
    input: wordingInput(entry.members),
    prompt_version: "1",
    schema_version: "1",
    answer_schema: ANSWER_SCHEMA,
    after: entry.after === null ? [] : [entry.after],
    resources: entry.members.map((member) => `record:${member.id}`),
    evidence: entry.members.map((m) => m.id).slice(0, 200),
    payload,
    sources,
  };
}

/** The input hash of a group's wording item. */
export function wordingInputHash(
  members: WordingGroup["members"],
  { dreamWorkInputHash }: Pick<DreamQueueGroup, "dreamWorkInputHash">,
): string {
  return dreamWorkInputHash(wordingInput(members));
}

/** The id an item for `spec` has. */
export function itemIdOf(
  spec: ProduceSpec,
  { dreamWorkItemBody }: Pick<DreamQueueGroup, "dreamWorkItemBody">,
): string {
  return dreamWorkItemBody(spec).id;
}

// ----- Answer values -------------------------------------------------------

/** The value of an answer to a choice question. */
export interface ChoiceAnswerValue {
  readonly choice: string;
  /** The probability of the chosen option; absent when the answerer gave none. */
  readonly confidence?: number;
  readonly provider: string;
  readonly model: string;
  /** The threshold the answerer's configuration applies to this model (absent: built-in). */
  readonly threshold?: number;
}

/** The value of an answer to a yes-or-no question: the probability of yes. */
export interface ProbabilityAnswerValue {
  readonly p: number;
  readonly provider: string;
  readonly model: string;
  readonly threshold?: number;
}

const CHOICE_OPERATIONS: ReadonlySet<string> = new Set([
  "topic-route",
  "topic-same",
  "event-kind",
  "question-resolved",
]);

/** Whether `operation` is answered with a choice (else with a probability). */
export function isChoiceOperation(operation: string): boolean {
  return CHOICE_OPERATIONS.has(operation);
}

function isUnit(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

/** Why `value` is not an answer to `item`, or `null`. */
export function closedAnswerRejection(value: unknown, item: DreamWorkItem): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return "the answer must be an object";
  }
  const v = value as Record<string, unknown>;
  if (typeof v["provider"] !== "string" || v["provider"] === "") return "missing provider";
  if (typeof v["model"] !== "string" || v["model"] === "") return "missing model";
  if (v["threshold"] !== undefined && !isUnit(v["threshold"])) {
    return "threshold must be a probability";
  }
  if (isChoiceOperation(item.body.operation)) {
    const options = item.body.answer_schema["options"];
    if (typeof v["choice"] !== "string") return "missing choice";
    if (!Array.isArray(options) || !options.includes(v["choice"])) {
      return `the choice ${v["choice"]} is not one of the item's options`;
    }
    if (v["confidence"] !== undefined && !isUnit(v["confidence"])) {
      return "confidence must be a probability";
    }
    return null;
  }
  if (!isUnit(v["p"])) return "p must be a probability";
  return null;
}

// ----- What the questions are made with ------------------------------------

/** What the closed questions take from the dream and the decision model. */
export interface TopicQuestionOperations
  extends
    TopicVerdictOperations,
    Pick<
      DreamQueueGroup,
      "dreamWorkInputHash" | "dreamWorkItemBody" | "readDreamWork" | "readDreamWorkLater"
    >,
    Pick<
      DecisionModelTopicQuestionsGroup,
      "EVENT_KIND_OPTIONS" | "TOPIC_DECISION_LIMITS" | "TOPIC_SAME_QUESTIONS"
    >,
    Pick<DecisionModelOperationsGroup, "CLOSED_OPERATIONS" | "useOfOperation"> {}

/** The members of {@link TopicQuestionOperations}, complete by its type. */
export const TOPIC_QUESTION_MEMBERS: Readonly<Record<keyof TopicQuestionOperations, true>> = {
  CLOSED_OPERATIONS: true,
  DREAM_WORK_LIFE_OVER_NOTE: true,
  EVENT_KIND_OPTIONS: true,
  TOPIC_DECISION_LIMITS: true,
  TOPIC_SAME_QUESTIONS: true,
  TOPIC_USE_QUESTION_VERSION: true,
  dreamWorkInputHash: true,
  dreamWorkItemBody: true,
  readDreamWork: true,
  readDreamWorkLater: true,
  useOfOperation: true,
};

/** What the registration of the operations takes beside what their questions do. */
export interface TopicWorkOperations
  extends
    TopicQuestionOperations,
    Pick<DreamQueueGroup, "dreamWorkOperation" | "registerDreamWorkOperation"> {}

/** The members of {@link TopicWorkOperations}, complete by its type. */
export const TOPIC_WORK_MEMBERS: Readonly<Record<keyof TopicWorkOperations, true>> = {
  ...TOPIC_QUESTION_MEMBERS,
  dreamWorkOperation: true,
  registerDreamWorkOperation: true,
};

/** What a planning pass takes from the dream and the decision model. */
export interface TopicPlanningOperations
  extends
    TopicQuestionOperations,
    Pick<
      DreamQueueGroup,
      "dreamQueueOn" | "markAppliedByPlanning" | "readDreamOwner" | "recheckAccepted"
    >,
    Pick<DecisionModelQuestionsGroup, "BUILTIN_USE_THRESHOLDS">,
    Pick<DecisionModelOperationsGroup, "THRESHOLD_NAME" | "isClosedOperation"> {}

/** The members of {@link TopicPlanningOperations}, complete by its type. */
export const TOPIC_PLANNING_MEMBERS: Readonly<Record<keyof TopicPlanningOperations, true>> = {
  ...TOPIC_QUESTION_MEMBERS,
  BUILTIN_USE_THRESHOLDS: true,
  THRESHOLD_NAME: true,
  dreamQueueOn: true,
  isClosedOperation: true,
  markAppliedByPlanning: true,
  readDreamOwner: true,
  recheckAccepted: true,
};

/** Refuse by name, before any read or write, a planning pass that lacks what it is made with. */
export function requireTopicPlanning(
  options: { readonly place: unknown; readonly operations: unknown } | undefined,
  consumer: string,
): void {
  requireOperationFacts(options, ["place", "operations"], consumer);
  requireOperationFacts(options!.operations, Object.keys(TOPIC_PLANNING_MEMBERS), consumer);
}

/** What the topic operations are registered with, loaded from the doors of the two modules. */
export async function loadTopicWorkOperations(): Promise<TopicWorkOperations> {
  const { openDecisionModel } = await import("../decision-model/index.ts");
  const queue = await openDream().queue();
  const model = await openDecisionModel().groups("topicQuestions", "operations");
  return {
    CLOSED_OPERATIONS: model.CLOSED_OPERATIONS,
    DREAM_WORK_LIFE_OVER_NOTE: queue.DREAM_WORK_LIFE_OVER_NOTE,
    EVENT_KIND_OPTIONS: model.EVENT_KIND_OPTIONS,
    TOPIC_DECISION_LIMITS: model.TOPIC_DECISION_LIMITS,
    TOPIC_SAME_QUESTIONS: model.TOPIC_SAME_QUESTIONS,
    TOPIC_USE_QUESTION_VERSION: model.TOPIC_USE_QUESTION_VERSION,
    dreamWorkInputHash: queue.dreamWorkInputHash,
    dreamWorkItemBody: queue.dreamWorkItemBody,
    dreamWorkOperation: queue.dreamWorkOperation,
    readDreamWork: queue.readDreamWork,
    readDreamWorkLater: queue.readDreamWorkLater,
    registerDreamWorkOperation: queue.registerDreamWorkOperation,
    useOfOperation: model.useOfOperation,
  };
}
