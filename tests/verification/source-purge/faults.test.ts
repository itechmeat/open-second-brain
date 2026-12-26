/**
 * The seeded fault inventory of the folder forget model: the invariant has one
 * patch that names the file of the forget, a missing patch is refused, and a
 * patch whose context no longer stands is refused by the strict applier.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";

import { PatchError, parseUnifiedDiff, withPatchedTree } from "../store-migration/tree-patch.ts";
import { ENTRIES, FAULTS_DIR, INVARIANTS, patchOf, REPO_ROOT } from "./fault-runner.ts";

describe("the folder forget fault patches", () => {
  test("every invariant has exactly one patch, naming the file of the forget", () => {
    expect(readdirSync(FAULTS_DIR).toSorted()).toEqual(
      INVARIANTS.map((invariant) => `${invariant}.patch`).toSorted(),
    );
    for (const invariant of INVARIANTS) {
      const files = parseUnifiedDiff(patchOf(invariant));
      expect(files.map((file) => file.path)).toEqual(["src/core/sources/source-cleanup.ts"]);
    }
  });

  test("every invariant has a proof that runs its patch", () => {
    expect(
      readdirSync(import.meta.dir)
        .filter((name) => name.startsWith("fault-proofs-"))
        .toSorted(),
    ).toEqual(INVARIANTS.map((invariant) => `fault-proofs-${invariant}.test.ts`).toSorted());
  });

  test("a missing patch is refused before a copy is staged", () => {
    expect(() => patchOf("missing" as never)).toThrow(/ENOENT/);
    expect(() => parseUnifiedDiff("")).toThrow(PatchError);
  });

  test("a patch whose context no longer stands is refused by the strict applier", async () => {
    const bad = patchOf("purgeMatches").replace(
      "if (opts.expectHash !== plannedPurge.purge.hash) {",
      "if (neverStands) {",
    );
    await expect(
      withPatchedTree({ checkout: REPO_ROOT, entries: ENTRIES, patch: bad }, () => null),
    ).rejects.toThrow(/does not match/);
  }, 120_000);
});
