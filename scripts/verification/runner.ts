/**
 * Running the listed checks with the pinned checker, the verdict of a
 * run and the self-test (design Decisions 4 and 5).
 */

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  CHECKS_FILE,
  InputError,
  partOf,
  readProtocol,
  selectionOf,
  selectProtocols,
  VERIFICATION_DIR,
  type Check,
  type CheckKind,
  type Protocol,
} from "./checks.ts";
import { wordOf, type CheckerOutcome, type Word } from "./verdict.ts";

/** The Apalache version every check asks Quint for. */
export const APALACHE_VERSION = "0.62.4";

/**
 * How long one check may run, the same for every check. A check that
 * reaches it is stopped with every process it started, ends
 * `INCONCLUSIVE` and fails the run by name; it is never run again. Raising it is a contract change under rule 7 of
 * `docs/verification.md`, and the budget of rule 13 has to hold with it.
 */
export const CHECK_TIMEOUT_MS = 360_000;

/** The protocol the self-test copies. */
export const SAMPLE_PROTOCOL = "sample";

/** What the self-test changes in its copy: the invariant takes the control's model. */
export const SELF_TEST_REDIRECT = {
  id: "one-holder",
  file: "controls.qnt",
  main: "unguardedClaim",
} as const;

/** One call of the checker: `quint verify` with these values, in `cwd`. */
export interface CheckerCall {
  readonly file: string;
  readonly main: string;
  readonly name: string;
  readonly maxSteps: number;
  readonly itfPath: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
}

/** Runs one check; never throws for anything the checker does. */
export type Checker = (call: CheckerCall) => Promise<CheckerOutcome>;

export const EXPECTED: Readonly<Record<CheckKind, Word>> = {
  invariant: "PASS",
  control: "FAIL",
  witness: "FAIL",
};

/**
 * What the checker left behind for a check without its expected word,
 * kept before the scratch directory is removed: its exit code, both
 * streams and the text of the counterexample trace (`null` when it wrote
 * none), so the report alone lets a contributor read the counterexample.
 */
export interface CheckEvidence {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly trace: string | null;
}

export interface CheckResult {
  readonly protocol: string;
  readonly id: string;
  readonly kind: CheckKind;
  readonly name: string;
  readonly maxSteps: number;
  readonly actual: Word;
  readonly expected: Word;
  readonly durationMs: number;
  /** The limit in milliseconds the check was stopped at, or `null` when it ended by itself. */
  readonly stoppedAtMs: number | null;
  /** Set only when `actual` is not `expected`. */
  readonly evidence: CheckEvidence | null;
}

export interface RunReport {
  readonly quintVersion: string;
  readonly apalacheVersion: string;
  readonly selfTest: boolean;
  readonly checks: ReadonlyArray<CheckResult>;
  readonly mismatches: ReadonlyArray<string>;
  readonly error: string | null;
}

/** The environment of a checker call: colour off, the Apalache version exported. */
export function checkerEnv(
  base: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined && key !== "FORCE_COLOR") env[key] = value;
  }
  env["NO_COLOR"] = "1";
  env["APALACHE_VERSION"] = APALACHE_VERSION;
  return env;
}

/** The arguments of `quint verify` for one check. */
export function verifyArguments(call: CheckerCall): string[] {
  return [
    "verify",
    call.file,
    "--main",
    call.main,
    "--invariant",
    call.name,
    "--max-steps",
    String(call.maxSteps),
    "--apalache-version",
    APALACHE_VERSION,
    "--out-itf",
    call.itfPath,
  ];
}

/** The scratch directories of the runs in progress. */
const scratches = new Set<string>();

function makeScratch(prefix: string): string {
  const scratch = mkdtempSync(join(tmpdir(), prefix));
  scratches.add(scratch);
  return scratch;
}

function removeScratch(scratch: string): void {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  scratches.delete(scratch);
}

/**
 * Remove what every run in progress wrote, for a caller that is itself being
 * stopped; answers what could not be removed and why, one line each.
 */
export function removeScratches(): string[] {
  const left: string[] = [];
  for (const scratch of scratches) {
    try {
      removeScratch(scratch);
    } catch (error) {
      left.push(`${scratch} could not be removed: ${(error as Error).message}`);
    }
  }
  return left;
}

/** Run every check of the protocols once, in list order. */
export async function runChecks(
  protocols: ReadonlyArray<Protocol>,
  checker: Checker,
  env: Readonly<Record<string, string>>,
  timeoutMs: number = CHECK_TIMEOUT_MS,
): Promise<CheckResult[]> {
  const scratch = makeScratch("o2b-verify-");
  const results: CheckResult[] = [];
  try {
    let index = 0;
    for (const protocol of protocols) {
      for (const check of protocol.checks) {
        index += 1;
        const cwd = join(scratch, `run-${index}`);
        const itfPath = join(scratch, `check-${index}.itf.json`);
        if (existsSync(itfPath)) throw new Error(`${itfPath} exists before its check`);
        mkdirSync(cwd);
        // The checker's launcher makes the JVM's `java.io.tmpdir` in here and leaves it there.
        const temp = join(scratch, `tmp-${index}`);
        mkdirSync(temp);
        const started = performance.now();
        let outcome: CheckerOutcome;
        try {
          // oxlint-disable-next-line no-await-in-loop -- checks run one at a time, in list order.
          outcome = await checker({
            file: join(protocol.dir, ...check.file.split("/")),
            main: check.main,
            name: check.name,
            maxSteps: check.maxSteps,
            itfPath,
            cwd,
            env: { ...env, TMPDIR: temp, TMP: temp, TEMP: temp },
            timeoutMs,
          });
        } catch (error) {
          outcome = { exitCode: null, stdout: "", stderr: (error as Error).message };
        }
        const actual = wordOf(outcome, check.name, itfPath);
        const evidence = actual === EXPECTED[check.kind] ? null : evidenceOf(outcome, itfPath);
        const stoppedAtMs = outcome.timedOut === true ? timeoutMs : null;
        results.push(resultOf(check, actual, started, stoppedAtMs, evidence));
      }
    }
  } finally {
    removeScratch(scratch);
  }
  return results;
}

/** The evidence of one check, read while its trace still exists. */
function evidenceOf(outcome: CheckerOutcome, itfPath: string): CheckEvidence {
  let trace: string | null = null;
  try {
    trace = readFileSync(itfPath, "utf8");
  } catch {
    trace = null;
  }
  return { exitCode: outcome.exitCode, stdout: outcome.stdout, stderr: outcome.stderr, trace };
}

function resultOf(
  check: Check,
  actual: Word,
  started: number,
  stoppedAtMs: number | null,
  evidence: CheckEvidence | null,
): CheckResult {
  return {
    protocol: check.protocol,
    id: check.id,
    kind: check.kind,
    name: check.name,
    maxSteps: check.maxSteps,
    actual,
    expected: EXPECTED[check.kind],
    durationMs: Math.round(performance.now() - started),
    stoppedAtMs,
    evidence,
  };
}

/** Every check whose word is not the expected one. */
export function mismatchesOf(results: ReadonlyArray<CheckResult>): string[] {
  return results
    .filter((result) => result.actual !== result.expected)
    .map(
      (result) =>
        `${result.protocol}/${result.id}: expected ${result.expected}, got ${result.actual}` +
        (result.stoppedAtMs === null ? "" : ` (stopped at its limit of ${result.stoppedAtMs} ms)`),
    );
}

/** Copy the sample into a temporary root and point the invariant at the control's model. */
export function prepareSelfTest(root: string, scratch: string): Protocol {
  const source = join(root, VERIFICATION_DIR, SAMPLE_PROTOCOL);
  const target = join(scratch, VERIFICATION_DIR, SAMPLE_PROTOCOL);
  cpSync(source, target, { recursive: true });
  const listPath = join(target, CHECKS_FILE);
  const list = JSON.parse(readFileSync(listPath, "utf8")) as {
    checks: Array<Record<string, unknown>>;
  };
  const entry = list.checks.find((check) => check["id"] === SELF_TEST_REDIRECT.id);
  if (entry === undefined) throw new InputError(`the sample has no check ${SELF_TEST_REDIRECT.id}`);
  entry["file"] = SELF_TEST_REDIRECT.file;
  entry["main"] = SELF_TEST_REDIRECT.main;
  writeFileSync(listPath, `${JSON.stringify(list, null, 2)}\n`);
  return readProtocol(scratch, SAMPLE_PROTOCOL);
}

/** Whether a self-test run proved that the job can fail. */
export function selfTestPassed(results: ReadonlyArray<CheckResult>): boolean {
  return (
    results.length === 3 &&
    results.every((result) => result.actual === "FAIL") &&
    mismatchesOf(results).length > 0
  );
}

/** The arguments of one run of the runner. */
export interface RunnerOptions {
  readonly root: string;
  readonly only: string | null;
  readonly selfTest: boolean;
  readonly checker: Checker;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly quintVersion: string;
  /** The limit of one check; {@link CHECK_TIMEOUT_MS} when not given, as in every run of the command. */
  readonly timeoutMs?: number;
}

/** Validate the selection, run it and give the exit code with the report. */
export async function runVerification(
  options: RunnerOptions,
): Promise<{ exitCode: number; report: RunReport }> {
  const base = {
    quintVersion: options.quintVersion,
    apalacheVersion: APALACHE_VERSION,
    selfTest: options.selfTest,
  };
  const env = checkerEnv(options.env);
  if (options.selfTest) {
    const scratch = makeScratch("o2b-verify-self-test-");
    try {
      readProtocol(options.root, selectProtocols(options.root, SAMPLE_PROTOCOL)[0]!);
      const protocol = prepareSelfTest(options.root, scratch);
      const checks = await runChecks([protocol], options.checker, env, options.timeoutMs);
      const mismatches = mismatchesOf(checks);
      const passed = selfTestPassed(checks);
      return { exitCode: passed ? 0 : 1, report: { ...base, checks, mismatches, error: null } };
    } finally {
      removeScratch(scratch);
    }
  }
  const { name: only, part } =
    options.only === null ? { name: null, part: null } : selectionOf(options.root, options.only);
  const protocols = selectProtocols(options.root, only).map((name) =>
    partOf(readProtocol(options.root, name), part),
  );
  const checks = await runChecks(protocols, options.checker, env, options.timeoutMs);
  const mismatches = mismatchesOf(checks);
  return {
    exitCode: mismatches.length === 0 ? 0 : 1,
    report: { ...base, checks, mismatches, error: null },
  };
}
