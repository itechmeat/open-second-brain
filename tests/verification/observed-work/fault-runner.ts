/**
 * The seeded faults of the observed work model: each patch under
 * `verification/observed-work/faults/` takes one guard out of the board and is
 * named for the invariant it breaks. A proof stages the closure of the
 * property in a disposable copy, applies the patch with the strict applier
 * and runs the invariant's generated property there: the clean copy passes,
 * the patched copy reports the invariant's named wrong result.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { withPatchedTree } from "../store-migration/tree-patch.ts";
import { type Invariant } from "./properties.ts";
import { PROTOCOL_DIR } from "./traces.ts";

export const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
export const FAULTS_DIR = join(PROTOCOL_DIR, "faults");
const CHILD = "tests/verification/observed-work/fault-child.ts";
export const ENTRIES = [CHILD];
/** Read by path when a store is made, so no import brings it along. */
const RESOURCES = ["src/core/store/FORMAT.md"];
/** Far above what one property takes on a slow runner under load. */
export const FAULT_CHILD_TIMEOUT_MS = 240_000;

export interface ChildReport {
  readonly ok: boolean;
  readonly name?: string;
  readonly message?: string;
  readonly wrongResult?: string | null;
  readonly counters?: Record<string, number>;
}

function runChild(root: string, invariant: Invariant): ChildReport {
  const run = spawnSync(process.execPath, ["run", CHILD, invariant], {
    cwd: root,
    encoding: "utf8",
    timeout: FAULT_CHILD_TIMEOUT_MS,
  });
  const line = (run.stdout ?? "").trim().split("\n").at(-1) ?? "";
  if (run.error !== undefined || run.signal !== null || run.status !== 0 || line === "") {
    throw new Error(
      `fault child for ${invariant} did not finish (exit ${String(run.status)}, signal ${String(run.signal)}): ${run.error?.message ?? ""} ${run.stderr ?? ""}`,
    );
  }
  return JSON.parse(line) as ChildReport;
}

/** Run the property of `invariant` in a staged copy, patched with `patch` or clean for `null`. */
export function proveFault(invariant: Invariant, patch: string | null): Promise<ChildReport> {
  return withPatchedTree(
    {
      checkout: REPO_ROOT,
      entries: ENTRIES,
      resources: RESOURCES,
      ...(patch === null ? {} : { patch }),
    },
    (tree) => runChild(tree.root, invariant),
  );
}

export function patchOf(invariant: Invariant): string {
  return readFileSync(join(FAULTS_DIR, `${invariant}.patch`), "utf8");
}
