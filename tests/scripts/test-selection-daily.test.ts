/**
 * The failed scheduled run is the only signal. Its verdict is red for any
 * complete result but success, whatever the audit does; the audit runs
 * only then, keeps its evidence inside the run, reads GitHub with GET
 * requests only, records every failed job name, collects failures from
 * parallel JUnit reports, treats a watchdog stop as suspects only and
 * never fabricates a file failure.
 */

import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { hostPlatform, runAudit } from "../../scripts/test-selection/audit/audit.ts";
import { buildRecord, shardEvidence } from "../../scripts/test-selection/audit/evidence.ts";
import { fetchTransport, listMainRuns } from "../../scripts/test-selection/audit/github.ts";
import { Replayer } from "../../scripts/test-selection/audit/replay.ts";
import { scheduledVerdict, shouldAudit } from "../../scripts/test-selection/audit/verdict.ts";
import { readJobs } from "../../scripts/test-selection-audit.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runShellCase } from "../helpers/shell-case.ts";
import {
  apiDouble,
  failuresDir,
  initRepo,
  commit,
  projectFiles,
  REPOSITORY,
  writeFiles,
} from "../helpers/audit-history.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();
const ROOT = join(import.meta.dir, "../..");
const AUDIT_CLI = join(ROOT, "scripts/test-selection-audit.ts");
const PLATFORM = hostPlatform();
const HEAD = "a".repeat(40);

function cli(args: ReadonlyArray<string>) {
  return spawnSync(process.execPath, [AUDIT_CLI, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    windowsHide: true,
  });
}

describe("the scheduled verdict", () => {
  const cases: ReadonlyArray<[string, string, boolean]> = [
    ["schedule", "success", true],
    ["schedule", "failure", false],
    ["schedule", "cancelled", false],
    ["schedule", "skipped", false],
    ["schedule", "", false],
    ["push", "failure", true],
    ["pull_request", "", true],
  ];

  test.each(cases)("%s with a complete result %p passes: %p", (event, result, pass) => {
    expect(scheduledVerdict(event, result).pass).toBe(pass);
    const run = cli(["verdict", "--event", event, "--full-suite", result]);
    expect(run.status).toBe(pass ? 0 : 1);
  });

  test("a missing complete result stays red even when the audit itself failed", () => {
    const audit = cli(["--platform", PLATFORM]);
    expect(audit.status).toBe(2);
    expect(cli(["verdict", "--event", "schedule"]).status).toBe(1);
    expect(cli(["verdict", "--event", "schedule", "--full-suite", "failure"]).status).toBe(1);
  });

  test("the audit runs only on a scheduled run without a complete success", () => {
    expect(shouldAudit("schedule", "failure")).toBe(true);
    expect(shouldAudit("schedule", undefined)).toBe(true);
    expect(shouldAudit("schedule", "success")).toBe(false);
    expect(shouldAudit("push", "failure")).toBe(false);
    expect(shouldAudit("workflow_dispatch", "failure")).toBe(false);
    expect(cli(["should-audit", "--event", "schedule", "--full-suite", "success"]).stdout).toBe(
      "false\n",
    );
    expect(cli(["should-audit", "--event", "schedule", "--full-suite", "failure"]).stdout).toBe(
      "true\n",
    );
    expect(cli(["should-audit", "--event", "push", "--full-suite", "failure"]).stdout).toBe(
      "false\n",
    );
  });
});

describe("failure evidence", () => {
  test("parallel JUnit reports keep each failed file's identity", () => {
    const root = mkTemp("o2b-daily-junit-");
    const project = join(root, "project");
    const files: Record<string, string> = {};
    for (const [name, value] of [
      ["a", 1],
      ["b", 2],
      ["c", 3],
      ["d", 1],
    ] as const) {
      files[`tests/${name}.test.ts`] =
        `import { expect, test } from "bun:test";\ntest("${name} is one", async () => {\n  await Bun.sleep(20);\n  expect(${value}).toBe(1);\n});\n`;
    }
    writeFiles(project, files);
    const junit = join(root, "junit");
    mkdirSync(junit);
    const batches = [
      ["./tests/a.test.ts", "./tests/b.test.ts"],
      ["./tests/c.test.ts", "./tests/d.test.ts"],
    ];
    let status = 0;
    for (const [index, batch] of batches.entries()) {
      const run = spawnSync(
        process.execPath,
        [
          "test",
          "--parallel=2",
          ...batch,
          "--reporter=junit",
          `--reporter-outfile=${join(junit, `batch-${index + 1}.xml`)}`,
        ],
        { cwd: project, windowsHide: true },
      );
      status ||= run.status ?? 1;
    }
    const evidence = shardEvidence({
      platform: PLATFORM,
      shard: 2,
      mode: "affected",
      junitDir: junit,
      exitCode: status,
    });
    expect(evidence.complete).toBe(true);
    expect(evidence.observed).toEqual(
      ["a", "b", "c", "d"].map((name) => ({ file: `tests/${name}.test.ts`, count: 1 })),
    );
    expect(evidence.failures).toEqual([
      { file: "tests/b.test.ts", tests: [{ id: "b is one", kind: "AssertionError" }] },
      { file: "tests/c.test.ts", tests: [{ id: "c is one", kind: "AssertionError" }] },
    ]);
  });

  test("a watchdog stop makes in-flight files suspects only", () => {
    const root = mkTemp("o2b-daily-watchdog-");
    const inflight = join(root, "inflight");
    writeFiles(inflight, {
      "101.txt": "running tests/slow.test.ts test #3 (2026-01-01T00:00:00.000Z)\n",
      "102.txt": "loading tests/stuck.test.ts (2026-01-01T00:00:00.000Z)\n",
      "103.txt": "idle after tests/done.test.ts test #2 (2026-01-01T00:00:00.000Z)\n",
    });
    const evidence = shardEvidence({
      platform: PLATFORM,
      shard: 1,
      mode: "full",
      junitDir: join(root, "no-reports"),
      exitCode: 124,
      inflightDir: inflight,
    });
    expect(evidence.complete).toBe(false);
    expect(evidence.failures).toEqual([]);
    expect(evidence.suspects).toEqual(["tests/slow.test.ts", "tests/stuck.test.ts"]);
    expect(evidence.problems).toContain("the watchdog stopped the run");
  });

  test("a crash or an unreadable report never becomes a file failure", () => {
    const root = mkTemp("o2b-daily-crash-");
    const junit = join(root, "junit");
    writeFiles(junit, {
      "batch-1.xml":
        '<?xml version="1.0"?><testsuites><testsuite name="tests/a.test.ts" file="tests/a.test.ts">',
    });
    const evidence = shardEvidence({
      platform: PLATFORM,
      shard: 1,
      mode: "full",
      junitDir: junit,
      exitCode: 1,
    });
    expect(evidence.complete).toBe(false);
    expect(evidence.failures).toEqual([]);
    expect(evidence.problems.join("\n")).toContain("unreadable report");
    const record = buildRecord({
      identity: {
        repository: REPOSITORY,
        workflow: "ci",
        event: "schedule",
        runId: "1",
        attempt: "1",
        head: HEAD,
      },
      planBytes: null,
      envelopeBytes: null,
      shards: [evidence],
      results: { "validate-tests": "failure" },
    });
    expect(record.effective.mode).toBe("full");
    expect(record.platforms[PLATFORM].failed).toEqual([]);
    expect(record.platforms[PLATFORM].runnerComplete).toBe(false);
  });
});

describe("the evidence commands as the workflow calls them", () => {
  const EVIDENCE_CLI = join(ROOT, "scripts/test-selection-evidence.ts");

  test("a shard whose exit status was not captured still records incomplete evidence", () => {
    const root = mkTemp("o2b-daily-cli-");
    const out = join(root, "evidence-shard.json");
    const run = spawnSync(
      process.execPath,
      [
        EVIDENCE_CLI,
        "shard",
        "--platform",
        "linux",
        "--shard",
        "3",
        "--mode",
        "full",
        "--junit-dir",
        join(root, "junit"),
        "--exit-code",
        "unknown",
        "--out",
        out,
      ],
      { encoding: "utf8", windowsHide: true },
    );
    expect(run.status).toBe(0);
    const evidence = JSON.parse(readFileSync(out, "utf8")) as {
      complete: boolean;
      problems: string[];
      failures: unknown[];
    };
    expect(evidence.complete).toBe(false);
    expect(evidence.failures).toEqual([]);
    expect(evidence.problems).toContain("the runner exit status is unknown");
  });

  test("the record reads the needs context from a file and marks a missing plan as a fallback", () => {
    const root = mkTemp("o2b-daily-record-");
    writeFiles(root, {
      "needs.json": JSON.stringify({ changes: { result: "failure", outputs: {} } }),
    });
    const out = join(root, "record.json");
    const run = spawnSync(
      process.execPath,
      [
        EVIDENCE_CLI,
        "record",
        ...["--plan", "absent", "--envelope", "absent", "--shards-dir", join(root, "none")],
        ...["--results", join(root, "needs.json"), "--out", out],
        ...[
          "--repository",
          REPOSITORY,
          "--workflow",
          "ci",
          "--event",
          "schedule",
          "--run-id",
          "7",
          "--attempt",
          "1",
          "--head",
          HEAD,
        ],
      ],
      { encoding: "utf8", windowsHide: true },
    );
    expect(run.status).toBe(0);
    const record = JSON.parse(readFileSync(out, "utf8")) as {
      status: string;
      effective: { mode: string };
      auxiliary: Record<string, string>;
      platforms: { linux: { runnerComplete: boolean; observed: unknown[] } };
    };
    expect(record.status).toBe("recorded");
    expect(record.effective.mode).toBe("full");
    expect(record.auxiliary).toEqual({ changes: "failure" });
    expect(record.platforms.linux.runnerComplete).toBe(false);
    expect(record.platforms.linux.observed).toEqual([]);
  });
});

describe.skipIf(process.platform === "win32")("the evidence job names a push's base", () => {
  const job = (
    Bun.YAML.parse(readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8")) as {
      jobs: Record<string, { steps: Array<{ name?: string; run?: string }> }>;
    }
  ).jobs["evidence"]!;
  const script = job.steps.find((step) => step.name === "Record the run's evidence")!.run!;

  async function recordedBase(event: string, before: string): Promise<string | null> {
    const temp = mkTemp("o2b-daily-evidence-job-");
    const run = await runShellCase(script, {
      shell: "bash",
      cwd: ROOT,
      env: {
        PATH: `${dirname(process.execPath)}:${process.env["PATH"] ?? ""}`,
        HOME: temp,
        RUNNER_TEMP: temp,
        NEEDS: JSON.stringify({ changes: { result: "failure", outputs: {} } }),
        EVENT: event,
        BEFORE: before,
        GITHUB_SHA: HEAD,
        GITHUB_EVENT_NAME: event,
      },
      timeoutMs: CLI_SPAWN_BUDGET_MS,
    });
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: "" });
    const record = JSON.parse(readFileSync(join(temp, "test-selection-evidence.json"), "utf8")) as {
      base: string | null;
    };
    return record.base;
  }

  test("a push without a verified plan still records its before commit as the base", async () => {
    expect(await recordedBase("push", "b".repeat(40))).toBe("b".repeat(40));
  });

  test("a new branch's zero before and any other event record no base", async () => {
    expect(await recordedBase("push", "0".repeat(40))).toBeNull();
    expect(await recordedBase("schedule", "")).toBeNull();
  });
});

describe("the audit stays inside its run", () => {
  const restore: Array<() => void> = [];
  afterEach(() => {
    for (const undo of restore.splice(0)) undo();
  });

  test("failed job names without a file are recorded, and suspects are never replayed", async () => {
    const root = mkTemp("o2b-daily-jobs-");
    const repo = join(root, "repo");
    initRepo(repo);
    const head = commit(repo, projectFiles(1), "baseline");
    const replayer = new Replayer({
      repo,
      tempParent: join(root, "temp"),
      install: null,
      test: () => ["unused"],
    });
    const transport = apiDouble([]);
    const out = join(root, "out");
    try {
      const result = await runAudit(
        {
          repository: REPOSITORY,
          runId: "900",
          head,
          platform: PLATFORM,
          failuresDir: failuresDir(root, PLATFORM, [], ["tests/slow.test.ts"]),
          jobs: [
            "package (macOS)",
            "validate (static)",
            "MCP tests (shared mode)",
            "validate-python",
          ],
          good: head,
          out,
          transport,
          repo,
          replay: { tempParent: join(root, "temp"), install: null, test: () => ["unused"] },
        },
        replayer,
      );
      expect(result.jobs.map((job) => [job.job, job.verdict, job.reason])).toEqual([
        ["package (macOS)", "unattributed", "no file-level replay for this job"],
        ["validate (static)", "unattributed", "no file-level replay for this job"],
        ["MCP tests (shared mode)", "unattributed", "no file-level replay for this job"],
        ["validate-python", "unattributed", "no file-level replay for this job"],
      ]);
      expect(result.verdicts).toEqual([
        {
          platform: PLATFORM,
          file: "tests/slow.test.ts",
          verdict: "unattributed",
          reason: "a suspect only: it was in flight when the run stopped",
        },
      ]);
      expect(replayer.installs.size).toBe(0);
    } finally {
      replayer.close();
    }
    expect(readdirSync(out).toSorted()).toEqual(["selection-audit.json", "summary.md"]);
    expect(readFileSync(join(out, "summary.md"), "utf8")).toContain("package (macOS)");
    expect(
      transport.requests.every(
        (path) => path.startsWith("/repos/") || path.startsWith("https://api.github.com/"),
      ),
    ).toBe(true);
  });

  test("the production transport only reads", async () => {
    const seen: Array<{ url: string; method: string }> = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(url), method: init?.method ?? "GET" });
      return new Response("{}", { status: 403 });
    }) as typeof fetch;
    restore.push(() => {
      globalThis.fetch = original;
    });
    await expect(listMainRuns(fetchTransport("token"), REPOSITORY, "push")).rejects.toThrow(
      "answered 403",
    );
    expect(seen).toEqual([
      {
        url: `https://api.github.com/repos/${REPOSITORY}/actions/workflows/ci.yml/runs?branch=main&event=push&per_page=100&page=1`,
        method: "GET",
      },
    ]);
  });

  test("no audit source can write to GitHub or publish", () => {
    const dir = join(ROOT, "scripts/test-selection/audit");
    const sources = [
      join(ROOT, "scripts/test-selection-audit.ts"),
      join(ROOT, "scripts/test-selection-evidence.ts"),
      ...readdirSync(dir).map((name) => join(dir, name)),
    ];
    for (const source of sources) {
      const text = readFileSync(source, "utf8");
      expect({
        source,
        writes: /method:\s*"(POST|PUT|PATCH|DELETE)"|\bgh (issue|pr|release|api)\b/.test(text),
      }).toEqual({
        source,
        writes: false,
      });
    }
  });

  test("the daily audit job has read-only permissions and runs only this audit", () => {
    const workflow = Bun.YAML.parse(
      readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8"),
    ) as {
      jobs: Record<
        string,
        { permissions?: Record<string, string>; if?: string; steps?: Array<{ run?: string }> }
      >;
    };
    const job = workflow.jobs["daily-audit"];
    expect(job).toBeDefined();
    expect(
      Object.values(job!.permissions ?? {}).every((level) => level === "read" || level === "none"),
    ).toBe(true);
    expect(job!.if ?? "").toContain("schedule");
    const runs = (job!.steps ?? []).map((step) => step.run ?? "").join("\n");
    expect(runs).toContain("scripts/test-selection-audit.ts");
    expect(/\bgh (issue|pr|release)\b|-X (POST|PUT|PATCH|DELETE)/.test(runs)).toBe(false);
  });

  test.skipIf(process.platform === "win32")(
    "the workflow's scheduled verdict is red for every complete result but success and never reads the audit",
    async () => {
      const workflow = Bun.YAML.parse(
        readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8"),
      ) as {
        jobs: Record<
          string,
          {
            needs?: string | string[];
            if?: string;
            steps?: Array<{ if?: string; run?: string; env?: Record<string, string> }>;
          }
        >;
      };
      const verdicts = Object.entries(workflow.jobs).filter(
        ([id, job]) =>
          id !== "daily-audit" &&
          (job.if ?? "").includes("github.event_name == 'schedule'") &&
          [job.needs ?? []].flat().includes("full-suite"),
      );
      expect(verdicts.map(([id]) => id)).toHaveLength(1);
      const [, job] = verdicts[0]!;
      expect([job.needs ?? []].flat()).not.toContain("daily-audit");
      expect(job.if?.replace(/\s+/g, "")).toContain("always()");
      const steps = (job.steps ?? []).filter((step) => step.run !== undefined);
      expect(steps.length).toBeGreaterThan(0);
      for (const step of steps) {
        const reads = JSON.stringify(step);
        expect(reads).not.toContain("daily-audit");
        expect(reads).not.toContain("selection-audit");
      }
      const outcome = async (result: string): Promise<boolean> => {
        for (const step of steps) {
          const env: Record<string, string | undefined> = { ...process.env };
          for (const [name, value] of Object.entries(step.env ?? {})) {
            env[name] = value.replace("${{ needs.full-suite.result }}", result);
          }
          const run = await runShellCase(step.run!, { shell: "bash", shellArgs: ["-e"], env });
          if (run.status !== 0) return false;
        }
        return true;
      };
      expect(await outcome("success")).toBe(true);
      for (const result of ["failure", "cancelled", "skipped", ""])
        expect(await outcome(result)).toBe(false);
    },
  );

  test("failed jobs are read from the needs context as the workflow passes it", () => {
    const root = mkTemp("o2b-daily-needs-");
    const path = join(root, "needs.json");
    writeFiles(root, {
      "needs.json": JSON.stringify({
        "full-suite": { result: "failure", outputs: {} },
        "package-macos": { result: "failure", outputs: {} },
        "validate-tests": { result: "success", outputs: {} },
        "recover-linux": { result: "skipped", outputs: {} },
        "validate-python": { result: "cancelled", outputs: {} },
      }),
    });
    expect(readJobs(path)).toEqual(["full-suite", "package-macos", "validate-python"]);
  });
});
