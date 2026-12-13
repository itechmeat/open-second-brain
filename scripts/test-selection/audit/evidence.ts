/**
 * Execution evidence: what each test shard actually ran, and the record
 * that binds one CI attempt's plan to what its runners observed.
 *
 * Evidence is never inferred. A selected file counts as executed only when
 * a runner report names it; a failure counts only when a readable report
 * shows it. A missing report, a watchdog stop or an ambiguous path leaves
 * the evidence incomplete and turns in-flight files into suspects, which
 * prove nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  compareCodeUnits,
  envelopeErrors,
  parsePlan,
  type Plan,
  PLATFORM_SLICES,
  type Platform,
} from "../plan.ts";
import { type FailedTest, readReport } from "./junit.ts";

export const EVIDENCE_SCHEMA = 1;

/** The artifact name a run's record is uploaded under, alone or followed by `-<attempt>`. */
export const RECORD_ARTIFACT = "test-selection-evidence";
export const RECORD_ARTIFACT_PREFIX = `${RECORD_ARTIFACT}-`;

/** The variable naming the in-flight record directory (`tests/helpers/inflight-recorder.ts`). */
export const INFLIGHT_DIR_ENV = "O2B_TEST_INFLIGHT_DIR";

/** The exit code `.github/scripts/test-watchdog.sh` gives a stopped run. */
export const WATCHDOG_EXIT = 124;

/** The exit code recorded when the runner's status was not captured. */
export const UNKNOWN_EXIT = -1;

export interface FileFailure {
  readonly file: string;
  readonly tests: ReadonlyArray<FailedTest>;
}

export interface ShardEvidence {
  readonly schema: number;
  readonly kind: "shard";
  readonly platform: Platform;
  readonly shard: number;
  readonly mode: string;
  readonly exitCode: number;
  readonly complete: boolean;
  readonly problems: ReadonlyArray<string>;
  readonly reports: number;
  readonly observed: ReadonlyArray<{ readonly file: string; readonly count: number }>;
  readonly failures: ReadonlyArray<FileFailure>;
  readonly suspects: ReadonlyArray<string>;
}

export interface ShardInput {
  readonly platform: Platform;
  readonly shard: number;
  readonly mode: string;
  readonly junitDir: string;
  readonly exitCode: number;
  /** Observed files listed by the runner, one per line; read from the reports when absent. */
  readonly observedFile?: string;
  /** The directory of in-flight records (`tests/helpers/inflight-recorder.ts`). */
  readonly inflightDir?: string;
}

const sorted = (values: Iterable<string>): string[] => [...values].toSorted(compareCodeUnits);

/** A repository-relative path with forward slashes, or `null` when it is ambiguous. */
export function cleanPath(raw: string): string | null {
  const path = raw.trim().replaceAll("\\", "/").replace(/^\.\//, "");
  if (path === "" || path.startsWith("/") || /^[A-Za-z]:/.test(path)) return null;
  if (path.split("/").some((part) => part === ".." || part === "." || part === "")) return null;
  return path;
}

/** Files the in-flight records name as loading or running; never a proof of anything. */
export function inflightSuspects(dir: string | undefined): string[] {
  if (dir === undefined || dir === "" || !existsSync(dir)) return [];
  const suspects = new Set<string>();
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".txt")) continue;
    let line: string;
    try {
      line = readFileSync(join(dir, name), "utf8").trim();
    } catch {
      continue;
    }
    const match = /^(?:loading|running) (.+?)(?: test #\d+)? \([^)]*\)$/.exec(line);
    if (match === null) continue;
    const path = cleanPath(match[1]!);
    if (path !== null) suspects.add(path);
  }
  return sorted(suspects);
}

/** The evidence of one shard from its per-invocation reports and its exit code. */
export function shardEvidence(input: ShardInput): ShardEvidence {
  const problems: string[] = [];
  const counts = new Map<string, number>();
  const failures = new Map<string, FailedTest[]>();
  let reports = 0;
  const names = existsSync(input.junitDir)
    ? readdirSync(input.junitDir)
        .filter((name) => name.endsWith(".xml"))
        .toSorted(compareCodeUnits)
    : [];
  for (const name of names) {
    const reading = readReport(readFileSync(join(input.junitDir, name), "utf8"));
    if (!reading.ok) {
      problems.push(`${name}: ${reading.problem}`);
      continue;
    }
    reports += 1;
    for (const outcome of reading.files) {
      const file = cleanPath(outcome.file);
      if (file === null) {
        problems.push(`${name}: ambiguous path ${JSON.stringify(outcome.file)}`);
        continue;
      }
      if (input.observedFile === undefined) counts.set(file, (counts.get(file) ?? 0) + 1);
      if (outcome.failed.length > 0)
        failures.set(file, [...(failures.get(file) ?? []), ...outcome.failed]);
    }
  }
  if (input.observedFile !== undefined) {
    if (existsSync(input.observedFile)) {
      for (const line of readFileSync(input.observedFile, "utf8").split(/\r?\n/)) {
        if (line.trim() === "") continue;
        const file = cleanPath(line);
        if (file === null) problems.push(`ambiguous observed path ${JSON.stringify(line)}`);
        else counts.set(file, (counts.get(file) ?? 0) + 1);
      }
    } else {
      problems.push("the observed list is missing");
    }
  }
  if (reports === 0) problems.push("no readable runner report");
  for (const [file, count] of counts)
    if (count > 1) problems.push(`${file} was observed ${count} times`);
  if (input.exitCode === WATCHDOG_EXIT) problems.push("the watchdog stopped the run");
  if (input.exitCode === UNKNOWN_EXIT) problems.push("the runner exit status is unknown");
  if (input.exitCode !== 0 && failures.size === 0) {
    problems.push(`exit ${input.exitCode} without a reported test failure`);
  }
  if (input.exitCode === 0 && failures.size > 0) problems.push("exit 0 with reported failures");
  const suspicious = problems.length > 0;
  return {
    schema: EVIDENCE_SCHEMA,
    kind: "shard",
    platform: input.platform,
    shard: input.shard,
    mode: input.mode,
    exitCode: input.exitCode,
    complete: problems.length === 0,
    problems,
    reports,
    observed: sorted(counts.keys()).map((file) => ({ file, count: counts.get(file)! })),
    failures: sorted(failures.keys()).map((file) => ({ file, tests: failures.get(file)! })),
    suspects: suspicious ? inflightSuspects(input.inflightDir) : [],
  };
}

/** What one platform executed in one attempt. */
export interface PlatformExecution {
  /** Every expected shard reported and every report was complete. */
  readonly runnerComplete: boolean;
  /** The observed files equal the assignment exactly, each once. */
  readonly coverageComplete: boolean;
  readonly problems: ReadonlyArray<string>;
  readonly shards: ReadonlyArray<{
    readonly shard: number;
    readonly mode: string;
    readonly complete: boolean;
    readonly exitCode: number;
  }>;
  readonly observed: ReadonlyArray<string>;
  readonly failed: ReadonlyArray<FileFailure>;
  readonly suspects: ReadonlyArray<string>;
}

export type EffectiveMode = "none" | "affected" | "full" | "recovery";

export interface ExecutionRecord {
  readonly schema: number;
  readonly kind: "record";
  readonly status: "recorded" | "unavailable";
  readonly reason?: string;
  readonly repository: string;
  readonly workflow: string;
  readonly event: string;
  readonly runId: string;
  readonly attempt: string;
  readonly base: string | null;
  readonly head: string;
  readonly selector: number | null;
  readonly original: { readonly mode: string; readonly reasons: ReadonlyArray<string> } | null;
  readonly planVerified: boolean;
  readonly planProblems: ReadonlyArray<string>;
  readonly effective: { readonly mode: EffectiveMode; readonly reasons: ReadonlyArray<string> };
  /** The files the effective decision assigned; `null` when the assignment is not known. */
  readonly selected: ReadonlyArray<string> | null;
  readonly platforms: Readonly<Record<Platform, PlatformExecution>>;
  readonly auxiliary: Readonly<Record<string, string>>;
}

export interface RecordIdentity {
  readonly repository: string;
  readonly workflow: string;
  readonly event: string;
  readonly runId: string;
  readonly attempt: string;
  readonly head: string;
}

export interface RecordInput {
  readonly identity: RecordIdentity;
  readonly planBytes: string | null;
  readonly envelopeBytes: string | null;
  readonly shards: ReadonlyArray<ShardEvidence>;
  /** `needs` results by job id: a result string or `{ result }`. */
  readonly results: Readonly<Record<string, unknown>>;
  /** The base of the tested range as the event gave it (a push's `before`), when known. */
  readonly base?: string;
}

const RECOVERY_PREFIX = "recover-";

function resultOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { result?: unknown }).result === "string"
  ) {
    return (value as { result: string }).result;
  }
  return "unknown";
}

function isShardEvidence(value: unknown): value is ShardEvidence {
  if (typeof value !== "object" || value === null) return false;
  const shard = value as Partial<ShardEvidence>;
  return (
    shard.kind === "shard" &&
    shard.schema === EVIDENCE_SCHEMA &&
    (shard.platform === "linux" || shard.platform === "windows") &&
    typeof shard.shard === "number" &&
    Array.isArray(shard.observed) &&
    Array.isArray(shard.failures)
  );
}

/** Every shard evidence file below `dir`, in path order; unreadable files are problems. */
export function readShardEvidence(dir: string): { shards: ShardEvidence[]; problems: string[] } {
  const shards: ShardEvidence[] = [];
  const problems: string[] = [];
  if (!existsSync(dir)) return { shards, problems: [`no evidence directory ${dir}`] };
  const walk = (at: string): void => {
    for (const name of readdirSync(at).toSorted(compareCodeUnits)) {
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith(".json")) {
        try {
          const value: unknown = JSON.parse(readFileSync(path, "utf8"));
          if (isShardEvidence(value)) shards.push(value);
        } catch (error) {
          problems.push(`${name}: ${(error as Error).message}`);
        }
      }
    }
  };
  walk(dir);
  return { shards, problems };
}

function platformExecution(
  platform: Platform,
  shards: ReadonlyArray<ShardEvidence>,
  expectedShards: number,
  assigned: ReadonlyArray<string> | null,
): PlatformExecution {
  const problems: string[] = [];
  const byShard = new Map<number, ShardEvidence[]>();
  for (const shard of shards)
    byShard.set(shard.shard, [...(byShard.get(shard.shard) ?? []), shard]);
  for (let id = 1; id <= expectedShards; id += 1) {
    const found = byShard.get(id) ?? [];
    if (found.length === 0) problems.push(`${platform} shard ${id} left no evidence`);
    if (found.length > 1)
      problems.push(`${platform} shard ${id} left ${found.length} evidence files`);
  }
  for (const id of byShard.keys()) {
    if (id < 1 || id > expectedShards) problems.push(`${platform} shard ${id} was not expected`);
  }
  for (const shard of shards) {
    for (const problem of shard.problems)
      problems.push(`${platform} shard ${shard.shard}: ${problem}`);
  }
  const runnerComplete = problems.length === 0 && shards.every((shard) => shard.complete);
  const counts = new Map<string, number>();
  for (const shard of shards) {
    for (const entry of shard.observed)
      counts.set(entry.file, (counts.get(entry.file) ?? 0) + entry.count);
  }
  const coverageProblems: string[] = [];
  for (const [file, count] of counts)
    if (count > 1) coverageProblems.push(`${file} ran ${count} times`);
  if (assigned === null) {
    coverageProblems.push(`the ${platform} assignment is not known`);
  } else {
    const wanted = new Set(assigned);
    for (const file of wanted) if (!counts.has(file)) coverageProblems.push(`${file} did not run`);
    for (const file of counts.keys())
      if (!wanted.has(file)) coverageProblems.push(`${file} was not assigned`);
  }
  const failed = new Map<string, FailedTest[]>();
  const suspects = new Set<string>();
  for (const shard of shards) {
    for (const failure of shard.failures)
      failed.set(failure.file, [...(failed.get(failure.file) ?? []), ...failure.tests]);
    for (const suspect of shard.suspects) suspects.add(suspect);
  }
  return {
    runnerComplete,
    coverageComplete: runnerComplete && coverageProblems.length === 0,
    problems: [...problems, ...coverageProblems],
    shards: shards
      .map((shard) => ({
        shard: shard.shard,
        mode: shard.mode,
        complete: shard.complete,
        exitCode: shard.exitCode,
      }))
      .toSorted((a, b) => a.shard - b.shard),
    observed: sorted(counts.keys()),
    failed: sorted(failed.keys()).map((file) => ({ file, tests: failed.get(file)! })),
    suspects: sorted(suspects),
  };
}

const EMPTY_EXECUTION: PlatformExecution = {
  runnerComplete: true,
  coverageComplete: true,
  problems: [],
  shards: [],
  observed: [],
  failed: [],
  suspects: [],
};

/**
 * The record of one attempt. A verified none records an explicit empty
 * execution; any other case records only what the runners reported.
 */
export function buildRecord(input: RecordInput): ExecutionRecord {
  const { identity } = input;
  const planProblems: string[] = [];
  let plan: Plan | null = null;
  if (input.planBytes === null) {
    planProblems.push("no plan was available");
  } else {
    try {
      plan = parsePlan(input.planBytes);
    } catch (error) {
      planProblems.push((error as Error).message);
    }
  }
  if (plan !== null) {
    if (input.envelopeBytes === null) {
      planProblems.push("no envelope binds the plan");
    } else {
      try {
        planProblems.push(
          ...envelopeErrors(JSON.parse(input.envelopeBytes), input.planBytes!, {
            repository: identity.repository,
            event: identity.event,
            runId: identity.runId,
            attempt: identity.attempt,
            head: identity.head,
          }),
        );
      } catch (error) {
        planProblems.push(`unreadable envelope: ${(error as Error).message}`);
      }
    }
    if (plan.range.head !== identity.head) planProblems.push("the plan names another head");
  }
  const planVerified = plan !== null && planProblems.length === 0;
  const results: Record<string, string> = {};
  for (const [job, value] of Object.entries(input.results)) results[job] = resultOf(value);
  const recovered = Object.entries(results).some(
    ([job, result]) =>
      job.startsWith(RECOVERY_PREFIX) && (result === "success" || result === "failure"),
  );
  let mode: EffectiveMode;
  const reasons: string[] = [];
  if (recovered) {
    mode = "recovery";
    reasons.push("a recovery pass ran");
  } else if (planVerified) {
    mode = plan!.mode;
    reasons.push(...plan!.reasons.map((reason) => reason.code));
  } else {
    mode = "full";
    reasons.push("fallback: the plan was not verified");
  }
  const primary = input.shards.filter((shard) =>
    recovered ? shard.mode === "recovery" : shard.mode !== "recovery",
  );
  // The assignment the runners were held to: the verified plan's selection,
  // or nothing known for a fallback or a recovery pass over the whole suite.
  const selected: ReadonlyArray<string> | null =
    mode === "none" ? [] : planVerified && mode !== "recovery" ? plan!.selected : null;
  const platforms = {} as Record<Platform, PlatformExecution>;
  for (const platform of ["linux", "windows"] as const) {
    if (mode === "none") {
      platforms[platform] = EMPTY_EXECUTION;
      continue;
    }
    const expected =
      mode === "affected" ? (plan!.slices?.[platform].length ?? 0) : PLATFORM_SLICES[platform];
    platforms[platform] = platformExecution(
      platform,
      primary.filter((shard) => shard.platform === platform),
      expected,
      selected,
    );
  }
  return {
    schema: EVIDENCE_SCHEMA,
    kind: "record",
    status: "recorded",
    ...identity,
    base: input.base ?? (planVerified && "base" in plan!.range ? plan!.range.base : null),
    selector: plan?.selector ?? null,
    original:
      plan === null
        ? null
        : { mode: plan.mode, reasons: plan.reasons.map((reason) => reason.code) },
    planVerified,
    planProblems,
    effective: { mode, reasons },
    selected,
    platforms,
    auxiliary: results,
  };
}

/** The record written when the evidence itself could not be collected. */
export function unavailableRecord(identity: RecordIdentity, reason: string): ExecutionRecord {
  const unknown: PlatformExecution = {
    ...EMPTY_EXECUTION,
    runnerComplete: false,
    coverageComplete: false,
    problems: [reason],
  };
  return {
    schema: EVIDENCE_SCHEMA,
    kind: "record",
    status: "unavailable",
    reason,
    ...identity,
    base: null,
    selector: null,
    original: null,
    planVerified: false,
    planProblems: [reason],
    effective: { mode: "full", reasons: ["the evidence is unavailable"] },
    selected: null,
    platforms: { linux: unknown, windows: unknown },
    auxiliary: {},
  };
}

/** Whether `value` is a record this program wrote. */
export function isExecutionRecord(value: unknown): value is ExecutionRecord {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Partial<ExecutionRecord>;
  return (
    record.kind === "record" &&
    record.schema === EVIDENCE_SCHEMA &&
    typeof record.head === "string" &&
    typeof record.platforms === "object" &&
    record.platforms !== null
  );
}

/** How a selected execution compares with a complete one of the same revision. */
export interface Agreement {
  /** Every failure of the complete run among the selected files failed in the selected run, and no other. */
  readonly agree: boolean;
  /** Files that failed in the complete run but were not selected. */
  readonly omitted: ReadonlyArray<string>;
  /** Selected files whose outcome differs between the two runs. */
  readonly disagreements: ReadonlyArray<string>;
}

/**
 * Compare a selected run with a complete run on the same revision. Both
 * must be complete runner evidence; otherwise nothing is concluded.
 */
export function executionAgreement(
  selected: ShardEvidence,
  complete: ShardEvidence,
  selection: ReadonlyArray<string>,
): Agreement {
  if (!selected.complete || !complete.complete) {
    throw new Error("an incomplete execution cannot be compared");
  }
  const chosen = new Set(selection);
  const failedIn = (evidence: ShardEvidence): Set<string> =>
    new Set(evidence.failures.map((entry) => entry.file));
  const selectedFailed = failedIn(selected);
  const completeFailed = failedIn(complete);
  const observed = new Set(selected.observed.map((entry) => entry.file));
  const disagreements = sorted(
    [...chosen].filter(
      (file) => !observed.has(file) || selectedFailed.has(file) !== completeFailed.has(file),
    ),
  );
  const omitted = sorted([...completeFailed].filter((file) => !chosen.has(file)));
  return { agree: disagreements.length === 0, omitted, disagreements };
}
