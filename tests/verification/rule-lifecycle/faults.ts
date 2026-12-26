/**
 * The seeded fault gate of the rule lifecycle protocol: copies the tracked
 * tree once into a temporary directory, links node_modules, runs the named
 * conformance tests there unpatched and compares their results with the
 * checkout, then applies each patch in turn and requires its named test to
 * fail with the named wrong result: the assertion diff of the trace the
 * fault breaks, with the expected and the received line of the field it
 * changes. A patch that does not apply, a fault that survives and a
 * failure of another kind (a thrown error, another field) fail the gate.
 *
 *   bun tests/verification/rule-lifecycle/faults.ts
 */
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { applyHunks, parseUnifiedDiff, type FilePatch } from "../store-append/tree-patch.ts";

const REPO_ROOT = resolve(import.meta.dir, "..", "..", "..");
const FAULTS_DIR = join(REPO_ROOT, "verification", "rule-lifecycle", "faults");
const REPLAY_TEST = "tests/verification/rule-lifecycle/replay.test.ts";
const TIMEOUT_MS = 180_000;
const REMOVE_TREE = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 } as const;

export interface Fault {
  readonly patch: string;
  readonly row: string;
  readonly test: string;
  /** The trace the fault breaks first and the diff lines of the field it changes. */
  readonly wrongResult: {
    readonly trace: string;
    readonly expected: string;
    readonly received: string;
  };
}

const ASSERTION_DIFF = "error: expect(received).toEqual(expected)";
/** CI turns each failure into a workflow command that repeats it; only the test output counts. */
const WORKFLOW_COMMAND_PREFIX = "::";

/** The eleven patches and the row each breaks. */
export const FAULTS: ReadonlyArray<Fault> = [
  {
    patch: "retireKeeps.patch",
    row: "retireKeeps",
    test: "replay retireKeeps",
    wrongResult: {
      trace: "retireKeeps-left",
      expected: '"exists": true,',
      received: '"exists": false,',
    },
  },
  {
    patch: "retiredStays.patch",
    row: "retiredStays",
    test: "replay retiredStays",
    wrongResult: {
      trace: "retiredStays-merge-after",
      expected: '"mergeResult": "keep-not-found",',
      received: '"mergeResult": "confirmed",',
    },
  },
  {
    patch: "stateAsOne-return.patch",
    row: "stateAsOne",
    test: "replay stateAsOne",
    wrongResult: {
      trace: "stateAsOne-return-deadline",
      expected: '"status": "confirmed",',
      received: '"status": "retired",',
    },
  },
  {
    patch: "ownerWins.patch",
    row: "ownerWins",
    test: "replay ownerWins",
    wrongResult: {
      trace: "ownerWins-create-new",
      expected: '"statusAuth": "agent",',
      received: '"statusAuth": "human",',
    },
  },
  {
    patch: "stateAsOne-deadline.patch",
    row: "stateAsOne",
    test: "replay stateAsOne",
    wrongResult: {
      trace: "stateAsOne-deadline",
      expected: '"deadlineWinner": "D",',
      received: '"deadlineWinner": "T2",',
    },
  },
  {
    patch: "mergeOnce.patch",
    row: "mergeOnce",
    test: "replay mergeOnce",
    wrongResult: {
      trace: "mergeOnce-other-between",
      expected: '"cB1": 0,',
      received: '"cB1": 1,',
    },
  },
  {
    patch: "chainTip.patch",
    row: "chainTip",
    test: "replay chainTip",
    wrongResult: {
      trace: "chainTip-cycle",
      expected: '"resolvedAll": false,',
      received: '"resolvedAll": true,',
    },
  },
  {
    patch: "stateOnly-order.patch",
    row: "stateOnly",
    test: "replay stateOnly",
    wrongResult: {
      trace: "stateOnly-right",
      expected: '"statusWinnerKind": "content",',
      received: '"statusWinnerKind": "state",',
    },
  },
  {
    patch: "stateOnly-flag.patch",
    row: "stateOnly",
    test: "replay stateOnly",
    wrongResult: {
      trace: "stateOnly-crash",
      expected: '"statusWinnerKind": "state",',
      received: '"statusWinnerKind": "content",',
    },
  },
  {
    patch: "strikeGate.patch",
    row: "strikeGate",
    test: "replay strikeGate",
    wrongResult: {
      trace: "strikeGate-boundary-plus15",
      expected: '"outcome": "accepted",',
      received: '"outcome": "refused",',
    },
  },
  {
    patch: "restoreMatches.patch",
    row: "restoreMatches",
    test: "replay restoreMatches",
    wrongResult: {
      trace: "restoreMatches-retired-again",
      expected: '"result": "refused",',
      received: '"result": "accepted",',
    },
  },
];

export class GateError extends Error {}

/** The tracked and unignored files of the checkout in `root`, beside a link to its packages. */
export function copyTree(root: string): void {
  const listed = spawnSync("git", ["ls-files", "-z", "-co", "--exclude-standard"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (listed.status !== 0) throw new GateError(`git ls-files failed: ${listed.stderr}`);
  for (const rel of listed.stdout.split("\u0000").filter((entry) => entry !== "")) {
    if (rel.startsWith(".git/") || rel.startsWith("node_modules/")) continue;
    const from = join(REPO_ROOT, ...rel.split("/"));
    if (!existsSync(from)) continue;
    const to = join(root, ...rel.split("/"));
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  }
  symlinkSync(join(REPO_ROOT, "node_modules"), join(root, "node_modules"), "junction");
}

function bunTest(
  cwd: string,
  extra: ReadonlyArray<string>,
): {
  readonly status: number;
  readonly output: string;
} {
  const env = { ...process.env, TMPDIR: tmpdir(), TEMP: tmpdir(), TMP: tmpdir() };
  // Bun shortens the test output when one of these is set, and the gate reads all of it.
  for (const name of ["CLAUDECODE", "REPL_ID", "AGENT"]) Reflect.deleteProperty(env, name);
  const run = spawnSync(process.execPath, ["test", REPLAY_TEST, "--timeout", "120000", ...extra], {
    cwd,
    encoding: "utf8",
    timeout: TIMEOUT_MS,
    env,
  });
  if (run.error !== undefined || run.signal !== null) {
    throw new GateError(
      `bun test did not finish (${run.error?.message ?? `signal ${String(run.signal)}`}): ${run.stderr ?? ""}`,
    );
  }
  return { status: run.status ?? 1, output: `${run.stdout ?? ""}\n${run.stderr ?? ""}` };
}

export function summaryOf(output: string): string {
  const match = /(\d+) pass\s*\n\s*(\d+) fail/.exec(output);
  if (match === null) throw new GateError(`no test summary in output:\n${output.slice(-2000)}`);
  return `${match[1]} pass, ${match[2]} fail`;
}

/** Whitespace runs as one space, so a diff line matches whatever its indent. */
export function squeezed(text: string): string {
  return text.replace(/\s+/g, " ");
}

/** The test runner output without the workflow command lines a CI runner adds. */
export function withoutWorkflowCommands(output: string): string {
  return output
    .split("\n")
    .filter((line) => !line.startsWith(WORKFLOW_COMMAND_PREFIX))
    .join("\n");
}

/** Why the output is not the named wrong result of the fault, or null when it is. */
export function wrongResultMismatch(output: string, fault: Fault): string | null {
  const text = squeezed(withoutWorkflowCommands(output));
  const { trace, expected, received } = fault.wrongResult;
  const wanted = [
    ASSERTION_DIFF,
    `"trace": "${trace}"`,
    `- ${squeezed(expected)}`,
    `+ ${squeezed(received)}`,
    `(fail) rule lifecycle conformance replay > ${fault.test}`,
  ];
  const missing = wanted.filter((fragment) => !text.includes(fragment));
  if (missing.length > 0) return `missing ${missing.map((m) => JSON.stringify(m)).join(", ")}`;
  const assertionDiffs = text.split(ASSERTION_DIFF).length - 1;
  if (assertionDiffs > 1) return "more than one failed assertion";
  return null;
}

export function applyStrict(text: string, path: string): ReadonlyArray<FilePatch> {
  const files = parseUnifiedDiff(text);
  for (const file of files) {
    if (!file.path.startsWith("src/")) {
      throw new GateError(`${path}: a fault patch may change a source file only, not ${file.path}`);
    }
  }
  return files;
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "o2b-rule-lifecycle-faults-"));
  try {
    copyTree(root);
    const checkout = bunTest(REPO_ROOT, []);
    if (checkout.status !== 0) {
      throw new GateError(`the checkout's replay test fails:\n${checkout.output.slice(-4000)}`);
    }
    const checkoutSummary = summaryOf(checkout.output);
    const clean = bunTest(root, []);
    if (clean.status !== 0) {
      throw new GateError(`the unpatched copy's replay test fails:\n${clean.output.slice(-4000)}`);
    }
    const cleanSummary = summaryOf(clean.output);
    if (cleanSummary !== checkoutSummary) {
      throw new GateError(
        `the unpatched copy reports ${cleanSummary}, the checkout ${checkoutSummary}`,
      );
    }
    console.log(`unpatched copy agrees with the checkout: ${cleanSummary}`);

    for (const fault of FAULTS) {
      const patchPath = join(FAULTS_DIR, fault.patch);
      if (!existsSync(patchPath))
        throw new GateError(`the seeded fault is missing: ${fault.patch}`);
      const text = readFileSync(patchPath, "utf8");
      const parsed = applyStrict(text, fault.patch);
      const backups = new Map<string, string>();
      try {
        for (const file of parsed) {
          const target = join(root, ...file.path.split("/"));
          if (!existsSync(target)) {
            throw new GateError(`${fault.patch}: the copy holds no ${file.path}`);
          }
          const original = readFileSync(target, "utf8");
          backups.set(file.path, original);
          const patched = applyHunks(original, file);
          if (patched === original) {
            throw new GateError(`${fault.patch}: the patch changes nothing in ${file.path}`);
          }
          writeFileSync(target, patched);
        }
        const result = bunTest(root, ["-t", fault.test]);
        if (result.status === 0) {
          throw new GateError(`the fault of ${fault.row} survived: ${fault.patch}`);
        }
        const mismatch = wrongResultMismatch(result.output, fault);
        if (mismatch !== null) {
          throw new GateError(
            `${fault.patch} did not report its named wrong result (${mismatch}):\n${result.output.slice(-3000)}`,
          );
        }
        console.log(`fault caught: ${fault.patch} makes ${fault.test} report its wrong result`);
      } finally {
        for (const [path, original] of backups) {
          writeFileSync(join(root, ...path.split("/")), original);
        }
      }
    }
    console.log(`fault gate: ${FAULTS.length} seeded faults caught`);
  } finally {
    const link = join(root, "node_modules");
    rmSync(link, { force: true });
    rmSync(root, REMOVE_TREE);
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
