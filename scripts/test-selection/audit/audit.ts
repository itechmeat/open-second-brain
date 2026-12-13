/**
 * The daily audit of one failed scheduled run on one platform.
 *
 * It reads only this run's failure evidence, the failed job names and the
 * read-only CI history, replays at most ten failed files on their own
 * platform, and writes its verdicts to the run's own output directory.
 * It never changes the scheduled run's verdict and never publishes
 * anything outside the run.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { compareCodeUnits, type Platform } from "../plan.ts";
import {
  attributePair,
  buildChain,
  type Chain,
  MAX_PAIRS,
  type PairVerdict,
  type PushCandidate,
} from "./attribute.ts";
import { readShardEvidence } from "./evidence.ts";
import {
  hasCompleteGreenProof,
  listMainRuns,
  type ReadOnlyTransport,
  recordOf,
  type Run,
} from "./github.ts";
import type { FailedTest } from "./junit.ts";
import { Replayer, type ReplayOptions } from "./replay.ts";

export const AUDIT_SCHEMA = 1;

export interface AuditOptions {
  readonly repository: string;
  readonly runId: string;
  readonly head: string;
  readonly platform: Platform;
  /** This run's `<platform>-failed-<shard>` artifacts. */
  readonly failuresDir: string;
  /** Every failed job name of this run. */
  readonly jobs: ReadonlyArray<string>;
  readonly good?: string;
  readonly out: string;
  readonly transport: ReadOnlyTransport;
  /** The checkout with complete history. */
  readonly repo: string;
  readonly replay: Omit<ReplayOptions, "repo">;
  /** The platform this process runs on; the host's when absent. */
  readonly nativePlatform?: Platform;
  /** The runner version the audit must match, and the one it found. */
  readonly runner?: { readonly expected: string; readonly actual: string };
}

export interface JobVerdict {
  readonly job: string;
  readonly files: ReadonlyArray<string>;
  readonly verdict: "replayed" | "unattributed";
  readonly reason?: string;
}

export interface AuditResult {
  readonly schema: number;
  readonly kind: "audit";
  readonly repository: string;
  readonly runId: string;
  readonly head: string;
  readonly platform: Platform;
  readonly good: {
    readonly revision: string | null;
    readonly source: string;
    readonly reason?: string;
  };
  readonly chain: { readonly ranges: number } | { readonly problem: string } | null;
  readonly verdicts: ReadonlyArray<PairVerdict>;
  readonly jobs: ReadonlyArray<JobVerdict>;
  readonly installs: Readonly<Record<string, number>>;
  readonly problems: ReadonlyArray<string>;
}

const SHARD_JOB = /^(validate|windows|recover-linux|recover-windows)\b.*?\((\d+)\/(\d+)\)/;

/** Job ids of the shard matrices, whose failures are files of one platform. */
const SHARD_JOB_IDS: Readonly<Record<string, Platform>> = {
  "validate-tests": "linux",
  "recover-linux": "linux",
  "windows-tests": "windows",
  "recover-windows": "windows",
};

/** The platform and shard a failed job ran, by its name or its id; shard 0 is any shard. */
function jobPlatform(job: string): { platform: Platform; shard: number } | null {
  const byId = SHARD_JOB_IDS[job];
  if (byId !== undefined) return { platform: byId, shard: 0 };
  const match = SHARD_JOB.exec(job);
  if (match === null) return null;
  const platform: Platform = match[1]!.includes("windows") ? "windows" : "linux";
  return { platform, shard: Number(match[2]) };
}

export function hostPlatform(): Platform {
  return process.platform === "win32" ? "windows" : "linux";
}

function isAncestorIn(repo: string): (ancestor: string, descendant: string) => Promise<boolean> {
  return async (ancestor, descendant) => {
    const result = spawnSync(
      "git",
      ["-C", repo, "merge-base", "--is-ancestor", ancestor, descendant],
      {
        stdio: "ignore",
        windowsHide: true,
      },
    );
    return result.status === 0;
  };
}

async function discoverGood(
  options: AuditOptions,
  isAncestor: (a: string, b: string) => Promise<boolean>,
): Promise<{ revision: string | null; source: string; reason?: string }> {
  if (options.good !== undefined && options.good !== "")
    return { revision: options.good, source: "argument" };
  try {
    const runs: Run[] = [];
    for (const event of ["schedule", "push", "workflow_dispatch"] as const) {
      runs.push(...(await listMainRuns(options.transport, options.repository, event)));
    }
    runs.sort((a, b) =>
      a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : b.id - a.id,
    );
    for (const run of runs) {
      if (String(run.id) === options.runId || run.headSha === options.head) continue;
      if (run.status !== "completed" || run.conclusion !== "success") continue;
      if (!(await isAncestor(run.headSha, options.head))) continue;
      if (await hasCompleteGreenProof(options.transport, options.repository, run)) {
        return { revision: run.headSha, source: `run ${run.id}` };
      }
    }
    return {
      revision: null,
      source: "history",
      reason: "no earlier trusted green complete main run",
    };
  } catch (error) {
    return {
      revision: null,
      source: "history",
      reason: `the history is unreadable: ${(error as Error).message}`,
    };
  }
}

function pushLookup(options: AuditOptions): (head: string) => Promise<PushCandidate[]> {
  let runs: Promise<Run[]> | null = null;
  return async (head) => {
    runs ??= listMainRuns(options.transport, options.repository, "push");
    const matching = (await runs).filter((run) => run.headSha === head);
    const candidates: PushCandidate[] = [];
    for (const run of matching) {
      candidates.push({
        runId: String(run.id),
        attempt: String(run.attempt),
        head,
        record: await recordOf(options.transport, options.repository, run),
      });
    }
    return candidates;
  };
}

/** Run the audit and write `selection-audit.json` and `summary.md` into `options.out`. */
export async function runAudit(options: AuditOptions, replayer?: Replayer): Promise<AuditResult> {
  const problems: string[] = [];
  const evidence = readShardEvidence(options.failuresDir);
  problems.push(...evidence.problems);
  const failures = new Map<string, FailedTest[]>();
  const suspects = new Set<string>();
  const filesByShard = new Map<string, string[]>();
  for (const shard of evidence.shards) {
    if (shard.platform !== options.platform) continue;
    for (const failure of shard.failures) {
      failures.set(failure.file, [...(failures.get(failure.file) ?? []), ...failure.tests]);
      const key = `${shard.platform}/${shard.shard}`;
      filesByShard.set(key, [...(filesByShard.get(key) ?? []), failure.file]);
    }
    for (const suspect of shard.suspects) suspects.add(suspect);
  }
  const files = [...failures.keys()].toSorted(compareCodeUnits);
  const verdicts: PairVerdict[] = [];
  const native = options.nativePlatform ?? hostPlatform();
  let unsupported: string | null = null;
  if (native !== options.platform)
    unsupported = `replaying ${options.platform} failures needs a native ${options.platform} runner`;
  else if (options.runner !== undefined && options.runner.actual !== options.runner.expected) {
    unsupported = `unsupported context: Bun ${options.runner.actual}, CI uses ${options.runner.expected}`;
  }
  const isAncestor = isAncestorIn(options.repo);
  const good = await discoverGood(options, isAncestor);
  let chain: Chain | null = null;
  const own = replayer ?? new Replayer({ ...options.replay, repo: options.repo });
  try {
    for (const [index, file] of files.entries()) {
      if (index >= MAX_PAIRS) {
        verdicts.push({
          platform: options.platform,
          file,
          verdict: "unattributed",
          reason: `more than ${MAX_PAIRS} failed files`,
        });
        continue;
      }
      if (unsupported !== null) {
        verdicts.push({
          platform: options.platform,
          file,
          verdict: "unattributed",
          reason: unsupported,
        });
        continue;
      }
      verdicts.push(
        await attributePair({
          platform: options.platform,
          file,
          failure: failures.get(file)!,
          head: options.head,
          good: good.revision,
          chain: async () => {
            if (good.revision === null) return { problem: good.reason ?? "no good baseline" };
            chain ??= await buildChain(
              pushLookup(options),
              options.head,
              good.revision,
              isAncestor,
            );
            return chain;
          },
          replay: (revision, path) => own.run(revision, path),
        }),
      );
    }
  } finally {
    if (replayer === undefined) own.close();
  }
  for (const suspect of [...suspects].toSorted(compareCodeUnits)) {
    if (failures.has(suspect)) continue;
    verdicts.push({
      platform: options.platform,
      file: suspect,
      verdict: "unattributed",
      reason: "a suspect only: it was in flight when the run stopped",
    });
  }
  const jobs: JobVerdict[] = options.jobs.map((job) => {
    const shard = jobPlatform(job);
    const jobFiles =
      shard === null
        ? []
        : shard.shard === 0
          ? [...filesByShard.entries()]
              .filter(([key]) => key.startsWith(`${shard.platform}/`))
              .flatMap(([, list]) => list)
          : (filesByShard.get(`${shard.platform}/${shard.shard}`) ?? []);
    if (shard !== null && shard.platform === options.platform && jobFiles.length > 0) {
      return { job, files: [...new Set(jobFiles)].toSorted(compareCodeUnits), verdict: "replayed" };
    }
    return {
      job,
      files: [],
      verdict: "unattributed",
      reason:
        shard === null
          ? "no file-level replay for this job"
          : shard.platform !== options.platform
            ? `audited on ${shard.platform}`
            : "no identified failed file in this job",
    };
  });
  const result: AuditResult = {
    schema: AUDIT_SCHEMA,
    kind: "audit",
    repository: options.repository,
    runId: options.runId,
    head: options.head,
    platform: options.platform,
    good,
    chain: summarizeChain(chain as Chain | null),
    verdicts,
    jobs,
    installs: Object.fromEntries(own.installs),
    problems,
  };
  writeOutputs(options.out, result);
  return result;
}

function summarizeChain(chain: Chain | null): AuditResult["chain"] {
  if (chain === null) return null;
  return "problem" in chain ? { problem: chain.problem } : { ranges: chain.ranges.length };
}

function writeOutputs(out: string, result: AuditResult): void {
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "selection-audit.json"), `${JSON.stringify(result, null, 2)}\n`);
  const lines = [
    `# Test selection audit (${result.platform})`,
    "",
    `Head ${result.head}, baseline ${result.good.revision ?? `none (${result.good.reason ?? "unknown"})`}.`,
    "",
    "| File | Verdict | Push range | Reason |",
    "| --- | --- | --- | --- |",
    ...result.verdicts.map(
      (v) =>
        `| ${v.file} | ${v.verdict} | ${v.push === undefined ? "" : `${v.push.base}..${v.push.head}`} | ${v.reason ?? ""} |`,
    ),
    "",
    "| Failed job | Verdict | Reason |",
    "| --- | --- | --- |",
    ...result.jobs.map((j) => `| ${j.job} | ${j.verdict} | ${j.reason ?? j.files.join(", ")} |`),
    "",
  ];
  writeFileSync(join(out, "summary.md"), lines.join("\n"));
}
