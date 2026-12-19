/**
 * Seeded fault proof for the store migration row importOnce. A clean staged
 * copy passes the row's property; a copy with the row's patch reports the
 * row's named wrong result.
 */
import { describe, expect, test } from "bun:test";

import { patchOf, proveFault, WRONG_RESULTS } from "./fault-runner.ts";

describe("the seeded store migration fault for importOnce", () => {
  test("importOnce: clean staged copy passes and patched copy reports importOnce", async () => {
    const clean = await proveFault("importOnce", null);
    expect(clean.ok).toBe(true);
    const patched = await proveFault("importOnce", patchOf("importOnce"));
    expect(patched.ok).toBe(false);
    expect(patched.message ?? "").toContain(WRONG_RESULTS["importOnce"]);
    expect(patched.wrongResult).toBe(WRONG_RESULTS["importOnce"]);
  }, 300_000);
});
