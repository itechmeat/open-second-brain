/**
 * Fixed seed, counter threshold and property settings of the store
 * migration rows. The generated rows themselves run in the adjacent
 * `properties-rows-*.test.ts` files.
 */
import { describe, expect, test } from "bun:test";

import {
  PROPERTY_RUNS,
  PROPERTY_SEED,
  requireSituations,
  SITUATION_THRESHOLD,
} from "./properties.ts";

describe("the store migration property settings", () => {
  test("the seed, the history count and the situation threshold are fixed", () => {
    expect(PROPERTY_SEED).toBe(20261218);
    expect(PROPERTY_RUNS).toBe(24);
    expect(SITUATION_THRESHOLD).toBe(10);
  });

  test("a generator that misses a situation fails its counter although no history failed", () => {
    expect(() => requireSituations("gateHeld", { live: 24, dead: 0 })).toThrow(
      /gateHeld: the generator reached dead in 0 histories, below 10/,
    );
    expect(() => requireSituations("gateHeld", { live: 24, dead: 9 })).toThrow(
      /gateHeld: the generator reached dead in 9 histories, below 10/,
    );
  });
});
