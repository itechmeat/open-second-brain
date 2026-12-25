/**
 * Seeded fault proof for the late answer invariant applyFresh: a clean
 * staged copy passes the invariant's property, and a copy with its patch
 * reports the invariant's named wrong result.
 */
import { describe, expect, test } from "bun:test";

import { patchOf, proveFault, WRONG_RESULTS } from "./fault-runner.ts";

describe("the seeded late answer fault for applyFresh", () => {
  test("a clean staged copy passes and the patched copy reports its wrong result", async () => {
    const clean = await proveFault("applyFresh", null);
    expect([clean.ok, clean.message]).toEqual([true, undefined]);
    const patched = await proveFault("applyFresh", patchOf("applyFresh"));
    expect(patched.ok).toBe(false);
    expect(patched.wrongResult).toBe(WRONG_RESULTS["applyFresh"]);
  }, 1_000_000);
});
