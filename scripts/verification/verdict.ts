/**
 * The result word of one check from what the checker left behind
 * (design Decision 4). Exit status alone never establishes a
 * violation: the word needs the recorded markers, the violated
 * definition and a trace with at least one state.
 */

import { readFileSync } from "node:fs";

/** The three result words. */
export type Word = "PASS" | "FAIL" | "INCONCLUSIVE";

/** What one run of the checker produced. */
export interface CheckerOutcome {
  /** The exit code of a normal exit, or `null` after a signal, a timeout or a failed start. */
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  /** Whether the run was stopped at its limit. */
  readonly timedOut?: boolean;
}

export const SUCCESS_MARKER = "[ok] No violation found";
export const VIOLATION_MARKER = "[violation] Found an issue";

// oxlint-disable-next-line no-control-regex -- ANSI CSI escapes start with ESC.
const CSI = /\u001b\[[0-?]*[ -/]*[@-~]/g;

/** The lines of both streams with ANSI CSI escapes removed, LF or CRLF. */
export function outputLines(outcome: CheckerOutcome): string[] {
  return [outcome.stdout, outcome.stderr]
    .flatMap((text) => text.replace(CSI, "").split(/\r?\n/))
    .map((line) => line.replace(/\r$/, ""));
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whether some line ends in the checked name at an identifier boundary. */
export function namesDefinition(lines: ReadonlyArray<string>, name: string): boolean {
  const pattern = new RegExp(`(?:^|[^A-Za-z0-9_])${escapeRegExp(name)}$`);
  return lines.some((line) => pattern.test(line.trimEnd()));
}

/** Whether the trace file holds a JSON object with a nonempty `states` array. */
export function hasTrace(itfPath: string): boolean {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(itfPath, "utf8"));
  } catch {
    return false;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const states = (value as Record<string, unknown>)["states"];
  return Array.isArray(states) && states.length >= 1;
}

/** The word of one check. */
export function wordOf(outcome: CheckerOutcome, name: string, itfPath: string): Word {
  if (outcome.exitCode === null) return "INCONCLUSIVE";
  const lines = outputLines(outcome);
  const success = lines.some((line) => line.includes(SUCCESS_MARKER));
  const violation = lines.some((line) => line.includes(VIOLATION_MARKER));
  if (success === violation) return "INCONCLUSIVE";
  if (success) return outcome.exitCode === 0 ? "PASS" : "INCONCLUSIVE";
  if (outcome.exitCode === 0) return "INCONCLUSIVE";
  return namesDefinition(lines, name) && hasTrace(itfPath) ? "FAIL" : "INCONCLUSIVE";
}
