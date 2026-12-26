/**
 * `.github/workflows/ci.yml` in all three modes of a verified plan, run
 * through its real conditions, matrices, scripts, artifact handoff and
 * verdict steps (`tests/helpers/workflow-harness.ts`).
 *
 *  - none: the static work runs, no job runs a test or the forwarder's
 *    smoke probe, no shard result is downloaded, and both required checks
 *    pass;
 *  - affected: the slices of the plan run, the shared MCP job runs
 *    exactly its set, the macOS job only for the package test, Python on
 *    both platforms only when the plan says so;
 *  - full: every job runs its complete commands and `full-suite` passes.
 *
 * Every rule below is also shown to fail: a hidden test step in static
 * work, an extra MCP file, a skipped live assertion, an unexpected skip,
 * a partial matrix, a cancelled run and a removed status guard.
 */

import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { condition, interpolateValue, type Value } from "../helpers/workflow-expressions.ts";
import {
  changesOracle,
  makePlan,
  makeWorkspace,
  MCP_TESTS,
  publish,
  ROOT,
  type PlanSpec,
} from "../helpers/workflow-fixtures.ts";
import {
  flatSteps,
  invocationsOf,
  isTestInvocation,
  loadWorkflow,
  needsOf,
  runWorkflow,
  type Event,
  type Oracle,
  type RunResult,
  type Workflow,
} from "../helpers/workflow-harness.ts";
import { cases, expected, verdicts, type Check } from "../helpers/workflow-verdicts.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 2);

const WORKFLOW_PATH = join(ROOT, ".github/workflows/ci.yml");
const mkTemp = tempDirs();
const fresh = (): Workflow => loadWorkflow(WORKFLOW_PATH);
const POSIX = process.platform !== "win32";

const PRIMARY = [
  "validate-tests",
  "windows-tests",
  "validate-python",
  "mcp-shared-mode",
  "package-macos",
];
const RECOVERY = [
  "recover-linux",
  "recover-windows",
  "recover-python",
  "recover-mcp",
  "recover-macos",
];
const PLANNING = ["changes", "plan"];

describe("ci.yml: the jobs and what they wait for", () => {
  const jobs = fresh().jobs;

  test("each primary test job and the forwarder need exactly the two planning jobs", () => {
    for (const id of [...PRIMARY, "forwarder"])
      expect({ id, needs: needsOf(jobs[id]!) }).toEqual({ id, needs: PLANNING });
    expect(needsOf(jobs["plan"]!)).toEqual(["changes"]);
    expect(needsOf(jobs["execution"]!).toSorted()).toEqual([...PLANNING, ...PRIMARY].toSorted());
    for (const id of RECOVERY)
      expect({ id, needs: needsOf(jobs[id]!) }).toEqual({ id, needs: ["execution"] });
  });

  test("the required checks wait for everything their verdict reads", () => {
    const shared = [
      ...PLANNING,
      "execution",
      "forwarder",
      "mcp-shared-mode",
      "package-macos",
      ...RECOVERY,
    ];
    expect(needsOf(jobs["validate"]!).toSorted()).toEqual(
      [...shared, "validate-static", "validate-python", "validate-tests"].toSorted(),
    );
    expect(needsOf(jobs["windows"]!).toSorted()).toEqual([...shared, "windows-tests"].toSorted());
    for (const id of ["validate", "windows", "full-suite"]) {
      expect(jobs[id]!.name).toBe(id);
      expect(String(jobs[id]!.if).replace(/\s+/g, "").startsWith("${{always()")).toBe(true);
      expect(jobs[id]!.strategy).toBeUndefined();
    }
    expect(needsOf(jobs["full-suite"]!).toSorted()).toEqual(
      [
        ...shared,
        "validate-static",
        "validate-python",
        "validate-tests",
        "windows-tests",
        "validate",
        "windows",
        "hermes-plugin-scan",
      ].toSorted(),
    );
  });

  test("matrices never fail fast and static work needs nothing", () => {
    for (const [id, job] of Object.entries(jobs)) {
      if (job.strategy?.matrix !== undefined)
        expect({ id, ff: job.strategy["fail-fast"] }).toEqual({ id, ff: false });
    }
    for (const id of ["validate-static", "hermes-plugin-scan", "changes"])
      expect(needsOf(jobs[id]!)).toEqual([]);
  });

  test("no job reads a light delta or the retired scope outputs any more", () => {
    const text = JSON.stringify(jobs);
    expect(text).not.toContain("outputs.delta");
    expect(text).not.toContain("outputs.code");
    expect(text).not.toContain("ci-scope.sh");
  });
});

/** Every set of planning results and plan outputs a consumer can see. */
function planningContexts(): Array<{ label: string; needs: Value; verifiedNone: boolean }> {
  const out: Array<{ label: string; needs: Value; verifiedNone: boolean }> = [];
  for (const changes of ["success", "failure", "skipped", "cancelled"]) {
    for (const plan of ["success", "failure", "skipped"]) {
      for (const verified of ["true", "false", ""]) {
        for (const mode of ["none", "affected", "full", "", "bogus"]) {
          for (const linux of ["0", "1", "2", "3", "4", "5", "6", "7", "", "[]"]) {
            out.push({
              label: `${changes}/${plan}/${verified}/${mode}/${linux}`,
              needs: {
                changes: { result: changes, outputs: {} },
                plan: {
                  result: plan,
                  outputs: {
                    verified,
                    mode,
                    linux_slices: linux,
                    windows_slices: linux,
                    python: "false",
                    mcp_shared: "false",
                    macos: "false",
                  },
                },
              },
              verifiedNone:
                changes === "success" &&
                plan === "success" &&
                verified === "true" &&
                mode === "none",
            });
          }
        }
      }
    }
  }
  return out;
}

describe("ci.yml: matrices and status guards follow only a verified plan", () => {
  const jobs = fresh().jobs;
  const status = (failed: boolean) => ({ cancelled: false, success: !failed, failure: failed });

  test("a matrix is the plan's slices for a verified affected plan and the full array otherwise, never empty", () => {
    for (const [id, full] of [
      ["validate-tests", 6],
      ["windows-tests", 10],
    ] as const) {
      const raw = jobs[id]!.strategy!.matrix!["shard"]!;
      for (const ctx of planningContexts()) {
        const n = (ctx.needs as { plan: { outputs: { linux_slices: string } } }).plan.outputs
          .linux_slices;
        const affected = ctx.label.startsWith("success/success/true/affected/");
        const count = affected && /^[1-9]$/.test(n) && Number(n) <= full ? Number(n) : full;
        const shards = interpolateValue(raw, { needs: ctx.needs, github: {} }, status(false));
        expect({ id, label: ctx.label, shards }).toEqual({
          id,
          label: ctx.label,
          shards: Array.from({ length: count }, (_, i) => i + 1),
        });
      }
    }
  });

  test("every primary test job runs unless a verified plan skips it, whatever failed before", () => {
    for (const id of PRIMARY) {
      for (const ctx of planningContexts()) {
        const failed = ctx.label.includes("failure");
        const runs = condition(jobs[id]!.if, { needs: ctx.needs, github: {} }, status(failed));
        // Every planning context's auxiliary flags are false, so a verified
        // plan skips the auxiliary jobs and a verified none the matrices.
        const verified = ctx.label.startsWith("success/success/true/");
        const skips =
          id === "validate-tests" || id === "windows-tests" ? ctx.verifiedNone : verified;
        expect({ id, label: ctx.label, runs }).toEqual({ id, label: ctx.label, runs: !skips });
      }
      // A cancelled run starts nothing new.
      expect(
        condition(
          jobs[id]!.if,
          { needs: planningContexts()[0]!.needs, github: {} },
          { cancelled: true, success: false, failure: false },
        ),
      ).toBe(false);
    }
  });
});

/** The verdict table, as the scripts evaluate it. */
describe.skipIf(!POSIX)("the verdicts of validate, windows and full-suite", () => {
  for (const check of ["validate", "windows", "full-suite"] as Check[]) {
    test(`${check} passes exactly where the table says`, async () => {
      const sets = cases(check);
      const got = await verdicts(check, sets);
      expect(got).toHaveLength(sets.length);
      const wrong = sets.filter((set, i) => (got[i] === 0) !== expected(check, set));
      expect(wrong).toEqual([]);
      // Planned empty work passes the two checks, and a forwarder failure fails them.
      expect(
        sets.some(
          (set, i) => got[i] === 0 && set["DECISION"] === "none" && set["RECOVER"] === "false",
        ),
      ).toBe(check !== "full-suite");
      expect(sets.some((set, i) => got[i] === 0 && set["FORWARDER"] !== "success")).toBe(false);
    });
  }
});

/** Runs ci.yml for a published plan; the planning, test, execution and check jobs execute for real. */
async function scenario(
  spec: PlanSpec,
  options: {
    workflow?: Workflow;
    cancelled?: boolean;
    testExit?: (job: string, matrix: Record<string, Value>) => number;
    oracle?: (job: string) => Oracle | undefined;
  } = {},
): Promise<RunResult> {
  const workspace = makeWorkspace(mkTemp("o2b-wf-ws-"));
  const event: Event = { name: "pull_request", sha: workspace.sha };
  const published = publish(makePlan(workspace, spec), event);
  const executed = new Set([
    "plan",
    ...PRIMARY,
    "execution",
    "validate",
    "windows",
    "full-suite",
    ...RECOVERY.filter((id) => id !== "recover-windows" && id !== "recover-linux"),
  ]);
  return runWorkflow(
    {
      workflow: options.workflow ?? fresh(),
      workspace: workspace.dir,
      event,
      cancelled: options.cancelled,
      execute: executed,
      dry: new Set([
        "validate-static",
        "hermes-plugin-scan",
        "forwarder",
        "evidence",
        "scheduled-verdict",
        "daily-audit",
      ]),
      oracle: (job) => {
        const own = options.oracle?.(job);
        if (own !== undefined) return own;
        if (job === "changes") return changesOracle(spec.mode, published);
        return { result: "success" };
      },
      artifacts: {
        "test-selection": { "plan.json": published.plan, "envelope.json": published.envelope },
      },
      testExit: options.testExit,
    },
    mkTemp("o2b-wf-run-"),
  );
}

const resultOf = (run: RunResult, id: string) => run.jobs.get(id)?.result;

/** The selector's runs of a slice. */
const slicesRun = (run: RunResult) =>
  run.invocations.filter(
    (c) => c.argv[0] === "bun" && c.argv[1] === "scripts/test-selection.ts" && c.argv[2] === "run",
  );

function assertNoTests(run: RunResult): void {
  const tests = run.invocations.filter(isTestInvocation);
  if (tests.length > 0)
    throw new Error(`tests ran: ${JSON.stringify(tests.map((t) => [t.job, t.argv.slice(0, 4)]))}`);
}

function assertShardDownloads(run: RunResult, expectedCount: number): void {
  const downloads = run.invocations.filter(
    (c) => c.argv[0] === "download" && /-timings-\d+$/.test(c.argv[1] ?? ""),
  );
  if (downloads.length !== expectedCount)
    throw new Error(`${downloads.length} shard downloads, expected ${expectedCount}`);
}

function mcpArgs(run: RunResult): string[][] {
  return invocationsOf(run, "bun", "run", "test-mcp-modes").map((c) => c.argv.slice(1));
}

function assertMcpFiles(run: RunResult, files: ReadonlyArray<string>): void {
  const calls = mcpArgs(run);
  const want = [
    ["run", "scripts/test-mcp-modes.ts", "--mode", "shared", "--", "--parallel", ...files],
  ];
  if (JSON.stringify(calls) !== JSON.stringify(want))
    throw new Error(`shared MCP ran ${JSON.stringify(calls)}`);
}

function pythonCalls(run: RunResult, job: string): string[][] {
  return run.invocations
    .filter((c) => c.job === job && c.argv[0] === "python")
    .map((c) => c.argv.slice(1));
}

function assertPython(run: RunResult, on: boolean): void {
  const linux = pythonCalls(run, "validate-python");
  const windows = pythonCalls(run, "windows-tests");
  const discovery = (calls: string[][]) => calls.some((a) => a.includes("discover"));
  const live = (calls: string[][]) => calls.some((a) => a.includes("test_static_schemas"));
  const got = {
    linux: discovery(linux) && live(linux),
    windows: discovery(windows) && live(windows),
    any: linux.length + windows.length > 0,
  };
  const want = on
    ? { linux: true, windows: true, any: true }
    : { linux: false, windows: false, any: false };
  if (JSON.stringify(got) !== JSON.stringify(want))
    throw new Error(`Python ran ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`);
}

function assertMatrix(run: RunResult, id: string, size: number): void {
  const got = run.jobs.get(id)?.instances.length ?? 0;
  if (got !== size) throw new Error(`${id} ran ${got} instances, not ${size}`);
}

function assertChecks(run: RunResult, result: string): void {
  for (const id of ["validate", "windows"]) {
    if (resultOf(run, id) !== result) {
      const steps = run.jobs
        .get(id)
        ?.instances[0]?.steps.map((s) => `${s.name}:${s.outcome}:${s.stdout}${s.stderr}`);
      throw new Error(`${id} ended ${resultOf(run, id)}: ${JSON.stringify(steps)}`);
    }
  }
}

const forwarderSmoke = (run: RunResult) =>
  run.invocations.filter(
    (c) =>
      c.job === "forwarder" && c.argv[0] === "step" && (c.argv[2] ?? "").includes("--print-socket"),
  ).length;

describe.skipIf(!POSIX)("ci.yml: a verified none", () => {
  test("runs the static work only, starts no test or probe, downloads no shard and passes both checks", async () => {
    const run = await scenario({ mode: "none" });
    expect(resultOf(run, "plan")).toBe("success");
    expect(run.jobs.get("plan")!.outputs).toMatchObject({ verified: "true", mode: "none" });
    for (const id of [...PRIMARY, ...RECOVERY, "full-suite"])
      expect({ id, r: resultOf(run, id) }).toEqual({ id, r: "skipped" });
    for (const id of ["validate-static", "hermes-plugin-scan", "forwarder", "execution"]) {
      expect({ id, r: resultOf(run, id) }).toEqual({ id, r: "success" });
    }
    expect(run.jobs.get("forwarder")!.instances).toHaveLength(4);
    expect(forwarderSmoke(run)).toBe(0);
    assertNoTests(run);
    assertShardDownloads(run, 0);
    assertChecks(run, "success");
  });

  test("a hidden test step in the static work is caught", async () => {
    const workflow = fresh();
    (workflow.jobs["validate-static"]!.steps as unknown[]).push({
      name: "sneaky",
      run: "bun test tests/core",
    });
    const run = await scenario({ mode: "none" }, { workflow });
    expect(() => assertNoTests(run)).toThrow("tests ran");
  });
});

const ALPHA = "tests/core/alpha.test.ts";
const REGISTRY = "tests/scripts/registry-install.test.ts";

describe.skipIf(!POSIX)("ci.yml: a verified affected plan", () => {
  test("one of several MCP files: its slices run, the shared job runs that file only, Python and macOS skip", async () => {
    const selected = [ALPHA, "tests/mcp/two.test.ts"];
    const run = await scenario({
      mode: "affected",
      selected,
      slices: { linux: [[ALPHA], ["tests/mcp/two.test.ts"]], windows: [selected] },
    });
    assertMatrix(run, "validate-tests", 2);
    assertMatrix(run, "windows-tests", 1);
    const slices = slicesRun(run).map((c) => [c.job, c.argv[c.argv.indexOf("--slice") + 1]]);
    expect(slices.toSorted()).toEqual([
      ["validate-tests", "1"],
      ["validate-tests", "2"],
      ["windows-tests", "1"],
    ]);
    expect(invocationsOf(run, "bun", "test", "--shard")).toEqual([]);
    assertMcpFiles(run, ["tests/mcp/two.test.ts"]);
    expect(resultOf(run, "package-macos")).toBe("skipped");
    expect(resultOf(run, "validate-python")).toBe("skipped");
    assertPython(run, false);
    expect(forwarderSmoke(run)).toBe(4);
    assertShardDownloads(run, 3);
    assertChecks(run, "success");
    expect(resultOf(run, "full-suite")).toBe("skipped");
    for (const id of RECOVERY) expect(resultOf(run, id)).toBe("skipped");
  });

  test("an extra MCP file in the shared run is caught", async () => {
    const workflow = fresh();
    const step = flatSteps(workflow.jobs["mcp-shared-mode"]!).find(
      (s) => s.name === "MCP tests of the plan, shared mode",
    )!;
    (step as { run: string }).run = step.run!.replace(
      '"${files[@]}"',
      '"${files[@]}" tests/mcp/three.test.ts',
    );
    const selected = [ALPHA, "tests/mcp/two.test.ts"];
    const run = await scenario({ mode: "affected", selected }, { workflow });
    expect(() => assertMcpFiles(run, ["tests/mcp/two.test.ts"])).toThrow("shared MCP ran");
  });

  test("a shared-only preload change runs every MCP file in shared mode and keeps the primary selection", async () => {
    const run = await scenario({ mode: "affected", selected: [ALPHA], mcp: MCP_TESTS });
    assertMcpFiles(run, MCP_TESTS);
    const observed = slicesRun(run);
    expect(observed).toHaveLength(2);
    assertChecks(run, "success");
  });

  test("the package test selected runs the macOS job; neither MCP nor package test skips both", async () => {
    const withPackage = await scenario({ mode: "affected", selected: [ALPHA, REGISTRY] });
    expect(resultOf(withPackage, "package-macos")).toBe("success");
    expect(invocationsOf(withPackage, "bun", "test", REGISTRY)).toHaveLength(1);
    expect(resultOf(withPackage, "mcp-shared-mode")).toBe("skipped");
    assertChecks(withPackage, "success");

    const neither = await scenario({ mode: "affected", selected: [ALPHA] });
    expect(resultOf(neither, "package-macos")).toBe("skipped");
    expect(resultOf(neither, "mcp-shared-mode")).toBe("skipped");
    expect(mcpArgs(neither)).toEqual([]);
    assertChecks(neither, "success");
  });

  test("a change that reaches the CLI or the MCP server runs both Python suites and both live assertions", async () => {
    const run = await scenario({ mode: "affected", selected: [ALPHA], python: true });
    expect(resultOf(run, "validate-python")).toBe("success");
    assertPython(run, true);
    // The Windows obligations stay on shard 1.
    expect(invocationsOf(run, "bun", "run", "typecheck").map((c) => c.job)).toEqual([
      "windows-tests",
    ]);
    expect(
      run.invocations.filter((c) => c.job === "windows-tests" && c.argv[0] === "cmd"),
    ).toHaveLength(1);
    assertChecks(run, "success");
  });

  test("a skipped live assertion on Windows is caught", async () => {
    const workflow = fresh();
    const step = flatSteps(workflow.jobs["windows-tests"]!).find(
      (s) => s.name === "The anti-drift test actually ran",
    )!;
    (step as { if: string }).if = "matrix.shard == 1 && env.PYTHON_RUN == 'never'";
    const run = await scenario({ mode: "affected", selected: [ALPHA], python: true }, { workflow });
    expect(() => assertPython(run, true)).toThrow("Python ran");
  });

  test("an assigned job that is skipped fails both checks", async () => {
    const workflow = fresh();
    (workflow.jobs["validate-tests"] as { if: string }).if = "${{ false }}";
    const skipped = await scenario({ mode: "affected", selected: [ALPHA] }, { workflow });
    expect(resultOf(skipped, "validate-tests")).toBe("skipped");
    expect(skipped.jobs.get("execution")!.outputs).toMatchObject({
      fault: "skip",
      recover: "true",
    });
    expect(resultOf(skipped, "validate")).toBe("failure");
  });
});

describe.skipIf(!POSIX)("ci.yml: a verified full plan", () => {
  test("every job runs its complete commands, Python runs on both platforms and full-suite passes", async () => {
    const run = await scenario({ mode: "full" });
    assertMatrix(run, "validate-tests", 6);
    assertMatrix(run, "windows-tests", 10);
    expect(invocationsOf(run, "bun", "test", "--shard=").length).toBe(16);
    expect(slicesRun(run)).toEqual([]);
    expect(mcpArgs(run)).toEqual([["run", "scripts/test-mcp-modes.ts", "--mode", "shared"]]);
    assertPython(run, true);
    expect(forwarderSmoke(run)).toBe(4);
    assertShardDownloads(run, 16);
    assertChecks(run, "success");
    expect(resultOf(run, "full-suite")).toBe("success");
  });

  test("a partial matrix is caught by the shard count and the coverage", async () => {
    const workflow = fresh();
    workflow.jobs["validate-tests"]!.strategy!.matrix!["shard"] = [1, 2, 3];
    const run = await scenario({ mode: "full" }, { workflow });
    expect(() => assertMatrix(run, "validate-tests", 6)).toThrow("3 instances");
    expect(resultOf(run, "validate")).toBe("failure");
  });

  test("a cancelled run fails both checks", async () => {
    const run = await scenario({ mode: "full" }, { cancelled: true });
    expect(() => assertChecks(run, "success")).toThrow();
    expect(resultOf(run, "validate")).toBe("failure");
    expect(resultOf(run, "windows")).toBe("failure");
  });

  test("a removed status guard leaves a side job skipped after a failed plan, which is caught", async () => {
    const workflow = fresh();
    const job = workflow.jobs["validate-python"] as { if: string };
    job.if = job.if.replace("cancelled() == false && ", "");
    const run = await scenario(
      { mode: "full" },
      { workflow, oracle: (id) => (id === "changes" ? { result: "failure" } : undefined) },
    );
    expect(resultOf(run, "validate-python")).toBe("skipped");
    expect(resultOf(run, "validate")).toBe("failure");
    const guarded = await scenario(
      { mode: "full" },
      { oracle: (id) => (id === "changes" ? { result: "failure" } : undefined) },
    );
    for (const id of PRIMARY)
      expect({ id, r: resultOf(guarded, id) }).toEqual({ id, r: "success" });
    assertMatrix(guarded, "validate-tests", 6);
    assertMatrix(guarded, "windows-tests", 10);
  });
});

describe("ci.yml: the forwarder builds beside the tests", () => {
  const jobs = fresh().jobs;
  const smoke = () => flatSteps(jobs["forwarder"]!).find((s) => s.name === "Smoke the forwarder")!;

  function runnableAfterPlanning(workflow: Workflow): boolean {
    return needsOf(workflow.jobs["forwarder"]!).every((need) => PLANNING.includes(need));
  }

  test("all four builds become runnable once changes and plan completed, with the test matrices still open", () => {
    expect(runnableAfterPlanning(fresh())).toBe(true);
    expect(jobs["forwarder"]!.strategy!.matrix!["include"]).toHaveLength(4);
    for (const ctx of planningContexts()) {
      const failed = ctx.label.includes("failure");
      expect({
        label: ctx.label,
        runs: condition(
          jobs["forwarder"]!.if,
          { needs: ctx.needs, github: {} },
          { cancelled: false, success: !failed, failure: failed },
        ),
      }).toEqual({ label: ctx.label, runs: true });
    }
  });

  test("the smoke probe is skipped only for a verified none", () => {
    for (const ctx of planningContexts()) {
      const runs = condition(
        smoke().if,
        { needs: ctx.needs, github: {}, matrix: {} },
        { cancelled: false, success: true, failure: false },
      );
      expect({ label: ctx.label, runs }).toEqual({ label: ctx.label, runs: !ctx.verifiedNone });
    }
    // The build step itself never runs the probe.
    const build = flatSteps(jobs["forwarder"]!).find((s) => s.name === "Build twice and compare")!;
    expect(build.run).not.toContain("--print-socket");
    expect(build.if).toBeUndefined();
  });

  test("a dependency on execution, the primary tests or recovery is caught", () => {
    for (const extra of ["execution", "validate-tests", "recover-linux"]) {
      const workflow = fresh();
      (workflow.jobs["forwarder"] as { needs: string[] }).needs = [...PLANNING, extra];
      expect({ extra, ok: runnableAfterPlanning(workflow) }).toEqual({ extra, ok: false });
    }
  });

  test("both required checks still require the forwarder", () => {
    for (const id of ["validate", "windows"]) {
      const verdict = flatSteps(jobs[id]!).find(
        (s) => s.run === `.github/scripts/ci-verdict.sh ${id}`,
      )!;
      expect(verdict.env?.["FORWARDER"]).toBe("${{ needs.forwarder.result }}");
    }
  });
});
