/**
 * The seeded fault inventory of the secret custody model: every invariant
 * has one patch that names one file of the module, a missing patch is
 * refused, a patch whose context no longer stands is refused by the strict
 * applier, and an unpatched staged copy replays every kept trace through its
 * own door as the checkout does.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";

import { readTraces } from "../rule-lifecycle/trace-tool.ts";
import { PatchError, parseUnifiedDiff, withPatchedTree } from "../store-migration/tree-patch.ts";
import { ENTRIES, FAULTS_DIR, INVARIANTS, patchOf, REPO_ROOT } from "./fault-runner.ts";
import { MODEL_ONLY, replayTrace } from "./replay.ts";
import { KEPT_DIR } from "./traces.ts";

describe("the secret custody fault patches", () => {
  test("every invariant has exactly one patch, naming one file of the module", () => {
    expect(readdirSync(FAULTS_DIR).toSorted()).toEqual(
      INVARIANTS.map((invariant) => `${invariant}.patch`).toSorted(),
    );
    for (const invariant of INVARIANTS) {
      const files = parseUnifiedDiff(patchOf(invariant));
      expect(files).toHaveLength(1);
      expect(files[0]!.path.startsWith("src/core/brain/secrets/")).toBe(true);
    }
  });

  test("a missing patch is refused before a copy is staged", () => {
    expect(() => patchOf("missing" as never)).toThrow(/ENOENT/);
    expect(() => parseUnifiedDiff("")).toThrow(PatchError);
  });

  test("a patch whose context no longer stands is refused by the strict applier", async () => {
    const bad = patchOf("invocationAuthority").replace(
      "if (!matchesAllowlist(resolved.allow, frozen))",
      "if (neverStands)",
    );
    await expect(
      withPatchedTree({ checkout: REPO_ROOT, entries: ENTRIES, patch: bad }, () => null),
    ).rejects.toThrow(/does not match/);
  });

  test("an unpatched staged copy replays every kept trace through its own door", async () => {
    const kept = readTraces(KEPT_DIR);
    await withPatchedTree({ checkout: REPO_ROOT, entries: ENTRIES }, async (tree) => {
      const options = {
        workerPath: tree.path("tests/verification/secret-custody/door-worker.ts"),
        treeRoot: tree.root,
      };
      for (const [name, trace] of kept) {
        if (name in MODEL_ONLY) continue;
        expect([name, await replayTrace(trace, options)]).toEqual([name, []]);
      }
    });
  }, 300_000);
});
