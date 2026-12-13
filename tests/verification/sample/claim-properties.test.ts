import { describe, expect, test } from "bun:test";
import fc from "fast-check";

import { Claim, type ClaimCommand } from "./claim.ts";

/** Fixed, so every run explores the same sequences. */
const SEED = 20261213;
const NUM_RUNS = 300;

/**
 * How many generated sequences must reach the situation the property is
 * about: a worker asks for the claim while another worker holds it.
 */
const CONTENDED_THRESHOLD = 80;

function commands(workers: fc.Arbitrary<string>): fc.Arbitrary<ClaimCommand[]> {
  const command = fc.record({
    kind: fc.constantFrom("acquire" as const, "release" as const),
    worker: workers,
  });
  return fc.array(command, { maxLength: 12 });
}

const TWO_WORKERS = commands(fc.constantFrom("a", "b"));
const ONE_WORKER = commands(fc.constant("a"));

/** The property: after every command at most one worker holds the claim. */
function atMostOneHolder(guarded: boolean) {
  return fc.property(TWO_WORKERS, (sequence) => {
    const claim = new Claim(guarded);
    for (const command of sequence) {
      claim.apply(command);
      if (claim.holders().size > 1) return false;
    }
    return true;
  });
}

/** Whether a worker asks for the claim while another one holds it, on the guarded claim. */
function isContended(sequence: ReadonlyArray<ClaimCommand>): boolean {
  const claim = new Claim(true);
  for (const command of sequence) {
    const held = claim.holders();
    if (command.kind === "acquire" && held.size > 0 && !held.has(command.worker)) return true;
    claim.apply(command);
  }
  return false;
}

/** How many of the sequences a generator gives for the fixed seed are contended. */
function contendedCount(generator: fc.Arbitrary<ClaimCommand[]>): number {
  return fc.sample(generator, { seed: SEED, numRuns: NUM_RUNS }).filter(isContended).length;
}

describe("the claim property", () => {
  test("holds for the guarded claim", () => {
    fc.assert(atMostOneHolder(true), { seed: SEED, numRuns: NUM_RUNS });
  });

  test("the seeded fault is caught and shrinks to two acquisitions by different workers", () => {
    const result = fc.check(atMostOneHolder(false), { seed: SEED, numRuns: NUM_RUNS });
    expect(result.failed).toBe(true);
    const [sequence] = result.counterexample!;
    expect(sequence).toHaveLength(2);
    expect(sequence.map((command) => command.kind)).toEqual(["acquire", "acquire"]);
    expect(new Set(sequence.map((command) => command.worker)).size).toBe(2);
  });

  test("the generator reaches the contended situation, and a one-worker generator does not", () => {
    expect(contendedCount(TWO_WORKERS)).toBeGreaterThanOrEqual(CONTENDED_THRESHOLD);
    expect(contendedCount(ONE_WORKER)).toBeLessThan(CONTENDED_THRESHOLD);
  });
});
