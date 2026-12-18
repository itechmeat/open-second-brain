/**
 * Generated properties of the store migration rows 'importOnce', 'laterMachineWaitsForCut', 'removalAfterVerifiedCopy'.
 */
import { describe, expect, test } from "bun:test";

import { runProperty, SITUATION_THRESHOLD } from "./properties.ts";

const ROWS = ["importOnce", "laterMachineWaitsForCut", "removalAfterVerifiedCopy"] as const;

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
