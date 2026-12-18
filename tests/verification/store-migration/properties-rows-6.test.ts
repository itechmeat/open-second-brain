/**
 * Generated property of the store migration row rollbackRestoresWhole.
 */
import { describe, expect, test } from "bun:test";

import { runProperty, SITUATION_THRESHOLD } from "./properties.ts";

describe("the store migration generated property for rollbackRestoresWhole", () => {
  test("rollbackRestoresWhole", async () => {
    const counters = await runProperty("rollbackRestoresWhole");
    expect(Object.keys(counters).length).toBeGreaterThanOrEqual(2);
    for (const count of Object.values(counters)) {
      expect(count).toBeGreaterThanOrEqual(SITUATION_THRESHOLD);
    }
  }, 300_000);
});
