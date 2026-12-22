/**
 * The named schedules of the dream owner rows. Every step names the action
 * and its integer choices (who, a and b); the exporter derives each trace
 * from the row machine's own init and step.
 */

export type DreamRow = "convergence" | "gate" | "quiescence" | "handover" | "arrival";

export interface ScheduledStep {
  readonly act: string;
  readonly who: number;
  readonly a: number;
  readonly b: number;
  readonly c: number;
}

export interface Schedule {
  readonly name: string;
  readonly row: DreamRow;
  readonly initial: string;
  readonly maxSteps: number;
  readonly steps: ReadonlyArray<ScheduledStep>;
}

const step = (act: string, who = 0, a = 0, b = 0, c = 0): ScheduledStep => ({
  act,
  who,
  a,
  b,
  c,
});

const schedule = (
  row: DreamRow,
  name: string,
  initial: string,
  maxSteps: number,
  steps: ReadonlyArray<ScheduledStep>,
): Schedule => ({ name: `${row}-${name}`, row, initial, maxSteps, steps });

export const CONVERGENCE_LEFT: ReadonlyArray<ScheduledStep> = [
  step("write", 1, 0),
  step("deliver", 0, 1, 0),
];

export const SCHEDULES: ReadonlyArray<Schedule> = [
  schedule("convergence", "left", "a-first", 10, CONVERGENCE_LEFT),
  schedule("convergence", "right", "b-first", 10, [step("write", 1, 0), step("deliver", 2, 1, 0)]),
  schedule("convergence", "witness", "a-first", 10, [step("write", 1, 0)]),
  schedule("gate", "left", "fresh", 10, [step("gate", 0)]),
  schedule("gate", "right", "fresh", 10, [
    step("write", 1, 3),
    step("gate", 1),
    step("startPass", 1),
  ]),
  schedule("gate", "witness", "fresh", 10, [step("gate", 0), step("gate", 0)]),
  schedule("gate", "unreadable", "fresh", 10, [step("setUnreadable", 0, 1), step("gate", 0)]),
  schedule("gate", "release", "fresh", 10, [
    step("write", 1, 5),
    step("deliver", 0, 1, 0),
    step("gate", 0),
  ]),
  schedule("gate", "crash", "noted", 10, [
    step("setLock", 0, 1),
    step("gate", 0),
    step("crash", 0),
  ]),
  schedule("quiescence", "left", "clean", 10, [
    step("deliver", 0, 1, 0),
    step("deliver", 0, 1, 0),
    step("look", 0),
    step("deliver", 1, 0, 0),
    step("deliver", 2, 0, 0),
    step("deliver", 2, 1, 0),
    step("deliver", 2, 1, 0),
    step("look", 1),
  ]),
  schedule("quiescence", "right", "clean", 10, [
    step("relinquish", 0),
    step("deliver", 0, 1, 0),
    step("deliver", 0, 1, 0),
    step("deliver", 1, 0, 0),
    step("deliver", 2, 0, 0),
    step("deliver", 2, 1, 0),
    step("deliver", 2, 1, 0),
  ]),
  schedule("quiescence", "witness", "clean", 10, [
    step("deliver", 2, 1, 0),
    step("deliver", 2, 1, 0),
    step("deliver", 0, 1, 0),
    step("deliver", 0, 1, 0),
    step("look", 0),
    step("deliver", 1, 0, 0),
    step("deliver", 2, 0, 0),
    step("look", 1),
  ]),
  schedule("quiescence", "lock", "dirty", 10, [
    step("deliver", 0, 1, 0),
    step("deliver", 0, 1, 0),
    step("setLock", 0, 1),
    step("look", 0),
    step("crash", 0),
    step("look", 0),
  ]),
  schedule("handover", "left", "warm", 10, [
    step("release", 0),
    step("release", 0),
    step("deliver", 1, 0, 0),
    step("deliver", 1, 0, 0),
    step("deliverReplay", 1, 0),
    step("deliverShard", 1, 1),
    step("runWindow", 1, 2),
  ]),
  schedule("handover", "right", "warm", 10, [
    step("release", 0),
    step("release", 0),
    step("deliver", 1, 0, 0),
    step("deliver", 1, 0, 0),
    step("deliverReplay", 1, 0),
    step("runWindow", 1, 2),
  ]),
  schedule("handover", "witness", "warm", 10, [
    step("release", 0),
    step("release", 0),
    step("deliver", 1, 0, 0),
    step("deliver", 1, 0, 0),
    step("runWindow", 1, 2),
  ]),
  schedule("handover", "forced", "warm", 10, [
    step("write", 1, 4),
    step("deliverReplay", 1, 0),
    step("runWindow", 1, 1),
    step("runWindow", 1, 2),
  ]),
  schedule("handover", "crash", "warm", 10, [step("release", 0), step("crash", 0)]),
  schedule("gate", "exclusive-forced", "fresh", 10, [
    step("gate", 0),
    step("gate", 0),
    step("write", 1, 3),
    step("gate", 1),
  ]),
  schedule("gate", "exclusive-claim-race", "fresh", 10, [
    step("gate", 0),
    step("gate", 0),
    step("write", 1, 1),
    step("gate", 1),
    step("gate", 1),
  ]),
  schedule("gate", "exclusive-request-race", "fresh", 10, [
    step("gate", 0),
    step("gate", 0),
    step("write", 1, 5),
    step("deliver", 0, 1, 0),
    step("write", 2, 7),
    step("gate", 0),
    step("deliver", 1, 0, 0),
    step("deliver", 1, 0, 0),
    step("gate", 1),
    step("gate", 2),
  ]),
  schedule("gate", "release-locked", "fresh", 10, [
    step("write", 1, 5),
    step("deliver", 0, 1, 0),
    step("setLock", 0, 1),
    step("gate", 0),
  ]),
  schedule("gate", "release-before-second", "fresh", 10, [
    step("write", 1, 5),
    step("deliver", 0, 1, 0),
    step("gate", 0),
    step("write", 2, 7),
    step("deliver", 0, 2, 0),
    step("gate", 0),
  ]),
  schedule("gate", "second-before-release", "fresh", 10, [
    step("write", 1, 5),
    step("deliver", 0, 1, 0),
    step("write", 2, 7),
    step("gate", 0),
    step("deliver", 0, 2, 0),
    step("gate", 0),
  ]),
  schedule("gate", "forced-before-start", "fresh", 10, [
    step("gate", 0),
    step("gate", 0),
    step("write", 1, 3),
    step("deliver", 0, 1, 0),
    step("startPass", 0),
  ]),
  schedule("quiescence", "split", "split", 10, [
    step("deliver", 0, 1, 0),
    step("deliver", 0, 2, 0),
    step("look", 0),
    step("deliver", 1, 0, 0),
    step("deliver", 1, 2, 0),
    step("deliver", 2, 0, 0),
    step("deliver", 2, 1, 0),
    step("look", 2),
  ]),
  schedule("handover", "coverage-only", "warm", 10, [
    step("release", 0),
    step("release", 0),
    step("deliver", 1, 0, 0),
    step("deliver", 1, 0, 0),
    step("deliverReplay", 1, 1),
    step("deliverShard", 1, 1),
    step("runWindow", 1, 2),
  ]),
  schedule("handover", "forced-between-reads", "warm", 10, [
    step("release", 0),
    step("write", 1, 4),
    step("deliver", 0, 1, 0),
    step("release", 0),
  ]),
  schedule("handover", "unread-coverage", "warm", 10, [
    step("setUnreadable", 0, 1),
    step("release", 0),
    step("release", 0),
    step("setUnreadable", 0, 0),
    step("release", 0),
    step("release", 0),
  ]),
  schedule("arrival", "left", "a-first", 10, [
    step("write", 1),
    step("deliver", 1, 0, 0),
    step("deliver", 2, 0, 0),
    step("deliver", 2, 1, 0),
  ]),
  schedule("arrival", "right", "b-first", 10, [
    step("write", 1),
    step("deliver", 1, 0, 0),
    step("deliver", 2, 0, 0),
    step("deliver", 2, 1, 0),
  ]),
  schedule("arrival", "repeat", "b-first", 10, [
    step("write", 1),
    step("deliver", 1, 0, 0),
    step("deliver", 2, 0, 0),
    step("deliver", 2, 1, 0),
    step("deliver", 2, 0, 1),
    step("deliver", 1, 0, 1),
  ]),
  schedule("arrival", "witness", "a-first", 10, [
    step("write", 1),
    step("write", 1),
    step("write", 2),
    step("deliver", 1, 0, 0),
    step("deliver", 1, 2, 0),
    step("deliver", 1, 0, 0),
    step("deliver", 2, 0, 0),
    step("deliver", 2, 0, 0),
    step("deliver", 2, 1, 0),
    step("deliver", 2, 1, 0),
  ]),
];
