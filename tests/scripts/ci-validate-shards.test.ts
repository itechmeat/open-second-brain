/**
 * `.github/workflows/ci.yml`: the Linux gate `validate` is one check over a
 * static job, the Python job and the shards of the TypeScript suite, and
 * `.github/scripts/shard-coverage.sh` proves from the shards' uploads that
 * every assigned test file ran in exactly one shard. The verdict table of
 * the checks for each plan is `tests/scripts/test-selection-workflow.test.ts`.
 *
 * What a sharded gate can get wrong without any test going red: a matrix
 * that lists fewer shards than `--shard=k/N` cuts (a quarter of the suite
 * never runs), an aggregate that reads a cancelled or skipped shard as
 * passed, a static check that runs in every shard or in none, and a check
 * name `release.yml` waits for that no job carries any more.
 */

import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runShellCase, type ShellCaseResult } from "../helpers/shell-case.ts";
import { evaluate } from "../helpers/workflow-expressions.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const ROOT = resolve(import.meta.dir, "../..");
const WORKFLOW = join(ROOT, ".github/workflows/ci.yml");
const RELEASE = join(ROOT, ".github/workflows/release.yml");
const COVERAGE = join(ROOT, ".github/scripts/shard-coverage.sh");
const LINUX_TIMINGS = ".github/linux-test-timings.json";
const WINDOWS_SUITE = ".github/scripts/windows-tests.ts";

const STATIC_JOB = "validate-static";
const PYTHON_JOB = "validate-python";
const SHARDS_JOB = "validate-tests";
const AGGREGATE = "validate";
const VALIDATE_JOBS = [STATIC_JOB, PYTHON_JOB, SHARDS_JOB, AGGREGATE] as const;

interface Step {
  readonly name?: string;
  readonly id?: string;
  readonly if?: string;
  readonly run?: string;
  readonly shell?: string;
  readonly uses?: string;
  readonly with?: Record<string, unknown>;
  readonly env?: Record<string, string>;
  readonly parallel?: ReadonlyArray<Step>;
}

interface Job {
  readonly name?: string;
  readonly "runs-on"?: string;
  readonly needs?: string | string[];
  readonly if?: string;
  readonly env?: Record<string, string>;
  readonly strategy?: { readonly "fail-fast"?: boolean; readonly matrix?: { shard?: unknown } };
  readonly outputs?: Record<string, string>;
  readonly steps?: ReadonlyArray<Step>;
}

const jobs = (Bun.YAML.parse(readFileSync(WORKFLOW, "utf8")) as { jobs: Record<string, Job> }).jobs;

/** A job's steps with the members of a `parallel` group in place of the group. */
const steps = (id: string): ReadonlyArray<Step> =>
  (jobs[id]?.steps ?? []).flatMap((s) => s.parallel ?? [s]);

const needsOf = (job: Job): string[] => [job.needs ?? []].flat();

describe("ci.yml: validate is one check over its static job and its test shards", () => {
  // A complete run's matrix: the default of the slice mapping, with no
  // verified affected plan to read.
  const matrix = evaluate(
    String(jobs[SHARDS_JOB]?.strategy?.matrix?.shard).replace(/^\$\{\{|\}\}$/g, ""),
    { needs: { changes: { result: "success" }, plan: { result: "success", outputs: {} } } },
    { cancelled: false, success: true, failure: false },
  );
  const total = Array.isArray(matrix) ? matrix.length : 0;

  test("the complete matrix lists shards 1 to N and the suite is cut into exactly N", () => {
    expect(total).toBeGreaterThan(1);
    expect(matrix).toEqual(Array.from({ length: total }, (_, i) => i + 1));
    expect(jobs[SHARDS_JOB]!.strategy!["fail-fast"]).toBe(false);
    expect(jobs[SHARDS_JOB]!.name).toBe(`validate (\${{ matrix.shard }}/${total})`);

    const suites = steps(SHARDS_JOB).filter((s) => s.run?.includes("bun test"));
    expect(suites).toHaveLength(1);
    const cuts = [...suites[0]!.run!.matchAll(/--shard=(.+?)\/(\d+)/g)].map((m) => [
      m[1],
      Number(m[2]),
    ]);
    expect(cuts).toEqual([["${{ matrix.shard }}", total]]);
  });

  test("each shard runs the suite under the watchdog, with the registry install required", () => {
    const suites = steps(SHARDS_JOB).filter(
      (s) => s.run?.includes("bun test") || s.run?.includes("test-selection.ts run"),
    );
    expect(suites).toHaveLength(2);
    for (const suite of suites) {
      expect(suite.run).toContain(".github/scripts/test-watchdog.sh");
      expect(suite.run).toContain("--parallel");
    }
    expect(jobs[SHARDS_JOB]!.env?.["O2B_REQUIRE_REGISTRY_INSTALL"]).toBe("1");
  });

  // A cache restored per shard can differ between the shards of one run,
  // and two cuts of two different timings can leave a file out of both.
  test("every shard cuts by the committed timings file, never a cache", () => {
    const all = steps(SHARDS_JOB);
    expect(all.filter((s) => s.uses?.startsWith("actions/cache"))).toEqual([]);
    const stage = all.filter((s) => s.run?.includes(`cp ${LINUX_TIMINGS} `));
    expect(stage).toHaveLength(1);
    const staged = /cp \S+ "([^"]+)"/.exec(stage[0]!.run!)![1]!;
    const suite = all.find((s) => s.run?.includes("bun test"))!.run!;
    expect(suite).toContain(`timings="${staged}"`);
    expect(suite).toContain('--timings="$timings" --update-timings');

    const committed = JSON.parse(readFileSync(join(ROOT, LINUX_TIMINGS), "utf8")) as {
      files?: Record<string, number>;
    };
    expect(Object.keys(committed.files ?? {}).length).toBeGreaterThan(0);
  });

  test("the aggregate carries the name validate, waits for its jobs, and runs even on cancel", () => {
    const agg = jobs[AGGREGATE]!;
    expect(agg.name).toBe("validate");
    for (const need of [STATIC_JOB, PYTHON_JOB, SHARDS_JOB]) expect(needsOf(agg)).toContain(need);
    // `!cancelled()` would skip it when the run is cancelled, and a skipped
    // check reads as passed to a ruleset.
    expect(agg.if?.replace(/\s+/g, "")).toBe("${{always()}}");
    expect(agg.strategy).toBeUndefined();
  });

  test("the verdict reads the result of every job the aggregate waits for", () => {
    for (const id of [AGGREGATE, "windows", "full-suite"]) {
      expectReadsEveryNeed(id);
    }
  });

  test("an aggregate checks the repository out before it runs a repository script, even on cancel", () => {
    for (const id of [AGGREGATE, "windows", "full-suite"]) {
      const all = jobs[id]!.steps!;
      const checkout = all.findIndex((s) => s.uses?.startsWith("actions/checkout@"));
      const script = all.findIndex((s) => s.run?.includes(".github/scripts/"));
      expect({ id, before: checkout < script && checkout >= 0 }).toEqual({ id, before: true });
      expect(all[checkout]!.if?.replace(/\s+/g, "")).toBe("${{always()}}");
    }
  });

  test("after the results, the aggregate checks that the shards' uploads cover the suite", () => {
    const agg = jobs[AGGREGATE]!.steps!;
    const coverage = agg.findIndex((s) => s.run?.includes(".github/scripts/shard-coverage.sh"));
    const download = agg.findIndex(
      (s) =>
        s.uses?.startsWith("actions/download-artifact@") &&
        s.with?.["pattern"] === "linux-timings-*",
    );
    expect(coverage).toBeGreaterThan(download);
    expect(download).toBeGreaterThan(0);

    const upload = steps(SHARDS_JOB).find((s) => s.name === "Upload test timings")!;
    expect(upload.uses?.startsWith("actions/upload-artifact@")).toBe(true);
    expect(upload.with?.["name"]).toBe("linux-timings-${{ matrix.shard }}");
    // Only a green shard uploads its timings: no `if`, so the default success().
    expect(upload.if).toBeUndefined();
    expect(agg[download]!.with?.["pattern"]).toBe("linux-timings-*");
  });

  const ONCE: ReadonlyArray<string> = [
    "bun run sync-version:check",
    "bun run pack:check",
    "bun run sync-plugin-mirrors:check",
    "bun run catalog:check",
    'diff -q "$RUNNER_TEMP/openclaw-rebuild.js" openclaw/index.js',
    "bun run link-ratchet:check",
    "bun run check:paths",
    "bun run fmt:check",
    "bun run lint",
    "bun run typecheck",
    "python -m compileall -q plugins/hermes",
  ];
  const PYTHON_TESTS: ReadonlyArray<string> = [
    "python -m unittest discover -s tests/python",
    "python -m unittest test_static_schemas",
  ];

  test("the static checks run once, in the static job, and the Python tests once, in the Python job", () => {
    for (const [needles, home] of [
      [ONCE, STATIC_JOB],
      [PYTHON_TESTS, PYTHON_JOB],
    ] as const) {
      for (const needle of needles) {
        const where = VALIDATE_JOBS.flatMap((id) =>
          steps(id)
            .filter((s) => s.run?.split("\n").some((line) => line.trim().startsWith(needle)))
            .map(() => id),
        );
        expect({ needle, where }).toEqual({ needle, where: [home] });
      }
    }
  });

  // The checks the Windows shards run once per run. A plan fault before them
  // skips them in `windows-tests`, so the complete recovery pass runs them too.
  const WINDOWS_ONCE: ReadonlyArray<string> = [
    "bun run sync-plugin-mirrors:check",
    "bun run typecheck",
    "python -m unittest discover -s tests/python",
    "python -m unittest test_static_schemas",
    "scripts\\o2b.cmd --version",
  ];

  test("the Windows recovery pass runs every check the Windows shards run once per run", () => {
    for (const id of ["windows-tests", "recover-windows"]) {
      const lines = steps(id).flatMap((s) => (s.run ?? "").split("\n").map((l) => l.trim()));
      const missing = WINDOWS_ONCE.filter((needle) => !lines.some((l) => l.startsWith(needle)));
      expect({ id, missing }).toEqual({ id, missing: [] });
    }
  });

  // Git Bash's runtime enables the backup and restore privileges of an
  // administrator token at start, and every process it starts inherits
  // them: a test that denies itself a folder reads it anyway. Its PATH also
  // puts the MSYS GNU tar, which reads `D:` as a remote host, ahead of
  // the Windows tar. The suite therefore starts from PowerShell.
  test("every Windows suite step starts the suite from PowerShell", () => {
    for (const id of ["windows-tests", "recover-windows"]) {
      const suites = steps(id).filter(
        (s) =>
          s.run?.includes("bun test --shard") === true ||
          s.run?.includes("test-selection.ts run") === true ||
          s.run?.includes(WINDOWS_SUITE) === true,
      );
      expect({ id, count: suites.length > 0 }).toEqual({ id, count: true });
      for (const step of suites) {
        // One command line: its words mean the same to PowerShell and bash.
        const run = step.run!.trim();
        expect({ id, step: step.name, shell: step.shell, one: !run.includes("\n") }).toEqual({
          id,
          step: step.name,
          shell: "pwsh",
          one: true,
        });
        expect({ id, step: step.name, script: run.startsWith(`bun ${WINDOWS_SUITE} `) }).toEqual({
          id,
          step: step.name,
          script: true,
        });
      }
    }
  });

  test("a job that can run on Windows pins npm on its path where npm installs it there", () => {
    const pinsOf = (id: string) =>
      steps(id).filter((s) => s.run?.includes("npm install --global --prefix"));
    const windowsCapable = Object.entries(jobs).filter(
      ([id, job]) =>
        pinsOf(id).length > 0 &&
        JSON.stringify([job["runs-on"], job.strategy?.matrix ?? null]).includes("windows"),
    );
    expect(windowsCapable.length).toBeGreaterThan(1);
    for (const [id] of windowsCapable) {
      const pins = pinsOf(id);
      const onWindows = pins.filter((s) => !/runner\.os\s*!=\s*'Windows'/.test(s.if ?? ""));
      expect({ id, pins: onWindows.length }).toEqual({ id, pins: 1 });
      expect({ id, bin: onWindows[0]!.run!.includes("/bin") }).toEqual({ id, bin: false });
    }
  });

  test("the shard evidence reads the in-flight records the shard's tests wrote", () => {
    const INFLIGHT = "${{ runner.temp }}/test-inflight";
    // `test-watchdog.sh` exports the same directory below the runner's temp folder.
    expect(readFileSync(join(ROOT, ".github/scripts/test-watchdog.sh"), "utf8")).toContain(
      'dir="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/test-inflight"',
    );
    const shardJobs = Object.keys(jobs).filter((id) =>
      steps(id).some((s) => s.run?.includes("test-selection-evidence.ts shard")),
    );
    expect(shardJobs.length).toBe(4);
    for (const id of shardJobs) {
      for (const step of steps(id)) {
        const records = step.run?.includes("test-selection-evidence.ts shard") === true;
        const tests =
          step.run?.includes("bun test") === true ||
          step.run?.includes("test-selection.ts run") === true ||
          step.run?.includes(WINDOWS_SUITE) === true;
        if (!records && !(tests && !step.run!.includes("test-watchdog.sh"))) continue;
        expect({ id, step: step.name, dir: step.env?.["O2B_TEST_INFLIGHT_DIR"] }).toEqual({
          id,
          step: step.name,
          dir: INFLIGHT,
        });
      }
    }
  });

  test("the TypeScript suite runs in the shards and nowhere else in validate", () => {
    for (const id of [STATIC_JOB, PYTHON_JOB, AGGREGATE]) {
      expect(steps(id).filter((s) => s.run?.includes("bun test"))).toEqual([]);
    }
  });

  test("the job release.yml looks for is the name of one job that is not a matrix", () => {
    const release = readFileSync(RELEASE, "utf8");
    expect(release).toContain(".github/scripts/release-eligibility.ts");
    expect(release).not.toMatch(/for check in/);
    const carriers = Object.entries(jobs).filter(([, job]) => job.name === "full-suite");
    expect(carriers).toHaveLength(1);
    expect(carriers[0]![1].strategy?.matrix).toBeUndefined();
  });
});

/**
 * The verdict step of aggregate `id` reads the result of every job the
 * aggregate waits for, so no job it waits for can go unchecked, and it
 * runs whatever came before it.
 */
function expectReadsEveryNeed(id: string): void {
  const agg = jobs[id]!;
  const verdict = `.github/scripts/ci-verdict.sh ${id}`;
  const first = agg.steps!.find((s) => s.run === verdict)!;
  expect(first).toBeDefined();
  const read = Object.values(first.env ?? {})
    .map((value) => /^\$\{\{\s*needs\.([\w-]+)\.result\s*\}\}$/.exec(value)?.[1])
    .filter((name): name is string => name !== undefined);
  expect({ id, read: read.toSorted() }).toEqual({ id, read: needsOf(agg).toSorted() });
  expect(first.if?.replace(/\s+/g, "")).toBe("${{always()}}");
}

/**
 * Whether a step's script exited 0 (0) or not (1). A script its deadline
 * killed gave no exit, so it is never read as the failure a case wants.
 */
function exitOf(run: ShellCaseResult): 0 | 1 {
  if (run.timedOut) throw new Error("the script outlived its deadline: no exit to read");
  return run.status === 0 ? 0 : 1;
}

/** A run of a step's script as the shell-case helper reports one. */
function ran(status: number | null, timedOut: boolean): ShellCaseResult {
  return {
    pid: 1,
    status,
    signal: timedOut ? "SIGKILL" : null,
    stdout: "",
    stderr: "",
    timedOut,
    strays: false,
  };
}

describe("the exit of a step's script", () => {
  // On every platform, with no shell: a run its deadline killed has no
  // exit, whatever status it reports.
  test("a run its deadline killed is no exit at all; a finished one reads 0 or 1", () => {
    expect(() => exitOf(ran(null, true))).toThrow();
    expect(() => exitOf(ran(1, true))).toThrow();
    expect(() => exitOf(ran(0, true))).toThrow();
    expect(exitOf(ran(0, false))).toBe(0);
    expect(exitOf(ran(1, false))).toBe(1);
    expect(exitOf(ran(null, false))).toBe(1);
  });

  // Bash-driven, like the other script tests of this file.
  test.skipIf(process.platform === "win32")(
    "a script that outlives its deadline is no exit at all",
    async () => {
      const run = await runShellCase("sleep 5; exit 0", { shell: "bash", timeoutMs: 200 });
      expect(run.timedOut).toBe(true);
      expect(() => exitOf(run)).toThrow();
    },
  );
});

describe("ci.yml: windows is one check over its shards that a cancelled run fails", () => {
  test("the aggregate carries the name windows, waits for the plan and the shards, and runs even on cancel", () => {
    const agg = jobs["windows"]!;
    expect(agg.name).toBe("windows");
    for (const need of ["changes", "plan", "execution", "windows-tests"])
      expect(needsOf(agg)).toContain(need);
    expect(agg.if?.replace(/\s+/g, "")).toBe("${{always()}}");
    expect(agg.strategy).toBeUndefined();
  });

  // The shards skip only on a verified none; any doubt runs them.
  test("the shards skip only on a cancelled run or a verified none", () => {
    expect(jobs["windows-tests"]!.if?.replace(/\s+/g, "")).toBe(
      "${{cancelled()==false&&!(needs.changes.result=='success'&&needs.plan.result=='success'&&needs.plan.outputs.verified=='true'&&needs.plan.outputs.mode=='none')}}",
    );
  });
});

describe("ci.yml: an aggregate fails a cancelled run", () => {
  for (const id of [AGGREGATE, "windows"]) {
    test(`${id} has a step that runs only on a cancelled run and fails`, async () => {
      const cancel = (jobs[id]!.steps ?? []).filter(
        (s) => s.if?.replace(/\s+/g, "") === "${{cancelled()}}",
      );
      expect(cancel).toHaveLength(1);
      if (process.platform === "win32") return;
      const run = await runShellCase(cancel[0]!.run!, { shell: "bash", shellArgs: ["-e"] });
      expect(exitOf(run)).toBe(1);
    });
  }
});

describe.skipIf(process.platform === "win32")("shard-coverage.sh", () => {
  const mkTemp = tempDirs();
  const TRACKED = ["tests/a.test.ts", "tests/b/c.test.ts", "tests/d.test.ts"];

  /** A git checkout tracking `TRACKED`, and one upload per entry of `shards`. */
  function check(shards: ReadonlyArray<Record<string, number>>): {
    status: number | null;
    out: string;
  } {
    const repo = mkTemp("o2b-shard-coverage-");
    const git = (...args: string[]) =>
      spawnSync("git", args, { cwd: repo, encoding: "utf8", env: { ...process.env } });
    git("init", "-q");
    for (const file of [...TRACKED, "tests/helpers/util.ts"]) {
      mkdirSync(dirname(join(repo, file)), { recursive: true });
      writeFileSync(join(repo, file), "");
    }
    git("add", ".");
    const uploads = join(repo, "uploads");
    shards.forEach((files, i) => {
      const dir = join(uploads, `linux-timings-${i + 1}`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "linux-timings.json"), JSON.stringify({ version: 1, files }));
    });
    if (shards.length === 0) mkdirSync(uploads, { recursive: true });
    const run = spawnSync(
      "bash",
      [COVERAGE, uploads, "--shards", String(Math.max(shards.length, 1))],
      {
        cwd: repo,
        encoding: "utf8",
        env: { PATH: process.env["PATH"] ?? "", TMPDIR: process.env["TMPDIR"] ?? "/tmp" },
      },
    );
    return { status: run.status, out: `${run.stdout}${run.stderr}` };
  }

  test("passes when the shards split the tracked files between them", () => {
    const r = check([
      { "tests/a.test.ts": 1200 },
      { "tests/b/c.test.ts": 5, "tests/d.test.ts": 7 },
    ]);
    expect(r.status).toBe(0);
    expect(r.out).toContain("linux-timings-1: 1 files, 1 s of tests");
    expect(r.out).toContain("linux-timings-2: 2 files");
    expect(r.out).toContain("3 assigned test files; the linux shards ran 3");
  });

  test("fails and names a tracked file no shard ran", () => {
    const r = check([{ "tests/a.test.ts": 1 }, { "tests/d.test.ts": 1 }]);
    expect(r.status).toBe(1);
    expect(r.out).toContain("no shard ran 1 assigned test files");
    expect(r.out).toContain("tests/b/c.test.ts");
  });

  test("fails and names a file two shards ran", () => {
    const r = check([
      { "tests/a.test.ts": 1, "tests/b/c.test.ts": 1 },
      { "tests/b/c.test.ts": 1, "tests/d.test.ts": 1 },
    ]);
    expect(r.status).toBe(1);
    expect(r.out).toContain("1 test files ran in more than one shard");
    expect(r.out).toContain("tests/b/c.test.ts");
  });

  test("fails when there are no uploads at all", () => {
    expect(check([]).status).toBe(1);
  });

  test("reads a key a Windows shard wrote with backslashes as the same file", () => {
    const r = check([{ "tests/a.test.ts": 1, "tests\\b\\c.test.ts": 1, "tests/d.test.ts": 1 }]);
    expect(r.status).toBe(0);
  });
});

test("the committed Linux timings name only test files that exist", () => {
  const committed = JSON.parse(readFileSync(join(ROOT, LINUX_TIMINGS), "utf8")) as {
    files: Record<string, number>;
  };
  const gone = Object.keys(committed.files).filter((f) => !existsSync(join(ROOT, f)));
  expect(gone).toEqual([]);
});
