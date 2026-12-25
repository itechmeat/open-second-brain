/**
 * The generated properties of the observed work model: every invariant holds
 * on the real rule over the drawn histories, each situation it needs is
 * reached often enough, and a generator that misses one fails.
 */
import { describe, expect, test } from "bun:test";

import {
  counterProblems,
  HISTORIES_PER_TEMPLATE,
  INVARIANTS,
  PROPERTY_SEED,
  runHistory,
  runProperty,
  SITUATION_THRESHOLD,
  SITUATIONS,
} from "./properties.ts";

describe("the observed work properties", () => {
  test("the seed, the number of histories and the threshold are fixed", () => {
    expect([PROPERTY_SEED, HISTORIES_PER_TEMPLATE, SITUATION_THRESHOLD]).toEqual([
      20261225, 24, 10,
    ]);
  });

  for (const invariant of INVARIANTS) {
    test(`${invariant} holds, and its histories reach every situation`, async () => {
      const counts = await runProperty(invariant);
      expect(counterProblems(invariant, counts)).toEqual([]);
    }, 240_000);

    test(`${invariant}: a situation one history below the threshold is reported`, () => {
      const enough = Object.fromEntries(
        SITUATIONS[invariant].map((name) => [name, SITUATION_THRESHOLD]),
      );
      expect(counterProblems(invariant, enough)).toEqual([]);
      const [first] = SITUATIONS[invariant];
      const short = { ...enough, [first!]: SITUATION_THRESHOLD - 1 };
      expect(counterProblems(invariant, short)).toHaveLength(1);
      expect(counterProblems(invariant, {})).toHaveLength(SITUATIONS[invariant].length);
    });
  }

  test("a history without work reaches no situation", async () => {
    const reached = await runHistory("oneOpenCard", [
      { act: "ask", s: "s-1", run: "whole" },
      { act: "end", s: "s-1", whole: true, run: "whole" },
    ]);
    expect([...reached]).toEqual([]);
  });
});
