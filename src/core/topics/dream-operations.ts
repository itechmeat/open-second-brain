/**
 * What topics read from the dream and hand on as values: the one file of
 * the unit that loads them. A caller awaits a set at the point where it
 * needs it, before it reads or writes anything, and passes it to the
 * operation; an operation called without a member refuses by its name
 * (`requireOperationFacts` of the paths door).
 */

import { openDream } from "../dream/index.ts";
import type { TopicAskOperations } from "./decide-auto.ts";
import type { TopicPlanningOperations, TopicWorkOperations } from "./decide-questions.ts";
import type { TopicReviewOperations } from "./verdicts.ts";

/** The door of the decision model, loaded only where the topics are asked about. */
const decisionModel = async () => (await import("../decision-model/index.ts")).openDecisionModel();

/** What a live pass takes: the registration, the questions it asks and its planning. */
export interface TopicPassOperations
  extends TopicWorkOperations, TopicAskOperations, TopicPlanningOperations {}

/** What the topic review needs: the read of the queue whose merge verdicts stand. */
export async function loadTopicReviewOperations(): Promise<TopicReviewOperations> {
  const { readDreamWorkAt } = await openDream().queue();
  return { readDreamWorkAt };
}

/** What the topic operations are registered with. */
async function loadTopicWorkOperations(): Promise<TopicWorkOperations> {
  const [queue, model] = await Promise.all([
    openDream().queue(),
    decisionModel().then((model) => model.groups("topicQuestions", "operations")),
  ]);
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

/**
 * Register the topic operations with the work queue. A surface that reads
 * the queue awaits this at the place its order of operations gives them.
 */
export async function registerTopicWork(): Promise<TopicWorkOperations> {
  const [{ registerTopicWorkOperations }, operations] = await Promise.all([
    import("./decide-operations.ts"),
    loadTopicWorkOperations(),
  ]);
  registerTopicWorkOperations(operations);
  return operations;
}

/** What a pass asks and plans the topics with; the topic operations are registered. */
export async function loadTopicPassOperations(): Promise<TopicPassOperations> {
  const [work, dream, model] = await Promise.all([
    registerTopicWork(),
    openDream().groups("queue", "executors"),
    decisionModel().then((model) => model.groups("questions", "operations")),
  ]);
  return {
    ...work,
    BUILTIN_USE_THRESHOLDS: model.BUILTIN_USE_THRESHOLDS,
    DreamQueueIncompleteSnapshotError: dream.DreamQueueIncompleteSnapshotError,
    RELEASE_EGRESS_REFUSED: dream.RELEASE_EGRESS_REFUSED,
    RELEASE_SHADOW: dream.RELEASE_SHADOW,
    THRESHOLD_NAME: model.THRESHOLD_NAME,
    askedAgainOccurrence: dream.askedAgainOccurrence,
    assertDreamOwner: dream.assertDreamOwner,
    closeDuplicateWork: dream.closeDuplicateWork,
    dreamQueueOn: dream.dreamQueueOn,
    isClosedOperation: model.isClosedOperation,
    markAppliedByPlanning: dream.markAppliedByPlanning,
    produceWorkBatch: dream.produceWorkBatch,
    readDreamOwner: dream.readDreamOwner,
    recheckAccepted: dream.recheckAccepted,
    runAgentExecutor: dream.runAgentExecutor,
    runDecisionExecutor: dream.runDecisionExecutor,
  };
}
