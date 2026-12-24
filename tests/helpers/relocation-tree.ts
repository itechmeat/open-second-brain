/**
 * Fixture trees and runs for the relocation tool tests.
 *
 * A fixture tree is written from strings with `writeBoundariesTree` into
 * a directory from `tempDirs()`; plans are written beside the tree, not
 * in it. `snapshotTree` records every file with its bytes, so a test can
 * prove that a refused or previewed command wrote nothing.
 */

import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { REPOSITORY_OVERRIDE_VARIABLES } from "../../scripts/boundaries/revision-tree.ts";
import { relocate } from "../../scripts/relocate.ts";
import type { RunResult } from "../../scripts/relocation/run.ts";
import type { Plan } from "../../scripts/relocation/types.ts";
import { writeBoundariesTree } from "./boundaries-tree.ts";
import { tempDirs } from "./temp-dir.ts";

/** Prefix of every temporary directory a relocation test mints. */
export const RELOCATION_TEMP_PREFIX = "o2b-relocation-";

/** The condition every fixture plan states. */
export const UNTIL = "the importers of the fixture are rewritten";

/** A plan of moves with the fixture condition. */
export function fixturePlan(...moves: Array<[string, string]>): Plan {
  return { until: UNTIL, moves: moves.map(([from, to]) => ({ from, to })) };
}

/** Identity of every fixture commit, so no test reads the machine's git identity. */
const FIXTURE_IDENTITY = { name: "Fixture", email: "fixture@example.invalid" } as const;

/**
 * Run git in a fixture tree with the fixture identity; throws on a failed
 * command. A repository named by the environment, as a git hook sets it,
 * never reaches the fixture's git.
 */
export function fixtureGit(root: string, args: ReadonlyArray<string>): void {
  const inherited: Record<string, string | undefined> = { ...process.env };
  for (const name of REPOSITORY_OVERRIDE_VARIABLES) delete inherited[name];
  const globalConfig = join(root, ".git", "fixture.gitconfig");
  mkdirSync(dirname(globalConfig), { recursive: true });
  // A commit starts git's own upkeep in the background; its lock file would
  // come and go inside a tree that a test compares before and after.
  writeFileSync(globalConfig, "[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n");
  const proc = Bun.spawnSync(["git", ...args], {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...inherited,
      HOME: root,
      GIT_CONFIG_GLOBAL: globalConfig,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: FIXTURE_IDENTITY.name,
      GIT_AUTHOR_EMAIL: FIXTURE_IDENTITY.email,
      GIT_COMMITTER_NAME: FIXTURE_IDENTITY.name,
      GIT_COMMITTER_EMAIL: FIXTURE_IDENTITY.email,
    },
  });
  if (proc.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${new TextDecoder().decode(proc.stderr)}`);
  }
}

/** Write one file of a fixture tree, creating its directories. */
export function writeTreeFile(root: string, path: string, text: string): void {
  const target = join(root, ...path.split("/"));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text, "utf8");
}

/** A fixture factory bound to one test file's temporary directories. */
export function relocationFixtures() {
  const mkTemp = tempDirs();
  let counter = 0;

  /** A tree with the given files, plus `package.json` unless one is given. */
  function tree(files: Record<string, string>): string {
    const root = mkTemp(RELOCATION_TEMP_PREFIX);
    writeBoundariesTree(root, { "package.json": "{}\n", ...files });
    return root;
  }

  /** A tree with the given files, committed as the base of a git repository. */
  function repo(files: Record<string, string>): string {
    const root = tree(files);
    fixtureGit(root, ["init", "-q"]);
    fixtureGit(root, ["config", "core.autocrlf", "false"]);
    fixtureGit(root, ["add", "-A"]);
    fixtureGit(root, ["commit", "-qm", "base"]);
    return root;
  }

  /** Write a plan as JSON (or raw text) outside every tree; returns its path. */
  function planFile(value: Plan | unknown, raw?: string): string {
    const dir = mkTemp(`${RELOCATION_TEMP_PREFIX}plan-`);
    counter += 1;
    const file = join(dir, `plan-${counter}.json`);
    writeFileSync(file, raw ?? JSON.stringify(value), "utf8");
    return file;
  }

  /** Run a command in-process on `root`. */
  function run(
    root: string,
    command: string,
    input: Plan | string,
    extra: ReadonlyArray<string> = [],
  ): RunResult {
    const file = typeof input === "string" ? input : planFile(input);
    return relocate([command, "--plan", file, "--root", root, ...extra], root);
  }

  return { tree, repo, planFile, plan: fixturePlan, run };
}

/** Every regular file below `root` (links recorded as links), with its bytes as text. */
export function snapshotTree(root: string): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      const full = join(dir, entry.name);
      if (lstatSync(full).isSymbolicLink()) files.set(path, "<link>");
      else if (entry.isDirectory()) {
        files.set(`${path}/`, "<dir>");
        walk(full, path);
      } else files.set(path, readFileSync(full).toString("latin1"));
    }
  };
  walk(root, "");
  return files;
}

/** The text of a fixture file, or `null` when it is absent. */
export function readTree(root: string, path: string): string | null {
  try {
    return readFileSync(join(root, ...path.split("/")), "utf8");
  } catch {
    return null;
  }
}
