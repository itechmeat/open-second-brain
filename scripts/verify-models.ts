/**
 * Runs every listed model check of `verification/` with the pinned
 * Quint and Apalache and gives each check one word: PASS, FAIL or
 * INCONCLUSIVE.
 *
 *   bun run verify:models [--root <dir>] [--only <protocol>] [--json] [--self-test]
 *
 * An invariant is expected to PASS, its negative control and its
 * witness to FAIL with a counterexample. Exit 0 means every check has
 * its expected word, 1 names every check that has another, 2 is an
 * input error found before the checker started. `--self-test` copies
 * the sample, points its invariant at the control's model and exits 0
 * only when all three checks then FAIL. The rules are in
 * `docs/verification.md`. `--only <protocol>.<number>` runs one part of
 * a list whose checks name their part.
 */

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { endRunning, runBounded } from "./verification/bounded-process.ts";
import { InputError } from "./verification/checks.ts";
import {
  APALACHE_VERSION,
  removeScratches,
  runVerification,
  verifyArguments,
  type Checker,
  type RunReport,
} from "./verification/runner.ts";

export { APALACHE_VERSION } from "./verification/runner.ts";

/** The Quint installation beside this script, used whatever the root. */
const QUINT_PACKAGE = join(import.meta.dir, "..", "node_modules", "@informalsystems", "quint");
export const QUINT_CLI = join(QUINT_PACKAGE, "dist", "src", "cli.js");

/** The installed Quint version, or `unknown`. */
export function quintVersion(): string {
  try {
    const json = JSON.parse(readFileSync(join(QUINT_PACKAGE, "package.json"), "utf8")) as {
      version?: unknown;
    };
    return typeof json.version === "string" ? json.version : "unknown";
  } catch {
    return "unknown";
  }
}

/** The real checker: `quint verify` under the running Bun, without a shell, ended with its checker server. */
export const quintChecker: Checker = (call) =>
  runBounded(process.execPath, [QUINT_CLI, ...verifyArguments(call)], call);

/** What the command line asked for. */
interface Arguments {
  readonly root: string;
  readonly only: string | null;
  readonly json: boolean;
  readonly selfTest: boolean;
}

/** Parse the arguments; an invalid one is an input error. */
export function parseArguments(argv: ReadonlyArray<string>, cwd: string): Arguments {
  let root = cwd;
  let only: string | null = null;
  let json = false;
  let selfTest = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (argument === "--json") json = true;
    else if (argument === "--self-test") selfTest = true;
    else if (argument === "--root" || argument === "--only") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new InputError(`${argument} needs a value`);
      }
      index += 1;
      if (argument === "--root") root = resolve(cwd, value);
      else if (only !== null) throw new InputError("--only is given twice");
      else only = value;
    } else throw new InputError(`unknown argument ${argument}`);
  }
  if (only !== null && selfTest) throw new InputError("--only cannot accompany --self-test");
  return { root, only, json, selfTest };
}

/** The report as text. */
export function formatReport(report: RunReport, exitCode: number): string {
  const lines = [`quint ${report.quintVersion}, apalache ${report.apalacheVersion}`];
  if (report.error !== null) lines.push(`input error: ${report.error}`);
  for (const check of report.checks) {
    lines.push(
      `${check.actual} ${check.protocol}/${check.id} (${check.kind} ${check.name}, ` +
        `max steps ${check.maxSteps}, expected ${check.expected}, ${check.durationMs} ms)`,
    );
  }
  for (const mismatch of report.mismatches) lines.push(`mismatch: ${mismatch}`);
  for (const check of report.checks) {
    if (check.evidence === null) continue;
    const { exitCode: code, stdout, stderr, trace } = check.evidence;
    lines.push(`evidence of ${check.protocol}/${check.id}: exit ${code ?? "none"}`);
    for (const [label, text] of [
      ["stdout", stdout],
      ["stderr", stderr],
      ["trace", trace],
    ] as const) {
      if (text === null || text === "") lines.push(`  ${label}: none`);
      else
        lines.push(
          `  ${label}:`,
          ...text
            .replace(/\r?\n$/, "")
            .split(/\r?\n/)
            .map((l) => `    ${l}`),
        );
    }
  }
  const verdict = report.selfTest
    ? exitCode === 0
      ? "self-test: the bad model is caught"
      : "self-test: the bad model is not proven caught"
    : exitCode === 0
      ? "every check has its expected word"
      : "a check does not have its expected word";
  if (report.error === null) lines.push(verdict);
  return `${lines.join("\n")}\n`;
}

/** Options of one run, with the real checker and environment unless replaced. */
export interface MainOptions {
  readonly cwd?: string;
  readonly checker?: Checker;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** Run the command line; returns the exit code and what it prints. */
export async function verifyModels(
  argv: ReadonlyArray<string>,
  options: MainOptions = {},
): Promise<{ exitCode: number; report: RunReport; output: string }> {
  const json = argv.includes("--json");
  let exitCode: number;
  let report: RunReport;
  try {
    const args = parseArguments(argv, options.cwd ?? process.cwd());
    ({ exitCode, report } = await runVerification({
      root: args.root,
      only: args.only,
      selfTest: args.selfTest,
      checker: options.checker ?? quintChecker,
      env: options.env ?? process.env,
      quintVersion: quintVersion(),
    }));
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    exitCode = 2;
    report = {
      quintVersion: quintVersion(),
      apalacheVersion: APALACHE_VERSION,
      selfTest: argv.includes("--self-test"),
      checks: [],
      mismatches: [],
      error: error.message,
    };
  }
  const output = json ? `${JSON.stringify(report, null, 2)}\n` : formatReport(report, exitCode);
  return { exitCode, report, output };
}

/** On a signal: end the running check, remove what the run wrote, exit with the signal's code. */
export function endOnSignals(): void {
  // A check runs in a process group of its own, which no signal to this process reaches.
  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
    ["SIGHUP", 129],
  ] as const) {
    process.on(signal, () => {
      endRunning();
      for (const left of removeScratches()) process.stderr.write(`verify-models: ${left}\n`);
      process.exit(code);
    });
  }
}

if (import.meta.main) {
  endOnSignals();
  const { exitCode, report, output } = await verifyModels(process.argv.slice(2));
  process.stdout.write(output);
  if (report.error !== null) process.stderr.write(`verify-models: ${report.error}\n`);
  process.exit(exitCode);
}
