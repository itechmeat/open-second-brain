/**
 * The generated properties of the observed work model: every invariant holds
 * on the real rule over the drawn histories, each situation it needs is
 * reached often enough, and a generator that misses one fails.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { withoutDiskSync } from "../../helpers/without-disk-sync.ts";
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

// Every generated case writes a store; what is asked here does not depend on a flush.
let putBack = (): void => {};
beforeAll(() => {
  putBack = withoutDiskSync();
});
afterAll(() => putBack());

describe("the observed work properties", () => {
  test("the seed, the number of histories and the threshold are fixed", () => {
    expect([PROPERTY_SEED, HISTORIES_PER_TEMPLATE, SITUATION_THRESHOLD]).toEqual([
      20261225, 24, 10,
    ]);
  });

  for (const invariant of INVARIANTS) {
    test(`${invariant} holds, and its histories reach every situation`, async () => {
      // It throws on a broken invariant and on a situation below the threshold.
      const counts = await runProperty(invariant);
      expect(Object.keys(counts)).toEqual(expect.arrayContaining([...SITUATIONS[invariant]]));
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

  test("a late run that closes a card is judged by what it had read, not by a later look", async () => {
    const reached = await runHistory("doneIsCommitted", [
      { act: "ask", s: "s-1", run: "whole" },
      { act: "edit", s: "s-1", file: "f1" },
      { act: "commit", files: ["f1"] },
      { act: "end", s: "s-1", whole: false, run: "late-commits" },
      { act: "ask", s: "s-1", run: "whole" },
      { act: "edit", s: "s-1", file: "f2" },
      { act: "other", run: "whole" },
      { act: "release" },
    ]);
    expect(reached.has("closed")).toBe(true);
    expect(reached.has("late")).toBe(true);
  });

  test("a history without work reaches no situation", async () => {
    const reached = await runHistory("oneOpenCard", [
      { act: "ask", s: "s-1", run: "whole" },
      { act: "end", s: "s-1", whole: true, run: "whole" },
    ]);
    expect([...reached]).toEqual([]);
  });
});
