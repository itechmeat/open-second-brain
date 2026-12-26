/**
 * How each event of `.github/workflows/ci.yml` reaches one plan, and how
 * runs share or do not share a concurrency group.
 *
 *  - The live `full-suite` label is read with a GET of the pull request on
 *    every attempt and forces a complete run; labels that cannot be read
 *    force one too; a valid answer without the label leaves selection.
 *  - A schedule and a dispatch are complete runs; a failed selection is a
 *    complete run; no light delta suppresses any job.
 *  - Every push, schedule and dispatch has a group of its own; only a newer
 *    head of the same pull request cancels a run.
 *  - The default timing refresh reads the latest green scheduled complete
 *    run, never a newer partial push.
 */

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { FULL_SUITE_LABEL, pullPath, readLabels } from "../../.github/scripts/pr-labels.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { evaluate, interpolateValue, type Value } from "../helpers/workflow-expressions.ts";
import { makePlan, makeWorkspace, ROOT, type PlanSpec } from "../helpers/workflow-fixtures.ts";
import {
  flatSteps,
  invocationsOf,
  loadWorkflow,
  runWorkflow,
  type Event,
  type RunResult,
} from "../helpers/workflow-harness.ts";
import { canonicalPlan } from "../../scripts/test-selection/plan.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 2);

const workflow = loadWorkflow(join(ROOT, ".github/workflows/ci.yml"));
const mkTemp = tempDirs();
const POSIX = process.platform !== "win32";
const REPO = "owner/repo";
const PR = 7;

const pull = (labels: unknown, number: unknown = PR) => JSON.stringify({ number, labels });

describe("the label reader", () => {
  const cases: Array<[string, { status: number; body: string } | Error, string | null]> = [
    [
      "the full-suite label",
      { status: 200, body: pull([{ name: "docs" }, { name: FULL_SUITE_LABEL }]) },
      "label",
    ],
    ["a valid empty label list", { status: 200, body: pull([]) }, null],
    [
      "other labels only",
      { status: 200, body: pull([{ name: "full-suite-later" }, { name: "Full-Suite" }]) },
      null,
    ],
    ["denied access", { status: 403, body: "{}" }, "label-unreadable"],
    ["no such pull request", { status: 404, body: "{}" }, "label-unreadable"],
    ["an empty body", { status: 200, body: "" }, "label-unreadable"],
    ["a malformed body", { status: 200, body: "{labels: [" }, "label-unreadable"],
    [
      "labels that are not a list",
      { status: 200, body: pull({ name: FULL_SUITE_LABEL }) },
      "label-unreadable",
    ],
    ["a label without a name", { status: 200, body: pull([{ color: "fff" }]) }, "label-unreadable"],
    [
      "an answer for another pull request",
      { status: 200, body: pull([{ name: FULL_SUITE_LABEL }], 8) },
      "label-unreadable",
    ],
    ["no answer at all", new Error("connection reset"), "label-unreadable"],
  ];

  for (const [name, answer, decision] of cases) {
    test(name, async () => {
      const asked: string[] = [];
      const reading = await readLabels(
        async (path) => {
          asked.push(path);
          if (answer instanceof Error) throw answer;
          return answer;
        },
        REPO,
        PR,
      );
      expect(asked).toEqual([`/repos/${REPO}/pulls/${PR}`]);
      expect(reading.decision).toBe(decision as never);
    });
  }

  test("the path is the pull request itself", () => {
    expect(pullPath(REPO, PR)).toBe("/repos/owner/repo/pulls/7");
  });
});

describe("ci.yml: the label read is read-only and repeated on every attempt", () => {
  const changes = workflow.jobs["changes"]!;
  const labels = flatSteps(changes).find((s) => s.id === "labels")!;

  test("the changes job may read pull requests, contents and actions, and write nothing", () => {
    expect(changes.permissions).toEqual({
      actions: "read",
      contents: "read",
      "pull-requests": "read",
    });
    expect(JSON.stringify(workflow)).not.toMatch(/: ?"?write/);
  });

  test("the read runs on every pull request attempt and on nothing else", () => {
    for (const attempt of ["1", "2", "3"]) {
      expect(
        evaluate(
          "github.event_name == 'pull_request'",
          { github: { event_name: "pull_request", run_attempt: attempt } },
          { cancelled: false, success: true, failure: false },
        ),
      ).toBe(true);
    }
    expect(labels.if).toBe("github.event_name == 'pull_request'");
  });

  test("no label event starts the workflow", () => {
    const on = workflow.on as Record<string, unknown>;
    expect(Object.keys(on).toSorted()).toEqual([
      "pull_request",
      "push",
      "schedule",
      "workflow_dispatch",
    ]);
    expect(on["pull_request"]).toBeNull();
    expect((on["schedule"] as Array<{ cron: string }>)[0]!.cron).toBe("17 3 * * *");
  });
});

/** A local API that answers the pull request GET, counting reads. */
let server: ReturnType<typeof Bun.serve> | undefined;
let answer: { status: number; body: string } = { status: 200, body: pull([]) };
const reads: string[] = [];

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    fetch(request) {
      reads.push(new URL(request.url).pathname);
      return new Response(answer.body, { status: answer.status });
    },
  });
});
afterAll(() => {
  void server?.stop(true);
});

interface Selected {
  readonly run: RunResult;
  readonly calls: string[][];
}

/** The changes and plan jobs of one event, with a canned selection result. */
async function select(
  event: Event["name"],
  canned: PlanSpec | null,
  attempt = "1",
): Promise<Selected> {
  const ws = makeWorkspace(mkTemp("o2b-events-ws-"));
  const scratch = mkTemp("o2b-events-run-");
  const cannedPath = join(scratch, "canned.json");
  if (canned !== null) writeFileSync(cannedPath, canonicalPlan(makePlan(ws, canned)));
  const run = await runWorkflow(
    {
      workflow,
      workspace: ws.dir,
      event: {
        name: event,
        sha: ws.sha,
        attempt,
        payload:
          event === "pull_request"
            ? { pull_request: { number: PR }, action: "synchronize", before: ws.base }
            : { before: ws.base },
      },
      execute: new Set(["changes", "plan"]),
      oracle: () => ({ result: "success" }),
      env: {
        GITHUB_API_URL: `http://127.0.0.1:${server!.port}`,
        HARNESS_CANNED_PLAN: canned === null ? "" : cannedPath,
      },
    },
    join(scratch, "harness"),
  );
  const calls = invocationsOf(run, "bun", "scripts/test-selection.ts")
    .map((c) => c.argv.slice(2))
    .filter((argv) => argv[0] === "select" || argv[0] === "full");
  return { run, calls };
}

const word = (argv: string[], flag: string) => argv[argv.indexOf(flag) + 1];

describe.skipIf(!POSIX)("ci.yml: from event to plan", () => {
  test("a present full-suite label forces a complete run on every attempt", async () => {
    answer = { status: 200, body: pull([{ name: FULL_SUITE_LABEL }]) };
    for (const attempt of ["1", "2"]) {
      reads.length = 0;
      const { run, calls } = await select(
        "pull_request",
        { mode: "full", forced: ["label"] },
        attempt,
      );
      expect(reads).toEqual([`/repos/owner/repo/pulls/${PR}`]);
      expect(calls).toHaveLength(1);
      expect(word(calls[0]!, "--force")).toBe("label");
      expect(run.jobs.get("plan")!.outputs).toMatchObject({ verified: "true", mode: "full" });
      expect(run.jobs.get("windows-tests")!.instances).toHaveLength(10);
    }
  });

  test("unreadable labels force a complete run", async () => {
    for (const bad of [
      { status: 403, body: "{}" },
      { status: 500, body: "oops" },
      { status: 200, body: "" },
    ]) {
      answer = bad;
      const { calls } = await select("pull_request", {
        mode: "full",
        forced: ["label-unreadable"],
      });
      expect(word(calls[0]!, "--force")).toBe("label-unreadable");
    }
  });

  test("a valid answer without the label leaves selection, and an affected plan reduces the work", async () => {
    answer = { status: 200, body: pull([{ name: "docs" }]) };
    const { run, calls } = await select("pull_request", {
      mode: "affected",
      selected: ["tests/core/alpha.test.ts"],
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!).not.toContain("--force");
    expect(calls[0]![0]).toBe("select");
    expect(run.jobs.get("plan")!.outputs).toMatchObject({ verified: "true", mode: "affected" });
    expect(run.jobs.get("windows-tests")!.instances).toHaveLength(1);
  });

  test("a failed selection is a complete run naming why", async () => {
    answer = { status: 200, body: pull([]) };
    const { calls } = await select("pull_request", null);
    expect(calls.map((c) => c[0])).toEqual(["select", "full"]);
    expect(word(calls[1]!, "--reason")).toBe("selection-failed");
  });

  test("a schedule and a dispatch run everything without a diff; an affected plan for them is refused", async () => {
    for (const [event, reason] of [
      ["schedule", "schedule"],
      ["workflow_dispatch", "dispatch"],
    ] as const) {
      const ok = await select(event, { mode: "full", forced: [reason] });
      expect(ok.calls.map((c) => [c[0], word(c, "--reason")])).toEqual([["full", reason]]);
      expect(ok.run.jobs.get("plan")!.outputs).toMatchObject({ verified: "true", mode: "full" });
      const bad = await select(event, { mode: "affected", selected: ["tests/core/alpha.test.ts"] });
      expect(bad.run.jobs.get("changes")!.result).toBe("failure");
      expect(bad.run.jobs.get("plan")!.outputs).toMatchObject({ verified: "false", mode: "full" });
      expect(bad.run.jobs.get("validate-tests")!.instances).toHaveLength(6);
    }
  });

  test("a version change after an affected run is its own complete run on push", async () => {
    const { run, calls } = await select("push", { mode: "full" });
    expect(word(calls[0]!, "--base")).toBeDefined();
    expect(run.jobs.get("package-macos")!.result).toBe("success");
    expect(run.jobs.get("windows-tests")!.instances).toHaveLength(10);
  });

  test("a light delta suppresses nothing: whatever the selection says runs on every platform", async () => {
    answer = { status: 200, body: pull([]) };
    for (const spec of [
      {
        mode: "affected",
        selected: ["tests/core/alpha.test.ts", "tests/scripts/registry-install.test.ts"],
      },
      { mode: "full" },
    ] as PlanSpec[]) {
      const { run } = await select("pull_request", spec);
      expect(run.jobs.get("windows-tests")!.result).toBe("success");
      expect(run.jobs.get("package-macos")!.result).toBe("success");
    }
    const failedApi = await (async () => {
      answer = { status: 502, body: "" };
      return select("pull_request", { mode: "full", forced: ["label-unreadable"] });
    })();
    expect(failedApi.run.jobs.get("package-macos")!.result).toBe("success");
    const failedSelection = await select("pull_request", null);
    expect(failedSelection.run.jobs.get("windows-tests")!.instances.length).toBeGreaterThan(0);
  });
});

describe("ci.yml: concurrency groups", () => {
  const group = workflow.concurrency!.group!;
  const cancel = workflow.concurrency!["cancel-in-progress"]!;
  const status = { cancelled: false, success: true, failure: false };
  const of = (github: Record<string, Value>) => ({
    group: String(interpolateValue(group, { github }, status)),
    cancel: interpolateValue(cancel, { github }, status),
  });

  test("three rapid pushes, a schedule and a dispatch each keep a group of their own and cancel nothing", () => {
    const runs = [
      of({ event_name: "push", run_id: "11", ref: "refs/heads/main" }),
      of({ event_name: "push", run_id: "12", ref: "refs/heads/main" }),
      of({ event_name: "push", run_id: "13", ref: "refs/heads/main" }),
      of({ event_name: "schedule", run_id: "14", ref: "refs/heads/main" }),
      of({ event_name: "workflow_dispatch", run_id: "15", ref: "refs/heads/main" }),
    ];
    expect(new Set(runs.map((r) => r.group)).size).toBe(5);
    for (const r of runs) expect(r.cancel).toBe(false);
  });

  test("only successive heads of one pull request share a group and cancel", () => {
    const first = of({ event_name: "pull_request", run_id: "21", ref: "refs/pull/7/merge" });
    const second = of({ event_name: "pull_request", run_id: "22", ref: "refs/pull/7/merge" });
    const other = of({ event_name: "pull_request", run_id: "23", ref: "refs/pull/8/merge" });
    expect(first.group).toBe(second.group);
    expect(first.cancel).toBe(true);
    expect(other.group).not.toBe(first.group);
  });
});

describe.skipIf(!POSIX)("test-timings.sh folds the latest green scheduled complete run", () => {
  test("a newer partial push and a scheduled run without a green full-suite are passed over", () => {
    const repo = mkTemp("o2b-timings-");
    const bin = join(repo, "bin");
    mkdirSync(bin);
    mkdirSync(join(repo, ".github/scripts"), { recursive: true });
    for (const f of ["test-timings.sh"])
      writeFileSync(
        join(repo, ".github/scripts", f),
        readFileSync(join(ROOT, ".github/scripts", f)),
      );
    mkdirSync(join(repo, "scripts"));
    writeFileSync(
      join(repo, "scripts/test-timings.ts"),
      readFileSync(join(ROOT, "scripts/test-timings.ts")),
    );
    mkdirSync(join(repo, "tests"));
    for (const f of ["a", "b"]) writeFileSync(join(repo, `tests/${f}.test.ts`), "");
    writeFileSync(
      join(repo, ".github/linux-test-timings.json"),
      JSON.stringify({ version: 1, files: { "tests/a.test.ts": 10 } }),
    );
    spawnSync("git", ["init", "-q"], { cwd: repo });
    spawnSync("git", ["add", "."], { cwd: repo });
    // The stub answers by the filters it is given: a push run 900 is newer
    // than every scheduled run, run 850 is scheduled but its gate failed,
    // run 800 is the latest scheduled run with a green full-suite.
    writeFileSync(
      join(bin, "gh"),
      `#!/usr/bin/env bash
echo "$*" >> "${repo}/gh.log"
case "$1 $2" in
  "run list")
    case "$*" in *"--event schedule"*) echo 850; echo 800 ;; *) echo 900 ;; esac ;;
  "run view")
    case "$3" in 850) echo 0 ;; 800) echo 1 ;; *) echo 1 ;; esac ;;
  "run download")
    dir=""; while [ "$#" -gt 0 ]; do [ "$1" = "--dir" ] && dir="$2"; shift; done
    mkdir -p "$dir/linux-timings-1"
    echo '{"version":1,"files":{"tests/b.test.ts":40}}' > "$dir/linux-timings-1/t.json" ;;
esac
`,
    );
    chmodSync(join(bin, "gh"), 0o755);
    const run = spawnSync("bash", [".github/scripts/test-timings.sh", "linux"], {
      cwd: repo,
      encoding: "utf8",
      env: {
        PATH: `${bin}:${dirname(process.execPath)}:${process.env["PATH"] ?? ""}`,
        TMPDIR: repo,
      },
    });
    expect(run.stdout).toContain(".github/test-timings/linux/800.json");
    const log = readFileSync(join(repo, "gh.log"), "utf8");
    expect(log).toContain("--event schedule");
    expect(log).not.toContain("--event push");
    expect(log).toContain("run download 800");
    expect(
      JSON.parse(readFileSync(join(repo, ".github/test-timings/linux/800.json"), "utf8")).files,
    ).toEqual({ "tests/b.test.ts": 40 });
    expect(
      JSON.parse(readFileSync(join(repo, ".github/linux-test-timings.json"), "utf8")).files,
    ).toEqual({ "tests/a.test.ts": 10 });
  });
});
