/**
 * Seeded fault proof for the store migration row laterMachineWaitsForCut. A clean staged
 * copy passes the row's property; a copy with the row's patch reports the
 * row's named wrong result.
 */
import { describe, expect, test } from "bun:test";

import { patchOf, proveFault, WRONG_RESULTS } from "./fault-runner.ts";

describe("the seeded store migration fault for laterMachineWaitsForCut", () => {
  test("laterMachineWaitsForCut: clean staged copy passes and patched copy reports laterMachineWaitsForCut", async () => {
    const clean = await proveFault("laterMachineWaitsForCut", null);
    expect(clean.ok).toBe(true);
    const patched = await proveFault("laterMachineWaitsForCut", patchOf("laterMachineWaitsForCut"));
    expect(patched.ok).toBe(false);
    expect(patched.message ?? "").toContain(WRONG_RESULTS["laterMachineWaitsForCut"]);
    expect(patched.wrongResult).toBe(WRONG_RESULTS["laterMachineWaitsForCut"]);
  }, 300_000);
});
