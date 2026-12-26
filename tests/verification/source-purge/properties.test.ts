/**
 * The generated property of the folder forget on a device: every drawn
 * history holds and every counted situation is reached by at least ten
 * histories with the fixed seed. A counter below the threshold fails although
 * no history failed, and an observation that breaks the invariant is told
 * apart.
 */
import { describe, expect, test } from "bun:test";

import { heldOf } from "./adapter.ts";
import { NOTHING } from "./driver.ts";
import {
  counterProblems,
  holds,
  PROPERTY_SEED,
  runProperty,
  SITUATION_THRESHOLD,
  SITUATIONS,
  type Seen,
} from "./properties.ts";

const FIRST = heldOf((name) => name === "page" || name === "signal" || name === "rule");
const PREVIEWED: Seen = {
  entries: FIRST,
  arrived: FIRST,
  others: NOTHING,
  removed: NOTHING,
  shown: FIRST,
  confirmed: NOTHING,
  wiped: NOTHING,
  phase: "previewed",
  up: true,
  act: "preview",
  stopped: false,
  behind: false,
};

describe("the generated property of the folder forget", () => {
  test("the seed and the threshold are fixed", () => {
    expect([PROPERTY_SEED, SITUATION_THRESHOLD]).toEqual([20261225, 10]);
  });

  test("a breaking observation is told apart", () => {
    const done: Seen = {
      ...PREVIEWED,
      act: "appendRules",
      phase: "done",
      confirmed: FIRST,
      wiped: FIRST,
    };
    const signal = heldOf((name) => name === "signal");
    expect([holds(PREVIEWED), holds(done)]).toEqual([true, true]);
    expect(holds({ ...done, confirmed: signal })).toBe(false);
    expect(holds({ ...done, confirmed: NOTHING })).toBe(false);
    // A preview after a stop holds the rest: no less, and nothing that went.
    expect(holds({ ...PREVIEWED, removed: signal })).toBe(false);
    expect(holds({ ...PREVIEWED, shown: signal })).toBe(false);
  });

  test("a generator that misses a situation fails its counter although no history failed", () => {
    const counts = Object.fromEntries(
      Object.keys(SITUATIONS).map((name) => [name, SITUATION_THRESHOLD]),
    );
    expect(counterProblems(counts)).toEqual([]);
    expect(counterProblems({ ...counts, refused: 9 })).toEqual([
      "refused reached in 9 histories, below 10",
    ]);
  });

  test("purgeMatches holds and reaches every situation", async () => {
    const counts = await runProperty();
    for (const name of Object.keys(SITUATIONS)) {
      expect([name, (counts[name] ?? 0) >= SITUATION_THRESHOLD]).toEqual([name, true]);
    }
  }, 300_000);
});
