/**
 * The seeded faults of the note revision model: each patch under
 * `verification/note-revision/faults/` changes one rule of a note write and is
 * named for the invariant it breaks. A proof stages the closure of the
 * property in a disposable copy, applies the patch with the strict applier
 * and runs the invariant's generated property there: the clean copy passes,
 * the patched copy reports the invariant's named wrong result.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { withPatchedTree } from "../store-migration/tree-patch.ts";
import { WRONG_RESULTS } from "./properties.ts";
import { INVARIANTS, type Invariant } from "./schedules.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
export const FAULTS_DIR = join(REPO_ROOT, "verification", "note-revision", "faults");
const CHILD = "tests/verification/note-revision/fault-child.ts";
/** The writers are started as processes of their own, so no import names their file. */
export const ENTRIES = [CHILD, "tests/verification/note-revision/writer.ts"];
/** The format text a new store is given is read as a file, so no import names it. */
const RESOURCES = ["src/core/store/FORMAT.md"];
/** A property takes a few seconds here and many times that on a loaded Windows runner. */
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
