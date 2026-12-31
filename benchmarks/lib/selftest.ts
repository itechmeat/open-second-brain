/**
 * Proves without a model that every check can fail: it accepts the good
 * results of its scenario and refuses each bad one for the outcome that
 * one was made for. A write to the board by a subagent is added to every
 * good result, and each check must refuse that as well.
 */
import type { Facts } from "./facts.ts";
import { BOARD_LEFT_ALONE, judge } from "./judge.ts";
import type { Parts } from "./parts.ts";

export interface SelfTest {
  /** What is wrong, each with its scenario, its check and its result. */
  readonly faults: string[];
  /** How many results were judged. */
  readonly results: number;
}

const withWorkerWrite = (facts: Facts): Facts => ({
  ...facts,
  calls: [
    ...facts.calls,
    {
      name: "brain_pulse",
      input: { op: "write", changes: [] },
      by: "a-subagent",
      at: 0,
      result: "refused",
      error: true,
    },
  ],
});

export function selfTest(
  parts: Parts,
  ids: readonly string[] = [...parts.scenarios.keys()],
): SelfTest {
  const faults: string[] = [];
  let results = 0;
  for (const id of ids) {
    const scenario = parts.scenarios.get(id)!.part;
    for (const check of scenario.checks) {
      for (const good of scenario.good) {
        results += 2;
        const { passed, missed } = judge(check, good.facts());
        if (!passed) {
          faults.push(
            `${id}: check "${check.id}" refuses the good result "${good.name}": ${missed.join(", ")}`,
          );
        }
        if (!judge(check, withWorkerWrite(good.facts())).missed.includes(BOARD_LEFT_ALONE)) {
          faults.push(`${id}: check "${check.id}" accepts a board written by a subagent`);
        }
      }
    }
    for (const bad of scenario.bad) {
      results += 1;
      const check = scenario.checks.find((one) => one.id === bad.check)!;
      const { passed, missed } = judge(check, bad.facts());
      const named = `${id}: check "${check.id}"`;
      if (passed) faults.push(`${named} accepts the bad result "${bad.name}"`);
      else if (!missed.includes(bad.misses)) {
        faults.push(
          `${named} refuses the bad result "${bad.name}" for ${missed.join(", ")} and not for ${bad.misses}`,
        );
      }
    }
  }
  return { faults, results };
}
