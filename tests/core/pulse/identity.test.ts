/**
 * A session's group is its project, with no setup (design D4; spec
 * `pulse-board` "A session's group is its project, with no setup",
 * "One key rule names every group", "A caller with no group may read and
 * may not write"): the linked project, else the repository, else the
 * folder, all under the scoped-rule key rule.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { pulseGroupOf } from "../../../src/core/pulse/identity.ts";
import { writeVaultPointer } from "../../../src/core/brain/portability/pointer.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const mkTemp = tempDirs();

function setup(prefix: string): { root: string; vault: string } {
  const root = mkTemp(prefix);
  const vault = join(root, "vault");
  mkdirSync(vault, { recursive: true });
  return { root, vault };
}

describe("pulseGroupOf", () => {
  test("a linked project wins over an enclosing repository", () => {
    const { root, vault } = setup("o2b-group-linked-");
    const repo = join(root, "Outer Repo");
    mkdirSync(join(repo, ".git"), { recursive: true });
    const project = join(repo, "packages", "Alpha");
    const sub = join(project, "src");
    mkdirSync(sub, { recursive: true });
    writeVaultPointer(project, vault);
    expect(pulseGroupOf(sub, vault)).toBe("alpha");
  });

  test("a pointer naming another vault does not link the folder", () => {
    const { root, vault } = setup("o2b-group-other-vault-");
    const other = join(root, "other-vault");
    mkdirSync(other, { recursive: true });
    // Inside a repository of another name: ignoring the pointer gives the
    // repository's key, honouring it by mistake would give "gamma".
    const repo = join(root, "Outer Repo");
    mkdirSync(join(repo, ".git"), { recursive: true });
    const project = join(repo, "Gamma");
    mkdirSync(project, { recursive: true });
    writeVaultPointer(project, other);
    expect(pulseGroupOf(project, vault)).toBe("outer-repo");
  });

  test("an unlinked repository gives its root name keyed", () => {
    const { root, vault } = setup("o2b-group-repo-");
    const repo = join(root, "Beta Tools");
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(join(repo, "src"), { recursive: true });
    expect(pulseGroupOf(join(repo, "src"), vault)).toBe("beta-tools");
    expect(pulseGroupOf(join(repo, "src"), null)).toBe("beta-tools");
  });

  test("a worktree gives the main repository's key", () => {
    const { root, vault } = setup("o2b-group-worktree-");
    const main = join(root, "Beta Tools");
    const gitdir = join(main, ".git", "worktrees", "feature-x");
    mkdirSync(gitdir, { recursive: true });
    writeFileSync(join(gitdir, "commondir"), "../..\n");
    const wt = join(root, "trees", "feature-x");
    mkdirSync(wt, { recursive: true });
    writeFileSync(join(wt, ".git"), `gitdir: ${gitdir}\n`);
    expect(pulseGroupOf(wt, vault)).toBe("beta-tools");
  });

  test("a plain folder gives its keyed name", () => {
    const { root, vault } = setup("o2b-group-folder-");
    const notes = join(root, "My Notes");
    mkdirSync(notes, { recursive: true });
    expect(pulseGroupOf(notes, vault)).toBe("my-notes");
  });

  test("a linked project and an unlinked folder of one name give one key", () => {
    const { root, vault } = setup("o2b-group-same-");
    const linked = join(root, "a", "alpha");
    const unlinked = join(root, "b", "Alpha");
    mkdirSync(linked, { recursive: true });
    mkdirSync(unlinked, { recursive: true });
    writeVaultPointer(linked, vault);
    expect(pulseGroupOf(linked, vault)).toBe("alpha");
    expect(pulseGroupOf(unlinked, vault)).toBe("alpha");
  });

  test("a null directory and a name with no letter or digit give no group", () => {
    const { root, vault } = setup("o2b-group-none-");
    const odd = join(root, "--- !!");
    mkdirSync(odd, { recursive: true });
    expect(pulseGroupOf(null, vault)).toBeNull();
    expect(pulseGroupOf(odd, vault)).toBeNull();
  });

  test("a repository whose name keys to nothing falls through to the folder", () => {
    const { root, vault } = setup("o2b-group-fallthrough-");
    const repo = join(root, "___");
    mkdirSync(join(repo, ".git"), { recursive: true });
    const sub = join(repo, "Delta");
    mkdirSync(sub, { recursive: true });
    expect(pulseGroupOf(sub, vault)).toBe("delta");
  });
});
