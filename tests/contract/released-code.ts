/**
 * The code of a released version, taken from its tag, for the tests that ask
 * what that version does with what this one writes. The tree comes from
 * `git archive`: no worktree is registered and nothing is installed. It runs
 * on the packages of this checkout, so a release that asks for one they do not
 * satisfy is refused here instead of failing somewhere inside. An update within
 * the ranges of the release changes nothing. After one beyond them these tests
 * have done their work: retire them with the release.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";

import { REPO_ROOT } from "../../scripts/surface-snapshot.ts";

/** What a run of the program and of its hooks reads of a tree. */
const RUN_PATHS = [
  "hooks",
  "package.json",
  "schemas",
  // On Windows every child of a run is started with this file as its settings, and dies without it.
  "scripts/_empty-settings",
  "src",
  "templates",
  "tsconfig.json",
];

/** A command that has to succeed; its standard output. */
function must(command: string, args: ReadonlyArray<string>, cwd: string): string {
  const run = spawnSync(command, args, { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (run.error !== undefined) throw run.error;
  if (run.status !== 0) throw new Error(`${command} ${args.join(" ")}: ${run.stderr}`);
  return run.stdout;
}

/**
 * Why the code of `version` cannot be had here, or null. A checkout without
 * the tag is one; in CI it is none, so the tests run there and fail.
 */
export function releasedCodeMissing(version: string): string | null {
  if (process.env["CI"] !== undefined) return null;
  const ref = `refs/tags/v${version}`;
  const run = spawnSync("git", ["rev-parse", "--verify", "--quiet", ref], { cwd: REPO_ROOT });
  return run.status === 0 ? null : `this checkout has no tag v${version}`;
}

/** The text of the file `path` of `version`. */
export function releasedFile(version: string, path: string): string {
  return must("git", ["show", `v${version}:${path}`], REPO_ROOT);
}

/** What the release in `root` needs and the packages installed here do not satisfy. */
function unmetNeeds(root: string): string[] {
  const manifest = (path: string) =>
    JSON.parse(readFileSync(join(path, "package.json"), "utf8")) as {
      readonly version: string;
      readonly dependencies?: Readonly<Record<string, string>>;
    };
  return Object.entries(manifest(root).dependencies ?? {}).flatMap(([name, range]) => {
    const path = join(REPO_ROOT, "node_modules", name);
    const version = existsSync(path) ? manifest(path).version : "none";
    return Bun.semver.satisfies(version, range) ? [] : [`${name} ${range} (here: ${version})`];
  });
}

/** Put the code of `version` into `dir`, which must not exist yet, and return `dir`. */
export function extractReleasedCode(version: string, dir: string): string {
  mkdirSync(dir);
  const archive = "code.tar";
  must(
    "git",
    ["archive", "--format=tar", "-o", join(dir, archive), `v${version}`, ...RUN_PATHS],
    REPO_ROOT,
  );
  must("tar", ["-xf", archive], dir);
  rmSync(join(dir, archive));
  const unmet = unmetNeeds(dir);
  if (unmet.length > 0) {
    throw new Error(`${version} cannot run on the packages of this checkout: ${unmet.join(", ")}`);
  }
  symlinkSync(join(REPO_ROOT, "node_modules"), join(dir, "node_modules"), "junction");
  return dir;
}
