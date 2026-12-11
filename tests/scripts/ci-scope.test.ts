/**
 * `.github/scripts/ci-scope.sh`: the `code` output (does the pull request
 * touch more than prose) and the `delta` output (is a follow-up push light
 * enough that the jobs its previous head passed need not run again). GitHub
 * is stood in for by a stub command (CI_SCOPE_API) that serves a compare
 * answer and a list of workflow runs; every doubt must come out `full`.
 *
 * The script runs only on the Linux `changes` job, so the table does not
 * run on Windows.
 */

import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const SCRIPT = resolve(import.meta.dir, "../../.github/scripts/ci-scope.sh");
const mkTemp = tempDirs();

const BEFORE = "a".repeat(40);
const AFTER = "b".repeat(40);
const BASE = "c".repeat(40);
const OTHER_BASE = "d".repeat(40);

interface FileChange {
  readonly filename: string;
  readonly status?: string;
  readonly patch?: string;
  readonly previous_filename?: string;
}

interface Case {
  readonly event?: string;
  readonly action?: string;
  readonly before?: string;
  readonly compare?: Record<string, unknown> | "error";
  readonly runs?: Record<string, unknown> | "error";
}

const ahead = (files: ReadonlyArray<FileChange>): Record<string, unknown> => ({
  status: "ahead",
  ahead_by: 1,
  behind_by: 0,
  merge_base_commit: { sha: BEFORE },
  files: files.map((f) => ({ status: "modified", ...f })),
});

const passed = (base = BASE, conclusion = "success"): Record<string, unknown> => ({
  total_count: 1,
  workflow_runs: [
    {
      head_sha: BEFORE,
      event: "pull_request",
      conclusion,
      pull_requests: [{ base: { sha: base } }],
    },
  ],
});

/** A one-line version bump of `file`, the context lines around it as the file has them. */
const bump = (above: string, line: (v: string) => string, below = ""): string =>
  ["@@ -1,3 +1,3 @@", ` ${above}`, `-${line("2.6.2")}`, `+${line("2.6.3")}`, ` ${below}`].join(
    "\n",
  );

const VERSION_FILES: ReadonlyArray<FileChange> = [
  {
    filename: "package.json",
    patch: bump('  "name": "open-second-brain",', (v) => `  "version": "${v}",`),
  },
  {
    filename: "plugin.yaml",
    patch: bump("name: open-second-brain", (v) => `version: "${v}"`),
  },
  {
    filename: "pyproject.toml",
    patch: bump('name = "open-second-brain"', (v) => `version = "${v}"`),
  },
  {
    filename: "uv.lock",
    patch: bump('name = "open-second-brain"', (v) => `version = "${v}"`),
  },
  {
    filename: "openclaw/index.js",
    patch: bump('  name: "open-second-brain",', (v) => `  version: "${v}",`),
  },
];

/** Runs the script with `c` and returns its two outputs. */
function scope(c: Case): { code: string; delta: string } {
  const dir = mkTemp("o2b-ci-scope-");
  const output = join(dir, "output");
  writeFileSync(output, "");
  const files: Record<string, unknown> = {};
  if (c.compare !== undefined && c.compare !== "error") files["compare"] = c.compare;
  if (c.runs !== undefined && c.runs !== "error") files["runs"] = c.runs;
  for (const [name, body] of Object.entries(files)) {
    writeFileSync(join(dir, `${name}.json`), JSON.stringify(body));
  }
  const stub = join(dir, "api.sh");
  writeFileSync(
    stub,
    [
      "#!/usr/bin/env bash",
      'case "$1" in',
      `  */compare/*) cat "${dir}/compare.json" ;;`,
      `  */actions/*) cat "${dir}/runs.json" ;;`,
      "  *) exit 22 ;;",
      "esac",
      "",
    ].join("\n"),
  );
  chmodSync(stub, 0o755);
  const run = spawnSync("bash", [SCRIPT], {
    cwd: dir,
    encoding: "utf8",
    env: {
      PATH: process.env["PATH"] ?? "",
      GITHUB_OUTPUT: output,
      GITHUB_EVENT_NAME: c.event ?? "pull_request",
      GITHUB_REPOSITORY: "owner/repo",
      PR_ACTION: c.action ?? "synchronize",
      PR_BEFORE: c.before ?? BEFORE,
      PR_AFTER: AFTER,
      PR_BASE: BASE,
      CI_SCOPE_API: stub,
    },
  });
  expect(run.status, run.stderr).toBe(0);
  const lines = readFileSync(output, "utf8").trim().split("\n");
  const value = (key: string): string =>
    lines.find((l) => l.startsWith(`${key}=`))?.slice(key.length + 1) ?? "";
  return { code: value("code"), delta: value("delta") };
}

const PROSE: ReadonlyArray<FileChange> = [
  { filename: "CHANGELOG.md", patch: "@@ -1 +1 @@\n-old\n+new" },
  { filename: "docs/brain-store.md", patch: "@@ -1 +1 @@\n-old\n+new" },
];

const ROWS: ReadonlyArray<readonly [string, Case, "light" | "full"]> = [
  ["a prose delta over a passed head", { compare: ahead(PROSE), runs: passed() }, "light"],
  [
    "a version-only delta over a passed head",
    { compare: ahead([...VERSION_FILES, ...PROSE]), runs: passed() },
    "light",
  ],
  [
    "the first push of a pull request",
    { action: "opened", compare: ahead(PROSE), runs: passed() },
    "full",
  ],
  ["a push to main", { event: "push", compare: ahead(PROSE), runs: passed() }, "full"],
  [
    "a push with no previous head",
    { before: "0".repeat(40), compare: ahead(PROSE), runs: passed() },
    "full",
  ],
  [
    "a rebase or force push",
    {
      compare: { ...ahead(PROSE), status: "diverged", behind_by: 3 },
      runs: passed(),
    },
    "full",
  ],
  [
    "a head whose merge base is not the previous head",
    {
      compare: { ...ahead(PROSE), merge_base_commit: { sha: BASE } },
      runs: passed(),
    },
    "full",
  ],
  [
    "a previous head whose run failed",
    { compare: ahead(PROSE), runs: passed(BASE, "failure") },
    "full",
  ],
  [
    "a previous head with no run",
    { compare: ahead(PROSE), runs: { total_count: 0, workflow_runs: [] } },
    "full",
  ],
  [
    "a previous head that passed over another base",
    { compare: ahead(PROSE), runs: passed(OTHER_BASE) },
    "full",
  ],
  [
    "a version file with one more changed line",
    {
      compare: ahead([
        {
          filename: "package.json",
          patch: [
            "@@ -1,4 +1,4 @@",
            '   "name": "open-second-brain",',
            '-  "version": "2.6.2",',
            '+  "version": "2.6.3",',
            '-  "private": false,',
            '+  "private": true,',
          ].join("\n"),
        },
      ]),
      runs: passed(),
    },
    "full",
  ],
  [
    "a dependency version in the lock file",
    {
      compare: ahead([
        {
          filename: "uv.lock",
          patch: bump('name = "pyyaml"', (v) => `version = "${v}"`),
        },
      ]),
      runs: passed(),
    },
    "full",
  ],
  [
    "a version carrier added, not modified",
    {
      compare: ahead([{ ...VERSION_FILES[0]!, status: "added" }]),
      runs: passed(),
    },
    "full",
  ],
  [
    "a version carrier whose patch GitHub left out",
    { compare: ahead([{ filename: "openclaw/index.js" }]), runs: passed() },
    "full",
  ],
  [
    "a code delta",
    {
      compare: ahead([
        ...PROSE,
        { filename: "src/core/view/render.ts", patch: "@@ -1 +1 @@\n-a\n+b" },
      ]),
      runs: passed(),
    },
    "full",
  ],
  ["a compare the API refused", { compare: "error", runs: passed() }, "full"],
  ["runs the API refused", { compare: ahead(PROSE), runs: "error" }, "full"],
  [
    "a compare listing as many files as the API's cap",
    {
      compare: ahead(
        Array.from({ length: 300 }, (_, i) => ({
          filename: `docs/page-${i}.md`,
          patch: "@@ -1 +1 @@\n-a\n+b",
        })),
      ),
      runs: passed(),
    },
    "full",
  ],
  // Every status GitHub's compare can give a file. A rename or copy is light
  // only when both its previous and its new path are; a removed file only
  // when its own path is; a status the script does not know is full.
  [
    "a code file renamed to a prose name",
    {
      compare: ahead([
        {
          filename: "docs/windows-test-timings.md",
          previous_filename: ".github/windows-test-timings.json",
          status: "renamed",
        },
      ]),
      runs: passed(),
    },
    "full",
  ],
  [
    "a code file copied to a prose name",
    {
      compare: ahead([
        {
          filename: "docs/linux-test-timings.md",
          previous_filename: ".github/linux-test-timings.json",
          status: "copied",
          patch: "@@ -1 +1 @@\n-a\n+b",
        },
      ]),
      runs: passed(),
    },
    "full",
  ],
  [
    "a prose file renamed to a code name",
    {
      compare: ahead([
        {
          filename: "src/core/notes.ts",
          previous_filename: "docs/notes.md",
          status: "renamed",
        },
      ]),
      runs: passed(),
    },
    "full",
  ],
  [
    "a renamed file whose previous path the answer leaves out",
    {
      compare: ahead([{ filename: "docs/notes.md", status: "renamed" }]),
      runs: passed(),
    },
    "full",
  ],
  [
    "a prose file renamed to another prose name",
    {
      compare: ahead([
        {
          filename: "docs/guide.md",
          previous_filename: "docs/notes.md",
          status: "renamed",
        },
      ]),
      runs: passed(),
    },
    "light",
  ],
  [
    "a prose file copied to another prose name",
    {
      compare: ahead([
        {
          filename: "docs/guide.md",
          previous_filename: "docs/notes.md",
          status: "copied",
        },
      ]),
      runs: passed(),
    },
    "light",
  ],
  [
    "a code file removed",
    {
      compare: ahead([{ filename: ".github/windows-test-timings.json", status: "removed" }]),
      runs: passed(),
    },
    "full",
  ],
  [
    "a version carrier removed",
    {
      compare: ahead([{ ...VERSION_FILES[0]!, status: "removed" }]),
      runs: passed(),
    },
    "full",
  ],
  [
    "a prose file removed",
    {
      compare: ahead([{ filename: "docs/notes.md", status: "removed" }]),
      runs: passed(),
    },
    "light",
  ],
  [
    "a prose file added",
    {
      compare: ahead([
        {
          filename: "docs/notes.md",
          status: "added",
          patch: "@@ -0,0 +1 @@\n+a",
        },
      ]),
      runs: passed(),
    },
    "light",
  ],
  [
    "a prose file listed unchanged",
    {
      compare: ahead([{ filename: "docs/notes.md", status: "unchanged" }]),
      runs: passed(),
    },
    "light",
  ],
  [
    "a code file listed unchanged",
    {
      compare: ahead([{ filename: "src/core/view/render.ts", status: "unchanged" }]),
      runs: passed(),
    },
    "full",
  ],
  [
    "a prose file whose status is changed (a mode or type change)",
    {
      compare: ahead([{ filename: "docs/notes.md", status: "changed" }]),
      runs: passed(),
    },
    "full",
  ],
  [
    "a prose file with a status the script does not know",
    {
      compare: ahead([{ filename: "docs/notes.md", status: "typechange" }]),
      runs: passed(),
    },
    "full",
  ],
  [
    "a prose file with no status",
    {
      compare: ahead([{ filename: "docs/notes.md", status: "" }]),
      runs: passed(),
    },
    "full",
  ],
];

describe.skipIf(process.platform === "win32")("ci-scope.sh: the delta of a follow-up push", () => {
  for (const [name, c, delta] of ROWS) {
    test(`${name}: ${delta}`, () => {
      expect(scope(c).delta).toBe(delta);
    });
  }
});

/**
 * A checkout whose last commit makes `change` over a first commit holding
 * `files`; the script reads HEAD^1..HEAD as it reads the merge commit.
 */
function codeOf(files: Record<string, string>, change: ReadonlyArray<string[]>): string {
  const dir = mkTemp("o2b-ci-scope-git-");
  const env = {
    PATH: process.env["PATH"] ?? "",
    HOME: dir,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.invalid",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.invalid",
  };
  const git = (...args: string[]): void => {
    const r = spawnSync("git", args, { cwd: dir, encoding: "utf8", env });
    expect(r.status, r.stderr).toBe(0);
  };
  git("init", "-q");
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), body);
  }
  git("add", "-A");
  git("commit", "-q", "-m", "one");
  for (const args of change) git(...args);
  git("commit", "-q", "-m", "two");
  const output = join(dir, "output");
  writeFileSync(output, "");
  const run = spawnSync("bash", [SCRIPT], {
    cwd: dir,
    encoding: "utf8",
    env: {
      ...env,
      GITHUB_OUTPUT: output,
      GITHUB_EVENT_NAME: "pull_request",
      PR_ACTION: "opened",
    },
  });
  expect(run.status, run.stderr).toBe(0);
  const line = readFileSync(output, "utf8")
    .split("\n")
    .find((l) => l.startsWith("code="));
  return line?.slice("code=".length) ?? "";
}

// Enough lines that git pairs the two paths as a rename.
const TIMINGS = `${Array.from({ length: 40 }, (_, i) => `"tests/t${i}.test.ts": ${i}`).join(",\n")}\n`;

describe.skipIf(process.platform === "win32")("ci-scope.sh: the code output", () => {
  test("a push, or a checkout whose change cannot be read, is code", () => {
    expect(scope({ event: "push" }).code).toBe("true");
    expect(scope({ compare: ahead(PROSE), runs: passed() }).code).toBe("true");
  });

  test("a code file renamed to a prose name is code", () => {
    expect(
      codeOf({ ".github/windows-test-timings.json": TIMINGS, "docs/a.md": "a\n" }, [
        ["mv", ".github/windows-test-timings.json", "docs/windows-test-timings.md"],
      ]),
    ).toBe("true");
  });

  test("a code file removed is code", () => {
    expect(
      codeOf({ ".github/windows-test-timings.json": TIMINGS, "docs/a.md": "a\n" }, [
        ["rm", "-q", ".github/windows-test-timings.json"],
      ]),
    ).toBe("true");
  });

  test("a prose file renamed to another prose name is not code", () => {
    expect(codeOf({ "docs/notes.md": TIMINGS }, [["mv", "docs/notes.md", "docs/guide.md"]])).toBe(
      "false",
    );
  });
});

/**
 * A light run counts as a success for its head only because `validate`
 * runs every Linux test on every head; the jobs that skip on `delta` add
 * nothing a light delta can change that `validate` does not also run. So
 * the set of jobs reading `delta` is pinned: a job or step that starts
 * reading it (a light path for `validate`, say) fails here until the
 * argument in `ci-scope.sh` is made again for it.
 */
describe("ci.yml: the jobs that read the delta", () => {
  const WORKFLOW = resolve(import.meta.dir, "../../.github/workflows/ci.yml");
  const jobs = (
    Bun.YAML.parse(readFileSync(WORKFLOW, "utf8")) as {
      jobs: Record<string, { needs?: string | string[]; if?: string }>;
    }
  ).jobs;
  const readers = Object.entries(jobs)
    .filter(([, job]) => JSON.stringify(job).includes("needs.changes.outputs.delta"))
    .map(([id]) => id)
    .toSorted();

  // The jobs that skip on it, and the aggregate that reads it to accept
  // their skip (`tests/scripts/ci-validate-shards.test.ts` holds how).
  const SKIPPERS = ["package-macos", "windows-tests"];

  test("only the Windows shards, their aggregate and the macOS package job read it", () => {
    expect(readers).toEqual(["package-macos", "windows", "windows-tests"]);
  });

  test("the aggregate reads it in its verdict only, and never skips on it", () => {
    expect(jobs["windows"]!.if?.replace(/\s+/g, "")).toBe("${{always()}}");
  });

  test("each skips only on a positive light, so a missing output runs it", () => {
    for (const id of SKIPPERS) {
      const condition = jobs[id]!.if ?? "";
      expect(condition).toContain("needs.changes.outputs.delta != 'light'");
      expect(condition.match(/outputs\.delta/g)).toHaveLength(1);
    }
  });

  // `validate` is three jobs: the static checks, the test shards and the
  // aggregate that carries the check name. None may wait for the scope job,
  // and none may carry a condition that could skip it; the aggregate's
  // `always()` only keeps it running when the run is cancelled.
  test("no validate job waits for the scope job or can be skipped by it", () => {
    for (const id of ["validate-static", "validate-tests", "validate"]) {
      expect(jobs[id]).toBeDefined();
      expect([jobs[id]!.needs ?? []].flat()).not.toContain("changes");
    }
    expect(jobs["validate-static"]!.if).toBeUndefined();
    expect(jobs["validate-tests"]!.if).toBeUndefined();
    expect(jobs["validate"]!.if?.replace(/\s+/g, "")).toBe("${{always()}}");
  });
});
