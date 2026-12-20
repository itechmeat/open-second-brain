/**
 * The repository root of a directory, found by reading files only (design
 * D4 item 2): no `git` process is started, so a hook can use it.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { repositoryRootName } from "../../../../src/core/project-history/git/repo-root.ts";
import { tempDirs } from "../../../helpers/temp-dir.ts";

const mkTemp = tempDirs();

/** A main repository `name` with a `.git` directory under `parent`. */
function mainRepo(parent: string, name: string): string {
  const dir = join(parent, name);
  mkdirSync(join(dir, ".git", "worktrees"), { recursive: true });
  return dir;
}

/** A linked worktree `dir` of `main`, its `.git` file naming the git directory as `gitdir`. */
function worktree(main: string, dir: string, gitdirText: (gitdir: string) => string): void {
  const gitdir = join(main, ".git", "worktrees", "x");
  mkdirSync(gitdir, { recursive: true });
  writeFileSync(join(gitdir, "commondir"), "../..\n");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".git"), `gitdir: ${gitdirText(gitdir)}\n`);
}

describe("repositoryRootName", () => {
  test("a folder with a .git directory gives its own name, also from a subfolder", () => {
    const root = mkTemp("o2b-repo-root-dir-");
    const repo = mainRepo(root, "Beta Tools");
    const sub = join(repo, "src", "deep");
    mkdirSync(sub, { recursive: true });
    expect(repositoryRootName(repo)).toBe("Beta Tools");
    expect(repositoryRootName(sub)).toBe("Beta Tools");
  });

  test("a linked worktree with an absolute gitdir gives the main repository's name", () => {
    const root = mkTemp("o2b-repo-root-wt-");
    const main = mainRepo(root, "beta-tools");
    const wt = join(root, "elsewhere", "feature-x");
    worktree(main, wt, (gitdir) => gitdir);
    expect(repositoryRootName(wt)).toBe("beta-tools");
    const sub = join(wt, "src");
    mkdirSync(sub, { recursive: true });
    expect(repositoryRootName(sub)).toBe("beta-tools");
  });

  test("a linked worktree is named with no program on the path: no process is started", () => {
    const root = mkTemp("o2b-repo-root-nopath-");
    const main = mainRepo(root, "beta-tools");
    const wt = join(root, "elsewhere", "feature-x");
    worktree(main, wt, (gitdir) => gitdir);
    mkdirSync(join(wt, "pkg"), { recursive: true });
    const savedPath = process.env["PATH"];
    process.env["PATH"] = "";
    try {
      // A lookup through `git` would fail here; reading the files does not.
      expect(repositoryRootName(wt)).toBe("beta-tools");
      expect(repositoryRootName(join(wt, "pkg"))).toBe("beta-tools");
    } finally {
      if (savedPath === undefined) delete process.env["PATH"];
      else process.env["PATH"] = savedPath;
    }
  });

  test("a linked worktree with a relative gitdir gives the main repository's name", () => {
    const root = mkTemp("o2b-repo-root-rel-");
    const main = mainRepo(root, "beta-tools");
    const wt = join(root, "feature-x");
    worktree(main, wt, () => join("..", "beta-tools", ".git", "worktrees", "x"));
    const sub = join(wt, "pkg");
    mkdirSync(sub, { recursive: true });
    expect(repositoryRootName(sub)).toBe("beta-tools");
  });

  test.skipIf(process.platform !== "win32")("a Windows drive path in gitdir is followed", () => {
    const root = mkTemp("o2b-repo-root-win-");
    const main = mainRepo(root, "beta-tools");
    const wt = join(root, "feature-x");
    // The temp folder's absolute path starts with its drive letter on Windows.
    worktree(main, wt, (gitdir) => gitdir.replaceAll("\\", "/"));
    expect(repositoryRootName(wt)).toBe("beta-tools");
  });

  test("a worktree of a bare main repository gives its name without .git", () => {
    const root = mkTemp("o2b-repo-root-bare-");
    const bare = join(root, "repo.git");
    const gitdir = join(bare, "worktrees", "x");
    mkdirSync(gitdir, { recursive: true });
    writeFileSync(join(gitdir, "commondir"), "../..\n");
    const wt = join(root, "checkout");
    mkdirSync(wt, { recursive: true });
    writeFileSync(join(wt, ".git"), `gitdir: ${gitdir}\n`);
    expect(repositoryRootName(wt)).toBe("repo");
  });

  test("a submodule (a gitdir with no commondir) gives the submodule's folder", () => {
    const root = mkTemp("o2b-repo-root-sub-");
    const main = mainRepo(root, "outer");
    const modules = join(main, ".git", "modules", "inner");
    mkdirSync(modules, { recursive: true });
    const sub = join(main, "vendor", "inner");
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, ".git"), "gitdir: ../../.git/modules/inner\n");
    expect(repositoryRootName(sub)).toBe("inner");
  });

  test("a malformed or oversized .git file gives the folder holding it", () => {
    const root = mkTemp("o2b-repo-root-bad-");
    const malformed = join(root, "malformed");
    mkdirSync(malformed, { recursive: true });
    writeFileSync(join(malformed, ".git"), "not a pointer\n");
    expect(repositoryRootName(malformed)).toBe("malformed");
    const big = join(root, "big");
    mkdirSync(big, { recursive: true });
    writeFileSync(join(big, ".git"), `gitdir: ${"x".repeat(5000)}\n`);
    expect(repositoryRootName(big)).toBe("big");
    const dangling = join(root, "dangling");
    mkdirSync(dangling, { recursive: true });
    writeFileSync(join(dangling, ".git"), "gitdir: ../nowhere/.git/worktrees/x\n");
    expect(repositoryRootName(dangling)).toBe("dangling");
  });

  test("an oversized commondir gives the folder holding the .git file", () => {
    const root = mkTemp("o2b-repo-root-common-");
    const main = mainRepo(root, "main");
    const gitdir = join(main, ".git", "worktrees", "x");
    mkdirSync(gitdir, { recursive: true });
    writeFileSync(join(gitdir, "commondir"), "x".repeat(5000));
    const wt = join(root, "wt");
    mkdirSync(wt, { recursive: true });
    writeFileSync(join(wt, ".git"), `gitdir: ${gitdir}\n`);
    expect(repositoryRootName(wt)).toBe("wt");
  });

  // Holds only when no folder above the temp folder is a repository (a
  // runner whose TMPDIR lies inside a checkout is skipped).
  test.skipIf(repositoryRootName(tmpdir()) !== null)("no .git up to the root gives null", () => {
    const root = mkTemp("o2b-repo-root-none-");
    const plain = join(root, "notes", "sub");
    mkdirSync(plain, { recursive: true });
    expect(repositoryRootName(plain)).toBeNull();
  });
});
