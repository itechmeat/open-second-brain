/**
 * Attribution of one reproducible daily failure to one main push.
 *
 * The audit replays only the failed file on its own platform: it must pass
 * at the good baseline and fail the same way at the daily head. It then
 * bisects the actual push ranges between them, reusing the conclusive
 * file results each push recorded and replaying a push head only where
 * that push's record proves the file was not executed there. The verdict
 * comes from the transition push's recorded evidence, never from running
 * any selector again. Anything missing, inconsistent or over budget is
 * `unattributed` with its reason.
 */

import type { Platform } from "../plan.ts";
import type { ExecutionRecord } from "./evidence.ts";
import type { FailedTest } from "./junit.ts";
import type { Outcome } from "./replay.ts";

export type Verdict =
  | "missed"
  | "selected"
  | "execution-gap"
  | "document-exemption"
  | "unattributed";

export interface PushRange {
  readonly runId: string;
  readonly attempt: string;
  readonly base: string;
  readonly head: string;
  readonly record: ExecutionRecord;
}

export interface PairVerdict {
  readonly platform: Platform;
  readonly file: string;
  readonly verdict: Verdict;
  readonly reason?: string;
  readonly push?: {
    readonly runId: string;
    readonly attempt: string;
    readonly base: string;
    readonly head: string;
  };
}

/** The most push ranges a chain from the baseline to the head may span. */
export const MAX_PUSH_RANGES = 30;
/** The most failed platform and path pairs one audit replays. */
export const MAX_PAIRS = 10;

/** A main push run's latest attempt and the record it uploaded, if any. */
export interface PushCandidate {
  readonly runId: string;
  readonly attempt: string;
  readonly head: string;
  readonly record: ExecutionRecord | null;
}

export type Chain = { readonly ranges: ReadonlyArray<PushRange> } | { readonly problem: string };

/**
 * The continuous chain of push ranges from `good` to `head`, oldest first.
 * Each range's base is the previous range's head, and each base is an
 * ancestor of its head and a descendant of `good`.
 */
export async function buildChain(
  lookup: (head: string) => Promise<ReadonlyArray<PushCandidate>>,
  head: string,
  good: string,
  isAncestor: (ancestor: string, descendant: string) => Promise<boolean>,
): Promise<Chain> {
  const ranges: PushRange[] = [];
  let current = head;
  while (current !== good) {
    if (ranges.length === MAX_PUSH_RANGES) {
      return { problem: `the history spans more than ${MAX_PUSH_RANGES} push ranges` };
    }
    let found: ReadonlyArray<PushCandidate>;
    try {
      found = await lookup(current);
    } catch (error) {
      return { problem: `the push history is unreadable: ${(error as Error).message}` };
    }
    if (found.length === 0) return { problem: `no main push run tested ${current}` };
    if (found.length > 1) return { problem: `${found.length} main push runs tested ${current}` };
    const { record } = found[0]!;
    if (record === null || record.status !== "recorded") {
      return { problem: `the push run that tested ${current} left no execution record` };
    }
    if (record.base === null) return { problem: `the record of ${current} names no base` };
    if (!(await isAncestor(record.base, current)) || !(await isAncestor(good, record.base))) {
      return {
        problem: `the push range ending at ${current} does not continue the history from ${good}`,
      };
    }
    ranges.unshift({
      runId: found[0]!.runId,
      attempt: found[0]!.attempt,
      base: record.base,
      head: current,
      record,
    });
    current = record.base;
  }
  return { ranges };
}

/** Whether two failures share a test identity and a failure kind. */
export function sameFailure(a: ReadonlyArray<FailedTest>, b: ReadonlyArray<FailedTest>): boolean {
  return a.some((one) => b.some((other) => one.id === other.id && one.kind === other.kind));
}

export type Historical =
  | { readonly kind: "pass" }
  | { readonly kind: "fail" }
  | { readonly kind: "different" }
  | { readonly kind: "omitted"; readonly why: "none" | "unselected" | "nonexecution" }
  | { readonly kind: "unknown"; readonly reason: string };

/** What one push's record proves about `file` on `platform`. */
export function historical(
  record: ExecutionRecord,
  platform: Platform,
  file: string,
  failure: ReadonlyArray<FailedTest>,
): Historical {
  if (record.status !== "recorded") return { kind: "unknown", reason: "the record is unavailable" };
  if (record.effective.mode === "none") {
    return record.planVerified
      ? { kind: "omitted", why: "none" }
      : { kind: "unknown", reason: "an unverified none proves nothing" };
  }
  const execution = record.platforms[platform];
  if (execution === undefined) return { kind: "unknown", reason: `no ${platform} evidence` };
  if (execution.observed.includes(file)) {
    if (!execution.runnerComplete)
      return { kind: "unknown", reason: "the runner evidence is incomplete" };
    const failed = execution.failed.find((entry) => entry.file === file);
    if (failed === undefined) return { kind: "pass" };
    return sameFailure(failed.tests, failure) ? { kind: "fail" } : { kind: "different" };
  }
  const selected = record.selected;
  if (selected !== null && !selected.includes(file)) {
    return record.effective.mode === "affected" && execution.coverageComplete
      ? { kind: "omitted", why: "unselected" }
      : { kind: "unknown", reason: "the omission is not proven by complete coverage" };
  }
  if (selected !== null && execution.runnerComplete)
    return { kind: "omitted", why: "nonexecution" };
  return { kind: "unknown", reason: "the record proves neither execution nor omission" };
}

/** Replays one file at one revision; the audit's {@link Replayer} in production. */
export type Replay = (revision: string, file: string) => Promise<Outcome>;

function unattributed(
  platform: Platform,
  file: string,
  reason: string,
  push?: PushRange,
): PairVerdict {
  return {
    platform,
    file,
    verdict: "unattributed",
    reason,
    ...(push === undefined ? {} : { push: pushOf(push) }),
  };
}

function pushOf(range: PushRange): NonNullable<PairVerdict["push"]> {
  return { runId: range.runId, attempt: range.attempt, base: range.base, head: range.head };
}

function outcomeReason(outcome: Outcome, where: string): string {
  if (outcome.kind === "inconclusive" || outcome.kind === "exhausted")
    return `${where}: ${outcome.reason}`;
  if (outcome.kind === "absent") return `${where}: the file is absent`;
  return `${where}: unexpected ${outcome.kind}`;
}

export interface PairInput {
  readonly platform: Platform;
  readonly file: string;
  /** The failed tests the daily run reported for the file. */
  readonly failure: ReadonlyArray<FailedTest>;
  readonly head: string;
  readonly good: string | null;
  /** The push chain from the baseline to the head, read only once a replay needs it. */
  readonly chain: () => Promise<Chain>;
  readonly replay: Replay;
}

/** The verdict of one failed file on one platform. */
export async function attributePair(input: PairInput): Promise<PairVerdict> {
  const { platform, file, failure, head, good, chain, replay } = input;
  if (good === null) return unattributed(platform, file, "no good baseline");
  if (good === head) return unattributed(platform, file, "the baseline equals the head");
  const atGood = await replay(good, file);
  if (atGood.kind === "absent")
    return unattributed(platform, file, "the file is absent at the baseline");
  if (atGood.kind === "fail") return unattributed(platform, file, "the file fails at the baseline");
  if (atGood.kind !== "pass")
    return unattributed(platform, file, outcomeReason(atGood, "baseline"));
  const atHead = await replay(head, file);
  if (atHead.kind === "pass")
    return unattributed(platform, file, "the failure did not reproduce at the head");
  if (atHead.kind !== "fail") return unattributed(platform, file, outcomeReason(atHead, "head"));
  if (!sameFailure(atHead.failed, failure)) {
    return unattributed(platform, file, "the head replay failed differently from the daily run");
  }
  const history = await chain();
  if ("problem" in history) return unattributed(platform, file, history.problem);
  const ranges = history.ranges;
  // Revision k is the head of range k - 1; revision 0 is the baseline.
  const outcomeAt = async (k: number): Promise<"pass" | "fail" | { reason: string }> => {
    const range = ranges[k - 1]!;
    const known = historical(range.record, platform, file, failure);
    if (known.kind === "pass" || known.kind === "fail") return known.kind;
    if (known.kind === "different") return { reason: `a different failure at ${range.head}` };
    if (known.kind === "unknown") return { reason: `push ${range.head}: ${known.reason}` };
    const replayed = await replay(range.head, file);
    if (replayed.kind === "pass") return "pass";
    if (replayed.kind === "fail") {
      return sameFailure(replayed.failed, failure)
        ? "fail"
        : { reason: `a different failure at ${range.head}` };
    }
    return { reason: outcomeReason(replayed, `push ${range.head}`) };
  };
  let lo = 0;
  let hi = ranges.length;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    const outcome = await outcomeAt(mid);
    if (typeof outcome === "object") return unattributed(platform, file, outcome.reason);
    if (outcome === "pass") lo = mid;
    else hi = mid;
  }
  const push = ranges[hi - 1]!;
  const known = historical(push.record, platform, file, failure);
  const decided = (verdict: Verdict): PairVerdict => ({
    platform,
    file,
    verdict,
    push: pushOf(push),
  });
  switch (known.kind) {
    case "fail":
      return decided("selected");
    case "omitted":
      if (known.why === "none") return decided("document-exemption");
      if (known.why === "unselected") return decided("missed");
      return decided("execution-gap");
    case "pass":
      return unattributed(platform, file, "a historical pass is contradicted by the replay", push);
    case "different":
      return unattributed(platform, file, "the push recorded a different failure", push);
    default:
      return unattributed(platform, file, `push ${push.head}: ${known.reason}`, push);
  }
}
