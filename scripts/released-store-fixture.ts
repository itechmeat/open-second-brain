#!/usr/bin/env bun
/**
 * Build the vault one released version of Open Second Brain writes, as a
 * tree archive at `tests/fixtures/released-stores/<version>.txt`.
 *
 * A development tool for Linux and macOS, never run by a test: it needs
 * the tag `v<version>` in the local repository and the network for the
 * install. It extracts the tag with `git archive` into an empty temporary
 * directory (no worktree is registered and no file of the working tree
 * changes), installs it, and runs the launcher of that tree, once per command
 * of the scenario, on a fresh vault in a second temporary directory, every child with that
 * vault as its working directory, so that no record carries the project
 * of the place the fixture was built in.
 *
 * The format pages (`FORMAT.md`) the release copied into its store are
 * left out: they are documentation, not data, the current code writes its
 * own page when it opens the store, and the text of earlier pages holds
 * examples the language rule of the repository does not allow in a
 * tracked file.
 *
 * A fixture is never rebuilt to make a test pass: the stamps and ids in it
 * are those of the day it was built.
 *
 * Usage:
 *   bun run scripts/released-store-fixture.ts <version>
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  RELEASED_VERSIONS,
  releasedScenarioCommands,
  releasedStoreFile,
} from "../tests/contract/released-stores.ts";
import { markedProcessesEnded, PROCESS_MARK_ENV } from "../tests/helpers/process-mark.ts";
import { encodeFiles, readTreeFiles } from "../tests/helpers/tree-archive.ts";
import { makeTreeWritable } from "../tests/helpers/writable-tree.ts";
import { REPO_ROOT } from "./surface-snapshot.ts";

export const RELEASED_STORE_UPDATE_COMMAND = "bun run scripts/released-store-fixture.ts";

/** The format page a release copies into its store root and each partition. */
const FORMAT_PAGE = "FORMAT.md";

const REMOVE_TREE = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 } as const;

/** How long the detached children of the commands may take to end. */
const CHILDREN_DEADLINE_MS = 120_000;

/** Variables removed from the children's environment: each could name a real store or vault. */
const REMOVED: ReadonlySet<string> = new Set([
  "OPEN_SECOND_BRAIN_STORE_ROOT",
  "VAULT_DIR",
  "OPEN_SECOND_BRAIN_VAULT",
  "CLAUDE_PLUGIN_ROOT",
]);

class BuildRefused extends Error {}

function run(
  argv: ReadonlyArray<string>,
  options: { cwd: string; env?: NodeJS.ProcessEnv },
): { status: number; stdout: string; stderr: string } {
  const result = spawnSync(argv[0]!, argv.slice(1), {
    cwd: options.cwd,
    env: options.env ?? process.env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return { status: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
}

function must(
  what: string,
  argv: ReadonlyArray<string>,
  options: { cwd: string; env?: NodeJS.ProcessEnv },
): string {
  const result = run(argv, options);
  if (result.status !== 0) {
    throw new BuildRefused(
      `${what} exited with ${result.status}: ${argv.join(" ")}\n` +
        `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
    );
  }
  return result.stdout;
}

/** Whether `dir` lies inside a git working tree. */
function insideWorkTree(dir: string): boolean {
  return run(["git", "rev-parse", "--is-inside-work-tree"], { cwd: dir }).status === 0;
}

/** Every file of `vault` that holds one of `paths`, as written or with forward slashes. */
function filesHolding(vault: string, paths: ReadonlyArray<string>): string[] {
  const needles = paths.flatMap((path) => [path, path.split("\\").join("/")]);
  const out: string[] = [];
  for (const [rel, bytes] of readTreeFiles(vault)) {
    const text = bytes.toString("utf8");
    if (needles.some((needle) => text.includes(needle))) out.push(rel);
  }
  return out;
}

/** Shard lines whose body holds the key `project` with a string that is not empty. */
function linesWithProject(vault: string): string[] {
  const out: string[] = [];
  for (const [rel, bytes] of readTreeFiles(vault)) {
    if (!rel.endsWith(".jsonl")) continue;
    for (const line of bytes.toString("utf8").split("\n")) {
      if (line.trim() === "") continue;
      let body: unknown;
      try {
        body = (JSON.parse(line) as { body?: unknown }).body;
      } catch {
        continue;
      }
      const project = (body as Record<string, unknown> | null)?.["project"];
      if (typeof project === "string" && project !== "") out.push(`${rel}: ${line}`);
    }
  }
  return out;
}

/** The environment of the release's children: no variable of the product from this shell. */
function childEnvironment(machine: string, mark: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (name.startsWith("OPEN_SECOND_BRAIN_") || name.startsWith("O2B_")) continue;
    if (REMOVED.has(name)) continue;
    env[name] = value;
  }
  return {
    ...env,
    HOME: join(machine, "home"),
    XDG_CONFIG_HOME: join(machine, "config"),
    XDG_STATE_HOME: join(machine, "state"),
    XDG_DATA_HOME: join(machine, "data"),
    XDG_CACHE_HOME: join(machine, "cache"),
    OPEN_SECOND_BRAIN_CONFIG: join(machine, "config", "open-second-brain", "config.yaml"),
    O2B_DEVICE_ID: "dev-a",
    OPEN_SECOND_BRAIN_DREAM_AUTO: "false",
    [PROCESS_MARK_ENV]: mark,
  };
}

/** Build the fixture of `version` and return its path. */
export async function buildReleasedStore(version: string): Promise<string> {
  if (!(RELEASED_VERSIONS as ReadonlyArray<string>).includes(version)) {
    throw new BuildRefused(
      `${version} is not on the list of released versions (${RELEASED_VERSIONS.join(", ")})`,
    );
  }
  const tag = `v${version}`;
  must("git rev-parse", ["git", "rev-parse", "--verify", `refs/tags/${tag}`], { cwd: REPO_ROOT });
  const tagged = JSON.parse(
    must("git show", ["git", "show", `${tag}:package.json`], { cwd: REPO_ROOT }),
  ) as { version?: unknown };
  if (tagged.version !== version) {
    throw new BuildRefused(`the tag ${tag} holds package.json version ${String(tagged.version)}`);
  }

  const parent = mkdtempSync(join(tmpdir(), "o2b-released-store-"));
  const tree = join(parent, "release");
  const machine = join(parent, "machine");
  const vault = join(machine, "vault");
  try {
    mkdirSync(tree);
    mkdirSync(vault, { recursive: true });
    if (insideWorkTree(machine)) {
      throw new BuildRefused(`${machine} lies inside a git working tree`);
    }
    const archive = join(parent, "release.tar");
    must("git archive", ["git", "archive", "--format=tar", "-o", archive, tag], { cwd: REPO_ROOT });
    must("tar", ["tar", "-xf", archive, "-C", tree], { cwd: parent });
    rmSync(archive);
    must("bun install", ["bun", "install", "--frozen-lockfile"], { cwd: tree });

    const env = childEnvironment(machine, parent);
    mkdirSync(dirname(env["OPEN_SECOND_BRAIN_CONFIG"]!), { recursive: true });
    const launcher = join(tree, "scripts", "o2b");
    for (const args of releasedScenarioCommands(vault, version)) {
      must(`o2b ${args.slice(0, 2).join(" ")} of ${version}`, [launcher, ...args], {
        cwd: vault,
        env,
      });
    }
    await markedProcessesEnded(parent, CHILDREN_DEADLINE_MS);

    const holding = filesHolding(vault, [tree, machine]);
    if (holding.length > 0) {
      throw new BuildRefused(`files of the vault hold a path of this build: ${holding.join(", ")}`);
    }
    const stamped = linesWithProject(vault);
    if (stamped.length > 0) {
      throw new BuildRefused(`shard lines carry a project:\n${stamped.join("\n")}`);
    }
    const kept = new Map(
      [...readTreeFiles(vault)].filter(([path]) => path.split("/").at(-1) !== FORMAT_PAGE),
    );
    const text = encodeFiles(kept, [
      `Generated by \`${RELEASED_STORE_UPDATE_COMMAND} ${version}\`; never edit by hand.`,
      `release: ${version}`,
      `left out: every ${FORMAT_PAGE}, the format page the release copied`,
    ]);
    const out = releasedStoreFile(REPO_ROOT, version);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, text);
    return out;
  } finally {
    makeTreeWritable(parent);
    rmSync(parent, REMOVE_TREE);
  }
}

async function main(args: ReadonlyArray<string>): Promise<number> {
  if (args.length !== 1) {
    process.stderr.write(`usage: ${RELEASED_STORE_UPDATE_COMMAND} <version>\n`);
    return 2;
  }
  try {
    const out = await buildReleasedStore(args[0]!);
    const size = readFileSync(out).length;
    process.stdout.write(`wrote ${out} (${size} bytes)\n`);
    return existsSync(out) ? 0 : 1;
  } catch (err) {
    if (!(err instanceof BuildRefused)) throw err;
    process.stderr.write(`released store fixture: ${err.message}\n`);
    return 1;
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
