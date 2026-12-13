/**
 * Fixtures of the daily audit tests: a tiny synthetic project in a
 * temporary git repository, execution records of its main pushes, and a
 * read-only GitHub double that serves those records the way the Actions
 * API does (run lists, job lists, artifacts as zip archives).
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

import type {
  ExecutionRecord,
  FileFailure,
  PlatformExecution,
} from "../../scripts/test-selection/audit/evidence.ts";
import type { ReadOnlyTransport } from "../../scripts/test-selection/audit/github.ts";
import type { FailedTest } from "../../scripts/test-selection/audit/junit.ts";

export const REPOSITORY = "example/project";

/** Run git in `repo` with a fixed identity and fixed dates; throws on failure. */
export function git(repo: string, ...args: string[]): string {
  const result = spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Fixture",
      GIT_AUTHOR_EMAIL: "fixture@example.invalid",
      GIT_COMMITTER_NAME: "Fixture",
      GIT_COMMITTER_EMAIL: "fixture@example.invalid",
      GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z",
      GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z",
    },
    windowsHide: true,
  });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

export function writeFiles(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
}

/** Commit `files` on top of the current head and return the new revision. */
export function commit(
  repo: string,
  files: Readonly<Record<string, string>>,
  message: string,
): string {
  writeFiles(repo, files);
  git(repo, "add", "-A");
  git(repo, "commit", "--quiet", "--allow-empty", "-m", message);
  return git(repo, "rev-parse", "HEAD");
}

export function initRepo(repo: string): void {
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "--quiet");
  git(repo, "config", "core.autocrlf", "false");
}

export const VALUE_TEST = "tests/value.test.ts";
export const OTHER_TEST = "tests/other.test.ts";
export const PATH_TEST = "tests/path.test.ts";

/** The failure the broken value module gives, as bun reports it. */
export const VALUE_FAILURE: ReadonlyArray<FailedTest> = [
  { id: "value is one", kind: "AssertionError" },
];

/** The files of the synthetic project at a given value of its source module. */
export function projectFiles(value: number): Record<string, string> {
  return {
    "src/value.ts": `export const value: number = ${value};\n`,
    [VALUE_TEST]: [
      'import { expect, test } from "bun:test";',
      'import { value } from "../src/value.ts";',
      'test("value is one", () => {',
      "  expect(value).toBe(1);",
      "});",
      "",
    ].join("\n"),
    [OTHER_TEST]: [
      'import { expect, test } from "bun:test";',
      'test("other holds", () => {',
      "  expect(2 + 2).toBe(4);",
      "});",
      "",
    ].join("\n"),
    [PATH_TEST]: [
      'import { expect, test } from "bun:test";',
      'import { delimiter, join } from "node:path";',
      'test("the revision scripts come first on PATH", () => {',
      '  const key = Object.keys(process.env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";',
      '  expect(process.env[key]!.split(delimiter)[0]).toBe(join(process.cwd(), "scripts"));',
      '  expect(process.env["O2B_REQUIRE_REGISTRY_INSTALL"]).toBe("1");',
      "});",
      "",
    ].join("\n"),
    "scripts/README.md": "Launchers of the synthetic project.\n",
  };
}

/** The history: a baseline, a one-commit push, a two-commit push that breaks the value, a later push. */
export interface History {
  readonly repo: string;
  readonly good: string;
  readonly push1: string;
  readonly push2a: string;
  readonly push2: string;
  readonly push3: string;
}

export function buildHistory(repo: string): History {
  initRepo(repo);
  const good = commit(repo, projectFiles(1), "baseline");
  const push1 = commit(repo, { "notes.md": "First push.\n" }, "first push");
  const push2a = commit(
    repo,
    { "notes.md": "Second push, first commit.\n" },
    "second push, part one",
  );
  const push2 = commit(
    repo,
    { "src/value.ts": "export const value: number = 2;\n" },
    "second push, part two",
  );
  const push3 = commit(repo, { "notes.md": "Third push.\n" }, "third push");
  return { repo, good, push1, push2a, push2, push3 };
}

export function execution(options: {
  readonly observed?: ReadonlyArray<string>;
  readonly failed?: ReadonlyArray<FileFailure>;
  readonly runnerComplete?: boolean;
  readonly coverageComplete?: boolean;
}): PlatformExecution {
  const runnerComplete = options.runnerComplete ?? true;
  return {
    runnerComplete,
    coverageComplete: options.coverageComplete ?? runnerComplete,
    problems: [],
    shards: [
      {
        shard: 1,
        mode: "affected",
        complete: runnerComplete,
        exitCode: options.failed?.length ? 1 : 0,
      },
    ],
    observed: [...(options.observed ?? [])].toSorted(),
    failed: options.failed ?? [],
    suspects: [],
  };
}

/** A recorded main push: its range, effective mode, selection and per-platform execution. */
export function pushRecord(options: {
  readonly runId: number;
  readonly base: string;
  readonly head: string;
  readonly mode: ExecutionRecord["effective"]["mode"];
  readonly selected: ReadonlyArray<string> | null;
  readonly linux: PlatformExecution;
  readonly windows?: PlatformExecution;
  readonly selector?: number;
  readonly originalMode?: string;
  readonly planVerified?: boolean;
}): ExecutionRecord {
  return {
    schema: 1,
    kind: "record",
    status: "recorded",
    repository: REPOSITORY,
    workflow: `${REPOSITORY}/.github/workflows/ci.yml@refs/heads/main`,
    event: "push",
    runId: String(options.runId),
    attempt: "1",
    base: options.base,
    head: options.head,
    selector: options.selector ?? 1,
    original: { mode: options.originalMode ?? options.mode, reasons: [] },
    planVerified: options.planVerified ?? true,
    planProblems: [],
    effective: { mode: options.mode, reasons: [] },
    selected: options.selected === null ? null : [...options.selected].toSorted(),
    platforms: { linux: options.linux, windows: options.windows ?? options.linux },
    auxiliary: {},
  };
}

/** A zip archive of named entries, deflated. */
export function zip(entries: Readonly<Record<string, string>>): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const data = Buffer.from(text, "utf8");
    const packed = deflateRawSync(data);
    const nameBytes = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

export interface ApiRun {
  readonly id: number;
  readonly attempt?: number;
  readonly event: "push" | "schedule" | "workflow_dispatch";
  readonly head: string;
  readonly createdAt: string;
  readonly conclusion?: string;
  /** The jobs of the latest attempt; a green `full-suite` when absent. */
  readonly jobs?: ReadonlyArray<{ name: string; status: string; conclusion: string | null }>;
  readonly record?: ExecutionRecord;
}

/**
 * A read-only double of the Actions API over `runs`. It records every
 * request path; it has no method other than `get`, so nothing can write.
 */
export function apiDouble(
  runs: ReadonlyArray<ApiRun>,
): ReadOnlyTransport & { readonly requests: string[] } {
  const requests: string[] = [];
  const json = (value: unknown) => ({
    status: 200,
    body: new TextEncoder().encode(JSON.stringify(value)),
  });
  return {
    requests,
    async get(path) {
      requests.push(path);
      const list =
        /^\/repos\/[^/]+\/[^/]+\/actions\/workflows\/ci\.yml\/runs\?branch=main&event=(\w+)&per_page=100&page=(\d+)$/.exec(
          path,
        );
      if (list !== null) {
        const page = Number(list[2]);
        const matching = runs.filter((run) => run.event === list[1]);
        return json({
          workflow_runs: (page === 1 ? matching : []).map((run) => ({
            id: run.id,
            run_attempt: run.attempt ?? 1,
            event: run.event,
            head_sha: run.head,
            head_branch: "main",
            path: ".github/workflows/ci.yml",
            created_at: run.createdAt,
            status: "completed",
            conclusion: run.conclusion ?? "success",
            repository: { full_name: REPOSITORY },
            head_repository: { full_name: REPOSITORY },
          })),
        });
      }
      const jobs =
        /^\/repos\/[^/]+\/[^/]+\/actions\/runs\/(\d+)\/attempts\/\d+\/jobs\?per_page=100&page=(\d+)$/.exec(
          path,
        );
      if (jobs !== null) {
        const run = runs.find((candidate) => candidate.id === Number(jobs[1]));
        const all = run?.jobs ?? [
          { name: "full-suite", status: "completed", conclusion: "success" },
        ];
        return json({ jobs: Number(jobs[2]) === 1 ? all : [] });
      }
      const artifacts =
        /^\/repos\/[^/]+\/[^/]+\/actions\/runs\/(\d+)\/artifacts\?per_page=100&page=(\d+)$/.exec(
          path,
        );
      if (artifacts !== null) {
        const run = runs.find((candidate) => candidate.id === Number(artifacts[1]));
        const present = run?.record !== undefined && Number(artifacts[2]) === 1;
        return json({
          artifacts: present
            ? [
                {
                  name: "linux-failed-1",
                  expired: false,
                  archive_download_url: "https://api.github.com/download/none",
                },
                {
                  name: "test-selection-evidence",
                  expired: false,
                  archive_download_url: `https://api.github.com/download/${run!.id}`,
                },
              ]
            : [],
        });
      }
      const download = /^https:\/\/api\.github\.com\/download\/(\d+)$/.exec(path);
      if (download !== null) {
        const run = runs.find((candidate) => candidate.id === Number(download[1]));
        if (run?.record === undefined) return { status: 404, body: new Uint8Array() };
        return {
          status: 200,
          body: zip({ "test-selection-evidence.json": JSON.stringify(run.record) }),
        };
      }
      return { status: 404, body: new Uint8Array() };
    },
  };
}

/** A failures directory as the daily run's `<platform>-failed-<shard>` artifacts leave it. */
export function failuresDir(
  root: string,
  platform: "linux" | "windows",
  failures: ReadonlyArray<FileFailure>,
  suspects: ReadonlyArray<string> = [],
): string {
  const dir = join(root, "failures");
  writeFiles(dir, {
    [`${platform}-failed-1/evidence-shard.json`]: JSON.stringify({
      schema: 1,
      kind: "shard",
      platform,
      shard: 1,
      mode: "full",
      exitCode: 1,
      complete: suspects.length === 0,
      problems: [],
      reports: 1,
      observed: failures.map((failure) => ({ file: failure.file, count: 1 })),
      failures,
      suspects,
    }),
  });
  return dir;
}

/** Push runs of the standard history, with a record per push. */
/** The jobs of an affected push run: the complete gate does not run. */
const AFFECTED_JOBS = [{ name: "full-suite", status: "completed", conclusion: "skipped" }];

export function pushRuns(
  history: History,
  records: {
    readonly push1: ExecutionRecord;
    readonly push2: ExecutionRecord;
    readonly push3: ExecutionRecord;
  },
): ApiRun[] {
  return [
    {
      id: 101,
      event: "push",
      head: history.push1,
      createdAt: "2026-01-02T00:00:00Z",
      record: records.push1,
      jobs: AFFECTED_JOBS,
    },
    {
      id: 102,
      event: "push",
      head: history.push2,
      createdAt: "2026-01-03T00:00:00Z",
      record: records.push2,
      jobs: AFFECTED_JOBS,
    },
    {
      id: 103,
      event: "push",
      head: history.push3,
      createdAt: "2026-01-04T00:00:00Z",
      record: records.push3,
      jobs: AFFECTED_JOBS,
    },
  ];
}

/** The records of the standard history where every push left the value test out of an affected run. */
export function omittingRecords(history: History): {
  push1: ExecutionRecord;
  push2: ExecutionRecord;
  push3: ExecutionRecord;
} {
  const onlyOther = execution({ observed: [OTHER_TEST] });
  return {
    push1: pushRecord({
      runId: 101,
      base: history.good,
      head: history.push1,
      mode: "affected",
      selected: [OTHER_TEST],
      linux: onlyOther,
    }),
    push2: pushRecord({
      runId: 102,
      base: history.push1,
      head: history.push2,
      mode: "affected",
      selected: [OTHER_TEST],
      linux: onlyOther,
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
}

/** A test file that starts a long-lived child, writes its pid to `HANG_PID_FILE` and never ends. */
export const HANG_TEST = "tests/hang.test.ts";
export const HANG_TEST_TEXT = [
  'import { test } from "bun:test";',
  'import { spawn } from "node:child_process";',
  'import { writeFileSync } from "node:fs";',
  'test("hangs", async () => {',
  '  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });',
  '  writeFileSync(process.env["HANG_PID_FILE"]!, String(child.pid));',
  "  await new Promise(() => {});",
  "}, 600_000);",
  "",
].join("\n");

/** Whether a process with `pid` is alive. */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Resolve once `pid` is gone, or after `ms` with whether it still lives. */
export async function gone(pid: number, ms = 5000): Promise<boolean> {
  const until = Date.now() + ms;
  while (alive(pid)) {
    if (Date.now() > until) return false;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return true;
}
