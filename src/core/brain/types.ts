/**
 * Type definitions for the Brain observing-memory layer.
 *
 * These are plain data shapes — no behaviour, no I/O. They describe the
 * frontmatter contracts of every Brain artifact (signal, preference,
 * retired, log entry) plus the schema of `_brain.yaml`. Parsers and
 * writers (added in Task 2) produce and consume these shapes; the dream
 * algorithm (Task 3) operates on collections of them.
 *
 * Anchored in `docs/plans/2026-05-15-brain-observing-memory.md`,
 * sections 5 (file formats) and 10 (configuration).
 */

// The only imports this module carries, and both are TYPE-ONLY, for the
// same reason: each vocabulary is owned by the seam that acts on it, so
// the shapes declared here cannot drift from the values that seam
// understands. `GateMode` belongs to the integrity stamp; the origin
// channel belongs to the resolver the entry points claim it through.
// `verbatimModuleSyntax` erases both entirely, and neither `stamp.ts`
// nor `origin-channel.ts` imports anything itself, so the "plain-data
// leaf with no runtime dependency" property this module relies on is
// unchanged.
import type { GateMode } from "../integrity/index.ts";
import type { OriginChannelStamp } from "../origin-channel.ts";

// ----- Status & retire-reason enums -----------------------------------------
//
// We use `as const` objects with derived union types instead of TypeScript
// `enum` declarations. `enum` does not interoperate well with
// `verbatimModuleSyntax: true` (which this repo enables) and the
// `as const` form survives type-only re-exports cleanly.

export const BRAIN_SIGNAL_SIGN = {
  positive: "positive",
  negative: "negative",
} as const;
export type BrainSignalSign = (typeof BRAIN_SIGNAL_SIGN)[keyof typeof BRAIN_SIGNAL_SIGN];

/**
 * Where the signal came from (§9 / §16 capture extensions). Absent
 * on signals written by older O2B versions; the reader treats absence
 * as `live` but never injects a default into the parsed object.
 *
 *   - `live`    — written by live `brain_feedback` (CLI or MCP).
 *   - `inline`  — captured by `o2b brain scan-inline` from an
 *                 `@o2b` marker in a vault file.
 *   - `session` — replayed from a session JSONL by
 *                 `o2b brain import-session`.
 *
 * `extracted` and `auto_extract` are deliberately separate members:
 * both mine a session, but one is a regex over structure and the other
 * is a model reading prose, and their trust profiles differ forever.
 * Folding the second into the first would make a model-authored signal
 * indistinguishable from a deterministic one the day after it is written.
 */
export const BRAIN_SIGNAL_SOURCE_TYPE = {
  live: "live",
  inline: "inline",
  session: "session",
  /** Regex fact extraction (Memory Integrity Suite). */
  extracted: "extracted",
  /**
   * Model-mined from an imported session by `o2b brain extract-signals`
   * (salience-lifecycle-enrichment). Speculative by construction: the
   * inbox trial lane plus the dream pass is the only route to a
   * confirmed preference.
   */
  autoExtract: "auto_extract",
} as const;
export type BrainSignalSourceType =
  (typeof BRAIN_SIGNAL_SOURCE_TYPE)[keyof typeof BRAIN_SIGNAL_SOURCE_TYPE];

/**
 * The membership list, exported so a refusal can NAME the vocabulary
 * instead of restating it. Both refusal sites in `signal.ts` used to
 * carry a hand-written "'live', 'inline', or 'session'" that had already
 * gone stale on `extracted`; a message that omits a legal value teaches
 * the reader the wrong contract.
 */
export const BRAIN_SIGNAL_SOURCE_TYPES: ReadonlyArray<BrainSignalSourceType> = Object.freeze(
  Object.values(BRAIN_SIGNAL_SOURCE_TYPE),
);

/** Type-guard for the enum union — used by writer + parser. */
export function isBrainSignalSourceType(v: unknown): v is BrainSignalSourceType {
  return typeof v === "string" && (BRAIN_SIGNAL_SOURCE_TYPES as ReadonlyArray<string>).includes(v);
}

export const BRAIN_PREFERENCE_STATUS = {
  unconfirmed: "unconfirmed",
  confirmed: "confirmed",
  // Probation state for a previously-confirmed preference whose recent
  // evidence is dominantly negative (violated_count ≥ applied_count AND
  // applied_count > low_max_applied). The rule is still active and is
  // listed in `Brain/active.md`, but the digest surfaces it in a
  // separate section. A single additional `violated` evidence event
  // retires the preference with `retired_reason: quarantine-violated`;
  // an `applied` event that restores `applied_count > violated_count`
  // sends it back to `confirmed`.
  quarantine: "quarantine",
} as const;
export type BrainPreferenceStatus =
  (typeof BRAIN_PREFERENCE_STATUS)[keyof typeof BRAIN_PREFERENCE_STATUS];

export const BRAIN_CONFIDENCE = {
  low: "low",
  medium: "medium",
  high: "high",
} as const;
export type BrainConfidence = (typeof BRAIN_CONFIDENCE)[keyof typeof BRAIN_CONFIDENCE];

export const BRAIN_MEMORY_LAYER = {
  L0: "L0",
  L1: "L1",
  L2: "L2",
  L3: "L3",
} as const;
export type BrainMemoryLayer = (typeof BRAIN_MEMORY_LAYER)[keyof typeof BRAIN_MEMORY_LAYER];

const BRAIN_MEMORY_LAYER_VALUES: ReadonlyArray<BrainMemoryLayer> =
  Object.values(BRAIN_MEMORY_LAYER);

export function isBrainMemoryLayer(value: unknown): value is BrainMemoryLayer {
  return typeof value === "string" && BRAIN_MEMORY_LAYER_VALUES.includes(value as BrainMemoryLayer);
}

export const BRAIN_RETIRED_REASON = {
  staleNoEvidence: "stale-no-evidence",
  expiredUnconfirmed: "expired-unconfirmed",
  rebutted: "rebutted",
  userRejected: "user-rejected",
  // Quarantined preference (see BRAIN_PREFERENCE_STATUS.quarantine) that
  // received at least one further `violated` evidence event. Distinct
  // from `rebutted`, which fires when opposite-sign *signals* (not
  // evidence) accumulate above the candidate threshold.
  quarantineViolated: "quarantine-violated",
  // Preference retired because an apply-evidence event marked it
  // `outdated` — the rule's scope still matches but the artifact
  // shows that the rule itself is obsolete (framework migration,
  // convention change). Single `outdated` event is enough; the
  // evidence is interpreted as a definitive contextual rebuttal.
  supersededByContext: "superseded-by-context",
  // Preference retired through `o2b brain merge` — counters and
  // evidence were folded into the retained pref pointed at by
  // `superseded_by`. Distinct from `rebutted` (opposing signals)
  // and `superseded-by-context` (outdated evidence): merge implies
  // no contradiction, the two rules said the same thing.
  mergedInto: "merged-into",
} as const;
export type BrainRetiredReason = (typeof BRAIN_RETIRED_REASON)[keyof typeof BRAIN_RETIRED_REASON];

export const BRAIN_APPLY_RESULT = {
  applied: "applied",
  violated: "violated",
  // The rule matched the artifact's scope but is no longer current —
  // a framework migration, convention change, or upstream rewrite
  // makes the preference obsolete in this specific application.
  // Dream interprets any `outdated` evidence as a retire trigger
  // (reason `superseded-by-context`); pinned prefs emit a
  // `retain-pinned` log entry instead.
  outdated: "outdated",
} as const;
export type BrainApplyResult = (typeof BRAIN_APPLY_RESULT)[keyof typeof BRAIN_APPLY_RESULT];

/**
 * Optional downstream outcome riding on an apply-evidence event
 * (t_d478df53): did the artifact the rule was applied to actually
 * succeed? `unknown` is the explicit "cannot tell" spelling and is
 * treated exactly like an absent outcome - only success/failure
 * persist, so outcome-free vaults stay byte-identical.
 */
export const BRAIN_APPLY_OUTCOME = {
  success: "success",
  failure: "failure",
  unknown: "unknown",
} as const;
export type BrainApplyOutcome = (typeof BRAIN_APPLY_OUTCOME)[keyof typeof BRAIN_APPLY_OUTCOME];

/**
 * All possible log event types. `dream` summarises a run; `feedback`
 * records the creation of a signal; `apply-evidence` records a real-work
 * application; `force-confirmed` records a `--force-confirmed` flag use;
 * `reject` / `promote` / `retire` record the corresponding state
 * transitions; `noted-redundant` records same-sign signals collapsed onto
 * an active pref; `skip-corrupted-frontmatter` records files dream
 * skipped; `pin` / `unpin` record protected-set changes; `snapshot` and
 * `rollback` record the two ends of one recovery: the point being taken
 * and the restore back to it. See §5.5 and §7.4 of the design doc.
 */
export const BRAIN_LOG_EVENT_KIND = {
  dream: "dream",
  feedback: "feedback",
  applyEvidence: "apply-evidence",
  forceConfirmed: "force-confirmed",
  reject: "reject",
  promote: "promote",
  retire: "retire",
  notedRedundant: "noted-redundant",
  skipCorruptedFrontmatter: "skip-corrupted-frontmatter",
  pin: "pin",
  unpin: "unpin",
  rollback: "rollback",
  /**
   * `snapshot` (silence-is-not-an-answer, U7) - a recovery point was
   * written to `Brain/.snapshots/`. This is the counterpart the log has
   * been missing since `rollback` shipped: the restore was recorded and
   * the point it restores to was not, so the only trace a recovery point
   * left was a file with an opaque name and an mtime. Payload carries the
   * `run_id`, the {@link BRAIN_SNAPSHOT_REASON} member that explains why
   * the point was taken, and the archive `size_bytes`. Emitted
   * best-effort: a log-append failure never fails the snapshot, because
   * the archive is the load-bearing artifact and the destructive
   * operation it guards must not be aborted over an audit line.
   */
  snapshot: "snapshot",
  /**
   * `signal-suppressed` — a fresh signal landed on a topic that the
   * user explicitly retired via `o2b brain reject <pref> --reason`.
   * Dream emits one event per suppressed signal and does NOT count it
   * toward a new candidate preference. The audit row carries the
   * original retired-pref wikilink + the user's reason so the
   * suppression decision is recoverable.
   */
  signalSuppressed: "signal-suppressed",
  /**
   * `scan-inline` (§9) — operator ran `o2b brain scan-inline`.
   * Payload: counters (`scanned`, `created`, `deduped`, `malformed`).
   */
  scanInline: "scan-inline",
  /**
   * `import-session` (§16) — operator ran
   * `o2b brain import-session <path>`. One log block per session
   * file; payload references the file and adapter id.
   */
  importSession: "import-session",
  /**
   * `merge` (§12) — operator ran `o2b brain merge <keep> <drop>`.
   * Payload carries both wikilinks plus union-size of `evidenced_by`
   * and the summed counters as raw integers for audit grepping.
   */
  merge: "merge",
  /**
   * `upgrade` (§22) — operator ran `o2b brain upgrade --apply`. Payload
   * carries the pre-apply snapshot run id, agent identity, and the
   * vault-relative paths of every managed file that was rewritten.
   */
  upgrade: "upgrade",
  /**
   * `import-claude-memory` — operator imported Claude Code memory via
   * `o2b brain import-claude-memory <path>`. One log block per import;
   * payload carries counters for created, updated, recreated, and skipped
   * entries, plus conflict and snapshot information.
   */
  importClaudeMemory: "import-claude-memory",
  /**
   * `promote-host-memory` — operator promoted continuity host_memory_write
   * records via `o2b brain continuity promote --apply` (issue #277). One
   * log block per promotion run; payload carries counters for created,
   * updated, recreated, and skipped records, plus conflict, privacy-drop
   * and redaction counts, and snapshot information.
   */
  promoteHostMemory: "promote-host-memory",
  /**
   * `note` (§32B, v0.10.8) — one narrative-milestone line written by
   * the `brain_note` MCP tool. Payload carries `text` (one-line
   * description) and `agent`. Not consumed by the dream pass beyond
   * counting; it exists so an agent has a Brain-native home for
   * "release X shipped" / "PR Y merged" / "discovered fact Z" lines
   * instead of falling back to the deprecated `event_log_append`
   * surface.
   */
  note: "note",
  /**
   * `session-lifecycle` — runtime hook observation for session starts,
   * prompt submits, tool uses, stops, and session ends. Payload carries
   * event counters and never blocks the runtime.
   */
  sessionLifecycle: "session-lifecycle",
  /**
   * `reconcile` (Brain lifecycle suite, Feature 3) - the dream reconcile
   * phase recorded a domain-classified contradiction. Payload carries
   * `topic`, `domain`, and either a `reason` (open question) or a
   * `resolution` + `winner_sign` (source-freshness auto-resolution).
   * Emitted only on a changed run, so a no-op stays byte-identical.
   */
  reconcile: "reconcile",
  /**
   * `write-session` (Agent Write Contract Suite, t_bc36a8a2) - one
   * audit row per TERMINAL write-session transition (done, failed,
   * abandoned, approved commit). Payload carries `session_id`, `kind`,
   * `status`, `target`, `attempts`, and whether operator review was
   * required. Non-terminal correction loops stay inside the session
   * file - the log records outcomes, not chatter.
   */
  writeSession: "write-session",
  /**
   * `entity-anchor-skip` (A1, t_657b365e) - fact-extract anchoring skipped a
   * registered entity whose stored label fails the label quality gate
   * (structurally junk after decoration stripping). Payload carries the
   * entity `id`, the raw `name`, and the rejection `reason`. The skip is
   * contained: it never breaks the enclosing capture, and `doctor` surfaces
   * the same node as a `entity-label-malformed` prune candidate.
   */
  entityAnchorSkip: "entity-anchor-skip",
  /**
   * `attribute-write` (today-operator-surface, t_d7be2a0c) - one audit
   * row per applied `@o2b set` marker write-back. Payload carries the
   * mutated note path, the field, the prior value (`null` when the
   * field was absent), the new value, the marker source path + line,
   * and the agent identity. Because the event lands in the Brain log,
   * applied write-backs surface in the merged activity timeline with
   * no extra wiring.
   */
  attributeWrite: "attribute-write",
  /**
   * `durability-skip` (A2, t_375e98fd) - the deterministic durability gate
   * rejected an extracted fact as transient operational content before it
   * reached the inbox. Payload carries the `family`, the structural
   * `reason` that fired (e.g. `temp-path`, `progress-counter`), a
   * secret-redacted `text` excerpt, the `hash` (dedup hash of the rejected
   * fact for correlation), and the `agent`. The skip is never silent: this
   * dedicated, queryable event kind IS the visibility surface, so rejection
   * counts are discoverable through the log without a separate aggregator.
   */
  durabilitySkip: "durability-skip",
  /**
   * `ambient-withheld` (write-side-trust wave, Task 11) - the ambient
   * fact-extraction capture ran under an explicit
   * `guardrails.ambient_writeback: false`, so the WHOLE capture was
   * withheld before any signal was written and no dedup entry was
   * consumed. One event per capture, never per fact: the payload carries
   * the withheld `count`, the `session_ref` provenance pointer, and the
   * `agent` - and deliberately NOT the fact text, because consent-off
   * means the operator asked for the content not to be captured, and a
   * redacted excerpt would still be captured content. The skip is never
   * silent: this dedicated, queryable event kind IS the visibility
   * surface, so a withheld lane is discoverable through the log without
   * a separate aggregator.
   */
  ambientWithheld: "ambient-withheld",
  /**
   * `write-conflict-advisory` (A4, t_f79b4fe0) - a feedback signal was
   * written whose principle closely resembles one or more confirmed
   * same-scope preferences. The advisory NEVER blocks the write; this
   * event is its durable, queryable record. Payload carries the `scope`
   * bucket, the resembling preferences (`conflicts`, one wikilink +
   * jaccard per line), and the `agent`. Fires only on the operator-facing
   * feedback path, never on the extracted-fact path, so the two never
   * double-fire on a single write.
   */
  writeConflictAdvisory: "write-conflict-advisory",
  /**
   * `capture-routing-hint` (signals-that-survive unit 4, t_75597bb9) - a
   * feedback signal was written that resolved NO scope, so no scoped
   * recall reaches it. The hint NEVER blocks the write; this event is
   * its durable, queryable record, and it is what makes the unrouted-
   * capture rate countable at all - a hint that fires and is never
   * recorded cannot be measured. Payload carries the missing routing
   * signal (`missing_signal`), the eligible scope slugs with their
   * document frequency (`candidates`), and the `agent`. Fires only on
   * the operator-facing feedback path, never on the extracted-fact path.
   */
  captureRoutingHint: "capture-routing-hint",
  /**
   * `signal-retire` (A5, t_66c12a67) - an extracted fact signal was
   * retired: moved from `Brain/inbox/` into `Brain/retired/` with retire
   * metadata. Signals have no per-signal audit file (only preferences do),
   * so this dedicated log event IS the audit trail. Payload carries the
   * retired `signal` wikilink, the `reason`, an optional `superseded_by`
   * pointer, and the `agent`. The directory move is what excludes the
   * signal from the dream pass; this event records that it happened.
   */
  signalRetire: "signal-retire",
  /**
   * `tombstone` (Belief lifecycle suite, Track A anchor, t_7d5a3589) - a
   * memory of any type (preference, signal, learning) was tombstoned:
   * marked `_status: tombstoned` in frontmatter without deletion,
   * optionally carrying a `superseded_by` replacement pointer (a
   * supersede). Payload carries the vault-relative `path`, the `reason`,
   * the `prior_status` the entry held before tombstoning, an optional
   * `superseded_by` wikilink, and the `agent`. Re-issuing a tombstone is
   * a byte-identical no-op and emits no event.
   */
  tombstone: "tombstone",
  /**
   * `temporal-replace` (Belief lifecycle suite, A2, t_3ba9c404) - an
   * atomic temporal fact replacement closed a predecessor
   * (`valid_until = T`) and opened a successor (`valid_from = T`) at one
   * shared instant, reusing `superseded_by` as the successor link.
   * Payload carries the vault-relative `predecessor` and `successor`
   * paths, the shared instant `at`, and the `agent`. The pair is written
   * atomically (both or neither); this event records that it happened.
   */
  temporalReplace: "temporal-replace",
  /**
   * `chain-decay` (Belief lifecycle suite, A4, t_d9365884) - the dream
   * pass retired a low-recall superseded ancestor on the accelerated
   * chain-decay window rather than the normal stale-evidence window.
   * Payload carries the retired `preference` wikilink, the `reason`, and
   * the `stale_days` window that fired. A memory that is not a superseded
   * ancestor never produces this event, so a chain-free vault is
   * byte-identical.
   */
  chainDecay: "chain-decay",
  /**
   * `decision-record` (Belief lifecycle suite, Track B anchor, t_ac03214d)
   * - a first-class decision note was captured under `Brain/decisions/`.
   * Payload carries the `decision` wikilink, the decision's `title`, the
   * `chosen` option, the `review_date`, whether a review `obligation` was
   * opened, and the `agent`. One event per capture; re-capturing an existing decision
   * slug rejects instead of double-logging.
   */
  decisionRecord: "decision-record",
  /**
   * `decision-outcome` (Belief lifecycle suite, B1, t_ac03214d) - the
   * `outcome` field of an existing decision note was backfilled. Payload
   * carries the `decision` wikilink, the recorded `outcome`, and the
   * `agent`. Distinct from `decision-record` so the capture and the
   * later hindsight backfill stay separately auditable.
   */
  decisionOutcome: "decision-outcome",
  /**
   * `decision-rating` (Belief lifecycle suite, B2, t_6fe43fcc) - the
   * `rating` (and optional `rationale`) of an existing decision note was
   * set or changed. Payload carries the `decision` wikilink, the new
   * `rating`, an optional `rationale`, and the `agent`. Distinct from
   * `decision-outcome` because a rating is a quality self-assessment, not
   * the observed outcome; overloading either kind would blur the audit.
   */
  decisionRating: "decision-rating",
  /**
   * `decision-change-receipt` (Belief lifecycle suite, B4, t_3547314d) - a
   * `decision_change.v1` receipt was appended to the receipts log at the
   * moment a belief changed (a supersede/tombstone or a preference
   * confidence update). Payload carries the `subject`, the `reason_code`,
   * the `idempotency_key`, and the `agent`. Emitted only on an actual
   * append; an idempotent replay is a no-op and logs nothing, so the
   * merged timeline never double-counts a change.
   */
  decisionChangeReceipt: "decision-change-receipt",
  /**
   * `decision-open` (write-side-trust wave, Task 10) - a question was
   * parked with enumerated options at `Brain/decisions/open-<slug>.md`,
   * ahead of the decision it may become. Payload carries the `open`
   * wikilink, the `title`, the option `count`, and the `agent`. Distinct
   * from `decision-record` because nothing has been decided yet: an open
   * question and a made decision are different beliefs at different
   * lifecycle stages.
   */
  decisionOpen: "decision-open",
  /**
   * `decision-resolved` (write-side-trust wave, Task 10) - an open
   * decision was closed by choosing one of its options, minting a real
   * `type: decision` page. Payload carries the `open` wikilink, the
   * minted `decision` wikilink, the question's `title`, the `choice`, and
   * the `agent`. The
   * minted page itself carries the usual `decision-record` event; this
   * event records the transition so the open record's history stays in
   * the merged timeline.
   */
  decisionResolved: "decision-resolved",
  /**
   * `decision-discarded` (write-side-trust wave, Task 10) - an open
   * decision was closed WITHOUT a decision. Payload carries the `open`
   * wikilink, the `reason`, and the `agent`. Separated from
   * `decision-resolved` so "never decided" is machine-filterable against
   * "decided as X" in the merged timeline.
   */
  decisionDiscarded: "decision-discarded",
  /**
   * `authored-at-backfill` (conversation chronology, S1 / t_347e8224) -
   * the idempotent backfill stamped the `authored_at` frontmatter field
   * onto session-imported signals that preserved a transcript turn
   * instant but predate the field. Emitted once per non-dry-run apply.
   * Payload carries the number of files `updated`, the number `scanned`,
   * and the `agent`. A dry run and a re-run that finds nothing to add
   * emit nothing, so the merged timeline records only real mutations.
   */
  authoredAtBackfill: "authored-at-backfill",
  /**
   * `tension` (Belief lifecycle suite, S2, t_0e3f2bee) - a detected
   * contradiction was persisted as a tension note, or an existing tension
   * moved through its `open -> confirmed | dismissed | resolved` state
   * machine. Payload carries the `tension` wikilink, the two `subject`
   * ids, the `action` (`detected | confirm | dismiss | resolve`), the
   * resulting `status`, and the `agent`; transitions also carry the `from`
   * status. Re-detection of an already-persisted pair refreshes the note
   * in place and emits nothing, so the merged timeline records only the
   * first detection and each deliberate transition.
   */
  tension: "tension",
  /**
   * `source-citation` (Source pipeline integrity suite, Q1, t_a3d1adb0) -
   * an inline `[Source: <name>, YYYY-MM-DD]` prose citation was promoted
   * into the temporal timeline as a dated provenance event. The event is
   * stamped at the citation date (`<date>T00:00:00Z`), so it lands on the
   * timeline where the source was dated rather than when it was scanned.
   * Payload carries the raw `name`, the ISO `date`, the vault-relative
   * `source` note wikilink, and the `agent`. Dedup is on (normalized name,
   * date) against already-logged source-citation events, so a re-scan of
   * an unchanged vault promotes nothing and stays byte-identical.
   */
  sourceCitation: "source-citation",
  /**
   * `doctor-repair` (Source pipeline integrity suite, O2, t_bd6cc4cb) - the
   * guarded `o2b brain doctor --repair --apply` mode performed one targeted
   * fix for an issue class the doctor already detects. One event per applied
   * fix. Payload carries the diagnostics-signal `code` (e.g. `wal-gap`,
   * `orphaned-reference`), the `target` (vault-relative path or field ref the
   * fix touched), a one-line `detail`, the `agent`, and - since t_b6bcd984 -
   * the `consent` verdict naming how the write was authorised: `yes-flag`
   * (an explicit CLI `--yes`), `interactive-yes` (a confirmed y/N prompt),
   * or `caller-apply` (the MCP tool's `apply: true`, which stays machine
   * consent with no new required argument). A dry-run preview writes
   * nothing and emits no event; re-running after a successful apply is
   * a no-op because the underlying issue is gone, so the timeline never
   * double-counts a fix.
   */
  doctorRepair: "doctor-repair",
  /**
   * `vector-backfill` (provenance-at-the-boundary, unit F) - the operator
   * ran `o2b search vector-backfill --apply` and the vector phase wrote
   * embeddings for indexed chunks that had none. Payload carries the
   * number `embedded`, the number `pending` when the run started, the
   * `chunks_total` in the index, and the `agent`. A dry run and an apply
   * that finds nothing pending emit nothing, so the merged timeline
   * records only runs that actually populated vectors.
   */
  vectorBackfill: "vector-backfill",
  /**
   * `event-anchor-backfill` (provenance-at-the-boundary) - the operator
   * ran `o2b search event-anchor-backfill --apply` and event anchors were
   * resolved for indexed documents that a pre-anchor binary had left with
   * none. Payload carries the number `examined`, how many of those turned
   * out to be `anchored`, the number `pending` when the run started, the
   * `documents_total` in the index, and the `agent`. A dry run and an
   * apply that finds nothing pending emit nothing, so the merged timeline
   * records only runs that actually examined documents.
   */
  eventAnchorBackfill: "event-anchor-backfill",
  /**
   * `expiration-set` (unit 3c) - a signal's or preference's
   * `expiration_date` was set, changed, or explicitly cleared after the
   * artifact was written. Payload carries the `target` wikilink, its
   * `kind`, the new `expiration` and the `previous` one (both spelled
   * `none` when absent), and the `agent`. Both sides are recorded because
   * "cleared" and "moved to a later date" are different decisions and the
   * frontmatter afterwards cannot tell them apart. A no-op re-set writes
   * no event, so the log records changes and not calls.
   */
  expirationSet: "expiration-set",
  /**
   * `freeze` (who-wrote-what, Task C) - an operator stopped every content
   * writer on every device by writing `Brain/.state/frozen.json`. Payload
   * carries the `reason` (or the empty string when none was given), the
   * `device_id` the freeze was set from, and the `agent`. Emitted only on
   * a real transition: freezing an already-frozen vault changes nothing
   * and writes nothing, so the log records the stop and not the attempt.
   */
  freeze: "freeze",
  /**
   * `unfreeze` (who-wrote-what, Task C) - the freeze marker was removed
   * and the content lane reopened. Payload carries the `frozen_at`,
   * `by` and `reason` read off the marker before it went, plus the
   * `agent` lifting it: the marker's whole content was its existence, so
   * this event is the only place that record survives.
   */
  unfreeze: "unfreeze",
  /**
   * `write-refused` (who-wrote-what, Task C) - a write was refused
   * because the vault is frozen. Recorded at the MCP tool boundary, which
   * is the one seam that knows both the refusal and the caller: the guard
   * itself cannot append (it sits below the log module). Payload carries
   * the `tool`, the `agent`, and the `reason` the marker gave.
   */
  writeRefused: "write-refused",
  /**
   * `note-write` (who-wrote-what, Task A / t_662f4e82) - one vault note
   * was created, updated, appended to, or reverted. This is the event
   * that makes the bulk of what an agent produces attributable at all:
   * before it, a note write left no trace in the log and no row in any
   * roster, so "which notes did this agent touch" had no answer. Payload
   * carries the `write_id`, the `op` ({@link NOTE_WRITE_OP}), the
   * vault-relative `target`, the content hash and byte size on both sides
   * of the write (`hash_before` spelled `absent` when the target did not
   * exist), and the `agent`; the device rides on the shard name and the
   * `origin_channel` is stamped by the appender. One event per write,
   * appended AFTER the bytes land - a create that skipped an occupied
   * target wrote nothing and records nothing.
   */
  noteWrite: "note-write",
  /**
   * `lessons-approved` (operator-approved lesson promotion, t_1e952e43) -
   * the operator approved one preference-derived lesson for promotion into
   * the managed lessons block of the agent rules files. Operator CLI only:
   * no agent-facing path can mint this event, and the approval pins the
   * approved text by its content hash. Payload carries the `pref` wikilink,
   * the `targets` (the rules files the approval covers), the
   * `approved_content_hash`, the `consent` verdict (`yes-flag` or
   * `interactive-yes`), and the `agent`.
   */
  lessonsApproved: "lessons-approved",
  /**
   * `lessons-denied` (operator-approved lesson promotion, t_1e952e43) - the
   * operator denied one lesson: the ledger keeps the record and the lesson
   * is suppressed from every future promotion until re-approved. Payload
   * carries the `pref` wikilink, the `consent` verdict, and the `agent`.
   * No rules file is written on a denial.
   */
  lessonsDenied: "lessons-denied",
  /**
   * `lessons-promoted` (operator-approved lesson promotion, t_1e952e43) - a
   * `refresh-blocks` apply rewrote the lessons block of at least one agent
   * rules file from the qualified and approved lesson set. Payload carries
   * the `targets` that changed, the promoted `prefs` (one wikilink per
   * line), and the `agent`. Derived-state maintenance only: the write goes
   * through the shared rules-block writer under a consent verdict, and a
   * no-op refresh emits nothing.
   */
  lessonsPromoted: "lessons-promoted",
  /**
   * `store-migration-done` (change auto-store-migration) - the automatic
   * store migration of this machine finished. Payload carries the run id,
   * the store root, the migration snapshot's run id (where the
   * pre-migration copy lives), the imported count, and the agent. One
   * line per successful attempt, written by the automatic worker only;
   * a manual `o2b brain migrate-store` run reports in its own output.
   */
  storeMigrationDone: "store-migration-done",
} as const;
export type BrainLogEventKind = (typeof BRAIN_LOG_EVENT_KIND)[keyof typeof BRAIN_LOG_EVENT_KIND];

/**
 * Cross-type lifecycle status value (Belief lifecycle suite, t_7d5a3589).
 * Written into the `_status` frontmatter slot by the tombstone/supersede
 * lifecycle module to mark a memory of any type retired-in-place. Lives
 * here (not in the lifecycle module) so `preference.ts` can tolerate the
 * value on read without importing from `lifecycle/` - the design's
 * one-directional import rule (lifecycle imports from types/preference,
 * never the reverse).
 */
export const BRAIN_TOMBSTONE_STATUS = "tombstoned";

/**
 * Commitment-tier vocabulary (Belief lifecycle suite, B3, t_e112c63c).
 * An optional, operator-facing epistemic stance on a belief - how firmly
 * it is held, independent of the evidence-derived confidence float. The
 * four-value ladder runs tentative -> fixed. Lives here (not in
 * `commitment.ts`) so `preference.ts` / `types.ts` consumers can carry
 * the value without importing the validator module - the same
 * one-directional pattern as {@link BRAIN_TOMBSTONE_STATUS}. The write
 * validator, tolerant reader, and typed error live in `commitment.ts`.
 */
export const BRAIN_COMMITMENT_TIER = {
  exploring: "exploring",
  leaning: "leaning",
  decided: "decided",
  locked: "locked",
} as const;
export type BrainCommitmentTier =
  (typeof BRAIN_COMMITMENT_TIER)[keyof typeof BRAIN_COMMITMENT_TIER];

const BRAIN_COMMITMENT_TIER_VALUES: ReadonlyArray<BrainCommitmentTier> =
  Object.values(BRAIN_COMMITMENT_TIER);

/** Type-guard narrowing an arbitrary value to {@link BrainCommitmentTier}. */
export function isCommitmentTier(value: unknown): value is BrainCommitmentTier {
  return (
    typeof value === "string" &&
    (BRAIN_COMMITMENT_TIER_VALUES as ReadonlyArray<string>).includes(value)
  );
}

/**
 * Precomputed set of every event-kind string. Both the markdown
 * parser (`appendLogEvent`) and the JSONL reader (`readLogDay`) need
 * the same set to validate incoming kinds; canonicalising the
 * construction here keeps the two readers in lockstep.
 */
export const BRAIN_LOG_EVENT_KIND_SET: ReadonlySet<string> = new Set(
  Object.values(BRAIN_LOG_EVENT_KIND),
);

/**
 * Type guard narrowing an arbitrary string to {@link BrainLogEventKind}.
 * Use at boundary checks (CLI flag parsing, MCP input coercion, JSONL
 * deserialisation) so the typed-string union flows through downstream
 * code without a runtime `as` cast.
 */
export function isBrainLogEventKind(value: string): value is BrainLogEventKind {
  return BRAIN_LOG_EVENT_KIND_SET.has(value);
}

/**
 * Why a recovery point was taken (silence-is-not-an-answer, U7).
 *
 * The snapshot family is the only revertible history this project has,
 * and until now every entry in it was an opaque run id plus an mtime. The
 * reasons existed de facto - as run-id PREFIXES at five call sites, three
 * of them inline string literals - and nothing parsed them back, so an
 * operator could not ask which recovery point covers a given boundary or
 * filter the revertible history by why it happened. This is that axis,
 * made first-class: written into the manifest sidecar, read back by the
 * listing, and never inferred from the run id.
 *
 * ## Why members nothing writes yet are not dead code
 *
 * FOUR MEMBERS HAVE NO PRODUCER IN THIS RELEASE: `session-boundary`,
 * `plan-boundary`, `decision-boundary` and `manual`. Snapshots at those
 * three seams are DEFERRED on purpose - it changes how often snapshots
 * happen, which interacts with retention and with the optional
 * derived-store archive, and that is a frequency change worth measuring
 * before it ships. `manual` is deferred for a different reason: nothing
 * takes a recovery point on demand. No CLI verb and no MCP tool does, and
 * `takeSnapshot` is reached only by the destructive-operation gate, so
 * `manual` is a reason a later release (or a peer already running one)
 * may write, not one this build can produce.
 *
 * All four are declared here anyway because `.snapshots/` rides the same
 * peer-to-peer replication as the rest of the vault: a later release
 * writing one of these reasons produces sidecars that THIS build must
 * still read, and a guard that rejected them would fail the manifest
 * closed and lose drift detection on exactly those snapshots. The read
 * side is the whole point, and it is why `snapshot log --reason` accepts
 * a producer-less member and honestly lists nothing for it rather than
 * rejecting the filter.
 *
 * The strings are the run-id prefixes already on disk, deliberately: an
 * operator reading `.snapshots/` and an operator reading the log see one
 * vocabulary rather than two spellings of it.
 */
export const BRAIN_SNAPSHOT_REASON = Object.freeze({
  /** Pre-consolidation point taken by the dream pass. */
  dream: "dream",
  /** Pre-apply point taken before release-owned files are rewritten. */
  upgrade: "upgrade",
  /** Pre-write point taken before Claude Code memory is imported. */
  importClaudeMemory: "import-claude-memory",
  /**
   * Pre-write point taken before continuity host_memory_write records are
   * promoted into preference pages (issue #277). Kebab-case like its
   * siblings because the value doubles as the archive's filename prefix.
   */
  promoteHostMemory: "promote-host-memory",
  /** Pre-deletion point taken before a source's derived material is removed. */
  deleteBySource: "delete-by-source",
  /** Pre-prune point taken before malformed entity notes are deleted. */
  entityPrune: "entity-prune",
  /**
   * Pre-apply point taken before an entity page merge folds two pages
   * into one (actionable-now batch). Kebab-case like its siblings because
   * the value doubles as the archive's filename prefix.
   */
  entityMerge: "entity-merge",
  /**
   * Pre-deletion point taken before a note file is removed from the
   * vault. Kebab-case like its siblings because the value doubles as the
   * archive's filename prefix.
   */
  noteDelete: "note-delete",
  /**
   * Pre-apply point taken before `o2b brain writes revert --apply`
   * restores before-images or removes the notes its selected writes
   * created (who-wrote-what, Task D). Kebab-case like its siblings
   * because the value doubles as the archive's filename prefix.
   */
  noteRevert: "note-revert",
  /**
   * Pre-deletion point taken before `o2b brain knowledge-pack uninstall
   * --confirm` removes the entries one pack installed. Kebab-case like its
   * siblings because the value doubles as the archive's filename prefix.
   */
  knowledgePackUninstall: "knowledge-pack-uninstall",
  /**
   * Pre-apply point taken before `o2b brain payload gc --apply` removes
   * payload files nothing in the vault references any more (t_35440e83).
   */
  payloadGc: "payload-gc",
  /**
   * Pre-rewrite point taken before a confirmed receipt compaction folds
   * receipt-ledger shards in place (storage-lifecycle wave). Kebab-case
   * like its siblings because the value doubles as the archive's
   * filename prefix, and named for the receipts surface - not for the
   * Hermes context compaction, which rewrites no ledger.
   */
  receiptCompaction: "receipt-compaction",
  /**
   * Pre-import point taken before `o2b brain migrate-store` moves the
   * legacy brain into the brain store (design D11 step 3).
   */
  storeMigration: "store-migration",
  /** Deferred: a session boundary. No producer in this release. */
  sessionBoundary: "session-boundary",
  /** Deferred: a plan boundary. No producer in this release. */
  planBoundary: "plan-boundary",
  /** Deferred: a decision boundary. No producer in this release. */
  decisionBoundary: "decision-boundary",
  /**
   * Deferred: an operator asking for a recovery point with no operation
   * behind it. No producer in this release - nothing takes a snapshot on
   * demand.
   */
  manual: "manual",
} as const);

/** Closed union over {@link BRAIN_SNAPSHOT_REASON}. */
export type BrainSnapshotReason =
  (typeof BRAIN_SNAPSHOT_REASON)[keyof typeof BRAIN_SNAPSHOT_REASON];

/** Membership list, in declaration order (producers first, deferred after). */
export const BRAIN_SNAPSHOT_REASONS: ReadonlyArray<BrainSnapshotReason> = Object.freeze(
  Object.values(BRAIN_SNAPSHOT_REASON),
);

/**
 * Narrow a string read back off a manifest sidecar written by any peer, or
 * supplied as a CLI filter value. `unknown` rather than `string` because
 * both of those inputs arrive as parsed JSON or an unvalidated flag.
 */
export function isBrainSnapshotReason(value: unknown): value is BrainSnapshotReason {
  return (
    typeof value === "string" && (BRAIN_SNAPSHOT_REASONS as ReadonlyArray<string>).includes(value)
  );
}

/** What a destructive operation asks of the recovery point it runs behind. */
export interface DestructiveSnapshotRequest {
  /** Injected clock for the run id and the audit line. */
  readonly now?: Date;
  /** What the operation is about to destroy. */
  readonly blastRadius?: {
    readonly brainTopLevel?: boolean;
    readonly snapshotExcludedEntries?: boolean;
    readonly outsideBrainRoot?: boolean;
    readonly derivedStore?: boolean;
  };
}

/** Identifies a recovery point on disk: its validated run id and its archive path. */
export interface DestructiveSnapshotPoint {
  readonly runId: string;
  readonly path: string;
}

/** The recovery point taken, the operation's result and what the point is worth. */
export interface DestructiveSnapshotRun<T> {
  readonly snapshot: DestructiveSnapshotPoint;
  readonly result: T;
  readonly recoverability: {
    readonly state: "covered" | "partial" | "unproven" | "nothing_at_risk";
    readonly coverage: ReadonlyArray<"brain_top_level" | "derived_store">;
    readonly blockers: ReadonlyArray<
      | "no_recovery_point"
      | "outside_brain_root"
      | "snapshot_excluded_entry"
      | "derived_store_not_archived"
      | "brain_records_in_store"
    >;
  };
}

/**
 * Take a recovery point of `vault`, then run `op`. A snapshot that cannot
 * be written throws before `op` runs; an `op` that throws leaves the
 * recovery point on disk. `withDestructiveSnapshot` is the one gate. `op`
 * receives the point it runs behind, so an operation that makes gated
 * calls of its own can hand them that point instead of a second archive.
 */
export type DestructiveSnapshotGate = <T>(
  vault: string,
  reason: BrainSnapshotReason,
  op: (snapshot: DestructiveSnapshotPoint) => T,
  opts?: DestructiveSnapshotRequest,
) => DestructiveSnapshotRun<T>;

/**
 * Per-preference mutation audit op kinds (Brain lifecycle suite,
 * Feature 1). Captured at the mutation chokepoints. The reader
 * tolerates unknown op strings (forward-compat), so this is the
 * canonical set the writers emit, not a closed validation gate.
 */
export const PREF_AUDIT_OP = {
  create: "create",
  update: "update",
  promote: "promote",
  retire: "retire",
  merge: "merge",
} as const;
export type PrefAuditOp = (typeof PREF_AUDIT_OP)[keyof typeof PREF_AUDIT_OP];

/**
 * One append-only audit line for a single preference mutation. Stored
 * as JSONL under `Brain/log/pref-audit/<pref-id>[.<device-id>].jsonl`,
 * one file per preference per device. `op` is widened
 * to `string` on read so an unknown future op kind round-trips without
 * loss. Revision/hash before-after are `null` where not applicable
 * (e.g. `hash_before` is `null` on a `create`).
 */
export interface PrefAuditRecord {
  readonly ts: string;
  readonly pref_id: string;
  readonly op: PrefAuditOp | string;
  readonly agent: string;
  readonly reason?: string;
  readonly revision_before: number | null;
  readonly revision_after: number | null;
  readonly hash_before: string | null;
  readonly hash_after: string | null;
}

/**
 * Reconcile-phase contradiction domains (Brain lifecycle suite,
 * Feature 3). A contradiction is bucketed by STRUCTURAL signal shape
 * only - never by language. Only `source-freshness` is eligible for
 * deterministic auto-resolution; the judgement domains always surface
 * as operator-facing open questions.
 */
export const RECONCILE_DOMAIN = {
  /** Generic competing assertions; default bucket. Never auto-resolved. */
  claims: "claims",
  /** Signals reference named entities (wikilinks). Never auto-resolved. */
  entity: "entity",
  /** Signals scoped as decisions/judgement calls. Never auto-resolved. */
  decisions: "decisions",
  /** Resolvable by recency: one side is materially fresher. */
  sourceFreshness: "source-freshness",
} as const;
export type ReconcileDomain = (typeof RECONCILE_DOMAIN)[keyof typeof RECONCILE_DOMAIN];

/**
 * An unresolved contradiction the reconcile phase surfaced for operator
 * review instead of force-merging. Carried on {@link DreamRunSummary}
 * and emitted as a `reconcile` log event. The counts are integers so
 * the question is auditable without re-reading signals.
 */
export interface DreamOpenQuestion {
  readonly topic: string;
  readonly scope?: string;
  readonly domain: ReconcileDomain;
  readonly positive_count: number;
  readonly negative_count: number;
  /** Machine-readable reason the contradiction stayed open. */
  readonly reason: string;
}

/**
 * Structured non-fatal warning emitted alongside a dream summary. The
 * dream pass still completes when warnings are present; callers
 * (CLI / MCP) decide whether to surface them.
 */
export interface DreamWarning {
  readonly code: string;
  readonly message: string;
}

// ----- File-frontmatter shapes ----------------------------------------------

/**
 * Raw taste signal (`Brain/inbox/sig-*.md`).
 *
 * Immutable after creation. Required fields are enforced at write time;
 * optional fields default per the design doc §5.2.
 */
export interface BrainSignal {
  readonly kind: "brain-signal";
  /** Filename basename without `.md`. Equals `sig-<date>-<slug>`. */
  readonly id: string;
  /** ISO-8601 UTC timestamp. */
  readonly created_at: string;
  /**
   * Includes `brain`, `brain/signal`, and per-topic / per-scope tags. The
   * parser preserves whatever the writer emitted; the writer guarantees
   * the canonical set.
   */
  readonly tags: ReadonlyArray<string>;
  /** Required dedup anchor for `dream`. */
  readonly topic: string;
  /** Optional soft category (e.g. `writing`, `coding`). */
  readonly scope?: string;
  /** Sign of the signal. */
  readonly signal: BrainSignalSign;
  /** Source agent or human name. */
  readonly agent: string;
  /** Optional wikilinks to context artifacts. */
  readonly source?: ReadonlyArray<string>;
  /**
   * One-line agent-readable formulation of the rule this signal points
   * toward. Carried into the resulting preference's `principle` when a
   * cluster of signals is promoted.
   */
  readonly principle: string;
  /** Optional free-form raw body following the frontmatter. */
  readonly raw?: string;
  /**
   * True when the raw body is stored codec-compressed on disk (the
   * `_raw_codec` marker, v0.22.0): `raw` above is the section's
   * EXPANDED text, while the bytes on disk hold its reversible
   * compressed form. A reader that rewrites a signal page from its file
   * bytes must not treat the compressed section as verbatim text - a
   * collapsed whitespace run can merge the `entities:` line into the
   * line above it, so a byte-level rewrite would append a second line a
   * later parse never reads. Absent (equivalently false) on every
   * default verbatim signal.
   */
  readonly rawCodec?: boolean;
  /**
   * Origin of the signal (§9 / §16). Absent on signals written by
   * older O2B versions — downstream code must treat undefined as
   * semantically equivalent to `live`, never inject a default.
   */
  readonly source_type?: BrainSignalSourceType;
  /** Optional runtime schema taxonomy token. Inert metadata. */
  readonly schema_type?: string;
  /**
   * Normalised payload hash anchored to (topic, signal, principle,
   * scope). Idempotency anchor for `scan-inline` (§9) and
   * `import-session` (§16). Absent on signals written by older O2B
   * versions.
   */
  readonly dedup_hash?: string;
  /**
   * Source coordinates for session-imported signals (§16):
   * `<path>#<turn-id>`. Empty / absent for inline / live signals.
   */
  readonly session_ref?: string;
  /**
   * Basename of the vault this signal was mirrored FROM, stamped by the
   * shared-namespace mirror (t_936a1a61). Absent on every signal written
   * directly into the vault holding it, so a shared vault can tell a
   * mirrored record from a local one.
   */
  readonly origin_vault?: string;
  /**
   * Server-derived channel of the process that wrote this signal (Unit C
   * of the nothing-writes-silently wave): `mcp-tool`, `cli`, `import`, or
   * the explicit `unset` when no entry point claimed the process. Never
   * caller-supplied — see `src/core/origin-channel.ts`. A SIBLING of
   * {@link BrainSignal.source_type}, not a spelling of it; the mapping
   * table lives on `writeSignal`. Absent on every signal written before
   * the stamp shipped, and those are never rewritten to add one.
   */
  readonly origin_channel?: OriginChannelStamp;
  /** Bi-temporal event-time start (additive optional, v0.10.18). */
  readonly valid_from?: string;
  /** Bi-temporal event-time end (additive optional, v0.10.18). */
  readonly valid_until?: string;
  /** Bi-temporal transaction-time (additive optional, v0.10.18). */
  readonly recorded_at?: string;
  /**
   * Caller-settable expiration (C5 / t_a82b674e). ISO date (`YYYY-MM-DD`)
   * or full timestamp. Additive optional — absent on legacy signals. The
   * default read/list path drops a signal past this date unless the
   * caller opts into `showExpired`. Orthogonal to dream retirement: a
   * lapsed signal is filtered on read, never deleted or moved.
   */
  readonly expiration_date?: string;
}

/**
 * Rule promoted from a cluster of signals (`Brain/preferences/pref-*.md`).
 *
 * Two states: `unconfirmed` (just promoted) and `confirmed` (applied at
 * least once in real work). Counter fields are computed by `dream` from
 * the log and rewritten on every run — never hand-edited.
 */
export interface BrainPreference {
  readonly kind: "brain-preference";
  /** Filename basename without `.md`. Equals `pref-<slug>`. */
  readonly id: string;
  /** ISO-8601 UTC timestamp of promotion. */
  readonly created_at: string;
  /** ISO-8601 UTC of first `applied` evidence; `null` while unconfirmed. */
  readonly confirmed_at: string | null;
  /** ISO-8601 UTC trial deadline (`created_at + unconfirmed_window_days`). */
  readonly unconfirmed_until: string;
  readonly tags: ReadonlyArray<string>;
  readonly topic: string;
  readonly scope?: string;
  /** Optional owner token (v1.7); owner-scoped recall hides it from others. */
  readonly owner?: string;
  /**
   * Provenance trust level (v1.7). Absent reads as `stated`; a derived fact
   * is `deduced` or `inferred` with its premise links in `evidenced_by`.
   */
  readonly provenance?: "stated" | "deduced" | "inferred";
  readonly status: BrainPreferenceStatus;
  readonly principle: string;
  /** Origin signals; fixed at creation. Wikilinks (`[[sig-...]]`). */
  readonly evidenced_by: ReadonlyArray<string>;
  /** Computed from `Brain/log/`. */
  readonly applied_count: number;
  /** Computed from `Brain/log/`. */
  readonly violated_count: number;
  /** ISO-8601 UTC of most recent `apply-evidence` entry. */
  readonly last_evidence_at: string | null;
  /**
   * Categorical band — `low | medium | high`. Derived directly from
   * {@link confidence_value} via the `confidence.medium_min` and
   * `confidence.high_min` thresholds. Stays on the public type so
   * MCP / digest consumers that predate the numeric field keep
   * working unchanged.
   */
  readonly confidence: BrainConfidence;
  /**
   * Continuous Wilson-95% lower bound on `applied / (applied +
   * violated)`, modulated by freshness decay over
   * `retire.stale_evidence_days`. `null` on legacy files written by
   * pre-v0.10.3 dream passes; downstream code that needs a numeric
   * value must tolerate the `null` and fall back to the band.
   */
  readonly confidence_value: number | null;
  /**
   * If `true`, exempt from automatic retire reasons (`stale-no-evidence`,
   * `expired-unconfirmed`, `rebutted`). Defaults to `false` when a parsed
   * note lacks the field — parsers MUST coerce missing/`null`/`undefined`
   * to `false`.
   */
  readonly pinned: boolean;
  /**
   * Brain Integrity Suite: monotonic write counter (v0.12.0). Starts
   * at 0; incremented by `writePreferenceTxn` on every mutation.
   * `StaleUpdate` collision fires when a writer's `expected_revision`
   * does not match this on-disk value. Absent on pre-v0.12.0 files;
   * readers must tolerate `undefined` and coerce to `0`.
   */
  readonly revision?: number;
  /**
   * Brain Integrity Suite: sha256 of the canonical `(principle,
   * scope)` pair (v0.12.0). Written on promotion to `confirmed`;
   * absent for unconfirmed and quarantine preferences. Recomputed on
   * read by {@link verifyContentHash}; a mismatch surfaces as a
   * `drift_detected` event in the log.
   */
  readonly content_hash?: string;
  /**
   * Directional freshness trend (Time-Aware Recall & Activation Suite,
   * t_ee09a6ce): `new | strengthening | stable | weakening | stale`,
   * stamped by the dream refresh from the evidence time distribution.
   * Absent on never-refreshed files; readers treat absent as neutral.
   */
  readonly freshness_trend?: string;
  /**
   * Knowledge-pack provenance (`<name>@<digest12>`), present only on a
   * preference a `knowledge-pack install` landed. Written by the installer,
   * never by a bundle; `knowledge-pack uninstall <name>` keys on it.
   * Absent on every other preference.
   */
  readonly knowledge_pack?: string;
  /** Optional wikilink to a retired pref this one replaces. */
  readonly supersedes?: string;
  /**
   * Canonical page this one was merged into by the dedup pass, when it
   * carries the pointer. Read-only here: the pointer is written by
   * `setMergedInto`, never by the preference writer.
   *
   * Present on the parsed type so every duplicate detector can tell an
   * already-resolved page from a live one without a second walk of
   * `Brain/preferences/` (GitHub #180).
   */
  readonly merged_into?: string;
  /**
   * Optional commitment tier (Belief lifecycle suite, B3, t_e112c63c):
   * `exploring | leaning | decided | locked`. When set, the injection
   * formatter renders the tier label in place of the raw confidence
   * float. Additive optional - absent on legacy files; emitted only when
   * supplied so unset preferences stay byte-identical.
   */
  readonly commitment?: BrainCommitmentTier;
  readonly aliases?: ReadonlyArray<string>;
  /** Optional runtime schema taxonomy token. Inert metadata. */
  readonly schema_type?: string;
  readonly memory_layer?: BrainMemoryLayer;
  readonly memory_branch?: string;
  readonly related?: ReadonlyArray<string>;
  readonly extends?: ReadonlyArray<string>;
  readonly depends_on?: ReadonlyArray<string>;
  readonly refines?: ReadonlyArray<string>;
  readonly contradicts?: ReadonlyArray<string>;
  /**
   * Bi-temporal: event-time start. ISO-8601 UTC timestamp marking
   * when the rule was first considered true (independent of when the
   * vault learned about it). Additive optional - absent on legacy
   * files; readers must tolerate `undefined`.
   */
  readonly valid_from?: string;
  /**
   * Bi-temporal: event-time end. ISO-8601 UTC timestamp marking when
   * the rule stopped being considered true. Additive optional.
   */
  readonly valid_until?: string;
  /**
   * Bi-temporal: transaction-time. ISO-8601 UTC timestamp marking
   * when the vault recorded the rule (distinct from `created_at`,
   * which is the dream-pass promotion moment). Additive optional.
   */
  readonly recorded_at?: string;
  /**
   * Caller-settable expiration (C5 / t_a82b674e). ISO date (`YYYY-MM-DD`)
   * or full timestamp. Additive optional — absent on legacy preferences.
   * The default read/list path drops a preference past this date unless
   * the caller opts into `showExpired`. Orthogonal to dream's heuristic
   * retirement: a lapsed preference is filtered on read, never moved to
   * `Brain/retired/` (audit trail preserved).
   */
  readonly expiration_date?: string;
}

/**
 * Retired preference (`Brain/retired/ret-*.md`).
 *
 * Same identity slug as the originating preference; the prefix flips
 * from `pref-` to `ret-`. The frontmatter inherits the preference's
 * fields (topic, principle, evidenced_by, …) plus the retirement
 * metadata below.
 */
export interface BrainRetired {
  readonly kind: "brain-retired";
  /** Filename basename without `.md`. Equals `ret-<slug>`. */
  readonly id: string;
  readonly status: "retired";
  /** ISO-8601 UTC timestamp of the retire transition. */
  readonly retired_at: string;
  readonly retired_reason: BrainRetiredReason;
  /** Wikilink to the `dream` run (or CLI action) that retired it. */
  readonly retired_by: string;
  /** Optional wikilink to a newer preference that supersedes this one. */
  readonly superseded_by?: string;
  // ----- Inherited from the preference (snapshot at retire time) -----
  readonly created_at: string;
  readonly tags: ReadonlyArray<string>;
  readonly topic: string;
  readonly scope?: string;
  /**
   * Owner token, inherited verbatim from the preference
   * (context-integrity-gates, A7).
   *
   * RETIREMENT KEEPS OWNERSHIP. This is the wave's single answer to
   * "does retirement strip ownership?", and it is `no`: retiring a
   * memory withdraws it from the active set, it does not PUBLISH it to
   * every agent on the vault. `moveToRetired` already copied the field
   * to disk; the field's absence from this type was what made
   * `isPreferenceVisible` trivially true for a retired record, so the
   * recently-retired list, the digest's retired section and
   * `brain_query` each independently treated retired memories as shared
   * while the agent-source provider did not.
   */
  readonly owner?: string;
  readonly principle: string;
  readonly evidenced_by: ReadonlyArray<string>;
  readonly applied_count: number;
  readonly violated_count: number;
  readonly last_evidence_at: string | null;
  readonly confidence: BrainConfidence;
  /**
   * Snapshot of the numeric `confidence_value` at retire time.
   * `null` on retired files produced by pre-v0.10.3 dream passes;
   * downstream code must tolerate the `null`.
   */
  readonly confidence_value: number | null;
  readonly pinned: boolean;
  readonly aliases?: ReadonlyArray<string>;
  /** Optional runtime schema taxonomy token. Inert metadata. */
  readonly schema_type?: string;
  readonly memory_layer?: BrainMemoryLayer;
  readonly memory_branch?: string;
  readonly related?: ReadonlyArray<string>;
  readonly extends?: ReadonlyArray<string>;
  readonly depends_on?: ReadonlyArray<string>;
  readonly refines?: ReadonlyArray<string>;
  readonly contradicts?: ReadonlyArray<string>;
  /**
   * When the retire transition was driven by `o2b brain reject`, the
   * operator-supplied free-form reason is mirrored here so future dream
   * passes can render it in `## Why retired` and so signal-suppression
   * can quote the original objection. `null` for non-`user-rejected`
   * retires.
   */
  readonly user_rejected_reason?: string | null;
  /** Bi-temporal event-time start (additive optional, v0.10.18). */
  readonly valid_from?: string;
  /** Bi-temporal event-time end (additive optional, v0.10.18). */
  readonly valid_until?: string;
  /** Bi-temporal transaction-time (additive optional, v0.10.18). */
  readonly recorded_at?: string;
}

/**
 * One row of evidence (applied / violated / outdated) extracted from
 * `Brain/log/<date>.md` for a specific preference. Pure derived view —
 * `dream` reconstructs the recent slice on every run from the canonical
 * log, never persisted as its own file.
 */
export interface BrainEvidenceSummary {
  readonly timestamp: string;
  readonly artifact: string;
  readonly result: BrainApplyResult;
  readonly agent?: string;
  readonly note?: string;
  /** Downstream outcome when recorded (t_d478df53). */
  readonly outcome?: BrainApplyOutcome;
}

// ----- Log events -----------------------------------------------------------

/**
 * Common shape of every parsed log event. The `payload` map carries the
 * heading-specific key/value bullets verbatim (everything that follows
 * the `## <time> — <kind>` heading). Concrete event narrators consume
 * `payload` and translate it into typed views as needed.
 */
export interface BrainLogEventBase {
  readonly kind: BrainLogEventKind;
  /** ISO-8601 UTC timestamp reconstructed from `<YYYY-MM-DD>` + `HH:MM:SS`. */
  readonly at: string;
  /** Bullet payload of the event entry, key → string|string[] (lists). */
  readonly payload: Readonly<Record<string, string | ReadonlyArray<string>>>;
}

/** `dream` run summary entry. */
export interface BrainDreamLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.dream;
  readonly run_id: string;
}

/** `apply-evidence` entry — one application against a preference. */
export interface BrainApplyEvidenceLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.applyEvidence;
  /** Wikilink target of the preference, e.g. `pref-no-internal-abbrev`. */
  readonly preference: string;
  /** Wikilink of the artifact where the rule was applied. */
  readonly artifact: string;
  readonly agent: string;
  readonly result: BrainApplyResult;
  readonly note?: string;
}

/** `feedback` entry — new signal created. */
export interface BrainFeedbackLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.feedback;
  readonly signal: string;
  readonly topic: string;
  readonly sign: BrainSignalSign;
}

/** `force-confirmed` entry — `--force-confirmed` bypass. */
export interface BrainForceConfirmedLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.forceConfirmed;
  readonly preference: string;
  readonly agent: string;
}

/** `reject` entry — explicit user rejection. */
export interface BrainRejectLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.reject;
  readonly preference: string;
  readonly reason?: string;
}

/** `promote` entry — unconfirmed → confirmed transition. */
export interface BrainPromoteLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.promote;
  readonly preference: string;
}

/** `retire` entry — preference moved to `retired/`. */
export interface BrainRetireLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.retire;
  readonly preference: string;
  readonly reason: BrainRetiredReason;
}

/** `noted-redundant` entry — same-sign signal on an active pref. */
export interface BrainNotedRedundantLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.notedRedundant;
  readonly preference: string;
  readonly signal: string;
}

/**
 * `signal-suppressed` entry — fresh signal landed on a topic that
 * the user previously rejected via `o2b brain reject --reason`. The
 * dream pass dropped it from the candidate-pref planner and moved
 * the file to `processed/`. Persisted with a wikilink to the
 * retired pref + the original user-supplied reason so the audit
 * trail is complete.
 */
export interface BrainSignalSuppressedLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.signalSuppressed;
  readonly signal: string;
  readonly retired: string;
  readonly topic: string;
  readonly reason: string;
}

/** `skip-corrupted-frontmatter` — a file dream couldn't parse. */
export interface BrainSkipCorruptedLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.skipCorruptedFrontmatter;
  /** Vault-relative path of the offending file. */
  readonly path: string;
}

/** `pin` / `unpin` entry — protected-set change. */
export interface BrainPinLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.pin | typeof BRAIN_LOG_EVENT_KIND.unpin;
  readonly preference: string;
}

/** `rollback` entry — snapshot restored. */
export interface BrainRollbackLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.rollback;
  readonly run_id: string;
}

/**
 * `snapshot` entry — a recovery point was written. The counterpart of
 * {@link BrainRollbackLogEvent}: the two together are what let an
 * operator walk from a logged event to the archive that would undo it.
 */
export interface BrainSnapshotLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.snapshot;
  readonly run_id: string;
  readonly reason: BrainSnapshotReason;
  /** Byte length of the archive as written. */
  readonly size_bytes: string;
}

/**
 * `scan-inline` entry — operator ran `o2b brain scan-inline`. Payload
 * keys are counters: `scanned`, `found`, `created`, `deduped`,
 * `malformed`, `facts`, `skills`, `errors`, plus the agent identity.
 */
export interface BrainScanInlineLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.scanInline;
}

/**
 * `import-session` entry — one block per session file imported by
 * `o2b brain import-session`. Payload carries the file wikilink,
 * adapter id, and counters.
 */
export interface BrainImportSessionLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.importSession;
}

/**
 * `merge` entry — operator ran `o2b brain merge <keep> <drop>`.
 * Payload carries the titled wikilinks to both prefs plus the
 * union-size of `evidenced_by` and the summed counters as raw
 * integers for audit grepping.
 */
export interface BrainMergeLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.merge;
  readonly keep: string;
  readonly drop: string;
  readonly agent: string;
}

/**
 * `upgrade` entry — operator ran `o2b brain upgrade --apply`.
 * Payload carries the upgrade run id (`upgrade-<ts>`), agent
 * identity, the vault-relative path of the pre-apply snapshot, and
 * the vault-relative paths of every managed file the run rewrote.
 */
export interface BrainUpgradeLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.upgrade;
  readonly run_id: string;
}

/**
 * `import-claude-memory` entry — operator ran
 * `o2b brain import-claude-memory <path>`. Payload carries
 * counters for created, updated, recreated, skipped_unchanged,
 * skipped_non_feedback, plus conflict and snapshot information.
 */
export interface BrainImportClaudeMemoryLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.importClaudeMemory;
}

/**
 * `note` entry — one narrative-milestone line. Not consumed by the
 * dream pass; it exists so an agent has a Brain-native home for
 * "I shipped X" / "PR Y merged" lines.
 */
export interface BrainNoteLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.note;
  readonly text: string;
  readonly agent: string;
}

export interface BrainSessionLifecycleLogEvent extends BrainLogEventBase {
  readonly kind: typeof BRAIN_LOG_EVENT_KIND.sessionLifecycle;
  readonly event: string;
  readonly agent: string;
  readonly signals_created: string;
  readonly signals_deduped: string;
  readonly tool_replays: string;
  readonly malformed: string;
  readonly session_id?: string;
}

/** Discriminated union of every concrete log event type. */
export type BrainLogEvent =
  | BrainDreamLogEvent
  | BrainApplyEvidenceLogEvent
  | BrainFeedbackLogEvent
  | BrainForceConfirmedLogEvent
  | BrainRejectLogEvent
  | BrainPromoteLogEvent
  | BrainRetireLogEvent
  | BrainNotedRedundantLogEvent
  | BrainSignalSuppressedLogEvent
  | BrainSkipCorruptedLogEvent
  | BrainPinLogEvent
  | BrainRollbackLogEvent
  | BrainSnapshotLogEvent
  | BrainScanInlineLogEvent
  | BrainImportSessionLogEvent
  | BrainMergeLogEvent
  | BrainUpgradeLogEvent
  | BrainImportClaudeMemoryLogEvent
  | BrainNoteLogEvent
  | BrainSessionLifecycleLogEvent;

// ----- Procedural memory entry shapes ---------------------------------------

export type ProceduralEntryKind = "skill" | "runbook" | "procedure";

/** Host-reported outcome of applying a procedure. */
export type ProceduralOutcome = "success" | "failure";

export interface ProceduralMemoryEntry {
  readonly id: string;
  readonly kind: ProceduralEntryKind;
  readonly sourcePath: string;
  readonly title: string;
  readonly triggers: ReadonlyArray<string>;
  readonly tags: ReadonlyArray<string>;
  readonly permissions: ReadonlyArray<string>;
  readonly source: string | null;
  readonly version: string | null;
  readonly lastUsedAt: string | null;
  readonly usedCount: number;
  /**
   * Outcome-validated recall (t_703f7b18). Times this procedure was applied
   * and the host reported the downstream result. `successRate` ranks recall
   * (see {@link rankProceduralMemory}); usage count is the fallback prior
   * for procedures with no recorded outcomes. Additive: absent in an
   * outcome-free vault (defaults 0), so pre-outcome indexes read identically.
   */
  readonly successCount: number;
  readonly failureCount: number;
  /**
   * Execution contract read back from the procedure's frontmatter
   * (no-dead-ends, Unit I). Written by the skill-proposal accept path and
   * surfaced here so the four fields are a contract a caller can act on
   * rather than decoration on a file nobody parses. Same shape and reader
   * as {@link ProceduralMemoryEntry.triggers}: absent frontmatter reads as
   * an empty list, so a pre-contract vault is unaffected.
   */
  readonly prerequisites: ReadonlyArray<string>;
  readonly rollback: ReadonlyArray<string>;
  readonly sideEffects: ReadonlyArray<string>;
  readonly verification: ReadonlyArray<string>;
}

// ----- Configuration (`Brain/_brain.yaml`) ----------------------------------

export interface BrainDreamConfig {
  /** Minimum same-sign signal count to promote a topic. */
  readonly candidate_threshold: number;
  /** Days an unconfirmed preference may sit awaiting first application. */
  readonly unconfirmed_window_days: number;
  /** Window in which positive/negative signals cancel each other. */
  readonly contradiction_window_days: number;
  /**
   * Brain lifecycle suite (Feature 6). When `true`, the dream heal
   * phase performs deterministic vault enrichment (fill a missing
   * title from the first H1, link exact title/alias mentions). Default
   * `false` because it rewrites user files - a default install stays
   * byte-identical. Absent is treated as `false`.
   */
  readonly heal_enrich_enabled?: boolean;
  /**
   * Inbox archive policy (issue #195). When not `false`, the dream pass
   * moves inbox signals that are older than `contradiction_window_days`
   * and were never consumed into `Brain/inbox/archived/`, because they can
   * no longer contribute to a candidate. `false` keeps them in the inbox
   * (the behaviour before the archive existed). Absent means enabled.
   */
  readonly archive_stale_signals?: boolean;
  /**
   * Dream replay (design D6): the time one pass may spend replaying missed
   * windows, in milliseconds. Checked before each window and between
   * effects; a pass that spends it ends normally and the next one
   * continues. Absent means 60000.
   */
  readonly replay_budget_ms?: number;
  /**
   * Salience-lifecycle-enrichment (unit 1). Minimum combined salience
   * score, in `[0, 1]`, a fact must reach to enter the rollup ladder's
   * fold set. See `salience-gate.ts` for the formula. Absent (the
   * default) leaves the gate OPEN: nothing is scored, every fact is
   * counted, and the run behaves exactly as it did before the gate
   * existed. Excluded facts are always named in the dream summary, so
   * raising this never drops anything silently.
   */
  readonly salience_threshold?: number;
  /**
   * The budget in milliseconds of a live pass's model work (change
   * `dream-closed-questions`): producing the closed questions on the
   * queue and answering them with the decision model, together. Absent:
   * 20 000. A caller with its own deadline (the MCP tool, the
   * maintenance lane) clamps it to that.
   */
  readonly model_budget_ms?: number;
}

/**
 * Optional `cross_topic:` block (t_642bc2b8). Opts the dream pass into
 * promoting one recurring cross-topic rule per owner per calendar day:
 * confirmed preferences in at least `min_topics` distinct topic buckets
 * whose principles reach `jaccard` similarity, deduplicated through the
 * `Brain/cross-topic-rules.json` ledger. The whole block absent (the
 * default) keeps the pass off, so a vault that has never heard of it
 * behaves byte-identically. Declared beside {@link BrainDreamConfig}
 * because it feeds the same pass; it is a top-level block because the
 * `_brain.yaml` grammar is two levels deep.
 */
export interface BrainCrossTopicConfig {
  /** Master switch. Absent is treated as `false`. */
  readonly enabled?: boolean;
  /** Minimum distinct topic buckets before a cluster may fire. */
  readonly min_topics?: number;
  /** Principle-similarity floor, in `[0, 1]`, for a cross-bucket pair. */
  readonly jaccard?: number;
}

export interface BrainRetireConfig {
  /** Days without evidence after which a confirmed pref retires. */
  readonly stale_evidence_days: number;
  /**
   * Brain Integrity Suite (v0.12.0). Destructive-from-confirmed gate.
   * When set to a positive integer, the dream pass refuses to retire
   * a confirmed (and unpinned) preference whose accumulated
   * `applied_count + violated_count` is below this threshold. Skipped
   * retires surface in `DreamRunSummary.gated_retires` and stay in
   * `preferences/`. Operator-initiated retires (`user-rejected`,
   * `merged-into`) are never gated. `undefined` (default) preserves
   * pre-v0.12.0 behaviour where any retire that the plan computed
   * lands on disk.
   */
  readonly confirmed_evidence_min_threshold?: number;
}

export interface BrainConfidenceConfig {
  /**
   * Gate for the "low-evidence-confirmed" doctor warning and for
   * quarantine entry. `applied_count <= low_max_applied` keeps a
   * confirmed pref on the doctor watch-list and out of quarantine.
   * It does not gate the promotion of unconfirmed preferences, and it
   * does not set the confidence band.
   */
  readonly low_max_applied: number;
  /**
   * Lower threshold on the numeric `confidence_value` for the
   * `medium` band. Must be in `[0, 1]` and strictly less than
   * {@link high_min}.
   */
  readonly medium_min: number;
  /**
   * Lower threshold on the numeric `confidence_value` for the
   * `high` band. Must be in `[0, 1]` and strictly greater than
   * {@link medium_min}.
   */
  readonly high_min: number;
}

export interface BrainSnapshotsConfig {
  /** Keep this many newest `.snapshots/*.tar.zst`. Positive integer. */
  readonly retention_count: number;
  /**
   * Cover the derived SQLite store as well as the Markdown tree.
   * Default OFF: what coverage protects is the embedding spend, not
   * information, and every retained archive is replicated to every peer.
   * See the `snapshot.ts` module header for the full cost argument.
   */
  readonly include_derived_store: boolean;
  /**
   * Refuse - never truncate - when the live derived store exceeds this
   * many bytes. Positive integer. Read together with `retention_count`:
   * the worst case on every peer is the two multiplied.
   */
  readonly derived_store_max_bytes: number;
}

/**
 * Optional `rollup:` block (knowledge-intake-and-consolidation, S3).
 * Overrides the count-triggered fact rollup-ladder thresholds in the
 * dream synthesize phase. Absent: callers fall back to the
 * `DEFAULT_*_THRESHOLD` named constants in `rollup-ladder.ts`.
 */
export interface BrainRollupConfig {
  /** New facts since the last rollup that trigger a fact -> rollup step. */
  readonly fact_threshold?: number;
  /** New rollups since the last rollup that trigger a rollup -> identity step. */
  readonly identity_threshold?: number;
}

/**
 * Vault-wide scope policy (`Brain/_brain.yaml` → `vault:`).
 *
 * Single source of truth for every vault walker — search indexer,
 * `scan-inline`, future scanners. Anchored in
 * `docs/plans/2026-05-19-vault-scope-design.md` §4, extended with the
 * positive allowlist in v1.46.0.
 *
 * Entries without `/` are bare directory names matched at any depth;
 * entries containing `/` are vault-relative POSIX paths matched
 * exactly. One grammar, both keys.
 *
 * Both fields are optional and independent. `ignore_paths` absent means
 * the walkers fall back to `DEFAULT_VAULT_IGNORE_PATHS`; an explicit
 * empty array is a user choice meaning "exclude nothing".
 * `include_paths` absent means no allowlist — every path not excluded
 * is in scope, which is the behaviour of every vault written before the
 * key existed. Present, it narrows scope to those roots; it is never
 * empty, because the block parser refuses an empty list rather than
 * accept an off switch dressed as a boundary.
 */
export interface BrainVaultConfig {
  readonly ignore_paths?: ReadonlyArray<string>;
  readonly include_paths?: ReadonlyArray<string>;
}

/**
 * Configuration for the `Most-applied (Nd)` block surfaced both in
 * `Brain/active.md` and the `brain_digest` output (v0.10.11).
 *
 * Both fields are optional in `_brain.yaml`; absence means consumers
 * fall back to `MOST_APPLIED_WINDOW_DAYS_DEFAULT` (30) and
 * `MOST_APPLIED_LIMIT_DEFAULT` (10).
 */
export interface BrainMostAppliedConfig {
  readonly window_days: number;
  readonly limit: number;
}

/** Container for the `active:` block of `_brain.yaml`. */
export interface BrainActiveConfig {
  readonly most_applied?: BrainMostAppliedConfig;
  /**
   * Character budget for the active.md body injected at SessionStart
   * (token-diet). Absent means the INJECT_BUDGET_CHARS_DEFAULT from
   * policy.ts applies.
   */
  readonly inject_budget_chars?: number;
  /**
   * Most topic heads the session start digest shows (task 4.2). Absent
   * means 12.
   */
  readonly topic_heads_max?: number;
  /**
   * Characters for the whole topic heads block of the session start
   * digest. Absent means 1600.
   */
  readonly topic_heads_max_chars?: number;
  /**
   * Characters for the pinned context block of the session start
   * digest. Absent means 1200.
   */
  readonly pinned_max_chars?: number;
  /**
   * Character cap for the operator-authored `Brain/standing-rules.md`
   * block. Separate from `inject_budget_chars` because the standing
   * block is EXEMPT from that budget: it is injected ahead of the memory
   * layer and never passes through the section budgeter, so the two
   * numbers govern different lanes. Absent means the
   * STANDING_RULES_MAX_CHARS_DEFAULT from standing-rules.ts applies.
   */
  readonly standing_rules_max_chars?: number;
  /**
   * Character cap for the operator-authored scoped rules block
   * (`Brain/standing-rules/<axis>/<key>.md`). Unlike the constitution it
   * is CHARGED against `inject_budget_chars`. Absent means the
   * SCOPED_RULES_MAX_CHARS_DEFAULT from scoped-rules.ts applies.
   */
  readonly scoped_rules_max_chars?: number;
}

/**
 * Container for the `lessons:` block of `_brain.yaml` (t_62363378).
 * Tunes the signed, recency-scored lessons digest (`Brain/lessons.md`).
 * Every field is optional; absence falls back to the `LESSONS_*`
 * defaults in policy.ts.
 */
/**
 * Optional `maintenance:` block (t_992f0c33). Vault-side policy for the
 * quiet-window lane, as written in `_brain.yaml`: every field optional,
 * absent meaning "the resolver's default decides".
 */
export interface BrainMaintenanceConfig {
  /**
   * Skip heavy work when the host's one-minute run queue stands at or
   * above this percentage of usable CPU capacity. Absent = the gate is
   * not configured and never fires.
   */
  readonly host_pressure_percent?: number;
  /** Consecutive journaled failures after which a task is refused unforced. */
  readonly failure_streak_limit?: number;
}

/** {@link BrainMaintenanceConfig} with every field decided. */
export interface ResolvedBrainMaintenanceConfig {
  /** `null` = the host-pressure gate is not configured. */
  readonly host_pressure_percent: number | null;
  readonly failure_streak_limit: number;
}

/**
 * Optional `storage:` block (storage lifecycle). The operator's capacity
 * policy: the byte cap the vault refuses writes past, and the percent /
 * day thresholds the forecast warns and goes critical at. Every field
 * optional; absent meaning "the resolver's default decides". Absent
 * `cap_bytes` is unbounded - nothing pauses and nothing refuses.
 */
export interface BrainStorageConfig {
  /** Positive integer bytes; absent (or explicit `null`) = unbounded. */
  readonly cap_bytes?: number | null;
  /** Integer percent of the cap where the forecast warns. */
  readonly warn_percent?: number;
  /** Integer percent of the cap where the forecast goes critical. */
  readonly critical_percent?: number;
  /**
   * Integer percent of the cap where background production pauses (the
   * maintenance lane skips). Absent = the warn band: the lane pauses
   * where the forecast warns. Interactive ingest is never paused by
   * this - only a critical tier refuses a write.
   */
  readonly pause_percent?: number;
  /** Days to the cap at trend where the forecast warns. */
  readonly warn_days?: number;
  /** Days to the cap at trend where the forecast goes critical. */
  readonly critical_days?: number;
}

/** {@link BrainStorageConfig} with every field decided. */
export interface ResolvedBrainStorageConfig {
  /** `null` = no cap is configured; the vault is unbounded. */
  readonly cap_bytes: number | null;
  readonly warn_percent: number;
  readonly critical_percent: number;
  /**
   * The percent-of-cap line background work pauses at. Defaults to the
   * warn band, and moves with `warn_percent` when that block key is set
   * and `pause_percent` is not - the lane backs off where the forecast
   * warns unless the operator names the line themselves.
   */
  readonly pause_percent: number;
  readonly warn_days: number;
  readonly critical_days: number;
}

/**
 * The `install:` block: the two settings that parameterise GENERATED
 * install and hook output.
 *
 * They live in the committed vault configuration rather than the
 * machine-local `config.yaml` because generated content is compared by
 * re-construction, so two machines sharing one vault must reconstruct the
 * same bytes. A knob that lived only on the machine would make one of
 * them report drift the other cannot see.
 */
export interface BrainInstallConfig {
  /** Seconds a generated lifecycle hook entry may run before the host kills it. */
  readonly hook_timeout_seconds?: number;
  /** Name of the MCP tool-surface profile generated install content selects. */
  readonly tool_profile?: string;
}

/** {@link BrainInstallConfig} with every field decided. */
export interface ResolvedBrainInstallConfig {
  readonly hook_timeout_seconds: number;
  readonly tool_profile: string;
}

export interface BrainLessonsConfig {
  /** Exponential half-life of the recency decay, in days. */
  readonly half_life_days?: number;
  /** Distinct-result count required to promote a lesson to `preferred`. */
  readonly corroboration_min?: number;
  /** Max lessons rendered into the digest. */
  readonly limit?: number;
}

/**
 * Optional configuration for the daily discipline report (§D of the
 * agent-discipline-tail design). Absent on vaults that have not opted
 * in; the loader returns `undefined` rather than injecting defaults.
 */
export interface DisciplineReportConfig {
  readonly enabled: boolean;
  readonly timezone: string;
  readonly watched_paths: ReadonlyArray<string>;
  readonly known_agents: ReadonlyArray<string>;
}

/**
 * Optional `guardrails:` block (v0.10.16). Tunes the dream pass
 * self-approval thresholds (`promotion_*`) and the doctor
 * instruction-file-ceiling warning (`instruction_file_max_lines`).
 *
 * Any subset of the four fields may be present; missing fields fall
 * back to `BRAIN_GUARDRAIL_DEFAULTS` via `resolveGuardrails`. Absent
 * block leaves the field undefined and keeps current behaviour
 * bit-identical.
 */
export interface BrainGuardrailConfig {
  /**
   * Minimum same-sign signal count required for the dream pass to
   * auto-promote a topic from unconfirmed to confirmed. Below this,
   * the topic is quarantined and waits for more evidence.
   */
  readonly promotion_min_signals?: number;
  /**
   * Minimum number of distinct agents that must have raised
   * same-sign signals for the topic. Defaults to `1` (i.e. no
   * cross-agent requirement).
   */
  readonly promotion_min_distinct_agents?: number;
  /**
   * Minimum age (in days) of the earliest signal in the cluster
   * before promotion is permitted. `0` means "no age gate".
   */
  readonly promotion_min_age_days?: number;
  /**
   * Hard ceiling (in lines) on vault-root instruction files
   * (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`). Files above this size
   * surface a doctor warning.
   */
  readonly instruction_file_max_lines?: number;
  /**
   * Opt-in language-agnostic prompt-injection containment (Unit 1).
   * When `true`, untrusted memory bodies surfaced into an agent-facing
   * context pack are wrapped in a provenance-carrying `<untrusted_source>`
   * delimiter and structurally neutralized (invisible/control characters
   * stripped, delimiter breakouts escaped) instead of being matched
   * against the English-only injection blocklist and blanked. Lossless
   * and identical across languages. Defaults to `false`, leaving the
   * legacy blocklist behaviour bit-identical.
   */
  readonly untrusted_source_delimiting?: boolean;
  /**
   * Opt-in derived-fact synthesis (Knowledge Provenance suite, v1.7). When
   * `true`, the `brain_derive_fact` tool is enabled: an agent supplies a
   * second-order conclusion plus its premise preference ids, and it is
   * committed as an unconfirmed preference carrying premise links and a
   * `deduced`/`inferred` provenance level. Synthesis is agent-driven (O2B runs
   * no model); the flag gates the tool, not an automatic dream phase. Defaults
   * to `false`, so the tool refuses and no derived facts are produced.
   */
  readonly derived_fact_synthesis?: boolean;
  /**
   * Opt-in provenance trust ordering (Knowledge Provenance suite, v1.7).
   * When `true`, recall orders an operator-stated rule above a machine-
   * inferred one (stated > deduced > inferred) as a stable tiebreak.
   * Defaults to `false`, leaving recall ordering byte-identical.
   */
  readonly provenance_trust_ordering?: boolean;
  /**
   * Opt-in owner-scoped fact recall (Knowledge Provenance suite, v1.7). When
   * `true`, a fact declaring an `owner:` token is returned only to a matching
   * requested scope; ownerless facts stay shared. Defaults to `false`, so
   * recall is byte-identical when no scope is requested.
   */
  readonly owner_scoped_facts?: boolean;
  /**
   * Opt-in marker write-back (today-operator-surface, t_d7be2a0c). When
   * `true`, the `@o2b set note=... field=... value=...` marker write-back
   * engine is permitted to APPLY mutations: it resolves each target
   * fail-closed, validates the assignment against the schema pack, writes
   * the frontmatter attribute, and emits one `attribute-write` audit
   * event per applied mutation. Defaults to `false`, so apply refuses and
   * only the dry-run report path (which never writes) is available.
   */
  readonly marker_writeback?: boolean;
  /**
   * Ambient extraction consent (write-side-trust wave, Task 11). Governs
   * the deterministic fact-extraction lane (`routeExtractedFacts`) that
   * captures url/email/quantity signals from user turns without an
   * explicit write. Absent or `true` is today's behaviour: ambient
   * extraction runs. An explicit `false` withholds the whole capture -
   * no signal is written, no dedup entry is consumed, and one counted,
   * logged `ambient-withheld` event per capture records the withholding
   * (the count only, never the fact text, because withheld content must
   * not be captured even redacted). Present-but-non-boolean is a hard,
   * field-named config error.
   */
  readonly ambient_writeback?: boolean;
  /**
   * Time-to-live, in days, stamped on ambient-extracted signals
   * (write-side-trust wave, Task 11): each signal carries
   * `expiration_date = created + N`, so the default read/list path
   * drops it once the window lapses (`filterExpired`). `0` (the
   * default) disables the stamp: ambient signals never expire on their
   * own, byte-identical to pre-Task-11 behaviour. A negative or
   * non-integer value is a hard, field-named config error.
   */
  readonly ambient_ttl_days?: number;
}

/**
 * Optional `feedback:` block (default-scope-feedback suite). Supplies a
 * vault-default `scope` for feedback signal writes that omit an explicit
 * per-call scope. Distinct from `owner_scoped_facts` and the vault
 * guardrails, which govern fact visibility — this only categorizes
 * freshly-recorded feedback signals.
 */
/**
 * Optional `quote_check:` block: the mode of each answer-time quote check
 * phase (`off`, `shadow` or `enforce`). A phase left out takes the
 * resolver's default.
 */
export interface BrainQuoteCheckConfig {
  readonly recall?: "off" | "shadow" | "enforce";
  readonly active?: "off" | "shadow" | "enforce";
  readonly subagent?: "off" | "shadow" | "enforce";
}

export interface BrainFeedbackConfig {
  /**
   * Default scope applied to `brain_feedback` / `o2b brain feedback`
   * writes that pass no explicit `scope`. An explicit per-call scope
   * always wins. Validated against the same constraints as a signal
   * `scope` field: non-empty after trim, single-line, and at most the
   * 128-character scope cap. Absent: scope-less calls stay scope-less,
   * byte-identical to prior behaviour.
   */
  readonly default_scope?: string;
}

/**
 * Optional runtime schema vocabulary declarations (v0.25.0 foundation).
 * These are taxonomy tokens, not replacements for operational lifecycle
 * states such as `preference.status` or `apply-evidence` results.
 */
export interface BrainSchemaConfig {
  readonly preference_types?: ReadonlyArray<string>;
  readonly signal_types?: ReadonlyArray<string>;
  readonly page_types?: ReadonlyArray<string>;
  readonly log_event_kinds?: ReadonlyArray<string>;
  readonly aliases?: ReadonlyArray<string>;
  readonly prefixes?: ReadonlyArray<string>;
  readonly link_types?: ReadonlyArray<string>;
  readonly extractable?: ReadonlyArray<string>;
  readonly expert_routing?: ReadonlyArray<string>;
}

/**
 * Root of `Brain/_brain.yaml`. `schema_version` is mandatory; unknown
 * top-level keys are tolerated as forward-compat (logged as a warning by
 * the validator, not an error).
 *
 * `primary_agent` declares which runtime owns the `dream` consolidation
 * pass for this vault. Multi-device setups (e.g. Syncthing-shared
 * vaults) benefit from a single dream-running host so signal
 * processing stays serialised. `null` (the default) means "no primary
 * declared" — every dream invocation runs without an identity check.
 * When set, dream runs from a different `agent_name` emit a stderr
 * warning and a `non_primary_agent` log-payload row but still
 * complete: enforcement is observability, not access control.
 */
export interface BrainConfig {
  readonly schema_version: number;
  readonly primary_agent: string | null;
  readonly dream: BrainDreamConfig;
  readonly retire: BrainRetireConfig;
  readonly confidence: BrainConfidenceConfig;
  readonly snapshots: BrainSnapshotsConfig;
  /**
   * Optional `rollup:` block (knowledge-intake-and-consolidation, S3).
   * Overrides the fact rollup-ladder thresholds. Absent: callers fall
   * back to the `DEFAULT_*_THRESHOLD` constants in `rollup-ladder.ts`.
   */
  readonly rollup?: BrainRollupConfig;
  /**
   * Optional `cross_topic:` block (t_642bc2b8). Opts the dream pass
   * into promoting recurring cross-topic rules. Absent: the pass never
   * fires, byte-identical to a vault that predates the block.
   */
  readonly cross_topic?: BrainCrossTopicConfig;
  /**
   * Vault-wide exclusion policy (v0.10.9). Absent when the user
   * has not declared `vault.ignore_paths` in `_brain.yaml`; the
   * resolver falls back to `DEFAULT_VAULT_IGNORE_PATHS` in that
   * case. Present with an empty `ignore_paths` array means "the
   * user explicitly wants no exclusions".
   */
  readonly vault?: BrainVaultConfig;
  /**
   * Optional `active.most_applied` block (v0.10.11). Drives both the
   * `Most-applied (Nd)` section in `Brain/active.md` and the
   * mirrored `most_applied` block in `brain_digest`.
   */
  readonly active?: BrainActiveConfig;
  /**
   * Optional `lessons:` block (t_62363378). Tunes the signed,
   * recency-scored lessons digest (`Brain/lessons.md`): decay
   * half-life, corroboration threshold, and rendered limit. Absent:
   * callers fall back to the `LESSONS_*` defaults in policy.ts.
   */
  readonly lessons?: BrainLessonsConfig;
  /**
   * Optional `maintenance:` block (t_992f0c33). Vault-side policy for the
   * quiet-window lane: the host-pressure gate's threshold and the
   * consecutive-failure limit past which a task is refused unforced.
   * Absent: callers fall back to `BRAIN_MAINTENANCE_DEFAULTS` via
   * `resolveMaintenance`, which leaves the pressure gate unconfigured.
   */
  readonly maintenance?: BrainMaintenanceConfig;
  /**
   * Optional `install:` block. Parameterises generated install and hook
   * output; absent leaves `BRAIN_INSTALL_DEFAULTS` in force, which is the
   * output every vault generated before the block existed.
   */
  readonly install?: BrainInstallConfig;
  /** Optional daily discipline-report configuration (§D). Absent when not configured. */
  readonly discipline_report?: DisciplineReportConfig;
  /**
   * Optional `guardrails:` block (v0.10.16). Tunes the dream pass
   * self-approval thresholds and the instruction-file-ceiling
   * warning. Absent: callers fall back to `BRAIN_GUARDRAIL_DEFAULTS`
   * via `resolveGuardrails`, keeping current behaviour bit-identical.
   */
  readonly guardrails?: BrainGuardrailConfig;
  /**
   * Optional `link_graph:` block (v0.10.17). Tunes the MOC audit
   * thresholds and names the vault-root instruction file the
   * `brain_context` envelope surfaces. Absent: callers fall back to
   * `BRAIN_LINK_GRAPH_DEFAULTS` via `resolveLinkGraph`.
   */
  readonly link_graph?: BrainLinkGraphConfig;
  /**
   * Optional `temporal:` block (v0.10.18). Drives the temporal +
   * synthesis subsystem (`src/core/brain/temporal/`) - stale-watch
   * thresholds, weekly window alignment, daily window offset.
   * Absent: callers fall back to `BRAIN_TEMPORAL_DEFAULTS` via
   * `resolveTemporal`.
   */
  readonly temporal?: BrainTemporalConfig;
  /**
   * Optional `notes:` block (v0.11.0). Declares vault-relative
   * folders the agent may READ user-authored notes from (daily
   * journal, weekly notes, ...). Absent or empty list means the
   * agent does not read any user-authored notes. Agents never write
   * to these paths - the type is `read_paths` for a reason.
   */
  readonly notes?: BrainNotesConfig;
  /**
   * Optional `write_binding:` block (provenance-at-the-boundary, unit
   * B). Bounds where a CALLER-NAMED write may land. Absent: no binding
   * is in force and every write path is byte-identical to a tree that
   * has never heard of the key.
   */
  readonly write_binding?: BrainWriteBindingConfig;
  /**
   * Optional `sessions:` block (Memory Integrity Suite). Capture
   * boundaries for session/message ingestion. Absent: every session
   * is captured - bit-identical to pre-boundary behaviour.
   */
  readonly sessions?: BrainSessionsConfig;
  /**
   * Optional `health:` block (v0.14.0). Tunes the semantic-health
   * detectors and the remediation step cap. Absent: callers fall back
   * to `BRAIN_HEALTH_DEFAULTS` via `resolveHealth`.
   */
  readonly health?: BrainHealthConfig;
  /**
   * Optional `embeddings:` block. Carries the operator's own record of a
   * decommission announcement for their embedding model, layered over the
   * survey compiled into this build. Absent: the survey answers alone.
   */
  readonly embeddings?: BrainEmbeddingsConfig;
  /**
   * Optional `decision_model:` block. A vault can only opt out of the
   * decision-model feature (`enabled: false`); it can never enable it,
   * add uses, raise a mode or change the endpoint.
   */
  readonly decision_model?: BrainDecisionModelConfig;
  /**
   * Optional `integrity:` block (context-integrity-gates). Chooses where
   * refusal begins for the owner-scoped delivery filter and the
   * embedding-store ABI check, and bounds how long a context pack stays
   * valid. Absent: callers fall back to `BRAIN_INTEGRITY_DEFAULTS` via
   * `resolveIntegrity`, which leaves every existing vault unchanged.
   */
  readonly integrity?: BrainIntegrityConfig;
  /**
   * Optional runtime schema vocabulary declarations. Absent by default;
   * consumers resolve built-ins through `resolveSchemaVocabulary`.
   */
  readonly schema?: BrainSchemaConfig;
  /**
   * Optional `feedback:` block (default-scope-feedback suite). Supplies
   * a default scope for feedback signal writes that omit an explicit
   * per-call scope. Absent: scope-less calls stay scope-less.
   */
  readonly feedback?: BrainFeedbackConfig;
  /**
   * Optional `quote_check:` block. The per-phase modes of the answer-time
   * quote check. Absent: every phase takes the resolver's default.
   */
  readonly quote_check?: BrainQuoteCheckConfig;
  /**
   * Optional `hygiene:` block (continuity-hygiene-freshness suite).
   * Tunes the hygiene pipeline: the external conflict-resolver command
   * (operator-configured only - never accepted from a tool argument)
   * and the semantic dedup threshold. Absent: no resolver, default
   * threshold.
   */
  readonly hygiene?: BrainHygieneConfig;
  /**
   * Optional `anticipatory:` block (continuity-hygiene-freshness
   * suite). Tunes the anticipatory context cache refreshed by
   * lifecycle hooks. Absent: built-in TTL and budget defaults.
   */
  readonly anticipatory?: BrainAnticipatoryConfig;
  /**
   * Optional `recall:` block (continuity-hygiene-freshness suite).
   * Selects the per-entry budget trim strategy for context-pack and
   * pre-compress. Absent: the historical hard cut.
   */
  readonly recall?: BrainRecallConfig;
  /**
   * Optional `context:` block (t_a567cc12). The operator's declared
   * model context window. Absent: consumers resolve their default,
   * byte-identical to a vault that predates the block.
   */
  readonly context?: BrainContextConfig;
  /**
   * Optional `recall_inject:` block. Declares the named slices the
   * recall-inject hook retrieves and renders as headed groups. Absent:
   * the single implicit relevance slice.
   */
  readonly recall_inject?: BrainRecallInjectConfig;
  /**
   * Optional `storage:` block (storage lifecycle). The operator's
   * capacity policy: an optional byte cap and the warn / critical
   * thresholds the forecast tiers at. Absent: callers fall back to
   * `BRAIN_STORAGE_DEFAULTS` via `resolveStorage`, with the cap absent -
   * unbounded, nothing pauses, nothing refuses.
   */
  readonly storage?: BrainStorageConfig;
}

/** Optional `hygiene:` block (continuity-hygiene-freshness suite). */
export interface BrainHygieneConfig {
  /** External conflict-resolver command (JSON stdin/stdout, fail-open). */
  readonly resolver_cmd?: string;
  /** Cosine threshold for semantic dedup, in (0, 1]. Default 0.97. */
  readonly dedup_threshold?: number;
}

/** Optional `anticipatory:` block (continuity-hygiene-freshness suite). */
export interface BrainAnticipatoryConfig {
  /** Cache freshness/debounce window in seconds. Default 120. */
  readonly ttl_seconds?: number;
  /** Token budget of the cached context pack. Default 2000. */
  readonly max_tokens?: number;
}

/** Optional `recall:` block (continuity-hygiene-freshness suite). */
export interface BrainRecallConfig {
  /** Per-entry trim strategy: historical hard cut or the staged ladder. */
  readonly degradation?: "hard-cut" | "staged";
}

/**
 * Optional `context:` block (t_a567cc12). The operator's declaration of
 * the host model's real context window, in tokens, sizing context packs,
 * preset suggestions and compact guidance. Absent: consumers resolve
 * their declared default. A stored value may lie outside the range a
 * consumer supports - this block records what the operator declared,
 * and the resolving consumer clamps it and discloses the clamp.
 */
export interface BrainContextConfig {
  /** The model context window, in tokens. */
  readonly window_tokens?: number;
}

/** One operator-declared recall slice from the `recall_inject:` block. */
export interface RecallSliceSpec {
  /** Matches `^[a-z][a-z0-9]{0,23}$`, so `slice_<name>_<field>` splits unambiguously. */
  readonly name: string;
  /** Group heading in the rendered brief. Defaults to the name. */
  readonly heading: string;
  /** Vault-relative path prefix, forward slashes. `null`: no path filter. */
  readonly pathPrefix: string | null;
  /** Frontmatter `type` values. Empty: no class filter. */
  readonly types: ReadonlyArray<string>;
  /** Note limit in 1..10. `null`: the global cap applies. */
  readonly limit: number | null;
  /** Char budget in 100..8000. `null`: the global cap applies. */
  readonly maxChars: number | null;
}

/** Optional `recall_inject:` block. */
export interface BrainRecallInjectConfig {
  /** Declared order, at most 6. */
  readonly slices: ReadonlyArray<RecallSliceSpec>;
}

/**
 * Optional `notes:` block (v0.11.0). User-authored notes the agent
 * may read from. The list is purely a READ surface: `scan-inline`
 * and session-import scan these roots for `@o2b` markers. The agent
 * never writes here; user-named folders (`Daily/`, `Journal/`, ...)
 * stay user-owned.
 */
export interface BrainNotesConfig {
  /**
   * Vault-relative folders the agent may read from. Empty or absent
   * list means "no user-authored notes to scan".
   */
  readonly read_paths?: ReadonlyArray<string>;
}

export interface ResolvedBrainNotesConfig {
  readonly read_paths: ReadonlyArray<string>;
}

/**
 * Optional `write_binding:` block (provenance-at-the-boundary, unit B).
 * The vault-relative prefixes a CALLER-NAMED write may land under.
 *
 * The authority is this file, which the operator controls and which no
 * MCP call can rewrite - never the caller's claimed identity. This
 * system has no credential: agent identity is an environment variable,
 * else a config key, else the literal `agent`, and ten tool families
 * accept a caller-supplied `agent` string that overrides it verbatim, so
 * a fence keyed to it would be bypassed by passing a different string.
 *
 * Absent block, or a block that omits `path_prefixes`, means no binding
 * is in force and every write path behaves exactly as it did before the
 * key existed. An empty list is rejected at load: a list that admits no
 * path is an off switch, and the way to turn the binding off is to
 * remove the block.
 */
export interface BrainWriteBindingConfig {
  /**
   * Vault-relative POSIX prefixes, normalised (no leading `./`, no
   * trailing `/`). A target is admitted when it equals one of these or
   * lies under it segment-wise.
   */
  readonly path_prefixes?: ReadonlyArray<string>;
}

/**
 * Optional `sessions:` block (Memory Integrity Suite). Capture
 * boundaries for runtime session ingestion: ignored sessions produce
 * nothing, stateless sessions read but never write, and suppressed
 * messages never become Brain evidence. Session patterns are anchored
 * globs (`*`, `?`); message patterns are regexes.
 */
export interface BrainSessionsConfig {
  readonly ignore_patterns?: ReadonlyArray<string>;
  readonly stateless_patterns?: ReadonlyArray<string>;
  readonly ignore_message_patterns?: ReadonlyArray<string>;
  /**
   * Payload registry (t_35440e83): a data URI or base64 run longer than
   * this many characters is externalized to `Brain/.payloads/` on
   * session import instead of being stored inline.
   */
  readonly payload_max_inline_chars?: number;
  /**
   * Payload registry: a recalled turn whose text is still longer than
   * this after blob externalization is externalized as a whole, leaving
   * a bounded preview and a placeholder in the continuity row.
   */
  readonly payload_max_text_chars?: number;
}

/** Resolved payload-registry thresholds of the `sessions:` block. */
export interface ResolvedSessionPayloadPolicy {
  readonly max_inline_chars: number;
  readonly max_text_chars: number;
}

export interface ResolvedBrainSessionsConfig {
  readonly ignore_patterns: ReadonlyArray<string>;
  readonly stateless_patterns: ReadonlyArray<string>;
  readonly ignore_message_patterns: ReadonlyArray<string>;
}

/**
 * Concrete (fully-resolved) guardrail config. Returned by
 * `resolveGuardrails(cfg)` so consumers do not have to handle
 * optionals - the resolver fills missing fields with
 * `BRAIN_GUARDRAIL_DEFAULTS`.
 */
export interface ResolvedBrainGuardrailConfig {
  readonly promotion_min_signals: number;
  readonly promotion_min_distinct_agents: number;
  readonly promotion_min_age_days: number;
  readonly instruction_file_max_lines: number;
  readonly untrusted_source_delimiting: boolean;
  readonly derived_fact_synthesis: boolean;
  readonly provenance_trust_ordering: boolean;
  readonly owner_scoped_facts: boolean;
  readonly marker_writeback: boolean;
  /** Ambient extraction consent; `false` only when the operator wrote it. */
  readonly ambient_writeback: boolean;
  /** Ambient signal TTL in days; `0` stamps nothing. */
  readonly ambient_ttl_days: number;
}

/**
 * Optional `link_graph:` block (v0.10.17). Drives the MOC audit
 * threshold heuristics. Absent: callers fall back to
 * `BRAIN_LINK_GRAPH_DEFAULTS` via `resolveLinkGraph`.
 *
 * Both knobs are purely structural - link counts and ratios over
 * body length. No vocabulary detection of "this looks like a MOC".
 */
export interface BrainLinkGraphConfig {
  /**
   * Minimum number of outbound wikilinks a note must have for
   * `auditMoc` to treat it as a MOC candidate. Below this the audit
   * throws so callers don't misinterpret a thin note as a hub.
   */
  readonly moc_min_outbound_links?: number;
  /**
   * Minimum ratio of wikilink characters to non-whitespace body
   * characters. A high-density link-list note crosses this; a prose
   * note with a few inline references does not.
   */
  readonly moc_min_link_ratio?: number;
  /**
   * Vault-relative path of the user-authored instruction file the
   * `brain_context` envelope optionally surfaces. Defaults to
   * `VAULT.md`. The file is read on demand, NOT injected by a
   * scheduler.
   */
  readonly vault_instruction_file?: string;
}

export interface ResolvedBrainLinkGraphConfig {
  readonly moc_min_outbound_links: number;
  readonly moc_min_link_ratio: number;
  readonly vault_instruction_file: string;
}

/**
 * Optional `temporal:` block (v0.10.18). Tunes the temporal +
 * synthesis subsystem (`src/core/brain/temporal/`).
 *
 * All knobs are purely structural - thresholds in days and ISO-8601
 * weekday numbers. No language-specific defaults; no vocabulary
 * detection.
 */
export interface BrainTemporalConfig {
  /**
   * Days since a preference's most-recent event before it is reported
   * by `findStaleEntries`. Positive integer.
   */
  readonly stale_pref_days?: number;
  /**
   * Days since a signal's most-recent event before it is reported as
   * stale. Positive integer.
   */
  readonly stale_signal_days?: number;
  /**
   * Days since a Brain/log/ file was last touched before it is
   * reported as stale. Positive integer.
   */
  readonly stale_log_days?: number;
  /**
   * Weekly-synthesis window alignment. ISO-8601 weekday number
   * (1 = Monday ... 7 = Sunday). Default 1.
   */
  readonly weekly_start_dow?: number;
  /**
   * Daily-brief window offset from UTC in whole hours, range -23..23.
   * 0 means days align with UTC midnight. Non-zero values let
   * non-UTC vaults align daily briefs with local midnight without
   * adding a full timezone library.
   */
  readonly daily_window_offset_hours?: number;
}

/**
 * Concrete (fully-resolved) temporal config. Returned by
 * `resolveTemporal(cfg)` so consumers do not branch on optionals.
 */
export interface ResolvedBrainTemporalConfig {
  readonly stale_pref_days: number;
  readonly stale_signal_days: number;
  readonly stale_log_days: number;
  readonly weekly_start_dow: number;
  readonly daily_window_offset_hours: number;
}

/**
 * Optional `health:` block (v0.14.0). Tunes the semantic-health
 * detectors (contradiction / concept-gap / stale-claim) and the
 * remediation step cap. Absent: callers fall back to
 * `BRAIN_HEALTH_DEFAULTS` via `resolveHealth`.
 */
/**
 * Optional `embeddings:` block. The two keys are declared together or not
 * at all - see `policy/blocks/embeddings.ts` for why half a declaration
 * is a refusal rather than a default.
 */
export interface BrainEmbeddingsConfig {
  /** Exact model string the declaration is about. */
  readonly sunset_model?: string;
  /** Announced decommission date, ISO-8601 date or timestamp. */
  readonly sunset_at?: string;
}

/** Optional `decision_model:` block; see `policy/blocks/decision-model.ts`. */
export interface BrainDecisionModelConfig {
  /** Only `false` is honoured: the vault opted out of every use. */
  readonly enabled?: false;
}

export interface BrainHealthConfig {
  /** Minimum principle jaccard for a contradiction pair. Float in (0, 1]. */
  readonly contradiction_jaccard?: number;
  /** Minimum document frequency for a concept gap. Positive integer. */
  readonly concept_gap_min_frequency?: number;
  /** Age (days) past which a confirmed preference's evidence is stale. Positive integer. */
  readonly stale_claim_max_age_days?: number;
  /** Maximum auto-safe steps a single remediation run applies. Positive integer. */
  readonly remediation_step_cap?: number;
  /**
   * Wall-clock ceiling (days) on a materialized artifact's age before
   * the `--if-stale` fast-path recomputes it even though no input moved.
   * Positive integer. Without it the freshness gate is purely
   * content-relative, so an artifact materialized once is fresh for the
   * rest of the vault's life.
   */
  readonly materialize_max_age_days?: number;
  /**
   * Acknowledge-before watermark. When set, advisory concept-gap and
   * batch-inflation findings entirely older than this instant are hidden
   * from the semantic-health report and verdict. Date-only `YYYY-MM-DD`
   * or a full ISO-8601 timestamp. Absent: the feature is off.
   */
  readonly silence_before?: string;
}

/**
 * Concrete (fully-resolved) health config. Returned by
 * `resolveHealth(cfg)` so consumers do not branch on optionals.
 */
export interface ResolvedBrainHealthConfig {
  readonly contradiction_jaccard: number;
  readonly concept_gap_min_frequency: number;
  readonly stale_claim_max_age_days: number;
  readonly remediation_step_cap: number;
  readonly materialize_max_age_days: number;
  /** Acknowledge-before watermark, or `null` when the feature is off. */
  readonly silence_before: string | null;
}

/**
 * Optional `integrity:` block (context-integrity-gates). Chooses where
 * refusal begins for the two gates whose correct strictness the
 * ENVIRONMENT decides rather than the release, and bounds how long a
 * context pack stays valid. Absent: callers fall back to
 * `BRAIN_INTEGRITY_DEFAULTS` via `resolveIntegrity`.
 *
 * Every field is an operator knob, so an out-of-range value is a hard
 * error at load time and never clamps: a gate that silently reverted to
 * a laxer mode would be the exact silent degradation this block exists
 * to remove.
 */
export interface BrainIntegrityConfig {
  /**
   * Where owner-scoped isolation begins on the context-delivery
   * surfaces. Defaults to `off` because every module on that path
   * documents a "null scope is byte-identical" contract, so enabling it
   * by default would silently narrow existing vaults.
   */
  readonly owner_scope_delivery?: GateMode;
  /**
   * Where caller-named ownership begins to be refused on the WRITE lanes
   * (write-side-trust). Defaults to `off` because every existing vault
   * has callers naming owners freely - importers restoring pages,
   * surfaces that know better - and a default that refused would break
   * them on upgrade. A sibling of `owner_scope_delivery`, not a mode on
   * it: the two gates stay separable because their `warn` semantics
   * already differ (stamp-and-allow here versus allow-and-log there).
   */
  readonly owner_scope_writes?: GateMode;
  /**
   * Where the embedding-store ABI/model/dimension check begins on the
   * read path. Defaults to `warn` because the sqlite-vec version is not
   * stable across environments: two peers on different builds would each
   * see a mismatch, and a hard gate could produce a rebuild loop across
   * a synced vault.
   */
  readonly embedding_abi?: GateMode;
  /**
   * How long a context pack stays servable after it was built, in
   * seconds. Positive integer. The provenance stamp is the primary
   * invalidator; this window is the backstop for changes a stamp cannot
   * observe.
   */
  readonly pack_validity_seconds?: number;
}

/**
 * Concrete (fully-resolved) integrity config. Returned by
 * `resolveIntegrity(cfg)` so consumers do not branch on optionals.
 */
export interface ResolvedBrainIntegrityConfig {
  readonly owner_scope_delivery: GateMode;
  readonly owner_scope_writes: GateMode;
  readonly embedding_abi: GateMode;
  readonly pack_validity_seconds: number;
}

// ----- Doctor / trust-layer shapes -------------------------------------------
//
// Shared between `doctor.ts` and the `trust/` helpers it calls
// (`compute-trust-verdict.ts`, `instruction-file-ceiling.ts`,
// `operator-summary.ts`). Living here — a plain-data leaf module with
// no imports of its own — lets those helpers depend on the shapes
// without importing `doctor.ts` itself.

export type DoctorSeverity = "warning" | "error";

/**
 * One structured finding. `code` is a stable identifier so callers can
 * filter or aggregate without parsing the `message`.
 */
export interface DoctorIssue {
  readonly severity: DoctorSeverity;
  readonly code: string;
  /** Vault-absolute path of the offending file, when known. */
  readonly path?: string;
  /** Human-readable description, suitable for `--text` rendering. */
  readonly message: string;
  /**
   * Frontmatter field the broken reference sits in (`broken-wikilink`).
   *
   * no-dead-ends, task 12. The field name and the target below used to
   * exist only inside `message`, so an applier deciding prune-versus-
   * review had to regex the sentence - which is how a detector and an
   * applier come to disagree about what was detected. Both are optional
   * because only the link codes carry them; every other issue is
   * byte-identical to what it was.
   */
  readonly field?: string;
  /**
   * The artifact a reference points at (`broken-wikilink`,
   * `broken-backlinks`), or the folded key of the state that changed
   * under its consumers (`stale-dependency`). In both readings it is
   * what the sources below name.
   */
  readonly target?: string;
  /**
   * The things that reference {@link target}: artifact basenames for
   * `broken-backlinks`, where the dangling target has no file so the
   * issue carries no `path` and these are all an operator can act on;
   * consumer identities for `stale-dependency`, capped at that check's
   * per-state limit while the message carries the true total.
   */
  readonly sources?: ReadonlyArray<string>;
  /**
   * The exact command that repairs this finding, when one mechanical
   * repair exists and the general doctor's `CheckResult.fix` shape
   * already models it (`orphan-session-ref`). Optional and additive:
   * every issue that does not carry one is byte-identical to what it
   * was, so JSON consumers and the drift censuses see no change. The
   * command is a structural CLI string - the verb that owns the repair,
   * never prose - and the doctor never runs it.
   */
  readonly fix?: string;
}

/**
 * Aggregate verdict introduced in v0.10.16. Compresses doctor errors,
 * dream warnings, and verification-delta counts into one of three
 * states an operator can act on at a glance.
 */
export type TrustVerdict = "clean" | "watch" | "investigate";

/**
 * Warning entry produced by the instruction-file-ceiling helper
 * (v0.10.16). Doctor surfaces these as a parallel array so the
 * trust verdict has structured input without having to grep the
 * generic `warnings` list.
 */
export interface InstructionFileCeilingWarning {
  /** Vault-relative path of the offending instruction file. */
  readonly path: string;
  /** Observed line count. */
  readonly lines: number;
  /** Configured ceiling at the time of the check. */
  readonly ceiling: number;
}
