/**
 * Seeded fault proof for the store migration row lateLinesBeforeRemoval. A clean staged
 * copy passes the row's property; a copy with the row's patch reports the
 * row's named wrong result.
 */
import { describe, expect, test } from "bun:test";

import { patchOf, proveFault, WRONG_RESULTS } from "./fault-runner.ts";

describe("the seeded store migration fault for lateLinesBeforeRemoval", () => {
  test("lateLinesBeforeRemoval: clean staged copy passes and patched copy reports lateLinesBeforeRemoval", async () => {
    const clean = await proveFault("lateLinesBeforeRemoval", null);
    expect(clean.ok).toBe(true);
    const patched = await proveFault("lateLinesBeforeRemoval", patchOf("lateLinesBeforeRemoval"));
    expect(patched.ok).toBe(false);
    expect(patched.message ?? "").toContain(WRONG_RESULTS["lateLinesBeforeRemoval"]);
    expect(patched.wrongResult).toBe(WRONG_RESULTS["lateLinesBeforeRemoval"]);
  }, 300_000);

  test("the archive import's put-back hunk is caught by the resumed removal property", async () => {
    const full = patchOf("lateLinesBeforeRemoval");
    const header = full.split("\n").slice(0, 2).join("\n");
    const secondHunk = full.slice(full.lastIndexOf("\n@@ ") + 1);
    const hunk2Only = `${header}\n${secondHunk}`;
    const patched = await proveFault("lateLinesBeforeRemoval", hunk2Only);
    expect(patched.ok).toBe(false);
    expect(patched.wrongResult).toBe(WRONG_RESULTS["lateLinesBeforeRemoval"]);
  }, 300_000);
});
