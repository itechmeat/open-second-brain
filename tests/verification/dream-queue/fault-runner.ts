/**
 * The seeded faults of the late answer model: each patch under
 * `verification/dream-queue/faults/` changes one rule of the queue and is
 * named for the invariant it breaks. A proof stages the closure of the
 * property in a disposable copy, applies the patch with the strict applier
 * and runs the invariant's generated property there: the clean copy passes,
 * the patched copy reports the invariant's named wrong result.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { withPatchedTree } from "../store-migration/tree-patch.ts";
import { INVARIANTS, WRONG_RESULTS, type Invariant } from "./properties.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
export const FAULTS_DIR = join(REPO_ROOT, "verification", "dream-queue", "faults");
const CHILD = "tests/verification/dream-queue/fault-child.ts";
export const ENTRIES = [CHILD];
/** The format text a new store is given is read as a file, so no import names it. */
const RESOURCES = ["src/core/store/FORMAT.md"];
/** The longest property takes some twenty seconds here and many times that on a loaded Windows runner. */
export const FAULT_CHILD_TIMEOUT_MS = 480_000;

export interface ChildReport {
  readonly ok: boolean;
  readonly name?: string;
  readonly message?: string;
  readonly wrongResult?: string | null;
  readonly counters?: Record<string, number>;
}

function runChild(root: string, invariant: Invariant, timeoutMs: number): ChildReport {
  const run = spawnSync(process.execPath, ["run", CHILD, invariant], {
    cwd: root,
    encoding: "utf8",
    timeout: timeoutMs,
  });
  if (run.error !== undefined || run.signal !== null || run.status !== 0) {
    throw new Error(
      `fault child for ${invariant} did not finish (exit ${String(run.status)}, signal ${String(run.signal)}): ${run.error?.message ?? ""} ${run.stderr ?? ""}`,
    );
  }
  const line = (run.stdout ?? "").trim().split("\n").at(-1) ?? "";
  if (line === "")
    throw new Error(`fault child for ${invariant} printed nothing: ${run.stderr ?? ""}`);
  return JSON.parse(line) as ChildReport;
}

export function proveFault(
  invariant: Invariant,
  patch: string | null,
  timeoutMs: number = FAULT_CHILD_TIMEOUT_MS,
): Promise<ChildReport> {
  return withPatchedTree(
    {
      checkout: REPO_ROOT,
      entries: ENTRIES,
      resources: RESOURCES,
      ...(patch === null ? {} : { patch }),
    },
    (tree) => runChild(tree.root, invariant, timeoutMs),
  );
}

export function patchOf(invariant: Invariant): string {
  return readFileSync(join(FAULTS_DIR, `${invariant}.patch`), "utf8");
}

export { INVARIANTS, REPO_ROOT, WRONG_RESULTS };
