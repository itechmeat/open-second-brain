/**
 * The CI job `verification` runs the trace rederivation of the pulse model
 * as its own blocking step after the model checks and their self-test
 * (task 5.1), and keeps the steps it had: the model checks over every
 * protocol, the report upload even on failure and the self-test.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const WORKFLOW = join(import.meta.dir, "..", "..", "..", ".github", "workflows", "ci.yml");
const JOB = "verification";
const TRACE_STEP = "Trace rederivation";
const TRACE_COMMAND = "bun tests/verification/pulse/traces.ts --check";
/** The steps the job keeps, in this order, with the trace step last. */
const ORDERED_STEPS = [
  "Model checks",
  "Upload the model check report",
  "Self-test of the model checks",
  TRACE_STEP,
] as const;

/** The text of each step of the job, by its name. */
function stepsOf(workflow: string): Map<string, string> {
  const job = workflow.split(/\n {2}(?=[a-z-]+:\n)/).find((block) => block.startsWith(`${JOB}:`));
  const steps = new Map<string, string>();
  if (job === undefined) return steps;
  for (const block of job.split(/\n(?= {6}- )/).slice(1)) {
    const name = /^ {6}- name: (.+)$/m.exec(block)?.[1]?.trim();
    if (name !== undefined) steps.set(name, block);
  }
  return steps;
}

/** Everything that keeps the trace step from blocking the job, or the other steps from staying. */
function jobProblems(workflow: string): string[] {
  const steps = stepsOf(workflow);
  const problems: string[] = [];
  const trace = steps.get(TRACE_STEP);
  if (trace === undefined) problems.push(`no step ${TRACE_STEP}`);
  else {
    if (!new RegExp(`^ {8}run: ${TRACE_COMMAND}$`, "m").test(trace)) {
      problems.push(`${TRACE_STEP} does not run ${TRACE_COMMAND}`);
    }
    if (/continue-on-error:\s*true/.test(trace))
      problems.push(`${TRACE_STEP} does not block the job`);
    if (/^ {8}if:/m.test(trace)) problems.push(`${TRACE_STEP} runs under a condition of its own`);
  }
  const names = [...steps.keys()].filter((n) =>
    (ORDERED_STEPS as ReadonlyArray<string>).includes(n),
  );
  if (names.join("|") !== ORDERED_STEPS.join("|"))
    problems.push(`steps in the order ${names.join(", ")}`);
  if (!/bun run verify:models --json/.test(steps.get("Model checks") ?? "")) {
    problems.push("the model checks do not run every protocol");
  }
  if (!/if: always\(\)/.test(steps.get("Upload the model check report") ?? "")) {
    problems.push("the report is not uploaded on failure");
  }
  return problems;
}

describe("the verification job", () => {
  const workflow = readFileSync(WORKFLOW, "utf8");

  test("runs the trace rederivation as a blocking step after the model checks and the self-test", () => {
    expect(jobProblems(workflow)).toEqual([]);
  });

  test("a missing and a nonblocking trace step fail the same assertion", () => {
    const step = `      - name: ${TRACE_STEP}\n        run: ${TRACE_COMMAND}\n`;
    expect(workflow).toContain(step);
    const missing = workflow.replace(step, "");
    const nonblocking = workflow.replace(step, `${step}        continue-on-error: true\n`);
    for (const changed of [missing, nonblocking]) {
      expect(changed).not.toBe(workflow);
      expect(jobProblems(changed)).not.toEqual([]);
    }
  });
});
