/**
 * The verification jobs of the workflow (relocation-rules Decision 9):
 * `verification-plan` lists the protocol folders at run time,
 * `verification-protocol` checks each in its own matrix leg with a
 * report named per leg, `verify-self-test` runs the self-test, and
 * `verification` is the aggregate that runs on `always()` and
 * succeeds only when the listing, every protocol leg and the
 * self-test leg succeeded. Each leg keeps the pinned versions, the
 * Apalache cache and the timeout of the single job it replaces.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const WORKFLOW = join(REPO_ROOT, ".github", "workflows", "ci.yml");
const VERIFICATION_DIR = join(REPO_ROOT, "verification");
const TESTS_DIR = join(REPO_ROOT, "tests", "verification");
const TRACES_SCRIPT = "traces.ts";
const CHECK_ARGUMENT = "--check";

const AGGREGATE = "verification";
const PLAN = "verification-plan";
const PROTOCOL = "verification-protocol";
const SELF_TEST = "verify-self-test";

const MODEL_STEP = "Model checks";
const UPLOAD_STEP = "Upload the model check report";
const TRACE_STEP = "Trace rederivation";
/** The steps of a protocol leg that keep this order. */
const ORDERED_STEPS = [MODEL_STEP, UPLOAD_STEP, TRACE_STEP] as const;

/** Each leg the aggregate needs, with the variable that carries its result. */
const RESULT_VARIABLES: ReadonlyArray<readonly [string, string]> = [
  [PLAN, "PLAN_RESULT"],
  [PROTOCOL, "PROTOCOL_RESULT"],
  [SELF_TEST, "SELF_TEST_RESULT"],
];

/** The text of each top-level job of the workflow, by its id. */
function jobsOf(workflow: string): Map<string, string> {
  const jobs = new Map<string, string>();
  const blocks = workflow.split(/\n {2}(?=[a-z][a-z-]*:\n)/);
  for (const block of blocks) {
    const match = /^([a-z][a-z-]*):\n/.exec(block);
    if (match !== null) jobs.set(match[1]!, block);
  }
  return jobs;
}

/** The step names of one job block, in order. */
function stepNames(job: string): string[] {
  return [...job.matchAll(/^ {6}- name: (.+)$/gm)].map((match) => match[1]!.trim());
}

/** The text of each step of one job block, by its name. */
function stepsOf(job: string): Map<string, string> {
  const steps = new Map<string, string>();
  for (const block of job.split(/\n(?= {6}- )/).slice(1)) {
    const name = /^ {6}- name: (.+)$/m.exec(block)?.[1]?.trim();
    if (name !== undefined) steps.set(name, block);
  }
  return steps;
}

/** Everything that keeps the workflow from the shape of Decision 9. */
function legProblems(workflow: string): string[] {
  const problems: string[] = [];
  const jobs = jobsOf(workflow);
  for (const id of [PLAN, PROTOCOL, SELF_TEST, AGGREGATE]) {
    if (!jobs.has(id)) problems.push(`no job ${id}`);
  }
  const plan = jobs.get(PLAN) ?? "";
  if (!plan.includes("outputs:") || !plan.includes("steps.list.outputs.protocols")) {
    problems.push(`${PLAN} does not publish the protocol list`);
  }
  if (!plan.includes("verification/*/checks.json")) {
    problems.push(`${PLAN} does not list the folders that hold a checks.json`);
  }
  if (!plan.includes("exit 1")) {
    problems.push(`${PLAN} does not fail on an empty list`);
  }
  const protocol = jobs.get(PROTOCOL) ?? "";
  if (!/^ {4}needs: verification-plan$/m.test(protocol)) {
    problems.push(`${PROTOCOL} does not need the plan`);
  }
  if (!/^ {6}fail-fast: false$/m.test(protocol)) {
    problems.push(`${PROTOCOL} does not set fail-fast: false`);
  }
  if (!protocol.includes(`fromJSON(needs.verification-plan.outputs.protocols || '["pulse"]')`)) {
    problems.push(`${PROTOCOL} does not take its matrix from the plan output`);
  }
  if (!protocol.includes("name: verification-${{ matrix.protocol }}")) {
    problems.push(`${PROTOCOL} has no report name per leg`);
  }
  if (!protocol.includes("PROTOCOL: ${{ matrix.protocol }}")) {
    problems.push(`${PROTOCOL} does not pass its protocol through the environment`);
  }
  if (/\brun:[\s\S]*?--only \$\{\{ matrix\.protocol \}\}/.test(protocol)) {
    problems.push(`${PROTOCOL} interpolates the protocol into a run script`);
  }
  if (!protocol.includes('bun run verify:models --only "$PROTOCOL" --json')) {
    problems.push(`${PROTOCOL} does not run only its own protocol`);
  }
  if (!protocol.includes("name: verification-report-${{ matrix.protocol }}")) {
    problems.push(`${PROTOCOL} does not upload its report under its protocol name`);
  }
  const protocolSteps = stepsOf(protocol);
  if (!/^ {8}if: always\(\)$/m.test(protocolSteps.get(UPLOAD_STEP) ?? "")) {
    problems.push(`${PROTOCOL} does not upload its report on failure`);
  }
  if (/^ {8}if:/m.test(protocolSteps.get(TRACE_STEP) ?? "")) {
    problems.push(`${PROTOCOL} runs ${TRACE_STEP} under a condition of its own`);
  }
  if (/^ {8}continue-on-error: true$/m.test(protocol)) {
    problems.push(`${PROTOCOL} lets a step fail without failing the leg`);
  }
  const order = stepNames(protocol).filter((name) =>
    (ORDERED_STEPS as ReadonlyArray<string>).includes(name),
  );
  if (order.join("\n") !== ORDERED_STEPS.join("\n")) {
    problems.push(`${PROTOCOL} does not keep ${ORDERED_STEPS.join(", ")} in this order`);
  }
  if (!protocol.includes("traces.ts") || !protocol.includes("--check")) {
    problems.push(`${PROTOCOL} does not rederive traces when the protocol keeps them`);
  }
  const selfTest = jobs.get(SELF_TEST) ?? "";
  if (!selfTest.includes("bun run verify:models --self-test")) {
    problems.push(`${SELF_TEST} does not run the self-test`);
  }
  for (const [id, job] of [
    [PROTOCOL, protocol],
    [SELF_TEST, selfTest],
  ] as const) {
    if (!/^ {4}timeout-minutes: 30$/m.test(job)) problems.push(`${id} lost the timeout`);
    if (!job.includes("bun-version: 1.4.4")) problems.push(`${id} lost the pinned Bun`);
    if (!job.includes("-apalache-")) problems.push(`${id} lost the Apalache cache`);
    for (const step of ["Check out repository", "Set up Bun", "Cache Apalache"]) {
      if (!stepNames(job).includes(step)) problems.push(`${id} has no ${step} step`);
    }
  }
  const aggregate = jobs.get(AGGREGATE) ?? "";
  if (!new RegExp(`^ {4}if: always\\(\\)$`, "m").test(aggregate)) {
    problems.push(`${AGGREGATE} does not run on always()`);
  }
  for (const [needed, variable] of RESULT_VARIABLES) {
    if (!aggregate.includes(needed)) problems.push(`${AGGREGATE} does not need ${needed}`);
    if (
      !aggregate.includes(`${variable}: \${{ needs.${needed}.result }}`) ||
      !aggregate.includes(`test "$${variable}" = "success"`)
    ) {
      problems.push(`${AGGREGATE} does not require ${needed} to succeed`);
    }
  }
  if (
    !aggregate.includes("PROTOCOLS: ${{ needs.verification-plan.outputs.protocols }}") ||
    !aggregate.includes('test -n "$PROTOCOLS" && test "$PROTOCOLS" != "[]"')
  ) {
    problems.push(`${AGGREGATE} does not fail on an empty protocol list`);
  }
  if (/\brun:[\s\S]*\$\{\{/.test(aggregate)) {
    problems.push(`${AGGREGATE} interpolates an expression into its run script`);
  }
  return problems;
}

/**
 * The protocols of `verification/` whose kept traces the protocol leg
 * rederives: each holds a checks.json and has a traces script, which must
 * take `--check` (the leg runs it with that argument alone).
 */
function traceScriptsWithoutCheck(): string[] {
  return readdirSync(VERIFICATION_DIR)
    .filter((name) => existsSync(join(VERIFICATION_DIR, name, "checks.json")))
    .map((name) => join(TESTS_DIR, name, TRACES_SCRIPT))
    .filter((path) => existsSync(path))
    .filter((path) => !readFileSync(path, "utf8").includes(`"${CHECK_ARGUMENT}"`));
}

describe("the verification jobs", () => {
  const workflow = readFileSync(WORKFLOW, "utf8");

  test("the plan, the matrix, the self-test leg and the aggregate hold", () => {
    expect(legProblems(workflow)).toEqual([]);
  });

  test("each violation of the acceptance row fails the same assertion", () => {
    const handWritten = workflow.replace(
      "protocol: ${{ fromJSON(needs.verification-plan.outputs.protocols || '[\"pulse\"]') }}",
      "protocol: [pulse, sample]",
    );
    const noAlways = workflow.replace(
      "  verification:\n    name: verification\n    if: always()\n",
      "  verification:\n    name: verification\n",
    );
    const acceptsCancelled = workflow.replace(
      'test "$PROTOCOL_RESULT" = "success"',
      'test "$PROTOCOL_RESULT" != "cancelled"',
    );
    const emptyPasses = workflow.replace(' && test "$PROTOCOLS" != "[]"', "");
    const aggregateInterpolated = workflow.replace(
      'test "$SELF_TEST_RESULT" = "success"',
      'test "${{ needs.verify-self-test.result }}" = "success"',
    );
    const interpolated = workflow.replace(
      'bun run verify:models --only "$PROTOCOL" --json',
      "bun run verify:models --only ${{ matrix.protocol }} --json",
    );
    const uploadOnSuccessOnly = workflow.replace(
      `      - name: ${UPLOAD_STEP}\n        if: always()\n`,
      `      - name: ${UPLOAD_STEP}\n`,
    );
    const alwaysMoved = uploadOnSuccessOnly.replace(
      `      - name: ${TRACE_STEP}\n`,
      `      - name: ${TRACE_STEP}\n        if: always()\n`,
    );
    const traceMayFail = workflow.replace(
      `      - name: ${TRACE_STEP}\n`,
      `      - name: ${TRACE_STEP}\n        continue-on-error: true\n`,
    );
    for (const changed of [
      uploadOnSuccessOnly,
      alwaysMoved,
      traceMayFail,
      handWritten,
      noAlways,
      acceptsCancelled,
      emptyPasses,
      interpolated,
      aggregateInterpolated,
    ]) {
      expect(changed).not.toBe(workflow);
      expect(legProblems(changed)).not.toEqual([]);
    }
  });
});

describe("the trace rederivation of the protocol legs", () => {
  test("every protocol that keeps a traces script takes --check", () => {
    expect(traceScriptsWithoutCheck()).toEqual([]);
  });
});
