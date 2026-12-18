/**
 * The kept traces of the store migration model (`verification/store-migration`):
 * one guided witness trace per property. Each schedule narrows the row's
 * initial variant and the action and choice of every step, and changes
 * nothing of the guards, mechanism or checked predicates.
 */
export type StoreMigrationRow =
  | "gateHeld"
  | "oneRunnerPerVault"
  | "backupBeforeImport"
  | "importOnce"
  | "laterMachineWaitsForCut"
  | "removalAfterVerifiedCopy"
  | "removalWaitsForCohort"
  | "nothingLeavesUnkept"
  | "lateLinesBeforeRemoval"
  | "lateLinesOnce"
  | "rollbackOnce"
  | "rollbackRestoresWhole";

export const SM_ROWS: ReadonlyArray<StoreMigrationRow> = [
  "gateHeld",
  "oneRunnerPerVault",
  "backupBeforeImport",
  "importOnce",
  "laterMachineWaitsForCut",
  "removalAfterVerifiedCopy",
  "removalWaitsForCohort",
  "nothingLeavesUnkept",
  "lateLinesBeforeRemoval",
  "lateLinesOnce",
  "rollbackOnce",
  "rollbackRestoresWhole",
];

export interface ScheduledStep {
  readonly act: string;
  readonly choice: string;
}

export interface Schedule {
  readonly name: string;
  readonly row: StoreMigrationRow;
  readonly initial: string;
  readonly steps: ReadonlyArray<ScheduledStep>;
  readonly maxSteps: number;
  readonly variables: ReadonlyArray<string>;
}

/** The step bound of every row, read by completeness and the trace check. */
export const BOUNDS: Readonly<Record<StoreMigrationRow, number>> = {
  gateHeld: 3,
  oneRunnerPerVault: 3,
  backupBeforeImport: 4,
  importOnce: 3,
  laterMachineWaitsForCut: 4,
  removalAfterVerifiedCopy: 4,
  removalWaitsForCohort: 4,
  nothingLeavesUnkept: 5,
  lateLinesBeforeRemoval: 4,
  lateLinesOnce: 4,
  rollbackOnce: 4,
  rollbackRestoresWhole: 5,
};

const step = (act: string, choice: string): ScheduledStep => ({ act, choice });
const attempt = (choice: string): ScheduledStep => step("attempt", choice);
const deliver = (choice: string): ScheduledStep => step("deliver", choice);
const crash = (choice: string): ScheduledStep => step("crash", choice);
const resume = (choice: string): ScheduledStep => step("resume", choice);

const schedule = (
  row: StoreMigrationRow,
  initial: string,
  steps: ReadonlyArray<ScheduledStep>,
): Schedule => ({
  name: row,
  row,
  initial,
  steps,
  maxSteps: BOUNDS[row],
  variables: ["state"],
});

export const SCHEDULES: ReadonlyArray<Schedule> = [
  schedule("gateHeld", "live", [attempt("forceRelease")]),
  schedule("oneRunnerPerVault", "live", [attempt("rollback")]),
  schedule("backupBeforeImport", "two", [attempt("verifyBackup"), attempt("importRecords")]),
  schedule("importOnce", "ready", [attempt("runCrashA"), resume("resume")]),
  schedule("laterMachineWaitsForCut", "short", [
    attempt("laterMigrate"),
    deliver("other"),
    attempt("laterMigrate"),
  ]),
  schedule("removalAfterVerifiedCopy", "two", [
    attempt("importRecords"),
    deliver("loseShard"),
    attempt("verifyImport"),
    attempt("remove"),
  ]),
  schedule("removalWaitsForCohort", "two", [attempt("remove")]),
  schedule("nothingLeavesUnkept", "two", [
    deliver("collide"),
    attempt("remove"),
    deliver("clear"),
    attempt("resume"),
  ]),
  schedule("lateLinesBeforeRemoval", "sharedOnly", [deliver("privatePage"), attempt("remove")]),
  schedule("lateLinesOnce", "one", [
    attempt("firstImport"),
    deliver("editAppend"),
    attempt("lateImport"),
  ]),
  schedule("rollbackOnce", "idle", [deliver("late"), attempt("rollback")]),
  schedule("rollbackRestoresWhole", "prepared", [
    attempt("rollbackCrashAfterReplay"),
    resume("resume"),
  ]),
];

export function scheduleOf(row: StoreMigrationRow): Schedule {
  const found = SCHEDULES.find((s) => s.row === row);
  if (found === undefined) throw new Error(`no schedule for ${row}`);
  return found;
}

export { crash, deliver };
