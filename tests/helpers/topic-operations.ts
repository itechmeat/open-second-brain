/**
 * Test adapters for the topics: what the topics take from the dream and
 * the decision model, loaded once and registered with the work queue, and
 * the functions that take it with it supplied, as the production callers do.
 */
import { spyOn, type Mock } from "bun:test";

import {
  topicDreamPassStep,
  withTopicPass as withPass,
} from "../../src/core/topics/dream-topic-step.ts";
import * as ask from "../../src/core/topics/decide-auto.ts";
import * as questions from "../../src/core/topics/decide-operations.ts";
import * as planning from "../../src/core/topics/planning.ts";
import { openTopics } from "../../src/core/topics/index.ts";
import type { StoreHandle } from "../../src/core/store/store-handle.ts";
import type { DreamWorkReads } from "../../src/core/dream/index.ts";
import { testPlace } from "./dream-place.ts";

export const testTopicOperations = await (await openTopics().questions()).loadTopicPassOperations();

/** Stands in for the loader every caller of a pass awaits, answering with `operations`. */
export function answerTopicOperations(
  operations: typeof testTopicOperations,
): Mock<typeof ask.loadTopicPassOperations> {
  return spyOn(ask, "loadTopicPassOperations").mockResolvedValue(operations);
}

/** Watches the step that asks the closed questions, the only one that starts a model or an agent. */
export function watchClosedQuestions(): Mock<typeof ask.prepareClosedQuestions> {
  return spyOn(ask, "prepareClosedQuestions");
}

/** The topic step of a pass, as the callers of `dreamPassHost` hand it over. */
export const testTopicStep = topicDreamPassStep(testTopicOperations);

export const { CLOSED_OPERATIONS, isClosedOperation, THRESHOLD_NAME, useOfOperation } =
  testTopicOperations;

export function readTopicQuestionState(
  store: StoreHandle,
  nowMs: number,
  reads?: DreamWorkReads,
): questions.TopicQuestionState | null {
  return questions.readTopicQuestionState(store, nowMs, testTopicOperations, reads);
}

export class TopicQuestionReader extends questions.TopicQuestionReader {
  constructor(store: StoreHandle, reads?: DreamWorkReads) {
    super(store, testTopicOperations, reads);
  }
}

export function closedProduceSpec(
  question: questions.ClosedQuestion,
): ReturnType<typeof questions.closedProduceSpec> {
  return questions.closedProduceSpec(question, testTopicOperations);
}

export function closedInputHash(question: questions.ClosedQuestion): string {
  return questions.closedInputHash(question, testTopicOperations);
}

export function produceTopicQuestions(
  queue: Parameters<typeof ask.produceTopicQuestions>[0],
  state: questions.TopicQuestionState,
  options: Parameters<typeof ask.produceTopicQuestions>[2],
): ask.ProduceTopicQuestionsResult {
  return ask.produceTopicQuestions(queue, state, options, testTopicOperations);
}

/** One planning pass; the place is this machine under `configPath`, which the undo commands name. */
export function runTopicPlanning(
  store: StoreHandle,
  options: Omit<planning.TopicPlanningOptions, "operations" | "place"> &
    Partial<Pick<planning.TopicPlanningOptions, "operations" | "place">>,
): planning.TopicPlanningReport {
  return planning.runTopicPlanning(store, {
    operations: testTopicOperations,
    place: testPlace(options.configPath),
    ...options,
  });
}

export function withTopicPass(
  summary: Parameters<typeof withPass>[0],
  opts: Parameters<typeof withPass>[1],
  stage?: Parameters<typeof withPass>[3],
  queue?: Parameters<typeof withPass>[4],
): ReturnType<typeof withPass> {
  return withPass(summary, opts, testTopicOperations, stage, queue);
}
