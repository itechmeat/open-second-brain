/**
 * Recovery in `.github/workflows/ci.yml`: no defect of planning or
 * delivery can reduce what runs.
 *
 *  - Each planning fault, injected by itself, leaves the `plan` job's
 *    default (`verified=false mode=full`), and every complete job runs:
 *    six Linux and ten Windows shards, Python, shared MCP and macOS.
 *  - A plan lost after the test jobs started starts the complete recovery
 *    pass, and the required checks pass only on its complete results.
 *  - A real test failure is never retried away, and an incomplete or
 *    partly missing recovery fails both checks.
 */

import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import type { Value } from "../helpers/workflow-expressions.ts";
import {
  makePlan,
  makeWorkspace,
  nativeShard,
  publish,
  ROOT,
  timingsUpload,
  WORKSPACE_TESTS,
  type Published,
} from "../helpers/workflow-fixtures.ts";
import {
  loadWorkflow,
  runWorkflow,
  type Event,
  type Oracle,
  type RunResult,
} from "../helpers/workflow-harness.ts";
import { PLATFORM_SLICES, type Plan } from "../../scripts/test-selection/plan.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 2);

const workflow = loadWorkflow(join(ROOT, ".github/workflows/ci.yml"));
const mkTemp = tempDirs();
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
const ALPHA = "tests/core/alpha.test.ts";
const BETA = "tests/core/beta.test.ts";

interface Fault {
  readonly name: string;
  /** The plan and envelope as published, and the outputs `changes` exposed. */
  readonly build: (
    ws: { sha: string; base: string; dir: string },
    event: Event,
  ) => {
    artifact?: Record<string, string>;
    changes: Oracle;
    attempt?: string;
  };
}

function affected(
  ws: { sha: string; base: string; dir: string },
  overrides: Partial<Plan> = {},
): Plan {
  return { ...makePlan(ws, { mode: "affected", selected: [ALPHA, BETA] }), ...overrides };
}

function published(plan: Plan, event: Event, envelope: Record<string, unknown> = {}): Published {
  return publish(plan, event, envelope);
}

function ok(p: Published, mode: string): Oracle {
  return { result: "success", outputs: { published: "true", mode, plan_digest: p.digest } };
}

const artifactOf = (p: Published) => ({ "plan.json": p.plan, "envelope.json": p.envelope });

const FAULTS: ReadonlyArray<Fault> = [
  {
    name: "a failed changes job",
    build: (ws, e) => ({
      artifact: artifactOf(published(affected(ws), e)),
      changes: { result: "failure" },
    }),
  },
  {
    name: "absent changes outputs",
    build: (ws, e) => ({
      artifact: artifactOf(published(affected(ws), e)),
      changes: { result: "success" },
    }),
  },
  {
    name: "empty changes outputs",
    build: (ws, e) => ({
      artifact: artifactOf(published(affected(ws), e)),
      changes: { result: "success", outputs: { published: "", mode: "", plan_digest: "" } },
    }),
  },
  {
    name: "an unknown mode output",
    build: (ws, e) => {
      const p = published(affected(ws), e);
      return {
        artifact: artifactOf(p),
        changes: {
          result: "success",
          outputs: { published: "true", mode: "partial", plan_digest: p.digest },
        },
      };
    },
  },
  {
    name: "a plan that is not JSON",
    build: (ws, e) => {
      const p = published(affected(ws), e);
      return {
        artifact: { "plan.json": p.plan.slice(0, 40), "envelope.json": p.envelope },
        changes: ok(p, "affected"),
      };
    },
  },
  {
    name: "a stale none from another head",
    build: (ws, e) => {
      const plan = {
        ...makePlan(ws, { mode: "none" }),
        range: { base: ws.base, head: "c".repeat(40) },
      };
      const p = publish(plan, { ...e, sha: "c".repeat(40) });
      return { artifact: artifactOf(p), changes: ok(p, "none") };
    },
  },
  {
    name: "an envelope for another head",
    build: (ws, e) => {
      const p = published(affected(ws), e, { head: "d".repeat(40) });
      return { artifact: artifactOf(p), changes: ok(p, "affected") };
    },
  },
  {
    name: "a plan of an earlier attempt",
    build: (ws, e) => {
      const p = published(affected(ws), e, { attempt: "1" });
      return { artifact: artifactOf(p), changes: ok(p, "affected"), attempt: "2" };
    },
  },
  {
    name: "a delivered plan other than the published one",
    build: (ws, e) => {
      const p = published(affected(ws), e);
      return {
        artifact: artifactOf(p),
        changes: {
          result: "success",
          outputs: { published: "true", mode: "affected", plan_digest: `sha256:${"0".repeat(64)}` },
        },
      };
    },
  },
  {
    name: "an unknown plan schema",
    build: (ws, e) => {
      const p = published(affected(ws, { schema: 2 }), e);
      return { artifact: artifactOf(p), changes: ok(p, "affected") };
    },
  },
  {
    name: "truncated slices",
    build: (ws, e) => {
      const p = published(
        affected(ws, { slices: { linux: [[ALPHA]], windows: [[ALPHA, BETA]] } }),
        e,
      );
      return { artifact: artifactOf(p), changes: ok(p, "affected") };
    },
  },
  {
    name: "platforms that cover different files",
    build: (ws, e) => {
      const p = published(
        affected(ws, {
          slices: { linux: [[ALPHA, BETA]], windows: [[ALPHA, "tests/core/gamma.test.ts"]] },
        }),
        e,
      );
      return { artifact: artifactOf(p), changes: ok(p, "affected") };
    },
  },
  {
    name: "an auxiliary flag that contradicts the selection",
    build: (ws, e) => {
      const p = published(affected(ws, { macos: { run: true } }), e);
      return { artifact: artifactOf(p), changes: ok(p, "affected") };
    },
  },
  {
    name: "a failed publication",
    build: (ws, e) => {
      const p = published(affected(ws), e);
      return { changes: ok(p, "affected") };
    },
  },
];

/** Planning with `fault`, the test jobs taken as passed: what runs. */
async function plannedWith(fault: Fault): Promise<RunResult> {
  const ws = makeWorkspace(mkTemp("o2b-recovery-ws-"));
  const event: Event = { name: "pull_request", sha: ws.sha };
  const built = fault.build(ws, event);
  return runWorkflow(
    {
      workflow,
      workspace: ws.dir,
      event: { ...event, attempt: built.attempt ?? "1" },
      execute: new Set(["plan"]),
      oracle: (job) => (job === "changes" ? built.changes : { result: "success" }),
      artifacts: built.artifact === undefined ? {} : { "test-selection": built.artifact },
    },
    mkTemp("o2b-recovery-run-"),
  );
}

describe.skipIf(!POSIX)("a planning fault runs everything", () => {
  for (const fault of FAULTS) {
    test(fault.name, async () => {
      const run = await plannedWith(fault);
      expect(run.jobs.get("plan")!.outputs).toMatchObject({ verified: "false", mode: "full" });
      expect(run.jobs.get("validate-tests")!.instances).toHaveLength(6);
      expect(run.jobs.get("windows-tests")!.instances).toHaveLength(10);
      for (const id of PRIMARY)
        expect({ id, r: run.jobs.get(id)!.result }).toEqual({ id, r: "success" });
    });
  }

  test("a sound affected plan is the control: it reduces the work", async () => {
    const run = await plannedWith({
      name: "control",
      build: (ws, e) => {
        const p = published(affected(ws), e);
        return { artifact: artifactOf(p), changes: ok(p, "affected") };
      },
    });
    expect(run.jobs.get("plan")!.outputs).toMatchObject({
      verified: "true",
      mode: "affected",
      linux_slices: "1",
    });
    expect(run.jobs.get("validate-tests")!.instances).toHaveLength(1);
    expect(run.jobs.get("package-macos")!.result).toBe("skipped");
  });
});

/** An affected run whose test jobs execute, with the recovery pass taken from `recovery`. */
async function deliver(options: {
  lose?: (artifact: string, job: string, matrix: Record<string, Value>) => boolean;
  testExit?: (job: string, matrix: Record<string, Value>) => number;
  recovery?: (job: string, shard: number) => Oracle | undefined;
}): Promise<RunResult> {
  const ws = makeWorkspace(mkTemp("o2b-recovery-ws-"));
  const event: Event = { name: "pull_request", sha: ws.sha };
  const plan = makePlan(ws, {
    mode: "affected",
    selected: [ALPHA, BETA, "tests/mcp/one.test.ts"],
    slices: {
      linux: [[ALPHA], [BETA, "tests/mcp/one.test.ts"]],
      windows: [[ALPHA, BETA, "tests/mcp/one.test.ts"]],
    },
  });
  const p = publish(plan, event);
  return runWorkflow(
    {
      workflow,
      workspace: ws.dir,
      event,
      execute: new Set(["plan", ...PRIMARY, "execution", "validate", "windows", "full-suite"]),
      dry: new Set(["validate-static", "hermes-plugin-scan", "forwarder", "evidence"]),
      oracle: (job, matrix) => {
        if (job === "changes") return ok(p, "affected");
        const shard = Number(matrix["shard"] ?? 0);
        const own = options.recovery?.(job, shard);
        if (own !== undefined) return own;
        if (job === "recover-linux" || job === "recover-windows") {
          const platform = job === "recover-linux" ? "linux" : "windows";
          return {
            result: "success",
            uploads: {
              [`recovery-${platform}-timings-${shard}`]: {
                [`${platform}-timings.json`]: timingsUpload(
                  nativeShard(WORKSPACE_TESTS, shard, PLATFORM_SLICES[platform]),
                ),
              },
            },
          };
        }
        return { result: "success" };
      },
      artifacts: { "test-selection": { "plan.json": p.plan, "envelope.json": p.envelope } },
      lose: options.lose,
      testExit: options.testExit,
    },
    mkTemp("o2b-recovery-run-"),
  );
}

const lostForLinuxShard2 = (artifact: string, job: string, matrix: Record<string, Value>) =>
  artifact === "test-selection" && job === "validate-tests" && matrix["shard"] === 2;

describe.skipIf(!POSIX)("a plan lost after dispatch", () => {
  test("starts the complete recovery pass, and both checks pass on its complete results only", async () => {
    const run = await deliver({ lose: lostForLinuxShard2 });
    const linux = run.jobs.get("validate-tests")!;
    expect(linux.instances.map((i) => i.result)).toEqual(["success", "failure"]);
    expect(run.artifacts.has("linux-failed-2")).toBe(true);
    expect(run.jobs.get("execution")!.outputs).toMatchObject({
      decision: "affected",
      fault: "transfer",
      recover: "true",
    });
    for (const id of RECOVERY)
      expect({ id, r: run.jobs.get(id)!.result }).toEqual({ id, r: "success" });
    expect(run.jobs.get("recover-linux")!.instances).toHaveLength(6);
    expect(run.jobs.get("recover-windows")!.instances).toHaveLength(10);
    for (const id of ["validate", "windows"]) {
      const job = run.jobs.get(id)!;
      expect({
        id,
        r: job.result,
        steps: job.instances[0]!.steps.filter((s) => s.outcome === "failure").map((s) => s.stderr),
      }).toEqual({ id, r: "success", steps: [] });
      const ran = job.instances[0]!.steps.filter((s) => s.ran).map((s) => s.name);
      expect(ran).toContain("The Linux recovery pass ran every test file once");
      expect(ran).toContain("The Windows recovery pass ran every test file once");
    }
    // A complete result exists, so the complete gate is evaluated, and passes.
    expect(run.jobs.get("full-suite")!.result).toBe("success");
  });

  test("a recovery pass alone decides both checks: the primary plan is not read again", async () => {
    const run = await deliver({
      lose: (artifact, job, matrix) =>
        lostForLinuxShard2(artifact, job, matrix) ||
        (artifact === "test-selection" && (job === "validate" || job === "windows")),
    });
    expect(run.jobs.get("windows-tests")!.result).toBe("success");
    expect(run.jobs.get("execution")!.outputs).toMatchObject({ recover: "true" });
    for (const id of ["validate", "windows"]) {
      const job = run.jobs.get(id)!;
      const primary = job.instances[0]!.steps.filter(
        (s) => s.ran && (s.name === "Download the plan" || s.name.includes("ran in exactly one")),
      );
      expect({ id, r: job.result, primary }).toEqual({ id, r: "success", primary: [] });
    }
  });

  test("an incomplete recovery fails both checks", async () => {
    const run = await deliver({
      lose: lostForLinuxShard2,
      recovery: (job, shard) =>
        job === "recover-windows" && shard === 7 ? { result: "failure" } : undefined,
    });
    expect(run.jobs.get("validate")!.result).toBe("failure");
    expect(run.jobs.get("windows")!.result).toBe("failure");
  });

  test("a recovery pass with lost coverage fails both checks", async () => {
    const run = await deliver({
      lose: lostForLinuxShard2,
      recovery: (job, shard) =>
        job === "recover-linux" && shard === 3 ? { result: "success" } : undefined,
    });
    expect(run.jobs.get("recover-linux")!.result).toBe("success");
    expect(run.jobs.get("validate")!.result).toBe("failure");
    expect(run.jobs.get("windows")!.result).toBe("failure");
  });

  test("mixed evidence, a partial primary run and a partial recovery, never passes", async () => {
    const run = await deliver({
      lose: lostForLinuxShard2,
      recovery: (job, shard) =>
        job === "recover-windows" && shard > 5 ? { result: "success" } : undefined,
    });
    // The primary Linux shard 1 passed and the Windows primary slice
    // passed, but half the Windows recovery shards uploaded nothing.
    expect(run.jobs.get("validate")!.result).toBe("failure");
    expect(run.jobs.get("windows")!.result).toBe("failure");
  });
});

describe.skipIf(!POSIX)("a real failure is never retried away", () => {
  test("a test failure in an assigned slice fails the checks and starts no recovery", async () => {
    const run = await deliver({
      testExit: (job, matrix) => (job === "validate-tests" && matrix["shard"] === 1 ? 1 : 0),
    });
    expect(run.jobs.get("validate-tests")!.result).toBe("failure");
    expect(run.artifacts.has("linux-timings-1")).toBe(false);
    expect(run.jobs.get("execution")!.outputs).toMatchObject({ fault: "test", recover: "false" });
    for (const id of RECOVERY)
      expect({ id, r: run.jobs.get(id)!.result }).toEqual({ id, r: "skipped" });
    expect(run.jobs.get("validate")!.result).toBe("failure");
    expect(run.jobs.get("windows")!.result).toBe("failure");
  });

  test("a plan fault on one shard does not hide a test failure on another shard of its job", async () => {
    const run = await deliver({
      lose: lostForLinuxShard2,
      testExit: (job, matrix) => (job === "validate-tests" && matrix["shard"] === 1 ? 1 : 0),
    });
    expect(run.jobs.get("validate-tests")!.instances.map((i) => i.result)).toEqual([
      "failure",
      "failure",
    ]);
    expect(run.jobs.get("execution")!.outputs).toMatchObject({ fault: "test", recover: "false" });
    for (const id of RECOVERY)
      expect({ id, r: run.jobs.get(id)!.result }).toEqual({ id, r: "skipped" });
    expect(run.jobs.get("validate")!.result).toBe("failure");
  });

  test("a transfer fault beside a test failure still fails: the failure is not obscured", async () => {
    const run = await deliver({
      lose: lostForLinuxShard2,
      testExit: (job) => (job === "windows-tests" ? 1 : 0),
    });
    expect(run.jobs.get("execution")!.outputs).toMatchObject({ fault: "test", recover: "false" });
    expect(run.jobs.get("validate")!.result).toBe("failure");
    expect(run.jobs.get("windows")!.result).toBe("failure");
  });
});
