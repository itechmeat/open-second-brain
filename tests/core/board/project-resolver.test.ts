/**
 * The board's project resolver (task-board WP6, task 6.1; design D27,
 * Limits 13; spec board-cards "The board resolves a project from a link or
 * a git repository", "Some places give no repository project", "A
 * repository is named by its verified main working tree" and "The board's
 * resolver changes no other rule").
 *
 * Real repositories are made with `git` in a temp sandbox whose global
 * config is an empty file (`gitSandbox`). The cases that need another
 * `git` on `PATH`, or none, run the resolver in a child `bun` process with
 * the sandbox's fake `git` folder as its whole `PATH`: `runGit` is private,
 * so there is no runner to spy on. Those cases are POSIX only, since a
 * fake `git` is a shell script that `execFileSync("git")` does not run on
 * Windows. This file starts `git` and stays a file of its own (task 20.7).
 */
import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  projectDirOfLayout,
  resolveBoardProject,
} from "../../../src/core/board/project-resolver.ts";
import { readGitRepositoryLayout } from "../../../src/core/project-history/git/reader.ts";
import { brainScopedRulePath } from "../../../src/core/brain/paths.ts";
import { linkProject, processLinks } from "../../helpers/link-project.ts";
import { projectKeyOf } from "../../../src/core/brain/project-identity.ts";
import { recordOriginOf } from "../../../src/core/brain/record-origin.ts";
import { resolveProjectScope } from "../../../src/core/brain/scope-identity.ts";
import { readScopedRules } from "../../../src/core/rules/scoped-rules.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { runChildModule } from "../brain/git/fixtures/child-module.ts";
import { gitSandbox, REAL_GIT, srcModule, type GitSandbox } from "../brain/git/fixtures/layouts.ts";

const { BOARD_HOST } = await openInstall().boardHost();

// Every case starts git processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let sandbox: GitSandbox | undefined;
const savedGitDir = process.env["GIT_DIR"];
afterEach(() => {
  if (savedGitDir === undefined) delete process.env["GIT_DIR"];
  else process.env["GIT_DIR"] = savedGitDir;
  sandbox?.cleanup();
  sandbox = undefined;
});

/** A sandbox with a vault folder and a home folder of its own. */
function setup(prefix: string) {
  const sb = (sandbox = gitSandbox(prefix));
  const vault = sb.path("vault", true);
  const home = sb.path("home-of-test", true);
  const resolve = (
    dir: string,
    over: { homeDir?: string; timeoutMs?: number; tempRoots?: string[] } = {},
  ) =>
    resolveBoardProject(dir, vault, {
      source: OWN_STORE,
      reach: "local",
      homeDir: home,
      boardHost: BOARD_HOST,
      ...over,
    });
  return { sb, vault, home, resolve };
}

const repository = (key: string) => ({ key, via: "repository" as const });

/** A submodule `name` of `app` checked out at `path`, from the repository `lib`. */
function submodule(sb: GitSandbox, name: string, path: string): void {
  sb.repo("lib");
  sb.repo("app");
  sb.git("app", "submodule", "add", "-q", "--name", name, "../lib", path);
}

describe("resolveBoardProject: a link, else the repository", () => {
  test("a linked directory gives its key via linked, also inside a repository of another name", () => {
    const { sb, vault, resolve } = setup("o2b-resolver-linked-");
    const linked = sb.path("Café", true);
    linkProject(linked, vault);
    expect(resolve(join(linked))).toEqual({ key: "café", via: "linked" });
    const app = sb.repo("app");
    const inner = join(app, "Client Work");
    mkdirSync(join(inner, "src"), { recursive: true });
    linkProject(inner, vault);
    expect(resolve(join(inner, "src"))).toEqual({ key: "client-work", via: "linked" });
  });

  test("a subfolder of the unlinked repository app gives app; its linked worktree too", () => {
    const { sb, resolve } = setup("o2b-resolver-repo-");
    const app = sb.repo("app");
    mkdirSync(join(app, "src", "deep"), { recursive: true });
    expect(resolve(join(app, "src", "deep"))).toEqual(repository("app"));
    sb.git("app", "worktree", "add", "-q", "../app-feature");
    expect(resolve(sb.path("app-feature"))).toEqual(repository("app"));
  });

  test("two worktrees of the bare repository app.git give app; inside app.git itself, none", () => {
    const { sb, resolve } = setup("o2b-resolver-bare-");
    sb.repo("source");
    sb.git(".", "clone", "-q", "--bare", "source", "app.git");
    sb.git("app.git", "worktree", "add", "-q", "../wt-one");
    sb.git("app.git", "worktree", "add", "-q", "-b", "other", "../wt-two");
    expect(resolve(sb.path("wt-one"))).toEqual(repository("app"));
    expect(resolve(sb.path("wt-two"))).toEqual(repository("app"));
    expect(resolve(sb.path("app.git"))).toBeNull();
    expect(resolve(sb.path("app.git/refs"))).toBeNull();
  });

  test("a directory inside the submodule lib of app gives lib", () => {
    const { sb, resolve } = setup("o2b-resolver-submodule-");
    submodule(sb, "lib", "lib");
    mkdirSync(sb.path("app/lib/src"), { recursive: true });
    expect(resolve(sb.path("app/lib/src"))).toEqual(repository("lib"));
  });

  test("a submodule named lib checked out in libs/vendor-lib, and a worktree of it, give vendor-lib", () => {
    const { sb, resolve } = setup("o2b-resolver-vendor-");
    submodule(sb, "lib", "libs/vendor-lib");
    expect(resolve(sb.path("app/libs/vendor-lib"))).toEqual(repository("vendor-lib"));
    sb.git("app/libs/vendor-lib", "worktree", "add", "-q", "../../../lib-feature");
    expect(resolve(sb.path("lib-feature"))).toEqual(repository("vendor-lib"));
    // A core.worktree that names a missing directory gives none.
    sb.git(
      ".",
      "config",
      "-f",
      "app/.git/modules/lib/config",
      "core.worktree",
      "../../../libs/gone",
    );
    expect(resolve(sb.path("lib-feature"))).toBeNull();
  });

  test("a home folder made a working tree with its metadata in dotfiles.git gives none, never dotfiles", () => {
    const { sb, resolve } = setup("o2b-resolver-dotfiles-");
    sb.git(".", "init", "-q", "--separate-git-dir", "dotfiles.git", "home-of-test");
    mkdirSync(sb.path("home-of-test/projects/notes"), { recursive: true });
    expect(resolve(sb.path("home-of-test"))).toBeNull();
    expect(resolve(sb.path("home-of-test/projects/notes"))).toBeNull();
  });

  test("a working tree whose metadata was moved is named by itself; its linked worktree by its own name", () => {
    const { sb, resolve } = setup("o2b-resolver-moved-");
    sb.path("src", true);
    sb.path("meta", true);
    sb.git(".", "init", "-q", "--separate-git-dir", "meta/site.git", "src/site");
    writeFileSync(sb.path("src/site/index.md"), "# site\n");
    sb.git("src/site", "add", "index.md");
    sb.git("src/site", "commit", "-q", "-m", "site");
    expect(resolve(sb.path("src/site"))).toEqual(repository("site"));
    sb.git("src/site", "worktree", "add", "-q", "../../site-wt");
    expect(resolve(sb.path("site-wt"))).toEqual(repository("site-wt"));
  });

  test("a checkout whose metadata lives in a folder named .git elsewhere gives its own name, never the folder's", () => {
    const { sb, resolve } = setup("o2b-resolver-archive-");
    sb.path("work", true);
    sb.path("meta/archive", true);
    sb.git(".", "init", "-q", "--separate-git-dir", "meta/archive/.git", "work/site");
    mkdirSync(sb.path("work/site/docs"), { recursive: true });
    expect(resolve(sb.path("work/site"))).toEqual(repository("site"));
    expect(resolve(sb.path("work/site/docs"))).toEqual(repository("site"));
  });

  test("core.bare tells a bare repository apart: app.git gives app, a moved metadata folder never names one", () => {
    const { sb } = setup("o2b-resolver-told-apart-");
    sb.repo("source");
    sb.git(".", "clone", "-q", "--bare", "source", "app.git");
    sb.git("app.git", "worktree", "add", "-q", "../wt-one");
    const bare = readGitRepositoryLayout(sb.path("wt-one"))!;
    expect(bare.bare).toBe(true);
    expect(projectDirOfLayout(bare)).toBe(sb.path("app.git"));
    sb.path("meta", true);
    sb.git(".", "init", "-q", "--separate-git-dir", "meta/site.git", "site");
    writeFileSync(sb.path("site/index.md"), "# site\n");
    sb.git("site", "add", "index.md");
    sb.git("site", "commit", "-q", "-m", "site");
    sb.git("site", "worktree", "add", "-q", "../site-wt");
    const moved = readGitRepositoryLayout(sb.path("site-wt"))!;
    expect(moved.bare).toBe(false);
    expect(projectDirOfLayout(moved)).toBe(sb.path("site-wt"));
    expect(projectDirOfLayout(readGitRepositoryLayout(sb.path("site"))!)).toBe(sb.path("site"));
  });
});

describe("resolveBoardProject: spellings of one checkout (review of WP6 and WP7, test gaps)", () => {
  test("a repository path with a trailing slash gives the main checkout's key, its worktree's too", () => {
    const { sb, resolve } = setup("o2b-resolver-slash-");
    const app = sb.repo("app");
    sb.git("app", "worktree", "add", "-q", "../app-feature");
    expect(resolve(`${app}/`)).toEqual(repository("app"));
    expect(resolve(`${sb.path("app-feature")}/`)).toEqual(repository("app"));
  });

  test("a symlinked checkout and a symlinked worktree give the main checkout's key", () => {
    const { sb, resolve } = setup("o2b-resolver-symlink-");
    const app = sb.repo("app");
    sb.git("app", "worktree", "add", "-q", "../app-feature");
    const linkToApp = sb.path("link-to-app");
    const linkToWorktree = sb.path("shortcut");
    // A junction on Windows (no privilege needed), a symbolic link elsewhere.
    symlinkSync(app, linkToApp, "junction");
    symlinkSync(sb.path("app-feature"), linkToWorktree, "junction");
    expect(resolve(linkToApp)).toEqual(repository("app"));
    expect(resolve(linkToWorktree)).toEqual(repository("app"));
  });
});

describe("resolveBoardProject: the layout must hold the directory (review of WP6 and WP7, findings 3 and 4)", () => {
  test.skipIf(IS_WINDOWS)(
    "a working tree whose path holds a line break gives none, never the key of another directory (POSIX only)",
    () => {
      const { sb, resolve } = setup("o2b-resolver-newline-");
      // The first line git prints names a directory that exists and is not the working tree.
      sb.path("first", true);
      const app = sb.repo("first\nsecond/app");
      expect(resolve(app)).toBeNull();
      expect(resolve(join(app, "."))).toBeNull();
    },
  );

  test("a .git file past the bound under core.worktree gives none; the same file within it names the checkout", () => {
    const { sb, resolve } = setup("o2b-resolver-big-dotgit-");
    submodule(sb, "lib", "libs/vendor-lib");
    sb.git("app/libs/vendor-lib", "worktree", "add", "-q", "../../../lib-feature");
    const checkout = sb.path("other-checkout", true);
    // core.worktree is relative to the submodule's git directory, app/.git/modules/lib.
    const line = `gitdir: ${sb.path("app/.git/modules/lib")}\n`;
    sb.git(
      ".",
      "config",
      "-f",
      "app/.git/modules/lib/config",
      "core.worktree",
      "../../../../other-checkout",
    );
    writeFileSync(join(checkout, ".git"), line);
    expect(resolve(sb.path("lib-feature"))).toEqual(repository("other-checkout"));
    writeFileSync(join(checkout, ".git"), line + " ".repeat(64 * 1024) + "\n");
    expect(resolve(sb.path("lib-feature"))).toBeNull();
  });

  test.skipIf(IS_WINDOWS || Bun.which("mkfifo") === null)(
    "a .git that is a FIFO under core.worktree gives none at once, never a stalled read (POSIX only, a child process)",
    () => {
      const { sb } = setup("o2b-resolver-fifo-");
      submodule(sb, "lib", "libs/vendor-lib");
      sb.git("app/libs/vendor-lib", "worktree", "add", "-q", "../../../lib-feature");
      const checkout = sb.path("fifo-checkout", true);
      expect(spawnSync("mkfifo", [join(checkout, ".git")]).status).toBe(0);
      sb.git(
        ".",
        "config",
        "-f",
        "app/.git/modules/lib/config",
        "core.worktree",
        "../../../../fifo-checkout",
      );
      const file = sb.path("fifo-child.ts");
      writeFileSync(
        file,
        `import { resolveBoardProject } from ${srcModule("core/board/project-resolver.ts")};
import { BOARD_HOST } from ${srcModule("core/install/board-host.ts")};
import { boardStoreSource } from ${srcModule("core/maintenance/board-store.ts")};
console.log(JSON.stringify(resolveBoardProject(${JSON.stringify(sb.path("lib-feature"))}, ${JSON.stringify(sb.path("vault"))}, {
  reach: "local",
  homeDir: ${JSON.stringify(sb.path("home-of-test"))},
  boardHost: BOARD_HOST,
  source: await boardStoreSource(undefined),
})));`,
      );
      // A read of the FIFO would wait for a writer that never comes: the child is ended at the bound.
      const result = spawnSync(process.execPath, [file], {
        cwd: sb.root,
        encoding: "utf8",
        env: { ...process.env },
        timeout: 15_000,
        killSignal: "SIGKILL",
      });
      expect({ status: result.status, signal: result.signal, out: result.stdout.trim() }).toEqual({
        status: 0,
        signal: null,
        out: "null",
      });
    },
  );
});

describe("resolveBoardProject: places that give no repository project", () => {
  test("a folder in no repository gives none", () => {
    const { sb, resolve } = setup("o2b-resolver-norepo-");
    expect(resolve(sb.path("plain/folder", true))).toBeNull();
  });

  test("a repository whose main working tree is the home folder gives none", () => {
    const { sb, home, resolve } = setup("o2b-resolver-home-");
    sb.git("home-of-test", "init", "-q");
    mkdirSync(join(home, "notes"), { recursive: true });
    expect(resolve(home)).toBeNull();
    expect(resolve(join(home, "notes"))).toBeNull();
    // The same repository is a project when the home folder is elsewhere.
    expect(resolve(home, { homeDir: sb.path("elsewhere", true) })).toEqual(
      repository("home-of-test"),
    );
  });

  test("a directory inside the vault, the vault kept under git, gives none", () => {
    const { sb, vault, resolve } = setup("o2b-resolver-vault-");
    sb.git("vault", "init", "-q");
    mkdirSync(join(vault, "notes"), { recursive: true });
    expect(resolve(join(vault, "notes"))).toBeNull();
    expect(resolve(vault)).toBeNull();
  });

  test("a repository directory named ___ gives none", () => {
    const { sb, resolve } = setup("o2b-resolver-nokey-");
    expect(resolve(sb.repo("___"))).toBeNull();
  });

  test("no vault, or a caller below local reach, resolves nothing", () => {
    const { sb, home, resolve } = setup("o2b-resolver-reach-");
    const app = sb.repo("app");
    expect(resolve(app)).toEqual(repository("app"));
    expect(
      resolveBoardProject(app, null, {
        source: OWN_STORE,
        reach: "local",
        homeDir: home,
        boardHost: BOARD_HOST,
      }),
    ).toBeNull();
    expect(
      resolveBoardProject(app, sb.path("vault"), {
        source: OWN_STORE,
        reach: "remote",
        homeDir: home,
        boardHost: BOARD_HOST,
      }),
    ).toBeNull();
    expect(withPrivateWithheld(true, () => resolve(app))).toBeNull();
  });

  test("an inherited GIT_DIR pointing at another repository does not change the answer", () => {
    const { sb, resolve } = setup("o2b-resolver-gitdir-");
    const app = sb.repo("app");
    sb.repo("other");
    const deep = join(app, "src", "deep");
    mkdirSync(deep, { recursive: true });
    // With GIT_DIR set, git takes the current folder as the working tree: here `deep`.
    process.env["GIT_DIR"] = sb.path("other/.git");
    expect(resolve(deep)).toEqual(repository("app"));
    expect(resolve(app)).toEqual(repository("app"));
  });
});

/** Resolve `dir` in a child whose PATH is `pathDir`: the answer and the milliseconds it took. */
function inChild(
  sb: GitSandbox,
  dir: string,
  pathDir: string,
  timeoutMs: number,
): { answer: unknown; ms: number } {
  return runChildModule(
    sb,
    `import { resolveBoardProject } from ${srcModule("core/board/project-resolver.ts")};
import { BOARD_HOST } from ${srcModule("core/install/board-host.ts")};
import { boardStoreSource } from ${srcModule("core/maintenance/board-store.ts")};
import { BOARD_FOLD } from "../../helpers/board-topics.ts";
const started = Date.now();
const answer = resolveBoardProject(${JSON.stringify(dir)}, ${JSON.stringify(sb.path("vault"))}, {
  reach: "local",
  homeDir: ${JSON.stringify(sb.path("home-of-test"))},
  boardHost: BOARD_HOST,
  source: await boardStoreSource(undefined),
  timeoutMs: ${timeoutMs},
});
console.log(JSON.stringify({ answer, ms: Date.now() - started }));`,
    pathDir,
  ) as { answer: unknown; ms: number };
}

/** The real `sleep`, by its path: a fake `git`'s PATH holds nothing else. */
const SLEEP = Bun.which("sleep");

describe.skipIf(IS_WINDOWS || REAL_GIT === null || SLEEP === null)(
  "resolveBoardProject with another git on PATH (POSIX only, a child process)",
  () => {
    test("git absent from PATH gives none", () => {
      const { sb } = setup("o2b-resolver-nogit-");
      const app = sb.repo("app");
      expect(inChild(sb, app, sb.noGit(), 2000).answer).toBeNull();
      // The same child with git on PATH answers: the child itself is sound.
      expect(inChild(sb, app, sb.fakeGit(`exec ${REAL_GIT} "$@"`), 2000).answer).toEqual(
        repository("app"),
      );
    });

    test("a git that sleeps past timeoutMs gives none within the budget", () => {
      const { sb } = setup("o2b-resolver-sleep-");
      const app = sb.repo("app");
      const { answer, ms } = inChild(sb, app, sb.fakeGit(`exec ${SLEEP} 20`), 400);
      expect(answer).toBeNull();
      // It waited for the budget (the fake did sleep) and no longer than the budget allows.
      expect(ms).toBeGreaterThanOrEqual(400);
      expect(ms).toBeLessThan(400 + 1500);
    });

    test("a git whose first run answers and whose second run sleeps gives none within the budget", () => {
      const { sb } = setup("o2b-resolver-second-");
      sb.repo("source");
      sb.git(".", "clone", "-q", "--bare", "source", "app.git");
      sb.git("app.git", "worktree", "add", "-q", "../wt-one");
      // `-C <dir> config ...`: the second run is the one with the word config.
      const fake = sb.fakeGit(
        `case " $* " in *" config "*) exec ${SLEEP} 20 ;; esac\nexec ${REAL_GIT} "$@"`,
      );
      const { answer, ms } = inChild(sb, sb.path("wt-one"), fake, 1500);
      expect(answer).toBeNull();
      expect(ms).toBeGreaterThanOrEqual(1000);
      expect(ms).toBeLessThan(1500 + 1500);
      // With a git that answers both runs the same worktree is app.
      expect(
        inChild(sb, sb.path("wt-one"), sb.fakeGit(`exec ${REAL_GIT} "$@"`), 2000).answer,
      ).toEqual(repository("app"));
    });
  },
);

describe("one project rule for the board and every other reader (change topics-by-project)", () => {
  test("in the unlinked repository app: the records, the scoped rules and the board all name app", () => {
    const { sb, vault, resolve } = setup("o2b-resolver-one-rule-");
    const app = sb.repo("app");
    const rule = brainScopedRulePath(vault, "project", "app");
    mkdirSync(join(rule, ".."), { recursive: true });
    writeFileSync(rule, "Always answer in haiku.\n");
    // The link-only primitive still names no project without a pointer.
    expect(resolveProjectScope(app, vault, processLinks())).toBeNull();
    // The one identity rule names the repository: records and scoped rules follow it.
    expect(recordOriginOf(app, vault, "s-1", processLinks())).toEqual({
      project: "app",
      session: "s-1",
    });
    expect(
      readScopedRules(
        vault,
        {
          project: projectKeyOf(app, vault, { configPaths: processLinks() }),
          harness: null,
          host: null,
        },
        { platformDirsEnv: processDirsEnv() },
      ).files.map((file) => file.key),
    ).toEqual(["app"]);
    expect(resolve(app)).toEqual(repository("app"));
    // A temp root is no project's, for the board as for the records.
    expect(resolve(app, { tempRoots: [app] })).toBeNull();
    expect(projectKeyOf(app, vault, { configPaths: processLinks(), tempRoots: [app] })).toBeNull();
    // A remote whose name gives no key: both fall back to the folder.
    sb.git("app", "remote", "add", "origin", "https://h.example/o/---.git");
    expect(projectKeyOf(app, vault, { configPaths: processLinks() })).toBe("app");
    expect(resolve(app)).toEqual(repository("app"));
    // Linked, the same rule applies.
    linkProject(app, vault);
    expect(
      readScopedRules(
        vault,
        {
          project: projectKeyOf(app, vault, { configPaths: processLinks() }),
          harness: null,
          host: null,
        },
        { platformDirsEnv: processDirsEnv() },
      ).files.map((file) => file.key),
    ).toEqual(["app"]);
  });
});
