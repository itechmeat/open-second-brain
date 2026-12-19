/**
 * Generated properties of the store migration rows 'removalWaitsForCohort', 'nothingLeavesUnkept', 'lateLinesBeforeRemoval'.
 */
import { describe, expect, test } from "bun:test";

import { runProperty, SITUATION_THRESHOLD } from "./properties.ts";

const ROWS = ["removalWaitsForCohort", "nothingLeavesUnkept", "lateLinesBeforeRemoval"] as const;

describe("the store migration generated properties", () => {
  for (const row of ROWS) {
    test(
      row,
      async () => {
        const counters = await runProperty(row);
        expect(Object.keys(counters).length).toBeGreaterThanOrEqual(2);
        for (const count of Object.values(counters)) {
          expect(count).toBeGreaterThanOrEqual(SITUATION_THRESHOLD);
        }
      },
      300_000,
    );
  }
});
