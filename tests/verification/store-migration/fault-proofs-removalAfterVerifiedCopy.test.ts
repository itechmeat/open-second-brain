/**
 * Seeded fault proof for the store migration row removalAfterVerifiedCopy. A clean staged
 * copy passes the row's property; a copy with the row's patch reports the
 * row's named wrong result.
 */
import { describe, expect, test } from "bun:test";

import { patchOf, proveFault, WRONG_RESULTS } from "./fault-runner.ts";

describe("the seeded store migration fault for removalAfterVerifiedCopy", () => {
  test("removalAfterVerifiedCopy: clean staged copy passes and patched copy reports removalAfterVerifiedCopy", async () => {
    const clean = await proveFault("removalAfterVerifiedCopy", null);
    expect(clean.ok).toBe(true);
    const patched = await proveFault(
      "removalAfterVerifiedCopy",
      patchOf("removalAfterVerifiedCopy"),
    );
    expect(patched.ok).toBe(false);
    expect(patched.message ?? "").toContain(WRONG_RESULTS["removalAfterVerifiedCopy"]);
    expect(patched.wrongResult).toBe(WRONG_RESULTS["removalAfterVerifiedCopy"]);
  }, 300_000);
});
