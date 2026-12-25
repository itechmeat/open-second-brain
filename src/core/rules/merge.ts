/**
 * `mergePreferences` — explicit operator-initiated merge of two
 * confirmed/quarantine preferences (§12).
 *
 * Contract: `keep` retains identity. `drop` retires under
 * `BRAIN_RETIRED_REASON.mergedInto` with a `superseded_by` pointing
 * at `keep`. `keep` picks up the sorted-dedup union of
 * `evidenced_by`, the sum of `applied_count` / `violated_count`, and
 * `max(last_evidence_at)`. `confidence` and `confidence_value` are
 * NOT recomputed here — the next `dream` pass owns that derivation;
 * recomputing in-place would split the source of truth.
 *
 * All guards (`same-id`, `keep-not-found`, `drop-not-found`,
 * `topic-mismatch`, `scope-mismatch`, `pin-parity`) are data
 * invariants and throw `BrainMergeError`. `--force` at the CLI
 * level does NOT bypass them — it only skips the interactive
 * confirmation prompt.
 *
 * The principle of `drop` leaves the live rules, so a merge that would
 * take a number, a date or a name with it is refused as `details-lost`
 * and names them ({@link missingDetails}); `dropDetails` accepts it.
 *
 * No snapshot is created. Merge is point-precise (one keep, one
 * drop). Roll-back: copy `Brain/retired/ret-<drop>.md` back to
 * `Brain/preferences/pref-<drop>.md`, rerun `o2b brain dream` to
 * recompute counters.
 */

import { requireRulePolicyMembers } from "./write-disposition.ts";
import { eventTimeOf } from "../store/read/read-view.ts";
import type { PlatformDirsEnv } from "../paths/index.ts";
import { join } from "node:path";

import { PREFERENCE_EVIDENCE_KIND, type EvidenceResult } from "../store/constants.ts";
import { isPrivatePageFile } from "../store/private-page.ts";
import {
  isPrivatePreference,
  MERGED_FROM_FIELD,
  preferenceEvidenceRecord,
} from "../store/dual-write-records.ts";
import { citationsNamePrivatePage } from "../store/reference-privacy.ts";
import { storeWrite } from "../store/store-write.ts";
import {
  PRIVATE_CLOSE_TAG_RE,
  PRIVATE_OPEN_TAG_RE,
  redactRawOutput,
  stripPrivateRegions,
} from "../redactor.ts";

import { regenerateActiveQuiet } from "./active.ts";
import { preferencesStoreOnly, storePreferenceEntry } from "./preference-store.ts";
import { countersForShared } from "../store/read/store-entities.ts";
import { computeContentHash } from "../integrity/index.ts";

import { resolveAppendShardId } from "../brain/ledger-shards.ts";
import { appendLogEvent, logShardWikilink } from "../brain/log.ts";
import { brainDirs, preferencePath } from "../brain/paths.ts";
import { appendPrefAudit } from "./pref-audit.ts";
import {
  loadPreference,
  moveToRetired,
  parsePreference,
  preferencePresence,
  writePreference,
  PREFERENCE_POLICY_MEMBERS,
} from "./preference.ts";
import { BRAIN_LOG_EVENT_KIND } from "../paths/index.ts";
import { BRAIN_RETIRED_REASON, PREF_AUDIT_OP } from "../brain/types.ts";
import { renderPrefLink } from "../brain/wikilink.ts";
import { privateWithheld, withPrivateShown } from "../store/caller-reach.ts";
import { LaneEntryWithheldError } from "../store/lane-reach-guard.ts";
import { isoDateAt } from "../paths/index.ts";
import { isoSecondAt } from "../paths/index.ts";
import type { GuardEntityLike } from "../claims/index.ts";
import type { RuleCallerPort } from "./claims-port.ts";

export type BrainMergeErrorCode =
  | "same-id"
  | "keep-not-found"
  | "drop-not-found"
  | "drop-already-retired"
  | "topic-mismatch"
  | "scope-mismatch"
  | "pin-parity"
  | "unsupported-status"
  | "entity-guard"
  | "details-lost";

export class BrainMergeError extends Error {
  readonly code: BrainMergeErrorCode;
  constructor(code: BrainMergeErrorCode, message: string) {
    super(message);
    this.name = "BrainMergeError";
    this.code = code;
  }
}

export interface MergeOptions {
  /** The policy operations the module takes from its caller. */
  readonly policy: RuleCallerPort;
  /** The machine config path host or entry code resolved. */
  readonly configPath: string /** Platform directories of the host, for the agent-identity read. */;
  readonly platformDirsEnv: PlatformDirsEnv;
  /** Wall clock for the run. Defaults to `new Date()`. */
  readonly now?: Date;
  /** Agent identity stamped into the log event. */
  readonly agentName?: string;
  /** When true, return the plan but make no writes. */
  readonly dryRun?: boolean;
  /**
   * Skip the name-aware entity merge guard (t_e9692750). The CLI maps
   * `--force` here; the guard otherwise refuses to collapse claims
   * about different people/orgs into one preference.
   */
  readonly bypassEntityGuard?: boolean;
  /**
   * Accept that numbers, dates and names of the dropped rule which the
   * kept one lacks leave the live rules: the plan and the log event name
   * them. The CLI maps `--drop-details` here; the bypass of the entity
   * guard does not imply it.
   */
  readonly dropDetails?: boolean;
}

export interface MergePlan {
  readonly keep_id: string;
  readonly drop_id: string;
  readonly topic: string;
  readonly scope: string | null;
  readonly merged_evidenced_by: ReadonlyArray<string>;
  readonly applied_sum: number;
  readonly violated_sum: number;
  readonly last_evidence_at: string | null;
  readonly retired_path: string;
  /** Numbers, dates and names of the dropped rule the kept one lacks, accepted by the caller. */
  readonly dropped_details: ReadonlyArray<string>;
}

/**
 * The policy members the merge requires of its caller: the entity index
 * and merge guard it reads itself, the members of the preference writer
 * it rewrites the keep through, and the members of the digest render.
 */
export const MERGE_POLICY_MEMBERS: ReadonlyArray<keyof RuleCallerPort> = [
  "buildEntityIndex",
  "guardEntityMerge",
  ...PREFERENCE_POLICY_MEMBERS,
  "loadBrainConfig",
  "loadGuardrailsConfigSafe",
];

export function mergePreferences(
  vault: string,
  keepId: string,
  dropId: string,
  opts: MergeOptions,
): MergePlan {
  requireRulePolicyMembers(opts?.policy, "mergePreferences", MERGE_POLICY_MEMBERS);
  if (keepId === dropId) {
    throw new BrainMergeError("same-id", `keep and drop refer to the same preference '${keepId}'`);
  }
  const now = opts.now ?? new Date();
  const dryRun = opts.dryRun === true;

  const keepSlug = stripPrefPrefix(keepId);
  const dropSlug = stripPrefPrefix(dropId);
  const keepPath = preferencePath(vault, keepSlug);
  const dropPath = preferencePath(vault, dropSlug);

  // The pages on an unswitched machine, the store's fold once switched.
  const keepPresence = preferencePresence(vault, keepSlug);
  if (keepPresence !== "active") {
    if (keepPresence === "retired") {
      throw new BrainMergeError(
        "keep-not-found",
        `keep '${keepId}' is already retired; cannot merge into a retired pref`,
      );
    }
    throw new BrainMergeError("keep-not-found", `keep preference '${keepId}' not found`);
  }
  const dropPresence = preferencePresence(vault, dropSlug);
  if (dropPresence !== "active") {
    if (dropPresence === "retired") {
      throw new BrainMergeError("drop-already-retired", `drop '${dropId}' is already retired`);
    }
    throw new BrainMergeError("drop-not-found", `drop preference '${dropId}' not found`);
  }

  // Once switched the fold is the only source: a preference gone since
  // the presence check is not found, and no page path is read.
  const storeOnly = preferencesStoreOnly(vault);
  const load = (slug: string, path: string, code: "keep-not-found" | "drop-not-found") => {
    const loaded = loadPreference(vault, slug);
    if (loaded !== null) return loaded;
    if (storeOnly) throw new BrainMergeError(code, `preference 'pref-${slug}' not found`);
    return parsePreference(path);
  };
  const keep = load(keepSlug, keepPath, "keep-not-found");
  const drop = load(dropSlug, dropPath, "drop-not-found");

  if (!isMergeableStatus(keep.status)) {
    throw new BrainMergeError(
      "unsupported-status",
      `keep '${keepId}' has status '${keep.status}'; merge only supports confirmed or quarantine preferences`,
    );
  }
  if (!isMergeableStatus(drop.status)) {
    throw new BrainMergeError(
      "unsupported-status",
      `drop '${dropId}' has status '${drop.status}'; merge only supports confirmed or quarantine preferences`,
    );
  }

  if (keep.topic !== drop.topic) {
    throw new BrainMergeError(
      "topic-mismatch",
      `topic mismatch: keep='${keep.topic}', drop='${drop.topic}'.` +
        " Merge is for near-duplicate rules in the same bucket;" +
        " use `o2b brain reject` if drop is wrong rather than redundant.",
    );
  }
  const keepScope = keep.scope ?? null;
  const dropScope = drop.scope ?? null;
  if (keepScope !== dropScope) {
    throw new BrainMergeError(
      "scope-mismatch",
      `scope mismatch: keep='${keepScope ?? "(none)"}', drop='${dropScope ?? "(none)"}'.` +
        " Use `o2b brain reject` instead.",
    );
  }
  if (keep.pinned !== drop.pinned && drop.pinned) {
    throw new BrainMergeError(
      "pin-parity",
      `drop '${dropId}' is pinned but keep '${keepId}' is not;` +
        " put the pinned pref first as <keep> if you want to merge.",
    );
  }

  // Name-aware entity guard (t_e9692750): same-topic near-duplicates
  // naming different people/orgs must not collapse into one rule.
  if (opts.bypassEntityGuard !== true) {
    let entities: ReadonlyArray<GuardEntityLike> = [];
    try {
      // The guard reads every entity on the fold of every partition,
      // whatever the caller's reach (the write rule).
      entities = withPrivateShown(() => opts.policy.buildEntityIndex(vault).entities);
    } catch {
      // No readable registry means nothing to anchor against.
    }
    const verdict = opts.policy.guardEntityMerge({
      keepText: `${keep.topic} ${keep.principle}`,
      dropText: `${drop.topic} ${drop.principle}`,
      entities,
    });
    if (!verdict.allowed) {
      // Below local reach the reason may name an entity the caller cannot
      // read: judged again on the entities it reads, the refusal is the
      // guard's own when those refuse too, and the fixed answer when only
      // an entity held in `private` refuses the merge.
      let reason = verdict.reason;
      if (privateWithheld()) {
        let shown: ReadonlyArray<GuardEntityLike> = [];
        try {
          shown = opts.policy.buildEntityIndex(vault).entities;
        } catch {
          // No readable registry: nothing the caller reads refuses it.
        }
        const narrowed = opts.policy.guardEntityMerge({
          keepText: `${keep.topic} ${keep.principle}`,
          dropText: `${drop.topic} ${drop.principle}`,
          entities: shown,
        });
        if (narrowed.allowed) throw new LaneEntryWithheldError();
        reason = narrowed.reason;
      }
      throw new BrainMergeError("entity-guard", `${reason}; pass --force to override`);
    }
  }

  const dropped_details = missingDetails(keep.principle, drop.principle);
  if (dropped_details.length > 0) {
    // Below local reach a private rule's words stay out of the answer, and
    // who cannot read what is lost cannot accept the loss.
    if (privateWithheld() && isPrivatePreference(vault, dropSlug)) {
      throw new LaneEntryWithheldError();
    }
    if (opts.dropDetails !== true) {
      throw new BrainMergeError(
        "details-lost",
        `the kept rule '${keepId}' does not hold ${dropped_details
          .map((detail) => (detail === PRIVATE_DETAIL ? detail : `'${detail}'`))
          .join(", ")} of '${dropId}';` +
          " put what is missing into it first, or pass --drop-details to leave it out",
      );
    }
  }

  // The page of an open keep takes over no signal that is private: its link
  // names it. The retired drop still lists them all. Once switched no page is
  // written, and the records of the merge go where their references belong.
  const keepOpen = !storeOnly && !isPrivatePageFile(keepPath, vault);
  const merged_evidenced_by = mergeEvidencedBy(
    keep.evidenced_by,
    keepOpen
      ? drop.evidenced_by.filter((ref) => !citationsNamePrivatePage(vault, [ref]))
      : drop.evidenced_by,
  );
  // Once switched, a shared preference's private uses stay out of the
  // sums the merge log event and audit trail carry (task 3.18), and a drop
  // record an earlier, interrupted run of this merge already copied to the
  // keep is counted once, in the keep's counters.
  const counts = (pref: typeof keep, slug: string) => {
    const entry = storeOnly ? storePreferenceEntry(slug) : undefined;
    if (entry === undefined) return { applied: pref.applied_count, violated: pref.violated_count };
    const counters = countersForShared(entry);
    return { applied: counters.applied_count, violated: counters.violated_count };
  };
  const keepCounts = counts(keep, keepSlug);
  const dropCounts = ((): { applied: number; violated: number } => {
    const dropEntry = storeOnly ? storePreferenceEntry(dropSlug) : undefined;
    if (dropEntry === undefined) return counts(drop, dropSlug);
    const copied = new Set(
      (storePreferenceEntry(keepSlug)?.state.history ?? [])
        .map((record) => record.body[MERGED_FROM_FIELD])
        .filter((id): id is string => typeof id === "string"),
    );
    let applied = 0;
    let violated = 0;
    for (const record of dropEntry.state.history) {
      if (record.kind !== PREFERENCE_EVIDENCE_KIND || copied.has(record.id)) continue;
      // A private use counts unless the keep it lands on is shared: copied
      // to a private keep (or from a private drop) it is part of the keep.
      const keepPrivate = storePreferenceEntry(keepSlug)?.private ?? true;
      if (!dropEntry.private && !keepPrivate && dropEntry.privateRecordIds.has(record.id)) {
        continue;
      }
      if (record.body["result"] === "applied") applied += 1;
      else if (record.body["result"] === "violated") violated += 1;
    }
    return { applied, violated };
  })();
  const applied_sum = keepCounts.applied + dropCounts.applied;
  const violated_sum = keepCounts.violated + dropCounts.violated;
  const last_evidence_at = maxIso(keep.last_evidence_at, drop.last_evidence_at);

  const plan: MergePlan = Object.freeze({
    keep_id: keepId,
    drop_id: dropId,
    topic: keep.topic,
    scope: keepScope,
    merged_evidenced_by,
    applied_sum,
    violated_sum,
    last_evidence_at,
    // Once switched no page is written: the retired record's id names it.
    retired_path: storeOnly
      ? `ret-${dropSlug}`
      : join(brainDirs(vault).retired, `ret-${dropSlug}.md`),
    dropped_details,
  });

  if (dryRun) return plan;

  // 1. Rewrite keep with the merged fields. Confidence band/value
  //    are NOT recomputed here — dream owns that derivation. We
  //    pass the existing values through so the file is consistent.
  writePreference(
    vault,
    {
      slug: keepSlug,
      topic: keep.topic,
      principle: keep.principle,
      created_at: keep.created_at,
      unconfirmed_until: keep.unconfirmed_until,
      status: keep.status,
      evidenced_by: merged_evidenced_by,
      confirmed_at: keep.confirmed_at,
      applied_count: applied_sum,
      violated_count: violated_sum,
      last_evidence_at,
      confidence: keep.confidence,
      confidence_value: keep.confidence_value,
      pinned: keep.pinned,
      ...(keep.scope ? { scope: keep.scope } : {}),
      // Rewrites the persisted keep record: a legacy scope must not
      // block the merge (see `lenientScopeTags`).
      lenientScopeTags: true,
      ...(keep.supersedes ? { supersedes: keep.supersedes } : {}),
      ...(keep.aliases ? { aliases: keep.aliases } : {}),
    },
    {
      overwrite: true,
      policy: opts.policy,
      platformDirsEnv: opts.platformDirsEnv,
      configPath: opts.configPath,
    },
  );

  // 1b. Once switched the fold derives the counters from evidence records
  //     and ignores a counter written as a field, so the keep absorbs the
  //     drop's counters as evidence: one evidence record per drop
  //     evidence record, private when either side is.
  if (storeOnly) {
    const dropEntry = storePreferenceEntry(dropSlug);
    const keepEntry = storePreferenceEntry(keepSlug);
    // The merge's steps are separate store writes. A merge retried after
    // a step past this one failed (the drop still active) must not copy
    // the drop's evidence a second time: each copy names the record it
    // copies, and a record the keep already holds a copy of is skipped.
    const copied = new Set(
      (keepEntry?.state.history ?? [])
        .map((record) => record.body[MERGED_FROM_FIELD])
        .filter((id): id is string => typeof id === "string"),
    );
    const evidence = (dropEntry?.state.history ?? []).filter(
      (record) => record.kind === PREFERENCE_EVIDENCE_KIND && !copied.has(record.id),
    );
    if (evidence.length > 0) {
      const pairPrivate = (keepEntry?.private ?? true) || (dropEntry?.private ?? true);
      // A record of the drop that sits in `private` (its artifact named a
      // private page) stays there as a copy too. One store write lands in
      // one partition, so the shared and the private copies are two writes.
      const isPrivate = (record: (typeof evidence)[number]): boolean =>
        pairPrivate || (dropEntry?.privateRecordIds.has(record.id) ?? true);
      for (const group of [evidence.filter((r) => !isPrivate(r)), evidence.filter(isPrivate)]) {
        if (group.length === 0) continue;
        storeWrite(
          () =>
            group.map((record) =>
              preferenceEvidenceRecord({
                id: keep.id,
                result: record.body["result"] as EvidenceResult,
                artifact:
                  typeof record.body["artifact"] === "string" ? record.body["artifact"] : "",
                agent: opts.agentName ?? "merge",
                private: isPrivate(record),
                mergedFrom: record.id,
                // The copy keeps when the rule was applied.
                ...(eventTimeOf(record) !== null ? { at: eventTimeOf(record)! } : {}),
              }),
            ),
          { vault },
        );
      }
    }
  }

  // 2. Move drop to retired/ with merged-into reason. moveToRetired
  //    re-reads the source file, so the latest on-disk state is
  //    what lands in the snapshot — including drop's own counters,
  //    which we want preserved as audit trail.
  const supersededBy = renderPrefLink({
    id: keep.id,
    principle: keep.principle,
  });
  // The retired_by link names the log shard the `merge` event below is
  // about to land in, so the retirement's provenance always resolves.
  // Resolved once here and handed to both writes: two independent
  // resolutions are two chances to disagree about the shard.
  const shardId = resolveAppendShardId();
  moveToRetired(vault, dropPath, BRAIN_RETIRED_REASON.mergedInto, {
    now,
    retired_by: logShardWikilink(isoDateAt({ nowMs: now.getTime() }), shardId),
    superseded_by: supersededBy,
    audit: { agent: opts.agentName ?? "merge" },
  });

  // Per-preference mutation audit (Brain lifecycle suite F1). The keep
  // pref absorbed evidence + counters; record a `merge` op on its trail.
  // A merge is a lifecycle event, so it records even though keep's
  // principle/scope fingerprint is unchanged. The drop's retire(merged-
  // into) record is written by moveToRetired above.
  {
    const keepHash = computeContentHash(keep.principle, keep.scope);
    appendPrefAudit(
      vault,
      {
        pref_id: keep.id,
        op: PREF_AUDIT_OP.merge,
        agent: opts.agentName ?? "merge",
        reason: `merged-in ${drop.id}`,
        revision_before: keep.revision ?? null,
        revision_after: keep.revision ?? null,
        hash_before: keepHash,
        hash_after: keepHash,
        // The row names the drop too (`merged-in <drop>`): private when
        // either side is. The drop is already in `retired/` by now.
        private: () =>
          (storeOnly
            ? (storePreferenceEntry(keepSlug)?.private ?? true)
            : isPrivatePageFile(keepPath, vault)) || isPrivatePreference(vault, dropSlug),
      },
      { now },
    );
  }

  // 3. Append a `merge` log event with audit-grade payload. The same
  //    shard id the retired_by link above names, so the event is where
  //    the link says it is.
  appendLogEvent(
    vault,
    {
      timestamp: isoSecondAt({ nowMs: now.getTime() }),
      eventType: BRAIN_LOG_EVENT_KIND.merge,
      body: {
        // The log reaches further than what the rules hide.
        keep: renderPrefLink({ id: keep.id, principle: shownText(keep.principle) }),
        drop: renderPrefLink({ id: drop.id, principle: shownText(drop.principle) }),
        signal_union: `${merged_evidenced_by.length} (was ${keep.evidenced_by.length}, ${drop.evidenced_by.length})`,
        applied_sum: `${applied_sum} (was ${keepCounts.applied}, ${dropCounts.applied})`,
        violated_sum: `${violated_sum} (was ${keepCounts.violated}, ${dropCounts.violated})`,
        ...(dropped_details.length > 0 ? { dropped_details: dropped_details.join("; ") } : {}),
        agent: opts.agentName ?? "unknown",
      },
    },
    { deviceId: shardId },
  );

  // 4. Regenerate active.md so the operator sees the new state on
  //    their next session start.
  // The digest is a page of the legacy tree; a store-only machine renders
  // it on demand (design D14 item 7).
  if (!preferencesStoreOnly(vault))
    regenerateActiveQuiet(vault, { configPath: opts.configPath, now, policy: opts.policy });

  return plan;
}

function stripPrefPrefix(id: string): string {
  if (!id.startsWith("pref-") || id.length <= "pref-".length) {
    throw new BrainMergeError("keep-not-found", `expected a 'pref-…' id; got '${id}'`);
  }
  return id.slice("pref-".length);
}

function mergeEvidencedBy(
  a: ReadonlyArray<string>,
  b: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of [...a, ...b]) {
    if (seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  out.sort();
  return Object.freeze(out);
}

function maxIso(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return a >= b ? a : b;
}

function isMergeableStatus(status: string): boolean {
  return status === "confirmed" || status === "quarantine";
}

// --- what a merge would lose -----------------------------------------------
//
// The dates written in digits, the numbers and the names of two or more
// capitalised words. The reader holds no list of months, units or words, so it
// reads every language the same way. What it cannot tell apart it reports: a
// refusal names the detail and can be accepted, a silent loss is found by
// nobody. It stands here and not in a file of its own, because every command
// that loads the merge would load one file more.

/**
 * Digits with one separator of thousands, the same throughout, and a decimal
 * part behind the other mark: `5,000`, `1'234'567`, `1,234.50`, `1 234,50`.
 */
const GROUPED = String.raw`(?<![\p{Nd}.,:])\p{Nd}{1,3}([,'_ ])\p{Nd}{3}(?:\1\p{Nd}{3})*(?!\p{Nd})(?:(?!\1)[.,]\p{Nd}+)?`;

/** Digits as written, with what joins them inside one figure: `1.5.0`, `1,5`, `10:30`, `.5`. */
const PLAIN = String.raw`(?:(?<![\p{L}\p{M}\p{N}.])\.)?\p{Nd}+(?:[.,:]\p{Nd}+)*`;

/** A minus at the start of a figure; between two words or figures it is a dash. */
const MINUS = String.raw`(?:(?<=^|[\s(\[{=<>≤≥~"':;,/|])-)?`;

const NUMBER = new RegExp(`${MINUS}(?:${GROUPED}|${PLAIN})`, "gu");

/** A date in digits, the year first or last, one separator throughout. */
const DATE =
  /(?<!\p{Nd}|\p{Nd}[-/.])(?:\p{Nd}{4}([-/.])\p{Nd}{1,2}\1\p{Nd}{1,2}|\p{Nd}{1,2}([-/.])\p{Nd}{1,2}\2(?:\p{Nd}{4}|\p{Nd}{2}))(?![-/.]?\p{Nd})/gu;

const WORD_SOURCE = String.raw`[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*`;
const WORD = new RegExp(WORD_SOURCE, "gu");

const NOT_IN_A_WORD = String.raw`(?<![\p{L}\p{M}\p{N}])`;
const CAPITALISED = String.raw`(?=[\p{Lu}\p{Lt}])${WORD_SOURCE}`;
/** The dot after an initial, as in `Ada K. Lovelace`. */
const INITIAL_DOT = String.raw`(?:(?<=${NOT_IN_A_WORD}\p{Lu})\.)?`;
/** Two or more capitalised words in a row, on one line. */
const NAME = new RegExp(
  String.raw`${NOT_IN_A_WORD}${CAPITALISED}(?:${INITIAL_DOT}[^\S\n]+${CAPITALISED})+`,
  "gu",
);

/**
 * Whether the word at `at` is the first of a sentence or a list item. A colon
 * starts none: behind `Region:` the first word belongs to the name.
 */
function startsSentence(text: string, at: number): boolean {
  // Step by step and no pattern over the whole text before `at`: a long run of
  // dots would be read again from each of its dots, for every name behind it.
  for (let end = at; end > 0;) {
    const char = String.fromCodePoint(text.codePointAt(end - 2) ?? 0);
    const before = char.length === 2 ? char : text[end - 1]!;
    if (/[.!?\n]/.test(before)) return true;
    if (!/[\s\p{P}\p{S}]/u.test(before)) return false;
    end -= before.length;
  }
  return true;
}

/** What stands for the missing details of a private region or a secret. */
const PRIVATE_DETAIL = "a private detail";

interface Reading {
  readonly dates: ReadonlySet<string>;
  readonly numbers: ReadonlySet<string>;
  /** Every word in lower case, one space around each. */
  readonly words: string;
}

interface Detail {
  /** Where it stands in its text. */
  readonly at: number;
  /** As its text writes it, for the person who reads the refusal. */
  readonly written: string;
  /** What {@link heldBy} looks for: two details with one key are held by the same texts. */
  readonly key: string;
  readonly heldBy: (other: Reading) => boolean;
}

/** One spelling of wide digits, narrow spaces, composed letters, apostrophes and the minus. */
function normalised(text: string): string {
  return text.normalize("NFKC").replaceAll("\u2019", "'").replaceAll("\u2212", "-");
}

/** The words in lower case, without the ending of a possessive. */
function wordsOf(text: string): string[] {
  return [...text.matchAll(WORD)].map((match) => match[0].toLowerCase().replace(/'s$/, ""));
}

/**
 * Whether `words` of {@link Reading} hold `name` at word limits. A name can
 * start behind an apostrophe (`d'Ada Lovelace`), and behind a hyphen when the
 * dropped rule writes it so; one that a hyphen makes longer (`Mary Smith-Jones`,
 * `Anne-Marie Smith`) is another name.
 */
function holdsName(words: string, name: ReadonlyArray<string>, behindHyphen: boolean): boolean {
  const starts = behindHyphen ? [" ", "'", "-"] : [" ", "'"];
  return starts.some((before) => words.includes(`${before}${name.join(" ")} `));
}

/** `1,234.50` as `1234.50` and `.5` as `0.5`; any other figure as written. */
function numberKey(match: RegExpMatchArray): string {
  const figure = match[1] === undefined ? match[0] : match[0].replaceAll(match[1], "");
  return figure.replace(/^(-?)\./, "$10.");
}

/** The text with its dates blanked in place, so their parts are not read as numbers. */
function withoutDates(text: string): string {
  return text.replace(DATE, (date) => "\n".repeat(date.length));
}

const PRIVATE_TAG = new RegExp(
  `${PRIVATE_OPEN_TAG_RE.source}|${PRIVATE_CLOSE_TAG_RE.source}`,
  "gi",
);

/** The text with the tags of its private regions blanked in place; they are no words of the rule. */
function withoutTags(text: string): string {
  // An open tag without its `>` runs up to the next `<`, over words of the rule.
  return text.replace(PRIVATE_TAG, (tag) =>
    tag.endsWith(">") ? " ".repeat(tag.length) : tag.replace(/^<private/i, " ".repeat(8)),
  );
}

function readingOf(text: string): Reading {
  return {
    dates: new Set([...text.matchAll(DATE)].map((match) => match[0])),
    numbers: new Set([...withoutDates(text).matchAll(NUMBER)].map(numberKey)),
    words: ` ${wordsOf(text).join(" ")} `,
  };
}

/** The text as every reader may see it: without its private regions and its secrets. */
function shownText(text: string): string {
  return redactRawOutput(stripPrivateRegions(text), {
    redactVendorTokens: true,
    redactUrlCredentials: true,
  });
}

function detailsOf(text: string): Detail[] {
  const found: Detail[] = [];
  const add = (match: RegExpExecArray, key: string, heldBy: Detail["heldBy"]): void => {
    found.push({ at: match.index, written: match[0], key, heldBy });
  };
  for (const match of text.matchAll(DATE)) {
    add(match, `date ${match[0]}`, (other) => other.dates.has(match[0]));
  }
  for (const match of withoutDates(text).matchAll(NUMBER)) {
    const key = numberKey(match);
    add(match, `number ${key}`, (other) => other.numbers.has(key));
  }
  for (const match of text.matchAll(NAME)) {
    const words = wordsOf(match[0]);
    // A hyphen that joins two words; a dash or a list marker is none.
    const before = text.slice(Math.max(0, match.index - 3), match.index);
    const behindHyphen = /[\p{L}\p{M}\p{N}]-$/u.test(before);
    // An ordinary word has a capital at the start of a sentence, so there the
    // first one may be missing.
    const least = startsSentence(text, match.index) ? words.slice(1) : words;
    add(match, `name ${behindHyphen} ${least.join(" ")}`, (other) =>
      holdsName(other.words, least, behindHyphen),
    );
  }
  return found.toSorted((a, b) => a.at - b.at);
}

/**
 * The dates, numbers and names of `dropped` that `kept` does not hold, each
 * once, as written and in the order they stand. Letter case, white space,
 * separators of thousands and the order of the details make no difference. What
 * is missing of a private region or a secret is said without its words, because
 * the answer and the log reach further than those do.
 */
function missingDetails(kept: string, dropped: string): ReadonlyArray<string> {
  const open = readingOf(normalised(shownText(kept)));
  const whole = readingOf(withoutTags(normalised(kept)));
  const shown = detailsOf(normalised(shownText(dropped)));
  const readable = new Set(shown.map((detail) => detail.key));
  // A detail everyone could read is held only where everyone still reads it.
  const missing = shown.filter((detail) => !detail.heldBy(open)).map((detail) => detail.written);
  const hidden = detailsOf(withoutTags(normalised(dropped))).some(
    ({ key, heldBy }) => !readable.has(key) && !heldBy(whole),
  );
  return [...new Set(missing), ...(hidden ? [PRIVATE_DETAIL] : [])];
}
