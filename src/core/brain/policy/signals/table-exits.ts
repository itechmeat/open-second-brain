/**
 * The last part of the diagnostic signal registry (`registry.ts`), in
 * registry order: the doctor classes the exit census found unregistered,
 * the skill-accept refusals, the runtime-notice conditions, the
 * capture-routing states and the self-healing lint classes.
 */

import type { DiagnosticSignal } from "./signal.ts";
import { ENTITY_QUOTE_VARIANT_COLLISION_COMMAND } from "../../../text/index.ts";
import {
  ENTITY_QUOTE_VARIANT_COLLISION_CODE,
  GIT_TRACKED_DERIVED_STATE_CODE,
  STORE_SET_ASIDE_CODE,
  STORE_SHARD_CORRUPT_LINE_CODE,
  LINT_CONSOLIDATE_KIND,
} from "../../../paths/index.ts";

export const EXIT_SIGNALS: ReadonlyArray<DiagnosticSignal> = [
  // --- Doctor classes the exit census found unregistered ---
  // The census (`tests/core/brain/doctor-exit-census.test.ts`) forced
  // every doctor code into one of two buckets. These three turned out
  // to have a genuine single command; the other twenty-four are
  // recorded as having none, with the reason, in `doctor-exits.ts`.
  {
    code: "brain-root-absent",
    issueClass: "resolved root carries no Brain layer",
    nextCommand: "o2b brain init",
    autoRepairable: false,
  },
  {
    // No Brain layer either, but a store beside it. With records or another
    // machine's switch in it `o2b brain init` would hide them, and refuses.
    code: "store-not-connected",
    issueClass: "this machine is not connected to the vault's brain store",
    nextCommand: "o2b init --vault <path>",
    autoRepairable: false,
  },
  {
    // Another folder than the one the store is bound to: every write for it
    // is refused until this machine binds it.
    code: "store-vault-mismatch",
    issueClass: "the vault is not the one bound to its brain store on this machine",
    nextCommand: "o2b init --vault <path>",
    autoRepairable: false,
  },
  {
    // The same with old brain files in the folder: `o2b init` leaves it
    // unbound, and the migration imports the files and binds it.
    code: "store-vault-unimported",
    issueClass: "the vault is not the bound one and holds old brain files",
    nextCommand: "o2b brain migrate-store --vault <path>",
    autoRepairable: false,
  },
  {
    // The vault has a `Brain/` folder with no memory of its own beside a
    // store that has some: the migration makes this machine read the store.
    code: STORE_SET_ASIDE_CODE,
    issueClass: "this machine does not read the records in the vault's brain store",
    nextCommand: "o2b brain migrate-store",
    autoRepairable: false,
  },
  {
    // The configured vault's folder is not there (an unmounted disk, a
    // renamed folder). The exit is the CONFIG, not a repair: the
    // operator has to mount the disk or point the machine config at
    // the vault, and `o2b status` is where the configured path is
    // shown. `o2b brain init` stays the exit of the layer that is
    // missing from it - it is simply no longer the first thing the
    // doctor says.
    code: "vault-folder-missing",
    issueClass: "configured vault folder is missing",
    nextCommand: "o2b status",
    autoRepairable: false,
  },
  {
    // The same condition, in the runtime-notice channel's own spelling
    // (the channel's wire records are snake case).
    code: "vault_folder_missing",
    issueClass: "configured vault folder is missing",
    nextCommand: "o2b status",
    autoRepairable: false,
  },
  {
    // The exit is the REVIEW, not the repair: what follows it is
    // `tier-drift-restore` or `tier-drift-accept`, registered above,
    // and which of the two applies is per drifted note.
    code: "tier-drift",
    issueClass: "identity-field hand-edits staged",
    nextCommand: "o2b brain tiers check",
    autoRepairable: false,
  },
  {
    // A review, like tier-drift: the status names the last error and
    // the backoff, and the repair depends on what the error is.
    code: "freshen-failing",
    issueClass: "background index refresh keeps failing",
    nextCommand: "o2b search status",
    autoRepairable: false,
  },
  {
    // A rotation replaces the material and keeps the end, so new material of
    // an ended token opens nothing until the owner sets another end.
    code: "mcp-token-ended",
    issueClass: "rotated agent token has ended",
    nextCommand: "o2b mcp token limit --name <name> --expires <value> --as-owner",
    autoRepairable: false,
  },
  {
    code: "entity-label-malformed",
    issueClass: "entity label fails the quality gate",
    nextCommand: "o2b brain entity prune",
    autoRepairable: false,
  },
  {
    // what-the-index-already-knew, task A. The identity kernel now
    // folds typographic quote variants, so two records that differ
    // only in which apostrophe an editor inserted resolve to one
    // identity key. Records that coexisted before the fold therefore
    // collide after it, at a write seam the operator did nothing new
    // to reach - and a refusal met for the first time straight after
    // an upgrade is worse than the duplicate it fixes if it names no
    // way out.
    //
    // The exit is `entity archive`, not a merge verb: there is none,
    // and there should not be one here. Which of the two records
    // keeps the identity, its history and its edges is a reading of
    // both files - the same judgement `doctor-exits.ts` records for
    // `duplicate-entity` - so the command names the one mechanical
    // step that ends the collision and leaves the choice with the
    // operator.
    //
    // PRODUCER: `doctor/entity-checks.ts`, which splits the duplicate
    // report by cause and spells this code on the half the fold
    // created. That is what makes the registration live: the doctor's
    // surfaces resolve a finding's code through the rail, so the
    // command below is what an operator is shown. The registry's own
    // write-time and read-time refusals are thrown synchronously out
    // of core - too early for the rail, and unable to import it
    // without closing a module cycle - so they interpolate
    // `ENTITY_QUOTE_VARIANT_COLLISION_COMMAND`, the same constant this
    // entry is built from.
    code: ENTITY_QUOTE_VARIANT_COLLISION_CODE,
    issueClass: "entity labels differing only in typographic quote form",
    nextCommand: ENTITY_QUOTE_VARIANT_COLLISION_COMMAND,
    autoRepairable: false,
  },
  {
    // A subtree the doctor could not enter, reported into the
    // `uncertain` stream by every sweep that walks the store by
    // hand. The CLI folds that stream into the codes it resolves
    // exits for, so an unregistered code printed the finding and
    // nothing after it - the dead end this release removes.
    //
    // The exit is the RE-READ, as with `skill-accept-locked`: no
    // command changes a mode or a mount, and the one thing an
    // operator needs after restoring access is the pass over the
    // subtree that was skipped. Registering it here rather than
    // spelling a sentence beside the notice is what keeps the
    // structural command in one place.
    code: "vault-walk-entry-skipped",
    issueClass: "subtree the doctor could not read",
    nextCommand: "o2b brain doctor",
    autoRepairable: false,
  },
  {
    code: "store-clock-damaged",
    issueClass: "a damaged saved clock of the store on this device",
    nextCommand: "o2b store clock restore",
    autoRepairable: false,
  },
  {
    // The structural form; the finding's message carries the concrete
    // command with the shard as `<partition>/<shard>` and its offset.
    code: STORE_SHARD_CORRUPT_LINE_CODE,
    issueClass: "a bad line in the middle of a held store shard",
    nextCommand: "o2b store shard quarantine <partition-shard> --offset <n>",
    autoRepairable: false,
  },
  // --- Skill-accept transaction refusals (no-dead-ends, phase 3) ---
  // Both are states the accept transaction itself can leave an
  // operator in, and both used to refuse without naming a way out.
  // They are registered here rather than spelled inside the two
  // error messages so the messages resolve one structural command
  // from the same registry every other surface reads.
  {
    code: "skill-accept-journal-unreadable",
    issueClass: "unreadable skill-accept journal marker",
    nextCommand: "o2b brain skill-proposals recover --discard-unreadable",
    autoRepairable: false,
  },
  {
    // The exit is the INSPECTION, not a repair: nothing breaks a
    // lock automatically, so what the operator needs first is the
    // full list of locks under the Brain tree with their paths.
    // Removing the file stays a human judgement - see the
    // `stale-lock` refusal in `applier-capability.ts`.
    code: "skill-accept-locked",
    issueClass: "skill-accept lock held",
    nextCommand: "o2b brain doctor",
    autoRepairable: false,
  },
  // --- Runtime-notice conditions (no-dead-ends, task 3) ---
  // The notice channel pushes a transient condition at the agent
  // (SessionStart injection, `vault_health`, the onboarding
  // checklist) rather than waiting to be polled, and it spells its
  // codes in the snake case its wire records use. Registering them
  // here is what lets a notice carry a structural command instead of
  // an English "Run: ..." tail a consumer has to regex.
  //
  // `search_index_missing` is the same condition the kebab-cased
  // `search-index-missing` terminal state reports from `o2b search
  // check`, and deliberately resolves to the same command: two
  // emitters, two code vocabularies, one exit. Only the codes with a
  // genuine single exit are listed - `vault_read_only`,
  // `vault_marker_absent`, `vault_not_bound`, `brain_config_unreadable` and
  // `reindex_in_progress` have none, each for a reason written down
  // beside the notice that raises it.
  {
    code: "search_index_missing",
    issueClass: "search index not built",
    nextCommand: "o2b search index",
    autoRepairable: false,
  },
  {
    code: "semantic_degraded",
    issueClass: "semantic search fell back to lexical",
    nextCommand: "o2b search check",
    autoRepairable: false,
  },
  {
    // The notice is one line with a number; the finding of the doctor
    // names the folder, the age and what becomes of the events.
    code: "capture_events_parked",
    issueClass: "session events whose capture was given up",
    nextCommand: "o2b brain doctor",
    autoRepairable: false,
  },
  // --- Capture-routing states (signals-that-survive, unit 4) ---
  // A capture that resolved no scope is recorded and unroutable: it
  // is not a fault - the write is exactly what the operator asked
  // for - but it leaves the signal in the one bucket no scoped
  // recall reaches. The exit is to re-record the SAME capture with
  // the routing signal it lacked, which is why the command carries
  // `--scope`: without it this entry would be indistinguishable
  // from `brain-empty`'s.
  // --- Self-healing lint classes (evidence-at-the-boundary, task A4) ---
  // Both were registered in `applier-capability.ts` as mechanically
  // repairable and NOWHERE here, so `nextCommandField("fix-merged-link")`
  // resolved to nothing: the table published that a fixer exists while
  // no surface could say what to run to reach it. The write-time page
  // lint carries the first of the two on a finding, which is what made
  // the omission observable.
  //
  // Both resolve to the same command because one pass performs both
  // repairs; `--yes` rides along because `--apply` refuses without it
  // on any non-interactive stream, which is every stream an agent has.
  {
    code: LINT_CONSOLIDATE_KIND.mergedLink,
    issueClass: "wikilink pointing at a page merged away",
    nextCommand: "o2b brain lint --consolidate --apply --yes",
    autoRepairable: true,
  },
  {
    code: LINT_CONSOLIDATE_KIND.staleStableDemotion,
    issueClass: "stable preference aged out with no verification",
    nextCommand: "o2b brain lint --consolidate --apply --yes",
    autoRepairable: true,
  },
  {
    code: "capture-scope-absent",
    issueClass: "capture recorded with no routing scope",
    nextCommand:
      "o2b brain feedback --topic <topic> --signal=positive --principle <principle> --scope <scope>",
    autoRepairable: false,
  },
  {
    // The git tracked-state row (t_206562ae). The ignore half of the
    // remediation is the seeder, and the seeder is idempotent and
    // merge-safe on an existing vault, so one command ends the
    // warning - and the ignore half of the error. The untrack half
    // is git's own (one location-independent `git -C <vault> rm -r --cached --
    // .open-second-brain` command, named in the finding) because no verb in this tool untracks a file.
    code: GIT_TRACKED_DERIVED_STATE_CODE,
    issueClass: "derived brain state tracked by git, or present and not git-ignored",
    nextCommand: "o2b brain init",
    autoRepairable: false,
  },
];
