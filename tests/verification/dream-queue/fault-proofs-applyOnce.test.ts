/**
 * Seeded fault proof for the late answer invariant applyOnce: a clean
 * staged copy passes the invariant's property, and a copy with its patch
 * reports the invariant's named wrong result.
 */
import { describe, expect, test } from "bun:test";

import { patchOf, proveFault, WRONG_RESULTS } from "./fault-runner.ts";

describe("the seeded late answer fault for applyOnce", () => {
  test("a clean staged copy passes and the patched copy reports its wrong result", async () => {
    const clean = await proveFault("applyOnce", null);
    expect([clean.ok, clean.message]).toEqual([true, undefined]);
    const patched = await proveFault("applyOnce", patchOf("applyOnce"));
    expect(patched.ok).toBe(false);
    expect(patched.wrongResult).toBe(WRONG_RESULTS["applyOnce"]);
  }, 1_000_000);
});
