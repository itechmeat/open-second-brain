/**
 * Seeded fault proof for the secret custody invariant credentialAuthority: a clean
 * staged copy passes the invariant's property, and a copy with its patch
 * reports the invariant's named wrong result.
 */
import { describe, expect, test } from "bun:test";

import { patchOf, proveFault, WRONG_RESULTS } from "./fault-runner.ts";

describe("the seeded secret custody fault for credentialAuthority", () => {
  test("a clean staged copy passes and the patched copy reports its wrong result", async () => {
    const clean = await proveFault("credentialAuthority", null);
    expect(clean.ok).toBe(true);
    const patched = await proveFault("credentialAuthority", patchOf("credentialAuthority"));
    expect(patched.ok).toBe(false);
    expect(patched.wrongResult).toBe(WRONG_RESULTS["credentialAuthority"]);
  }, 1_000_000);
});
