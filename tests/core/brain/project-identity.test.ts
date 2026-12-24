/**
 * A project's identity (change topics-by-project, advice section 3): one
 * function names the project of a working folder, the first that applies:
 * the explicit pointer (`.o2b-vault.json`, its `project` field or the
 * linked folder's name), the repository's common directory with its
 * normalised remote, the repository's own folder name with the home
 * folder, a file system root, a temp root and the vault refused, else no
 * project. Only the slug is ever returned: no path, no host, no owner, no
 * credential.
 */

import { describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { linkProject, processLinks, recordLink } from "../../helpers/link-project.ts";
import { VAULT_POINTER_FILE } from "../../../src/core/paths/index.ts";
import {
  projectIdentityOf,
  projectKeyOf,
  remoteRepositoryName,
} from "../../../src/core/brain/project-identity.ts";
import { recordOriginOf } from "../../../src/core/brain/record-origin.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const mkTemp = tempDirs();

/** A main repository at `dir` with a `.git` directory and, optionally, a config text. */
function repo(dir: string, config?: string): string {
  mkdirSync(join(dir, ".git", "worktrees"), { recursive: true });
  if (config !== undefined) writeFileSync(join(dir, ".git", "config"), config);
  return dir;
}

/** A linked worktree of `main` at `dir`. */
function worktree(main: string, dir: string, name: string): string {
  const gitdir = join(main, ".git", "worktrees", name);
  mkdirSync(gitdir, { recursive: true });
  writeFileSync(join(gitdir, "commondir"), "../..\n");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".git"), `gitdir: ${gitdir}\n`);
  return dir;
}

function origin(url: string, extra = ""): string {
  return (
    "[core]\n\trepositoryformatversion = 0\n" +
    `[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n` +
    extra
  );
}

/** Options that refuse nothing the test did not name. */
function opts(root: string) {
  return {
    homeDir: join(root, "home-not-here"),
    tempRoots: [] as string[],
    configPaths: processLinks(),
  };
}

describe("remoteRepositoryName", () => {
  test("every network remote form gives the repository's name alone; a remote on this machine none", () => {
    const cases: Array<[string, string | null]> = [
      ["https://alice:s3cret@github.com/Org/My-Repo.git", "My-Repo"],
      ["https://github.com/org/repo", "repo"],
      ["https://github.com/org/repo/", "repo"],
      ["git@github.com:org/repo.git", "repo"],
      ["github.com:repo.git", "repo"],
      ["ssh://git@host.example:2222/group/sub/tool.git", "tool"],
      ["git://host/a/b.git", "b"],
      ["/srv/git/atlas.git", null],
      ["file:///srv/git/atlas", null],
      ["C:\\repos\\atlas.git", null],
      ["../shared/atlas.git", null],
      ["https://host.example/", null],
      ["https://host.example", null],
      ["", null],
      ["   ", null],
      [".git", null],
    ];
    for (const [url, want] of cases) expect([url, remoteRepositoryName(url)]).toEqual([url, want]);
  });

  test("a one-letter ssh host alias is a host, with or without a user; a drive path stays a path", () => {
    const cases: Array<[string, string | null]> = [
      ["h:org/atlas.git", "atlas"],
      ["git@h:org/atlas.git", "atlas"],
      ["C:/repos/atlas.git", null],
      ["C:\\repos\\atlas.git", null],
      ["d:\\atlas", null],
    ];
    for (const [url, want] of cases) expect([url, remoteRepositoryName(url)]).toEqual([url, want]);
  });

  test("a query, a fragment or an inline comment never reaches the name", () => {
    const cases: Array<[string, string | null]> = [
      ["https://host/org/atlas.git?token=s3cret", "atlas"],
      ["https://host/org/atlas.git#main", "atlas"],
      ["https://host/org/atlas?ref=x#y", "atlas"],
      ["git@host:org/atlas.git?x=1", "atlas"],
      // A query or a fragment right after the host holds no repository path.
      ["https://git.example?token=/secret-token", null],
      ["https://git.example#/secret-token", null],
      ["https://alice@git.example?x=/org/secret-token.git", null],
    ];
    for (const [url, want] of cases) expect([url, remoteRepositoryName(url)]).toEqual([url, want]);
    const root = mkTemp("o2b-identity-query-");
    for (const [i, line] of [
      "https://github.com/org/atlas.git # mirror",
      "https://github.com/org/atlas.git ; mirror",
      '"https://github.com/org/atlas.git" # quoted',
    ].entries()) {
      const main = repo(join(root, `clone-${i}`), origin(line));
      const id = projectIdentityOf(main, null, opts(root));
      expect([line, id]).toEqual([line, { key: "atlas", name: "atlas", via: "remote" }]);
    }
    for (const url of ["https://h/o/atlas.git?token=s3cret", "https://h?token=/s3cret"]) {
      const leaky = repo(join(root, "leaky"), origin(url));
      const text = JSON.stringify(projectIdentityOf(leaky, null, opts(root)));
      expect(text).not.toContain("token");
      expect(text).not.toContain("s3cret");
    }
    // The folder names a repository whose remote holds no repository path.
    const hostOnly = repo(join(root, "host-query"), origin("https://h?token=/s3cret"));
    expect(projectIdentityOf(hostOnly, null, opts(root))).toEqual({
      key: "host-query",
      name: "host-query",
      via: "repository",
    });
  });
});

describe("projectIdentityOf", () => {
  test("an explicit pointer names the project: its project field, else the linked folder", () => {
    const root = mkTemp("o2b-identity-pointer-");
    const vault = join(root, "vault");
    mkdirSync(vault, { recursive: true });
    const linked = repo(join(root, "Linked_Dir"), origin("git@h:o/remote-name.git"));
    linkProject(linked, vault);
    const sub = join(linked, "src");
    mkdirSync(sub, { recursive: true });
    expect(projectIdentityOf(sub, vault, opts(root))).toMatchObject({
      key: "linked-dir",
      via: "linked",
    });

    // A monorepo package names itself in its own pointer.
    const pkg = join(linked, "packages", "web");
    mkdirSync(pkg, { recursive: true });
    writeFileSync(
      join(pkg, VAULT_POINTER_FILE),
      JSON.stringify({ vault, linked_at: null, project: "Atlas Web" }),
    );
    recordLink(pkg, vault);
    expect(projectIdentityOf(join(pkg), vault, opts(root))).toMatchObject({
      key: "atlas-web",
      via: "named",
    });
  });

  test("a pointer in the home folder or a temp root names no project and hides none", () => {
    const root = mkTemp("o2b-identity-home-pointer-");
    const vault = join(root, "vault");
    mkdirSync(vault, { recursive: true });
    // The home folder is named after the account; a pointer there must not make it a project.
    const home = join(root, "alice");
    mkdirSync(join(home, "Documents"), { recursive: true });
    linkProject(home, vault);
    const homeOpts = { homeDir: home, tempRoots: [] as string[], configPaths: processLinks() };
    expect(projectIdentityOf(home, vault, homeOpts)).toBeNull();
    expect(projectIdentityOf(join(home, "Documents"), vault, homeOpts)).toBeNull();
    // The project field of such a pointer names nothing either.
    writeFileSync(
      join(home, VAULT_POINTER_FILE),
      JSON.stringify({ vault, linked_at: null, project: "Alice Notes" }),
    );
    expect(projectIdentityOf(join(home, "Documents"), vault, homeOpts)).toBeNull();
    // A repository below it is still named by its own rule.
    const atlas = repo(join(home, "src", "atlas-checkout"), origin("https://h/o/atlas.git"));
    expect(projectIdentityOf(atlas, vault, homeOpts)).toMatchObject({
      key: "atlas",
      via: "remote",
    });
    // A pointer in a temp root names nothing.
    const temp = join(root, "scratch");
    mkdirSync(join(temp, "x"), { recursive: true });
    linkProject(temp, vault);
    expect(projectIdentityOf(join(temp, "x"), vault, opts(root))).toMatchObject({ key: "scratch" });
    expect(
      projectIdentityOf(join(temp, "x"), vault, {
        homeDir: home,
        tempRoots: [temp],
        configPaths: processLinks(),
      }),
    ).toBeNull();
  });

  test("a pointer nobody linked on this machine neither names nor hides the project", () => {
    const root = mkTemp("o2b-identity-unlinked-");
    const vault = join(root, "vault");
    mkdirSync(vault, { recursive: true });
    const outer = join(root, "outer");
    const dir = repo(join(outer, "work"), origin("https://h/o/tool.git"));
    const loose = join(outer, "loose");
    mkdirSync(loose);
    for (const folder of [dir, loose]) {
      const pointer = { vault, linked_at: null, project: "Hijack" };
      writeFileSync(join(folder, VAULT_POINTER_FILE), JSON.stringify(pointer));
    }
    expect(projectIdentityOf(dir, vault, opts(root))).toMatchObject({ key: "tool", via: "remote" });
    expect(projectIdentityOf(loose, vault, opts(root))).toBeNull();
    // A folder above that this machine linked gives its name past both.
    linkProject(outer, vault);
    expect(projectIdentityOf(loose, vault, opts(root))).toMatchObject({
      key: "outer",
      via: "linked",
    });
    recordLink(loose, vault);
    expect(projectIdentityOf(loose, vault, opts(root))).toMatchObject({ key: "hijack" });
  });

  test("a pointer naming another vault neither names nor hides the project", () => {
    const root = mkTemp("o2b-identity-other-vault-");
    const vault = join(root, "vault");
    const other = join(root, "other-vault");
    mkdirSync(vault, { recursive: true });
    mkdirSync(other, { recursive: true });
    const dir = repo(join(root, "work"), origin("https://h/o/tool.git"));
    writeFileSync(
      join(dir, VAULT_POINTER_FILE),
      JSON.stringify({ vault: other, linked_at: null, project: "Hijack" }),
    );
    recordLink(dir, other);
    expect(projectIdentityOf(dir, vault, opts(root))).toMatchObject({ key: "tool", via: "remote" });
  });

  test("the remote names the project: every worktree and every clone of one repository is one", () => {
    const root = mkTemp("o2b-identity-remote-");
    const main = repo(join(root, "checkout-a"), origin("https://u:t@github.com/Org/Atlas.git"));
    const wt1 = worktree(main, join(root, "wt", "feature-one"), "feature-one");
    const wt2 = worktree(main, join(root, "elsewhere", "fix"), "fix");
    const clone = repo(join(root, "other-machine-name"), origin("git@github.com:Org/Atlas.git"));
    const keys = [main, wt1, wt2, clone].map((d) => projectIdentityOf(d, null, opts(root)));
    for (const k of keys) expect(k).toMatchObject({ key: "atlas", via: "remote" });
  });

  test("only the slug leaves: no path, host, owner or credential is part of what it returns", () => {
    const root = mkTemp("o2b-identity-private-");
    const main = repo(
      join(root, "secret-folder"),
      origin("https://alice:token123@git.example.org/alice/atlas.git"),
    );
    const found = projectIdentityOf(main, null, opts(root))!;
    const text = JSON.stringify(found);
    for (const word of ["alice", "token123", "git.example.org", "secret-folder", root]) {
      expect(text.includes(word)).toBe(false);
    }
    expect(Object.keys(found).toSorted()).toEqual(["key", "name", "via"]);
  });

  test("no origin: the only remote names it; several remotes without origin name none", () => {
    const root = mkTemp("o2b-identity-remotes-");
    const single = repo(
      join(root, "single"),
      '[remote "upstream"]\n\turl = https://h/x/solo.git\n',
    );
    expect(projectIdentityOf(single, null, opts(root))).toMatchObject({ key: "solo" });
    const many = repo(
      join(root, "Many Remotes"),
      '[remote "a"]\n\turl = https://h/x/one.git\n[remote "b"]\n\turl = https://h/x/two.git\n',
    );
    expect(projectIdentityOf(many, null, opts(root))).toMatchObject({
      key: "many-remotes",
      via: "repository",
    });
  });

  test("a repository without a remote is named by its main folder, also from a worktree", () => {
    const root = mkTemp("o2b-identity-noremote-");
    const main = repo(join(root, "Beta_Tools"));
    const wt = worktree(main, join(root, "wt-x"), "wt-x");
    expect(projectIdentityOf(main, null, opts(root))).toMatchObject({
      key: "beta-tools",
      via: "repository",
    });
    expect(projectIdentityOf(wt, null, opts(root))).toMatchObject({ key: "beta-tools" });
  });

  test("an arbitrary folder, the home folder, a temp root and the vault are no project", () => {
    const root = mkTemp("o2b-identity-refused-");
    const plain = join(root, "plain", "folder");
    mkdirSync(plain, { recursive: true });
    expect(projectIdentityOf(plain, null, opts(root))).toBeNull();

    const home = repo(join(root, "home"), origin("https://h/me/dotfiles.git"));
    const deep = join(home, "notes");
    mkdirSync(deep, { recursive: true });
    expect(
      projectIdentityOf(deep, null, { homeDir: home, tempRoots: [], configPaths: processLinks() }),
    ).toBeNull();

    const temp = repo(join(root, "tmp"));
    expect(
      projectIdentityOf(temp, null, {
        homeDir: home,
        tempRoots: [temp],
        configPaths: processLinks(),
      }),
    ).toBeNull();

    const vault = repo(join(root, "vault"), origin("https://h/me/vault.git"));
    const inVault = join(vault, "Brain");
    mkdirSync(inVault, { recursive: true });
    expect(projectIdentityOf(inVault, vault, opts(root))).toBeNull();

    expect(projectIdentityOf(null, null, opts(root))).toBeNull();
    expect(projectIdentityOf("", null, opts(root))).toBeNull();
  });

  test("a remote defined in an included config file names the project; includes are bounded", () => {
    const root = mkTemp("o2b-identity-include-");
    const main = repo(join(root, "checkout-a"), "[include]\n\tpath = remote.cfg\n");
    writeFileSync(join(main, ".git", "remote.cfg"), origin("https://h/o/atlas.git"));
    expect(projectIdentityOf(main, null, opts(root))).toEqual({
      key: "atlas",
      name: "atlas",
      via: "remote",
    });
    // An include that includes itself ends; the folder then names the project.
    const loop = repo(join(root, "looping"), "[include]\n\tpath = config\n");
    expect(projectIdentityOf(loop, null, opts(root))).toMatchObject({ key: "looping" });
    // A conditional include is not followed: git decides it from facts this rule does not read.
    const conditional = repo(
      join(root, "conditional"),
      '[includeIf "gitdir:~/work/"]\n\tpath = remote.cfg\n',
    );
    writeFileSync(join(conditional, ".git", "remote.cfg"), origin("https://h/o/atlas.git"));
    expect(projectIdentityOf(conditional, null, opts(root))).toMatchObject({ key: "conditional" });
  });

  test("the include traversal reads each config file once and stops at a fixed budget", () => {
    const root = mkTemp("o2b-identity-include-budget-");
    // Eleven files, each of the first ten including the next three times:
    // followed blindly that is 3^10 reads of the last file.
    const fan = repo(
      join(root, "fan"),
      "[include]\n\tpath = f1.cfg\n\tpath = f1.cfg\n\tpath = f1.cfg\n",
    );
    for (let i = 1; i <= 10; i++) {
      const next = i < 10 ? `f${i + 1}.cfg` : null;
      writeFileSync(
        join(fan, ".git", `f${i}.cfg`),
        next === null
          ? origin("https://h/o/atlas.git")
          : `[include]\n\tpath = ${next}\n\tpath = ${next}\n\tpath = ${next}\n`,
      );
    }
    // A wide tree of distinct files: three new files at every level.
    const wide = repo(join(root, "wide"), "[include]\n\tpath = w-0.cfg\n");
    const levels = 6;
    const files: string[] = ["w-0.cfg"];
    for (let level = 0; level < levels; level++) {
      const next: string[] = [];
      for (const name of files.slice(-(3 ** level))) {
        const children = [0, 1, 2].map((c) => `${name.replace(".cfg", "")}-${c}.cfg`);
        writeFileSync(
          join(wide, ".git", name),
          `[include]\n${children.map((c) => `\tpath = ${c}\n`).join("")}`,
        );
        next.push(...children);
      }
      for (const name of next) writeFileSync(join(wide, ".git", name), "[core]\n\tbare = false\n");
      files.push(...next);
    }
    const opens = spyOn(fs, "openSync");
    try {
      // The remote at the end of the fan still names the project.
      expect(projectIdentityOf(fan, null, opts(root))?.key).toBe("atlas");
      const fanReads = opens.mock.calls.filter((c) => String(c[0]).endsWith(".cfg")).length;
      expect(fanReads).toBeLessThanOrEqual(10);
      opens.mockClear();
      projectIdentityOf(wide, null, opts(root));
      const wideReads = opens.mock.calls.filter((c) => String(c[0]).endsWith(".cfg")).length;
      expect(files.length).toBeGreaterThan(1000);
      expect(wideReads).toBeLessThanOrEqual(32);
    } finally {
      opens.mockRestore();
    }
  });

  test("a linked worktree whose own folder is the home folder is no project, as the board says", () => {
    const root = mkTemp("o2b-identity-home-worktree-");
    const main = repo(join(root, "atlas"), origin("https://h/o/atlas.git"));
    const home = worktree(main, join(root, "home"), "home");
    mkdirSync(join(home, "notes"), { recursive: true });
    expect(
      projectIdentityOf(join(home, "notes"), null, {
        homeDir: home,
        tempRoots: [],
        configPaths: processLinks(),
      }),
    ).toBeNull();
    // A worktree outside the refused folders still names the project.
    const wt = worktree(main, join(root, "atlas-wt"), "atlas-wt");
    expect(
      projectIdentityOf(wt, null, { homeDir: home, tempRoots: [], configPaths: processLinks() })
        ?.key,
    ).toBe("atlas");
  });

  test("a remote that names no repository falls back to the folder; a bad config never throws", () => {
    const root = mkTemp("o2b-identity-fallback-");
    const hostOnly = repo(join(root, "host-only"), origin("https://host.example/"));
    expect(projectIdentityOf(hostOnly, null, opts(root))).toMatchObject({
      key: "host-only",
      via: "repository",
    });
    const dirConfig = repo(join(root, "dir-config"));
    mkdirSync(join(dirConfig, ".git", "config"), { recursive: true });
    expect(projectIdentityOf(dirConfig, null, opts(root))).toMatchObject({ key: "dir-config" });
  });

  test("a broken or malformed .git names no project; a bare repository's .git suffix in any case", () => {
    const root = mkTemp("o2b-identity-broken-");
    // A worktree whose main repository moved away: its gitdir is gone.
    const main = repo(join(root, "atlas"));
    const wt = worktree(main, join(root, "atlas-wt"), "atlas-wt");
    renameSync(main, join(root, "atlas-moved"));
    expect(projectIdentityOf(wt, null, opts(root))).toBeNull();
    // A .git file that names no git directory.
    const junk = join(root, "junk");
    mkdirSync(junk, { recursive: true });
    writeFileSync(join(junk, ".git"), "not a gitdir\n");
    expect(projectIdentityOf(junk, null, opts(root))).toBeNull();
    // A bare repository named in upper case, from a worktree.
    const bare = join(root, "Atlas.GIT");
    mkdirSync(join(bare, "worktrees", "wt"), { recursive: true });
    writeFileSync(join(bare, "worktrees", "wt", "commondir"), "../..\n");
    const linked = join(root, "linked");
    mkdirSync(linked, { recursive: true });
    writeFileSync(join(linked, ".git"), `gitdir: ${join(bare, "worktrees", "wt")}\n`);
    expect(projectIdentityOf(linked, null, opts(root))?.key).toBe("atlas");
  });

  test("no process is started: the identity is read from files with an empty PATH", () => {
    const root = mkTemp("o2b-identity-nopath-");
    const main = repo(join(root, "c"), origin("git@h:o/no-process.git"));
    const wt = worktree(main, join(root, "w"), "w");
    const saved = process.env["PATH"];
    process.env["PATH"] = "";
    try {
      expect(projectKeyOf(wt, null, opts(root))).toBe("no-process");
    } finally {
      if (saved === undefined) delete process.env["PATH"];
      else process.env["PATH"] = saved;
    }
  });
});

describe("records carry the identity", () => {
  test("a record written in an unlinked repository carries its project, by the remote", () => {
    const root = mkTemp("o2b-identity-origin-");
    const vault = join(root, "vault");
    mkdirSync(vault, { recursive: true });
    const main = repo(join(root, "local-name"), origin("https://h/o/shared-name.git"));
    const wt = worktree(main, join(root, "wt"), "wt");
    expect(recordOriginOf(wt, vault, null, processLinks()).project).toBe("shared-name");
    // A linked folder keeps the key its records already carry.
    linkProject(main, vault);
    expect(recordOriginOf(main, vault, null, processLinks()).project).toBe("local-name");
    // Outside any repository nothing is invented.
    const plain = join(root, "plain");
    mkdirSync(plain, { recursive: true });
    expect(recordOriginOf(plain, vault, null, processLinks()).project).toBeUndefined();
  });
});
