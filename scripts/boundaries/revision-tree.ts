/**
 * The tracked files of a git revision written to a new directory under
 * the system temporary directory, for a measurement of that revision
 * with the current code. Git reads the revision into an index file of
 * its own and checks it out into that directory, so the working tree and
 * the index of the repository are never touched. Git is started with an
 * argument list, never through a shell, and without the inherited
 * variables that would make it read another repository than the one at
 * the given root (a git hook sets them). The directory is removed after
 * use, whatever the use does.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The prefix of the directory a revision is written to. */
export const REVISION_PREFIX = "o2b-measure-base-";
const TREE_DIR = "tree";
const INDEX_FILE = "index";
const GIT_BUFFER = 64 * 1024 * 1024;

/** The variables that make git read another repository than the one of its working directory. */
export const REPOSITORY_OVERRIDE_VARIABLES: ReadonlyArray<string> = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_COMMON_DIR",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
];

/** The environment of this process without {@link REPOSITORY_OVERRIDE_VARIABLES}, then `env` over it. */
function gitEnv(env: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = { ...process.env };
  for (const name of REPOSITORY_OVERRIDE_VARIABLES) delete result[name];
  return { ...result, ...env };
}

function git(
  root: string,
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string>> = {},
): { readonly ok: boolean; readonly stdout: string } {
  const result = spawnSync("git", args as string[], {
    cwd: root,
    env: gitEnv(env),
    maxBuffer: GIT_BUFFER,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    ok: result.status === 0 && result.error === undefined,
    stdout: result.stdout?.toString("utf8") ?? "",
  };
}

/**
 * Run `use` on the tracked files of revision `ref` of the git work tree
 * at `root`, or give a usage message when `root` is no git work tree,
 * `ref` names no commit or git cannot write the files.
 */
export function withRevisionTree<T>(
  root: string,
  ref: string,
  use: (dir: string) => T,
): { readonly value: T } | { readonly usage: string } {
  const inside = git(root, ["rev-parse", "--is-inside-work-tree"]);
  if (!inside.ok || inside.stdout.trim() !== "true") {
    return { usage: `--base: ${root} is no git work tree` };
  }
  const commit = git(root, [
    "rev-parse",
    "--verify",
    "--quiet",
    "--end-of-options",
    `${ref}^{commit}`,
  ]);
  if (!commit.ok) return { usage: `--base: git cannot resolve ${ref} to a commit` };
  const parent = mkdtempSync(join(tmpdir(), REVISION_PREFIX));
  try {
    const tree = join(parent, TREE_DIR);
    mkdirSync(tree);
    const env = { GIT_INDEX_FILE: join(parent, INDEX_FILE) };
    const written =
      git(root, ["read-tree", commit.stdout.trim()], env).ok &&
      git(root, [`--work-tree=${tree}`, "checkout-index", "--all", "--force"], env).ok;
    if (!written) return { usage: `--base: git cannot write the files of ${ref}` };
    return { value: use(tree) };
  } finally {
    rmSync(parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
