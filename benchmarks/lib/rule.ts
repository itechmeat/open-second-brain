/** The rule of a cut: its numbers, fixed before the first comparison. */

/** How many rounds passed of how many. */
export interface Count {
  readonly passed: number;
  readonly rounds: number;
}

/** Rounds of each arm in the first sample. */
export const FIRST_ROUNDS = 8;
/** Fresh rounds of each arm after a failure of the candidate. */
export const CONFIRMATION_ROUNDS = 20;
/** So many fewer passes than the base are a loss outside the pulse. */
const LOSS = 4;
/** What a new behaviour must reach in a confirmation. */
const REACHED = 18;
const REACHED_IN_PULSE = 19;
/** What the base must show in the first sample before a scenario judges a cut. */
const REGRESSION_PASSES = 7;
const NEW_PASSES = 1;
/** A round that broke off is run again so often. */
export const REPEATS = 2;

export const isLoss = (base: Count, candidate: Count, pulse: boolean): boolean =>
  base.passed - candidate.passed >= (pulse ? 1 : LOSS);

export const isReached = (candidate: Count, pulse: boolean): boolean =>
  candidate.passed >= (pulse ? REACHED_IN_PULSE : REACHED);

/** Whether the base passes as a scenario of its class must before it judges anything. */
export const baseQualifies = (base: Count, scenarioClass: string): boolean =>
  scenarioClass === "new"
    ? base.passed <= NEW_PASSES
    : base.rounds - base.passed <= FIRST_ROUNDS - REGRESSION_PASSES;
