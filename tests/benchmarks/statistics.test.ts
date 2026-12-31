/** The figures design decision D5 gives, from the functions the comparison uses. */
import { describe, expect, test } from "bun:test";

import {
  atLeastOneIn,
  exactTest,
  falseAlarmChance,
  lossChance,
} from "../../benchmarks/lib/statistics.ts";

const twoPlaces = (value: number): number => Math.round(value * 100) / 100;
const threePlaces = (value: number): number => Math.round(value * 1000) / 1000;

describe("the one-sided exact test", () => {
  test("20 of 20 against 15 and against 16", () => {
    expect(threePlaces(exactTest({ passed: 20, rounds: 20 }, { passed: 15, rounds: 20 }))).toBe(
      0.024,
    );
    expect(threePlaces(exactTest({ passed: 20, rounds: 20 }, { passed: 16, rounds: 20 }))).toBe(
      0.053,
    );
  });

  test("equal arms and a better candidate give no evidence of a loss", () => {
    const equal = { passed: 12, rounds: 20 };
    expect(exactTest(equal, equal)).toBeGreaterThan(0.5);
    expect(exactTest(equal, { passed: 20, rounds: 20 })).toBeCloseTo(1, 3);
    expect(exactTest({ passed: 20, rounds: 20 }, { passed: 0, rounds: 20 })).toBeLessThan(1e-9);
  });
});

describe("what the rule of a cut can show", () => {
  test("the chance that a loss is found, the base always right", () => {
    const table = [0.9, 0.8, 0.7].map((rate) => [
      twoPlaces(lossChance(rate, true)),
      twoPlaces(lossChance(rate, false)),
    ]);
    expect(table).toEqual([
      [0.5, 0.08],
      [0.82, 0.49],
      [0.94, 0.84],
    ]);
    expect(lossChance(0.5, true)).toBeGreaterThan(0.99);
    expect(lossChance(0.5, false)).toBeGreaterThan(0.99);
  });

  test("the false alarms of two equally good arms", () => {
    expect(twoPlaces(falseAlarmChance(0.975, true))).toBe(0.05);
    expect(falseAlarmChance(0.975, false)).toBeLessThan(0.001);
    expect(Math.round(atLeastOneIn(11, falseAlarmChance(0.975, true)) * 10)).toBe(4);
    expect(twoPlaces(atLeastOneIn(11, falseAlarmChance(0.99, true)))).toBeCloseTo(1 / 8, 1);
  });
});
