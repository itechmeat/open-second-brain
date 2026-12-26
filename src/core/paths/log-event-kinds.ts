/**
 * The kinds of the brain log events, in the paths kernel beside the brain
 * types that are planned into it. The schema vocabulary takes its built-in
 * log event kinds from here, and the brain types keep exporting the table.
 */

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
   * `signal-suppressed` - a fresh signal landed on a topic that the
   * user explicitly retired via `o2b brain reject <pref> --reason`.
   * Dream emits one event per suppressed signal and does NOT count it
   * toward a new candidate preference. The audit row carries the
   * original retired-pref wikilink + the user's reason so the
   * suppression decision is recoverable.
   */
  signalSuppressed: "signal-suppressed",
  /**
   * `scan-inline` (§9) - operator ran `o2b brain scan-inline`.
   * Payload: counters (`scanned`, `created`, `deduped`, `malformed`).
   */
  scanInline: "scan-inline",
  /**
   * `import-session` (§16) - operator ran
   * `o2b brain import-session <path>`. One log block per session
   * file; payload references the file and adapter id.
   */
  importSession: "import-session",
  /**
   * `merge` (§12) - operator ran `o2b brain merge <keep> <drop>`.
   * Payload carries both wikilinks plus union-size of `evidenced_by`
   * and the summed counters as raw integers for audit grepping.
   */
  merge: "merge",
  /**
   * `upgrade` (§22) - operator ran `o2b brain upgrade --apply`. Payload
   * carries the pre-apply snapshot run id, agent identity, and the
   * vault-relative paths of every managed file that was rewritten.
   */
  upgrade: "upgrade",
  /**
   * `import-claude-memory` - operator imported Claude Code memory via
   * `o2b brain import-claude-memory <path>`. One log block per import;
   * payload carries counters for created, updated, recreated, and skipped
   * entries, plus conflict and snapshot information.
   */
  importClaudeMemory: "import-claude-memory",
  /**
   * `promote-host-memory` - operator promoted continuity host_memory_write
   * records via `o2b brain continuity promote --apply` (issue #277). One
   * log block per promotion run; payload carries counters for created,
   * updated, recreated, and skipped records, plus conflict, privacy-drop
   * and redaction counts, and snapshot information.
   */
  promoteHostMemory: "promote-host-memory",
  /**
   * `note` (§32B, v0.10.8) - one narrative-milestone line written by
   * the `brain_note` MCP tool. Payload carries `text` (one-line
   * description) and `agent`. Not consumed by the dream pass beyond
   * counting; it exists so an agent has a Brain-native home for
   * "release X shipped" / "PR Y merged" / "discovered fact Z" lines
   * instead of falling back to the deprecated `event_log_append`
   * surface.
   */
  note: "note",
  /**
   * `session-lifecycle` - runtime hook observation for session starts,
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
   * `restore` - the owner brought back a rule the nightly pass had retired
   * (`o2b brain rules restore`). Payload carries the `preference` as its id
   * alone and the `agent`.
   */
  restore: "restore",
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
  /**
   * `store-migration-import` - a store migration of this machine is about
   * to import. The last line a migration writes before the first record of
   * its import, so a machine that has received the log and not yet the
   * store files knows that there are some to wait for. Payload carries the
   * migration's `run_id` and its `snapshot`. The snapshot event of such a
   * migration names this kind as its `import_event`; one that does not is
   * of a release that never wrote it, and leaves open whether it imported.
   */
  storeMigrationImport: "store-migration-import",
} as const;
