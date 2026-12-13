/**
 * The acceptance matrix of the pulse verification pilot, written down
 * independently of `verification/pulse/checks.json`: the fifteen
 * definitions of the spec delta in matrix order, each with its step
 * bound. The completeness tests and the shared discovery test compare
 * the protocol's files with this list, so a missing or renamed row fails
 * even when the runner accepts every check the list still names.
 */

/** The protocol folder of the pilot under `verification/`. */
export const PULSE_PROTOCOL = "pulse";

/** The step bound of every row but `sameBoard`, and of `sameBoard`. */
export const PULSE_STEPS = 4;
export const SAME_BOARD_STEPS = 5;

/** The fifteen definitions of the matrix, in its order. */
export const PULSE_ROWS = [
  "sameBoard",
  "oncePerId",
  "fieldMerge",
  "shownShape",
  "closeRank",
  "latestSeen",
  "afterAnswer",
  "reopenOnce",
  "roundFence",
  "answerRound",
  "retentionDue",
  "archiveWinner",
  "archiveSuperseded",
  "firstClaim",
  "repairClaim",
] as const;

export type PulseRow = (typeof PULSE_ROWS)[number];

/** The suffixes of a row's companion checks. */
export const CONTROL_SUFFIX = "-control";
export const WITNESS_SUFFIX = "-witness";

/** The module suffixes of a row's ordinary model and its control. */
export const MODEL_MODULE_SUFFIX = "Model";
export const CONTROL_MODULE_SUFFIX = "Control";
/** The suffix of a row's witness definition. */
export const WITNESS_NAME_SUFFIX = "Unreached";

/** One check as the runner reports it, reduced to what the matrix fixes. */
export interface MatrixCheck {
  readonly protocol: string;
  readonly id: string;
  readonly kind: "invariant" | "control" | "witness";
  readonly name: string;
  readonly maxSteps: number;
  readonly expected: "PASS" | "FAIL";
}

export const stepsOf = (row: PulseRow): number =>
  row === "sameBoard" ? SAME_BOARD_STEPS : PULSE_STEPS;

/** The three checks of each row, in matrix order: invariant, control, witness. */
export function pulseMatrixChecks(): MatrixCheck[] {
  return PULSE_ROWS.flatMap((row) => {
    const maxSteps = stepsOf(row);
    const common = { protocol: PULSE_PROTOCOL, maxSteps };
    return [
      { ...common, id: row, kind: "invariant", name: row, expected: "PASS" },
      { ...common, id: `${row}${CONTROL_SUFFIX}`, kind: "control", name: row, expected: "FAIL" },
      {
        ...common,
        id: `${row}${WITNESS_SUFFIX}`,
        kind: "witness",
        name: `${row}${WITNESS_NAME_SUFFIX}`,
        expected: "FAIL",
      },
    ] satisfies MatrixCheck[];
  });
}

/**
 * The wrong result each row's seeded fault must produce, as the spec
 * delta's matrix names it. A generated property reports a violation of
 * its row with this sentence first, and a fault counts only when its own
 * row's property reports it.
 */
export const WRONG_RESULTS: Readonly<Record<PulseRow, string>> = {
  sameBoard: "The two stored summaries differ",
  oncePerId: "One answer id occurs twice",
  fieldMerge: "Stored details survive the clear",
  shownShape: "Shown meanwhile is non-null",
  closeRank: "The W withdrawal replaces the H decision",
  latestSeen: "The stale close escapes rejection and withdraws an answered item",
  afterAnswer: "The H close remains the winner",
  reopenOnce: "The losing reference starts round two",
  roundFence: "The reopened item is withdrawn instead of open",
  answerRound: "The new answer carries round one",
  retentionDue: "The item is still visible and the due entry is missing",
  archiveWinner: "The obsolete archive id is missing from rejections",
  archiveSuperseded: "The live later winner is archived with archive recorded",
  firstClaim: "Both items show the same token without displacement",
  repairClaim: "The loser remains displaced at its original token",
};
