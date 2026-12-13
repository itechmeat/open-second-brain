/**
 * The inputs of a selection, read from a clean checkout: the change
 * records of a commit range, the tracked tree at the head and the runner
 * inventory, each checked before anything is reduced.
 *
 * Every check that fails throws `InputError`; the caller turns it into a
 * complete run.
 */

import { readdirSync } from "node:fs";
import { join } from "node:path";

import { type ChangeRecord, RUNNER_PATTERN, type Status, TEST_PATTERN } from "./classify.ts";
import { compareCodeUnits } from "./plan.ts";

export class InputError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const ZERO = /^0+$/;
const SHA = /^[0-9a-f]{40}$/;
const STATUSES: ReadonlySet<string> = new Set(["A", "M", "D", "T"]);
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\..*)?$/i;

export type Git = (args: ReadonlyArray<string>) => {
  status: number;
  stdout: Uint8Array;
  stderr: string;
};

/** Run git in `root` with `core.quotePath` off and return its raw result. */
export function gitIn(root: string): Git {
  return (args) => {
    const proc = Bun.spawnSync(["git", "-c", "core.quotePath=false", ...args], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
    });
    return { status: proc.exitCode ?? 1, stdout: proc.stdout, stderr: proc.stderr.toString() };
  };
}

function gitText(git: Git, args: ReadonlyArray<string>, code: string): string {
  const out = git(args);
  if (out.status !== 0)
    throw new InputError(code, `git ${args.join(" ")} failed: ${out.stderr.trim()}`);
  return new TextDecoder("utf-8", { fatal: true }).decode(out.stdout);
}

/**
 * Why a repository path cannot be used as a selection input, or `null`:
 * control characters, either separator form problem, traversal, absolute
 * paths and names one of the two platforms cannot hold.
 */
export function pathProblem(path: string): string | null {
  if (path === "") return "empty path";
  if (/[\u0000-\u001f\u007f]/.test(path)) return "control character";
  if (path.includes("\\")) return "backslash";
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) return "absolute path";
  if (/[<>:"|?*]/.test(path)) return "character Windows cannot hold";
  for (const segment of path.split("/")) {
    if (segment === "" || segment === "." || segment === "..") return "empty or relative segment";
    if (segment.endsWith(".") || segment.endsWith(" ")) return "segment ending in a dot or a space";
    if (WINDOWS_RESERVED.test(segment)) return "reserved device name";
  }
  if (path.normalize("NFC") !== path) return "not in composed Unicode form";
  if (/[\ud800-\udfff]/.test(path.replace(/[\ud800-\udbff][\udc00-\udfff]/g, "")))
    return "lone surrogate";
  return null;
}

/**
 * Parse NUL-delimited `--name-status` output into records. The status of
 * each record and its path alternate; anything else is malformed.
 */
export function parseNameStatus(bytes: Uint8Array): Array<{ status: Status; path: string }> {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new InputError("malformed-records", "the change records are not valid UTF-8");
  }
  if (text === "") throw new InputError("empty-range", "the range changes nothing");
  if (!text.endsWith("\u0000"))
    throw new InputError("malformed-records", "the change records end in a fragment");
  const parts = text.slice(0, -1).split("\u0000");
  if (parts.length % 2 !== 0)
    throw new InputError("malformed-records", "a change record has no path");
  const records: Array<{ status: Status; path: string }> = [];
  const seen = new Set<string>();
  for (let i = 0; i < parts.length; i += 2) {
    const status = parts[i]!;
    const path = parts[i + 1]!;
    if (!STATUSES.has(status))
      throw new InputError("malformed-records", `unsupported status ${JSON.stringify(status)}`);
    const problem = pathProblem(path);
    if (problem !== null)
      throw new InputError("invalid-path", `${JSON.stringify(path)}: ${problem}`);
    if (seen.has(path)) throw new InputError("malformed-records", `${path} appears twice`);
    seen.add(path);
    records.push({ status: status as Status, path });
  }
  return records;
}

/** Parse `git ls-tree -r -z --full-tree` output into path and mode. */
export function parseLsTree(bytes: Uint8Array): Map<string, string> {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const out = new Map<string, string>();
  for (const entry of text.split("\u0000")) {
    if (entry === "") continue;
    const tab = entry.indexOf("\t");
    const [mode] = entry.slice(0, tab).split(" ");
    if (tab < 0 || mode === undefined)
      throw new InputError("malformed-tree", "a tree entry is malformed");
    out.set(entry.slice(tab + 1), mode);
  }
  return out;
}

export interface Checkout {
  readonly head: string;
  /** Every tracked entry at the head, by path, with its git mode. */
  readonly tree: ReadonlyMap<string, string>;
}

/** Check that `root` is a clean checkout of exactly `head` and read its tree. */
export function readCheckout(git: Git, head: string): Checkout {
  if (!SHA.test(head))
    throw new InputError(
      "invalid-head",
      `the head ${JSON.stringify(head)} is not a full commit id`,
    );
  const actual = gitText(git, ["rev-parse", "HEAD"], "checkout").trim();
  if (actual !== head)
    throw new InputError("wrong-head", `the checkout is at ${actual}, not ${head}`);
  const status = git([
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
    "--ignore-submodules=none",
  ]);
  if (status.status !== 0) throw new InputError("checkout", "git status failed");
  if (status.stdout.length > 0)
    throw new InputError(
      "dirty-checkout",
      "the checkout has changes, staged entries or untracked files",
    );
  const tree = git(["ls-tree", "-r", "-z", "--full-tree", head]);
  if (tree.status !== 0) throw new InputError("checkout", "the head tree cannot be read");
  return { head, tree: parseLsTree(tree.stdout) };
}

/** The validated change records of `base..head`. */
export function readChanges(
  git: Git,
  base: string,
  head: string,
  headTree: ReadonlyMap<string, string>,
): ChangeRecord[] {
  if (base === "" || ZERO.test(base)) throw new InputError("no-base", "the range has no base");
  if (!SHA.test(base))
    throw new InputError(
      "invalid-base",
      `the base ${JSON.stringify(base)} is not a full commit id`,
    );
  const exists = git(["cat-file", "-e", `${base}^{commit}`]);
  if (exists.status !== 0)
    throw new InputError(
      "missing-base",
      `the base ${base} is not in this history (shallow or unknown)`,
    );
  const shallow = gitText(git, ["rev-parse", "--is-shallow-repository"], "checkout").trim();
  if (shallow === "true") {
    const mergeBase = git(["merge-base", base, head]);
    if (mergeBase.status !== 0)
      throw new InputError("shallow-history", "the history is too shallow for this range");
  }
  const diff = git(["diff", "--no-renames", "--name-status", "-z", base, head]);
  if (diff.status !== 0) throw new InputError("diff", `git diff failed: ${diff.stderr.trim()}`);
  const records = parseNameStatus(diff.stdout);
  const baseTreeOut = git(["ls-tree", "-r", "-z", "--full-tree", base]);
  if (baseTreeOut.status !== 0) throw new InputError("checkout", "the base tree cannot be read");
  const baseTree = parseLsTree(baseTreeOut.stdout);
  return records.map(({ status, path }) => {
    const atHead = headTree.get(path);
    const atBase = baseTree.get(path);
    const consistent =
      (status === "A" && atHead !== undefined && atBase === undefined) ||
      (status === "D" && atHead === undefined && atBase !== undefined) ||
      ((status === "M" || status === "T") && atHead !== undefined && atBase !== undefined);
    if (!consistent)
      throw new InputError("inconsistent-records", `${status} ${path} disagrees with the trees`);
    return { status, path, mode: status === "D" ? atBase! : atHead! };
  });
}

/** The tracked runner inventory: regular `tests/**\/*.test.ts` files at the head, in code unit order. */
export function trackedInventory(tree: ReadonlyMap<string, string>): string[] {
  const out: string[] = [];
  for (const [path, mode] of tree) {
    if (!TEST_PATTERN.test(path)) continue;
    if (mode !== "100644" && mode !== "100755")
      throw new InputError("inventory", `${path} is not a regular file`);
    out.push(path);
  }
  return out.toSorted(compareCodeUnits);
}

/**
 * Every file of the checkout the pinned runner would take for a test, by
 * walking the directory tree the way it does (no symbolic link followed,
 * `node_modules` and hidden directories skipped).
 */
export function discoverRunnerFiles(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = dir === "" ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
        walk(path);
      } else if (RUNNER_PATTERN.test(path)) {
        found.push(path);
      }
    }
  };
  walk("");
  return found.toSorted(compareCodeUnits);
}

/**
 * Check the inventory against discovery and the tracked tree: every
 * discovered runner file is a tracked supported test, every path round
 * trips on both platforms, and no two differ only by letter case.
 */
export function checkInventory(
  inventory: ReadonlyArray<string>,
  discovered: ReadonlyArray<string>,
  tree: ReadonlyMap<string, string>,
): void {
  if (inventory.length === 0) throw new InputError("inventory", "the inventory is empty");
  const known = new Set(inventory);
  for (const path of discovered) {
    if (!known.has(path))
      throw new InputError("inventory", `${path} is a runner file outside the tracked inventory`);
  }
  if (discovered.length !== inventory.length) {
    const seen = new Set(discovered);
    const missing = inventory.find((path) => !seen.has(path));
    throw new InputError(
      "inventory",
      `discovery and the inventory disagree${missing === undefined ? "" : `: ${missing}`}`,
    );
  }
  for (const [path, mode] of tree) {
    if (mode === "120000" && (path.startsWith("tests/") || path.startsWith("src/"))) {
      throw new InputError("inventory", `${path} is a symbolic link among the graph inputs`);
    }
    if (RUNNER_PATTERN.test(path) && !TEST_PATTERN.test(path))
      throw new InputError("inventory", `${path} has a runner name the selection does not support`);
  }
  const folded = new Map<string, string>();
  for (const path of tree.keys()) {
    const problem = pathProblem(path);
    if (problem !== null && (path.startsWith("tests/") || path.startsWith("src/"))) {
      throw new InputError("invalid-path", `${JSON.stringify(path)}: ${problem}`);
    }
    const key = path.toLowerCase();
    const other = folded.get(key);
    if (other !== undefined)
      throw new InputError("case-collision", `${other} and ${path} differ only by letter case`);
    folded.set(key, path);
  }
}
