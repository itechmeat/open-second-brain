/**
 * Seeded fault proof for the note revision invariant namedRevision: a clean
 * staged copy passes the invariant's property, and a copy with its patch
 * reports the invariant's named wrong result.
 */
import { describe, expect, test } from "bun:test";

import { patchOf, proveFault, WRONG_RESULTS } from "./fault-runner.ts";

describe("the seeded note revision fault for namedRevision", () => {
  test("a clean staged copy passes and the patched copy reports its wrong result", async () => {
    const clean = await proveFault("namedRevision", null);
    expect([clean.ok, clean.message]).toEqual([true, undefined]);
    const patched = await proveFault("namedRevision", patchOf("namedRevision"));
    expect(patched.ok).toBe(false);
    expect(patched.wrongResult).toBe(WRONG_RESULTS["namedRevision"]);
  }, 1_000_000);
});
