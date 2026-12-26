/**
 * The seeded fault inventory of the capture outbox model: every invariant has
 * its patches, each naming the one file of the outbox or of the look that it
 * breaks, a patch that is missing or no longer fits is refused, and an
 * unpatched staged copy replays the kept traces as the checkout does.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";

import { readTraces } from "../rule-lifecycle/trace-tool.ts";
import { PatchError, parseUnifiedDiff, withPatchedTree } from "../store-migration/tree-patch.ts";
import { ENTRIES, FAULTS_DIR, faultsOf, patchOf, REPO_ROOT, RESOURCES } from "./fault-runner.ts";
import { INVARIANTS } from "./properties.ts";
import { replayTrace } from "./replay.ts";
import { KEPT_DIR } from "./traces.ts";

const PATCHED = [
  "src/core/brain/lifecycle/lifecycle-line.ts",
  "src/core/delivery/anticipatory-queue.ts",
];

describe("the capture outbox fault patches", () => {
  test("every patch belongs to an invariant and names one file, and every invariant has one", () => {
    const names = INVARIANTS.flatMap((invariant) => {
      expect(faultsOf(invariant)).toContain(invariant);
      return faultsOf(invariant);
    });
    expect(readdirSync(FAULTS_DIR).toSorted()).toEqual(
      names.map((name) => `${name}.patch`).toSorted(),
    );
    const proofs = readdirSync(import.meta.dir).filter((file) => file.startsWith("fault-proofs-"));
    expect(proofs.toSorted()).toEqual(
      INVARIANTS.map((invariant) => `fault-proofs-${invariant}.test.ts`).toSorted(),
    );
    for (const name of names) {
      const files = parseUnifiedDiff(patchOf(name)).map((file) => file.path);
      expect(files).toHaveLength(1);
      expect(PATCHED).toContain(files[0]!);
    }
  });

  test("a missing patch and one whose context no longer stands are refused", async () => {
    expect(() => patchOf("missing")).toThrow(/ENOENT/);
    expect(() => parseUnifiedDiff("")).toThrow(PatchError);
    const kept = patchOf("runningSessionKept");
    const bad = kept.replace("result.resumed || context.resumed()", "neverStands()");
    expect(bad).not.toBe(kept);
    await expect(
      withPatchedTree({ checkout: REPO_ROOT, entries: ENTRIES, patch: bad }, () => null),
    ).rejects.toThrow(/does not match/);
  });

  test("an unpatched staged copy replays every kept trace", async () => {
    await withPatchedTree(
      { checkout: REPO_ROOT, entries: ENTRIES, resources: RESOURCES },
      async (tree) => {
        for (const [name, trace] of readTraces(KEPT_DIR)) {
          // oxlint-disable-next-line no-await-in-loop -- one trace after the other
          expect([name, await replayTrace(trace, { treeRoot: tree.root })]).toEqual([name, []]);
        }
      },
    );
  }, 300_000);
});
