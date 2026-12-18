/**
 * Seeded fault proof for the store migration row lateLinesOnce. A clean staged
 * copy passes the row's property; a copy with the row's patch reports the
 * row's named wrong result.
 */
import { describe, expect, test } from "bun:test";

import { patchOf, proveFault, WRONG_RESULTS } from "./fault-runner.ts";

describe("the seeded store migration fault for lateLinesOnce", () => {
  test("lateLinesOnce: clean staged copy passes and patched copy reports lateLinesOnce", async () => {
    const clean = await proveFault("lateLinesOnce", null);
    expect(clean.ok).toBe(true);
    const patched = await proveFault("lateLinesOnce", patchOf("lateLinesOnce"));
    expect(patched.ok).toBe(false);
    expect(patched.message ?? "").toContain(WRONG_RESULTS["lateLinesOnce"]);
    expect(patched.wrongResult).toBe(WRONG_RESULTS["lateLinesOnce"]);
  }, 300_000);
});
