/**
 * The seeded fault inventory of the store migration model: every row has
 * its patch, a missing patch is refused, and a patch whose context no
 * longer stands is refused by the strict applier before any proof runs.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { REPO_ROOT } from "./trace-files.ts";
import { PatchError, parseUnifiedDiff, withPatchedTree } from "./tree-patch.ts";
import { FAULTS_DIR, patchOf, SM_ROWS } from "./fault-runner.ts";

describe("the store migration fault patches", () => {
  test("every row has exactly one patch under faults that names one repository file", () => {
    for (const row of SM_ROWS) {
      expect(existsSync(join(FAULTS_DIR, `${row}.patch`))).toBe(true);
      const files = parseUnifiedDiff(patchOf(row));
      expect(files.length).toBe(1);
      expect(files[0]!.path.startsWith("src/core/store-migration/")).toBe(true);
      expect(readFileSync(join(FAULTS_DIR, `${row}.patch`), "utf8").length).toBeGreaterThan(0);
    }
  });

  test("an empty patch is refused before a copy is staged", () => {
    expect(() => parseUnifiedDiff("")).toThrow(PatchError);
  });

  test("a patch whose context no longer stands is refused by the strict applier", async () => {
    const bad = patchOf("gateHeld").replace(
      "if (holderProvablyRuns(gate, at))",
      "if (neverStands)",
    );
    await expect(
      withPatchedTree(
        {
          checkout: REPO_ROOT,
          entries: ["tests/verification/store-migration/properties.ts"],
          resources: ["src/core/store/FORMAT.md"],
          patch: bad,
        },
        () => null,
      ),
    ).rejects.toThrow(/does not match/);
  });
});
