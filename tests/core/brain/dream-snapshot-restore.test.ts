/**
 * The snapshot a pass takes on a brain without a store gives everything the
 * pass changed back, and the next pass finds the same signals again. On a
 * store the restore is refused (`tests/cli/brain-snapshot-store-only.test.ts`).
 */
import { afterEach, expect, test } from "bun:test";

import { dream } from "../../helpers/dream.ts";
import {
  brainFiles,
  makeTreeBrain,
  memoryPages,
  NEXT_PASS_AT,
  PASS_AT,
  type TreeBrain,
} from "../../helpers/dream-tree-brain.ts";
import { restoreSnapshotWithRecoveryPoint } from "../../helpers/snapshot-gate.ts";
import { changedPaths } from "../../helpers/vault-digest.ts";

let brain: TreeBrain | null = null;

afterEach(() => {
  brain?.cleanup();
  brain = null;
});

test("restoring the snapshot of a pass gives back every file the pass changed", () => {
  brain = makeTreeBrain("restored");
  const { vault, configPath } = brain;
  const pages = memoryPages(vault);
  const before = brainFiles(vault);

  const run = dream(vault, { configPath, now: PASS_AT });
  expect(run.new_unconfirmed).toEqual(["pref-restored"]);
  expect(changedPaths(before, brainFiles(vault)).length).toBeGreaterThan(3);

  restoreSnapshotWithRecoveryPoint(vault, run.run_id, { configPath });

  expect(changedPaths(before, brainFiles(vault))).toEqual([]);
  expect(memoryPages(vault)).toEqual(pages);

  const again = dream(vault, { configPath, now: NEXT_PASS_AT });
  expect(again.new_unconfirmed).toEqual(run.new_unconfirmed);
  expect(again.moved_to_processed).toEqual(run.moved_to_processed);
});
