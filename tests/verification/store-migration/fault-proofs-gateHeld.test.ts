/**
 * Seeded fault proof for the store migration row gateHeld. A clean staged
 * copy passes the row's property; a copy with the row's patch reports the
 * row's named wrong result.
 */
import { describe, expect, test } from "bun:test";

import { patchOf, proveFault, WRONG_RESULTS } from "./fault-runner.ts";

describe("the seeded store migration fault for gateHeld", () => {
  test("gateHeld: clean staged copy passes and patched copy reports gateHeld", async () => {
    const clean = await proveFault("gateHeld", null);
    expect(clean.ok).toBe(true);
    const patched = await proveFault("gateHeld", patchOf("gateHeld"));
    expect(patched.ok).toBe(false);
    expect(patched.message ?? "").toContain(WRONG_RESULTS["gateHeld"]);
    expect(patched.wrongResult).toBe(WRONG_RESULTS["gateHeld"]);
  }, 300_000);
});
