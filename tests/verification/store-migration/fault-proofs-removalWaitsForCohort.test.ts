/**
 * Seeded fault proof for the store migration row removalWaitsForCohort. A clean staged
 * copy passes the row's property; a copy with the row's patch reports the
 * row's named wrong result.
 */
import { describe, expect, test } from "bun:test";

import { patchOf, proveFault, WRONG_RESULTS } from "./fault-runner.ts";

describe("the seeded store migration fault for removalWaitsForCohort", () => {
  test("removalWaitsForCohort: clean staged copy passes and patched copy reports removalWaitsForCohort", async () => {
    const clean = await proveFault("removalWaitsForCohort", null);
    expect(clean.ok).toBe(true);
    const patched = await proveFault("removalWaitsForCohort", patchOf("removalWaitsForCohort"));
    expect(patched.ok).toBe(false);
    expect(patched.message ?? "").toContain(WRONG_RESULTS["removalWaitsForCohort"]);
    expect(patched.wrongResult).toBe(WRONG_RESULTS["removalWaitsForCohort"]);
  }, 300_000);
});
