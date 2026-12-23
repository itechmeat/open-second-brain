/**
 * The evidence of the twelve seeded faults of the store migration model:
 * each patch under `verification/store-migration/faults/` changes one guard
 * the row names, is applied to a disposable copy of the tracked tree with
 * the strict applier, and the row's own generated property must report its
 * named wrong result on the patched copy and pass on a clean staged copy.
 * A patch that does not apply, a clean copy that differs or a patched copy
 * that passes fails the proof.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { REPO_ROOT } from "./trace-files.ts";
import { withPatchedTree } from "./tree-patch.ts";
import { SM_ROWS, type StoreMigrationRow } from "./schedules.ts";
import { WRONG_RESULTS } from "./properties.ts";

export const FAULTS_DIR = join(REPO_ROOT, "verification", "store-migration", "faults");
const CHILD = "tests/verification/store-migration/fault-child.ts";
const ENTRIES = [
  "tests/verification/store-migration/fault-child.ts",
  "tests/verification/store-migration/properties.ts",
  "src/core/store-migration/migrate.ts",
  "src/core/store-migration/outcome.ts",
  "src/core/store-migration/removal-outcome.ts",
  "src/core/store-migration/rollback-outcome.ts",
  "src/core/store-migration/rollback.ts",
  "src/core/store-migration/removal.ts",
  "src/core/store-migration/auto-transition.ts",
];
const RESOURCES = ["src/core/store/FORMAT.md"];
export const FAULT_CHILD_TIMEOUT_MS = 180_000;

export interface ChildReport {
  readonly ok: boolean;
  readonly name?: string;
  readonly message?: string;
  readonly wrongResult?: string | null;
  readonly counters?: Record<string, number>;
}

function runChild(root: string, row: StoreMigrationRow, timeoutMs: number): ChildReport {
  const run = spawnSync(process.execPath, ["run", CHILD, row], {
    cwd: root,
    encoding: "utf8",
    timeout: timeoutMs,
  });
  if (run.error !== undefined) {
    throw new Error(
      `fault child for ${row} did not finish (exit ${String(run.status)}, signal ${String(run.signal)}): ${run.error.message}: ${run.stderr ?? ""}`,
    );
  }
  if (run.signal !== null || run.status !== 0) {
    throw new Error(
      `fault child for ${row} exited abnormally (exit ${String(run.status)}, signal ${String(run.signal)}): ${run.stderr ?? ""}`,
    );
  }
  const line = (run.stdout ?? "").trim().split("\n").at(-1) ?? "";
  if (line === "") {
    throw new Error(
      `fault child for ${row} printed nothing (exit ${String(run.status)}): ${run.stderr ?? ""}`,
    );
  }
  return JSON.parse(line) as ChildReport;
}

export async function proveFault(
  row: StoreMigrationRow,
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
    (tree) => runChild(tree.root, row, timeoutMs),
  );
}

export function patchOf(row: StoreMigrationRow): string {
  return readFileSync(join(FAULTS_DIR, `${row}.patch`), "utf8");
}

export { SM_ROWS, WRONG_RESULTS };
