/**
 * The seeded faults of the observed work model: every invariant has one patch
 * that names one file of the board, a clean staged copy passes the property
 * and the patched one reports the named wrong result, and a patch that is
 * missing or no longer fits is refused.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";

import { PatchError, parseUnifiedDiff, withPatchedTree } from "../store-migration/tree-patch.ts";
import {
  ENTRIES,
  FAULT_CHILD_TIMEOUT_MS,
  FAULTS_DIR,
  patchOf,
  proveFault,
  REPO_ROOT,
} from "./fault-runner.ts";
import { INVARIANTS, WRONG_RESULTS } from "./properties.ts";

describe("the observed work fault patches", () => {
  test("every invariant has exactly one patch, naming one file of the board", () => {
    expect(readdirSync(FAULTS_DIR).toSorted()).toEqual(
      INVARIANTS.map((invariant) => `${invariant}.patch`).toSorted(),
    );
    for (const invariant of INVARIANTS) {
      const files = parseUnifiedDiff(patchOf(invariant));
      expect(files).toHaveLength(1);
      expect(files[0]!.path.startsWith("src/core/board/")).toBe(true);
    }
  });

  test("a missing patch and one whose context no longer stands are refused", async () => {
    expect(() => patchOf("missing" as never)).toThrow(/ENOENT/);
    expect(() => parseUnifiedDiff("")).toThrow(PatchError);
    const bad = patchOf("handsOff").replace("if (card.otherHand)", "if (neverStands)");
    await expect(
      withPatchedTree({ checkout: REPO_ROOT, entries: ENTRIES, patch: bad }, () => null),
    ).rejects.toThrow(/does not match/);
  });

  for (const invariant of INVARIANTS) {
    test(
      `${invariant}: a clean staged copy passes and the patched one reports its wrong result`,
      async () => {
        const clean = await proveFault(invariant, null);
        expect([clean.ok, clean.message]).toEqual([true, undefined]);
        const patched = await proveFault(invariant, patchOf(invariant));
        expect([patched.ok, patched.wrongResult], patched.message).toEqual([
          false,
          WRONG_RESULTS[invariant],
        ]);
      },
      2 * FAULT_CHILD_TIMEOUT_MS,
    );
  }
});
