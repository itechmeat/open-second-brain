/**
 * Seeded fault proof for the store migration row nothingLeavesUnkept. A clean staged
 * copy passes the row's property; a copy with the row's patch reports the
 * row's named wrong result.
 */
import { describe, expect, test } from "bun:test";

import { patchOf, proveFault, WRONG_RESULTS } from "./fault-runner.ts";

describe("the seeded store migration fault for nothingLeavesUnkept", () => {
  test("nothingLeavesUnkept: clean staged copy passes and patched copy reports nothingLeavesUnkept", async () => {
    const clean = await proveFault("nothingLeavesUnkept", null);
    expect(clean.ok).toBe(true);
    const patched = await proveFault("nothingLeavesUnkept", patchOf("nothingLeavesUnkept"));
    expect(patched.ok).toBe(false);
    expect(patched.message ?? "").toContain(WRONG_RESULTS["nothingLeavesUnkept"]);
    expect(patched.wrongResult).toBe(WRONG_RESULTS["nothingLeavesUnkept"]);
  }, 300_000);
});
