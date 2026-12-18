/**
 * Seeded fault proof for the store migration row rollbackRestoresWhole. A clean staged
 * copy passes the row's property; a copy with the row's patch reports the
 * row's named wrong result.
 */
import { describe, expect, test } from "bun:test";

import { patchOf, proveFault, WRONG_RESULTS } from "./fault-runner.ts";

describe("the seeded store migration fault for rollbackRestoresWhole", () => {
  test("rollbackRestoresWhole: clean staged copy passes and patched copy reports rollbackRestoresWhole", async () => {
    const clean = await proveFault("rollbackRestoresWhole", null);
    expect(clean.ok).toBe(true);
    const patched = await proveFault("rollbackRestoresWhole", patchOf("rollbackRestoresWhole"));
    expect(patched.ok).toBe(false);
    expect(patched.message ?? "").toContain(WRONG_RESULTS["rollbackRestoresWhole"]);
    expect(patched.wrongResult).toBe(WRONG_RESULTS["rollbackRestoresWhole"]);
  }, 300_000);
});
