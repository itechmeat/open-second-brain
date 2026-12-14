/**
 * The finite inventory of named schedules of the pulse traces (design
 * decision 5 of the change `pulse-verification-pilot`): for each row its
 * initial variant and the action and choices of every step, written down
 * independently of any expected value and of the listing of
 * `verification/pulse/traces/`. Every row has the two sides of its pair
 * and a third execution that reaches its witness situation; the extra
 * schedules are the additional cases of decision 3.
 */
import type { PulseRow } from "./matrix.ts";

/** The actions of a step, as the machines name them. */
export const DELIVER = "deliver";
export const RESTART = "restart";
export const ADVANCE = "advance";
export type Action = typeof DELIVER | typeof RESTART | typeof ADVANCE;

/** The record a step that delivers nothing names: the model's NULL. */
export const NO_RECORD = "null";

/** The reader every single-reader row reads with. */
export const FIRST_READER = 1;
export const SECOND_READER = 2;

export interface ScheduledStep {
  readonly act: Action;
  readonly reader: number;
  readonly record: string;
}

export interface Schedule {
  /** `<row>-<case>`: the file name of its trace without `.json`. */
  readonly name: string;
  readonly row: PulseRow;
  /** The initial variant of the row's inputs. */
  readonly initial: string;
  readonly steps: ReadonlyArray<ScheduledStep>;
}

const deliver = (record: string, reader = FIRST_READER): ScheduledStep => ({
  act: DELIVER,
  reader,
  record,
});
const restart = (reader = FIRST_READER): ScheduledStep => ({
  act: RESTART,
  reader,
  record: NO_RECORD,
});
const advance = (reader = FIRST_READER): ScheduledStep => ({
  act: ADVANCE,
  reader,
  record: NO_RECORD,
});

/** One reader receiving `records` in this order. */
const delivering = (...records: string[]): ScheduledStep[] => records.map((r) => deliver(r));

const schedule = (
  row: PulseRow,
  name: string,
  initial: string,
  steps: ReadonlyArray<ScheduledStep>,
): Schedule => ({ name: `${row}-${name}`, row, initial, steps });

/** Every schedule whose trace is kept, in the order of the matrix. */
export const SCHEDULES: ReadonlyArray<Schedule> = [
  schedule("sameBoard", "left", "tied", [
    deliver("U"),
    deliver("V"),
    deliver("U", SECOND_READER),
    deliver("V", SECOND_READER),
  ]),
  schedule("sameBoard", "right", "tied", [
    deliver("U"),
    deliver("V"),
    deliver("V", SECOND_READER),
    deliver("U", SECOND_READER),
  ]),
  schedule("sameBoard", "witness", "tied", [
    deliver("V", SECOND_READER),
    deliver("U"),
    deliver("U", SECOND_READER),
    deliver("V"),
  ]),
  schedule("oncePerId", "left", "only", delivering("P", "Q")),
  schedule("oncePerId", "right", "only", delivering("P", "P", "Q")),
  schedule("oncePerId", "witness", "only", delivering("Q", "P", "Q")),
  schedule("fieldMerge", "left", "keep", delivering("U", "V")),
  schedule("fieldMerge", "right", "clear", delivering("U", "V")),
  schedule("fieldMerge", "witness", "clear", delivering("V", "U")),
  schedule("shownShape", "left", "only", delivering("M")),
  schedule("shownShape", "right", "only", delivering("N", "M")),
  schedule("shownShape", "witness", "only", delivering("M", "N")),
  schedule("closeRank", "left", "W", delivering("D", "F")),
  schedule("closeRank", "right", "H", delivering("D", "F")),
  schedule("closeRank", "witness", "W", delivering("F", "D")),
  schedule("latestSeen", "left", "P", delivering("P", "Q", "F")),
  schedule("latestSeen", "right", "Q", delivering("P", "Q", "F")),
  schedule("latestSeen", "witness", "P", delivering("Q", "P", "G", "F")),
  schedule("latestSeen", "unseen", "null", delivering("P", "Q", "F")),
  schedule("afterAnswer", "left", "only", delivering("D", "F")),
  schedule("afterAnswer", "right", "only", delivering("D", "P", "F")),
  schedule("afterAnswer", "witness", "only", delivering("F", "P", "D")),
  schedule("afterAnswer", "restart", "only", [deliver("D"), deliver("P"), restart(), deliver("F")]),
  schedule("reopenOnce", "left", "F", delivering("D", "F", "L")),
  schedule("reopenOnce", "right", "D", delivering("D", "F", "L")),
  schedule("reopenOnce", "witness", "F", delivering("L", "F", "D")),
  schedule("reopenOnce", "second", "D", delivering("D", "F", "L", "K")),
  schedule("roundFence", "left", "W", delivering("D", "L", "F")),
  schedule("roundFence", "right", "H", delivering("D", "L", "F")),
  schedule("roundFence", "witness", "W", delivering("F", "L", "D")),
  schedule("answerRound", "left", "only", delivering("D", "Q")),
  schedule("answerRound", "right", "only", delivering("D", "L", "Q")),
  schedule("answerRound", "witness", "only", delivering("Q", "L", "D")),
  schedule("retentionDue", "left", "only", delivering("E")),
  schedule("retentionDue", "right", "only", [deliver("E"), advance()]),
  schedule("retentionDue", "witness", "only", [advance(), deliver("E")]),
  schedule("retentionDue", "recorded", "only", [deliver("E"), advance(), advance(), deliver("Z")]),
  schedule("archiveWinner", "left", "only", delivering("E", "Z")),
  schedule("archiveWinner", "right", "only", delivering("E", "D", "Z")),
  schedule("archiveWinner", "witness", "only", delivering("Z", "D", "E")),
  schedule("archiveSuperseded", "left", "only", delivering("E", "Z")),
  schedule("archiveSuperseded", "right", "only", delivering("E", "Z", "D")),
  schedule("archiveSuperseded", "witness", "only", delivering("D", "Z", "E")),
  schedule("firstClaim", "left", "1", delivering("X", "Y")),
  schedule("firstClaim", "right", "2", delivering("X", "Y")),
  schedule("firstClaim", "witness", "1", delivering("Y", "X")),
  schedule("repairClaim", "left", "only", delivering("X", "Y")),
  schedule("repairClaim", "right", "only", delivering("X", "Y", "R")),
  schedule("repairClaim", "witness", "only", delivering("R", "Y", "X")),
];
