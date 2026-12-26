/**
 * A session's group is its project, with no setup (design D4; spec
 * `pulse-board` "A project is an association or a repository, and
 * everything else is outside projects", "A session's group is its
 * project, with no setup", "A caller with no group may read and may not
 * write"): a folder associated with the vault (a non-Git folder too),
 * else the repository with a worktree counted as its main repository,
 * else outside projects; a folder name alone is never a project, and no
 * working directory is no group at all.
 */
import { PULSE_HOST_FACTS } from "../../../src/core/maintenance/pulse-operations.ts";
import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { PULSE_OUTSIDE_GROUP } from "../../../src/core/pulse/constants.ts";
import {
  pulseEarlierProjectOf,
  pulseFolderKeyOf,
  pulseGoneProjectOf,
  pulseGroupOf,
  pulseProjectOf,
} from "../../../src/core/pulse/identity.ts";
import { linkProject } from "../../helpers/link-project.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const mkTemp = tempDirs();

function setup(prefix: string): { root: string; vault: string } {
  const root = mkTemp(prefix);
  const vault = join(root, "vault");
  mkdirSync(vault, { recursive: true });
  return { root, vault };
}

/** A linked worktree `trees/<name>` of the main repository at `main`, as git lays it out. */
function worktree(root: string, main: string, name: string): string {
  const gitdir = join(main, ".git", "worktrees", name);
  mkdirSync(gitdir, { recursive: true });
  writeFileSync(join(gitdir, "commondir"), "../..\n");
  const wt = join(root, "trees", name);
  mkdirSync(wt, { recursive: true });
  writeFileSync(join(wt, ".git"), `gitdir: ${gitdir}\n`);
  return wt;
}

describe("pulseProjectOf", () => {
  test("an associated folder that holds no .git is a project of its own", () => {
    const { root, vault } = setup("o2b-project-linked-plain-");
    const project = join(root, "Research Notes");
    mkdirSync(join(project, "drafts"), { recursive: true });
    linkProject(project, vault);
    expect(pulseProjectOf(join(project, "drafts"), vault, PULSE_HOST_FACTS)).toEqual({
      origin: "association",
      name: "Research Notes",
      key: "research-notes",
    });
  });

  test("an association wins over an enclosing repository", () => {
    const { root, vault } = setup("o2b-project-linked-");
    const repo = join(root, "Outer Repo");
    mkdirSync(join(repo, ".git"), { recursive: true });
    const project = join(repo, "packages", "Alpha");
    mkdirSync(join(project, "src"), { recursive: true });
    linkProject(project, vault);
    expect(pulseProjectOf(join(project, "src"), vault, PULSE_HOST_FACTS)).toEqual({
      origin: "association",
      name: "Alpha",
      key: "alpha",
    });
  });

  test("a pointer naming another vault associates nothing", () => {
    const { root, vault } = setup("o2b-project-other-vault-");
    const other = join(root, "other-vault");
    mkdirSync(other, { recursive: true });
    const repo = join(root, "Outer Repo");
    mkdirSync(join(repo, ".git"), { recursive: true });
    const project = join(repo, "Gamma");
    mkdirSync(project, { recursive: true });
    linkProject(project, other);
    expect(pulseProjectOf(project, vault, PULSE_HOST_FACTS)).toEqual({
      origin: "repository",
      name: "Outer Repo",
      key: "outer-repo",
    });
  });

  test("a repository linked to no vault, from a subfolder and with no vault served", () => {
    const { root, vault } = setup("o2b-project-repo-");
    const repo = join(root, "Beta Tools");
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(join(repo, "src"), { recursive: true });
    const expected = { origin: "repository", name: "Beta Tools", key: "beta-tools" } as const;
    expect(pulseProjectOf(join(repo, "src"), vault, PULSE_HOST_FACTS)).toEqual(expected);
    expect(pulseProjectOf(join(repo, "src"), null, PULSE_HOST_FACTS)).toEqual(expected);
  });

  test("a linked worktree counts as its main repository, never by its own folder", () => {
    const { root, vault } = setup("o2b-project-worktree-");
    const wt = worktree(root, join(root, "Beta Tools"), "feature-x");
    expect(pulseProjectOf(wt, vault, PULSE_HOST_FACTS)).toEqual({
      origin: "repository",
      name: "Beta Tools",
      key: "beta-tools",
    });
  });

  test("a plain folder is outside projects, whatever its name", () => {
    const { root, vault } = setup("o2b-project-plain-");
    for (const name of ["My Notes", "o2b", "--- !!"]) {
      const folder = join(root, name);
      mkdirSync(folder, { recursive: true });
      expect(pulseProjectOf(folder, vault, PULSE_HOST_FACTS)).toBe("outside");
      expect(pulseProjectOf(folder, null, PULSE_HOST_FACTS)).toBe("outside");
    }
  });

  test("a repository whose name keys to nothing is outside projects, never its subfolder", () => {
    const { root, vault } = setup("o2b-project-nameless-repo-");
    const repo = join(root, "___");
    mkdirSync(join(repo, ".git"), { recursive: true });
    const sub = join(repo, "Delta");
    mkdirSync(sub, { recursive: true });
    expect(pulseProjectOf(sub, vault, PULSE_HOST_FACTS)).toBe("outside");
  });

  // The working folder is resolved from its real path, once: a link to a
  // folder inside a repository (or an association) belongs to it. A path
  // that cannot be resolved keeps the lexical walk.
  test("a symbolic link to a folder inside a repository belongs to that repository", () => {
    const { root } = setup("o2b-project-link-");
    const repo = join(root, "alpha");
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(join(repo, "src"), { recursive: true });
    const alias = join(root, "alias");
    symlinkSync(join(repo, "src"), alias, "junction");
    const expected = { origin: "repository", name: "alpha", key: "alpha" } as const;
    expect(pulseProjectOf(join(repo, "src"), null, PULSE_HOST_FACTS)).toEqual(expected);
    expect(pulseProjectOf(alias, null, PULSE_HOST_FACTS)).toEqual(expected);
    expect(pulseGroupOf(alias, null, PULSE_HOST_FACTS)).toBe("alpha");
  });

  test("a link into a linked worktree counts as its main repository", () => {
    const { root, vault } = setup("o2b-project-link-worktree-");
    const wt = worktree(root, join(root, "Beta Tools"), "feature-x");
    mkdirSync(join(wt, "src"), { recursive: true });
    const alias = join(root, "elsewhere");
    symlinkSync(join(wt, "src"), alias, "junction");
    expect(pulseProjectOf(alias, vault, PULSE_HOST_FACTS)).toEqual({
      origin: "repository",
      name: "Beta Tools",
      key: "beta-tools",
    });
  });

  test("a link to a folder inside an associated folder belongs to the association", () => {
    const { root, vault } = setup("o2b-project-link-linked-");
    const project = join(root, "Research Notes");
    mkdirSync(join(project, "drafts"), { recursive: true });
    linkProject(project, vault);
    const alias = join(root, "drafts-link");
    symlinkSync(join(project, "drafts"), alias, "junction");
    expect(pulseProjectOf(alias, vault, PULSE_HOST_FACTS)).toEqual({
      origin: "association",
      name: "Research Notes",
      key: "research-notes",
    });
  });

  test("a path that cannot be resolved keeps the walk of its written path", () => {
    const { root } = setup("o2b-project-link-missing-");
    const repo = join(root, "alpha");
    mkdirSync(join(repo, ".git"), { recursive: true });
    expect(pulseProjectOf(join(repo, "not-yet-made"), null, PULSE_HOST_FACTS)).toEqual({
      origin: "repository",
      name: "alpha",
      key: "alpha",
    });
    expect(pulseProjectOf(join(root, "nowhere"), null, PULSE_HOST_FACTS)).toBe("outside");
  });

  test("no working directory is no group", () => {
    const { vault } = setup("o2b-project-none-");
    expect(pulseProjectOf(null, vault, PULSE_HOST_FACTS)).toBeNull();
    expect(pulseProjectOf("", vault, PULSE_HOST_FACTS)).toBeNull();
    expect(pulseProjectOf("   ", null, PULSE_HOST_FACTS)).toBeNull();
  });
});

describe("pulseGroupOf", () => {
  test("the group of a project is its key, outside projects has a group of its own", () => {
    const { root, vault } = setup("o2b-group-");
    const repo = join(root, "Beta Tools");
    mkdirSync(join(repo, ".git"), { recursive: true });
    const notes = join(root, "Outside");
    mkdirSync(notes, { recursive: true });
    expect(pulseGroupOf(repo, vault, PULSE_HOST_FACTS)).toBe("beta-tools");
    expect(pulseGroupOf(notes, vault, PULSE_HOST_FACTS)).toBe(PULSE_OUTSIDE_GROUP);
    // A repository named like the group still keys apart from it.
    const named = join(root, "outside-repo", "Outside");
    mkdirSync(join(named, ".git"), { recursive: true });
    expect(pulseGroupOf(named, vault, PULSE_HOST_FACTS)).toBe("outside");
    expect(pulseGroupOf(named, vault, PULSE_HOST_FACTS)).not.toBe(PULSE_OUTSIDE_GROUP);
    expect(pulseGroupOf(null, vault, PULSE_HOST_FACTS)).toBeNull();
  });
});

describe("the keys earlier releases gave", () => {
  test("a worktree of a bare repository with an upper-case .GIT suffix keeps the earlier key", () => {
    const { root, vault } = setup("o2b-project-bare-upper-");
    // A bare repository `Atlas.GIT` and a linked worktree of it, as git lays them out.
    const bare = join(root, "Atlas.GIT");
    const gitdir = join(bare, "worktrees", "wt");
    mkdirSync(gitdir, { recursive: true });
    writeFileSync(join(bare, "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(bare, "config"), "[core]\n\tbare = true\n");
    writeFileSync(join(gitdir, "commondir"), "../..\n");
    const wt = join(root, "trees", "wt");
    mkdirSync(wt, { recursive: true });
    writeFileSync(join(wt, ".git"), `gitdir: ${gitdir}\n`);
    // Today the suffix goes in any case; the earlier releases kept `.GIT`.
    expect(pulseProjectOf(wt, vault, PULSE_HOST_FACTS)).toMatchObject({ key: "atlas" });
    expect(pulseEarlierProjectOf(wt, vault, PULSE_HOST_FACTS)).toEqual({
      origin: "repository",
      name: "Atlas.GIT",
      key: "atlas-git",
    });
    expect(pulseFolderKeyOf(wt, vault, PULSE_HOST_FACTS)).toBe("atlas-git");
    // A board that holds the earlier project keeps the worktree in it.
    expect(pulseProjectOf(wt, vault, PULSE_HOST_FACTS, (key) => key === "atlas-git")).toMatchObject(
      {
        key: "atlas-git",
      },
    );
    // A lower-case suffix was stripped then too: the keys agree and nothing is kept.
    const lower = join(root, "Zephyr.git");
    const lowerGitdir = join(lower, "worktrees", "wt2");
    mkdirSync(lowerGitdir, { recursive: true });
    writeFileSync(join(lower, "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(lowerGitdir, "commondir"), "../..\n");
    const wt2 = join(root, "trees", "wt2");
    mkdirSync(wt2, { recursive: true });
    writeFileSync(join(wt2, ".git"), `gitdir: ${lowerGitdir}\n`);
    expect(pulseEarlierProjectOf(wt2, vault, PULSE_HOST_FACTS)).toBeNull();
    expect(pulseFolderKeyOf(wt2, vault, PULSE_HOST_FACTS)).toBe("zephyr");
  });
});

describe("pulseGoneProjectOf", () => {
  /** A repository at `dir` whose remote names it otherwise than its folder does. */
  function named(dir: string): string {
    mkdirSync(join(dir, ".git"), { recursive: true });
    writeFileSync(
      join(dir, ".git", "config"),
      '[remote "origin"]\n\turl = https://example.invalid/org/app.git\n',
    );
    return dir;
  }

  test("a linked folder that is gone keeps its name, not one of the repository around it", () => {
    const { root, vault } = setup("o2b-gone-linked-");
    const folder = join(named(join(root, "repo")), "packages", "alpha");
    mkdirSync(folder, { recursive: true });
    linkProject(folder, vault);
    const before = {
      project: pulseProjectOf(folder, vault, PULSE_HOST_FACTS)!,
      earlier: pulseEarlierProjectOf(folder, vault, PULSE_HOST_FACTS),
    };
    const recorded = { folder, via: "linked", name: "alpha" } as const;
    expect(pulseGoneProjectOf(recorded, vault, PULSE_HOST_FACTS)).toEqual(before);
    rmSync(folder, { recursive: true });
    expect(pulseGoneProjectOf(recorded, vault, PULSE_HOST_FACTS)).toEqual(before);
    expect(before.earlier).toBeNull();
  });

  test("a worktree that is gone is what it was, though its main folder is linked", () => {
    const { root, vault } = setup("o2b-gone-worktree-");
    const main = named(join(root, "main"));
    linkProject(main, vault);
    const wt = worktree(root, main, "feature");
    const before = {
      project: pulseProjectOf(wt, vault, PULSE_HOST_FACTS)!,
      earlier: pulseEarlierProjectOf(wt, vault, PULSE_HOST_FACTS),
    };
    expect(before).toMatchObject({ project: { key: "app" }, earlier: { key: "main" } });
    rmSync(wt, { recursive: true });
    const recorded = { folder: main, via: "repository" } as const;
    expect(pulseGoneProjectOf(recorded, vault, PULSE_HOST_FACTS)).toEqual(before);
  });
});
