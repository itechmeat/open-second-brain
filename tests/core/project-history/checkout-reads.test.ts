/**
 * The bounded reads a session start tells of a checkout from (change
 * session-start-context, design D3 and D4): its newest commits, the names of
 * its branches, and whether it holds a commit.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openProjectHistory } from "../../../src/core/project-history/index.ts";
import { checkout, commit, FIXTURE_BRANCH, git } from "../../helpers/checkout-fixture.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const BOUND = { timeoutMs: CLI_SPAWN_BUDGET_MS };
const { readNewestCommitSubjects, readLocalBranches, holdsCommit } =
  await openProjectHistory().repository();

let root: string;
let repo: string;
const saved = process.env["GIT_DIR"];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-checkout-reads-"));
  repo = checkout(join(root, "clone"));
});
afterEach(() => {
  if (saved === undefined) delete process.env["GIT_DIR"];
  else process.env["GIT_DIR"] = saved;
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe("the newest commits of a checkout", () => {
  test("are the newest ones, newest first, from any folder below it", () => {
    for (let i = 0; i < 6; i++) commit(repo, `change ${i}`);
    const inner = join(repo, "a", "b");
    mkdirSync(inner, { recursive: true });
    const read = readNewestCommitSubjects(inner, { ...BOUND, limit: 5 });
    expect(read.map((c) => c.subject)).toEqual([5, 4, 3, 2, 1].map((i) => `change ${i}`));
    expect(git(repo, "rev-parse", "HEAD").startsWith(read[0]!.id)).toBe(true);
    expect(read[0]!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test("are those that touch one folder, when a folder is named", () => {
    for (const folder of ["alpha", "beta", "[beta]"]) {
      mkdirSync(join(repo, folder));
      writeFileSync(join(repo, folder, "a.txt"), folder);
      git(repo, "add", "-A");
      git(repo, "commit", "-q", "-m", `work on ${folder}`);
    }
    const of = (dir: string, folder: string): ReadonlyArray<string> =>
      readNewestCommitSubjects(dir, { ...BOUND, limit: 5, folder }).map((c) => c.subject);
    expect(of(repo, "alpha")).toEqual(["work on alpha"]);
    expect(of(join(repo, "beta"), "beta")).toEqual(["work on beta"]);
    expect(of(repo, "[beta]")).toEqual(["work on [beta]"]);
  });

  test("are none without a repository, without a commit and with no time left", () => {
    const plain = join(root, "plain");
    mkdirSync(plain);
    expect(readNewestCommitSubjects(plain, { ...BOUND, limit: 5 })).toEqual([]);
    git(plain, "init", "-q");
    expect(readNewestCommitSubjects(plain, { ...BOUND, limit: 5 })).toEqual([]);
    expect(readNewestCommitSubjects(repo, { timeoutMs: 0, limit: 5 })).toEqual([]);
  });

  test("are those of the folder, whatever repository the environment names", () => {
    const other = checkout(join(root, "other"), null, "main");
    commit(other, "elsewhere");
    process.env["GIT_DIR"] = join(other, ".git");
    expect(readNewestCommitSubjects(repo, { ...BOUND, limit: 5 }).map((c) => c.subject)).toEqual([
      "first",
    ]);
  });
});

describe("the branches and commits of a checkout", () => {
  test("every local branch is named in full", () => {
    git(repo, "branch", "main");
    expect([...readLocalBranches(repo, BOUND)].toSorted()).toEqual([FIXTURE_BRANCH, "main"]);
    expect(readLocalBranches(root, BOUND)).toEqual([]);
  });

  test("a commit is held, is not held, or the answer is not known", () => {
    expect(holdsCommit(repo, git(repo, "rev-parse", "HEAD"), BOUND)).toBe(true);
    expect(holdsCommit(repo, "0123456789".repeat(4), BOUND)).toBe(false);
    expect(holdsCommit(repo, "--all", BOUND)).toBeNull();
    expect(holdsCommit(root, "0123456789".repeat(4), BOUND)).toBeNull();
    expect(holdsCommit(repo, git(repo, "rev-parse", "HEAD"), { timeoutMs: 0 })).toBeNull();
  });
});
