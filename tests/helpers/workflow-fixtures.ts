/**
 * Temporary repositories and synthetic plans for the workflow tests.
 *
 * A workspace is a git repository holding this checkout's `.github/`,
 * `scripts/`, `package.json` and `tsconfig.json`, the installed
 * dependencies by link, and a few synthetic test files, committed once.
 * Plans are built with the selector's own canonical form
 * (`scripts/test-selection/plan.ts`) over that workspace's inventory, so
 * the selector's `verify` reads them as it reads a real one.
 */

import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import {
  canonicalEnvelope,
  canonicalPlan,
  inventoryDigest,
  MACOS_PACKAGE_TEST,
  PLAN_SCHEMA,
  PLATFORM_SLICES,
  SELECTOR_VERSION,
  sha256,
  type Mode,
  type Plan,
  type Platform,
} from "../../scripts/test-selection/plan.ts";
import type { Value } from "./workflow-expressions.ts";
import type { Event, Oracle, Result } from "./workflow-harness.ts";

export const ROOT = resolve(import.meta.dir, "../..");

/** The synthetic test files of a workspace. */
export const WORKSPACE_TESTS: ReadonlyArray<string> = [
  "tests/core/alpha.test.ts",
  "tests/core/beta.test.ts",
  "tests/core/gamma.test.ts",
  "tests/core/delta.test.ts",
  "tests/core/epsilon.test.ts",
  "tests/mcp/one.test.ts",
  "tests/mcp/two.test.ts",
  "tests/mcp/three.test.ts",
  MACOS_PACKAGE_TEST,
  "tests/scripts/zeta.test.ts",
  "tests/scripts/eta.test.ts",
  "tests/scripts/theta.test.ts",
].toSorted();

export const MCP_TESTS = WORKSPACE_TESTS.filter((path) => path.startsWith("tests/mcp/"));

export interface Workspace {
  readonly dir: string;
  readonly sha: string;
  readonly base: string;
}

function git(dir: string, ...args: string[]): string {
  const run = spawnSync("git", args, {
    cwd: dir,
    encoding: "utf8",
    env: {
      PATH: process.env["PATH"] ?? "",
      HOME: dir,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.invalid",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.invalid",
    },
  });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr}`);
  return run.stdout.trim();
}

/** A committed workspace in `dir` (empty, owned by the caller). */
export function makeWorkspace(
  dir: string,
  tests: ReadonlyArray<string> = WORKSPACE_TESTS,
): Workspace {
  for (const entry of [".github", "scripts", "package.json", "tsconfig.json"]) {
    cpSync(join(ROOT, entry), join(dir, entry), { recursive: true });
  }
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
  writeFileSync(join(dir, ".gitignore"), "node_modules\n");
  // The Python steps run in tests/python.
  mkdirSync(join(dir, "tests/python"), { recursive: true });
  writeFileSync(join(dir, "tests/python/test_static_schemas.py"), "");
  git(dir, "init", "-q");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  const base = git(dir, "rev-parse", "HEAD");
  for (const path of tests) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(
      join(dir, path),
      `import { test } from "bun:test";\ntest("${path}", () => {});\n`,
    );
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "tests");
  return { dir, sha: git(dir, "rev-parse", "HEAD"), base };
}

export interface PlanSpec {
  readonly mode: Mode;
  readonly selected?: ReadonlyArray<string>;
  readonly slices?: Record<Platform, string[][]>;
  readonly mcp?: ReadonlyArray<string>;
  readonly python?: boolean;
  readonly forced?: ReadonlyArray<string>;
  readonly inventory?: ReadonlyArray<string>;
}

/** A canonical plan over the workspace inventory; slices default to one slice per platform. */
export function makePlan(workspace: Workspace, spec: PlanSpec): Plan {
  const inventory = spec.inventory ?? WORKSPACE_TESTS;
  const selected =
    spec.mode === "full"
      ? [...inventory]
      : spec.mode === "none"
        ? []
        : [...(spec.selected ?? [])].toSorted();
  const affected = spec.mode === "affected";
  const mcp = affected
    ? [...(spec.mcp ?? selected.filter((p) => p.startsWith("tests/mcp/")))].toSorted()
    : null;
  return {
    schema: PLAN_SCHEMA,
    selector: SELECTOR_VERSION,
    range: { base: workspace.base, head: workspace.sha },
    mode: spec.mode,
    reasons: [
      {
        code: spec.mode === "none" ? "documents" : spec.mode === "full" ? "manifest" : "selection",
      },
    ],
    forced: [...(spec.forced ?? [])],
    inventory: { count: inventory.length, digest: inventoryDigest(inventory) },
    selected,
    slices: affected ? (spec.slices ?? { linux: [selected], windows: [selected] }) : null,
    mcpShared: {
      run: spec.mode === "full" || (mcp !== null && mcp.length > 0),
      files: spec.mode === "full" ? null : spec.mode === "none" ? [] : mcp,
      reasons: [],
    },
    macos: { run: spec.mode === "full" || (affected && selected.includes(MACOS_PACKAGE_TEST)) },
    python: { run: spec.mode === "full" || (affected && spec.python === true), reasons: [] },
  };
}

export interface Published {
  readonly plan: string;
  readonly envelope: string;
  readonly digest: string;
}

/** The plan's bytes and an envelope binding them to `event`. */
export function publish(
  plan: Plan,
  event: Event,
  overrides: Record<string, unknown> = {},
): Published {
  const bytes = canonicalPlan(plan);
  const envelope = canonicalEnvelope({
    schema: PLAN_SCHEMA,
    plan: sha256(bytes),
    repository: event.repository ?? "owner/repo",
    event: event.name,
    runId: event.runId ?? "100",
    attempt: event.attempt ?? "1",
    head: event.sha,
    ...overrides,
  });
  return { plan: bytes, envelope, digest: sha256(bytes) };
}

/** The outputs of a `changes` job that published `published` for a plan of `mode`. */
export function changesOracle(mode: Mode, published: Published): Oracle {
  return { result: "success", outputs: { published: "true", mode, plan_digest: published.digest } };
}

/** Timings a shard uploads after running `files`. */
export function timingsUpload(files: ReadonlyArray<string>): string {
  return JSON.stringify({ version: 1, files: Object.fromEntries(files.map((f) => [f, 5])) });
}

/** The files native sharding `k/n` runs in the workspace stubs: every n-th sorted file. */
export function nativeShard(inventory: ReadonlyArray<string>, k: number, n: number): string[] {
  return inventory.filter((_, i) => i % n === k - 1);
}

/** An oracle that passes every job and uploads green timings for complete shards. */
export function passingOracle(
  inventory: ReadonlyArray<string>,
  results: Record<string, Result> = {},
): (job: string, matrix: Record<string, Value>) => Oracle {
  return (job, matrix) => {
    const result = results[job] ?? "success";
    const shard = Number(matrix["shard"] ?? 0);
    const uploads: Record<string, Record<string, string>> = {};
    if (result === "success" && job.startsWith("recover-") && shard > 0) {
      const platform = job === "recover-linux" ? "linux" : "windows";
      const n = PLATFORM_SLICES[platform];
      uploads[`recovery-${platform}-timings-${shard}`] = {
        [`${platform}-timings.json`]: timingsUpload(nativeShard(inventory, shard, n)),
      };
    }
    return { result, uploads };
  };
}
