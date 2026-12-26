/**
 * `dream` — the only mutating batch operation in the Brain layer.
 *
 * `dream` reads the current Brain state and decides which transitions
 * to apply. It is deterministic given the inputs and the configured
 * time (the `--now` parameter). The algorithm is anchored in design
 * doc §7.3 and the per-rule clarifications in §7.4.
 *
 * This module is the ORCHESTRATOR: it sequences the stages and owns the
 * decisions that only make sense with the whole run in view — the run id,
 * the `changed` gate, the snapshot, the workrun lifecycle and the
 * safeguard checkpoints. Each stage's mechanics live in its own module:
 *
 *   - `dream-scan.ts`         read the `Brain/` tree into memory
 *   - `dream-plan-topics.ts`  what a cluster of signals on a topic means
 *   - `dream-refresh.ts`      counters, confidence, unconfirmed → confirmed
 *   - `dream-plan-retires.ts` when a preference has outlived its usefulness
 *   - `reconcile-outcomes.ts` domain classification of contradictions
 *   - `dream-apply.ts`        the plan turned into disk state, in order
 *   - `dream-report.ts`       the run's audit trail in `Brain/log/`
 *   - `dream-summary.ts`      the {@link DreamRunSummary} the caller sees
 *   - `dream-outcome.ts`      the `changed` gate, warnings, retire siblings
 *   - `dream-rollup.ts`       the rollup-ladder plan and its link manifest
 *   - `topics/dream-topic-step.ts` and `view/dream-view-step.ts` hand their steps to the pass
 *
 * Outputs (high level):
 *
 *   - Pre-run snapshot under `Brain/.snapshots/<run_id>.tar.zst`,
 *     created BEFORE any state-changing write so a crash mid-run can
 *     be rolled back atomically.
 *   - New / updated files in `Brain/preferences/`.
 *   - Moves into `Brain/retired/`.
 *   - Moves from `Brain/inbox/` into `Brain/inbox/processed/`.
 *   - Moves from `Brain/inbox/` into `Brain/inbox/archived/` for signals
 *     that left the contradiction window unconsumed (`signal-archive.ts`).
 *   - One appended event in `Brain/log/<today>.md` summarising the
 *     run — **only** if any state actually changed. Idempotent reruns
 *     touch nothing.
 *
 * Invariants:
 *
 *   - Same-sign signals on an active preference are noted (moved to
 *     `processed/`, log event `noted-redundant`) but do NOT create a
 *     second preference and do NOT increment `applied_count`.
 *   - Opposite-sign signals against an active preference accumulate
 *     toward a rebuttal. Hitting `candidate_threshold` retires the
 *     active preference (reason `rebutted`) UNLESS it is pinned, in
 *     which case the rebut attempt is logged as a `retain-pinned`
 *     event and the preference stays.
 *   - Corrupted frontmatter on a single file produces a
 *     `skip-corrupted-frontmatter` log event and is skipped. The run
 *     continues for the rest of the tree.
 *   - dryRun mode returns the planned summary but performs no writes.
 */

import { vaultRelativeOf } from "../brain/no-vault.ts";
import { withLogReadPass } from "../audit/log-days.ts";
import {
  compactRunStampAt,
  isoDateAt,
  MissingOperationError,
  withConfigFile,
} from "../paths/index.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";

import {
  runHealEnrichmentSafely,
  applyDreamPlan,
  CLOSED_RULE_CODE,
  closedRules,
  gatedRetireSlugs,
  plannedSignalArchiveIds,
  plannedSignalMoveIds,
  type DreamApplyResult,
} from "./dream-apply.ts";
import { planAutoRetires } from "./dream-plan-retires.ts";
import { planTopics, topicKeyContentionWarnings } from "./dream-plan-topics.ts";
import type { PlanState, ScanResult } from "./dream-plan.ts";
import { readCrossTopicLedger } from "./replay/window-ledgers.ts";
import { planCrossTopicRules, resolveCrossTopicConfig } from "./dream-plan-cross-topic.ts";
import { planRefresh, scanApplyEvidence } from "./dream-refresh.ts";
import { writeDreamLog } from "./dream-report.ts";
import { assertDreamOwner, requireDreamPlace, underDreamPassLock } from "./owner/gate.ts";
import { dreamOwnerGateOptions, withOwnerTag, type DreamOwnerTag } from "./owner/pass-record.ts";
import { scanBrain } from "./dream-scan.ts";
import { buildChangedSummary, buildNoOpSummary } from "./dream-summary.ts";
import {
  requireDreamHost,
  requireDreamOperations,
  type DreamHost,
  type DreamOperations,
  type DreamOptions,
  type DreamPassStages,
  type DreamRunSummary,
} from "./dream-types.ts";
import type { DreamWarning } from "../brain/types.ts";
import { openWorkrun, WORKRUN_PHASE, workrunPath, type WorkrunHandle } from "./dream-workrun.ts";
import { buildIntentReview } from "../brain/intent-review.ts";
import { createWindowContext, readWindowEvidence } from "./replay/window.ts";
import { replayWindows, type WindowLedgers } from "./replay/loop.ts";
import { openReplayPass } from "./replay/pass.ts";
import type { FrozenWindow } from "./replay/plan.ts";
import { emptyPlan } from "./dream-plan.ts";
import type { BrainConfig } from "../brain/types.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { readStoreEntities } from "../store/read/store-entities.ts";
import { logShardWikilink } from "../brain/log.ts";
import { OPERATION } from "../brain/policy/index.ts";
import {
  progressCounter,
  PROGRESS_REASON,
  progressReasonForError,
  type ProgressCounter,
} from "../answers/progress.ts";
import { brainDirsForWrite, collisionCandidateName } from "../brain/paths.ts";
import { isStoreOnly } from "../store/store-only.ts";
import { buildReconcileOutcomes } from "./reconcile-outcomes.ts";
import { buildRollupPlan, memoizedLinkCandidates } from "./dream-rollup.ts";
import { collectWarnings, hasStateChange, withRetireSiblings } from "./dream-outcome.ts";
import { gateSalience } from "./salience-gate.ts";
import { applyAtPassStart, openQueuePass, produceAtPassEnd, withModelWork } from "./queue/pass.ts";
import type { DreamQueuePass } from "./dream-types.ts";
import { withDestructiveSnapshot } from "../snapshots/snapshot-gate.ts";
import { BRAIN_SNAPSHOT_REASON } from "../brain/types.ts";
import { resolveConfiguredStoreRoot } from "../store/store-paths.ts";

// ----- Public surface ------------------------------------------------------

export type {
  DreamGateOverrides,
  DreamGatedRetireEntry,
  DreamOptions,
  DreamRunSummary,
  DreamUncertainEntry,
} from "./dream-types.ts";
export type { DreamWarning } from "../brain/types.ts";
export { shouldGateRetireFromConfirmed } from "./dream-apply.ts";
export { scanBrain } from "./dream-scan.ts";

// ----- Main entry ----------------------------------------------------------

/**
 * Execution stages of one pass, in the order they run.
 *
 * Neither existing vocabulary fits: `DREAM_PHASE` is the REPORTING order
 * of the summary, and `WORKRUN_PHASE` marks the points where a phase's
 * durable output has already landed - both are about what finished, and
 * progress is about what is happening. These five name the spans between
 * the safeguard checkpoints, which is where the wall-clock actually goes.
 *
 * So one operation has two stage vocabularies, and a reader will trip on
 * it, because `log` is a member of both and means different things: here
 * it is the span during which the audit tail is written, and in
 * `DREAM_PHASE` it is the summary section that reports what that span
 * did. If you are reading a progress record, this is the list it draws
 * from; if you are reading `DreamRunSummary.phases`, that is the other
 * one. Merging them would mean either reporting spans the summary does
 * not have or emitting progress for phases that never execute.
 */
const DREAM_STAGE = Object.freeze({
  scan: "scan",
  plan: "plan",
  apply: "apply",
  log: "log",
  finalize: "finalize",
  /**
   * The tail steps that belong to the brain store (`dream-topic-step.ts`, `dream-view-step.ts`):
   * entered only where the store is in use and the pass is no dry run, so
   * a pass on a machine without a store reports the five stages above.
   */
  topics: "topics",
  view: "view",
} as const);

/** Code carried on the summary when the caller's progress sink failed. */
const PROGRESS_SINK_FAULT_CODE = "progress-sink-failed";
const LANE_ID_REPAIR_FAULT_CODE = "lane-id-repair-failed";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Carry a failed progress sink onto the summary the caller already reads.
 * Only the first fault is reported: the sink is detached after it, so a
 * second entry could only describe the same broken stream twice.
 */
function noteProgressFaults(warnings: DreamWarning[], faults: ReadonlyArray<string>): void {
  const first = faults[0];
  if (first === undefined) return;
  warnings.push({
    code: PROGRESS_SINK_FAULT_CODE,
    message: `progress reporting stopped after the sink threw: ${first}`,
  });
}

/** `previewReadable` was passed to a pass that is not a dry run. */
export class DreamPreviewReadableError extends Error {
  constructor() {
    super("dream: previewReadable applies to a dry run only");
    this.name = "DreamPreviewReadableError";
  }
}

/**
 * The scan as a caller who may read only what `admit` passes sees it:
 * every record at a path it rejects is dropped, as if it were absent.
 */
function scanAsAdmitted(
  vault: string | null,
  scan: ScanResult,
  admit: (rel: string) => boolean,
): ScanResult {
  const keep = (path: string): boolean => admit(vaultRelativeOf(path, vault));
  return {
    ...scan,
    signals: scan.signals.filter((r) => keep(r.path)),
    preferences: scan.preferences.filter((r) => keep(r.path)),
    retired: scan.retired.filter((r) => keep(r.path)),
    corrupted: scan.corrupted.filter((r) => keep(r.path)),
    tombstonedPreferences: scan.tombstonedPreferences?.filter((r) => keep(r.path)),
  };
}

/**
 * What a live pass takes from its caller, checked before the caller's work
 * ahead of the pass: that work writes questions and answers to the store
 * and may start an agent, so a missing operation is refused before it.
 */
export function requireDreamPass(
  input: Pick<DreamOptions, "operations" | "place"> & { readonly host: DreamHost },
  consumer: string,
): void {
  requireDreamOperations(input.operations, consumer);
  requireDreamPlace(input.place, consumer);
  requireDreamHost(input.host);
}

/**
 * Run one consolidation pass.
 *
 * A thin shell around {@link dreamRun} for one reason: a pass that stops
 * at a checkpoint - because the operator interrupted it, or because the
 * deadline elapsed - must say so on the progress stream before the error
 * leaves. Without this the stream would simply end, and a caller could
 * not tell a cancelled pass from a crashed one from a hung one, which is
 * the whole distinction `SafeguardAbortError` exists to preserve.
 */
export function dream(vault: string | null, opts: DreamOptions, host?: DreamHost): DreamRunSummary {
  requireDreamOperations(opts?.operations, "dream");
  requireDreamPlace(opts.place, "dream");
  // The config the pass was given holds for every read and write below it.
  return withConfigFile(opts.place.configPath, () => ownedDream(vault, opts, host));
}

function ownedDream(
  vault: string | null,
  opts: DreamOptions,
  host: DreamHost | undefined,
): DreamRunSummary {
  const passHost = opts.dryRun === true ? null : requireDreamHost(host);
  // The dream owner gate (dream-owner/gate.ts) comes first, before the
  // tail wrappers and the lane-id repair write: a live pass on a device
  // that is not the owner writes nothing. The owner's live pass holds the
  // device-local pass lock for its whole length and checks the role again
  // once it holds it. A look that finds the lock held leaves its release
  // to the next look; `o2b dream owner --release` refuses after the wait.
  const gate = assertDreamOwner(vault, dreamOwnerGateOptions(opts));
  if (gate.status === "preview")
    return dreamPass(vault, opts, null, null, null, passHost, opts.place.configPath);
  if (gate.status === "unbound") {
    return underDreamPassLock(vault, gate, () =>
      dreamPass(vault, opts, null, null, gate.store, passHost, opts.place.configPath),
    );
  }
  return underDreamPassLock(vault, gate, (current) => {
    // The role as the look under the lock found it, before any write.
    const owner = current!;
    // The dream work queue lives only here: a live pass on the owner's
    // device of a brain served from the store (dream-queue/pass.ts).
    const queue = openQueuePass(
      vault,
      gate.store,
      owner,
      opts,
      requireDreamHost(passHost ?? undefined),
    );
    return withModelWork(
      withOwnerTag(
        dreamPass(vault, opts, owner, queue, gate.store, passHost, opts.place.configPath),
        owner,
        opts.agentName,
      ),
      queue,
    );
  });
}

/** The pass itself, once the owner gate let it through (see {@link dream}). */
function dreamPass(
  vault: string | null,
  opts: DreamOptions,
  owner: DreamOwnerTag | null,
  queue: DreamQueuePass | null,
  store: StoreHandle | null,
  host: DreamHost | null,
  configPath: string,
): DreamRunSummary {
  // A caller's progress sink is an observer, and an observer must not be
  // able to destroy what it observes: a closed pipe or a renderer defect
  // cannot be allowed to abort a pass that is otherwise succeeding. Nor
  // may it vanish - the fault is carried out on the summary the caller
  // already reads, once, and the sink is detached for the rest of the run.
  const progressFaults: string[] = [];
  // What went wrong before the first window: no window's own summary names it.
  const before: DreamWarning[] = [];
  const progress = progressCounter(OPERATION.dream, opts.onProgress, {
    onSinkError: (error) => progressFaults.push(errorMessage(error)),
  });
  // A tail step stopped at the deadline ends the stream there, with its
  // reason; a step after it still runs, unreported, as before.
  let stopped = false;
  try {
    // One read pass for the consolidation: the store-only log is read once
    // and shared by every preference's evidence walk (log-days.ts). It
    // ends before the topic and view steps, which read the store on their
    // own and never the log days: holding the whole log through them only
    // added it to their peak memory.
    const stages: DreamPassStages = {
      topics: {
        start: () => progress.start(DREAM_STAGE.topics),
        done: () => progress.advance(DREAM_STAGE.topics),
        stopped: (error) => {
          stopped = true;
          progress.stop(progressReasonForError(error) ?? PROGRESS_REASON.failed);
        },
      },
      view: {
        start: () => {
          if (!stopped) progress.start(DREAM_STAGE.view);
        },
        done: () => {
          if (!stopped) progress.advance(DREAM_STAGE.view);
        },
        stopped: (error) => {
          if (stopped) return;
          stopped = true;
          progress.stop(progressReasonForError(error) ?? PROGRESS_REASON.failed);
        },
      },
    };
    let summary = afterStep(
      host,
      withLogReadPass(() =>
        dreamRun(
          vault,
          opts,
          progress,
          progressFaults,
          owner,
          queue,
          store,
          host,
          configPath,
          (w) => before.push(w),
        ),
      ),
    );
    if (before.length > 0) summary = { ...summary, warnings: [...before, ...summary.warnings] };
    const steps = host?.passSteps ?? [];
    // Each step keeps its own fail-open handling; anything it lets through
    // ends the pass here, as the nested steps did before the hand-over.
    for (const step of steps) {
      summary = afterStep(
        host,
        step.run({
          summary,
          opts,
          vault,
          store,
          owned: owner !== null,
          queue,
          stages,
        }),
      );
    }
    // The stream ends after the tail steps, not after the consolidation:
    // on a large store they are where most of the time goes, and a stream
    // that reported "finished" before them read as a pass that hung.
    if (!stopped) progress.finish();
    return withLateProgressFault(summary, progressFaults);
  } catch (error) {
    const reason = progressReasonForError(error);
    if (reason !== null && !stopped) progress.stop(reason);
    throw error;
  }
}

/**
 * `value`, once a live pass collected the garbage of the step that made it.
 * A dry run has one step and no host record, so nothing follows to collect for.
 */
function afterStep<T>(host: DreamHost | null, value: T): T {
  host?.collectBetweenSteps();
  return value;
}

/**
 * `summary` with the progress-sink fault the consolidation could not see:
 * the sink may first throw in a tail step, after the summary was built.
 */
function withLateProgressFault(
  summary: DreamRunSummary,
  faults: ReadonlyArray<string>,
): DreamRunSummary {
  if (faults.length === 0) return summary;
  if (summary.warnings.some((w) => w.code === PROGRESS_SINK_FAULT_CODE)) return summary;
  const warnings: DreamWarning[] = [];
  noteProgressFaults(warnings, faults);
  return { ...summary, warnings: [...summary.warnings, ...warnings] };
}

/** Ladder attempts for a no-vault run id, as many as a snapshot run gets. */
const NO_VAULT_RUN_ID_ATTEMPTS = 100;

/** The first `<base>[-N]` run id whose workrun journal in `vault` does not exist yet. */
function uniqueRunId(vault: string, base: string, configPath: string): string {
  for (let attempt = 1; attempt <= NO_VAULT_RUN_ID_ATTEMPTS; attempt++) {
    const candidate = collisionCandidateName(base, attempt);
    if (!existsSync(workrunPath(vault, candidate, configPath))) return candidate;
  }
  throw new Error(`dream: no free run id after ${NO_VAULT_RUN_ID_ATTEMPTS} attempts (${base})`);
}

/** The first `<base>[-N]` run id whose no-vault workrun journal does not exist yet. */
function uniqueNoVaultRunId(base: string, configPath: string): string {
  for (let attempt = 1; attempt <= NO_VAULT_RUN_ID_ATTEMPTS; attempt++) {
    const candidate = collisionCandidateName(base, attempt);
    if (!existsSync(workrunPath(null, candidate, configPath))) return candidate;
  }
  throw new Error(`dream: no free run id after ${NO_VAULT_RUN_ID_ATTEMPTS} attempts (${base})`);
}

/**
 * Regenerate the active and lessons digests after a pass. Where they land
 * is `compiledDigestPath`'s one rule: `Brain/active.md` and
 * `Brain/lessons.md` on an unswitched machine, the device-local cache on
 * a store-only one (design D14 item 7), which this warms.
 */
function regenerateDigestPages(
  operations: DreamOperations,
  vault: string | null,
  now: Date,
  configPath: string,
  policy: import("../rules/index.ts").RuleCallerPort,
): void {
  operations.regenerateActiveQuiet(vault, { now, configPath, policy });
  operations.regenerateLessonsQuiet(vault, configPath, { now, policy });
}

/** What one window of a pass runs with (design D1). */
interface WindowRun {
  readonly vault: string | null;
  readonly opts: DreamOptions;
  readonly host: DreamHost | null;
  readonly cfg: BrainConfig;
  readonly progress: ProgressCounter;
  readonly progressFaults: ReadonlyArray<string>;
  readonly owner: DreamOwnerTag | null;
  readonly queue: DreamQueuePass | null;
  /** The real moment of the run. */
  readonly now: Date;
  readonly runId: string;
  /** The window's day and the instant its rules judge against. */
  readonly day: string;
  readonly instant: Date;
  /** Whether the scan stage is already open (the first window a pass evaluates). */
  readonly scanOpen: boolean;
  /** A window of a replay: digests wait for the end of the pass. */
  readonly replay: boolean;
  /** Called right before the window's first effect (the replay writes its records by then). */
  readonly beforeEffects?: (frozen: FrozenWindow) => void;
  /** The window's name (`<day>` or `<day>#<n>`): the identity of its effects. */
  readonly window?: string;
  /** A window resumed from its plan record: nothing is decided again. */
  readonly resume?: FrozenWindow;
  /** The reconciliations of the window's late applications (design D5a). */
  readonly reconcileLate?: () => {
    readonly entries: FrozenWindow["reconciliations"];
    readonly notCheckable: number;
  };
  /** Records the window's admission took as seen after a rebase. */
  readonly rebasedSeen?: number;
  /** The first replay's count of archived signals that may have missed a promotion. */
  readonly unrecoverable?: number;
  /** State shared by the windows of one pass. */
  readonly pass?: { snapshotTaken: boolean };
  /** The effect ids of the audit events this window already wrote (a resumed window). */
  readonly auditWritten?: () => ReadonlySet<string>;
  /** A replayed window's ledgers, kept in the brain store (`dream-replay/ledgers.ts`). */
  readonly ledgers?: WindowLedgers;
}

function dreamRun(
  vault: string | null,
  opts: DreamOptions,
  progress: ProgressCounter,
  progressFaults: ReadonlyArray<string>,
  owner: DreamOwnerTag | null,
  queue: DreamQueuePass | null,
  store: StoreHandle | null,
  host: DreamHost | null,
  configPath: string,
  warnBefore: (warning: DreamWarning) => void,
): DreamRunSummary {
  const now = opts.now ?? new Date();
  const dryRun = opts.dryRun === true;
  if (opts.previewReadable !== undefined && !dryRun) throw new DreamPreviewReadableError();
  // The stage opens BEFORE the first checkpoint, not after it. A guard
  // that is already past its deadline - or a signal already aborted -
  // trips here, and a counter with no stage open emits nothing, so the
  // stream would report a pass that was stopped instantly as a pass that
  // never spoke. Those are the two cases this release exists to keep
  // apart.
  progress.start(DREAM_STAGE.scan);
  opts.safeguard?.checkpoint();
  const cfg = opts.operations.loadBrainConfig(vault, configPath);
  // Lane entries an earlier release filed under another path's id are
  // moved to their own (`store-migration/lane-id-repair.ts`); a no-op once
  // repaired, and never a reason to fail the pass.
  if (!dryRun && (vault === null || isStoreOnly({ vault, configPath }))) {
    try {
      requireDreamHost(host ?? undefined).repairLaneEntryIds(vault, {
        dirs: opts.place.dirs(),
        configPath,
        storeLocation: (at) => resolveConfiguredStoreRoot(configPath, at, opts.place.dirs()),
        device: () => {
          try {
            return opts.place.resolveDeviceId();
          } catch {
            return "";
          }
        },
      });
    } catch (error) {
      if (error instanceof MissingOperationError) throw error;
      // The next pass tries again; the summary says why this one did not.
      warnBefore({
        code: LANE_ID_REPAIR_FAULT_CODE,
        message:
          "pages an earlier release filed under another page's id were not moved to their own; " +
          `the next pass tries again: ${errorMessage(error)}`,
      });
    }
  }
  // Answers accepted since the last pass are applied first, on the
  // owner's device only (dream-queue/pass.ts; never on a dry run).
  // A board-candidates apply takes its log's turns from the reads made before the pass.
  if (queue !== null && !dryRun) applyAtPassStart(queue, opts.boardReads);
  const runId = formatRunId(now);
  const base = {
    vault,
    opts,
    host,
    cfg,
    progress,
    progressFaults,
    owner,
    queue,
    now,
    runId,
  };
  // A live pass on a brain served from the store replays the windows it
  // missed (dream-replay/); every other pass is the single window of today.
  const replay = openReplayPass(vault, store, opts, now, runId, owner?.device ?? null);
  if (replay === null) {
    return dreamWindow(
      {
        ...base,
        day: isoDateAt({ nowMs: now.getTime() }),
        instant: now,
        replay: false,
        scanOpen: true,
      },
      configPath,
    );
  }
  // Progress stages are per window: each window reports scan, plan, apply,
  // log and finalize, and a window the budget cuts short ends in the stage
  // it was in. The scan opened above is the first evaluated window's; a
  // pass that evaluates none closes it itself. Whether a window took it is
  // tracked here, not by the window's index: the budget can end the first
  // window anywhere, and a window resumed from a plan of no effect is never
  // evaluated.
  let scanOpen = true;
  const replayed = replayWindows({
    vault,
    pass: replay,
    opts,
    cfg,
    evaluate: (window) => {
      const opened = scanOpen;
      scanOpen = false;
      return dreamWindow({ ...base, ...window, scanOpen: opened }, configPath);
    },
    noWindow: () => {
      if (scanOpen) progress.advance(DREAM_STAGE.scan);
      scanOpen = false;
      return buildNoOpSummary({
        runId,
        dryRun,
        plan: emptyPlan(),
        refresh: {
          confirmed: new Set(),
          updated: new Map(),
          bandDrops: [],
          outcomeRegressions: [],
        },
        reconcile: { openQuestions: [], autoResolved: [] },
        intentReviews: [],
        warnings: [],
        salienceGate: { threshold: null, considered: 0, admitted: 0, excluded: [] },
      });
    },
  });
  // Heal enrichment has no subject to make it converge, so a replay runs it
  // once, after its last window; the digests too (design D1).
  const healEnrichEnabled = opts.gates?.heal_enrich ?? cfg.dream.heal_enrich_enabled === true;
  if (healEnrichEnabled && replayed.windows.covered > 0) {
    runHealEnrichmentSafely(vault, opts.safeguard, requireDreamHost(host ?? undefined));
  }
  regenerateDigestPages(opts.operations, vault, now, configPath, opts.policy);
  return {
    ...replayed.summary,
    windows: {
      evaluated: replayed.windows.covered,
      covered: replayed.windows.lastCovered,
      behind: replayed.windows.behind,
      open: replayed.windows.stoppedAt,
      ...(replayed.windows.waitingForSync === true ? { outcome: "waiting-for-sync" as const } : {}),
    },
  };
}

function dreamWindow(run: WindowRun, configPath: string): DreamRunSummary {
  const { vault, opts, host, cfg, progress, progressFaults, owner, queue, now } = run;
  const dryRun = opts.dryRun === true;
  if (!run.scanOpen) progress.start(DREAM_STAGE.scan);
  // Per-run gate resolution (no-dead-ends, Unit E): the override wins for
  // this run, the configured value decides when it is absent. Resolved
  // once, here, so the heal branch below has a single source of truth and
  // nothing writes the decision back to `_brain.yaml`.
  const healEnrichEnabled = opts.gates?.heal_enrich ?? cfg.dream.heal_enrich_enabled === true;
  let runId = run.runId;
  const callerAgent = opts.agentName?.trim() ?? "";
  // A brain with a dream owner names the owner instead (`owner` below).
  const isNonPrimary =
    owner === null &&
    cfg.primary_agent !== null &&
    callerAgent.length > 0 &&
    callerAgent !== cfg.primary_agent;
  const warnings = collectWarnings(isNonPrimary, callerAgent, cfg.primary_agent);

  // 0. Scan the whole Brain/ tree. Corrupted files (frontmatter
  //    parse-errors) are surfaced separately so the planning phase
  //    can emit `skip-corrupted-frontmatter` log entries without
  //    aborting.
  //
  //    The guard goes in and the sink does not, and the two decisions
  //    have different reasons - see `ScanBrainOptions`. The scan is the
  //    largest unbounded read in the pass, so leaving it unguarded put
  //    the whole `Brain/` tree between two of the pass's five
  //    checkpoints; the stream, by contrast, is this counter's, which
  //    already owns a `scan` stage.
  const fullScan = scanBrain(vault, {
    operations: opts.operations,
    configPath,
    ...(opts.safeguard ? { safeguard: opts.safeguard } : {}),
  });
  opts.onScanPreferences?.(fullScan.preferences);
  const scan =
    opts.previewReadable === undefined
      ? fullScan
      : scanAsAdmitted(vault, fullScan, opts.previewReadable);
  // Inside a replayed window the scan read the window's view: a signal the
  // admission gave another time is judged by that time.
  const signalTimes = run.replay
    ? readStoreEntities(opts.place.configPath)?.signalTimes
    : undefined;
  const context = createWindowContext(run.instant, scan, signalTimes);
  // The retired_by stamp names the audit shard for this window.
  const wikilinkToRun = logShardWikilink(context.day);
  progress.advance(DREAM_STAGE.scan);
  const intentReview = buildIntentReview(
    vault,
    {
      now: context.instant,
      signals: context.signals.signals,
      ...(opts.previewReadable !== undefined ? { readable: opts.previewReadable } : {}),
    },
    configPath,
  );
  // A window resumed from its plan record decides nothing again (design
  // D5): it reads the evidence its effects are written with, and takes
  // every decision from the frozen plan.
  const rollupLedger = run.ledgers !== undefined ? run.ledgers.rollup : undefined;
  const planFresh = () => {
    progress.start(DREAM_STAGE.plan, scan.preferences.length);

    // 1-2. Plan per-topic transitions: new unconfirmed preferences,
    //      same-sign noted-redundant moves, rebuttal accumulation.
    const plan = planTopics(context.signals, cfg, context.instant, opts.operations);
    // A folded topic key claimed by two preferences is an ambiguity the pass
    // refuses to settle by scan order, so it planned nothing for that key. The
    // warning is how it says so - on the no-op summary as well as the changed
    // one, because a run that decided nothing is exactly the run that must
    // still explain itself.
    warnings.push(...topicKeyContentionWarnings(plan));
    // Archive step (issue #195): inbox signals the topic plan did not consume
    // and that have left the contradiction window can never count toward a
    // candidate again, so they leave the inbox for `inbox/archived/`.
    // Planned after the topic plan so a consumed signal is never archived.
    warnings.push(
      ...opts.operations.planSignalArchive(
        context.signals,
        cfg,
        context.instant,
        context.wallClock,
        plan,
      ),
    );
    // A rule whose page is closed to writers is named and left out of the
    // plan. After the archive step, so that its signals stay in the inbox.
    const closed = closedRules(opts.operations, vault, configPath, (message) =>
      warnings.push({ code: CLOSED_RULE_CODE, message }),
    );
    const rebutted = closed.leaveNew(plan);

    // 3. Plan refresh: applied / violated / last_evidence / confidence,
    //    and unconfirmed → confirmed promotion. We need the log of all
    //    apply-evidence entries up to `now` — we read every day file
    //    referenced by `last_evidence_at` plus today's file. Since the
    //    plan doesn't yet know dates, we scan the entire log/ directory.
    // The two walks that grow with the history: a pass past its deadline
    // stops inside them, before it has written anything.
    const checkpoint = (): void => opts.safeguard?.checkpoint();
    context.setEvidence(readWindowEvidence(opts.operations, vault, context.signals, checkpoint));
    const evidence = scanApplyEvidence(context.evidence);
    const refresh = planRefresh(
      opts.operations,
      vault,
      scan,
      evidence,
      cfg,
      context.instant,
      plan,
      context.evidence,
      opts.platformDirsEnv,
      configPath,
      opts.policy,
      checkpoint,
      opts.warn,
    );

    // 4. Plan retires (expired-unconfirmed, stale-no-evidence). Pinned
    //    preferences get a `retain-pinned` log event instead of a real
    //    retire. The refreshed rules whose page is closed leave after it:
    //    whether the time of one is over is judged by the evidence of today.
    planAutoRetires(context.signals, cfg, context.instant, plan, refresh);
    const expired = closed.leaveExpired(plan);
    closed.leaveRefreshed(refresh, expired);

    // 4b. Cross-topic rule promotion (t_642bc2b8). Planned after the
    //     refresh pass - the source pool reads post-refresh confirmation
    //     state - and after the retire plan, so a preference this pass is
    //     about to retire is never cited as evidence. Before the `changed`
    //     gate, so a fired promotion counts as a state change and a
    //     below-threshold or budgeted-out pass stays byte-identical; the
    //     rollup ladder is the structural precedent (plan before the
    //     gate, persist the ledger only when fired). The ledger read is
    //     skipped entirely when the feature is off: an un-opted-in vault
    //     pays no I/O here. The disclosure sink is the run's warning list:
    //     a declared knob the resolver floored (finding 62) is named on
    //     the summary, never applied silently.
    const crossTopicConfig = resolveCrossTopicConfig(cfg, (code, message) =>
      warnings.push({ code, message }),
    );
    const crossTopic = planCrossTopicRules({
      scan: context.signals,
      refresh,
      config: crossTopicConfig,
      ledger: crossTopicConfig
        ? run.ledgers !== undefined
          ? run.ledgers.crossTopic
          : readCrossTopicLedger(vault, configPath)
        : null,
      now: context.instant,
      day: context.day,
      plan,
      isClosed: closed.isClosed,
      staying: [...expired, ...rebutted],
    });

    // 5. §7.3 step "move consumed signals out of inbox/" needs no pass of
    //    its own: both routes that consume a signal - the topic loop and
    //    the active-pref handler - already enqueued it into
    //    `plan.signalsToMove` at the moment they decided to consume it.

    // Reconcile phase (F3): classify each contradiction topic into a
    // domain. Source-freshness with a clear gap auto-resolves (recorded,
    // never a sub-threshold mutation); everything else becomes an open
    // question. Computed in-memory before the `changed` gate so the
    // summary carries open_questions on both the no-op and changed paths;
    // the `reconcile` log events below are emitted only on a changed run.
    const reconcile = buildReconcileOutcomes(context.signals, plan, cfg, context.instant);

    // Deterministic salience gate over the ladder's fold set
    // (salience-lifecycle-enrichment, unit 1). The ladder counts facts and
    // nothing else, so this is the only seam where a salience judgement can
    // change what the pass asks a model to fold. With
    // `dream.salience_threshold` unset the gate is open and reads nothing,
    // which is why an un-opted-in vault pays no I/O here.
    const { verdict: salienceGate, admitted_ids: admittedIds } = gateSalience({
      operations: opts.operations,
      vault,
      preferences: context.signals.preferences,
      cfg,
      now: context.instant,
    });

    // The wikilink targets a fired rung's envelope offers, built at most
    // ONCE per dream run and only if a rung fires. The manifest is a whole
    // -vault walk (a frontmatter read per note under owner-scope delivery),
    // the ladder is planned before the `changed` gate, and the runId
    // collision path below re-plans - so an eager build paid that walk on
    // every dry run that fires nothing, and twice on a collision.
    const linkCandidates = memoizedLinkCandidates(
      vault,
      opts.agentName,
      opts.readable,
      configPath,
      opts.policy,
    );

    // Count-triggered fact rollup ladder (S3): pure counters over the
    // ADMITTED fact artifacts (preferences) against the persisted per-tier
    // baselines. Computed before the `changed` gate so a run whose ONLY
    // effect is a rollup still counts as changed; below threshold it fires
    // nothing and the ledger is never written, so the run stays
    // byte-identical.
    const rollupPlan = buildRollupPlan(
      vault,
      configPath,
      cfg,
      salienceGate.admitted,
      runId,
      linkCandidates,
      rollupLedger,
    );

    return {
      plan,
      refresh,
      crossTopicLedger: crossTopic.ledger,
      reconcile,
      salienceGate,
      admittedIds,
      rollupPlan,
      linkCandidates,
    };
  };
  const resume = run.resume;
  const planned =
    resume === undefined
      ? planFresh()
      : (() => {
          progress.start(DREAM_STAGE.plan, scan.preferences.length);
          context.setEvidence(
            readWindowEvidence(opts.operations, vault, context.signals, () =>
              opts.safeguard?.checkpoint(),
            ),
          );
          warnings.push(...resume.warnings);
          return {
            plan: resume.plan,
            refresh: resume.refresh,
            crossTopicLedger: resume.crossTopicLedger,
            reconcile: resume.reconcile,
            salienceGate: resume.salienceGate,
            admittedIds: resume.admittedIds,
            rollupPlan: resume.rollupPlan,
            linkCandidates: memoizedLinkCandidates(
              vault,
              opts.agentName,
              opts.readable,
              configPath,
              opts.policy,
            ),
          };
        })();
  const { plan, refresh, reconcile, salienceGate, admittedIds, linkCandidates } = planned;
  const crossTopic = { ledger: planned.crossTopicLedger };
  let rollupPlan = planned.rollupPlan;
  // The late applications of this window that came in time for a trial
  // already retired (design D5a): recorded, never a revival.
  const reconciliation =
    resume !== undefined
      ? { entries: resume.reconciliations, notCheckable: resume.notCheckable }
      : (run.reconcileLate?.() ?? { entries: [], notCheckable: 0 });
  // Everything the window's effects and audit are built from, frozen into
  // its plan record before the first effect (design D4).
  const frozen = (): FrozenWindow => ({
    plan,
    refresh,
    crossTopicLedger: crossTopic.ledger,
    reconcile,
    rollupPlan,
    salienceGate,
    admittedIds,
    corrupted: (resume?.corrupted ?? scan.corrupted).map((c) => ({ path: c.path })),
    warnings: resume?.warnings ?? [...warnings],
    reconciliations: reconciliation.entries,
    notCheckable: reconciliation.notCheckable,
    rebasedSeen: run.rebasedSeen ?? 0,
    unrecoverable: resume?.unrecoverable ?? run.unrecoverable ?? 0,
    runId,
  });

  const corrupted = resume?.corrupted ?? scan.corrupted;
  if (
    !hasStateChange(plan, refresh, corrupted.length, rollupPlan) &&
    reconciliation.entries.length === 0 &&
    (resume?.unrecoverable ?? run.unrecoverable ?? 0) === 0
  ) {
    if (!dryRun && !run.replay)
      regenerateDigestPages(opts.operations, vault, now, configPath, opts.policy);
    // A run that changed nothing still finished (`dream` ends the stream
    // after the tail steps). Reporting it as an unterminated stream would
    // make an idempotent rerun - the common case - indistinguishable from
    // a pass that died in planning.
    noteProgressFaults(warnings, progressFaults);
    return buildNoOpSummary({
      runId,
      dryRun,
      plan,
      refresh,
      reconcile,
      intentReviews: intentReview.reviews,
      warnings,
      salienceGate,
    });
  }

  // ---- Execute --------------------------------------------------------

  // The pre-run recovery point and every mutation behind it now run
  // through `withDestructiveSnapshot`, the gate whose own header names
  // an inline `createSnapshot` as the anti-pattern it exists to prevent.
  // This module used to be that anti-pattern: it minted its own run id
  // through a second collision ladder, took its own archive, and pruned
  // retention afterwards with a third copy of the warning text. The
  // wrapper owns all three now, and the run id it reserves is the one
  // the workrun, the log and the rollup targets are named after.
  let snapshotPathStr: string | undefined;
  // Honor an already-expired deadline BEFORE spending snapshot I/O.
  opts.safeguard?.checkpoint();
  progress.start(DREAM_STAGE.apply);

  // v0.12.0 Brain Integrity Suite: durable workrun for the dream pass.
  // Opened lazily on the mutation path (no workrun on dry-run or
  // no-op early-return). The handle is null until the exec branch
  // claims it; it is finalised immediately before the summary is built.
  let workrun: WorkrunHandle | null = null;
  let exec: DreamApplyResult;
  if (dryRun) {
    // Dry-run still reports the move list so the caller's summary is
    // accurate, but it does not touch disk.
    opts.safeguard?.checkpoint();
    exec = {
      moved: plannedSignalMoveIds(plan),
      archived: plannedSignalArchiveIds(plan),
      gatedRetires: [],
      failedRetires: [],
      retiredIds: new Map(),
      healEnriched: 0,
    };
  } else {
    const baseRunId = runId;
    const applyRun = (): { applied: DreamApplyResult; handle: WorkrunHandle } => {
      opts.safeguard?.checkpoint();
      // A replayed window's admission and plan record are written here,
      // with the run id final, before its first effect (design D5).
      run.beforeEffects?.(frozen());
      const handle = openWorkrun(vault, runId, configPath);
      // Truthful checkpoints (no-dead-ends, Unit E). A marker means every
      // durable effect attributed to that phase is already on disk, so a
      // crash leaves a journal whose last marker names work that genuinely
      // finished. Cluster and close are the only two phases whose work
      // provably ends here: clustering is pure planning that produces no
      // file at all, and close's single artifact - the pre-run snapshot -
      // was written by the gate before this callback ran. Every other
      // marker moved down to the point where that phase's writes land;
      // see the emission notes there.
      handle.checkpoint(WORKRUN_PHASE.clusterComplete);
      handle.checkpoint(WORKRUN_PHASE.closeComplete);
      const applied = applyDreamPlan({
        operations: opts.operations,
        vault,
        policy: opts.policy,
        platformDirsEnv: opts.platformDirsEnv,
        warn: opts.warn,
        configPath,
        host: requireDreamHost(host ?? undefined),
        cfg,
        plan,
        refresh,
        window: context,
        agentName: opts.agentName,
        wikilinkToRun,
        // A replay enriches once, after its last window (design D1).
        healEnrichEnabled: healEnrichEnabled && !run.replay,
        ...(opts.safeguard ? { safeguard: opts.safeguard } : {}),
        workrun: handle,
        ...(run.replay && run.window !== undefined ? { effectWindow: run.window } : {}),
      });
      return { applied, handle };
    };
    // A replay takes one snapshot per pass, before the first window that
    // changes anything (design D1); later windows apply directly.
    const snapshotTaken = run.pass?.snapshotTaken === true;
    if (vault === null || snapshotTaken) {
      // No vault (design D14 item 9): the store's shards are append-only
      // and need no pre-run snapshot, so the plan applies directly. The
      // run id climbs the same `-N` ladder a snapshot run does, so two
      // passes in one second never share a workrun journal.
      // A window of a replay that takes no snapshot names its workrun after
      // the window, so a pass of many windows never runs the run id ladder dry.
      const base =
        run.replay && run.window !== undefined ? `${runId}-${run.window.replace("#", "-")}` : runId;
      runId =
        vault === null
          ? uniqueNoVaultRunId(base, configPath)
          : uniqueRunId(vault, base, configPath);
      if (rollupPlan.fired && runId !== baseRunId && resume === undefined) {
        rollupPlan = buildRollupPlan(
          vault,
          configPath,
          cfg,
          salienceGate.admitted,
          runId,
          linkCandidates,
          rollupLedger,
        );
      }
      const ran = applyRun();
      exec = ran.applied;
      workrun = ran.handle;
    } else {
      const gated = withDestructiveSnapshot(
        vault,
        BRAIN_SNAPSHOT_REASON.dream,
        (snapshot) => {
          runId = snapshot.runId;
          // The rollup plan (and each envelope's target_path) was built
          // with the pre-collision runId; if the ladder corrected it,
          // rebuild the plan so every target_path embeds the final run_id.
          // A resumed window keeps the paths its plan froze (design D4.6).
          if (rollupPlan.fired && runId !== baseRunId && resume === undefined) {
            rollupPlan = buildRollupPlan(
              vault,
              configPath,
              cfg,
              salienceGate.admitted,
              runId,
              linkCandidates,
              rollupLedger,
            );
          }
          return applyRun();
        },
        {
          // `now` rather than wall clock: the pass is byte-reproducible given
          // its injected clock, and the snapshot audit line must not be the
          // one thing that breaks that.
          now,
          // The dream run id names the workrun as well as the archive, so a
          // candidate free in `.snapshots/` is not enough. This is the claim
          // that used to live in a second ladder in this module.
          available: (candidate) => !existsSync(workrunPath(vault, candidate, configPath)),
          configPath,
        },
      );
      snapshotPathStr = gated.snapshot.path;
      if (run.pass !== undefined) run.pass.snapshotTaken = true;
      exec = gated.result.applied;
      workrun = gated.result.handle;
    }
  }

  // Post-mutation safeguard checkpoint: every state-changing write for
  // this run is on disk, so a deadline that has passed stops the run here
  // rather than part-way through the audit tail.
  opts.safeguard?.checkpoint();
  progress.advance(DREAM_STAGE.apply);
  progress.start(DREAM_STAGE.log);

  // v0.12.0 Brain Integrity Suite: build the gated-slug set once so the
  // log body and the DreamRunSummary stay consistent — both views must
  // exclude retires the destructive-from-confirmed gate skipped, or
  // the next dream pass would parse a `pref-foo` log claiming the
  // pref was retired while the file is still in `preferences/`.
  // A retire that failed is no more done than a gated one: its rule is
  // still active, so neither view names it as retired and the warning says
  // why.
  const gatedSlugs = gatedRetireSlugs(exec.gatedRetires);
  for (const { slug, reason } of exec.failedRetires) {
    gatedSlugs.add(slug);
    warnings.push({
      code: "retire-failed",
      message: `pref-${slug} was due to retire and stays active: ${reason}`,
    });
  }

  if (!dryRun) {
    const rollupProductionComplete =
      queue === null ||
      produceAtPassEnd(queue, { plan: rollupPlan, admittedIds, day: context.day });
    // A replayed window reports what its plan moved and the store now
    // holds moved, whichever run moved it: a resumed window writes the
    // audit an uninterrupted one writes (design D4.4).
    const settled = run.replay ? settledMoves(plan, opts.place.configPath) : null;
    writeDreamLog({
      configPath,
      vault,
      now: context.instant,
      runId,
      scan: { ...context.signals, corrupted: [...corrupted] },
      plan,
      refresh,
      reconcile,
      rollupPlan,
      rollupProductionComplete,
      crossTopicLedger: crossTopic.ledger,
      moved: settled?.moved ?? exec.moved,
      archived: settled?.archived ?? exec.archived,
      gatedSlugs,
      retiredIds: exec.retiredIds,
      isNonPrimary,
      callerAgent,
      ...(owner !== null ? { owner } : {}),
      workrun,
      ...(run.ledgers !== undefined ? { ledgerSink: run.ledgers.write } : {}),
      ...(run.replay && run.window !== undefined
        ? {
            audit: {
              window: run.window,
              existing: run.auditWritten?.() ?? new Set<string>(),
              reconciliations: reconciliation.entries,
              notCheckable: reconciliation.notCheckable,
              rebasedSeen: run.rebasedSeen ?? 0,
              unrecoverable: resume?.unrecoverable ?? run.unrecoverable ?? 0,
            },
          }
        : {}),
    });

    // Retention already ran inside the gate, immediately after the
    // archive was written. The set of survivors is the same either way -
    // this run creates no further archives - and the gate is where the
    // refusal and the removal list are reported, so a second prune here
    // would be a second rule for one directory.
    if (!run.replay) regenerateDigestPages(opts.operations, vault, now, configPath, opts.policy);
  }

  // Pre-finalize safeguard checkpoint (no-dead-ends, Unit E). Everything
  // between the post-mutation checkpoint and this line - the log events,
  // the rollup ledger write, snapshot pruning, the active/lessons
  // regeneration - used to run with no deadline check at all, so a run
  // already past its budget still reached `finalized`. Tripping here
  // leaves the workrun dangling, which is the documented contract.
  opts.safeguard?.checkpoint();
  progress.advance(DREAM_STAGE.log);
  progress.start(DREAM_STAGE.finalize);

  // v0.12.0 Brain Integrity Suite: finalise the durable workrun
  // immediately before constructing the summary. Any crash building
  // the summary leaves the workrun dangling for the next pass to
  // spot. `workrun` is null on dry-run / pre-mutation paths.
  workrun?.finalize();
  progress.advance(DREAM_STAGE.finalize);
  noteProgressFaults(warnings, progressFaults);

  const summary = buildChangedSummary({
    runId,
    // `brainDirsForWrite` asserts the vault is writable, so the log path
    // is resolved only on the branch that actually wrote to it.
    runTail: dryRun
      ? { dry_run: true }
      : {
          // A store-only machine writes `log-event` records, no day file.
          log_path:
            vault === null || isStoreOnly({ vault, configPath })
              ? NO_VAULT_LOG_PATH
              : join(brainDirsForWrite(vault).log, `${context.day}.md`),
        },
    scan,
    // A resumed window reports what this pass did: the effects an earlier
    // run of the window already made are in its audit, not in this summary.
    plan: resume === undefined ? plan : doneBefore(plan, scan),
    refresh,
    reconcile,
    rollupPlan,
    salienceGate,
    intentReviews: intentReview.reviews,
    warnings,
    gatedRetires: exec.gatedRetires,
    gatedSlugs,
    retiredIds: exec.retiredIds,
    moved: exec.moved,
    archived: exec.archived,
    healEnriched: exec.healEnriched,
    snapshotPath: snapshotPathStr,
  });
  const failedSlugs = new Set(exec.failedRetires.map((f) => f.slug));
  const landed = { ...plan, retires: plan.retires.filter((r) => !failedSlugs.has(r.slug)) };
  return withRetireSiblings(summary, scan, landed, {
    operations: opts.operations,
    enabled: () => opts.retireSiblingsEnabled ?? opts.place.retireSiblings(),
    gatedRetires: exec.gatedRetires,
    // A dry run applies nothing, so it gates nothing; the preview asks the
    // same confirmed-evidence gate the apply step will.
    previewGateThreshold: dryRun ? cfg.retire.confirmed_evidence_min_threshold : undefined,
  });
}

/** `plan` without the retires and new preferences a pass before this one already made. */
function doneBefore(plan: PlanState, scan: ScanResult): PlanState {
  const active = new Set(scan.preferences.map((p) => p.pref.id));
  return {
    ...plan,
    retires: plan.retires.filter((r) => active.has(`pref-${r.slug}`)),
    newUnconfirmed: plan.newUnconfirmed.filter((n) => !active.has(`pref-${n.slug}`)),
    crossTopicRules: plan.crossTopicRules.filter((c) => !active.has(`pref-${c.slug}`)),
  };
}

/**
 * The signals `plan` moved that the store holds in their new state now:
 * planned moves another run of the same window already made count too.
 */
function settledMoves(
  plan: PlanState,
  configPath?: string,
): { moved: string[]; archived: string[] } {
  const signals = readStoreEntities(configPath)?.signals;
  const inState = (ids: Iterable<string>, state: string): string[] =>
    [...ids].filter((id) => signals?.get(id)?.state === state);
  return {
    moved: inState(plan.signalsToMove.keys(), "consumed"),
    archived: inState(plan.signalsToArchive.keys(), "archived"),
  };
}

/** What a no-vault run names as its log: the brain log is a store record stream. */
const NO_VAULT_LOG_PATH = "store:log";

function formatRunId(d: Date): string {
  // <reason>-YYYY-MM-DD-HHMMSS. The prefix is the snapshot-reason
  // constant rather than a literal, so the archive's filename and the
  // provenance stamped into its sidecar are one string.
  return `${BRAIN_SNAPSHOT_REASON.dream}-${compactRunStampAt({ nowMs: d.getTime() })}`;
}
