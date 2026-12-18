/**
 * Generated property of the store migration row lateLinesOnce.
 */
import { describe, expect, test } from "bun:test";

import { runProperty, SITUATION_THRESHOLD } from "./properties.ts";

describe("the store migration generated property for lateLinesOnce", () => {
  test("lateLinesOnce", async () => {
    const counters = await runProperty("lateLinesOnce");
    expect(Object.keys(counters).length).toBeGreaterThanOrEqual(2);
    for (const count of Object.values(counters)) {
      expect(count).toBeGreaterThanOrEqual(SITUATION_THRESHOLD);
    }
  }, 300_000);
});
