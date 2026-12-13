/**
 * The audit's replay is bounded and gives `unattributed` with a reason
 * whenever the evidence or the budget does not carry a verdict: no or an
 * equal baseline, a baseline failure, a new file, missing records, broken
 * history, an inconsistent replay, a failed install, an unsupported
 * context, the eleventh pair, the thirty-first push and every exhausted
 * budget. Each revision is installed once, with its own scripts first on
 * PATH, and nothing it started outlives it, also when it is interrupted.
 */

import { afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  hostPlatform,
  runAudit,
  type AuditOptions,
} from "../../scripts/test-selection/audit/audit.ts";
import type { ExecutionRecord, FileFailure } from "../../scripts/test-selection/audit/evidence.ts";
import {
  Replayer,
  type ReplayBudgets,
  type ReplayOptions,
} from "../../scripts/test-selection/audit/replay.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import {
  apiDouble,
  type ApiRun,
  buildHistory,
  commit,
  execution,
  failuresDir,
  git,
  gone,
  HANG_TEST,
  HANG_TEST_TEXT,
  type History,
  initRepo,
  OTHER_TEST,
  omittingRecords,
  PATH_TEST,
  projectFiles,
  pushRecord,
  pushRuns,
  REPOSITORY,
  VALUE_FAILURE,
  VALUE_TEST,
} from "../helpers/audit-history.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();
const PLATFORM = hostPlatform();
const QUICK_INSTALL = (): string[] => [process.execPath, "-e", "0"];
const REPLAY_TEST = (_dir: string, file: string, report: string): string[] => [
  process.execPath,
  "test",
  `./${file}`,
  "--reporter=junit",
  `--reporter-outfile=${report}`,
];
const VALUE_ONLY: ReadonlyArray<FileFailure> = [{ file: VALUE_TEST, tests: VALUE_FAILURE }];

let history: History;
beforeAll(() => {
  history = buildHistory(join(mkTemp("o2b-replay-repo-"), "repo"));
});

const open: Replayer[] = [];
afterEach(() => {
  for (const replayer of open.splice(0)) replayer.close();
});

function newReplayer(repo: string, overrides: Partial<ReplayOptions> = {}): Replayer {
  const made = new Replayer({
    repo,
    tempParent: mkTemp("o2b-replay-temp-"),
    install: QUICK_INSTALL,
    test: REPLAY_TEST,
    ...overrides,
  });
  open.push(made);
  return made;
}

interface Scenario {
  readonly repo?: string;
  readonly head?: string;
  readonly good?: string;
  readonly runs?: ReadonlyArray<ApiRun>;
  readonly failures?: ReadonlyArray<FileFailure>;
  readonly platform?: "linux" | "windows";
  readonly runner?: AuditOptions["runner"];
  readonly replay?: Partial<ReplayOptions>;
}

async function audit(scenario: Scenario = {}) {
  const root = mkTemp("o2b-replay-out-");
  const repo = scenario.repo ?? history.repo;
  const platform = scenario.platform ?? PLATFORM;
  const made = newReplayer(repo, scenario.replay);
  const transport = apiDouble(scenario.runs ?? pushRuns(history, omittingRecords(history)));
  const result = await runAudit(
    {
      repository: REPOSITORY,
      runId: "900",
      head: scenario.head ?? history.push3,
      platform,
      failuresDir: failuresDir(root, platform, scenario.failures ?? VALUE_ONLY),
      jobs: [],
      ...(scenario.good === undefined ? {} : { good: scenario.good }),
      out: join(root, "out"),
      transport,
      repo,
      replay: { tempParent: made.root, install: QUICK_INSTALL, test: REPLAY_TEST },
      ...(scenario.runner === undefined ? {} : { runner: scenario.runner }),
    },
    made,
  );
  return { result, transport, made };
}

function reasonOf(result: Awaited<ReturnType<typeof audit>>["result"], file = VALUE_TEST): string {
  const verdict = result.verdicts.find((entry) => entry.file === file)!;
  expect(verdict.verdict).toBe("unattributed");
  return verdict.reason ?? "";
}

describe("a reproducible transition is attributed to its adjacent push", () => {
  test("baseline pass, matching head failure and conclusive push results", async () => {
    const records = {
      push1: pushRecord({
        runId: 101,
        base: history.good,
        head: history.push1,
        mode: "affected",
        selected: [VALUE_TEST],
        linux: execution({ observed: [VALUE_TEST] }),
      }),
      push2: pushRecord({
        runId: 102,
        base: history.push1,
        head: history.push2,
        mode: "affected",
        selected: [VALUE_TEST],
        linux: execution({ observed: [VALUE_TEST], failed: VALUE_ONLY }),
      }),
      push3: pushRecord({
        runId: 103,
        base: history.push2,
        head: history.push3,
        mode: "none",
        selected: [],
        linux: execution({}),
      }),
    };
    const { result, made } = await audit({ good: history.good, runs: pushRuns(history, records) });
    expect(result.verdicts).toEqual([
      {
        platform: PLATFORM,
        file: VALUE_TEST,
        verdict: "selected",
        push: { runId: "102", attempt: "1", base: history.push1, head: history.push2 },
      },
    ]);
    // Conclusive recorded results replace replays at the push heads between.
    expect([...made.installs.keys()].toSorted()).toEqual([history.good, history.push3].toSorted());
  });

  test("a failure only one platform shows is detected on that native platform", async () => {
    const repo = join(mkTemp("o2b-replay-native-"), "repo");
    initRepo(repo);
    const files = projectFiles(1);
    const good = commit(repo, files, "baseline");
    const broken = commit(
      repo,
      {
        [VALUE_TEST]: files[VALUE_TEST]!.replace(
          "expect(value).toBe(1);",
          'expect(process.platform === "win32" ? value + 1 : value).toBe(1);',
        ),
      },
      "breaks the value on one platform",
    );
    const runs: ApiRun[] = [
      {
        id: 201,
        event: "push",
        head: broken,
        createdAt: "2026-01-02T00:00:00Z",
        record: pushRecord({
          runId: 201,
          base: good,
          head: broken,
          mode: "affected",
          selected: [OTHER_TEST],
          linux: execution({ observed: [OTHER_TEST] }),
        }),
      },
    ];
    const windows = await audit({ repo, head: broken, good, runs, platform: "windows" });
    if (process.platform === "win32") {
      expect(windows.result.verdicts[0]!.verdict).toBe("missed");
    } else {
      expect(reasonOf(windows.result)).toContain("needs a native windows runner");
      expect(windows.made.installs.size).toBe(0);
      // The same failure claimed for this platform does not reproduce here.
      const here = await audit({ repo, head: broken, good, runs, platform: PLATFORM });
      expect(reasonOf(here.result)).toBe("the failure did not reproduce at the head");
    }
  });
});

describe("unattributed with a reason", () => {
  test("no baseline: none given and no trusted green complete run in the history", async () => {
    const { result } = await audit({ runs: [] });
    expect(reasonOf(result)).toBe("no good baseline");
    expect(result.good.reason).toBe("no earlier trusted green complete main run");
  });

  test("a baseline found in the history must be an ancestor with one green full-suite job", async () => {
    const runs: ApiRun[] = [
      ...pushRuns(history, omittingRecords(history)),
      { id: 300, event: "schedule", head: history.good, createdAt: "2026-01-01T12:00:00Z" },
      {
        id: 301,
        event: "schedule",
        head: history.push1,
        createdAt: "2026-01-02T12:00:00Z",
        jobs: [{ name: "full-suite", status: "completed", conclusion: "skipped" }],
      },
    ];
    const { result } = await audit({ runs });
    expect(result.good).toEqual({ revision: history.good, source: "run 300" });
    expect(result.verdicts[0]!.verdict).toBe("missed");
  });

  test("the baseline equals the head", async () => {
    expect(reasonOf((await audit({ good: history.push3 })).result)).toBe(
      "the baseline equals the head",
    );
  });

  test("the file fails at the baseline", async () => {
    expect(reasonOf((await audit({ good: history.push2 })).result)).toBe(
      "the file fails at the baseline",
    );
  });

  test("a newly added file has no passing baseline", async () => {
    const repo = join(mkTemp("o2b-replay-new-"), "repo");
    initRepo(repo);
    const good = commit(repo, projectFiles(1), "baseline");
    const head = commit(
      repo,
      {
        "tests/new.test.ts":
          'import { test } from "bun:test";\ntest("new", () => { throw new Error("x"); });\n',
      },
      "adds a test",
    );
    const { result } = await audit({
      repo,
      head,
      good,
      failures: [{ file: "tests/new.test.ts", tests: [{ id: "new", kind: "Error" }] }],
    });
    expect(reasonOf(result, "tests/new.test.ts")).toBe("the file is absent at the baseline");
  });

  test("a push between left no record", async () => {
    const runs = pushRuns(history, omittingRecords(history)).map((run) =>
      run.id === 102 ? { ...run, record: undefined } : run,
    );
    expect(reasonOf((await audit({ good: history.good, runs })).result)).toContain(
      "left no execution record",
    );
  });

  test("the recorded ranges do not continue each other", async () => {
    const records = omittingRecords(history);
    const broken = {
      ...records,
      push2: { ...records.push2, base: history.push2a } as ExecutionRecord,
    };
    expect(
      reasonOf((await audit({ good: history.good, runs: pushRuns(history, broken) })).result),
    ).toBe(`no main push run tested ${history.push2a}`);
  });

  test("the failure does not reproduce at the head", async () => {
    const { result } = await audit({
      good: history.good,
      failures: [{ file: OTHER_TEST, tests: [{ id: "other holds", kind: "AssertionError" }] }],
    });
    expect(reasonOf(result, OTHER_TEST)).toBe("the failure did not reproduce at the head");
  });

  test("a historical pass contradicted by the replay", async () => {
    const passed = execution({ observed: [VALUE_TEST] });
    const records = {
      push1: pushRecord({
        runId: 101,
        base: history.good,
        head: history.push1,
        mode: "affected",
        selected: [VALUE_TEST],
        linux: passed,
      }),
      push2: pushRecord({
        runId: 102,
        base: history.push1,
        head: history.push2,
        mode: "affected",
        selected: [VALUE_TEST],
        linux: passed,
      }),
      push3: pushRecord({
        runId: 103,
        base: history.push2,
        head: history.push3,
        mode: "affected",
        selected: [VALUE_TEST],
        linux: passed,
      }),
    };
    expect(
      reasonOf((await audit({ good: history.good, runs: pushRuns(history, records) })).result),
    ).toBe("a historical pass is contradicted by the replay");
  });

  test("a failed install", async () => {
    const { result } = await audit({
      good: history.good,
      replay: { install: () => [process.execPath, "-e", "process.exit(3)"] },
    });
    expect(reasonOf(result)).toContain("baseline: installing");
  });

  test("an unsupported context", async () => {
    const { result, made } = await audit({
      good: history.good,
      runner: { expected: "0.0.1", actual: Bun.version },
    });
    expect(reasonOf(result)).toBe(`unsupported context: Bun ${Bun.version}, CI uses 0.0.1`);
    expect(made.installs.size).toBe(0);
  });

  test("the eleventh failed file", async () => {
    const failures = Array.from({ length: 11 }, (_, index) => ({
      file: `tests/missing-${String(index).padStart(2, "0")}.test.ts`,
      tests: [{ id: "x", kind: "Error" }],
    }));
    const { result } = await audit({ good: history.good, failures });
    expect(result.verdicts).toHaveLength(11);
    expect(
      result.verdicts
        .slice(0, 10)
        .every((entry) => entry.reason === "the file is absent at the baseline"),
    ).toBe(true);
    expect(result.verdicts[10]!.reason).toBe("more than 10 failed files");
  });

  test("the thirty-first push range", async () => {
    const repo = join(mkTemp("o2b-replay-long-"), "repo");
    initRepo(repo);
    const good = commit(repo, projectFiles(1), "baseline");
    const runs: ApiRun[] = [];
    let base = good;
    for (let index = 1; index <= 31; index += 1) {
      const head =
        index === 31
          ? commit(
              repo,
              { "src/value.ts": "export const value: number = 2;\n" },
              "breaks the value",
            )
          : commit(repo, { "notes.md": `push ${index}\n` }, `push ${index}`);
      runs.push({
        id: 400 + index,
        event: "push",
        head,
        createdAt: `2026-02-01T00:${String(index).padStart(2, "0")}:00Z`,
        record: pushRecord({
          runId: 400 + index,
          base,
          head,
          mode: "affected",
          selected: [OTHER_TEST],
          linux: execution({ observed: [OTHER_TEST] }),
        }),
      });
      base = head;
    }
    expect(reasonOf((await audit({ repo, head: base, good, runs })).result)).toBe(
      "the history spans more than 30 push ranges",
    );
  });

  test("the time budget", async () => {
    const budgets: ReplayBudgets = { perCommandMs: 120_000, totalMs: 1, diskBytes: 5 * 1024 ** 3 };
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(reasonOf((await audit({ good: history.good, replay: { budgets } })).result)).toContain(
      "the audit time budget is exhausted",
    );
  });

  test("the temporary data budget", async () => {
    const budgets: ReplayBudgets = { perCommandMs: 120_000, totalMs: 600_000, diskBytes: 1 };
    expect(reasonOf((await audit({ good: history.good, replay: { budgets } })).result)).toContain(
      "the temporary data budget is exhausted",
    );
  });

  test("the per-file bound", async () => {
    const repo = join(mkTemp("o2b-replay-hang-"), "repo");
    initRepo(repo);
    const good = commit(repo, { ...projectFiles(1), [HANG_TEST]: HANG_TEST_TEXT }, "baseline");
    const pidFile = join(mkTemp("o2b-replay-pid-"), "pid");
    const budgets: ReplayBudgets = {
      perCommandMs: 3_000,
      totalMs: 600_000,
      diskBytes: 5 * 1024 ** 3,
    };
    const { result } = await audit({
      repo,
      head: commit(repo, { "notes.md": "later\n" }, "later"),
      good,
      failures: [{ file: HANG_TEST, tests: [{ id: "hangs", kind: "Error" }] }],
      replay: { budgets, env: { ...process.env, HANG_PID_FILE: pidFile } },
    });
    expect(reasonOf(result, HANG_TEST)).toContain("exceeded the 3000 ms bound");
    const pid = Number(readFileSync(pidFile, "utf8"));
    expect(await gone(pid)).toBe(true);
  });
});

describe("installation, PATH and cleanup", () => {
  test("each revision is installed once however many files replay there", async () => {
    const { result, made } = await audit({
      good: history.good,
      failures: [
        ...VALUE_ONLY,
        { file: OTHER_TEST, tests: [{ id: "other holds", kind: "AssertionError" }] },
      ],
    });
    expect(result.verdicts.map((entry) => entry.verdict)).toEqual(["unattributed", "missed"]);
    expect(made.installs.size).toBeGreaterThan(1);
    expect([...made.installs.values()].every((count) => count === 1)).toBe(true);
    expect(result.installs).toEqual(Object.fromEntries(made.installs));
  });

  test("a revision's own scripts come first on PATH and the registry install is required", async () => {
    const made = newReplayer(history.repo);
    expect(await made.run(history.good, PATH_TEST)).toEqual({ kind: "pass" });
    // The same file run without that PATH fails, so the check can tell.
    const root = mkTemp("o2b-replay-plain-");
    git(root, "clone", "--quiet", history.repo, join(root, "c"));
    const plain = spawnSync(process.execPath, ["test", `./${PATH_TEST}`], {
      cwd: join(root, "c"),
      windowsHide: true,
    });
    expect(plain.status).not.toBe(0);
  });

  test("closing removes the temporary root and every child it started", async () => {
    const repo = join(mkTemp("o2b-replay-close-"), "repo");
    initRepo(repo);
    const good = commit(repo, { [HANG_TEST]: HANG_TEST_TEXT }, "hang");
    const pidFile = join(mkTemp("o2b-replay-pid-"), "pid");
    const made = newReplayer(repo, { env: { ...process.env, HANG_PID_FILE: pidFile } });
    const running = made.run(good, HANG_TEST);
    while (!existsSync(pidFile) || readFileSync(pidFile, "utf8") === "") {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const pid = Number(readFileSync(pidFile, "utf8"));
    made.close();
    expect((await running).kind).toBe("exhausted");
    expect(await gone(pid)).toBe(true);
    expect(existsSync(made.root)).toBe(false);
  });

  test.skipIf(process.platform === "win32")(
    "an interrupted audit kills its children and leaves no temporary directory",
    async () => {
      const repo = join(mkTemp("o2b-replay-int-"), "repo");
      initRepo(repo);
      const good = commit(repo, { [HANG_TEST]: HANG_TEST_TEXT }, "hang");
      const head = commit(repo, { "notes.md": "later\n" }, "later");
      const root = mkTemp("o2b-replay-int-out-");
      const pidFile = join(root, "pid");
      const temp = join(root, "temp");
      const fixture = join(root, "api.json");
      writeFileSync(fixture, "{}");
      const jobs = join(root, "jobs.json");
      writeFileSync(jobs, "[]");
      const failures = failuresDir(root, PLATFORM, [
        { file: HANG_TEST, tests: [{ id: "hangs", kind: "Error" }] },
      ]);
      const cli = spawn(
        process.execPath,
        [
          join(import.meta.dir, "../../scripts/test-selection-audit.ts"),
          ...[
            "--repository",
            REPOSITORY,
            "--run-id",
            "900",
            "--head",
            head,
            "--platform",
            PLATFORM,
          ],
          ...["--failures", failures, "--jobs", jobs, "--good", good, "--out", join(root, "out")],
          ...[
            "--repo",
            repo,
            "--temp",
            temp,
            "--install-command",
            "none",
            "--api-fixture",
            fixture,
          ],
          ...["--bun-version", Bun.version],
        ],
        { env: { ...process.env, HANG_PID_FILE: pidFile }, stdio: "ignore" },
      );
      try {
        const until = Date.now() + 30_000;
        while (!existsSync(pidFile) || readFileSync(pidFile, "utf8") === "") {
          if (Date.now() > until) throw new Error("the replay never started");
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        const pid = Number(readFileSync(pidFile, "utf8"));
        const exited = new Promise<number | null>((resolve) =>
          cli.once("exit", (code) => resolve(code)),
        );
        cli.kill("SIGTERM");
        expect(await exited).toBe(143);
        expect(await gone(pid)).toBe(true);
        expect(readdirSync(temp)).toEqual([]);
      } finally {
        cli.kill("SIGKILL");
      }
    },
  );
});
