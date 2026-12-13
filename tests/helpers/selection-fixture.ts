/**
 * Small git repositories for the test selection tests: a tree of files,
 * committed, then changed commit by commit, and the plan the selector
 * gives a range of them.
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { buildPlan, type PlanOutcome } from "../../scripts/test-selection/build.ts";
import type { ChangeRecord } from "../../scripts/test-selection/classify.ts";

/**
 * A minimal manifest, preload and starting timing maps, so a tree of tests
 * is a valid checkout whose affected plans can be cut.
 */
export const BASE_FILES: Readonly<Record<string, string>> = {
  "package.json": `${JSON.stringify({ name: "fixture", private: true, devDependencies: { typescript: "5" } }, null, 2)}\n`,
  "bunfig.toml": '[test]\npreload = ["./tests/setup.ts"]\n',
  "tests/setup.ts": 'import { afterAll } from "bun:test";\nafterAll(() => {});\n',
  ".github/linux-test-timings.json": '{\n  "version": 1,\n  "files": {}\n}\n',
  ".github/windows-test-timings.json": '{\n  "version": 1,\n  "files": {}\n}\n',
};

export interface FixtureRepo {
  readonly root: string;
  /** The commit the repository was created with. */
  readonly base: string;
  /** The current head. */
  head(): string;
  /** Write (string) or delete (`null`) files, commit, and return the new head. */
  commit(changes: Readonly<Record<string, string | null>>, message?: string): string;
  git(args: ReadonlyArray<string>): string;
  /** The plan of `base..head` (default: the repository's first commit to the head). */
  plan(options?: {
    base?: string;
    forced?: string[];
    records?: ChangeRecord[];
    baselinePaths?: ReadonlySet<string>;
  }): PlanOutcome;
}

const IDENTITY = [
  "-c",
  "user.name=fixture",
  "-c",
  "user.email=fixture@example.invalid",
  "-c",
  "core.autocrlf=false",
  "-c",
  "commit.gpgsign=false",
];

function run(root: string, args: ReadonlyArray<string>): string {
  const proc = Bun.spawnSync(["git", ...IDENTITY, ...args], {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${proc.stderr.toString()}`);
  return proc.stdout.toString();
}

function write(root: string, changes: Readonly<Record<string, string | null>>): void {
  for (const [path, text] of Object.entries(changes)) {
    const full = join(root, ...path.split("/"));
    if (text === null) {
      rmSync(full, { force: true });
    } else {
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, text);
    }
  }
}

/** Create a repository in `root` holding `files` (over `BASE_FILES` unless `bare`). */
export function fixtureRepo(
  root: string,
  files: Readonly<Record<string, string>>,
  bare = false,
): FixtureRepo {
  run(root, ["init", "-q", "-b", "main"]);
  write(root, bare ? files : { ...BASE_FILES, ...files });
  run(root, ["add", "-A"]);
  run(root, ["commit", "-q", "-m", "base"]);
  const base = run(root, ["rev-parse", "HEAD"]).trim();
  const repo: FixtureRepo = {
    root,
    base,
    head: () => run(root, ["rev-parse", "HEAD"]).trim(),
    commit(changes, message = "change") {
      write(root, changes);
      run(root, ["add", "-A"]);
      run(root, ["commit", "-q", "--allow-empty", "-m", message]);
      return repo.head();
    },
    git: (args) => run(root, args),
    plan(options = {}) {
      return buildPlan({
        root,
        head: repo.head(),
        base: options.base ?? base,
        forced: options.forced ?? [],
        ...(options.records === undefined ? {} : { records: options.records }),
        ...(options.baselinePaths === undefined ? {} : { baselinePaths: options.baselinePaths }),
      });
    },
  };
  return repo;
}

/** A test file that imports `imports` and passes. */
export function testFile(...imports: string[]): string {
  return `${imports.map((spec) => `import ${JSON.stringify(spec)};`).join("\n")}\nimport { test } from "bun:test";\ntest("passes", () => {});\n`;
}
