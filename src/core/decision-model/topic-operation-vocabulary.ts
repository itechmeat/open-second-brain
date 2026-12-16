/**
 * The vocabulary of the closed topic questions, shared with the dream work
 * queue consumers that name operations and their thresholds. Pure data and
 * functions; the topics module re-exports every name so its callers keep
 * their path.
 */

import { DREAM_TOPIC_USES } from "./questions-topics.ts";

/** The seven operations, named after their uses with hyphens. */
export const CLOSED_OPERATIONS = Object.freeze([
  "topic-route",
  "topic-new",
  "topic-same",
  "event-kind",
  "question-resolved",
  "milestone-done",
  "human-readable",
] as const);

export type ClosedOperation = (typeof CLOSED_OPERATIONS)[number];
export type ClosedUse = (typeof DREAM_TOPIC_USES)[number];

/** The operation of a use (`topic_route` -> `topic-route`). */
export function operationOfUse(use: ClosedUse): ClosedOperation {
  return use.replaceAll("_", "-") as ClosedOperation;
}

/** The use of an operation (`topic-route` -> `topic_route`), or `null` for another operation. */
export function useOfOperation(operation: string): ClosedUse | null {
  const use = operation.replaceAll("-", "_");
  return (DREAM_TOPIC_USES as ReadonlyArray<string>).includes(use) ? (use as ClosedUse) : null;
}

/** Whether `operation` is one of the closed questions. */
export function isClosedOperation(operation: string): operation is ClosedOperation {
  return (CLOSED_OPERATIONS as ReadonlyArray<string>).includes(operation);
}

/** The threshold name an operation's answer is compared against. */
export const THRESHOLD_NAME: Readonly<Record<ClosedOperation, string>> = {
  "topic-route": "route_min",
  "topic-new": "veto_below",
  "topic-same": "same_min",
  "event-kind": "kind_min",
  "question-resolved": "resolved_min",
  "milestone-done": "done_min",
  "human-readable": "hide_below",
};
