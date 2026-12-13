/**
 * A release builds only on trusted proof of a complete run of the exact
 * commit: `.github/scripts/release-eligibility.ts`, the first gate of the
 * `verify` job of `.github/workflows/release.yml`, and the `full-suite`
 * job of `ci.yml` that the proof names.
 *
 * The eligibility check reads paginated run and job fixtures through a
 * substitute transport. The `verify` job itself runs against a local API
 * with those fixtures; on denial no later step starts, so the build
 * sentinel stays untouched. Nothing is published.
 */

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { releaseEligibility, remedy } from "../../.github/scripts/release-eligibility.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { makeWorkspace, ROOT } from "../helpers/workflow-fixtures.ts";
import { flatSteps, loadWorkflow, runWorkflow } from "../helpers/workflow-harness.ts";
import { cases, expected, passing, verdicts } from "../helpers/workflow-verdicts.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const REPO = "owner/repo";
const SHA = "a".repeat(40);
const WORKFLOW_ID = 42;
const mkTemp = tempDirs();
const POSIX = process.platform !== "win32";

type Run = Record<string, unknown>;
type Job = Record<string, unknown>;

function run(id: number, overrides: Run = {}): Run {
  return {
    id,
    head_sha: SHA,
    head_branch: "main",
    event: "push",
    status: "completed",
    conclusion: "success",
    workflow_id: WORKFLOW_ID,
    path: ".github/workflows/ci.yml",
    run_attempt: 1,
    repository: { full_name: REPO },
    head_repository: { full_name: REPO },
    ...overrides,
  };
}

function job(name: string, runId: number, overrides: Job = {}): Job {
  return {
    name,
    status: "completed",
    conclusion: "success",
    run_id: runId,
    run_attempt: 1,
    ...overrides,
  };
}

interface Fixture {
  readonly runs: Run[];
  readonly jobs: Record<string, Job[]>;
  readonly pageSize?: number;
  readonly broken?: (path: string) => { status: number; body: string } | undefined;
  readonly totalOverride?: number;
}

/** Answers for every path the check reads, paginated like the API. */
function api(fixture: Fixture): (path: string) => { status: number; body: string } {
  const size = fixture.pageSize ?? 100;
  return (path) => {
    const broken = fixture.broken?.(path);
    if (broken !== undefined) return broken;
    const url = new URL(path, "http://api.invalid");
    const page = Number(url.searchParams.get("page") ?? "1");
    const slice = <T>(all: T[]) => all.slice((page - 1) * size, page * size);
    if (url.pathname === `/repos/${REPO}/actions/workflows/ci.yml`) {
      return {
        status: 200,
        body: JSON.stringify({ id: WORKFLOW_ID, path: ".github/workflows/ci.yml" }),
      };
    }
    if (url.pathname === `/repos/${REPO}/actions/workflows/${WORKFLOW_ID}/runs`) {
      if (url.searchParams.get("head_sha") !== SHA)
        return { status: 200, body: JSON.stringify({ total_count: 0, workflow_runs: [] }) };
      return {
        status: 200,
        body: JSON.stringify({
          total_count: fixture.totalOverride ?? fixture.runs.length,
          workflow_runs: slice(fixture.runs),
        }),
      };
    }
    const jobs = /^\/repos\/owner\/repo\/actions\/runs\/(\d+)\/attempts\/(\d+)\/jobs$/.exec(
      url.pathname,
    );
    if (jobs !== null) {
      const all = fixture.jobs[`${jobs[1]}/${jobs[2]}`] ?? [];
      return { status: 200, body: JSON.stringify({ total_count: all.length, jobs: slice(all) }) };
    }
    return { status: 404, body: "{}" };
  };
}

const green = (id: number, attempt = 1) => ({
  [`${id}/${attempt}`]: [
    job("changes", id, { run_attempt: attempt }),
    job("full-suite", id, { run_attempt: attempt }),
    job("validate", id, { run_attempt: attempt }),
  ],
});

async function check(fixture: Fixture) {
  const answer = api(fixture);
  const asked: string[] = [];
  const result = await releaseEligibility(
    async (path) => {
      asked.push(path);
      return answer(path);
    },
    REPO,
    SHA,
  );
  return { ...result, asked };
}

describe("release eligibility accepts only complete trusted proof", () => {
  for (const event of ["push", "schedule", "workflow_dispatch"]) {
    test(`a successful ${event} run on main with one green full-suite`, async () => {
      const r = await check({ runs: [run(1, { event })], jobs: green(1) });
      expect(r).toMatchObject({ eligible: true, proofs: [1] });
      expect(r.asked.every((path) => !path.includes("POST"))).toBe(true);
    });
  }

  test("proof on a later page of runs and of jobs", async () => {
    const noise = Array.from({ length: 5 }, (_, i) =>
      run(100 + i, { event: "pull_request", head_branch: "feature" }),
    );
    const jobs = {
      "9/1": [...Array.from({ length: 4 }, (_, i) => job(`other ${i}`, 9)), job("full-suite", 9)],
    };
    const r = await check({ runs: [...noise, run(9)], jobs, pageSize: 2 });
    expect(r).toMatchObject({ eligible: true, proofs: [9] });
    expect(r.asked.some((p) => p.includes("/runs?head_sha=") && p.includes("page=3"))).toBe(true);
    expect(r.asked.some((p) => p.includes("/attempts/1/jobs") && p.includes("page=3"))).toBe(true);
  });

  test("several independent proofs suffice", async () => {
    const r = await check({
      runs: [run(1), run(2, { event: "schedule" })],
      jobs: { ...green(1), ...green(2) },
    });
    expect(r.proofs).toEqual([1, 2]);
  });

  test("the latest attempt decides: a red retry is no proof even when the first attempt was green", async () => {
    const r = await check({
      runs: [run(3, { run_attempt: 2, conclusion: "failure" })],
      jobs: {
        ...green(3, 1),
        "3/2": [job("full-suite", 3, { run_attempt: 2, conclusion: "failure" })],
      },
    });
    expect(r.eligible).toBe(false);
  });

  const noProof: Array<[string, Fixture]> = [
    [
      "a fork",
      { runs: [run(1, { head_repository: { full_name: "someone/repo" } })], jobs: green(1) },
    ],
    ["a pull request run", { runs: [run(1, { event: "pull_request" })], jobs: green(1) }],
    [
      "a manual dispatch on another ref",
      {
        runs: [run(1, { event: "workflow_dispatch", head_branch: "release-test" })],
        jobs: green(1),
      },
    ],
    ["another event", { runs: [run(1, { event: "release" })], jobs: green(1) }],
    [
      "no full-suite job: a partial run",
      { runs: [run(1)], jobs: { "1/1": [job("validate", 1), job("windows", 1)] } },
    ],
    [
      "a skipped full-suite",
      { runs: [run(1)], jobs: { "1/1": [job("full-suite", 1, { conclusion: "skipped" })] } },
    ],
    [
      "a failed full-suite",
      { runs: [run(1)], jobs: { "1/1": [job("full-suite", 1, { conclusion: "failure" })] } },
    ],
    [
      "a cancelled run with a green full-suite",
      { runs: [run(1, { conclusion: "cancelled" })], jobs: green(1) },
    ],
    [
      "an unfinished run",
      { runs: [run(1, { status: "in_progress", conclusion: null })], jobs: green(1) },
    ],
    [
      "a failed matrix job beside a green full-suite",
      { runs: [run(1, { conclusion: "failure" })], jobs: green(1) },
    ],
    ["no run at all", { runs: [], jobs: {} }],
  ];
  for (const [name, fixture] of noProof) {
    test(`no proof: ${name}`, async () => {
      const r = await check(fixture);
      expect(r.eligible).toBe(false);
      expect(r.error).toBeUndefined();
    });
  }

  const failClosed: Array<[string, Fixture]> = [
    [
      "the wrong repository",
      { runs: [run(1, { repository: { full_name: "other/repo" } })], jobs: green(1) },
    ],
    ["another workflow", { runs: [run(1, { workflow_id: 7 })], jobs: green(1) }],
    [
      "another workflow path",
      { runs: [run(1, { path: ".github/workflows/release.yml" })], jobs: green(1) },
    ],
    ["another revision", { runs: [run(1, { head_sha: "b".repeat(40) })], jobs: green(1) }],
    [
      "a job of another attempt",
      { runs: [run(1)], jobs: { "1/1": [job("full-suite", 1, { run_attempt: 2 })] } },
    ],
    ["a job of another run", { runs: [run(1)], jobs: { "1/1": [job("full-suite", 2)] } }],
    [
      "two full-suite jobs",
      { runs: [run(1)], jobs: { "1/1": [job("full-suite", 1), job("full-suite", 1)] } },
    ],
    [
      "an unreadable page of runs",
      {
        runs: [run(1)],
        jobs: green(1),
        broken: (p) => (p.includes("/runs?") ? { status: 500, body: "" } : undefined),
      },
    ],
    [
      "a page that is not JSON",
      {
        runs: [run(1)],
        jobs: green(1),
        broken: (p) => (p.includes("/jobs") ? { status: 200, body: "<html>" } : undefined),
      },
    ],
    ["incomplete pages", { runs: [run(1)], jobs: green(1), totalOverride: 3 }],
    [
      "a denied token",
      { runs: [run(1)], jobs: green(1), broken: () => ({ status: 403, body: "{}" }) },
    ],
  ];
  for (const [name, fixture] of failClosed) {
    test(`fails closed: ${name}`, async () => {
      const r = await check(fixture);
      expect(r.eligible).toBe(false);
      expect(r.error).toBeDefined();
    });
  }

  test("a transport that throws fails closed", async () => {
    const r = await releaseEligibility(() => Promise.reject(new Error("offline")), REPO, SHA);
    expect(r).toMatchObject({ eligible: false });
    expect(r.error).toContain("offline");
  });

  test("the remedy says how to get proof", () => {
    expect(remedy(SHA)).toContain("gh workflow run ci.yml --ref main");
    expect(remedy(SHA)).toContain(SHA);
  });
});

describe.skipIf(!POSIX)("full-suite earns the proof only for a complete pass", () => {
  test("its verdict passes exactly where the table says", async () => {
    const sets = cases("full-suite");
    const got = await verdicts("full-suite", sets);
    expect(sets.filter((set, i) => (got[i] === 0) !== expected("full-suite", set))).toEqual([]);
  });

  test("a partial, cancelled or incomplete run is no complete pass", async () => {
    const full = passing("full-suite", "full");
    const sets = [
      full,
      passing("full-suite", "affected"),
      { ...full, LINUX: "cancelled" },
      { ...full, WINDOWS: "skipped" },
      { ...full, MACOS_JOB: "skipped" },
      { ...full, PYTHON_JOB: "failure" },
      { ...full, HERMES: "skipped" },
      { ...full, R_LINUX: "success" },
    ];
    expect(await verdicts("full-suite", sets)).toEqual([0, 1, 1, 1, 1, 1, 1, 1]);
  });

  test("ci.yml names the job full-suite and evaluates it for every run that is not a clean verified reduction", () => {
    const ci = loadWorkflow(join(ROOT, ".github/workflows/ci.yml"));
    expect(ci.jobs["full-suite"]!.name).toBe("full-suite");
    expect(Object.values(ci.jobs).filter((j) => j.name === "full-suite")).toHaveLength(1);
  });
});

describe.skipIf(!POSIX)("release.yml: verify checks eligibility before any build", () => {
  const release = loadWorkflow(join(ROOT, ".github/workflows/release.yml"));
  let server: ReturnType<typeof Bun.serve> | undefined;
  let fixture: Fixture = { runs: [], jobs: {} };

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      fetch(request) {
        if (request.method !== "GET") return new Response("read-only", { status: 405 });
        const url = new URL(request.url);
        const answer = api(fixture)(`${url.pathname}${url.search}`);
        return new Response(answer.body, { status: answer.status });
      },
    });
  });
  afterAll(() => {
    void server?.stop(true);
  });

  test("the gate is read-only and comes before every build or test step", () => {
    const verify = release.jobs["verify"]!;
    expect(verify.permissions).toEqual({ actions: "read", contents: "read" });
    const steps = flatSteps(verify);
    const gate = steps.findIndex((s) => s.run?.includes("release-eligibility.ts"));
    expect(gate).toBeGreaterThan(0);
    const before = steps.slice(0, gate).filter((s) => s.run !== undefined);
    expect(before).toEqual([]);
    expect(steps.filter((s) => s.run?.includes("bun test") || s.run?.includes("unittest"))).toEqual(
      [],
    );
    expect(steps.some((s) => s.run?.includes("for check in"))).toBe(false);
  });

  async function verify(sha: string, sentinel: string) {
    const ws = makeWorkspace(mkTemp("o2b-release-ws-"));
    return runWorkflow(
      {
        workflow: release,
        workspace: ws.dir,
        event: { name: "push", sha, repository: REPO, ref: "refs/tags/v9.9.9" },
        execute: new Set(["verify"]),
        oracle: () => ({ result: "success" }),
        env: { GITHUB_API_URL: `http://127.0.0.1:${server!.port}`, HARNESS_SENTINEL: sentinel },
      },
      mkTemp("o2b-release-run-"),
    );
  }

  test("denied: verify fails at the gate, the sentinel stays untouched and nothing after it runs", async () => {
    fixture = { runs: [run(1, { conclusion: "failure" })], jobs: green(1) };
    const sentinel = join(mkTemp("o2b-release-sentinel-"), "built");
    const result = await verify(SHA, sentinel);
    const job = result.jobs.get("verify")!;
    expect(job.result).toBe("failure");
    const steps = job.instances[0]!.steps;
    const gate = steps.findIndex((s) => s.name === "A complete CI run proves this commit");
    expect(steps[gate]!.outcome).toBe("failure");
    expect(steps[gate]!.stderr).toContain("gh workflow run ci.yml --ref main");
    expect(steps.slice(gate + 1).every((s) => !s.ran)).toBe(true);
    expect(existsSync(sentinel)).toBe(false);
    for (const id of Object.keys(release.jobs).filter((id) => id !== "verify")) {
      expect({ id, r: result.jobs.get(id)!.result }).toEqual({ id, r: "skipped" });
    }
  });

  test("proven: the gate passes and the build steps go on", async () => {
    fixture = { runs: [run(1)], jobs: green(1) };
    const sentinel = join(mkTemp("o2b-release-sentinel-"), "built");
    const result = await verify(SHA, sentinel);
    const steps = result.jobs.get("verify")!.instances[0]!.steps;
    const gate = steps.find((s) => s.name === "A complete CI run proves this commit")!;
    expect(gate.outcome).toBe("success");
    expect(existsSync(sentinel)).toBe(true);
  });
});
