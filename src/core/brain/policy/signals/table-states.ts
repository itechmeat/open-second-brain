/**
 * The second part of the diagnostic signal registry (`registry.ts`), in
 * registry order: the operator snapshot's source classes, the terminal
 * states a verb can leave its caller in, the semantic capability tiers,
 * the vector and event-anchor population states and the oversize-chunk
 * census.
 */

import type { DiagnosticSignal } from "./signal.ts";
import { WRITE_REFUSAL_NEXT_COMMAND } from "../../../text/index.ts";
import { ATTESTATION_CHECK_CODE, RECEIPT_CONTENT_DRIFT_CODE } from "../../../paths/index.ts";
import {
  ATTESTATION_STORE_DAMAGED_CODE,
  ATTESTATIONS_ABSENT_CODE,
  REPAIR_HOLDOUT_UNRESOLVED_CODE,
  SEARCH_INDEX_CORRUPT_CODE,
  SEARCH_INDEX_MISSING_CODE,
  SEARCH_INDEX_SCAN_INCOMPLETE_CODE,
} from "./codes.ts";

export const STATE_SIGNALS: ReadonlyArray<DiagnosticSignal> = [
  // --- O3 operator-snapshot source classes ---
  {
    code: "doctor-errors",
    issueClass: "doctor errors",
    nextCommand: "o2b brain doctor",
    autoRepairable: false,
  },
  {
    // GitHub #216. The automatic managed-file upgrade failed and is
    // backing off; the dry run shows the pending change and the error.
    code: "self-heal-upgrade-failed",
    issueClass: "automatic Brain upgrade failed",
    nextCommand: "o2b brain upgrade --dry-run",
    autoRepairable: false,
  },
  {
    // A synced managed file carries a newer template revision than this
    // release ships: another device runs a newer release. This device
    // keeps the file as it is; updating Open Second Brain here clears it.
    code: "managed-file-from-newer-release",
    issueClass: "Brain manual written by a newer release",
    nextCommand: "o2b brain upgrade --dry-run",
    autoRepairable: false,
  },
  {
    code: "doctor-warnings",
    issueClass: "doctor warnings",
    nextCommand: "o2b brain doctor",
    autoRepairable: false,
  },
  {
    code: "semantic-health",
    issueClass: "semantic-health findings",
    nextCommand: "o2b brain health",
    autoRepairable: false,
  },
  {
    code: "hygiene-findings",
    issueClass: "hygiene findings",
    nextCommand: "o2b brain hygiene scan",
    autoRepairable: false,
  },
  {
    code: "stale-notes",
    issueClass: "stale entries",
    nextCommand: "o2b brain stale",
    autoRepairable: false,
  },
  {
    code: "review-queue",
    issueClass: "review candidates pending",
    nextCommand: "o2b brain dream --dry-run",
    autoRepairable: false,
  },
  {
    code: "state-file",
    issueClass: "state-file health",
    nextCommand: "o2b brain init",
    autoRepairable: false,
  },
  // --- Terminal states (no-dead-ends, task 5) ---
  // A verb that succeeded and left the caller with nowhere to go.
  // These are not defects, so `issueClass` reads as the STATE the
  // caller is in rather than a fault; the field is otherwise the
  // same short label every other entry carries, and the registry
  // stays the single place a structural command is written down.
  {
    code: "brain-empty",
    issueClass: "Brain with nothing recorded in it",
    nextCommand: "o2b brain feedback --topic <topic> --signal=positive --principle <principle>",
    autoRepairable: false,
  },
  {
    code: "signal-clusters-absent",
    issueClass: "no active signal clusters to review",
    nextCommand: "o2b brain feedback --topic <topic> --signal=positive --principle <principle>",
    autoRepairable: false,
  },
  {
    code: "intentions-absent",
    issueClass: "no active intention chains",
    nextCommand: "o2b brain intention set --scope <scope> --text <text>",
    autoRepairable: false,
  },
  {
    code: "search-index-built",
    issueClass: "search index up to date",
    nextCommand: "o2b search query <text>",
    autoRepairable: false,
  },
  {
    code: SEARCH_INDEX_MISSING_CODE,
    issueClass: "search index not built",
    nextCommand: "o2b search index",
    autoRepairable: false,
  },
  {
    // The state a completed `PRAGMA quick_check` reports when the
    // index file is structurally malformed - pages damaged in place
    // by a truncated sync, a half-finished replication of the vault
    // directory, or failing storage. It is deliberately NOT
    // `search-index-missing`: that state's exit is `o2b search
    // index`, which is INCREMENTAL and would walk a vault whose
    // files have not changed, decide there is nothing to do, and
    // leave every damaged page exactly where it is. Only a rebuild
    // replaces the file, so only a rebuild ends this state.
    code: SEARCH_INDEX_CORRUPT_CODE,
    issueClass: "search index failed a structural integrity check",
    nextCommand: "o2b search reindex",
    autoRepairable: false,
  },
  {
    code: SEARCH_INDEX_SCAN_INCOMPLETE_CODE,
    issueClass: "search index integrity scan did not complete",
    nextCommand: "o2b search check --integrity",
    autoRepairable: false,
  },
  // --- Semantic capability tiers (provenance-at-the-boundary, F1) ---
  // WHAT THE OPERATOR CONFIGURED, resolved by
  // `core/search/capability-tier.ts` and reported by the four
  // surfaces that used to each derive it themselves - one of them by
  // assembling these very sentences beside the call. The `SearchError`
  // codes answer the different question of what a call attempted and
  // could not do; nothing reports both for one condition.
  //
  // The exit for the two blocked tiers is the pre-flight diagnostic
  // rather than an edit command: the remediation is a config key, and
  // no verb in this tool writes one. `search check` is what names the
  // key, the provider and the env var for the operator to set.
  {
    code: "semantic-capability-disabled",
    // Two configurations reach this rung - `search_semantic_enabled=false`
    // and `embedding_provider=disabled` - so the sentence names the state
    // rather than one of its causes. It is a thrown error message on the
    // explicit arm now, where naming the wrong key would send an operator
    // to edit a setting that is already correct. `o2b search check` reports
    // which of the two it is.
    issueClass: "semantic search not configured (disabled by config or provider)",
    nextCommand: "o2b search check",
    autoRepairable: false,
  },
  {
    code: "semantic-capability-key-missing",
    issueClass: "embedding_api_key not configured",
    nextCommand: "o2b search check",
    autoRepairable: false,
  },
  {
    // Not a fault - the tier an operator wants to be at. It is
    // registered because the ladder must be total: a surface that
    // resolves a label per tier cannot have one rung with no entry,
    // and the honest exit from "configured" is to populate vectors.
    code: "semantic-capability-configured",
    issueClass: "semantic search configured",
    nextCommand: "o2b search vector-backfill",
    autoRepairable: false,
  },
  // --- Vector-population states (provenance-at-the-boundary, F) ---
  // Index facts, deliberately named apart from the capability tiers:
  // a chunk with no vector is a `chunks` row with no `embeddings` row,
  // which is a first-class, already-resumable state and not a
  // degraded one.
  {
    code: "semantic-vectors-deferred",
    issueClass: "embeddings not requested this run",
    nextCommand: "o2b search vector-backfill --apply",
    autoRepairable: false,
  },
  {
    code: "semantic-vectors-pending",
    issueClass: "indexed chunks with no vector",
    nextCommand: "o2b search vector-backfill --apply",
    autoRepairable: false,
  },
  // --- Event-anchor population (provenance-at-the-boundary) ---
  // The same class of index fact as the vector states, for the same
  // reason: a schema bump migrates in place and reindexes nothing,
  // and the indexer resolves an anchor only for content that
  // changed, so a document carried over from a pre-anchor binary
  // never gets one. It is a distinct code because the remedy is a
  // distinct verb, and because "no anchor resolved" must never be
  // reported as the note declaring no date.
  {
    code: "event-anchors-pending",
    issueClass: "indexed documents with no event anchor resolved",
    nextCommand: "o2b search event-anchor-backfill --apply",
    autoRepairable: false,
  },
  // --- Oversize-chunk census (what-the-index-already-knew, task H) ---
  // The configured chunk size and the configured model's declared
  // input window are two settings that overflow each other in
  // silence: a provider that truncates server-side returns a vector
  // of the right width for a prefix of the passage, and nothing
  // local can see that it happened. The census is what makes the
  // condition observable; these are its two exits.
  {
    code: "search-chunk-window-overflow",
    issueClass: "indexed chunks larger than the embedding model's input window",
    // The chunk boundaries are what must change, and only a rebuild
    // re-cuts them - `--embeddings` because vectors computed over the
    // old boundaries do not describe the new chunks. Lowering
    // `search_chunk_size` first is what makes the rebuild different
    // from the run that produced this state; no verb in this tool
    // writes a config key, so that half is named in the warning prose
    // rather than invented as a command here.
    nextCommand: "o2b search reindex --embeddings",
    autoRepairable: false,
  },
  {
    code: "search-chunk-window-undeclared",
    issueClass: "embedding model with no declared input window",
    // Not a fault and not a pass: the check could not run. The exit
    // is the curated catalog, because a declared window is exactly
    // what distinguishes a model in that table from one outside it,
    // and switching models is a config key no verb writes.
    nextCommand: "o2b search provider presets",
    autoRepairable: false,
  },
  {
    // How long since a state-changing pass left a recovery point.
    // The exit is the LISTING verb rather than a command that makes
    // one: a snapshot is a side effect of dream, upgrade and the
    // memory import, so "take a snapshot" is not a thing an operator
    // does, and the listing is what answers the question the finding
    // raises - when the last recovery point was taken and for what.
    // Spelled as a literal, not imported from the check that produces
    // it: importing a `*_CODE` identifier from this module into a
    // doctor check would make the census follow the import back and
    // read every registry entry below as a doctor code. Same reason
    // `recall-channel-silent` is a literal here.
    // The vault carries a freeze marker. Spelled as a literal for
    // the same reason `recovery-point-stale` below is: importing a
    // `*_CODE` identifier from this module into a doctor check would
    // make the exit census follow the import back and read every
    // registry entry here as a doctor code.
    //
    // `autoRepairable: false` is load-bearing rather than a default.
    // A freeze is an instruction, not a defect, and a repair pass
    // that lifted one would be overruling the operator who set it
    // from a machine they may not be sitting at.
    code: "vault-frozen",
    issueClass: "vault frozen: every content write is refused",
    nextCommand: "o2b brain unfreeze",
    autoRepairable: false,
  },
  {
    // A shard of the Brain log stopped linking up. Spelled as a
    // literal for the same reason `vault-frozen` above is: importing
    // a `*_CODE` identifier from this module into a doctor check
    // would make the exit census follow the import back and read
    // every registry entry here as a doctor code.
    //
    // The exit is the verifier rather than a repair, and
    // `autoRepairable: false` is the whole point rather than a
    // default: the only way to make a broken chain verify is to
    // rewrite the history it records, which is precisely the act the
    // chain exists to detect. What an operator can do is SEE the
    // damage across every shard, which is what the verb prints.
    code: "log-chain-broken",
    issueClass: "Brain log shard whose hash chain does not hold",
    nextCommand: "o2b brain log verify",
    autoRepairable: false,
  },
  {
    // The attestation liveness check's one code (delivery trust,
    // t_3bdb82b0): the newest attestation is past its window, the
    // signing key is gone while signed evidence exists, or a shard
    // diverged or went missing since it was signed. The exit is the
    // verifier, the check's damage-first answer, which re-measures the
    // store against the newest signed point and prints the per-shard
    // verdicts an operator needs before re-signing - and
    // `autoRepairable` stays false for the same reason
    // `log-chain-broken` above does: the verifier reports, nothing
    // repairs, and the follow-up (keygen, then sign) is the
    // operator's act. Imported from the check module rather than
    // spelled as a literal, keeping one definition; the direction of
    // the import is the safe one (the check never imports this
    // module), so the exit census reading the check's imports back
    // sees nothing new.
    code: ATTESTATION_CHECK_CODE,
    issueClass: "newest store attestation stale, unkeyed, or diverged from the store",
    nextCommand: "o2b brain attest verify",
    autoRepairable: false,
  },
  {
    // The attest CLI's empty-list state (delivery-trust wave): the
    // vault holds no signed attestation, so `o2b brain attest list`
    // has nothing to print and the operator's next act is to mint
    // one - which needs the operator's key, so `autoRepairable`
    // stays false. Named here beside the constant the verb imports,
    // the same one-definition shape the search-index codes above
    // use for their CLI-facing states.
    code: ATTESTATIONS_ABSENT_CODE,
    issueClass: "no store attestation on record for this vault",
    nextCommand: "o2b brain attest sign",
    autoRepairable: false,
  },
  {
    // The attest CLI's diverged-verify state (delivery-trust wave):
    // the per-shard verdict found damage - an edited or removed
    // shard, or an invalid signature - and the verifier's own exit
    // is the report, not a repair. The forward pointer is the log
    // chain's verifier rather than `o2b brain attest verify` again:
    // the operator has just run it, and whether the log chain
    // itself still links up is the adjacent question the damage
    // raises. `autoRepairable` stays false: nothing repairs a
    // diverged store, the operator investigates.
    code: ATTESTATION_STORE_DAMAGED_CODE,
    issueClass: "store diverged from the point the newest attestation vouches for",
    nextCommand: "o2b brain log verify",
    autoRepairable: false,
  },
  {
    // A payload file nothing in the vault references. Spelled as a
    // literal for the same reason `vault-frozen` above is. The exit
    // is the gc verb, which is dry-run by default: the operator
    // reads what would go before `--apply` removes it behind a
    // recovery point, so `autoRepairable` stays false.
    code: "payload-orphan",
    issueClass: "payload file referenced by nothing in the vault",
    nextCommand: "o2b brain payload gc",
    autoRepairable: false,
  },
  {
    // An entry of the owner's list of words to hide that is not used. `list`
    // says why; the words are the owner's to correct.
    code: "redaction-pattern-unusable",
    issueClass: "declared pattern that cannot be used",
    nextCommand: "o2b brain redaction list",
    autoRepairable: false,
  },
  {
    // An unreadable permissions document: the operator's trust policy
    // exists and is not in force, and every gate fails closed until
    // the field the loader named is repaired. The exit is the same
    // re-derive loop `config-invalid` uses - `show` prints the same
    // field-named error after each edit, so the operator can see the
    // repair land - and `autoRepairable` stays false because editing
    // a policy file is the operator's act, never a fixer's.
    code: "permissions-unreadable",
    issueClass: "unreadable permissions document",
    nextCommand: "o2b brain permissions show",
    autoRepairable: false,
  },
  {
    // Write-side trust, the design's foot-gun note on `default_action:
    // deny`. The document loaded and its policy is IN FORCE - but it
    // denies the locally configured agent the write action, so every
    // write this machine's agent attempts is refused. Deliberate for a
    // read-only agent; a surprise for the one-agent document that denies
    // everything else by construction. The exit is the same `show` loop
    // as the unreadable finding above - its dry-run decision table makes
    // the denial visible before the first refusal does - and
    // `autoRepairable` stays false because editing a policy file is the
    // operator's act, never a fixer's. Built from the same constant as
    // the two refusal findings below, keeping the string at one
    // definition.
    code: "permissions-agent-denied",
    issueClass: "permissions document denies the locally configured agent's write",
    nextCommand: WRITE_REFUSAL_NEXT_COMMAND,
    autoRepairable: false,
  },
  {
    // Review finding F461. A store-only machine reads its permissions
    // document from the `permissions.document` shared setting; a
    // legacy file with deny rules the setting does not hold is a
    // policy the operator believes in force and is not. The exit is the
    // same `show` loop: it names the document the gates read now.
    code: "permissions-legacy-only",
    issueClass: "deny rules in a legacy permissions file no reader sees once switched",
    nextCommand: WRITE_REFUSAL_NEXT_COMMAND,
    autoRepairable: false,
  },
  {
    // Write-side trust, Task 12. A permissions document rule DENIED a
    // write. The refusal names the principal, the action and the rule
    // that decided; the exit is the same `show` loop, because the fix
    // is editing the policy, which is the operator's act - never a
    // fixer's - so `autoRepairable` stays false.
    code: "write-refused",
    issueClass: "write refused by a permissions document rule",
    nextCommand: WRITE_REFUSAL_NEXT_COMMAND,
    autoRepairable: false,
  },
  {
    // Write-side trust, PR #247 review M3 residual. The destructive
    // source-cleanup lane consults the permissions document like
    // update and append do, and the document in force denies this
    // machine's agent the ingest action those consults answer - so
    // cleanups will be refused by policy, not by fault. The finding
    // names the covered lanes; the exit is the same `show` loop as
    // the other permission findings, and `autoRepairable` stays
    // false because editing a policy file is the operator's act.
    code: "deny-consulted-lanes",
    issueClass: "permissions document denies the ingest action the mutation lanes consult",
    nextCommand: WRITE_REFUSAL_NEXT_COMMAND,
    autoRepairable: false,
  },
  {
    // Write-side trust, Task 12. `force_confirmed` skips the dream
    // trial window, and under a permissions document that skip is
    // reserved for callers whose `write` verdict is allow. Same exit
    // and the same operator-held fix as `write-refused` above; the
    // distinct code is what tells a caller the document did not
    // refuse its write outright - it refused the bypass.
    code: "force-confirmed-requires-allow",
    issueClass:
      "force_confirmed refused: the permissions document does not allow this caller's write",
    nextCommand: WRITE_REFUSAL_NEXT_COMMAND,
    autoRepairable: false,
  },
  {
    // Inbox signals that left the contradiction window unconsumed
    // (issue #195). Spelled as a literal for the same reason
    // `vault-frozen` above is. The exit is the pass that archives
    // them; `autoRepairable` stays false because the doctor's repair
    // planner does not run dream, the operator does.
    code: "inbox-archivable",
    issueClass: "inbox signals that can no longer become candidates",
    nextCommand: "o2b brain dream",
    autoRepairable: false,
  },
  {
    code: "recovery-point-stale",
    issueClass: "newest recovery point older than the liveness window",
    nextCommand: "o2b brain snapshot log",
    autoRepairable: false,
  },
  {
    // Storage capacity, for a vault whose operator configured a cap.
    // Both severities point at the report surface, which carries the
    // per-surface census and the trend; the repair - reclaiming space
    // or raising the cap - is an operator decision no verb performs.
    code: "storage-capacity-warn",
    issueClass: "storage usage past the warn band of the configured cap",
    nextCommand: "o2b brain storage",
    autoRepairable: false,
  },
  {
    code: "storage-capacity-critical",
    issueClass: "storage usage past the critical band: capacity-gated writes are refused",
    nextCommand: "o2b brain storage",
    autoRepairable: false,
  },
  {
    // Receipt-ledger growth (storage-lifecycle): the append-only
    // receipt ledgers crossed the foldable threshold. Unlike the
    // storage cap the repair is mechanical, so the row points at the
    // verb that previews the fold; the confirmed compact behind the
    // same command is the rewrite.
    code: "receipt-ledger-growth",
    issueClass: "receipt ledgers holding more foldable records than the growth threshold",
    nextCommand: "o2b brain receipts scan",
    autoRepairable: false,
  },
  {
    // Receipt content drift (t_4300e5fd): receipts the verify kernel re-hashes
    // against the vault report changed items. The act this finding asks for is
    // INSPECTION - which items drifted and whether the edit was legitimate - so
    // the row points at the per-receipt verify verb.
    code: RECEIPT_CONTENT_DRIFT_CODE,
    issueClass: "recent context receipts re-verifying with changed item content",
    nextCommand: "o2b brain context-receipts verify <receipt-id>",
    autoRepairable: false,
  },
  {
    // An announced decommission of the configured embedding model,
    // inside the warning window. The exit is the curated catalog for
    // the same reason `search-chunk-window-undeclared` points there:
    // the act this finding asks for is CHOOSING a replacement model,
    // and switching models is a config key no verb in this tool
    // writes. The re-embed that follows the edit is named in the
    // warning's own prose rather than invented as the command here,
    // because running it before the key changes would rebuild the
    // index against the model that is going away.
    code: "embedding-model-sunset-announced",
    issueClass: "configured embedding model has an announced decommission date",
    nextCommand: "o2b search provider presets",
    autoRepairable: false,
  },
  {
    // An enabled openai-compat rerank whose endpoint cannot resolve:
    // every search fails closed until it does. The exit lists the
    // registered rerank profiles, because the usual repair is naming
    // one of them (or registering one) rather than typing three keys.
    code: "rerank-endpoint-unconfigured",
    issueClass: "rerank enabled with an endpoint that cannot resolve",
    nextCommand: "o2b search rerank-provider list",
    autoRepairable: false,
  },
  {
    // An announced decommission of the configured rerank model. The
    // act is choosing another model or endpoint, and registering it
    // as a profile is the verb this tool has for that; unlike the
    // embedding case no re-embed follows, because rerank stores
    // nothing derived from the model.
    code: "rerank-model-sunset-announced",
    issueClass: "configured rerank model has an announced decommission date",
    nextCommand: "o2b search rerank-provider add",
    autoRepairable: false,
  },
  {
    // The index behind its embedding configuration: chunks with no
    // vector, or stored vectors under a retired model/dimension. The
    // registry carries the backfill verb because it is the
    // condition's cheapest first act; the warning prose names the
    // re-embed remedy the stale half needs beside it, since a
    // backfill finds stale rows fully vectorised and leaves them
    // where they are.
    code: "embeddings-backlog",
    issueClass: "indexed chunks with no vector or vectors stale against the configured model",
    nextCommand: "o2b search vector-backfill",
    autoRepairable: false,
  },
  {
    code: "git-history-absent",
    issueClass: "no ingested git history",
    nextCommand: "o2b brain git ingest <repo-path>",
    autoRepairable: false,
  },
  {
    code: "bridge-proposals-absent",
    issueClass: "no bridge-proposal artifact yet",
    nextCommand: "o2b brain bridges discover",
    autoRepairable: false,
  },
  {
    code: "hallways-proposals-absent",
    issueClass: "no hallways proposals artifact yet",
    nextCommand: "o2b brain hallways mine",
    autoRepairable: false,
  },
  {
    // provenance-at-the-boundary, unit B. A caller-named write
    // landed outside the `write_binding.path_prefixes` the operator
    // declared. The exit is the per-path policy inspector, which
    // reports the binding verdict for one path beside the
    // vault-scope verdict, so the operator sees WHY the write was
    // refused and what the declaration currently admits.
    code: "write-binding-refused",
    issueClass: "caller-named write outside the declared write binding",
    nextCommand: "o2b vault inspect <relpath>",
    autoRepairable: false,
  },
  {
    // Write-side trust, Task 9. A gated write landed in the review
    // queue instead of its publish lane. The receipt carries the
    // pending id; the exit is the queue command that publishes it.
    code: "pending-staged",
    issueClass: "write staged into the review queue, awaiting an operator apply",
    nextCommand: "o2b brain pending apply <pending-id>",
    autoRepairable: false,
  },
  {
    code: "cli-config-absent",
    issueClass: "no machine configuration file",
    nextCommand: "o2b init --vault <path> --name <name>",
    autoRepairable: false,
  },
  {
    code: "staged-captures-pending",
    issueClass: "staged captures previewed but not routed",
    nextCommand: "o2b brain inbox-drain --apply",
    autoRepairable: false,
  },
  {
    // what-the-index-already-knew, final unit. The repair lane's
    // holdout gate refuses an apply whose proposed edges point at
    // memory that is absent or empty. The exit is the vault-wide
    // structural scan rather than the lane itself: the lane reports
    // WHICH edges fail (every decision names its action and its
    // endpoints), but what has to change is the referenced note - a
    // reference to a note that was deleted, or a note that exists
    // with nothing in it. The doctor is the surface that finds those
    // across the vault, and `--repair --apply` prunes the subset it
    // can safely repair. Deliberately NOT `broken-wikilink`: these
    // edges are not written yet, so its fixer would find nothing to
    // prune and the pointer would promise a repair that never runs.
    code: REPAIR_HOLDOUT_UNRESOLVED_CODE,
    issueClass: "proposed repair edges point at absent or empty memory",
    nextCommand: "o2b brain doctor",
    autoRepairable: false,
  },
  // The five states whose exits used to be retyped inside an `ok()`
  // string beside the rail rather than resolved through it.
  {
    code: "dream-bundles-absent",
    issueClass: "no staged dream bundles",
    nextCommand: "o2b brain dream stage",
    autoRepairable: false,
  },
  {
    code: "cluster-notes-absent",
    issueClass: "no materialized cluster notes",
    nextCommand: "o2b brain clusters run",
    autoRepairable: false,
  },
  {
    // What a new entry of the owner's list hides is seen in a text of theirs.
    code: "redaction-pattern-added",
    issueClass: "declared pattern not yet tried on a text",
    nextCommand: "o2b brain redaction check <text>",
    autoRepairable: false,
  },
  {
    code: "recall-tuning-absent",
    issueClass: "no persisted recall tuning",
    nextCommand: "o2b brain tune run --dataset <path>",
    autoRepairable: false,
  },
  // One finding, two readings, so two codes rather than one code
  // carrying two commands: which value is authoritative - the
  // indexed one or the note's - is the operator's call, and the
  // rail's batch form prints both exits for the one state.
  {
    code: "tier-drift-restore",
    issueClass: "tier drift, indexed value authoritative",
    nextCommand: "o2b brain tiers restore <path> --apply",
    autoRepairable: false,
  },
  {
    code: "tier-drift-accept",
    issueClass: "tier drift, note value authoritative",
    nextCommand: "o2b brain tiers accept <path>",
    autoRepairable: false,
  },
  // The restamp's local-search consequence, named once: unioning the
  // reserved token into `visibility:` moves a marker page out of
  // default-scope local search too, because the formal token dominates
  // the scope rule. The command is fully structural - the reserved deny
  // token is a fixed vocabulary identifier, not a runtime parameter -
  // so the rail carries what a hand-written pointer beside it could
  // only retype.
  {
    code: "restamp-local-visibility",
    issueClass: "a restamped page is also reserved against default-scope local search",
    nextCommand: "o2b search --visibility=private",
    autoRepairable: false,
  },
];
