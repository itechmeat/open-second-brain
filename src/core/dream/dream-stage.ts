/**
 * Staged dream pipeline (t_ae8a8ec0, article: Hermes Dreaming).
 *
 * `dream()` promotes inline; `brain_review_candidates` previews; the
 * snapshot layer rolls back after the fact. What was missing is a
 * REVIEWABLE artifact between "the engine planned this" and "the
 * engine wrote this": a persisted, discardable proposal bundle an
 * operator (or watchdog) can diff, validate, apply, or throw away as
 * a unit.
 *
 * The cardinal rule: dream() stays the ONLY promotion engine.
 *
 *   - `stageDream` runs the engine in dry-run mode and persists the
 *     clock-normalized plan projection plus the scanned sources under
 *     `Brain/dream/staged/<run-id>/` (manifest.json / REPORT.md /
 *     sources.jsonl / proposals.jsonl).
 *   - `validateDreamBundle` recomputes the dry-run plan and compares
 *     projections - equality proves the vault has not drifted since
 *     staging (the engine is deterministic for fixed inputs + clock-
 *     relevant state).
 *   - `applyDreamBundle` re-validates with the SAME `now` it will run
 *     with, then executes `dream()` live; determinism guarantees the
 *     live run performs exactly the staged plan. Drift at any point
 *     aborts before a single write.
 *   - `retriageDreamBundle` re-runs the salience gate against the
 *     CURRENT threshold and reports the admitted/excluded delta against
 *     the partition the bundle recorded. It mutates nothing: re-staging
 *     to adopt the new partition stays the operator's decision.
 *
 * The projection deliberately drops run ids, timestamps, and any
 * field that legitimately varies with the wall clock without changing
 * the plan (e.g. quarantine `age_days` - threshold crossings still
 * surface because `failed_gates` flips).
 */

import { withConfigFile, type PlatformDirsEnv, isoSecondAt } from "../paths/index.ts";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { sha256Hex } from "../integrity/index.ts";
import { appendMetric } from "../audit/metrics.ts";
import { brainDirs } from "../brain/paths.ts";
import { dream } from "./dream.ts";
import type { DreamOptions, DreamRunSummary } from "./dream-types.ts";
import {
  requireDreamHost,
  requireDreamOperations,
  type DreamHost,
  type DreamOperations,
} from "./dream-types.ts";
import { assertNoWindowsBehind } from "./replay/behind.ts";
import {
  assertDreamOwner,
  DreamBundleNotArchivedError,
  DreamNotOwnerError,
  type DreamOwnerGate,
  isDreamStop,
  requireDreamPlace,
  underDreamPassLock,
} from "./owner/gate.ts";
import type { DreamPlace } from "./place.ts";
import { scanBrain } from "./dream-scan.ts";
import {
  collectSalienceFoldSet,
  gateFoldSet,
  openSalienceGate,
  resolveSalienceThreshold,
  type SalienceGateVerdict,
} from "./salience-gate.ts";
import {
  assertLaneWrite,
  lanePageExists,
  listLaneDirs,
  moveLaneTree,
  readLaneFile,
  removeLaneTree,
  writeLaneText,
} from "../store/lane-pages.ts";
import { formatFrontmatter } from "../vault.ts";
import { isStoreOnly } from "../store/store-only.ts";
import { defaultConfigSnapshotGate } from "../snapshots/snapshot-gate.ts";

export const DREAM_STAGE_SCHEMA_VERSION = "o2b.dream-stage.v1";

/**
 * Clock-normalized projection of a dream plan. Every array is sorted
 * so equality is insensitive to scan order; no run ids or timestamps.
 */
export interface DreamStagePlan {
  readonly changed: boolean;
  readonly new_unconfirmed: ReadonlyArray<string>;
  readonly confirmed: ReadonlyArray<string>;
  readonly retired: ReadonlyArray<{ id: string; reason: string }>;
  readonly contradictions: ReadonlyArray<string>;
  readonly moved_to_processed: ReadonlyArray<string>;
  /**
   * Inbox signals the pass would archive (issue #195). Absent when empty.
   * Shown in the report but left out of the drift comparison: the set
   * grows with the clock alone (see `HOUSEKEEPING_PLAN_KEYS`).
   */
  readonly archived_signals?: ReadonlyArray<string>;
  /**
   * Cross-topic rule promotions (t_642bc2b8) the pass would create - the
   * `pref-*` ids, like `new_unconfirmed` but for the planner's own
   * separate list. Absent when empty (finding 65), so every projection
   * before the feature - and every pass that promotes nothing - keeps
   * its exact shape, and the drift comparison sees a changed promotion
   * as the ordinary key drift it is.
   */
  readonly cross_topic_rules?: ReadonlyArray<string>;
  readonly suppressed: ReadonlyArray<string>;
  readonly quarantined: ReadonlyArray<{ topic: string; failed_gates: ReadonlyArray<string> }>;
  readonly gated_retires: ReadonlyArray<{ pref_id: string; attempted_reason: string }>;
}

/**
 * The salience partition the bundle was staged with (salience-lifecycle-
 * enrichment, unit 1).
 *
 * Deliberately NOT part of {@link DreamStagePlan}: the plan projection is
 * what `validate` diffs to prove the vault has not drifted, and it covers
 * what the pass WRITES. The gate changes which facts the rollup ladder
 * folds, and the ladder's envelopes are not in the projection either, so
 * folding this in would report drift for something the projection does
 * not otherwise model. It rides beside the plan in the manifest, and
 * {@link retriageDreamBundle} is what reads it back.
 */
export interface DreamStageSalience {
  readonly threshold: number | null;
  readonly considered: number;
  readonly admitted: number;
  readonly excluded: ReadonlyArray<{ readonly pref_id: string; readonly score: number }>;
}

/** The manifest-side projection of one gate verdict. */
export function projectSalienceGate(verdict: SalienceGateVerdict): DreamStageSalience {
  return Object.freeze({
    threshold: verdict.threshold,
    considered: verdict.considered,
    admitted: verdict.admitted,
    excluded: Object.freeze(
      verdict.excluded.map((e) => Object.freeze({ pref_id: e.pref_id, score: e.score })),
    ),
  });
}

export interface DreamStageSource {
  readonly path: string;
  readonly sha256: string;
}

export interface DreamStageBundle {
  readonly runId: string;
  /** Absolute bundle directory. */
  readonly dir: string;
  readonly plan: DreamStagePlan;
  readonly sources: ReadonlyArray<DreamStageSource>;
}

export interface DreamStageValidation {
  readonly valid: boolean;
  /** Human-readable drift lines; empty when valid. */
  readonly drift: ReadonlyArray<string>;
  readonly staged: DreamStagePlan | null;
  readonly recomputed: DreamStagePlan | null;
}

export interface DreamStageApplyOutcome {
  readonly applied: boolean;
  readonly validation: DreamStageValidation;
  /** Present iff applied. */
  readonly summary?: DreamRunSummary;
}

export interface DreamBundleInfo {
  readonly runId: string;
  readonly status: "staged" | "applied";
  readonly stagedAt: string;
  readonly proposals: number;
  readonly sources: number;
}

export interface DreamStageOptions {
  /** The rules and settings operations of the pass (`loadDreamOperations`). */
  readonly operations: DreamOperations;
  /** The policy operations the module reads from its caller. */
  readonly policy: import("../rules/index.ts").RuleCallerPort;
  /** Platform directories of the host, forwarded to the dream pass. */
  readonly platformDirsEnv: PlatformDirsEnv;
  /** The warning sink of the caller for the permissions document read. */
  readonly warn?: ((path: string, field: string, message: string) => void) | undefined;
  readonly now: Date;
  /** Host pass steps and heal operation; required by the live apply. */
  readonly host?: DreamHost;
  /** Forwarded to the underlying dream pass. */
  readonly safeguard?: DreamOptions["safeguard"];
  /**
   * Forwarded to the underlying dream pass. Staging IS a dream call, so
   * a caller who asked to watch a staged pass watches the same five
   * stages; a second counter here would report them twice under a
   * different operation name.
   */
  readonly onProgress?: DreamOptions["onProgress"];
  readonly agentName?: string;
  /** Forwarded to the dream pass's link-candidate filter; see `DreamOptions.readable`. */
  readonly readable?: DreamOptions["readable"];
  /** This machine under the config of the pass: its store, its owner role and its settings. */
  readonly place: DreamPlace;
}

/**
 * The dream owner gate of the staged lifecycle (design D2): `stage`,
 * `apply`, `discard` and `retriage` write files under the brain tree,
 * which syncs, so on a device that is not the owner they are refused
 * like a live pass, before anything is read or written.
 */
function assertStagedOwner(vault: string, place: DreamPlace): DreamOwnerGate {
  return assertDreamOwner(vault, { live: true, place });
}

function withStagedOwnerLock<T>(vault: string, gate: DreamOwnerGate, fn: () => T): T {
  return gate.status === "preview" ? fn() : underDreamPassLock(vault, gate, fn);
}

/** Sorted-copy helper keeping projections order-insensitive. */
function sorted<T>(values: ReadonlyArray<T>, key: (v: T) => string): T[] {
  return [...values].toSorted((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

/** The comparable plan projection of one dream summary. */
export function projectDreamPlan(summary: DreamRunSummary): DreamStagePlan {
  return Object.freeze({
    changed: summary.changed,
    new_unconfirmed: Object.freeze([...summary.new_unconfirmed].toSorted()),
    confirmed: Object.freeze([...summary.confirmed].toSorted()),
    retired: Object.freeze(
      sorted(
        summary.retired.map((r) => ({ id: r.id, reason: String(r.reason) })),
        (r) => r.id,
      ),
    ),
    contradictions: Object.freeze([...summary.contradictions].toSorted()),
    moved_to_processed: Object.freeze([...summary.moved_to_processed].toSorted()),
    ...(summary.archived_signals !== undefined && summary.archived_signals.length > 0
      ? { archived_signals: Object.freeze([...summary.archived_signals].toSorted()) }
      : {}),
    ...(summary.cross_topic_rules !== undefined && summary.cross_topic_rules.length > 0
      ? { cross_topic_rules: Object.freeze([...summary.cross_topic_rules].toSorted()) }
      : {}),
    suppressed: Object.freeze([...summary.suppressed].toSorted()),
    quarantined: Object.freeze(
      sorted(
        summary.quarantined.map((q) => ({
          topic: q.topic,
          failed_gates: Object.freeze([...q.failed_gates].toSorted()),
        })),
        (q) => q.topic,
      ),
    ),
    gated_retires: Object.freeze(
      sorted(
        summary.gated_retires.map((g) => ({
          pref_id: g.pref_id,
          attempted_reason: String(g.attempted_reason),
        })),
        (g) => g.pref_id,
      ),
    ),
  });
}

/**
 * Bundle ids are generated by stageDream and must never carry path
 * semantics: validate/apply/discard join them into filesystem paths,
 * so anything outside the generated shape (plus a collision suffix)
 * is rejected before touching the disk.
 */
const RUN_ID_RE = /^stage-[0-9-]+(?:-[0-9]+)?$/;

function isValidRunId(runId: string): boolean {
  return RUN_ID_RE.test(runId);
}

function stagedRoot(vault: string): string {
  return join(vault, "Brain", "dream", "staged");
}

function appliedRoot(vault: string): string {
  return join(vault, "Brain", "dream", "applied");
}

/** Active inbox signals (not processed/) with content hashes. */
function scanSources(
  operations: DreamOperations,
  vault: string,
  configPath: string | undefined,
): DreamStageSource[] {
  const inbox = brainDirs(vault).inbox;
  if (isStoreOnly({ vault, ...(configPath !== undefined ? { configPath } : {}) })) {
    // A store-only machine: the live inbox signals of the fold, each hashed
    // over the page it renders, so stage and apply compare like with like.
    return operations
      .storePagesIn(vault, inbox, configPath !== undefined ? { configPath } : {})
      .filter((page) => page.kind === "signal")
      .map((page) => ({
        path: page.rel,
        sha256: sha256Hex(formatFrontmatter(page.meta, page.body)),
      }))
      .toSorted(byPath);
  }
  if (!existsSync(inbox)) return [];
  const out: DreamStageSource[] = [];
  for (const entry of readdirSync(inbox, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const abs = join(inbox, entry.name);
    try {
      out.push({ path: `Brain/inbox/${entry.name}`, sha256: sha256Hex(readFileSync(abs, "utf8")) });
    } catch {
      // A torn read shows up as plan drift later, not as a stage crash.
    }
  }
  return out.toSorted(byPath);
}

/** Ordinal path order, one rule for both branches. */
function byPath(a: DreamStageSource, b: DreamStageSource): number {
  if (a.path === b.path) return 0;
  return a.path < b.path ? -1 : 1;
}

/** Flatten one plan into proposal records for proposals.jsonl. */
function planToProposals(plan: DreamStagePlan): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (const id of plan.new_unconfirmed) rows.push({ type: "create_preference", id });
  // A cross-topic promotion is a new unconfirmed preference file like any
  // other; apply writes it through the same transactional writer, so its
  // proposal row is the same shape (finding 65).
  for (const id of plan.cross_topic_rules ?? []) rows.push({ type: "create_preference", id });
  for (const id of plan.confirmed) rows.push({ type: "confirm_preference", id });
  for (const r of plan.retired)
    rows.push({ type: "retire_preference", id: r.id, reason: r.reason });
  for (const id of plan.moved_to_processed) rows.push({ type: "process_signal", id });
  for (const id of plan.archived_signals ?? []) rows.push({ type: "archive_signal", id });
  for (const id of plan.suppressed) rows.push({ type: "suppress_signal", id });
  for (const q of plan.quarantined) {
    rows.push({ type: "quarantine_cluster", topic: q.topic, failed_gates: q.failed_gates });
  }
  for (const g of plan.gated_retires) {
    rows.push({ type: "gate_retire", pref_id: g.pref_id, attempted_reason: g.attempted_reason });
  }
  for (const topic of plan.contradictions) rows.push({ type: "open_contradiction", topic });
  return rows;
}

const section = (title: string, lines: ReadonlyArray<string>): string[] =>
  lines.length === 0 ? [] : [`## ${title}`, "", ...lines.map((l) => `- ${l}`), ""];

function renderReport(
  runId: string,
  stagedAt: string,
  plan: DreamStagePlan,
  salience: DreamStageSalience,
): string {
  return [
    `# Dream stage ${runId}`,
    "",
    "Auto-generated by `o2b brain dream stage`. Do not edit - validate",
    "before apply; discard to drop the whole bundle.",
    "",
    `Staged at: ${stagedAt}`,
    `Planned changes: ${plan.changed ? "yes" : "none"}`,
    // Silent when no gate is configured, so an un-opted-in vault's report
    // is byte-identical to the one it has always rendered.
    ...(salience.threshold === null
      ? []
      : [
          `Salience threshold: ${salience.threshold} ` +
            `(${salience.admitted} of ${salience.considered} facts folded)`,
        ]),
    "",
    ...section("Would create (unconfirmed)", plan.new_unconfirmed),
    ...section("Would create (cross-topic rules)", plan.cross_topic_rules ?? []),
    ...section("Would confirm", plan.confirmed),
    ...section(
      "Would retire",
      plan.retired.map((r) => `${r.id} (${r.reason})`),
    ),
    ...section("Would move to processed", plan.moved_to_processed),
    ...section("Would archive (outside the contradiction window)", plan.archived_signals ?? []),
    ...section("Would suppress", plan.suppressed),
    ...section(
      "Quarantined clusters",
      plan.quarantined.map((q) => `${q.topic} (failed: ${q.failed_gates.join(", ")})`),
    ),
    ...section(
      "Gated retires",
      plan.gated_retires.map((g) => `${g.pref_id} (${g.attempted_reason})`),
    ),
    ...section("Open contradictions", plan.contradictions),
    ...section(
      "Held out of the rollup fold set",
      salience.excluded.map((e) => `${e.pref_id} (salience ${e.score})`),
    ),
  ].join("\n");
}

/**
 * Run the engine in dry-run mode and persist the proposal bundle.
 * Read-only against live Brain state.
 */
export function stageDream(vault: string, opts: DreamStageOptions): DreamStageBundle {
  requireDreamOperations(opts?.operations, "stageDream");
  requireDreamPlace(opts.place, "stageDream");
  return withConfigFile(opts.place.configPath, () => stageUnderConfig(vault, opts));
}

function stageUnderConfig(vault: string, opts: DreamStageOptions): DreamStageBundle {
  const gate = assertStagedOwner(vault, opts.place);
  // The staged plan is today's: refused while a live pass would replay
  // missed windows first (dream replay design D1).
  assertNoWindowsBehind(vault, opts.now, opts.place.configPath);
  // Vault-identity write guard (context-integrity-gates, Unit J).
  assertLaneWrite(vault);
  const summary = dream(
    vault,
    {
      now: opts.now,
      place: opts.place,
      platformDirsEnv: opts.platformDirsEnv,
      warn: opts.warn,
      operations: opts.operations,
      policy: opts.policy,
      dryRun: true,
      ...(opts.safeguard !== undefined ? { safeguard: opts.safeguard } : {}),
      ...(opts.onProgress !== undefined ? { onProgress: opts.onProgress } : {}),
      ...(opts.agentName !== undefined ? { agentName: opts.agentName } : {}),
      ...(opts.readable !== undefined ? { readable: opts.readable } : {}),
    },
    opts.host,
  );
  const plan = projectDreamPlan(summary);
  const salience = projectSalienceGate(summary.salience_gate);
  const sources = scanSources(opts.operations, vault, opts.place.configPath);
  const stagedAt = isoSecondAt({ nowMs: opts.now.getTime() });
  // Second-resolution ids can collide (same --now, same second): take
  // the first free -N suffix instead of overwriting a prior bundle.
  const base = `stage-${stagedAt.replaceAll(/[:T]/g, "").replace("Z", "")}`;
  let runId = base;
  for (let suffix = 2; lanePageExists(vault, join(stagedRoot(vault), runId)); suffix++) {
    runId = `${base}-${suffix}`;
  }
  const dir = join(stagedRoot(vault), runId);

  const proposals = planToProposals(plan);
  const proposalsBody = proposals.map((p) => JSON.stringify(p)).join("\n") + "\n";
  const sourcesBody =
    sources.length === 0 ? "" : sources.map((s) => JSON.stringify(s)).join("\n") + "\n";

  return withStagedOwnerLock(vault, gate, () => {
    writeLaneText(vault, join(dir, "proposals.jsonl"), proposalsBody);
    writeLaneText(vault, join(dir, "sources.jsonl"), sourcesBody);
    writeLaneText(
      vault,
      join(dir, "REPORT.md"),
      renderReport(runId, stagedAt, plan, salience) + "\n",
    );
    writeLaneText(
      vault,
      join(dir, "manifest.json"),
      JSON.stringify(
        {
          schema: DREAM_STAGE_SCHEMA_VERSION,
          run_id: runId,
          staged_at: stagedAt,
          proposals: proposals.length,
          sources: sources.length,
          plan,
          plan_hash: sha256Hex(JSON.stringify(plan)),
          sources_hash: sha256Hex(sourcesBody),
          salience,
        },
        null,
        2,
      ) + "\n",
    );

    try {
      appendMetric(vault, {
        surface: "dream_stage",
        runAt: stagedAt,
        payload: {
          action: "stage",
          run_id: runId,
          proposals: proposals.length,
          sources: sources.length,
          changed: plan.changed,
        },
      });
    } catch {
      // Metrics are observability, not correctness.
    }

    return Object.freeze({ runId, dir, plan, sources: Object.freeze(sources) });
  });
}

/** Parse one bundle manifest; null on any defect (fail-soft reads). */
function readManifest(vault: string, dir: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readLaneFile(vault, join(dir, "manifest.json")));
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const m = parsed as Record<string, unknown>;
    if (m["schema"] !== DREAM_STAGE_SCHEMA_VERSION) return null;
    return m;
  } catch {
    return null;
  }
}

/**
 * Plan keys the drift comparison leaves out. `archived_signals` is
 * housekeeping driven by the clock rather than a decision a reviewer
 * approves: a signal staged inside the contradiction window can cross its
 * edge before the bundle is applied, and it can no longer count toward any
 * candidate either way (see `signal-archive.ts`). Comparing it would refuse
 * every bundle staged a day before such a crossing.
 */
const HOUSEKEEPING_PLAN_KEYS: ReadonlySet<string> = new Set(["archived_signals"]);

/**
 * Every difference between a staged and a recomputed plan, over the keys of
 * BOTH plans: a key only the staged plan carries is drift as much as one only
 * the recomputed plan carries. Housekeeping keys are skipped, and so is a
 * `changed` flip from false to true that the archive step alone explains
 * (the recomputed plan archives something and nothing else differs).
 */
function planDrift(staged: DreamStagePlan, recomputed: DreamStagePlan): string[] {
  const stagedMap = staged as unknown as Readonly<Record<string, unknown>>;
  const recomputedMap = recomputed as unknown as Readonly<Record<string, unknown>>;
  const keys = [...new Set([...Object.keys(recomputedMap), ...Object.keys(stagedMap)])];
  const drift: string[] = [];
  let changedDrift: string | null = null;
  for (const key of keys) {
    if (HOUSEKEEPING_PLAN_KEYS.has(key)) continue;
    const before = JSON.stringify(stagedMap[key] ?? null);
    const after = JSON.stringify(recomputedMap[key] ?? null);
    if (before === after) continue;
    const line = `${key}: staged ${before} -> now ${after}`;
    if (key === "changed") changedDrift = line;
    else drift.push(line);
  }
  if (changedDrift !== null) {
    const archiveExplains =
      drift.length === 0 &&
      staged.changed === false &&
      recomputed.changed === true &&
      (recomputed.archived_signals?.length ?? 0) > 0;
    if (!archiveExplains) drift.unshift(changedDrift);
  }
  return drift;
}

/**
 * Recompute the dry-run plan and compare it to the staged one.
 * `now` should be the clock the eventual apply will run with - the
 * comparison is only meaningful for the run it gates.
 */
export function validateDreamBundle(
  vault: string,
  runId: string,
  opts: DreamStageOptions,
): DreamStageValidation {
  requireDreamOperations(opts?.operations, "validateDreamBundle");
  requireDreamPlace(opts.place, "validateDreamBundle");
  return withConfigFile(opts.place.configPath, () => validateUnderConfig(vault, runId, opts));
}

function validateUnderConfig(
  vault: string,
  runId: string,
  opts: DreamStageOptions,
): DreamStageValidation {
  assertNoWindowsBehind(vault, opts.now, opts.place.configPath);
  if (!isValidRunId(runId)) {
    return Object.freeze({
      valid: false,
      drift: Object.freeze([`invalid bundle id: ${JSON.stringify(runId)}`]),
      staged: null,
      recomputed: null,
    });
  }
  const dir = join(stagedRoot(vault), runId);
  const manifest = readManifest(vault, dir);
  if (manifest === null) {
    return Object.freeze({
      valid: false,
      drift: Object.freeze([`no staged bundle named ${runId} (or its manifest is unreadable)`]),
      staged: null,
      recomputed: null,
    });
  }
  const planRaw = manifest["plan"];
  if (planRaw === null || typeof planRaw !== "object" || Array.isArray(planRaw)) {
    return Object.freeze({
      valid: false,
      drift: Object.freeze([`bundle ${runId} has a malformed plan - re-stage`]),
      staged: null,
      recomputed: null,
    });
  }
  const staged = planRaw as DreamStagePlan;
  const summary = dream(
    vault,
    {
      now: opts.now,
      place: opts.place,
      platformDirsEnv: opts.platformDirsEnv,
      warn: opts.warn,
      operations: opts.operations,
      policy: opts.policy,
      dryRun: true,
      ...(opts.safeguard !== undefined ? { safeguard: opts.safeguard } : {}),
      ...(opts.onProgress !== undefined ? { onProgress: opts.onProgress } : {}),
      ...(opts.agentName !== undefined ? { agentName: opts.agentName } : {}),
    },
    opts.host,
  );
  const recomputed = projectDreamPlan(summary);

  const drift = planDrift(staged, recomputed);
  return Object.freeze({
    valid: drift.length === 0,
    drift: Object.freeze(drift),
    staged,
    recomputed,
  });
}

/**
 * Re-validate, then run the engine live. The bundle archives under
 * `Brain/dream/applied/<run-id>/` with `applied_at` stamped into the
 * manifest. A failed validation aborts before any write.
 */
export function applyDreamBundle(
  vault: string,
  runId: string,
  opts: DreamStageOptions,
): DreamStageApplyOutcome {
  requireDreamOperations(opts?.operations, "applyDreamBundle");
  requireDreamPlace(opts.place, "applyDreamBundle");
  return withConfigFile(opts.place.configPath, () => applyUnderConfig(vault, runId, opts));
}

function applyUnderConfig(
  vault: string,
  runId: string,
  opts: DreamStageOptions,
): DreamStageApplyOutcome {
  // Refused before the owner check: that check may already write.
  const host = requireDreamHost(opts.host);
  const gate = assertStagedOwner(vault, opts.place);
  assertNoWindowsBehind(vault, opts.now, opts.place.configPath);
  // Vault-identity write guard (context-integrity-gates, Unit J).
  assertLaneWrite(vault);
  const validation = validateDreamBundle(vault, runId, opts);
  if (!validation.valid) {
    return Object.freeze({ applied: false, validation });
  }
  const summary = dream(
    vault,
    {
      now: opts.now,
      place: opts.place,
      platformDirsEnv: opts.platformDirsEnv,
      warn: opts.warn,
      operations: opts.operations,
      policy: opts.policy,
      ...(opts.safeguard !== undefined ? { safeguard: opts.safeguard } : {}),
      ...(opts.onProgress !== undefined ? { onProgress: opts.onProgress } : {}),
      ...(opts.agentName !== undefined ? { agentName: opts.agentName } : {}),
    },
    host,
  );

  const archive = (): DreamStageApplyOutcome => {
    const dir = join(stagedRoot(vault), runId);
    const manifest = readManifest(vault, dir);
    const appliedDir = join(appliedRoot(vault), runId);
    if (manifest !== null) {
      writeLaneText(
        vault,
        join(dir, "manifest.json"),
        JSON.stringify(
          { ...manifest, applied_at: isoSecondAt({ nowMs: opts.now.getTime() }) },
          null,
          2,
        ) + "\n",
      );
    }
    moveLaneTree(vault, dir, appliedDir, defaultConfigSnapshotGate());

    try {
      appendMetric(vault, {
        surface: "dream_stage",
        runAt: isoSecondAt({ nowMs: opts.now.getTime() }),
        payload: {
          action: "apply",
          run_id: runId,
          changed: summary.changed,
          new_unconfirmed: summary.new_unconfirmed.length,
          confirmed: summary.confirmed.length,
          retired: summary.retired.length,
        },
      });
    } catch {
      // Metrics are observability, not correctness.
    }

    return Object.freeze({ applied: true, validation, summary });
  };
  try {
    return withStagedOwnerLock(vault, gate, archive);
  } catch (err) {
    // The pass above is done, so the refusal's own words, that nothing was
    // written or that the pass was refused, would be false here.
    const applied =
      `dream bundle ${runId} was applied and its changes stay; only moving it out of ` +
      "Brain/dream/staged/ was refused, because ";
    if (err instanceof DreamNotOwnerError) {
      const why =
        err.reason === "ownership-changed"
          ? "the dream owner role moved meanwhile"
          : "this device could not confirm the dream owner role any more";
      const where =
        err.owner === null
          ? "on a device that may run live dream passes"
          : `on ${err.owner.device}, the dream owner`;
      err.message =
        `${applied}${why}. Do not apply it again: remove it with ` +
        `\`o2b brain dream discard ${runId}\` ${where}`;
      throw err;
    }
    if (!isDreamStop(err)) throw err;
    throw new DreamBundleNotArchivedError(
      `${applied}the brain was frozen or a store migration took ` +
        `this machine meanwhile. Do not apply it again: once writing goes on, remove it with ` +
        `\`o2b brain dream discard ${runId}\``,
      { cause: err },
    );
  }
}

// ----- retriage ------------------------------------------------------------

/**
 * Raised when a bundle cannot be retriaged. Carries the id and the bare
 * reason so a caller reading only the error knows whether to re-stage,
 * fix the id, or look somewhere else.
 */
export class DreamRetriageError extends Error {
  readonly runId: string;
  /** The reason alone, without the sentence wrapped around it. */
  readonly reason: string;

  constructor(runId: string, reason: string) {
    super(`dream bundle ${runId} cannot be retriaged: ${reason}`);
    this.name = "DreamRetriageError";
    this.runId = runId;
    this.reason = reason;
  }
}

/** One fact that crosses the gate differently than the bundle recorded. */
export interface DreamRetriageEntry {
  readonly pref_id: string;
  readonly path: string;
  /** Score under the current scoring pass. */
  readonly score: number;
  /**
   * Score the bundle recorded, or `null` when it recorded none - the
   * bundle only stores scores for the facts it EXCLUDED, and an open
   * gate scores nothing at all.
   */
  readonly staged_score: number | null;
}

export interface DreamRetriageOutcome {
  readonly runId: string;
  readonly stagedThreshold: number | null;
  readonly currentThreshold: number | null;
  /** True when the threshold moved or either delta is non-empty. */
  readonly changed: boolean;
  /** Fold-set size now. */
  readonly considered: number;
  /** Facts the current threshold would fold. */
  readonly admitted: number;
  /** Excluded when staged, admitted now. */
  readonly newlyAdmitted: ReadonlyArray<DreamRetriageEntry>;
  /** Admitted when staged, excluded now. */
  readonly newlyExcluded: ReadonlyArray<DreamRetriageEntry>;
  /** Named observations the two deltas alone cannot carry. */
  readonly notes: ReadonlyArray<string>;
}

/** Read the manifest's salience block, refusing anything it cannot trust. */
function readStagedSalience(runId: string, raw: unknown): DreamStageSalience {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new DreamRetriageError(
      runId,
      "it records no salience partition - it was staged before the gate shipped, so re-stage it " +
        "to get a partition worth comparing",
    );
  }
  const block = raw as Record<string, unknown>;
  const threshold = block["threshold"];
  if (threshold !== null && typeof threshold !== "number") {
    throw new DreamRetriageError(runId, "its recorded salience threshold is not a number or null");
  }
  const excludedRaw = block["excluded"];
  if (!Array.isArray(excludedRaw)) {
    throw new DreamRetriageError(runId, "its recorded salience exclusions are not a list");
  }
  const excluded = excludedRaw.map((entry) => {
    const row = entry as Record<string, unknown>;
    if (typeof row?.["pref_id"] !== "string" || typeof row["score"] !== "number") {
      throw new DreamRetriageError(
        runId,
        "one recorded salience exclusion carries no pref_id and score pair",
      );
    }
    return Object.freeze({ pref_id: row["pref_id"], score: row["score"] });
  });
  return Object.freeze({
    threshold,
    considered: readStagedCount(runId, block, "considered", excluded.length),
    admitted: readStagedCount(runId, block, "admitted", 0),
    excluded: Object.freeze(excluded),
  });
}

/**
 * One recorded count, or the fallback for a bundle staged before the
 * field existed.
 *
 * Validated like the threshold and the exclusion list above rather than
 * coerced: `Number("many")` is NaN, NaN equals nothing, and the retriage
 * would then report "the fold set changed size" on every run over the
 * same corrupted manifest - a note naming a delta that never happened,
 * instead of the refusal a corrupted bundle deserves.
 */
function readStagedCount(
  runId: string,
  block: Record<string, unknown>,
  key: string,
  fallback: number,
): number {
  const raw = block[key];
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    throw new DreamRetriageError(runId, `its recorded salience '${key}' count is not a number`);
  }
  return raw;
}

/**
 * Re-run the gate against the CURRENT threshold and report what would
 * move. Read-only in both directions: the bundle is never rewritten and
 * the vault is never touched, so an operator who wants the new partition
 * re-stages deliberately.
 *
 * Unlike a pass, this always scores the fold set - even with the gate
 * open - because the delta has to name a score for every fact it moves,
 * and "the gate is open so nothing was measured" is an answer that
 * cannot be compared against the bundle.
 */
export function retriageDreamBundle(
  vault: string,
  runId: string,
  opts: DreamStageOptions,
): DreamRetriageOutcome {
  requireDreamOperations(opts?.operations, "retriageDreamBundle");
  requireDreamPlace(opts.place, "retriageDreamBundle");
  return withConfigFile(opts.place.configPath, () => retriageUnderConfig(vault, runId, opts));
}

function retriageUnderConfig(
  vault: string,
  runId: string,
  opts: DreamStageOptions,
): DreamRetriageOutcome {
  const gate = assertStagedOwner(vault, opts.place);
  assertNoWindowsBehind(vault, opts.now, opts.place.configPath);
  return withStagedOwnerLock(vault, gate, () => {
    if (!isValidRunId(runId)) {
      throw new DreamRetriageError(runId, "that is not an id this staging surface issues");
    }
    const manifest = readManifest(vault, join(stagedRoot(vault), runId));
    if (manifest === null) {
      throw new DreamRetriageError(
        runId,
        "there is no staged bundle by that name, or its manifest is unreadable",
      );
    }
    const staged = readStagedSalience(runId, manifest["salience"]);

    const cfg = opts.operations.loadBrainConfig(vault, opts.place.configPath);
    const currentThreshold = resolveSalienceThreshold(cfg);
    const items = collectSalienceFoldSet({
      operations: opts.operations,
      vault,
      preferences: scanBrain(vault, {
        operations: opts.operations,
        configPath: opts.place.configPath,
      }).preferences,
      cfg,
      now: opts.now,
    });
    const verdict =
      currentThreshold === null
        ? openSalienceGate(items.length)
        : gateFoldSet(items, currentThreshold);

    const stagedScores = new Map(staged.excluded.map((e) => [e.pref_id, e.score]));
    const currentExcluded = new Set(verdict.excluded.map((e) => e.pref_id));
    const scoreById = new Map(items.map((i) => [i.pref_id, i]));

    const newlyExcluded: DreamRetriageEntry[] = [];
    for (const entry of verdict.excluded) {
      if (stagedScores.has(entry.pref_id)) continue;
      newlyExcluded.push(
        Object.freeze({
          pref_id: entry.pref_id,
          path: entry.path,
          score: entry.score,
          staged_score: null,
        }),
      );
    }

    const newlyAdmitted: DreamRetriageEntry[] = [];
    const notes: string[] = [];
    for (const [prefId, stagedScore] of [...stagedScores].toSorted((a, b) =>
      a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
    )) {
      if (currentExcluded.has(prefId)) continue;
      const item = scoreById.get(prefId);
      if (item === undefined) {
        // Gone from the fold set entirely: reporting it as "newly
        // admitted" would claim the ladder will now fold a fact that no
        // longer exists.
        notes.push(`${prefId} was excluded at stage time and is no longer in the fold set`);
        continue;
      }
      newlyAdmitted.push(
        Object.freeze({
          pref_id: prefId,
          path: item.path,
          score: item.score.score,
          staged_score: stagedScore,
        }),
      );
    }
    if (staged.considered !== verdict.considered) {
      notes.push(
        `the fold set changed size: ${staged.considered} fact(s) at stage time, ${verdict.considered} now`,
      );
    }

    return Object.freeze({
      runId,
      stagedThreshold: staged.threshold,
      currentThreshold,
      changed:
        staged.threshold !== currentThreshold ||
        newlyAdmitted.length > 0 ||
        newlyExcluded.length > 0,
      considered: verdict.considered,
      admitted: verdict.admitted,
      newlyAdmitted: Object.freeze(newlyAdmitted),
      newlyExcluded: Object.freeze(newlyExcluded),
      notes: Object.freeze(notes),
    });
  });
}

/** Remove one staged bundle. True when it existed. */
export function discardDreamBundle(vault: string, place: DreamPlace, runId: string): boolean {
  requireDreamPlace(place, "discardDreamBundle");
  return withConfigFile(place.configPath, () => discardUnderConfig(vault, place, runId));
}

function discardUnderConfig(vault: string, place: DreamPlace, runId: string): boolean {
  const gate = assertStagedOwner(vault, place);
  return withStagedOwnerLock(vault, gate, () => {
    // Vault-identity write guard (context-integrity-gates, Unit J).
    assertLaneWrite(vault);
    if (!isValidRunId(runId)) return false;
    const dir = join(stagedRoot(vault), runId);
    if (!lanePageExists(vault, dir)) return false;
    removeLaneTree(vault, dir, defaultConfigSnapshotGate());
    return true;
  });
}

/** Staged + applied bundles of the brain `configPath` names, newest staged_at first. */
export function listDreamBundles(vault: string, configPath?: string): DreamBundleInfo[] {
  return withConfigFile(configPath, () => listUnderConfig(vault));
}

function listUnderConfig(vault: string): DreamBundleInfo[] {
  const out: DreamBundleInfo[] = [];
  for (const [root, status] of [
    [stagedRoot(vault), "staged"],
    [appliedRoot(vault), "applied"],
  ] as const) {
    for (const name of listLaneDirs(vault, root)) {
      const manifest = readManifest(vault, join(root, name));
      if (manifest === null) continue;
      out.push({
        runId: name,
        status,
        stagedAt: String(manifest["staged_at"] ?? ""),
        proposals: Number(manifest["proposals"] ?? 0),
        sources: Number(manifest["sources"] ?? 0),
      });
    }
  }
  return out.toSorted((a, b) => (a.stagedAt > b.stagedAt ? -1 : 1));
}
