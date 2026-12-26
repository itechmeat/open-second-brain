/**
 * The dream pass's mutation stage: turn a decided plan into disk state.
 *
 * One reason to change: the ORDER and mechanics of the writes. Nothing
 * here decides anything about the vault's contents — every choice was
 * already made by the planning stages. What this module owns is the
 * sequence that keeps the on-disk invariants true:
 *
 *   1. Write new unconfirmed preferences (so signal moves can find
 *      them).
 *   2. Apply refresh (counters, confidence, promotion) to existing
 *      preferences.
 *   3. Move retiring preferences out (after the refresh has had a
 *      chance to surface the most recent counters in the retired
 *      file). NOTE: refresh skips entries that will retire.
 *   4. Move consumed signals into `processed/`.
 *
 * Log emission is stage 5 and lives in `dream-report.ts`.
 *
 * Workrun checkpoints are emitted here rather than by the orchestrator
 * because a marker must mean "every durable effect attributed to that
 * phase is already on disk" — only the code that performs the writes
 * knows where that point is.
 */

import { legacyVaultOf } from "../brain/no-vault.ts";
import {
  isoSecondAt,
  MissingOperationError,
  withConfigFile,
  type PlatformDirsEnv,
} from "../paths/index.ts";
import type { Authority } from "../store/constants.ts";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";

import { renderPrefLink } from "../brain/wikilink.ts";
import { preferenceSlug, type PlanState } from "./dream-plan.ts";
import {
  SafeguardAbortError,
  SafeguardTimeoutError,
  type Safeguard,
} from "../brain/policy/index.ts";
import type { RefreshResult } from "./dream-refresh.ts";
import { sameFile } from "./dream-scan.ts";
import {
  requireDreamOperations,
  type DreamGatedRetireEntry,
  type DreamHost,
  type DreamOperations,
  type DreamReceiptBatch,
} from "./dream-types.ts";
import { WORKRUN_PHASE, type WorkrunHandle } from "./dream-workrun.ts";
import { CHAIN_DECAY_STALE_DAYS } from "./decay.ts";
import { appendLogEvent } from "../brain/log.ts";
import {
  assertOutsideCore,
  closedToWriters,
  archivedSignalPath,
  brainDirs,
  preferencePathOf,
  processedSignalPath,
  refusalOfWriters,
} from "../brain/paths.ts";
import { assertVaultIdentityForWrite } from "../brain/vault-identity.ts";
import { BRAIN_LOG_EVENT_KIND } from "../paths/index.ts";
import {
  BRAIN_PREFERENCE_STATUS,
  BRAIN_RETIRED_REASON,
  type BrainConfig,
  type BrainPreference,
  type BrainRetiredReason,
} from "../brain/types.ts";
import {
  atomicWriteFileSync,
  isFileAlreadyExists,
  renameWithRetry,
  unlinkWithRetry,
} from "../fs-atomic.ts";
import { parseFrontmatter, parseFrontmatterText } from "../vault.ts";
import {
  configuredStore,
  holdStoreEntities,
  readStoreEntities,
  type HeldEntities,
  type StorePreference,
} from "../store/read/store-entities.ts";
import { markEvents, preferenceTouchedSince, type EventsMark } from "../store/read/events-mark.ts";
import type { CheckedRuleEntry } from "../rules/index.ts";
import { REMOTE_DENY_VISIBILITY_TOKEN } from "../paths/index.ts";
import type { WindowContext, WindowEvidence } from "./replay/window.ts";
import { effectId } from "./replay/ledgers.ts";
import { preferenceEffectKey } from "./replay/plan.ts";

/**
 * The authority of every dream write under brain store dual writes: dream
 * is an automatic pass, so it decides as an agent even when an operator
 * started it from the CLI.
 */
const DREAM_AUTHORITY = "agent" satisfies Authority;

const DAY_MS = 24 * 3600 * 1000;

/** Agent of record when the caller declared no name. */
const DEFAULT_DREAM_AGENT = "dream";

export interface DreamApplyInput {
  /** The rules operations the plan is written with. */
  readonly operations: DreamOperations;
  /** The policy operations the module reads from its caller. */
  readonly policy: import("../rules/index.ts").RuleCallerPort;
  /** The machine config path host or entry code resolved. */
  readonly configPath: string;
  readonly vault: string | null;
  /** Platform directories of the host, forwarded to preference writes. */
  readonly platformDirsEnv: PlatformDirsEnv;
  /** The warning sink of the caller for the permissions document read. */
  readonly warn?: ((path: string, field: string, message: string) => void) | undefined;
  /** The host record of the pass: enrichment, receipts and the warning lines. */
  readonly host: DreamHost;
  readonly cfg: BrainConfig;
  readonly plan: PlanState;
  readonly refresh: RefreshResult;
  readonly window: WindowContext<WindowEvidence>;
  /** Identity threaded into edit-history and decision receipts. */
  readonly agentName: string | undefined;
  /** `[[Brain/log/<date>]]`, stamped as `retired_by` on each move. */
  readonly wikilinkToRun: string;
  /** Resolved `dream.heal_enrich` gate for this run. */
  readonly healEnrichEnabled: boolean;
  /**
   * The pass's cooperative deadline, forwarded to the one sub-unit here
   * that is unbounded in the vault's size: the opt-in heal enrichment,
   * which reads and rewrites every user page outside `Brain/`. Nothing
   * else in this module iterates over anything but the decided plan, so
   * nothing else needs it.
   */
  readonly safeguard?: Safeguard;
  readonly workrun: WorkrunHandle | null;
  /**
   * The window a replay applies (`dream-replay/`): a new preference is
   * written under the window's effect id as its idempotency key, so a
   * resumed window writes it once, and the chain-decay event carries its
   * effect id.
   */
  readonly effectWindow?: string;
}

/** One planned retire the apply step could not write. */
export interface FailedRetire {
  readonly slug: string;
  readonly reason: string;
}

/** What the retire step did. */
type RetireOutcome = Pick<DreamApplyResult, "gatedRetires" | "failedRetires" | "retiredIds">;

export interface DreamApplyResult {
  /** Signal ids actually moved into `processed/`. */
  readonly moved: string[];
  /** Signal ids actually moved into `inbox/archived/`. */
  readonly archived: string[];
  /** Retires the destructive-from-confirmed gate declined. */
  readonly gatedRetires: DreamGatedRetireEntry[];
  /** Retires that could not be written, with why; the rules stay active. */
  readonly failedRetires: ReadonlyArray<FailedRetire>;
  /** `ret-*` ids by slug, where the retired page took another name than `ret-<slug>`. */
  readonly retiredIds: ReadonlyMap<string, string>;
  /** User pages the opt-in heal phase enriched. */
  readonly healEnriched: number;
}

/**
 * Signal ids a dry run WOULD move. Reported so the caller's summary is
 * accurate without touching disk.
 */
export function plannedSignalMoveIds(plan: PlanState): string[] {
  return Array.from(plan.signalsToMove.values(), (sig) => sig.id);
}

/** Signal ids a dry run WOULD archive; the archive step's dry-run count. */
export function plannedSignalArchiveIds(plan: PlanState): string[] {
  return Array.from(plan.signalsToArchive.values(), (sig) => sig.id);
}

/** Turns the plan into disk state, in the brain `input.configPath` names. */
export function applyDreamPlan(input: DreamApplyInput): DreamApplyResult {
  const operations = requireDreamOperations(input?.operations, "applyDreamPlan");
  return withConfigFile(input.configPath, () => applyUnderConfig(input, operations));
}

function applyUnderConfig(input: DreamApplyInput, operations: DreamOperations): DreamApplyResult {
  const { vault, cfg, plan, refresh, wikilinkToRun, workrun } = input;
  const now = input.window.instant;
  const agent = input.agentName ?? DEFAULT_DREAM_AGENT;

  // This module renames signal files directly, so it owes the vault-identity
  // assertion on its own entry rather than trusting whoever called it. The
  // check is an idempotent in-memory pin and the caller's `openWorkrun` has
  // already satisfied it for this root, so it never fires twice in anger.
  // With no vault the store writes check the store identity (D14 item 13).
  if (vault !== null) assertVaultIdentityForWrite(vault);

  const closed = closedRules(operations, vault, input.configPath, (message) =>
    input.host.writeWarning(`warning: ${message}\n`),
  );
  closed.leaveNew(plan);
  takeOut(plan.crossTopicRules, (rule) => closed.isClosed(rule.slug));
  closed.leaveRefreshed(refresh, closed.leaveExpired(plan));
  settleSignalNames(input);

  // Each rewrite's confidence receipt is written right after it, so a pass
  // stopped at its deadline between two rewrites still leaves the receipt
  // of every band change it wrote (the next pass sees the new band and
  // plans no receipt for it); the rest are written after the loop.
  const receipts = confidenceReceipts(input, agent);
  writePreferences(input, agent, receipts);
  receipts.rest();

  // Synthesize is durable here and nowhere earlier: every new
  // unconfirmed preference, every refreshed preference and every
  // confidence receipt has landed. `promote_complete` is the pre-F2
  // name for the same writes, so it moves with it rather than being
  // left behind claiming a batch that had not started.
  workrun?.checkpoint(WORKRUN_PHASE.promoteComplete);
  workrun?.checkpoint(WORKRUN_PHASE.synthesizeComplete);

  const retires = executeRetires(input);

  // Every planned retire has been moved (or explicitly gated) by here.
  workrun?.checkpoint(WORKRUN_PHASE.retireComplete);

  const moved = moveConsumedSignals(input);
  const archived = archiveStaleSignals(input);
  const healEnriched = input.healEnrichEnabled
    ? runHealEnrichmentSafely(vault, input.safeguard, input.host)
    : 0;

  // Heal's second half (the optional enrichment) is durable here; its
  // first half was the retire loop above. The marker sits at the later
  // of the two, so it is never a claim about work still to come.
  workrun?.checkpoint(WORKRUN_PHASE.healComplete);

  return { moved, archived, ...retires, healEnriched };
}

/** By slug, the rules that would leave with this pass and stay because their page is closed. */
type LeftRules = ReadonlySet<string>;

/** What a pass leaves out because the page of a rule is closed to writers. */
export interface ClosedRules {
  /** Whether the page of `pref-<slug>` is closed; a closed one is named once. */
  readonly isClosed: (slug: string) => boolean;
  /** New rules out of the plan; their signals and the rules they replace stay, and those it answers. */
  readonly leaveNew: (plan: PlanState) => LeftRules;
  /**
   * Rewritten rules out of the plan, with their confirmations, and those of
   * the rules in `expired`, whose rewriting the plan of retires took out.
   */
  readonly leaveRefreshed: (refresh: RefreshResult, expired: LeftRules) => void;
  /** Rules whose time is over out of the plan, by slug: a page that is closed cannot be moved either. */
  readonly leaveExpired: (plan: PlanState) => LeftRules;
}

/** Warning code of a rule a pass left out because its page is closed. */
export const CLOSED_RULE_CODE = "closed-rule-page";

/**
 * Take the rules whose page is closed to writers out of a pass, each named
 * to `warn`, so that the others are written. The plan asks before the
 * `changed` gate, so a page that stays closed costs no snapshot and no log
 * entry, and a dry run shows what the pass does; the apply asks again for a
 * page closed since a frozen plan. Pages on disk only: a preference the
 * store holds has no place there.
 */
export function closedRules(
  operations: DreamOperations,
  vault: string | null,
  configPath: string,
  warn: (message: string) => void,
): ClosedRules {
  const named = new Map<string, boolean>();
  const pages = vault !== null && !operations.preferencesStoreOnly(vault, configPath);
  const isClosed = (slug: string): boolean => {
    if (vault === null || !pages) return false;
    const known = named.get(slug);
    if (known !== undefined) return known;
    const refusal = refusalOfWriters(vault, preferencePathOf(vault, slug));
    if (refusal !== null) warn(`pref-${slug} was not written: ${refusal}`);
    named.set(slug, refusal !== null);
    return refusal !== null;
  };
  return {
    isClosed,
    leaveNew(plan) {
      // Where the page of the replaced rule is closed both would be active.
      const stays = new Set(
        plan.retires
          .filter(({ slug, reason }) => reason === BRAIN_RETIRED_REASON.rebutted && isClosed(slug))
          .map(({ slug, principle }) => renderPrefLink({ id: `pref-${slug}`, principle })),
      );
      const left = takeOut(
        plan.newUnconfirmed,
        ({ slug, supersedes }) =>
          isClosed(slug) || (supersedes !== undefined && stays.has(supersedes)),
      );
      const kept = left.flatMap(({ evidencedBy, supersedes }) => {
        for (const link of evidencedBy) plan.signalsToMove.delete(link.slice(2, -2));
        return takeOut(
          plan.retires,
          ({ slug, principle, reason }) =>
            reason === BRAIN_RETIRED_REASON.rebutted &&
            supersedes === renderPrefLink({ id: `pref-${slug}`, principle }),
        );
      });
      return new Set(kept.map(({ slug }) => slug));
    },
    leaveRefreshed(refresh, expired) {
      const closed = [...refresh.updated.keys()].filter(isClosed);
      for (const slug of [...closed, ...expired]) {
        refresh.updated.delete(slug);
        refresh.confirmed.delete(slug);
        takeOut(refresh.bandDrops, (drop) => drop.id === `pref-${slug}`);
      }
    },
    leaveExpired(plan) {
      const expired = ({ slug, reason }: { slug?: string; reason: BrainRetiredReason }): boolean =>
        reason !== BRAIN_RETIRED_REASON.rebutted && slug !== undefined && isClosed(slug);
      takeOut(plan.retainPinned, expired);
      return new Set(takeOut(plan.retires, expired).map(({ slug }) => slug));
    },
  };
}

/** Remove the entries of `list` that `leaves` picks, and return them. */
function takeOut<T>(list: T[], leaves: (entry: T) => boolean): T[] {
  const left = list.filter(leaves);
  if (left.length > 0)
    list.splice(0, list.length, ...list.filter((entry) => !left.includes(entry)));
  return left;
}

/**
 * Steps 1 and 2: create the freshly-promoted preferences, then rewrite
 * the refreshed ones.
 *
 * Edit-history (F4): every dream-pass write records its content
 * before/after so a preference's evolution stays auditable. The agent of
 * record is whoever invoked the dream run.
 *
 * v0.12.0 Brain Integrity Suite: both loops route through
 * `writePreferenceTxn` so `_revision` auto-stamps and `_content_hash`
 * lands automatically on confirmed promotions. The empty expectations
 * array is deliberate - dream's plan-time logic has already decided to
 * proceed; the txn just owns the bookkeeping.
 */
function writePreferences(
  input: DreamApplyInput,
  agent: string,
  receipts: ConfidenceReceipts,
): void {
  const { operations, vault, cfg, plan, refresh } = input;
  const now = input.window.instant;
  const historyOpts = { agent, now: () => now };

  for (const np of plan.newUnconfirmed) {
    // Fresh pref has no apply-evidence yet; recentApplied/recentViolated
    // start empty and stay so until the next dream pass after the
    // first `brain_apply_evidence` event.
    operations.writePreferenceTxn(
      vault,
      {
        slug: np.slug,
        topic: np.topic,
        principle: np.principle,
        created_at: isoSecondAt({ nowMs: now.getTime() }),
        unconfirmed_until: isoSecondAt({
          nowMs: addDays(now, cfg.dream.unconfirmed_window_days).getTime(),
        }),
        status: BRAIN_PREFERENCE_STATUS.unconfirmed,
        evidenced_by: np.evidencedBy,
        // No evidence yet → Wilson lower bound on (0, 0) is 0. Pre-
        // seed the field so refresh on the next pass does not have
        // to treat `null` as "needs update" (which would lift
        // `changed: false` no-ops into spurious rewrites).
        confidence_value: 0,
        recentApplied: [],
        recentViolated: [],
        ...(np.scope ? { scope: np.scope } : {}),
        // The scope is read back from stored signals: a legacy value
        // must not abort the pass (see `lenientScopeTags`).
        lenientScopeTags: true,
        ...(np.supersedes ? { supersedes: np.supersedes } : {}),
        // F5: bi-temporal validity extracted from the source signal.
        ...(np.valid_from ? { valid_from: np.valid_from } : {}),
        ...(np.valid_until ? { valid_until: np.valid_until } : {}),
        // The strictest visibility of the records it was drafted from.
        ...(np.visibility.length > 0 ? { visibility: np.visibility } : {}),
        ...(input.effectWindow !== undefined
          ? { idempotency_key: preferenceEffectKey(input.effectWindow, np.slug) }
          : {}),
      },
      [],
      {
        overwrite: false,
        authority: DREAM_AUTHORITY,
        policy: input.policy,
        platformDirsEnv: input.platformDirsEnv,
        configPath: input.configPath,
        warn: input.warn,
      },
      historyOpts,
    );
  }

  // Cross-topic rule promotion (t_642bc2b8): the planned rule is an
  // ordinary unconfirmed preference through the same txn chokepoint -
  // `inferred` provenance plus the evidence wikilinks and `related`
  // lineage are what make it a promotion rather than a new claim.
  // `overwrite: false` like the topic plan: the planner's content-slug
  // dedup already decided the file is new, and a surprise collision
  // must fail loudly rather than clobber.
  for (const ct of plan.crossTopicRules) {
    operations.writePreferenceTxn(
      vault,
      {
        slug: ct.slug,
        topic: ct.topic,
        principle: ct.principle,
        created_at: isoSecondAt({ nowMs: now.getTime() }),
        unconfirmed_until: isoSecondAt({
          nowMs: addDays(now, cfg.dream.unconfirmed_window_days).getTime(),
        }),
        status: BRAIN_PREFERENCE_STATUS.unconfirmed,
        evidenced_by: ct.evidencedBy,
        // No evidence yet, matching the topic plan's pre-seeding.
        confidence_value: 0,
        recentApplied: [],
        recentViolated: [],
        provenance: "inferred",
        related: ct.related,
        // The strictest visibility of the sources (review finding 63):
        // the rule restates a source's principle verbatim, so it may
        // never land at default visibility behind a restricted source.
        // Written only when non-empty, like the topic plan's stamp.
        ...(ct.visibility.length > 0 ? { visibility: ct.visibility } : {}),
        // The sources' shared owner token, so owner-scoped recall keeps
        // the rule as private as its sources; ownerless rules omit it.
        ...(ct.owner ? { owner: ct.owner } : {}),
        ...(input.effectWindow !== undefined
          ? { idempotency_key: preferenceEffectKey(input.effectWindow, ct.slug) }
          : {}),
      },
      [],
      {
        overwrite: false,
        authority: DREAM_AUTHORITY,
        policy: input.policy,
        platformDirsEnv: input.platformDirsEnv,
        configPath: input.configPath,
        warn: input.warn,
      },
      historyOpts,
    );
  }

  for (const update of refresh.updated.values()) {
    // Between rewrites: each is a whole write of one preference that the
    // next pass plans again from what is on disk, so a pass past its
    // deadline stops here with what it wrote kept, rather than after the
    // last of hundreds of rewrites on a migrated store.
    input.safeguard?.checkpoint();
    // Rebuild the evidence slice from the log on every pass so the
    // pref body stays in sync with the counters even when the
    // counters themselves stayed put (e.g. dropping the
    // v0.9.x placeholder body during a no-counter-change run).
    const ev = input.window.evidence.lookup(update.slug, {
      sinceIso: update.created_at,
    });
    // The freshness trend was classified at PLAN time (planRefresh)
    // so the no-op pre-flight rendered these exact bytes.
    operations.writePreferenceTxn(
      vault,
      {
        slug: update.slug,
        topic: update.topic,
        principle: update.principle,
        created_at: update.created_at,
        unconfirmed_until: update.unconfirmed_until,
        status: update.status,
        evidenced_by: update.evidenced_by,
        confirmed_at: update.confirmed_at,
        applied_count: update.applied_count,
        violated_count: update.violated_count,
        last_evidence_at: update.last_evidence_at,
        confidence: update.confidence,
        confidence_value: update.confidence_value,
        pinned: update.pinned,
        recentApplied: ev.applied,
        recentViolated: ev.violated,
        ...(update.freshness_trend !== undefined
          ? { freshness_trend: update.freshness_trend }
          : {}),
        // Derived-fact fields (finding 77): the update carries a promoted
        // rule's provenance and lineage through its counter changes, in
        // the same render position the writer uses, so the bytes match
        // the no-op pre-flight and the fields survive every rewrite.
        ...(update.provenance !== undefined ? { provenance: update.provenance } : {}),
        ...(update.related !== undefined && update.related.length > 0
          ? { related: update.related }
          : {}),
        // The record's `visibility:` tokens (review round 2), threaded like
        // provenance and related: the update write is the only thing that
        // keeps the line on a restricted rule through its counter changes,
        // and the no-op pre-flight needs the input to carry it to match the
        // bytes on disk. Written only when non-empty, like every stamp.
        ...(update.visibility !== undefined && update.visibility.length > 0
          ? { visibility: update.visibility }
          : {}),
        ...(update.scope ? { scope: update.scope } : {}),
        lenientScopeTags: true,
      },
      [],
      {
        overwrite: true,
        authority: DREAM_AUTHORITY,
        policy: input.policy,
        platformDirsEnv: input.platformDirsEnv,
        configPath: input.configPath,
        warn: input.warn,
      },
      historyOpts,
    );
    receipts.of(update.slug);
  }
}

/**
 * Belief lifecycle suite (B4): the preference-confidence update path
 * emits a decision-change receipt for each material confidence band
 * change captured this pass. `bandDrops` is the existing, already-
 * computed set of material weakenings (a band actually dropped), so
 * this rides on data the refresh already produced without touching its
 * byte-identical no-op guarantees. The receipt's idempotency key
 * (subject + before + after) makes a re-run a no-op. Fail-soft.
 */
interface ConfidenceReceipts {
  /** Write the receipts of preference `slug`'s band changes, once. */
  of(slug: string): void;
  /** Write every receipt not yet written. */
  rest(): void;
}

/**
 * The pass's confidence receipts, written through one receipts batch: the
 * ledger is read once for the whole pass, not once per drop. That widens
 * the idempotency window from one receipt to the whole pass: another
 * writer appending the same receipt (subject, before and after) while the
 * pass runs is not seen, so the worst case is one duplicate ledger line,
 * which every reader dedupes by its idempotency key.
 */
function confidenceReceipts(input: DreamApplyInput, agent: string): ConfidenceReceipts {
  const { vault, refresh, host, configPath } = input;
  const now = input.window.instant;
  // Decision-change receipts are a vault lane until the decisions lane has
  // a record kind (design D14 item 2); with no vault they are not written.
  const pending = vault === null ? [] : [...refresh.bandDrops];
  let batch: DreamReceiptBatch | null = null;
  const write = (d: RefreshResult["bandDrops"][number]): void => {
    const before = `confidence:${d.previous}${d.previous_value !== null ? `(${d.previous_value.toFixed(2)})` : ""}`;
    const after = `confidence:${d.next}(${d.next_value.toFixed(2)})`;
    try {
      batch ??= host.openReceiptBatch(vault!);
      batch.append({
        subject: d.id,
        before,
        after,
        confidenceDelta: d.previous_value !== null ? d.next_value - d.previous_value : null,
        actor: agent,
        rationale: `applied ${d.applied} / violated ${d.violated}`,
        reasonCode: "confidence-refresh",
        ts: now.toISOString(),
        configPath,
      });
    } catch (err) {
      if (err instanceof MissingOperationError) throw err;
      // Accountability mirror is best-effort; the refreshed preference
      // bytes remain authoritative.
    }
  };
  const take = (match: (d: RefreshResult["bandDrops"][number]) => boolean): void => {
    for (let i = 0; i < pending.length;) {
      if (match(pending[i]!)) write(pending.splice(i, 1)[0]!);
      else i += 1;
    }
  };
  return {
    of: (slug) => take((d) => d.id === `pref-${slug}`),
    rest: () => take(() => true),
  };
}

/** Step 3: move each planned retire into `retired/`, honouring the evidence gate. */
function executeRetires(input: DreamApplyInput): RetireOutcome {
  const { operations, vault, cfg, plan, wikilinkToRun, window, safeguard, effectWindow } = input;
  const { writeWarning } = input.host;
  const now = window.instant;
  // v0.12.0 Brain Integrity Suite: declined retires accumulate here.
  // Always an array (even when no gate is configured) so the eventual
  // DreamRunSummary.gated_retires field is consistently shaped.
  const gatedRetires: DreamGatedRetireEntry[] = [];
  const failedRetires: FailedRetire[] = [];
  const retiredIds = new Map<string, string>();
  const gateThreshold = cfg.retire.confirmed_evidence_min_threshold;
  // The store's fold is read once for the whole loop, not once per retire:
  // a retire changes only its own preference, and that one is noted here,
  // so the snapshot answers every later slug as a fresh read would. What
  // it does not see is another machine's record that arrives while the
  // loop runs, so before each retire the bytes appended to the `events`
  // shards since the snapshot are checked for a record about that
  // preference, and when one is there the fold is read afresh (below).
  // The evidence gate keeps reading the snapshot: its counters decide
  // only whether to skip, never what to write.
  const held = heldPreferences(operations, vault, input.configPath);
  const retiredHere = new Set<string>();

  for (const r of plan.retires) {
    // Between retires, like the rewrites above: a retire not reached is
    // planned again by the next pass.
    safeguard?.checkpoint();
    const fromPath = preferencePathOf(vault, r.slug);
    // The page on an unswitched machine, the store's fold once switched.
    if (
      held === null ? !existsSync(fromPath) : !held.entries.has(r.slug) || retiredHere.has(r.slug)
    ) {
      continue;
    }
    // v0.12.0 Brain Integrity Suite: destructive-from-confirmed gate.
    // When the operator has set retire.confirmed_evidence_min_threshold,
    // refuse to retire a confirmed (unpinned) pref whose accumulated
    // evidence count is below the configured floor. Operator-initiated
    // retires bypass.
    if (gateThreshold !== undefined && gateThreshold > 0) {
      try {
        // From the loop's snapshot when the store holds it: loading it
        // again would rebuild the fold after the previous retire's append.
        const entry = held?.entries.get(r.slug);
        const existing =
          entry !== undefined
            ? operations.preferenceFromStoreEntry(vault, r.slug, entry)
            : operations.loadPreference(vault, r.slug);
        if (existing !== null && shouldGateRetireFromConfirmed(existing, r.reason, gateThreshold)) {
          gatedRetires.push({
            pref_id: existing.id,
            topic: existing.topic,
            applied_count: existing.applied_count,
            violated_count: existing.violated_count,
            threshold: gateThreshold,
            attempted_reason: r.reason,
          });
          continue;
        }
      } catch (err) {
        if (err instanceof MissingOperationError) throw err;
        // Parse failure - fall through to the normal retire path
        // (moveToRetired will surface the error through the warning below).
      }
    }
    // The entry the retire writes from: the snapshot's, unless a record
    // about this preference arrived since the snapshot (another machine's
    // removal or retire, a person's edit), or the check cannot tell; then
    // the fold is read afresh, and a preference no longer active is left
    // alone. A stale entry would otherwise propose, with the snapshot's
    // fields, that a removed preference exists again.
    // The snapshot's entry is handed on with its mark, so the retire
    // proves it current again where it decides (`rule-state-place.ts`);
    // a fresh one is not: the retire reads it again (from the cache).
    let storeEntry: CheckedRuleEntry | undefined;
    const snapshot = held?.entries.get(r.slug);
    if (held !== null && snapshot !== undefined) {
      const touched =
        held.mark === null ? null : preferenceTouchedSince(held.mark, `pref-${r.slug}`);
      if (touched !== false) {
        const fresh = operations.storePreferenceEntry(r.slug);
        if (fresh === undefined || operations.isRetiredEntry(fresh)) continue;
      } else if (held.mark !== null) {
        storeEntry = { entry: snapshot, mark: held.mark };
      }
    }
    try {
      const createdAt = window.signals.preferences.find(
        (entry) => entry.pref.id === `pref-${r.slug}`,
      )?.pref.created_at;
      const evidence = window.evidence.lookup(r.slug, { sinceIso: createdAt ?? "" });
      const { id } = operations.moveToRetired(vault, fromPath, r.reason, {
        now,
        keepRetired: true,
        authority: DREAM_AUTHORITY,
        retired_by: wikilinkToRun,
        evidenceApplied: evidence.applied,
        evidenceViolated: evidence.violated,
        ...(r.supersededBy ? { superseded_by: r.supersededBy } : {}),
        ...(storeEntry !== undefined ? { storeEntry } : {}),
      });
      retiredHere.add(r.slug);
      if (id !== `ret-${r.slug}`) retiredIds.set(r.slug, id);
      // Belief lifecycle suite (A4): record the accelerated retirement of
      // a low-recall superseded ancestor as a dedicated audit event.
      if (r.chainDecay) {
        appendLogEvent(vault, {
          timestamp: isoSecondAt({ nowMs: now.getTime() }),
          eventType: BRAIN_LOG_EVENT_KIND.chainDecay,
          body: {
            preference: `[[${id}]]`,
            reason: r.reason,
            stale_days: String(CHAIN_DECAY_STALE_DAYS),
            ...(effectWindow !== undefined
              ? {
                  window: effectWindow,
                  effect: effectId(effectWindow, BRAIN_LOG_EVENT_KIND.chainDecay, `[[${id}]]`),
                }
              : {}),
          },
        });
      }
    } catch (err) {
      if (err instanceof MissingOperationError) throw err;
      // The rule is still active: the run reports the retire as failed,
      // with the cause, and never as done. A retire that landed and only
      // lost its chain-decay event is done.
      if (!retiredHere.has(r.slug)) {
        failedRetires.push({ slug: r.slug, reason: (err as Error).message });
      }
      writeWarning(`warning: retire stale pref ${r.slug} failed: ${(err as Error).message}\n`);
    }
  }
  return { gatedRetires, failedRetires, retiredIds };
}

/**
 * The slugs of the active preferences the store's fold holds, read once;
 * `null` on an unswitched machine, where each page is asked on disk.
 */
function heldPreferences(
  operations: DreamOperations,
  vault: string | null,
  configPath: string,
): HeldPreferences | null {
  if (!operations.preferencesStoreOnly(vault, configPath)) return null;
  // Marked before the read: a record that lands between the two is seen as
  // appended since, so it is checked rather than missed.
  const store = configuredStore(configPath);
  const mark = store === null ? null : markEvents(store);
  const entries = new Map<string, StorePreference>();
  for (const [id, entry] of readStoreEntities(configPath)?.preferences ?? []) {
    if (!id.startsWith("pref-") || !entry.state.exists || operations.isRetiredEntry(entry))
      continue;
    entries.set(id.slice("pref-".length), entry);
  }
  return { entries, mark };
}

/** The loop's snapshot of the active preferences, and where the `events` shards ended when it was read. */
interface HeldPreferences {
  readonly entries: ReadonlyMap<string, StorePreference>;
  readonly mark: EventsMark | null;
}

/** An `id` line as the frontmatter parser accepts it: indented, or with a space before the colon. */
const ID_LINE_RE = /^([ \t]*id[ \t]*:)[^\r\n]*/gm;

/** The page with its frontmatter's `id` line naming `id`; the rest of the text stays as it is. */
function withSignalId(text: string, id: string): string {
  // The parser decides which line counts: the last one of the frontmatter,
  // never one of the body.
  for (const line of text.matchAll(ID_LINE_RE)) {
    const end = line.index + line[0].length;
    const renamed = `${text.slice(0, line.index)}${line[1]} ${id}${text.slice(end)}`;
    if (parseFrontmatterText(renamed)[0]["id"] === id) return renamed;
  }
  throw new Error("its frontmatter has no id line that can be changed");
}

/** Why a planned free name cannot be used after all. */
const NAME_TAKEN = "the name was taken since the scan";

/** Why a page that was given its new id does not get its new name. */
const PAGE_CHANGED = "the page changed while it was renamed";

/** Remove a claimed name while it is still the empty page the claim made. */
function releaseSignalName(path: string): void {
  if (existsSync(path) && statSync(path).size === 0) unlinkWithRetry(path);
}

/** The page under its new id and name; the signal as planned when it needs none. */
function settleSignalName<T extends { readonly id: string; readonly path: string }>(
  vault: string,
  sig: T,
): T {
  if (basename(sig.path) === `${sig.id}.md`) return sig;
  try {
    assertOutsideCore(vault, sig.path);
    const text = readFileSync(sig.path, "utf8");
    // A page renamed by hand carries the planned id already.
    if (parseFrontmatterText(text)[0]["id"] === sig.id) return sig;
    const path = join(brainDirs(vault).inbox, `${sig.id}.md`);
    const mode = statSync(sig.path).mode & 0o7777;
    const renamed = withSignalId(text, sig.id);
    // An empty page claims the name, so the signal itself never has two.
    try {
      closeSync(openSync(path, "wx", mode));
    } catch (err) {
      if (!isFileAlreadyExists(err)) throw err;
      throw new Error(NAME_TAKEN, { cause: err });
    }
    let rewritten = false;
    try {
      atomicWriteFileSync(sig.path, renamed, { expectBefore: text, mode, exactMode: true });
      rewritten = true;
      renameWithRetry(sig.path, path, {}, () => {
        if (existsSync(path) && statSync(path).size > 0) throw new Error(NAME_TAKEN);
        // Another writer's page has not the new id: it stays where it is, and
        // nothing of this pass is left in it to restore.
        if (readFileSync(sig.path, "utf8") !== renamed) {
          rewritten = false;
          throw new Error(PAGE_CHANGED);
        }
      });
    } catch (err) {
      try {
        try {
          if (rewritten) {
            atomicWriteFileSync(sig.path, text, { expectBefore: renamed, mode, exactMode: true });
          }
        } finally {
          releaseSignalName(path);
        }
      } catch (rollbackErr) {
        throw new Error(
          `${(err as Error).message}; the rename could not be rolled back: ${(rollbackErr as Error).message}`,
          { cause: err },
        );
      }
      throw err;
    }
    return { ...sig, path };
  } catch (err) {
    throw new Error(
      `dream: signal ${basename(sig.path)} could not be renamed to ${sig.id}: ${(err as Error).message}`,
      { cause: err },
    );
  }
}

/**
 * Give each planned signal the scan named afresh (`withFreeSignalIds`) its
 * new page in the inbox, id and file name alike, before a rule cites it.
 * An empty page claims the name exclusively, the id changes, and one rename
 * puts the signal over the claim: a pass stopped at any point leaves one
 * page of the signal and at most the empty claim, which a scan reports as
 * unreadable. After the id changed, the next pass moves a consumed signal by
 * its id; an archived one keeps the file name it has, as every archive does.
 *
 * A consumed signal that cannot be renamed stops the pass here, before any
 * rule is written: a rule must not cite an id no signal has. No rule cites
 * a signal that is only archived, so that one is reported and stays in the
 * inbox, as every failed archive move does.
 */
function settleSignalNames(input: DreamApplyInput): void {
  const { operations, vault, plan } = input;
  const { writeWarning } = input.host;
  if (vault === null || operations.signalsStoreOnly(vault, input.configPath)) return;
  for (const [key, sig] of plan.signalsToMove) {
    plan.signalsToMove.set(key, settleSignalName(vault, sig));
  }
  for (const [key, sig] of plan.signalsToArchive) {
    try {
      plan.signalsToArchive.set(key, settleSignalName(vault, sig));
    } catch (err) {
      plan.signalsToArchive.delete(key);
      writeWarning(`warning: ${(err as Error).message}; left in the inbox\n`);
    }
  }
}

/**
 * Step 4: move every consumed signal out of `inbox/`. On a store-only
 * machine (task 2.10) a move is a `signal-state` record (`consumed`) and no
 * file moves; an unswitched machine renames the file and dual-writes the
 * record.
 */
function moveConsumedSignals(input: DreamApplyInput): string[] {
  const { operations, vault, plan } = input;
  const { writeWarning } = input.host;
  const moved: string[] = [];
  const storeOnly = operations.signalsStoreOnly(vault, input.configPath);
  // Held across the moves: recording one signal's move does not change
  // whether another is live or private, and each append would otherwise
  // rebuild the fold to judge the next one. Another writer's change reads
  // the store again (`holdStoreEntities`).
  const held = storeOnly ? holdStoreEntities(input.configPath) : null;
  if (held !== null) {
    return storeSignalMoves(
      input,
      plan.signalsToMove.values(),
      held,
      "consumed",
      "move signal",
      "to processed/",
    );
  }
  for (const sig of plan.signalsToMove.values()) {
    // The legacy destination, resolved only by the legacy move.
    const dest = (): string =>
      processedSignalPath(legacyVaultOf(vault, "moveConsumedSignals"), sig.date, sig.slug);
    try {
      // Judged before the move, from the page the scan read.
      const meta = storeOnly ? undefined : readFrontmatterOf(sig.path);
      operations.routeSignalState({
        vault,
        id: sig.id,
        state: "consumed",
        authority: DREAM_AUTHORITY,
        legacyFrontmatter: meta,
        legacy: () => {
          assertOutsideCore(legacyVaultOf(vault, "moveConsumedSignals"), sig.path);
          assertOutsideCore(legacyVaultOf(vault, "moveConsumedSignals"), dest());
          // Another device's page that arrived since the scan: the next
          // pass finds a free name; this one replaces nothing.
          if (existsSync(dest()) && !sameFile(sig.path, dest())) {
            throw new Error(`${basename(dest())} holds another signal; left in the inbox`);
          }
          renameWithRetry(sig.path, dest());
        },
      });
      moved.push(sig.id);
    } catch (err) {
      if (err instanceof MissingOperationError) throw err;
      // Best-effort: a missing source signal (already moved) is
      // benign on rerun. Still surface so a real I/O issue is visible.
      writeWarning(
        `warning: move signal ${sig.id} to processed/ failed: ${(err as Error).message}\n`,
      );
    }
  }
  return moved;
}

/**
 * Step 4b: move every signal the archive policy selected (see
 * `signal-archive.ts`) from `inbox/` to `inbox/archived/`, byte for byte.
 *
 * Never overwrites: a destination that exists is left alone and the signal
 * stays in the inbox (the planner already skips names it saw in the
 * archive; this covers a file that appeared since the scan). A failed move
 * is reported and the signal stays where it was, so a rerun picks it up.
 *
 * On a store-only machine (task 2.10) the archive is a `signal-state`
 * record (`archived`); no folder is created and no file moves.
 *
 * No deadline checkpoint inside the loop, like the processed/ move above: a
 * pass stopped half way would leave archived files the run's log never
 * names. The pass's own post-mutation checkpoint follows immediately.
 */
function archiveStaleSignals(input: DreamApplyInput): string[] {
  const { operations, vault, plan } = input;
  const { writeWarning } = input.host;
  const archived: string[] = [];
  if (plan.signalsToArchive.size === 0) return archived;
  const storeOnly = operations.signalsStoreOnly(vault, input.configPath);
  const held = storeOnly ? holdStoreEntities(input.configPath) : null;
  if (held !== null) {
    return storeSignalMoves(
      input,
      plan.signalsToArchive.values(),
      held,
      "archived",
      "archive signal",
      "to inbox/archived/",
    );
  }
  // The legacy destination, resolved only off the store-only path.
  const archivedPath = (path: string): string =>
    archivedSignalPath(legacyVaultOf(vault, "archiveStaleSignals"), basename(path));
  if (!storeOnly) {
    const root = legacyVaultOf(vault, "archiveStaleSignals");
    const { archived: folder } = brainDirs(root);
    // Without it every move below is refused and reported by itself.
    if (!closedToWriters(root, folder)) mkdirSync(folder, { recursive: true });
  }
  for (const sig of plan.signalsToArchive.values()) {
    try {
      const dest = archivedPath(sig.path);
      if (existsSync(dest)) {
        writeWarning(
          `warning: archive signal ${sig.id}: ${basename(dest)} already exists in ` +
            `inbox/archived/; left in the inbox\n`,
        );
        continue;
      }
      operations.routeSignalState({
        vault,
        id: sig.id,
        state: "archived",
        authority: DREAM_AUTHORITY,
        legacyFrontmatter: storeOnly ? undefined : readFrontmatterOf(sig.path),
        legacy: () => {
          const root = legacyVaultOf(vault, "archiveStaleSignals");
          assertOutsideCore(root, sig.path);
          assertOutsideCore(root, dest);
          renameWithRetry(sig.path, dest);
        },
      });
      archived.push(sig.id);
    } catch (err) {
      if (err instanceof MissingOperationError) throw err;
      writeWarning(
        `warning: archive signal ${sig.id} to inbox/archived/ failed: ${(err as Error).message}\n`,
      );
    }
  }
  return archived;
}

/**
 * The store-only moves of steps 4 and 4b: the live signals' records in
 * batches (`writeStoreSignalStates`), one clock write and one synced
 * write per shard per batch instead of two synced writes per signal. A
 * signal no longer live (a pass that stopped part way already moved it)
 * is skipped, so a rerun completes the moves without duplicates. A move
 * that fails is reported, and the signal stays where it was.
 */
function storeSignalMoves(
  input: DreamApplyInput,
  signals: Iterable<{ readonly id: string }>,
  held: HeldEntities,
  state: "consumed" | "archived",
  verb: string,
  where: string,
): string[] {
  const { operations, vault } = input;
  const { writeWarning } = input.host;
  const moves: Array<{ id: string; state: "consumed" | "archived" }> = [];
  for (const sig of signals) {
    try {
      if (isLiveStoreSignal(held, sig.id)) moves.push({ id: sig.id, state });
    } catch (err) {
      writeWarning(`warning: ${verb} ${sig.id} ${where} failed: ${(err as Error).message}\n`);
    }
  }
  const result = operations.writeStoreSignalStates({
    vault,
    configPath: input.configPath,
    moves,
    authority: DREAM_AUTHORITY,
    held,
  });
  for (const { id, error } of result.failed) {
    writeWarning(`warning: ${verb} ${id} ${where} failed: ${error.message}\n`);
  }
  return [...result.written];
}

/**
 * Whether the store's signal fold holds `id` in the inbox (store-only
 * moves). The held read misses only this pass's own moves, each of one
 * other signal, so it still answers for `id`.
 */
function isLiveStoreSignal(held: HeldEntities, id: string): boolean {
  return held.current()?.signals.get(id)?.state === "active";
}

/**
 * The frontmatter of a signal page, judged for the dual write before it
 * moves. A page that cannot be read is judged private (fail closed).
 */
function readFrontmatterOf(path: string): Record<string, unknown> {
  try {
    return parseFrontmatter(path)[0];
  } catch {
    return { visibility: [REMOTE_DENY_VISIBILITY_TOKEN] };
  }
}

/**
 * Heal phase (F6): opt-in deterministic vault enrichment, run after the
 * retire/move mutations (heal-after-mutations). Off by default so the
 * default install stays byte-identical; a failure is a warning, never
 * fatal to the dream pass.
 *
 * A SAFEGUARD STOP IS NOT SUCH A FAILURE, and the difference is the whole
 * reason this catch is narrowed. "Heal could not enrich a page" is a
 * hygiene miss the pass survives; "the operator cancelled" and "the pass
 * is past its budget" are decisions about the RUN, and swallowing either
 * into a stderr warning plus `0` would report a pass that enriched
 * nothing where the truth is a pass that was stopped. The pass's own
 * post-mutation checkpoint would throw an instant later anyway - so
 * absorbing it here only ever bought a wrong `heal_enriched: 0` on the
 * way to the same error.
 */
export function runHealEnrichmentSafely(
  vault: string | null,
  safeguard: Safeguard | undefined,
  host: Pick<DreamHost, "healEnrichment" | "writeWarning">,
): number {
  // Heal enrichment rewrites user notes; with no vault there are none.
  if (vault === null) return 0;
  try {
    const result = host.healEnrichment(vault, safeguard ? { safeguard } : {});
    const [first] = result.skipped ?? [];
    if (first !== undefined) {
      host.writeWarning(
        `warning: heal enrichment left ${result.skipped!.length} page(s) as they were ` +
          `(first: ${first.path}: ${first.reason})\n`,
      );
    }
    return result.enriched;
  } catch (err) {
    if (err instanceof SafeguardTimeoutError || err instanceof SafeguardAbortError) throw err;
    if (err instanceof MissingOperationError) throw err;
    host.writeWarning(`warning: heal enrichment failed: ${(err as Error).message}\n`);
    return 0;
  }
}

/**
 * Brain Integrity Suite (v0.12.0). Pure decision function for the
 * destructive-from-confirmed gate. Exported so the gate logic can be
 * unit-tested without driving a full dream run.
 *
 * Returns `true` when the candidate retire MUST be held back. The
 * caller is responsible for recording a {@link DreamGatedRetireEntry}
 * and skipping the actual `moveToRetired` call.
 */
export function shouldGateRetireFromConfirmed(
  existing: BrainPreference,
  reason: BrainRetiredReason,
  threshold: number | undefined,
): boolean {
  if (threshold === undefined || threshold <= 0) return false;
  if (reason === BRAIN_RETIRED_REASON.userRejected) return false;
  if (reason === BRAIN_RETIRED_REASON.mergedInto) return false;
  if (existing.status !== BRAIN_PREFERENCE_STATUS.confirmed) return false;
  if (existing.pinned) return false;
  const evidenceCount = (existing.applied_count ?? 0) + (existing.violated_count ?? 0);
  return evidenceCount < threshold;
}

/**
 * Slugs whose retire the gate declined. The log body and the
 * DreamRunSummary must agree on this set, or the next dream pass would
 * parse a `pref-foo` log claiming the pref was retired while the file is
 * still in `preferences/`.
 */
export function gatedRetireSlugs(gatedRetires: ReadonlyArray<DreamGatedRetireEntry>): Set<string> {
  return new Set(gatedRetires.map((g) => preferenceSlug(g.pref_id)));
}

function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * DAY_MS);
}
