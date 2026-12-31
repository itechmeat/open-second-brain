/** The statistics behind the rule of a cut: an exact test, and what the rule can and cannot show. */
import { CONFIRMATION_ROUNDS, FIRST_ROUNDS, isLoss, type Count } from "./rule.ts";

/** The number of ways to choose `k` of `n`. */
function choose(n: number, k: number): number {
  let ways = 1;
  for (let i = 1; i <= k; i += 1) ways = (ways * (n - k + i)) / i;
  return ways;
}

const binomial = (n: number, k: number, rate: number): number =>
  choose(n, k) * rate ** k * (1 - rate) ** (n - k);

/**
 * Fisher's exact test, one-sided: the chance that the candidate passes as
 * few rounds as it did, or fewer, when both arms are equally good.
 */
export function exactTest(base: Count, candidate: Count): number {
  const passed = base.passed + candidate.passed;
  const all = choose(base.rounds + candidate.rounds, passed);
  let chance = 0;
  for (let k = Math.max(0, passed - base.rounds); k <= candidate.passed; k += 1) {
    chance += (choose(candidate.rounds, k) * choose(base.rounds, passed - k)) / all;
  }
  return chance;
}

/** The chance that a candidate fails at least once in the first sample, so that a confirmation runs. */
const confirmationChance = (rate: number): number => 1 - rate ** FIRST_ROUNDS;

function lossAfterConfirmation(baseRate: number, candidateRate: number, pulse: boolean): number {
  const rounds = CONFIRMATION_ROUNDS;
  let chance = 0;
  for (let base = 0; base <= rounds; base += 1) {
    for (let candidate = 0; candidate <= rounds; candidate += 1) {
      if (!isLoss({ passed: base, rounds }, { passed: candidate, rounds }, pulse)) continue;
      chance += binomial(rounds, base, baseRate) * binomial(rounds, candidate, candidateRate);
    }
  }
  return chance;
}

/** The chance that the rule finds a loss when the base is always right and the candidate at `rate`. */
export const lossChance = (rate: number, pulse: boolean): number =>
  confirmationChance(rate) * lossAfterConfirmation(1, rate, pulse);

/** The chance that the rule reports a loss although both arms are right at `rate`. */
export const falseAlarmChance = (rate: number, pulse: boolean): number =>
  confirmationChance(rate) * lossAfterConfirmation(rate, rate, pulse);

/** The chance of at least one event in `count` independent tries. */
export const atLeastOneIn = (count: number, chance: number): number => 1 - (1 - chance) ** count;
