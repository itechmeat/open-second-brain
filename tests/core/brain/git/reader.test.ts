/**
 * Git kernel: repo identity + sanitized read-only git reader
 * (Project History Suite, t_c812752c).
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { repoKey } from "../../../../src/core/project-history/git/identity.ts";
import {
  isFullSha,
  readCommits,
  readGitRepositoryLayout,
  readTags,
  revListRange,
  shaExists,
} from "../../../../src/core/project-history/git/reader.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../../../helpers/platform.ts";
import { HELD_AT_MOST_MS, heldByUnanswering } from "../../../helpers/unanswering-program.ts";
import { runChildModule } from "./fixtures/child-module.ts";
import { gitSandbox, REAL_GIT, srcModule, type GitSandbox } from "./fixtures/layouts.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let tmp: string;
let repo: string;

function git(...args: string[]): string {
  const env: Record<string, string | undefined> = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
  };
  // Git prefers these to user.name and user.email, which name the fixture's author.
  delete env["GIT_AUTHOR_NAME"];
  delete env["GIT_AUTHOR_EMAIL"];
  delete env["GIT_COMMITTER_NAME"];
  delete env["GIT_COMMITTER_EMAIL"];
  return execFileSync(
    "git",
    [
      "-C",
      repo,
      "-c",
      "user.name=Fixture Author",
      "-c",
      "user.email=fixture@example.com",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "tag.gpgsign=false",
      ...args,
    ],
    { encoding: "utf8", env },
  ).trim();
}

function commitFile(relPath: string, content: string, message: string): string {
  const abs = join(repo, relPath);
  mkdirSync(join(abs, ".."), { recursive: true });
  writeFileSync(abs, content);
  git("add", "--", relPath);
  git("commit", "-q", "-m", message);
  return git("rev-parse", "HEAD");
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-git-reader-"));
  repo = join(tmp, "fixture-repo");
  mkdirSync(repo, { recursive: true });
  git("init", "-q", "-b", "main");
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

// ── identity ────────────────────────────────────────────────────────────────

test("repoKey is deterministic, human-prefixed, and path-scoped", () => {
  const a = repoKey(repo);
  expect(a).toBe(repoKey(repo));
  expect(a.startsWith("fixture-repo-")).toBe(true);
  expect(a).toMatch(/^[a-z0-9-]+-[0-9a-f]{8}$/);
  const sibling = join(tmp, "fixture-repo-2");
  mkdirSync(sibling);
  expect(repoKey(sibling)).not.toBe(a);
});

test("repoKey sanitizes hostile basenames", () => {
  const weird = join(tmp, "My Repo (v2)!");
  mkdirSync(weird);
  const key = repoKey(weird);
  expect(key).toMatch(/^[a-z0-9-]+-[0-9a-f]{8}$/);
  expect(key.startsWith("my-repo-v2-")).toBe(true);
});

// ── sha validation ──────────────────────────────────────────────────────────

test("isFullSha accepts exactly 40 lowercase hex chars", () => {
  expect(isFullSha("a".repeat(40))).toBe(true);
  expect(isFullSha("A".repeat(40))).toBe(false);
  expect(isFullSha("a".repeat(39))).toBe(false);
  expect(isFullSha("a".repeat(41))).toBe(false);
  expect(isFullSha("--max-count=1; rm -rf /")).toBe(false);
  expect(isFullSha(42)).toBe(false);
  expect(isFullSha(null)).toBe(false);
});

// ── readCommits ─────────────────────────────────────────────────────────────

test("readCommits returns structured commits oldest-first with touched files", () => {
  const first = commitFile("src/a.ts", "export const a = 1;\n", "feat: add a");
  const second = commitFile("src/b.ts", "export const b = 2;\n", "fix: add b\n\nlonger body here");
  const commits = readCommits(repo, {});
  expect(commits).not.toBeNull();
  expect(commits!).toHaveLength(2);
  expect(commits![0]!.sha).toBe(first);
  expect(commits![1]!.sha).toBe(second);
  expect(commits![0]!.subject).toBe("feat: add a");
  expect(commits![0]!.files).toEqual(["src/a.ts"]);
  expect(commits![1]!.body).toBe("longer body here");
  expect(commits![1]!.authorName).toBe("Fixture Author");
  expect(commits![1]!.authorEmail).toBe("fixture@example.com");
  expect(commits![1]!.committedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
});

test("readCommits survives adversarial commit messages", () => {
  commitFile("a.txt", "x", 'subject with "quotes" \\x01 and %x00 percent-codes');
  commitFile(
    "b.txt",
    "y",
    "multi\n\nbody with\nnewlines, NUL-words, __COMMIT__ sentinels and unicode ✓",
  );
  const commits = readCommits(repo, {});
  expect(commits).not.toBeNull();
  expect(commits!).toHaveLength(2);
  expect(commits![0]!.subject).toContain("quotes");
  expect(commits![1]!.body).toContain("__COMMIT__ sentinels and unicode ✓");
  expect(commits![1]!.files).toEqual(["b.txt"]);
});

test("readCommits honours maxCount and range", () => {
  const first = commitFile("a.txt", "1", "one");
  commitFile("b.txt", "2", "two");
  const third = commitFile("c.txt", "3", "three");
  const bounded = readCommits(repo, { maxCount: 2 });
  expect(bounded!).toHaveLength(2);
  // maxCount keeps the NEWEST commits (git log semantics), still oldest-first.
  expect(bounded![1]!.sha).toBe(third);
  const ranged = readCommits(repo, { sinceSha: first });
  expect(ranged!).toHaveLength(2);
  expect(ranged!.map((c) => c.subject)).toEqual(["two", "three"]);
});

test("readCommits rejects an invalid range sha instead of passing it to git", () => {
  commitFile("a.txt", "1", "one");
  expect(() => readCommits(repo, { sinceSha: "HEAD~1; touch /tmp/pwned" })).toThrow(
    /sinceSha must be a full 40-hex/,
  );
});

test("readCommits includes merge commits with empty file list", () => {
  commitFile("a.txt", "1", "base");
  git("checkout", "-q", "-b", "feature");
  commitFile("f.txt", "f", "feature work");
  git("checkout", "-q", "main");
  commitFile("m.txt", "m", "main work");
  git("merge", "--no-ff", "-q", "-m", "merge: feature into main", "feature");
  const commits = readCommits(repo, {});
  const merge = commits!.find((c) => c.subject.startsWith("merge:"));
  expect(merge).toBeDefined();
  expect(merge!.files).toEqual([]);
});

test("readCommits is fail-soft on non-repos and empty repos", () => {
  const notRepo = join(tmp, "plain-dir");
  mkdirSync(notRepo);
  expect(readCommits(notRepo, {})).toBeNull();
  expect(readCommits(join(tmp, "missing"), {})).toBeNull();
  // Freshly-initialised repo with zero commits: empty array, not null.
  expect(readCommits(repo, {})).toEqual([]);
});

// ── readTags / revListRange / shaExists ─────────────────────────────────────

test("readTags returns lightweight and annotated tags peeled to commit shas", () => {
  const first = commitFile("a.txt", "1", "one");
  git("tag", "v0.1.0");
  const second = commitFile("b.txt", "2", "two");
  git("tag", "-a", "v0.2.0", "-m", "release v0.2.0");
  const tags = readTags(repo);
  expect(tags).not.toBeNull();
  expect(tags!).toHaveLength(2);
  const byName = new Map(tags!.map((t) => [t.name, t]));
  expect(byName.get("v0.1.0")!.targetSha).toBe(first);
  expect(byName.get("v0.2.0")!.targetSha).toBe(second);
});

test("readTags is empty on tagless repos and null on non-repos", () => {
  commitFile("a.txt", "1", "one");
  expect(readTags(repo)).toEqual([]);
  expect(readTags(join(tmp, "missing"))).toBeNull();
});

test("revListRange lists shas between two points, oldest-first", () => {
  const first = commitFile("a.txt", "1", "one");
  const second = commitFile("b.txt", "2", "two");
  const third = commitFile("c.txt", "3", "three");
  expect(revListRange(repo, first, third)).toEqual([second, third]);
  expect(revListRange(repo, null, first)).toEqual([first]);
  expect(() => revListRange(repo, "junk", third)).toThrow(/full 40-hex/);
  expect(() => revListRange(repo, first, "junk")).toThrow(/full 40-hex/);
});

test("shaExists validates input and probes the object store", () => {
  const sha = commitFile("a.txt", "1", "one");
  expect(shaExists(repo, sha)).toBe(true);
  expect(shaExists(repo, "0".repeat(40))).toBe(false);
  expect(shaExists(repo, "not-a-sha")).toBe(false);
});

// ── repository layout (task-board WP6, design D27.2) ──────────────────────────

let sandbox: GitSandbox | undefined;
afterEach(() => {
  sandbox?.cleanup();
  sandbox = undefined;
});

/** The layout of `dir`, failing the test when there is none. */
function layoutOf(dir: string) {
  const layout = readGitRepositoryLayout(dir);
  if (layout === null) throw new Error(`no layout for ${dir}`);
  return layout;
}

const real = (path: string): string => realpathSync.native(path);

describe("readGitRepositoryLayout", () => {
  test("a submodule: its working tree, git dir, common dir and superproject; no second run", () => {
    const sb = (sandbox = gitSandbox("o2b-layout-sub-"));
    sb.repo("lib");
    const app = sb.repo("app");
    sb.git("app", "submodule", "add", "-q", "--name", "lib", "../lib", "lib");
    const layout = layoutOf(join(app, "lib"));
    expect(layout).toEqual({
      topLevel: join(app, "lib"),
      gitDir: join(app, ".git", "modules", "lib"),
      commonDir: join(app, ".git", "modules", "lib"),
      superproject: app,
      bare: null,
      worktree: null,
    });
  });

  test("a plain repository: one git dir in its main checkout, two in a linked worktree", () => {
    const sb = (sandbox = gitSandbox("o2b-layout-plain-"));
    const app = sb.repo("app");
    sb.path("app/src/deep", true);
    sb.git("app", "worktree", "add", "-q", "../app-feature");
    const main = layoutOf(join(app, "src", "deep"));
    expect(main).toEqual({
      topLevel: app,
      gitDir: join(app, ".git"),
      commonDir: join(app, ".git"),
      superproject: null,
      bare: null,
      worktree: null,
    });
    const linked = layoutOf(sb.path("app-feature"));
    expect(linked).toEqual({
      topLevel: sb.path("app-feature"),
      gitDir: join(app, ".git", "worktrees", "app-feature"),
      commonDir: join(app, ".git"),
      superproject: null,
      bare: null,
      worktree: null,
    });
  });

  test.skipIf(IS_WINDOWS || REAL_GIT === null)(
    "POSIX only: a plain repository and its linked worktree are read with one git run",
    () => {
      const sb = (sandbox = gitSandbox("o2b-layout-count-"));
      sb.repo("app");
      sb.git("app", "worktree", "add", "-q", "../app-feature");
      const count = sb.path("runs.log");
      const fake = sb.fakeGit(`echo run >> ${JSON.stringify(count)}\nexec ${REAL_GIT} "$@"`);
      for (const dir of [sb.path("app"), sb.path("app-feature")]) {
        writeFileSync(count, "");
        const answer = runChildModule(
          sb,
          `import { readGitRepositoryLayout } from ${srcModule("core/project-history/git/reader.ts")};
console.log(JSON.stringify(readGitRepositoryLayout(${JSON.stringify(dir)})));`,
          fake,
        ) as { topLevel: string } | null;
        expect(answer?.topLevel).toBe(dir);
        expect(readFileSync(count, "utf8").split("\n").filter(Boolean)).toEqual(["run"]);
      }
    },
  );

  test("a worktree of a bare repository is bare", () => {
    const sb = (sandbox = gitSandbox("o2b-layout-bare-"));
    sb.repo("app");
    sb.git(".", "clone", "-q", "--bare", "app", "app.git");
    sb.git("app.git", "worktree", "add", "-q", "../wt1");
    const layout = layoutOf(sb.path("wt1"));
    expect(layout).toMatchObject({
      topLevel: sb.path("wt1"),
      commonDir: sb.path("app.git"),
      superproject: null,
      bare: true,
      worktree: null,
    });
  });

  test("a worktree of a submodule: not bare, with its relative core.worktree resolved against the common dir", () => {
    const sb = (sandbox = gitSandbox("o2b-layout-subwt-"));
    sb.repo("lib");
    const app = sb.repo("app");
    sb.git("app", "submodule", "add", "-q", "--name", "lib", "../lib", "libs/vendor-lib");
    expect(sb.git("app/.git/modules/lib", "config", "--get", "core.worktree")).toBe(
      "../../../libs/vendor-lib",
    );
    sb.git("app/libs/vendor-lib", "worktree", "add", "-q", "../../../lib-feature");
    const layout = layoutOf(sb.path("lib-feature"));
    expect(layout).toEqual({
      topLevel: sb.path("lib-feature"),
      gitDir: join(app, ".git", "modules", "lib", "worktrees", "lib-feature"),
      commonDir: join(app, ".git", "modules", "lib"),
      superproject: null,
      bare: false,
      worktree: join(app, "libs", "vendor-lib"),
    });
  });

  test("a moved-metadata checkout: its linked worktree is not bare and has no core.worktree", () => {
    const sb = (sandbox = gitSandbox("o2b-layout-moved-"));
    sb.path("src", true);
    sb.path("meta", true);
    sb.git(".", "init", "-q", "--separate-git-dir", "meta/site.git", "src/site");
    writeFileSync(sb.path("src/site/s.txt"), "s\n");
    sb.git("src/site", "add", "s.txt");
    sb.git("src/site", "commit", "-q", "-m", "s");
    sb.git("src/site", "worktree", "add", "-q", "../../site-wt");
    // The main checkout: one git dir, so nothing more is read.
    expect(layoutOf(sb.path("src/site"))).toEqual({
      topLevel: sb.path("src/site"),
      gitDir: sb.path("meta/site.git"),
      commonDir: sb.path("meta/site.git"),
      superproject: null,
      bare: null,
      worktree: null,
    });
    expect(layoutOf(sb.path("site-wt"))).toMatchObject({
      topLevel: sb.path("site-wt"),
      commonDir: sb.path("meta/site.git"),
      bare: false,
      worktree: null,
    });
  });

  test("null outside a work tree: a plain folder, a bare repository, a .git folder", () => {
    const sb = (sandbox = gitSandbox("o2b-layout-none-"));
    sb.repo("app");
    sb.git(".", "clone", "-q", "--bare", "app", "app.git");
    for (const dir of [sb.path("plain", true), sb.path("app.git"), sb.path("app/.git")]) {
      expect({ dir, layout: readGitRepositoryLayout(dir) }).toEqual({ dir, layout: null });
    }
    expect(real(sb.root)).toBe(sb.root);
  });
});

test.skipIf(process.platform === "win32")(
  "git that does not answer holds a process that serves others for one stretch",
  () => {
    const held = heldByUnanswering(tmp, "git", () => readCommits(repo, {}));
    expect(held.answer).toBeNull();
    expect(held.heldMs).toBeLessThan(HELD_AT_MOST_MS);
  },
  20_000,
);
