/**
 * Seeded fault proof for the store migration row backupBeforeImport. A clean staged
 * copy passes the row's property; a copy with the row's patch reports the
 * row's named wrong result.
 */
import { describe, expect, test } from "bun:test";

import { patchOf, proveFault, WRONG_RESULTS } from "./fault-runner.ts";

describe("the seeded store migration fault for backupBeforeImport", () => {
  test("backupBeforeImport: clean staged copy passes and patched copy reports backupBeforeImport", async () => {
    const clean = await proveFault("backupBeforeImport", null);
    expect(clean.ok).toBe(true);
    const patched = await proveFault("backupBeforeImport", patchOf("backupBeforeImport"));
    expect(patched.ok).toBe(false);
    expect(patched.message ?? "").toContain(WRONG_RESULTS["backupBeforeImport"]);
    expect(patched.wrongResult).toBe(WRONG_RESULTS["backupBeforeImport"]);
  }, 300_000);
});
