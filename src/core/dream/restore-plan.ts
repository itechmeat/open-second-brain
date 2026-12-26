/**
 * Which rules the pass retired in error (`o2b brain rules restore`), and the
 * run that brings them back.
 *
 * An error is a retirement made without a use the pass had not seen: the brain
 * now holds a use, dated not after the retirement, with which the pass would
 * have kept the rule. The pass itself answers the question: its decision is
 * taken again for the time of the retirement, over the uses dated up to then,
 * read and counted as the pass reads and counts them. The settings are those of
 * today, so a rule retired as unused needs a use later than the last one its
 * retirement recorded; otherwise a longer window set since would bring back
 * rules the pass judged rightly.
 *
 * A preview writes nothing. Its hash covers each rule with the reason of its
 * retirement, the retirement and the state to be written. An apply computes the
 * plan again and refuses another hash, and each write looks once more whether
 * the retirement of the plan still holds (`restoreRule`).
 */

import type { PolicyDreamSettingsGroup } from "../brain/policy/index.ts";
import {
  BRAIN_APPLY_RESULT,
  BRAIN_PREFERENCE_STATUS,
  BRAIN_RETIRED_REASON,
  type BrainConfig,
  type BrainPreferenceStatus,
} from "../brain/types.ts";
import { canonicalJson, sha256Hex } from "../integrity/index.ts";
import { isoSecond } from "../paths/index.ts";
import type {
  EvidenceDay,
  RestoreOutcome,
  RestoreRuleOptions,
  RuleRetirement,
  RulesRestoreGroup,
  RulesRestoreReadsGroup,
} from "../rules/index.ts";
import { readStoreEntities, type StorePreference } from "../store/read/store-entities.ts";
import { autoRetirement } from "./dream-plan-retires.ts";
import { decideStatus, scanApplyEvidence, type ApplyEvidenceEntry } from "./dream-refresh.ts";
import { isPinned } from "./pin.ts";
import { readWindowEvidence } from "./replay/window.ts";

/** What a plan and its writes take from the rules module and the settings. */
export type RestoreOperations = RulesRestoreGroup &
  RulesRestoreReadsGroup &
  Pick<PolicyDreamSettingsGroup, "loadBrainConfig">;

/** Why a retired rule waits for the owner's own decision. */
export type RestoreQuestion =
  | "retired-for-violations"
  | "retired-as-outdated"
  | "called-outdated"
  | "used-after-deadline"
  | "no-life-before";

/** Why a rule does not come back. */
export type RestoreRefusal =
  | RestoreQuestion
  | "unknown"
  | "not-retired"
  | "ended-by-the-owner"
  | "ended-by-another-rule"
  | "no-later-use"
  | "retired-again";

/** The fact that decides a rule: a use, or the deadline the owner moved. */
export type RestoreFact =
  | { readonly kind: "use"; readonly at: string; readonly result: ApplyEvidenceEntry["result"] }
  | { readonly kind: "deadline"; readonly at: string };

/** One rule that comes back. */
export interface RestorableRule {
  /** `pref-<slug>` */
  readonly preference: string;
  /** Why the pass retired it. */
  readonly reason: string;
  /** The record of the retirement. */
  readonly retirement: string;
  readonly retired_at: string;
  readonly because: RestoreFact;
  /** The status it returns to. */
  readonly status: BrainPreferenceStatus;
  /** The deadline the trial has, for a rule that returns to one. */
  readonly deadline?: string;
}

export interface RestorePlan {
  readonly restorable: ReadonlyArray<RestorableRule>;
  readonly undecided: ReadonlyArray<{
    readonly preference: string;
    readonly reason: RestoreQuestion;
  }>;
  /** The rules asked for by name that do not come back. */
  readonly refused: ReadonlyArray<{
    readonly preference: string;
    readonly reason: RestoreRefusal;
  }>;
  /** What of the store could not be read; an apply is refused while there is any. */
  readonly unreadable: ReadonlyArray<string>;
  /** What an apply has to name, `null` when there is nothing it could do. */
  readonly hash: string | null;
}

export interface RestorePlanOptions {
  readonly configPath: string;
  /** The rules asked for (`pref-<slug>`, `ret-<slug>` or the slug); every restorable one when absent. */
  readonly rules?: ReadonlyArray<string>;
}

/** The memory of this machine is kept as files, and no file says what a retired rule was before. */
export class RestoreNeedsStoreError extends Error {
  constructor() {
    super(
      "the memory of this machine is not in the brain store, and no record says what a " +
        "retired rule was before: nothing can be restored here",
    );
    this.name = "RestoreNeedsStoreError";
  }
}

type Verdict =
  | { readonly back: Omit<RestorableRule, "preference"> }
  | { readonly question: RestoreQuestion }
  | { readonly refusal: RestoreRefusal };

/** The plan as the store stands now. Writes nothing. */
export function planRestore(
  operations: RestoreOperations,
  vault: string | null,
  opts: RestorePlanOptions,
): RestorePlan {
  const { configPath } = opts;
  if (!operations.preferencesStoreOnly(vault, configPath)) throw new RestoreNeedsStoreError();
  const read = readStoreEntities(configPath);
  const entries = new Map([...(read?.preferences ?? [])].filter(([, { state }]) => state.exists));
  const cfg = operations.loadBrainConfig(vault, configPath);
  const log = operations.readStoreEvidence(vault, configPath);
  const uses = usesByRule(operations, vault, log.days, entries);
  const verdictOf = (preference: string): Verdict => {
    const entry = entries.get(preference);
    if (entry === undefined) return { refusal: "unknown" };
    const slug = preference.slice("pref-".length);
    const retirement = operations.readRetirement(vault, slug, entry);
    if (retirement === null) return { refusal: "not-retired" };
    return judge(retirement, uses.get(slug) ?? [], cfg);
  };

  const named = opts.rules?.map((rule) => `pref-${rule.trim().replace(/^(?:pref|ret)-/, "")}`);
  const restorable: RestorableRule[] = [];
  const undecided: { preference: string; reason: RestoreQuestion }[] = [];
  const refused: { preference: string; reason: RestoreRefusal }[] = [];
  for (const preference of [...new Set(named ?? entries.keys())].toSorted()) {
    const verdict = verdictOf(preference);
    if ("back" in verdict) restorable.push({ preference, ...verdict.back });
    else if (named !== undefined) {
      const reason = "question" in verdict ? verdict.question : verdict.refusal;
      refused.push({ preference, reason });
    } else if ("question" in verdict) {
      undecided.push({ preference, reason: verdict.question });
    }
  }
  const unreadable = [
    ...(read?.unreadable ?? []),
    ...log.unreadable,
    ...(read?.skippedPending === true || log.skippedPending
      ? ["records whose text has not arrived"]
      : []),
  ];
  const possible = restorable.length > 0 && refused.length === 0 && unreadable.length === 0;
  return {
    restorable,
    undecided,
    refused,
    unreadable,
    hash: possible ? hashOf(restorable) : null,
  };
}

function hashOf(rules: ReadonlyArray<RestorableRule>): string {
  return sha256Hex(
    canonicalJson(
      rules.map(({ preference, reason, retirement, status, deadline }) => ({
        preference,
        reason,
        retirement,
        status,
        deadline: deadline ?? null,
      })),
    ),
  );
}

/** The uses of each rule, oldest first, as the pass reads and counts them. */
function usesByRule(
  operations: RestoreOperations,
  vault: string | null,
  days: ReadonlyArray<EvidenceDay>,
  entries: ReadonlyMap<string, StorePreference>,
): ReadonlyMap<string, ReadonlyArray<ApplyEvidenceEntry>> {
  const bySlug = new Map([...entries].map(([id, entry]) => [id.slice("pref-".length), entry]));
  const evidence = readWindowEvidence(
    {
      matchEvidenceForSlug: operations.matchEvidenceForSlug,
      privateEvidenceCounts: operations.privateEvidenceCounts,
      readEvidenceDays: () => [...days],
      storePreferenceEntries: () => bySlug,
    },
    vault,
    { preferences: [], retired: [] },
  );
  const uses = new Map<string, ApplyEvidenceEntry[]>();
  for (const use of scanApplyEvidence(evidence)) {
    const known = uses.get(use.pref_slug);
    if (known === undefined) uses.set(use.pref_slug, [use]);
    else known.push(use);
  }
  return uses;
}

const factOf = ({ timestamp, result }: ApplyEvidenceEntry): RestoreFact => ({
  kind: "use",
  at: timestamp,
  result,
});

/** Whether the retirement was an error, from the uses the brain holds now. */
function judge(
  retirement: RuleRetirement,
  uses: ReadonlyArray<ApplyEvidenceEntry>,
  cfg: BrainConfig,
): Verdict {
  const { reason } = retirement;
  if (retirement.byOwner) return { refusal: "ended-by-the-owner" };
  if (retirement.replaced) return { refusal: "ended-by-another-rule" };
  if (reason === BRAIN_RETIRED_REASON.quarantineViolated) {
    return { question: "retired-for-violations" };
  }
  if (reason === BRAIN_RETIRED_REASON.supersededByContext) {
    return { question: "retired-as-outdated" };
  }
  const unused = reason === BRAIN_RETIRED_REASON.staleNoEvidence;
  if (!unused && reason !== BRAIN_RETIRED_REASON.expiredUnconfirmed) {
    return { refusal: "ended-by-another-rule" };
  }
  if (uses.some((use) => use.result === BRAIN_APPLY_RESULT.outdated)) {
    return { question: "called-outdated" };
  }

  const at = Date.parse(retirement.at ?? "");
  const recorded = retirement.lastUse === null ? -Infinity : Date.parse(retirement.lastUse);
  const upTo = (time: number) => uses.filter((use) => Date.parse(use.timestamp) <= time);
  const seen = upTo(at);
  const later = seen.filter((use) => Date.parse(use.timestamp) > recorded);
  const before = retirement.before();
  if (before === null) {
    return later.length > 0 ? { question: "no-life-before" } : { refusal: "no-later-use" };
  }

  const known = upTo(recorded).filter((use) => use.result === BRAIN_APPLY_RESULT.violated);
  const decided = decideStatus(before, seen, known.length, cfg);
  const kept =
    decided.retire === null &&
    (isPinned(before) ||
      autoRetirement(
        {
          unconfirmed_until: before.unconfirmed_until,
          status: decided.status,
          confirmed_at: decided.confirmedAt,
          last_evidence_at: decided.lastEvidence,
          applied_count: decided.applied,
        },
        null,
        cfg,
        at,
      ) === null);

  const deadline = Date.parse(before.unconfirmed_until);
  const applied = seen.filter((use) => use.result === BRAIN_APPLY_RESULT.applied);
  const inTime = applied.find((use) => Date.parse(use.timestamp) <= deadline);
  let because: RestoreFact | undefined;
  if (unused) {
    const last = later.at(-1);
    if (last !== undefined) because = factOf(last);
  } else if (inTime !== undefined) {
    because = factOf(inTime);
  } else if (deadline > at) {
    because = { kind: "deadline", at: before.unconfirmed_until };
  } else if (applied.length > 0) {
    return { question: "used-after-deadline" };
  }
  if (!kept) return { refusal: later.length > 0 ? "retired-again" : "no-later-use" };
  if (because === undefined) return { refusal: "no-later-use" };
  const status = decided.promoted ? BRAIN_PREFERENCE_STATUS.confirmed : before.status;
  return {
    back: {
      reason,
      retirement: retirement.record,
      retired_at: retirement.at!,
      because,
      status,
      ...(status === BRAIN_PREFERENCE_STATUS.unconfirmed
        ? { deadline: before.unconfirmed_until }
        : {}),
    },
  };
}

export type RestoreAnswer =
  | { readonly accepted: true; readonly plan: RestorePlan }
  | {
      readonly accepted: false;
      /** `other-plan`: the hash is not that of the plan as it is now. */
      readonly reason: "unreadable" | "refused-rules" | "other-plan";
      readonly plan: RestorePlan;
    };

/** Compute the plan again and take it only when it is the one `expectHash` names. */
export function acceptRestore(
  operations: RestoreOperations,
  vault: string | null,
  opts: RestorePlanOptions & { readonly expectHash: string },
): RestoreAnswer {
  const plan = planRestore(operations, vault, opts);
  if (plan.unreadable.length > 0) return { accepted: false, reason: "unreadable", plan };
  if (plan.refused.length > 0) return { accepted: false, reason: "refused-rules", plan };
  if (plan.hash === null || plan.hash !== opts.expectHash) {
    return { accepted: false, reason: "other-plan", plan };
  }
  return { accepted: true, plan };
}

export interface RestoreResult {
  readonly restored: ReadonlyArray<string>;
  /** The rules left as they are, because their retirement changed or another writer had them. */
  readonly left: ReadonlyArray<{
    readonly preference: string;
    readonly reason: Exclude<RestoreOutcome, "restored">;
  }>;
}

/**
 * Bring the rules of an accepted plan back, one at a time. A run that stopped
 * is finished by a new preview, which lists the rest.
 */
export function applyRestore(
  operations: RestoreOperations,
  vault: string | null,
  plan: RestorePlan,
  opts: RestoreRuleOptions,
): RestoreResult {
  const trialDays = operations.loadBrainConfig(vault, opts.configPath).dream
    .unconfirmed_window_days;
  const restored: string[] = [];
  const left: { preference: string; reason: Exclude<RestoreOutcome, "restored"> }[] = [];
  for (const { preference, retirement, status, deadline } of plan.restorable) {
    const outcome = operations.restoreRule(
      vault,
      {
        preference,
        retirement,
        status,
        ...(deadline !== undefined ? { until: newDeadline(deadline, opts.now, trialDays) } : {}),
      },
      opts,
    );
    if (outcome === "restored") restored.push(preference);
    else left.push({ preference, reason: outcome });
  }
  return { restored, left };
}

/** A trial begins anew: it has its whole length, and no less than the owner gave it. */
function newDeadline(deadline: string, now: Date, trialDays: number): string {
  const whole = new Date(now);
  whole.setUTCDate(whole.getUTCDate() + trialDays);
  return Date.parse(deadline) > whole.getTime() ? deadline : isoSecond(whole);
}
