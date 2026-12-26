/**
 * The seeded faults of the capture outbox model: each patch under
 * `verification/capture-outbox/faults/` takes one guard out of the outbox or of
 * the look into the lifecycle log, and its name begins with the invariant it
 * breaks. A proof stages the closure of the property in a disposable copy,
 * applies the patch with the strict applier and runs the invariant's generated
 * property there: the clean copy passes, the patched copy reports the
 * invariant's named wrong result.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { runBounded } from "../../../scripts/verification/bounded-process.ts";
import { withPatchedTree } from "../store-migration/tree-patch.ts";
import { type Invariant } from "./properties.ts";
import { PROTOCOL_DIR } from "./traces.ts";

export const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
export const FAULTS_DIR = join(PROTOCOL_DIR, "faults");
const CHILD = "tests/verification/capture-outbox/fault-child.ts";
export const ENTRIES = [
  CHILD,
  "tests/verification/capture-outbox/worker.ts",
  "tests/verification/capture-outbox/replay.ts",
];
/** What a new store copies beside its files. */
export const RESOURCES = ["src/core/store/FORMAT.md"];
/** The limit of one run of a property in a copy; the longest took 20 seconds on a loaded machine. */
export const FAULT_CHILD_TIMEOUT_MS = 240_000;

export interface ChildReport {
  readonly ok: boolean;
  readonly message?: string;
  readonly wrongResult?: string | null;
  readonly counters?: Record<string, number>;
}

/** The property's child with every process it starts, ended together at the limit. */
async function runChild(root: string, invariant: Invariant): Promise<ChildReport> {
  const run = await runBounded(process.execPath, ["run", CHILD, invariant], {
    cwd: root,
    env: process.env as Record<string, string>,
    timeoutMs: FAULT_CHILD_TIMEOUT_MS,
  });
  const line = run.stdout.trim().split("\n").at(-1) ?? "";
  if (run.timedOut || run.exitCode !== 0 || line === "") {
    const how = run.timedOut ? "reached its limit" : `exit ${String(run.exitCode)}`;
    throw new Error(`the fault child for ${invariant} did not finish (${how}): ${run.stderr}`);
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

/** The names of the patches that break `invariant`: `<invariant>` and `<invariant>-<guard>`. */
export function faultsOf(invariant: Invariant): string[] {
  return readdirSync(FAULTS_DIR)
    .map((file) => file.replace(/\.patch$/, ""))
    .filter((name) => name.split("-")[0] === invariant)
    .toSorted();
}

export function patchOf(name: string): string {
  return readFileSync(join(FAULTS_DIR, `${name}.patch`), "utf8");
}
