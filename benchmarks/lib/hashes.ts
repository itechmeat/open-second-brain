/**
 * The three hashes a result carries: what was measured (the build), what
 * it was measured on (the seed) and what judged it (the check).
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

import type { Metric, Named } from "./parts.ts";

const LENGTH = 16;
const SEEDS = "seeds";
const SCENARIOS = "scenarios";
const BENCHMARK = resolve(import.meta.dir, "..");
/** What reads a finished session and judges it, whatever its scenario. */
const JUDGES = ["evidence.ts", "judge.ts"].map((name) => join(import.meta.dir, name));
/** What `brain()` of a metric is made of; the metric itself imports none of it. */
const BRAIN = join(BENCHMARK, "seeds/brain.ts");
/** Folders of a build that no hook, server or command reads. */
const NOT_THE_BUILD: ReadonlySet<string> = new Set([
  ".git",
  ".github",
  "benchmarks",
  "docs",
  "node_modules",
  "openspec",
  "tests",
]);

/** The variables that turn git from the folder it is given to another repository. */
const OF_A_REPOSITORY = ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"];

function digest(files: Iterable<readonly [name: string, bytes: string | Buffer]>): string {
  const hash = createHash("sha256");
  for (const [name, bytes] of files) {
    const content = createHash("sha256").update(bytes).digest("hex");
    hash.update(`${name}\n${content}\n`);
  }
  return hash.digest("hex").slice(0, LENGTH);
}

const posixPath = (path: string): string => path.split(sep).join("/");

/** `file` and every file below `root` it needs at run time, sorted. */
function closure(file: string, root: string): string[] {
  const transpiler = new Bun.Transpiler({ loader: "ts" });
  const seen = new Set<string>();
  const queue = [resolve(file)];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    if (seen.has(next)) continue;
    seen.add(next);
    if (!next.endsWith(".ts")) continue;
    for (const { path } of transpiler.scanImports(readFileSync(next, "utf8"))) {
      if (!path.startsWith(".")) continue;
      const target = resolve(dirname(next), path);
      if (!posixPath(relative(root, target)).startsWith("..")) queue.push(target);
    }
  }
  return [...seen].toSorted();
}

export interface PartHashes {
  readonly seed: string;
  readonly check: string;
}

type NamedText = readonly [name: string, text: string];

/** The files a scenario or metric file is made of, by the hash they go into. */
export function partFiles(
  file: string,
  partsRoot: string,
  beside: readonly string[] = [],
): { readonly seed: readonly NamedText[]; readonly check: readonly NamedText[] } {
  const root = resolve(partsRoot);
  const found = new Map<string, string>();
  const add = (start: string, from: string): void => {
    for (const path of closure(start, from)) {
      const text = readFileSync(path, "utf8").replaceAll("\r\n", "\n");
      found.set(posixPath(relative(from, path)), text);
    }
  };
  if (posixPath(relative(root, resolve(file))).startsWith(`${SCENARIOS}/`)) {
    for (const judge of JUDGES) add(judge, BENCHMARK);
  }
  for (const one of beside) add(one, BENCHMARK);
  add(file, root);
  const files = [...found].toSorted(([a], [b]) => (a < b ? -1 : 1));
  const isSeed = ([name]: NamedText): boolean => name.startsWith(`${SEEDS}/`);
  return { seed: files.filter(isSeed), check: files.filter((entry) => !isSeed(entry)) };
}

/**
 * The hashes of a scenario or metric file: `seed` over the files below
 * `seeds/` it needs, `check` over the file itself and everything else it
 * needs. A changed line in either changes the hash, a comment included.
 */
export function partHashes(file: string, partsRoot: string): PartHashes {
  return hashesOf(partFiles(file, partsRoot));
}

const hashesOf = ({ seed, check }: ReturnType<typeof partFiles>): PartHashes => ({
  seed: digest(seed),
  check: digest(check),
});

/** The files of a metric, those of the brain it is taken on included. */
export const metricFiles = ({ path, part }: Named<Metric>, partsRoot: string) =>
  partFiles(join(partsRoot, path), partsRoot, part.stores.length > 0 ? [BRAIN] : []);

export const metricHashes = (metric: Named<Metric>, partsRoot: string): PartHashes =>
  hashesOf(metricFiles(metric, partsRoot));

/** The files of a checkout without what git ignores, or `null` where `build` is none. */
function trackedFiles(build: string): string[] | null {
  if (!existsSync(join(build, ".git"))) return null;
  const { exitCode, stdout, stderr } = Bun.spawnSync(
    ["git", "-C", build, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    {
      // They are set inside a hook of git.
      env: {
        ...process.env,
        ...Object.fromEntries(OF_A_REPOSITORY.map((name) => [name, undefined])),
      },
      stderr: "pipe",
    },
  );
  if (exitCode !== 0) throw new Error(`git cannot list the build: ${stderr.toString().trim()}`);
  return stdout
    .toString()
    .split("\0")
    .filter((path) => path !== "" && !NOT_THE_BUILD.has(path.split("/")[0]!))
    .filter((path) => lstatSync(join(build, path), { throwIfNoEntry: false })?.isFile() === true);
}

/** The hash of a build: every file of it that a session can meet. */
export function buildHash(build: string): string {
  const files: string[] = [];
  const walk = (folder: string): void => {
    for (const entry of readdirSync(join(build, folder), { withFileTypes: true })) {
      if (folder === "" && NOT_THE_BUILD.has(entry.name)) continue;
      const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) files.push(path);
    }
  };
  const tracked = trackedFiles(build);
  if (tracked === null) walk("");
  return digest(
    (tracked ?? files)
      .toSorted((a, b) => (a < b ? -1 : 1))
      .map((path) => [path, readFileSync(join(build, path))] as const),
  );
}
