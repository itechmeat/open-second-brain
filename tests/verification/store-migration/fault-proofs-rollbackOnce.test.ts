/**
 * Seeded fault proof for the store migration row rollbackOnce. A clean staged
 * copy passes the row's property; a copy with the row's patch reports the
 * row's named wrong result.
 */
import { describe, expect, test } from "bun:test";

import { patchOf, proveFault, WRONG_RESULTS } from "./fault-runner.ts";

describe("the seeded store migration fault for rollbackOnce", () => {
  test("rollbackOnce: clean staged copy passes and patched copy reports rollbackOnce", async () => {
    const clean = await proveFault("rollbackOnce", null);
    expect(clean.ok).toBe(true);
    const patched = await proveFault("rollbackOnce", patchOf("rollbackOnce"));
    expect(patched.ok).toBe(false);
    expect(patched.message ?? "").toContain(WRONG_RESULTS["rollbackOnce"]);
    expect(patched.wrongResult).toBe(WRONG_RESULTS["rollbackOnce"]);
  }, 300_000);
});
