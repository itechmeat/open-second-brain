/**
 * The named schedules of the late answer traces. Every schedule lists the
 * model actions in order; no action has a choice of its own. The trace
 * exporter derives each trace from the model's own init and step.
 */

/** The actions of the model, in the order of its `step`. */
export const ACTIONS = [
  "accept",
  "makePrivate",
  "remove",
  "beginApply",
  "writeNote",
  "writeRecord",
  "crash",
  "restart",
] as const;

export type Action = (typeof ACTIONS)[number];

export interface Schedule {
  readonly name: string;
  readonly initial: string;
  readonly steps: ReadonlyArray<{ readonly act: Action }>;
}

/** The step bound of every check in `checks.json` and of every schedule. */
export const MAX_STEPS = 10;
/** The one initial state: the rule is there and shared, its item waits. */
export const INITIAL = "waiting";

const schedule = (name: string, ...acts: ReadonlyArray<Action>): Schedule => ({
  name,
  initial: INITIAL,
  steps: acts.map((act) => ({ act })),
});

export const SCHEDULES: ReadonlyArray<Schedule> = [
  schedule("applied-once", "accept", "beginApply", "writeNote", "writeRecord"),
  schedule("removed-before-the-pass", "accept", "remove", "beginApply"),
  schedule("removed-while-down", "accept", "crash", "remove", "restart", "beginApply"),
  schedule("removed-before-the-answer", "remove", "accept"),
  schedule("removed-behind-the-recheck", "accept", "beginApply", "remove", "writeNote"),
  schedule("removed-behind-the-note", "accept", "beginApply", "writeNote", "remove", "writeRecord"),
  schedule(
    "stopped-before-the-note",
    "accept",
    "beginApply",
    "crash",
    "restart",
    "beginApply",
    "writeNote",
    "writeRecord",
  ),
  schedule(
    "stopped-after-the-note",
    "accept",
    "beginApply",
    "writeNote",
    "crash",
    "restart",
    "beginApply",
    "writeNote",
    "writeRecord",
  ),
  schedule(
    "stopped-after-the-note-then-removed",
    "accept",
    "beginApply",
    "writeNote",
    "crash",
    "remove",
    "restart",
    "beginApply",
  ),
  schedule(
    "private-before-the-pass",
    "accept",
    "makePrivate",
    "beginApply",
    "writeNote",
    "writeRecord",
  ),
  schedule(
    "private-behind-the-recheck",
    "accept",
    "beginApply",
    "makePrivate",
    "writeNote",
    "writeRecord",
  ),
  schedule(
    "private-before-the-answer",
    "makePrivate",
    "accept",
    "beginApply",
    "writeNote",
    "writeRecord",
  ),
  schedule(
    "private-over-a-shared-note",
    "accept",
    "beginApply",
    "writeNote",
    "crash",
    "makePrivate",
    "restart",
    "beginApply",
    "writeNote",
    "writeRecord",
  ),
  schedule("private-then-removed", "accept", "makePrivate", "remove", "beginApply"),
];
