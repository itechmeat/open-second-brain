/**
 * The seeded fault gate of the dream owner protocol: copies the tracked tree
 * once into a temporary directory, runs the conformance replay there
 * unpatched and compares its result with the checkout, then applies each
 * patch in turn and requires the replay of its row to fail at the named step
 * of the named trace, with the expected and the received line of the fact
 * the fault changes. A patch that is missing or does not apply, a fault that
 * survives and a failure of another kind fail the gate.
 *
 *   bun tests/verification/dream-owner/faults.ts
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  applyStrict,
  copyTree,
  GateError,
  squeezed,
  summaryOf,
  withoutWorkflowCommands,
} from "../rule-lifecycle/faults.ts";
import { applyHunks } from "../store-append/tree-patch.ts";
import type { DreamRow } from "./schedules.ts";

const REPO_ROOT = resolve(import.meta.dir, "..", "..", "..");
export const FAULTS_DIR = join(REPO_ROOT, "verification", "dream-owner", "faults");
const REPLAY_TEST = "tests/verification/dream-owner/replay.test.ts";
const TIMEOUT_MS = 180_000;
const REMOVE_TREE = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 } as const;

export interface Fault {
  readonly patch: string;
  /** What the patched code leaves out. */
  readonly without: string;
  readonly row: DreamRow;
  /** Where the replay reports it first, and the diff lines of the fact it changes. */
  readonly at: string;
  readonly expected: string;
  readonly received: string;
}

export const FAULTS: ReadonlyArray<Fault> = [
  {
    patch: "fold-order.patch",
    without: "the store's order in the fold",
    row: "convergence",
    at: "trace convergence-right, step 1 (write)",
    expected: '"owner": 1,',
    received: '"owner": 0,',
  },
  {
    patch: "gate-settle.patch",
    without: "the look a fresh claim waits",
    row: "gate",
    at: "trace gate-exclusive-claim-race, step 1 (gate)",
    expected: '"passed": false,',
    received: '"passed": true,',
  },
  {
    patch: "start-recheck.patch",
    without: "the second look of a pass under the lock",
    row: "gate",
    at: "trace gate-forced-before-start, step 5 (startPass)",
    expected: '"passed": false,',
    received: '"passed": true,',
  },
  {
    patch: "release-second-read.patch",
    without: "the second read of a release under the lock",
    row: "handover",
    at: "trace handover-forced-between-reads, step 4 (release)",
    expected: '"handedOver": false,',
    received: '"handedOver": true,',
  },
  {
    patch: "wait-coverage.patch",
    without: "the wait for the coverage a release names",
    row: "handover",
    at: "trace handover-witness, step 5 (runWindow)",
    expected: '"waits": true,',
    received: '"waits": false,',
  },
  {
    patch: "wait-admission.patch",
    without: "the wait for the admission of that coverage",
    row: "handover",
    at: "trace handover-coverage-only, step 7 (runWindow)",
    expected: '"waits": true,',
    received: '"waits": false,',
  },
  {
    patch: "wait-offset.patch",
    without: "the wait for the shards that admission names",
    row: "handover",
    at: "trace handover-right, step 6 (runWindow)",
    expected: '"waits": true,',
    received: '"waits": false,',
  },
  {
    patch: "fold-superseded.patch",
    without: "the loss of a request a later one replaces",
    row: "quiescence",
    at: "trace quiescence-split, step 2 (deliver)",
    expected: '"1": "lost",',
    received: '"1": "granted",',
  },
  {
    patch: "release-unread.patch",
    without: "the refusal to name a window that could not be read",
    row: "handover",
    at: "trace handover-unread-coverage, step 3 (release)",
    expected: '"handedOver": false,',
    received: '"handedOver": true,',
  },
];

/** Why the output is not the wrong result the fault names, or null when it is. */
export function wrongResultMismatch(output: string, fault: Fault): string | null {
  const text = squeezed(withoutWorkflowCommands(output));
  const wanted = [
    `error: ${fault.at}`,
    `- ${squeezed(fault.expected)}`,
    `+ ${squeezed(fault.received)}`,
    `(fail) dream owner conformance replay > replay ${fault.row}`,
  ];
  const missing = wanted.filter((fragment) => !text.includes(fragment));
  if (missing.length > 0) return `missing ${missing.map((m) => JSON.stringify(m)).join(", ")}`;
  return text.split("error: ").length > 2 ? "more than one error" : null;
}

function replay(cwd: string, row?: DreamRow): { readonly status: number; readonly output: string } {
  const only = row === undefined ? [] : ["-t", `replay ${row}`];
  const run = spawnSync(process.execPath, ["test", REPLAY_TEST, ...only], {
    cwd,
    encoding: "utf8",
    timeout: TIMEOUT_MS,
  });
  if (run.error !== undefined || run.signal !== null) {
    const why = run.error?.message ?? `signal ${String(run.signal)}`;
    throw new GateError(`bun test did not finish (${why}): ${run.stderr ?? ""}`);
  }
  return { status: run.status ?? 1, output: `${run.stdout}\n${run.stderr}` };
}

/** Run the replay of `fault.row` in `root` with the fault in place, and take the fault out again. */
function replayFaulty(root: string, fault: Fault): ReturnType<typeof replay> {
  const path = join(FAULTS_DIR, fault.patch);
  if (!existsSync(path)) throw new GateError(`the seeded fault is missing: ${fault.patch}`);
  const originals = new Map<string, string>();
  try {
    for (const file of applyStrict(readFileSync(path, "utf8"), fault.patch)) {
      const target = join(root, ...file.path.split("/"));
      if (!existsSync(target)) throw new GateError(`${fault.patch}: no ${file.path} in the copy`);
      const original = readFileSync(target, "utf8");
      const patched = applyHunks(original, file);
      if (patched === original) throw new GateError(`${fault.patch} changes nothing`);
      originals.set(target, original);
      writeFileSync(target, patched);
    }
    return replay(root, fault.row);
  } finally {
    for (const [target, original] of originals) writeFileSync(target, original);
  }
}

function main(): void {
  const patches = readdirSync(FAULTS_DIR).toSorted().join(", ");
  const named = FAULTS.map((fault) => fault.patch)
    .toSorted()
    .join(", ");
  if (patches !== named) throw new GateError(`the patches are ${patches}, the gate names ${named}`);
  const root = mkdtempSync(join(tmpdir(), "o2b-dream-owner-faults-"));
  try {
    copyTree(root);
    const summaries = [REPO_ROOT, root].map((cwd) => {
      const { status, output } = replay(cwd);
      if (status !== 0) throw new GateError(`the replay fails unpatched:\n${output.slice(-4000)}`);
      return summaryOf(output);
    });
    if (summaries[0] !== summaries[1]) {
      throw new GateError(`the copy reports ${summaries[1]}, the checkout ${summaries[0]}`);
    }
    console.log(`the unpatched copy agrees with the checkout: ${summaries[0]}`);
    for (const fault of FAULTS) {
      const { status, output } = replayFaulty(root, fault);
      if (status === 0) throw new GateError(`the fault survived: ${fault.patch}`);
      const mismatch = wrongResultMismatch(output, fault);
      if (mismatch !== null) {
        throw new GateError(
          `${fault.patch} did not report its wrong result (${mismatch}):\n${output.slice(-3000)}`,
        );
      }
      console.log(`fault caught: without ${fault.without}, ${fault.at} fails`);
    }
    console.log(`fault gate: ${FAULTS.length} seeded faults caught`);
  } finally {
    rmSync(join(root, "node_modules"), { force: true });
    rmSync(root, REMOVE_TREE);
  }
}

if (import.meta.main) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
