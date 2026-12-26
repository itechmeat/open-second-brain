/**
 * What git knows of the work of a session (spec board-observed-work): the
 * checkout a folder lies in, the commits of a time on every local branch
 * with their files and both dates, and which files are not committed. An
 * answer that did not come is an error with a name, never "no commits".
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openProjectHistory } from "../../../src/core/project-history/index.ts";
import { checkout, git, NO_SETTINGS } from "../../helpers/checkout-fixture.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const BOUND = { timeoutMs: CLI_SPAWN_BUDGET_MS };
const { commitsSince, GitUnansweredError, readWorkCheckout, uncommittedPaths } =
  await openProjectHistory().repository();

const T = Date.UTC(2026, 10, 2, 10, 0, 0);
const MINUTE = 60_000;
const FRENCH = "café réglé.md";

let root: string;
let repo: string;
const saved = { ...process.env };

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-work-reads-"));
  repo = checkout(join(root, "clone"), null, "main");
  gitAt(repo, T, T - 60 * MINUTE, "commit", "-q", "--amend", "--allow-empty", "-m", "first");
});
afterEach(() => {
  for (const name of ["GIT_DIR", "GIT_INDEX_FILE", "GIT_CONFIG", "GIT_LITERAL_PATHSPECS"]) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const real = (path: string): string => realpathSync.native(path);

function write(dir: string, path: string, text: string): void {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), text);
}

/** `git <args>` with the author's and the committer's clock at the given times. */
function gitAt(dir: string, authorMs: number, committerMs: number, ...args: string[]): void {
  const stamp = (ms: number): string => `${ms / 1000} +0000`;
  execFileSync("git", ["-C", dir, "-c", "user.name=A", "-c", "user.email=a@example.org", ...args], {
    stdio: "ignore",
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))),
      GIT_CONFIG_GLOBAL: NO_SETTINGS,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_DATE: stamp(authorMs),
      GIT_COMMITTER_DATE: stamp(committerMs),
    },
  });
}

/** Write `files` and commit them at `ms`. */
function commitFiles(dir: string, ms: number, subject: string, ...files: string[]): void {
  for (const file of files) write(dir, file, `${subject}\n`);
  gitAt(dir, ms, ms, "add", "-A");
  gitAt(dir, ms, ms, "commit", "-q", "-m", subject);
}

const since = (dir: string, ms: number) => commitsSince(dir, ms, BOUND)!;
const told = (dir: string, ms: number) =>
  since(dir, ms).map(({ subject, paths }) => [subject, ...paths]);

describe("the commits since a time", () => {
  test("come with their files, both dates and the subject, the newest first", () => {
    commitFiles(repo, T - MINUTE, "before", "old.txt");
    commitFiles(repo, T, "at the time itself", "a.txt", "deep/b.txt");
    commitFiles(repo, T + MINUTE, "after: a subject", "a.txt");
    expect(since(repo, T)).toEqual([
      {
        id: git(repo, "rev-parse", "HEAD"),
        subject: "after: a subject",
        authorMs: T + MINUTE,
        committerMs: T + MINUTE,
        paths: ["a.txt"],
      },
      {
        id: git(repo, "rev-parse", "HEAD^"),
        subject: "at the time itself",
        authorMs: T,
        committerMs: T,
        paths: ["a.txt", "deep/b.txt"],
      },
    ]);
  });

  test("are none when none was made, also in a repository without a commit", () => {
    const empty = join(root, "empty");
    mkdirSync(empty);
    git(empty, "init", "-q");
    expect(since(empty, T)).toEqual([]);
    expect(since(repo, Date.now() + 60 * MINUTE)).toEqual([]);
  });

  test("tell the files of the first commit of a repository, whatever its configuration hides", () => {
    const fresh = join(root, "fresh");
    mkdirSync(fresh);
    git(fresh, "init", "-q");
    git(fresh, "config", "log.showRoot", "false");
    commitFiles(fresh, T, "the very first", "a.txt");
    expect(told(fresh, T)).toEqual([["the very first", "a.txt"]]);
  });

  test("lie on any local branch, not only on the one that is checked out", () => {
    git(repo, "checkout", "-q", "-b", "side");
    commitFiles(repo, T, "on the side", "side.txt");
    git(repo, "checkout", "-q", "main");
    expect(told(repo, T)).toContainEqual(["on the side", "side.txt"]);
  });

  test("leave out what no local branch holds", () => {
    git(repo, "checkout", "-q", "--detach");
    commitFiles(repo, T, "on no branch", "lost.txt");
    expect(told(repo, T).map(([subject]) => subject)).not.toContain("on no branch");
  });

  test("tell an amended commit by both dates, and not the one it replaced", () => {
    commitFiles(repo, T, "first try", "a.txt");
    write(repo, "a.txt", "better\n");
    gitAt(repo, T, T + 5 * MINUTE, "commit", "-q", "-a", "--amend", "-m", "second try");
    expect(since(repo, T)).toMatchObject([
      { subject: "second try", authorMs: T, committerMs: T + 5 * MINUTE, paths: ["a.txt"] },
    ]);
  });

  test("tell a foreign older commit a rebase brought in by its author's date", () => {
    git(repo, "checkout", "-q", "-b", "topic");
    commitFiles(repo, T - 60 * MINUTE, "older work", "older.txt");
    git(repo, "checkout", "-q", "main");
    commitFiles(repo, T - MINUTE, "main moved", "main.txt");
    git(repo, "checkout", "-q", "topic");
    gitAt(repo, T, T + MINUTE, "rebase", "-q", "main");
    expect(since(repo, T)).toMatchObject([
      {
        subject: "older work",
        authorMs: T - 60 * MINUTE,
        committerMs: T + MINUTE,
        paths: ["older.txt"],
      },
    ]);
  });

  test("name a renamed file by its old and its new path", () => {
    commitFiles(repo, T - MINUTE, "before", "old name.txt");
    renameSync(join(repo, "old name.txt"), join(repo, "new name.txt"));
    gitAt(repo, T, T, "add", "-A");
    gitAt(repo, T, T, "commit", "-q", "-m", "renamed");
    expect(told(repo, T)).toEqual([["renamed", "new name.txt", "old name.txt"]]);
  });

  test("name of a merge only the files it settled itself", () => {
    commitFiles(repo, T - MINUTE, "before", "a.txt");
    git(repo, "checkout", "-q", "-b", "side");
    commitFiles(repo, T, "side", "a.txt", "side.txt");
    git(repo, "checkout", "-q", "main");
    commitFiles(repo, T + MINUTE, "main", "a.txt");
    expect(() => git(repo, "merge", "-q", "side")).toThrow();
    write(repo, "a.txt", "settled\n");
    gitAt(repo, T + 2 * MINUTE, T + 2 * MINUTE, "commit", "-q", "-a", "-m", "merged");
    expect(told(repo, T)).toEqual([
      ["merged", "a.txt"],
      ["main", "a.txt"],
      ["side", "a.txt", "side.txt"],
    ]);
  });

  test("give a name outside ASCII and one with spaces as they are", () => {
    commitFiles(repo, T, `le sujet: ${FRENCH}`, FRENCH, "dossier à part/b c.txt");
    const [commit] = since(repo, T);
    expect(commit!.subject).toBe(`le sujet: ${FRENCH}`);
    expect(commit!.paths.map((path) => path.normalize("NFC")).toSorted()).toEqual(
      [FRENCH, "dossier à part/b c.txt"].toSorted(),
    );
  });

  test.skipIf(process.platform === "win32")("survive a name that holds a line break", () => {
    commitFiles(repo, T, "odd names", "a\nb.txt", "\x01c.txt");
    commitFiles(repo, T + MINUTE, "the next", "d.txt");
    expect(told(repo, T)).toEqual([
      ["the next", "d.txt"],
      ["odd names", "\x01c.txt", "a\nb.txt"],
    ]);
  });

  test("have paths from the top, whatever folder, link or configuration is asked through", () => {
    commitFiles(repo, T, "deep", "deep/er/b.txt", "a.txt");
    const expected = [["deep", "a.txt", "deep/er/b.txt"]];
    expect(told(join(repo, "deep", "er"), T)).toEqual(expected);
    git(repo, "config", "diff.relative", "true");
    git(repo, "config", "color.ui", "always");
    expect(told(join(repo, "deep", "er"), T)).toEqual(expected);
    // A junction on Windows, a plain link elsewhere.
    symlinkSync(repo, join(root, "link"), "junction");
    expect(told(join(root, "link", "deep"), T)).toEqual(expected);
  });

  test("are those of the folder, whatever repository the environment names", () => {
    const other = checkout(join(root, "other"), null, "main");
    commitFiles(other, T, "elsewhere", "x.txt");
    process.env["GIT_DIR"] = join(other, ".git");
    expect(told(repo, T)).toEqual([]);
    expect(told(repo, T - 60 * MINUTE)).toEqual([["first"]]);
  });

  test("of a linked working tree are those of its repository", () => {
    const linked = join(root, "linked");
    git(repo, "worktree", "add", "-q", "-b", "linked", linked);
    commitFiles(linked, T, "in the linked tree", "l.txt");
    expect(told(linked, T)).toContainEqual(["in the linked tree", "l.txt"]);
    expect(told(repo, T)).toContainEqual(["in the linked tree", "l.txt"]);
  });
});

describe("the files with uncommitted changes", () => {
  const open = (dir: string, paths: ReadonlyArray<string> | null) =>
    uncommittedPaths(dir, paths, BOUND)!.toSorted();

  test("are those changed, staged, deleted and new, and no committed one", () => {
    commitFiles(repo, T, "base", "changed", "staged", "deleted", "kept", "dir/x");
    write(repo, "changed", "2\n");
    write(repo, "staged", "2\n");
    git(repo, "add", "staged");
    rmSync(join(repo, "deleted"));
    write(repo, "fresh/deep/new", "1\n");
    const all = ["changed", "deleted", "fresh/deep/new", "staged"];
    expect(open(repo, null)).toEqual(all);
    expect(open(join(repo, "dir"), null)).toEqual(all);
    expect(open(repo, ["kept", "changed", "fresh/deep/new", "dir/x"])).toEqual([
      "changed",
      "fresh/deep/new",
    ]);
    expect(open(repo, ["kept"])).toEqual([]);
    expect(open(repo, [])).toEqual([]);
  });

  test("hold both names of a file that is being renamed", () => {
    commitFiles(repo, T, "base", "old.txt");
    git(repo, "mv", "old.txt", "new.txt");
    expect(open(repo, null)).toEqual(["new.txt", "old.txt"]);
  });

  test("are told whatever the configuration hides from a person's status", () => {
    commitFiles(repo, T, "base", "a.txt");
    git(repo, "config", "status.showUntrackedFiles", "no");
    git(repo, "config", "status.relativePaths", "true");
    git(repo, "config", "status.branch", "true");
    write(repo, "sub/new.txt", "1\n");
    process.env["GIT_LITERAL_PATHSPECS"] = "1";
    expect(open(join(repo, "sub"), ["sub/new.txt", "a.txt"])).toEqual(["sub/new.txt"]);
  });

  test("are found by a name outside ASCII in either of its forms", () => {
    write(repo, FRENCH.normalize("NFD"), "1\n");
    expect(open(repo, [FRENCH.normalize("NFC")])).toEqual([FRENCH.normalize("NFC")]);
    expect(open(repo, [FRENCH.normalize("NFD")])).toEqual([FRENCH.normalize("NFD")]);
  });

  test("are found in another case only where git ignores it", () => {
    git(repo, "config", "core.ignorecase", "false");
    write(repo, "ReadMe.md", "1\n");
    expect(open(repo, ["readme.MD"])).toEqual([]);
    git(repo, "config", "core.ignorecase", "true");
    expect(open(repo, ["readme.MD"])).toEqual(["readme.MD"]);
  });

  test("are those of the working tree that is asked, not of a linked one", () => {
    commitFiles(repo, T, "base", "a.txt");
    const linked = join(root, "linked");
    git(repo, "worktree", "add", "-q", "-b", "linked", linked);
    write(linked, "a.txt", "2\n");
    expect(open(linked, null)).toEqual(["a.txt"]);
    expect(open(repo, null)).toEqual([]);
  });

  test("hold a file of a repository inside this one, of which git tells only the folder", () => {
    commitFiles(repo, T, "base", "a.txt");
    checkout(join(repo, "deps", "nested"), null, "main");
    write(repo, "deps/nested/b.txt", "1\n");
    expect(open(repo, ["deps/nested/b.txt", "deps/nestedness", "a.txt"])).toEqual([
      "deps/nested/b.txt",
    ]);
  });

  test("are not told where a filter stands that no option can turn off", () => {
    git(repo, "config", "filter.a=b.clean", "cat");
    expect(() => open(repo, null)).toThrow("git-filter");
    // Nothing runs a filter to tell the checkout.
    expect(readWorkCheckout(repo, BOUND)).not.toBeNull();
  });

  test("are those of the folder, whatever index the environment names", () => {
    commitFiles(repo, T, "base", "a.txt");
    process.env["GIT_INDEX_FILE"] = join(root, "no-index");
    expect(open(repo, null)).toEqual([]);
  });
});

describe("the checkout a folder lies in", () => {
  const at = (dir: string) => readWorkCheckout(dir, BOUND);

  test("is told by its top, from any folder below it, also one that is gone", () => {
    mkdirSync(join(repo, "a", "b"), { recursive: true });
    for (const dir of [repo, join(repo, "a", "b"), join(repo, "a", "gone", "too")]) {
      expect(real(at(dir)!.topLevel)).toBe(real(repo));
    }
    symlinkSync(repo, join(root, "link"), "junction");
    expect(real(at(join(root, "link", "a"))!.topLevel)).toBe(real(repo));
  });

  test("is told by its top from a path that is a file by now", () => {
    write(repo, "bin/tool", "1\n");
    for (const dir of [join(repo, "bin", "tool"), join(repo, "bin", "tool", "gone")]) {
      expect(real(at(dir)!.topLevel)).toBe(real(repo));
    }
  });

  test("and its shared folder are the same through a link to a folder below the top", () => {
    mkdirSync(join(repo, "deep", "er"), { recursive: true });
    symlinkSync(join(repo, "deep", "er"), join(root, "link"), "junction");
    const { topLevel, commonDir } = at(join(root, "link"))!;
    expect([real(topLevel), real(commonDir)]).toEqual([real(repo), real(join(repo, ".git"))]);
  });

  test("is none for a linked tree whose link leads to nothing", () => {
    const linked = join(root, "linked");
    git(repo, "worktree", "add", "-q", "-b", "linked", linked);
    rmSync(join(repo, ".git", "worktrees"), { recursive: true });
    expect(at(linked)).toBeNull();
  });

  test("of a linked working tree is that tree", () => {
    const linked = join(root, "linked");
    git(repo, "worktree", "add", "-q", "-b", "linked", linked);
    expect(real(at(linked)!.topLevel)).toBe(real(linked));
  });

  test("names the folder all working trees share, where commits are told when a tree is gone", () => {
    const linked = join(root, "linked");
    git(repo, "worktree", "add", "-q", "-b", "linked", linked);
    mkdirSync(join(repo, "a"), { recursive: true });
    const common = real(join(repo, ".git"));
    for (const dir of [repo, join(repo, "a"), linked]) {
      expect(real(at(dir)!.commonDir)).toBe(common);
    }
    commitFiles(linked, T + MINUTE, "in the linked tree", "b.txt");
    const { commonDir } = at(linked)!;
    git(repo, "worktree", "remove", "--force", linked);
    expect(commitsSince(commonDir, T + MINUTE, BOUND)).toMatchObject([
      { subject: "in the linked tree", paths: ["b.txt"] },
    ]);
  });

  test("says whether git ignores the case of names there", () => {
    git(repo, "config", "core.ignorecase", "false");
    expect(at(repo)!.ignoreCase).toBe(false);
    git(repo, "config", "core.ignorecase", "true");
    expect(at(repo)!.ignoreCase).toBe(true);
    // A key without a value is a true one.
    git(repo, "config", "--unset", "core.ignorecase");
    writeFileSync(join(repo, ".git", "config"), "[core]\n\tignorecase\n");
    expect(at(repo)!.ignoreCase).toBe(true);
  });

  test("is none outside a repository and in one without a working tree", () => {
    const plain = join(root, "plain");
    mkdirSync(plain);
    expect(at(plain)).toBeNull();
    expect(commitsSince(plain, T, BOUND)).toBeNull();
    expect(uncommittedPaths(plain, null, BOUND)).toBeNull();
    const bare = join(root, "bare");
    mkdirSync(bare);
    git(bare, "init", "-q", "--bare");
    expect(at(bare)).toBeNull();
    expect(at(join(repo, ".git"))).toBeNull();
  });
});

describe("a git that gives no answer", () => {
  const reads: ReadonlyArray<readonly [string, (timeoutMs: number) => unknown]> = [
    ["the checkout", (timeoutMs) => readWorkCheckout(repo, { timeoutMs })],
    ["the commits", (timeoutMs) => commitsSince(repo, T, { timeoutMs })],
    ["the uncommitted files", (timeoutMs) => uncommittedPaths(repo, null, { timeoutMs })],
  ];
  const failure = (read: () => unknown): unknown => {
    try {
      read();
    } catch (error) {
      return error;
    }
    return null;
  };

  test.each(reads)("with no time left is an error with a name: %s", (_name, read) => {
    const error = failure(() => read(0));
    expect(error).toBeInstanceOf(GitUnansweredError);
    expect(error).toMatchObject({ name: "GitUnansweredError", code: "git-timeout" });
  });

  // Git waits for a configuration file that is a pipe nobody writes to.
  test.skipIf(process.platform === "win32" || Bun.which("mkfifo") === null).each(reads)(
    "within its time is an error with a name: %s",
    (_name, read) => {
      const pipe = join(root, "pipe");
      expect(Bun.spawnSync(["mkfifo", pipe]).exitCode).toBe(0);
      git(repo, "config", "include.path", pipe);
      expect(failure(() => read(300))).toMatchObject({
        name: "GitUnansweredError",
        code: "git-timeout",
      });
    },
  );

  test.each(reads)("because the repository is damaged is an error with a name: %s", (_n, read) => {
    writeFileSync(join(repo, ".git", "config"), "[core\n");
    expect(failure(() => read(CLI_SPAWN_BUDGET_MS))).toMatchObject({
      name: "GitUnansweredError",
      code: "git-failed",
    });
  });

  test("a time that is no number is refused", () => {
    expect(() => commitsSince(repo, Number.NaN, BOUND)).toThrow("sinceMs must be a finite number");
  });
});
