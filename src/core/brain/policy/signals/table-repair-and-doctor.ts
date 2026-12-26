/**
 * The first part of the diagnostic signal registry (`registry.ts`), in
 * registry order: the auto-repairable fixer classes, the doctor issue
 * classes the fixers back, and the doctor classes detected but not
 * repaired automatically.
 */

import type { DiagnosticSignal } from "./signal.ts";
import { REPAIR_CODE } from "./codes.ts";

export const REPAIR_AND_DOCTOR_SIGNALS: ReadonlyArray<DiagnosticSignal> = [
  // --- Auto-repairable fixer classes ---
  {
    code: REPAIR_CODE.walGap,
    issueClass: "dangling dream workrun (WAL gap)",
    nextCommand: "o2b brain doctor --repair --apply",
    autoRepairable: true,
  },
  {
    code: REPAIR_CODE.orphanedReference,
    issueClass: "orphaned evidence reference",
    nextCommand: "o2b brain doctor --repair --apply",
    autoRepairable: true,
  },
  // --- Doctor issue classes the fixers back (kept for hint lookup) ---
  {
    code: "dangling-workrun",
    issueClass: "dangling dream workrun (WAL gap)",
    nextCommand: "o2b brain doctor --repair --apply",
    autoRepairable: true,
  },
  {
    code: "broken-wikilink",
    issueClass: "broken frontmatter reference",
    nextCommand: "o2b brain doctor --repair --apply",
    autoRepairable: true,
  },
  // --- Detected-but-not-auto-repairable doctor classes ---
  {
    code: "board-capture-silent",
    issueClass: "task board capture silent while sessions ran",
    nextCommand: "o2b brain board show",
    autoRepairable: false,
  },
  {
    code: "board-name-taken",
    issueClass: "every vault board name is a file of the user's",
    nextCommand: "o2b view render",
    autoRepairable: false,
  },
  {
    code: "config-missing",
    issueClass: "missing Brain config",
    nextCommand: "o2b brain init",
    autoRepairable: false,
  },
  {
    code: "store-missing",
    issueClass: "brain store not created yet",
    nextCommand: "o2b store init",
    autoRepairable: false,
  },
  // The store 2.0.0 left outside the vault (patch 2.0.1): a person runs
  // the move with the agent sessions closed; nothing moves it by itself.
  {
    code: "store-outside-vault",
    issueClass: "the brain store is outside the vault, so no other machine receives it",
    nextCommand: "o2b store move-into-vault",
    autoRepairable: false,
  },
  {
    code: "store-late-writes",
    issueClass: "an older process wrote to the old store folder after the move",
    nextCommand: "o2b store move-into-vault --carry",
    autoRepairable: false,
  },
  {
    code: "view-writer-silent",
    issueClass: "the human view writer has published nothing for days",
    nextCommand: "o2b view writer --here",
    autoRepairable: false,
  },
  // The dream owner (change agent-neutral-dream, design D7): advice on
  // who runs live dream passes on this brain.
  {
    code: "dream-owner-unbound",
    issueClass: "no dream owner is bound",
    nextCommand: "o2b dream owner --here",
    autoRepairable: false,
  },
  {
    code: "dream-owner-elsewhere",
    issueClass: "another device is the dream owner",
    nextCommand: "o2b dream owner",
    autoRepairable: false,
  },
  {
    code: "dream-owner-pending",
    issueClass: "a dream owner transfer is pending",
    nextCommand: "o2b dream owner",
    autoRepairable: false,
  },
  // The dream work queue (change dream-work-queue, design D8).
  {
    code: "dream-queue-parked",
    issueClass: "dream work is parked after repeated failures",
    nextCommand: "o2b dream queue",
    autoRepairable: false,
  },
  {
    code: "dream-queue-backlog",
    issueClass: "ready dream work has waited too long",
    nextCommand: "o2b dream queue",
    autoRepairable: false,
  },
  // The rules the pass retired before a use of them had arrived.
  {
    code: "rules-restorable",
    issueClass: "rules the pass retired can come back",
    nextCommand: "o2b brain rules restore",
    autoRepairable: false,
  },
  // The dream replay (change dream-replay, design D10).
  {
    code: "dream-replay-gap",
    issueClass: "a dream window waits for a source that cannot be read completely",
    nextCommand: "o2b dream owner",
    autoRepairable: false,
  },
  {
    code: "dream-replay-rebased",
    issueClass: "a dream window was admitted after shards were replaced or rewritten",
    nextCommand: "o2b dream owner",
    autoRepairable: false,
  },
  {
    code: "dream-questions-waiting",
    issueClass: "closed questions of dream wait for an answer",
    nextCommand: "o2b dream queue",
    autoRepairable: false,
  },
  // The launched agent (change dream-launched-agent, design D8).
  {
    code: "dream-agent-unset",
    issueClass: "work waits that only the dream agent may do and none is set",
    nextCommand: "o2b dream agent set",
    autoRepairable: false,
  },
  {
    code: "dream-agent-unverified",
    issueClass: "the dream agent command was never verified",
    nextCommand: "o2b dream agent check",
    autoRepairable: false,
  },
  {
    code: "dream-agent-failed",
    issueClass: "the last dream agent run failed",
    nextCommand: "o2b dream agent check",
    autoRepairable: false,
  },
  {
    code: "dream-drafts-waiting",
    issueClass: "text answers of the dream agent await review",
    nextCommand: "o2b dream queue",
    autoRepairable: false,
  },
  // The dream day (change dream-session-trigger, design D7).
  {
    code: "dream-auto-off",
    issueClass: "automatic dream is off, so no session starts a dream pass",
    nextCommand: "o2b dream status",
    autoRepairable: false,
  },
  {
    code: "dream-day-open",
    issueClass: "the dream day has stayed open for more than one day",
    nextCommand: "o2b dream status",
    autoRepairable: false,
  },
  {
    code: "dream-worker-lost",
    issueClass: "the dream worker ended without recording an outcome",
    nextCommand: "o2b dream status",
    autoRepairable: false,
  },
  {
    code: "dream-work-unanswerable",
    issueClass: "dream work waits that nothing on this machine answers",
    nextCommand: "o2b dream queue",
    autoRepairable: false,
  },
  {
    code: "dream-queue-rejected",
    issueClass: "the dream work queue holds records that break its rules",
    nextCommand: "o2b dream queue",
    autoRepairable: false,
  },
  {
    code: "dream-owner-agent-differs",
    issueClass: "the declared primary agent is not the dream owner's agent",
    nextCommand: "o2b dream owner",
    autoRepairable: false,
  },
  {
    // The last topic planning pass made no topic: the records no topic
    // holds name no project. Linking the directory an agent works in
    // gives its new records one.
    code: "topics-records-without-project",
    issueClass: "no topic is made because the records name no project",
    nextCommand: "o2b brain project link",
    autoRepairable: false,
  },
  {
    // The dry run is the first step whether or not the store exists:
    // it reads the legacy tree alone. The finding names `o2b store
    // init` before it when no store exists yet.
    code: "migration-available",
    issueClass: "brain store migration available",
    nextCommand: "o2b brain migrate-store --dry-run",
    autoRepairable: false,
  },
  {
    // The automatic migration's last attempt failed; the finding names
    // the same manual run, which the user may start without waiting
    // for the next automatic attempt.
    code: "store-migration-failed",
    issueClass: "automatic brain store migration failed",
    nextCommand: "o2b brain migrate-store",
    autoRepairable: false,
  },
  {
    // The run lists every such file, and the advice ends with it.
    code: "files-older-than-store",
    issueClass: "vault files older than what the brain store holds",
    nextCommand: "o2b brain migrate-store",
    autoRepairable: false,
  },
  {
    // The run lists them, and imports those whose missing text has arrived.
    code: "files-wait-for-store",
    issueClass: "vault files waiting for a text of the brain store",
    nextCommand: "o2b brain migrate-store",
    autoRepairable: false,
  },
  {
    // No device of the migration cohort is pending any more (change
    // stale-device-retirement): the removal is the owner's command.
    code: "legacy-tree-can-leave",
    issueClass: "the legacy tree can leave the vault",
    nextCommand: "o2b brain migrate-store --remove-legacy",
    autoRepairable: false,
  },
  {
    // The legacy tree left the vault, and this machine's own legacy
    // folder (index, caches the sync never carried) is still in it.
    code: "legacy-local-files-left",
    issueClass: "this machine's legacy folder is still in the vault",
    nextCommand: "o2b brain migrate-store --remove-legacy",
    autoRepairable: false,
  },
  {
    code: "config-invalid",
    issueClass: "invalid Brain config",
    nextCommand: "o2b brain doctor",
    autoRepairable: false,
  },
  {
    code: "schema-version-unknown",
    issueClass: "unknown schema version",
    nextCommand: "o2b brain upgrade --apply",
    autoRepairable: false,
  },
  {
    code: "principle-corrupted",
    issueClass: "corrupted preference principle",
    nextCommand: "o2b brain upgrade --apply",
    autoRepairable: false,
  },
  {
    code: "content-hash-drift",
    issueClass: "content-hash drift",
    nextCommand: "o2b brain doctor --remediate",
    autoRepairable: false,
  },
  {
    code: "duplicate-preferences",
    issueClass: "duplicate preferences",
    nextCommand: "o2b brain merge <keep> <drop>",
    autoRepairable: false,
  },
  {
    // Two topic spellings that fold onto one dream-pass key. The exit
    // is the same as the duplicate above because the required end
    // state is the same - one owner for the key - and it is the only
    // structural command that reaches it; renaming a topic is a hand
    // edit, which a next-step hint cannot spell.
    code: "topic-key-collision",
    issueClass: "topic key claimed by two spellings",
    nextCommand: "o2b brain merge <keep> <drop>",
    autoRepairable: false,
  },
  {
    code: "orphan-evidence",
    issueClass: "orphaned apply-evidence artifact",
    nextCommand: "o2b brain audit",
    autoRepairable: false,
  },
  {
    // An observation signal whose session_ref resolves to no session
    // or continuity record. The exit is the detach verb, which is
    // dry-run by default and confirm-gated; `autoRepairable` stays
    // false because the doctor's repair planner has no fixer for it -
    // the repair lives behind the verb the issue's `fix` field names.
    code: "orphan-session-ref",
    issueClass: "observation whose session_ref resolves to no session",
    nextCommand: "o2b brain orphan-repair",
    autoRepairable: false,
  },
  {
    code: "broken-backlinks",
    issueClass: "broken Brain backlink",
    nextCommand: "o2b brain backlinks",
    autoRepairable: false,
  },
  {
    // U3, silence-is-not-an-answer. The reverse of the backlink
    // question above: not "this reference points at nothing" but
    // "this reference points at something that has since changed,
    // and the thing holding it predates the change". The trail of
    // the state itself is where an operator starts, because it says
    // what the rule became and why.
    code: "stale-dependency",
    issueClass: "consumer resting on a superseded state",
    nextCommand: "o2b brain audit <pref-id>",
    autoRepairable: false,
  },
  {
    // C1, evidence-at-the-boundary. The exit is the wider view of the
    // same measurement: the check reports one fixed window, and the
    // per-channel rollup over an operator-chosen one is what says
    // whether the transport ever delivered or merely stopped.
    code: "recall-channel-silent",
    issueClass: "installed recall channel with no deliveries",
    nextCommand: "o2b brain recall-telemetry summary --channel <channel> --since <iso>",
    autoRepairable: false,
  },
  {
    code: "sync-conflict-log",
    issueClass: "sync-conflict log copy",
    nextCommand: "o2b brain doctor",
    autoRepairable: false,
  },
  {
    code: "contradictory-preferences",
    issueClass: "contradictory preferences",
    nextCommand: "o2b brain health",
    autoRepairable: false,
  },
  {
    code: "stale-claim",
    issueClass: "stale confirmed preference",
    nextCommand: "o2b brain stale",
    autoRepairable: false,
  },
  {
    // write-honesty, F4. A count or amount authored with no structural
    // date is a claim that answers as true at every instant, because an
    // absent `valid_from` is unbounded. The exit is the claim-graph
    // query: `--at` and `--history` are what place a claim in time, and
    // the write-time finding names the lexeme the reader should check.
    //
    // Spelled as a literal for the same reason `vault-frozen` above is:
    // importing the code from `page-lint.ts` would close an import cycle
    // (page-lint -> next-step -> diagnostics -> page-lint). The producer
    // and this entry are kept in step by the producer's own test, which
    // resolves THIS code through `nextCommandField`.
    code: "undated-quantity",
    issueClass: "count or amount written with no date",
    nextCommand: "o2b brain claims",
    autoRepairable: false,
  },
  {
    // The dead-letter exit (t_50794f57). Spelled as a literal for the
    // same reason `undated-quantity` above is: importing the code from
    // `extract-signals.ts` would close an import cycle (the extractor
    // sits inside this module's import graph). The producer and this
    // entry are kept in step by the surface test, which resolves THIS
    // code through `resolveNextStep` against the command the write
    // error's message names.
    code: "extract-signals-dead-letter",
    issueClass: "a partial extraction write left a dead letter on disk",
    nextCommand: "o2b brain dead-letters",
    autoRepairable: false,
  },
  {
    // Issue #149. The detector has existed since the hygiene lints
    // shipped; what it never had was an exit. Recording real use is
    // the only thing that moves a cold-start rule, and the reporter
    // reached for a synthetic confidence value precisely because no
    // surface said so.
    code: "low-evidence-confirmed",
    issueClass: "confirmed rule with no recorded use",
    nextCommand: "o2b brain apply-evidence --pref <id> --artifact <artifact> --result=applied",
    autoRepairable: false,
  },
];
