/**
 * Reading a repository starts no program its own `.git/config` names. The
 * configuration of an unpacked archive is somebody else's, and git runs a
 * file system monitor, a signature program, a hook, a content filter or the
 * transport of a partial clone from it without being asked.
 */

import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

import { listDirtyMarkdownPaths, VaultDirtyError } from "../../../../src/cli/vault-dirty.ts";
import { gitActivity } from "../../../../src/core/discipline/activity-git.ts";
import { openProjectHistory } from "../../../../src/core/project-history/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../../helpers/cli-timeout.ts";
import { tempDirs } from "../../../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const BOUND = { timeoutMs: CLI_SPAWN_BUDGET_MS };
const mkTemp = tempDirs();
const ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_AUTHOR_NAME: "a",
  GIT_AUTHOR_EMAIL: "a@x.test",
  GIT_COMMITTER_NAME: "a",
  GIT_COMMITTER_EMAIL: "a@x.test",
};

let repo = "";
let ran = "";
let head = "";

const git = (args: string[], input?: string) =>
  execFileSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    env: ENV,
    ...(input === undefined ? {} : { input }),
    stdio: ["pipe", "pipe", "ignore"],
  }).trim();

/** A program that leaves a file named `name` in `ran`, as a path git can start. */
function program(name: string): string {
  const file = join(repo, "..", `${name}.sh`);
  const marker = join(ran, name).replaceAll("\\", "/");
  writeFileSync(file, `#!/bin/sh\n: > "${marker}"\nexit 0\n`);
  chmodSync(file, 0o755);
  return file.replaceAll("\\", "/");
}

beforeAll(() => {
  const root = mkTemp("o2b-git-folder-");
  repo = join(root, "repo");
  ran = join(root, "ran");
  mkdirSync(repo);
  mkdirSync(ran);
  git(["init", "-q", "-b", "main"]);
  writeFileSync(join(repo, "note.md"), "one\n");
  writeFileSync(join(repo, ".gitattributes"), "*.md filter=own diff=own\n");
  git(["add", "."]);
  git(["commit", "-q", "-m", "first"]);
  // A signed commit, so a check of signatures has something to check.
  const signed = git(["cat-file", "commit", "HEAD"]).replace(
    "\n\n",
    "\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n iQ\n -----END PGP SIGNATURE-----\n\n",
  );
  head = git(["hash-object", "-t", "commit", "-w", "--stdin"], `${signed}\n`);
  git(["update-ref", "HEAD", head]);

  mkdirSync(join(repo, ".git", "hooks"), { recursive: true });
  writeFileSync(
    join(repo, ".git", "hooks", "post-index-change"),
    readFileSync(program("hook"), "utf8"),
  );
  chmodSync(join(repo, ".git", "hooks", "post-index-change"), 0o755);
  for (const [key, value] of [
    ["core.fsmonitor", program("monitor")],
    ["log.showSignature", "true"],
    ["gpg.program", program("signature")],
    ["filter.own.clean", program("filter")],
    ["filter.own.process", program("filter-process")],
    ["filter.own.required", "true"],
    ["diff.own.textconv", program("textconv")],
    ["diff.external", program("external-diff")],
  ] as const) {
    git(["config", key, value]);
  }
});

/** The programs that ran since the last call. */
function programsRun(): string[] {
  const names = readdirSync(ran).toSorted();
  for (const name of names) rmSync(join(ran, name));
  return names;
}

/** Yesterday to tomorrow. */
function window(): { startUtc: Date; endUtc: Date } {
  const day = 24 * 60 * 60_000;
  return { startUtc: new Date(Date.now() - day), endUtc: new Date(Date.now() + day) };
}

/** A changed file of the same length, so git has to read it. */
function touchNote(text: string): void {
  writeFileSync(join(repo, "note.md"), text);
  const later = new Date(Date.now() + 5_000);
  utimesSync(join(repo, "note.md"), later, later);
}

describe("a repository whose configuration names programs", () => {
  test("starts them for a plain git, so the cases below prove something", () => {
    touchNote("two\n");
    try {
      git(["log", "-1"]);
      git(["status", "--porcelain"]);
    } catch {
      // The filter answers nothing git can use; that it ran is the point.
    }
    const names = programsRun();
    for (const name of ["monitor", "signature", "filter-process"]) expect(names).toContain(name);
  });

  test("is read whole, and none of them runs", async () => {
    touchNote("six\n");
    const { derivedStoreGitState, ingestGitHistory, listGitCommits, readGitWorkspaceIdentity } =
      await openProjectHistory().groups("repository", "history");
    const vault = mkTemp("o2b-git-folder-vault-");
    mkdirSync(join(vault, "Brain"));
    const { repoKey } = ingestGitHistory(vault, repo);
    expect(listGitCommits(vault, repoKey).map((commit) => commit.sha)).toEqual([head]);
    // A second pass asks whether the last commit it saw is still there.
    expect(ingestGitHistory(vault, repo).newCommits).toBe(0);
    expect(readGitWorkspaceIdentity(repo)?.branch).toBe("main");
    expect(derivedStoreGitState(repo, "Brain")).toEqual({ tracked: [], ignored: false });
    expect(gitActivity(repo, window())).toMatchObject({ commits: 1, filesChanged: 2 });
    expect(listDirtyMarkdownPaths(repo)).toEqual(["note.md"]);
    expect(programsRun()).toEqual([]);
  });

  test("is asked for the work of a session, and none of them runs", async () => {
    touchNote("ten\n");
    const work = await openProjectHistory().repository();
    expect(work.readWorkCheckout(repo, BOUND)).not.toBeNull();
    expect(work.commitsSince(repo, 0, BOUND)!.map((commit) => commit.id)).toContain(head);
    expect(work.uncommittedPaths(repo, null, BOUND)).toEqual(["note.md"]);
    // `git config` would list this file in place of the repository's, and hide the filter.
    const before = process.env["GIT_CONFIG"];
    process.env["GIT_CONFIG"] = join(repo, "..", "empty-config");
    writeFileSync(process.env["GIT_CONFIG"], "");
    try {
      expect(work.uncommittedPaths(repo, null, BOUND)).toEqual(["note.md"]);
    } finally {
      if (before === undefined) delete process.env["GIT_CONFIG"];
      else process.env["GIT_CONFIG"] = before;
    }
    expect(programsRun()).toEqual([]);
  });

  for (const [what, name] of [
    ["an equals sign", Buffer.from("a=b")],
    ["a line separator", Buffer.from("a\u2028b")],
    ["a byte that is no text", Buffer.from([0x61, 0xff, 0x62])],
    ["nothing at all", Buffer.from("")],
  ] as const) {
    test(`a filter whose name holds ${what} is refused`, async () => {
      const { uncommittedPaths } = await openProjectHistory().repository();
      touchNote("odd\n");
      const config = join(repo, ".git", "config");
      const attributes = join(repo, ".gitattributes");
      const before = [readFileSync(config), readFileSync(attributes)] as const;
      const section = Buffer.from(`"]\n\tclean = ${program("odd-filter")}\n`);
      writeFileSync(config, Buffer.concat([before[0], Buffer.from('[filter "'), name, section]));
      writeFileSync(
        attributes,
        Buffer.concat([Buffer.from("*.md filter="), name, Buffer.from("\n")]),
      );
      try {
        expect(() => listDirtyMarkdownPaths(repo)).toThrow(VaultDirtyError);
        expect(() => listDirtyMarkdownPaths(repo)).toThrow("cannot turn off");
        expect(() => uncommittedPaths(repo, null, BOUND)).toThrow("git-filter");
        expect(programsRun()).toEqual([]);
      } finally {
        writeFileSync(config, before[0]);
        writeFileSync(attributes, before[1]);
      }
    });
  }

  test("a filter with a name of several plain words is turned off", () => {
    git(["config", "filter.my own/filter.v2.clean", program("plain-filter")]);
    touchNote("seven\n");
    try {
      expect(listDirtyMarkdownPaths(repo)).toContain("note.md");
      expect(programsRun()).toEqual([]);
    } finally {
      git(["config", "--unset", "filter.my own/filter.v2.clean"]);
    }
  });

  test("a file the environment names for git config hides no filter", () => {
    const before = process.env["GIT_CONFIG"];
    process.env["GIT_CONFIG"] = join(repo, "..", "another-config");
    writeFileSync(process.env["GIT_CONFIG"], "");
    try {
      touchNote("two\n");
      expect(listDirtyMarkdownPaths(repo)).toEqual(["note.md"]);
      expect(programsRun()).toEqual([]);
    } finally {
      if (before === undefined) delete process.env["GIT_CONFIG"];
      else process.env["GIT_CONFIG"] = before;
    }
  });

  test("a filter only the whole configuration names is turned off", () => {
    const included = join(repo, "..", "included");
    writeFileSync(included, `[filter "own"]\n\tclean = ${program("included-filter")}\n`);
    const before = readFileSync(join(repo, ".git", "config"));
    git(["config", "--remove-section", "filter.own"]);
    git(["config", "extensions.worktreeConfig", "true"]);
    // The condition stands in one file, what meets it in the other.
    git(["config", "includeIf.hasconfig:remote.*.url:https://x.test/**.path", included]);
    git(["config", "--worktree", "remote.x.url", "https://x.test/a"]);
    try {
      touchNote("ten\n");
      expect(listDirtyMarkdownPaths(repo)).toEqual(["note.md"]);
      expect(programsRun()).toEqual([]);
    } finally {
      writeFileSync(join(repo, ".git", "config"), before);
      rmSync(join(repo, ".git", "config.worktree"));
    }
  });

  test("the index is not written again, so nothing tied to that runs", () => {
    const index = join(repo, ".git", "index");
    // The committed text with another time: git would note the new time in the index.
    touchNote("one\n");
    const before = readFileSync(index);
    expect(listDirtyMarkdownPaths(repo)).toEqual([]);
    expect(readFileSync(index).equals(before)).toBe(true);
    expect(programsRun()).toEqual([]);
  });

  test("a missing object is not fetched from the remote the folder names", async () => {
    git(["config", "uploadpack.allowFilter", "true"]);
    const partial = join(repo, "..", "partial");
    const url = Bun.pathToFileURL(repo).href;
    const clone = ["clone", "-q", "--no-checkout", "--filter=blob:none", url, partial];
    execFileSync("git", clone, { env: ENV, stdio: "ignore" });
    const transport = program("transport");
    execFileSync("git", ["-C", partial, "config", "remote.origin.uploadpack", transport]);
    programsRun();
    // The contents a count of lines needs are missing: no answer, so the
    // caller falls back to the times of the files.
    expect(gitActivity(partial, window())).toBeNull();
    // The names of the files of a commit need no contents.
    const { commitsSince } = await openProjectHistory().repository();
    expect(commitsSince(partial, 0, BOUND)).toMatchObject([
      { id: head, paths: [".gitattributes", "note.md"] },
    ]);
    expect(programsRun()).toEqual([]);
  });
});

test("every start of git in the product goes through the common call", () => {
  const root = resolve(import.meta.dir, "..", "..", "..", "..");
  const starts: string[] = [];
  for (const file of new Bun.Glob("{src,hooks}/**/*.ts").scanSync(root)) {
    const text = readFileSync(join(root, file), "utf8");
    for (const match of text.matchAll(
      /\b(?:exec|spawn)\w*\(\s*(?:\{\s*cmd:\s*)?\[?\s*"git"\s*,\s*([^\s,)]+)/g,
    )) {
      starts.push(`${file.replaceAll("\\", "/")} ${match[1]}`);
    }
  }
  expect(starts.toSorted()).toEqual([
    "src/cli/vault-dirty.ts call.args",
    "src/core/discipline/activity-git.ts call.args",
    "src/core/project-history/git/reader.ts call.args",
    "src/core/project-history/git/reader.ts call.args",
  ]);
});
