/**
 * Promises of `core/project-history`, tested through its door. The ones held
 * elsewhere: an unsafe commit id is refused before git starts, and no history
 * and an empty one differ (`tests/core/brain/git/reader.test.ts`,
 * `ingest.test.ts`); a git that gives no answer on the work of a session is
 * an error with a name (`tests/core/project-history/work-reads.test.ts`); the text of the operator in an architecture note survives
 * (`tests/core/brain/architect.test.ts`); a frozen vault gets nothing
 * (`tests/core/install/write-guards.test.ts`).
 */

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openProjectHistory } from "../../src/core/project-history/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { treeSnapshot } from "../helpers/vault-digest.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let base: string;
const repository = (): string => join(base, "repo");

function commit(name: string): void {
  writeFileSync(join(repository(), name), `${name}\n`);
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-C", repository(), "-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
      { env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } },
    );
  git("add", "-A");
  git("commit", "-q", "-m", `feat: ${name}`);
}

function vaultNamed(name: string): string {
  const vault = join(base, name);
  mkdirSync(join(vault, "Brain"), { recursive: true });
  return vault;
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "o2b-project-history-"));
  mkdirSync(repository());
  execFileSync("git", ["-C", repository(), "init", "-q", "-b", "main"]);
  commit("one.ts");
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

test("a read changes nothing in the repository", async () => {
  const history = await openProjectHistory().groups("repository", "history", "architecture");
  const vault = vaultNamed("vault");
  const before = treeSnapshot(repository(), { mtime: true });
  expect(history.readGitRepositoryLayout(repository())).not.toBeNull();
  expect(history.readGitWorkspaceIdentity(repository())).not.toBeNull();
  const bound = { timeoutMs: CLI_SPAWN_BUDGET_MS };
  expect(history.readWorkCheckout(repository(), bound)).not.toBeNull();
  expect(history.commitsSince(repository(), 0, bound)).toHaveLength(1);
  expect(history.uncommittedPaths(repository(), null, bound)).toEqual([]);
  expect(history.ingestGitHistory(vault, repository()).newCommits).toBe(1);
  expect(history.generateArchDocs(vault, repository())).toBeDefined();
  expect(treeSnapshot(repository(), { mtime: true })).toEqual(before);
});

test("a commit is stored once, however often the history is read", async () => {
  const { ingestGitHistory, listGitCommits } = await openProjectHistory().history();
  const vault = vaultNamed("vault");
  const { repoKey } = ingestGitHistory(vault, repository());
  const stored = listGitCommits(vault, repoKey);
  expect(stored).toHaveLength(1);
  expect(ingestGitHistory(vault, repository()).newCommits).toBe(0);
  expect(listGitCommits(vault, repoKey)).toEqual(stored);
});

test("vaults do not affect each other", async () => {
  const history = await openProjectHistory().groups("history", "architecture");
  const first = vaultNamed("first");
  const second = vaultNamed("second");
  const { repoKey } = history.ingestGitHistory(first, repository());
  history.generateArchDocs(first, repository());
  const kept = treeSnapshot(first, { mtime: true });
  expect(history.listGitRepos(second)).toEqual([]);

  commit("two.ts");
  // The second vault starts its own reading; the mark of the first is not its.
  expect(history.ingestGitHistory(second, repository()).newCommits).toBe(2);
  history.generateArchDocs(second, repository());
  expect(treeSnapshot(first, { mtime: true })).toEqual(kept);
  expect(history.listGitCommits(first, repoKey)).toHaveLength(1);
  expect(history.listGitCommits(second, repoKey)).toHaveLength(2);
  expect(history.ingestGitHistory(first, repository()).newCommits).toBe(1);
});
