/**
 * The seeded fault inventory of the note revision model: every invariant has
 * one patch of the note writes, a missing patch is refused, and a patch whose
 * context no longer stands is refused by the strict applier.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";

import { PatchError, parseUnifiedDiff, withPatchedTree } from "../store-migration/tree-patch.ts";
import { ENTRIES, FAULTS_DIR, INVARIANTS, patchOf, REPO_ROOT } from "./fault-runner.ts";

describe("the note revision fault patches", () => {
  test("every invariant has exactly one patch of the note writes", () => {
    expect(readdirSync(FAULTS_DIR).toSorted()).toEqual(
      INVARIANTS.map((invariant) => `${invariant}.patch`).toSorted(),
    );
    for (const invariant of INVARIANTS) {
      expect(parseUnifiedDiff(patchOf(invariant)).map(({ path }) => path)).toEqual([
        "src/core/brain/notes/write-batch.ts",
      ]);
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
    const good = patchOf("namedRevision");
    const bad = good.replace("named !== checksum", "neverStands");
    expect(bad).not.toBe(good);
    await expect(
      withPatchedTree({ checkout: REPO_ROOT, entries: ENTRIES, patch: bad }, () => null),
    ).rejects.toThrow(/does not match/);
  }, 120_000);
});
