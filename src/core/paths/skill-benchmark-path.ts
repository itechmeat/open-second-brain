/**
 * The vault-relative layout of a skill benchmark: the benchmark root,
 * the per-skill folder below it, and the file names inside that folder.
 *
 * A leaf of the paths module: the path builders of `brain/paths.ts` and
 * the skill-rewrite tasks both compose paths from these names, so they
 * live below both. `BRAIN_ROOT_REL` is a fact of the kernel fs module.
 */

import { posix } from "node:path";

import { BRAIN_ROOT_REL } from "../fs/index.ts";

/** The benchmark directory under `Brain/`, one skill-document folder per skill. */
export const SKILL_BENCHMARKS_DIR = "skill-benchmarks";

/** The vault-relative benchmark root: `Brain/skill-benchmarks`. */
export const SKILL_BENCHMARKS_ROOT_REL = posix.join(BRAIN_ROOT_REL, SKILL_BENCHMARKS_DIR);

/**
 * Compose the vault-relative path of one benchmark artifact for `skill`
 * (the tasks document, the spec receipt, a round's transcript drop site).
 */
export function skillBenchmarkRelPath(skillName: string, ...segments: string[]): string {
  return posix.join(SKILL_BENCHMARKS_ROOT_REL, skillName, ...segments);
}

/** The tasks document inside a skill's benchmark folder. */
export const SKILL_BENCHMARK_TASKS_FILE = "tasks.json";
/** The frozen rewrite spec beside the tasks document. */
export const SKILL_BENCHMARK_SPEC_FILE = "spec.json";
/** The rounds directory inside a skill's benchmark folder. */
export const SKILL_REWRITE_ROUNDS_DIR = "rounds";

/**
 * A skill's benchmark name becomes a directory under the benchmark root,
 * so it follows the skill-directory rule: lowercase letters, digits and
 * single hyphens.
 */
export const SKILL_BENCH_SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
