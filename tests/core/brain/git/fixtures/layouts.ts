/**
 * Test helper for the git repository layout reader and the board's project
 * resolver (task-board WP6, design D27): real repositories made with `git`
 * in a temp directory, fake `git` programs, and a child `bun` process that
 * runs a module with another `PATH`.
 *
 * A sandbox points git's global config at an empty file, turns the system
 * config off and sets a ceiling at its own root, so neither the user's
 * configuration nor a repository around the temp directory changes what
 * the tests see. It sets those through `process.env` (the code under test
 * runs `git` with the inherited environment) and `cleanup()` restores
 * every variable it set and removes the directory: call it in `afterEach`.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The variables a sandbox sets, restored by `cleanup()`. */
const SANDBOX_ENV = ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "GIT_CEILING_DIRECTORIES"];

/** Options every fixture `git` run takes: a fixed identity, no signing, local submodules. */
const FIXTURE_CONFIG = [
  "-c",
  "user.name=Fixture Author",
  "-c",
  "user.email=fixture@example.com",
  "-c",
  "commit.gpgsign=false",
  "-c",
  "init.defaultBranch=main",
  "-c",
  "protocol.file.allow=always",
];

/** The real `git` of this machine, for the fake ones to pass through to. */
export const REAL_GIT = Bun.which("git");

export interface GitSandbox {
  /** The sandbox's root, by its real path. */
  readonly root: string;
  /** Run `git` in `cwd` (relative to the root, or absolute); its trimmed output. */
  git(cwd: string, ...args: string[]): string;
  /** Make `rel` a repository with one commit; its absolute path. */
  repo(rel: string): string;
  /** An absolute path under the root; `mkdir` makes it. */
  path(rel: string, mkdir?: boolean): string;
  /** Write a fake `git` into `<root>/fake-git/`; that folder. */
  fakeGit(script: string): string;
  /** An empty folder for a `PATH` with no `git`. */
  noGit(): string;
  /**
   * Run `code` (a module that prints one JSON line) in a child `bun` with
   * `PATH` set to `pathDir`; the parsed line.
   */
  child(code: string, pathDir: string): unknown;
  cleanup(): void;
}

export function gitSandbox(prefix: string): GitSandbox {
  const saved = new Map(SANDBOX_ENV.map((key) => [key, process.env[key]]));
  const base = process.env["O2B_TEST_TMPDIR"] ?? tmpdir();
  const root = realpathSync.native(mkdtempSync(join(base, prefix)));
  const globalConfig = join(root, "empty.gitconfig");
  writeFileSync(globalConfig, "");
  process.env["GIT_CONFIG_GLOBAL"] = globalConfig;
  process.env["GIT_CONFIG_NOSYSTEM"] = "1";
  process.env["GIT_CEILING_DIRECTORIES"] = root;
  let children = 0;
  const path = (rel: string, mkdir = false): string => {
    const abs = join(root, rel);
    if (mkdir) mkdirSync(abs, { recursive: true });
    return abs;
  };
  const git = (cwd: string, ...args: string[]): string => {
    const result = spawnSync("git", [...FIXTURE_CONFIG, ...args], {
      cwd: join(root, cwd),
      encoding: "utf8",
      env: { ...process.env },
    });
    if (result.status !== 0) {
      throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${result.stderr}`);
    }
    return result.stdout.trim();
  };
  return {
    root,
    git,
    path,
    repo(rel) {
      const dir = path(rel, true);
      git(rel, "init", "-q");
      writeFileSync(join(dir, "README.md"), `# ${rel}\n`);
      git(rel, "add", "README.md");
      git(rel, "commit", "-q", "-m", "first");
      return dir;
    },
    fakeGit(script) {
      const dir = path("fake-git", true);
      const file = join(dir, "git");
      writeFileSync(file, `#!/bin/sh\n${script}\n`);
      chmodSync(file, 0o755);
      return dir;
    },
    noGit() {
      return path("no-git", true);
    },
    child(code, pathDir) {
      children += 1;
      const file = join(root, `child-${children}.ts`);
      writeFileSync(file, code);
      const result = spawnSync(process.execPath, [file], {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, PATH: pathDir },
      });
      if (result.status !== 0) throw new Error(`child failed: ${result.stderr}`);
      return JSON.parse(result.stdout.trim().split("\n").at(-1)!);
    },
    cleanup() {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}

/** The absolute path of a module of `src/`, for a child's import. */
export function srcModule(rel: string): string {
  return JSON.stringify(join(import.meta.dir, "..", "..", "..", "..", "..", "src", rel));
}
