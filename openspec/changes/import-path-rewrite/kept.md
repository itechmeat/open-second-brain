# Kept statements

Taken from the preview of the rewrite. A statement is kept with the first reason that applies.

## All kept statements by reason

| Reason | Statements |
| --- | --- |
| `boundary` | 12 |
| `cycle` | 19 |
| `declaration` | 138 |
| `form` | 417 |
| `load` | 381 |
| `mock` | 16 |
| `order` | 38 |
| `test-inner` | 8765 |
| `withheld` | 793 |

The preview retargets 3664 statements.

## Kept statements to a path of the scope list

| Path | Reason | Statements |
| --- | --- | --- |
| `src/cli/brain/helpers.ts` | `form` | 1 |
| `src/cli/brain/helpers.ts` | `load` | 1 |
| `src/cli/brain/verbs/repair.ts` | `form` | 1 |
| `src/cli/cron-recipe.ts` | `load` | 3 |
| `src/cli/helpers.ts` | `load` | 5 |
| `src/cli/mcp-shared.ts` | `form` | 4 |
| `src/cli/search/helpers.ts` | `load` | 1 |
| `src/core/audit/context-receipts.ts` | `declaration` | 1 |
| `src/core/audit/context-receipts.ts` | `form` | 1 |
| `src/core/audit/continuity/store.ts` | `form` | 2 |
| `src/core/audit/dedup-telemetry.ts` | `declaration` | 4 |
| `src/core/audit/dedup-telemetry.ts` | `load` | 5 |
| `src/core/audit/receipts/types.ts` | `cycle` | 1 |
| `src/core/audit/receipts/types.ts` | `declaration` | 1 |
| `src/core/board/dream-step.ts` | `test-inner` | 22 |
| `src/core/board/dream-step.ts` | `withheld` | 3 |
| `src/core/brain/freeze-marker.ts` | `declaration` | 3 |
| `src/core/brain/freeze-marker.ts` | `form` | 2 |
| `src/core/brain/freeze-marker.ts` | `order` | 1 |
| `src/core/brain/import-census.ts` | `declaration` | 1 |
| `src/core/brain/ledger-shards.ts` | `declaration` | 1 |
| `src/core/brain/log-chain.ts` | `load` | 1 |
| `src/core/brain/notes/create-note.ts` | `test-inner` | 19 |
| `src/core/brain/notes/lifecycle.ts` | `load` | 1 |
| `src/core/brain/notes/lifecycle.ts` | `test-inner` | 7 |
| `src/core/brain/notes/note-template.ts` | `test-inner` | 1 |
| `src/core/brain/notes/note-title-resolver.ts` | `test-inner` | 2 |
| `src/core/brain/notes/page-meta/page-id.ts` | `test-inner` | 6 |
| `src/core/brain/notes/pending/pending-lanes.ts` | `test-inner` | 12 |
| `src/core/brain/notes/revert.ts` | `test-inner` | 2 |
| `src/core/brain/notes/scaffold-stub.ts` | `test-inner` | 2 |
| `src/core/brain/notes/write-batch.ts` | `load` | 3 |
| `src/core/brain/notes/write-batch.ts` | `test-inner` | 16 |
| `src/core/brain/notes/write-path-advisory.ts` | `test-inner` | 1 |
| `src/core/brain/notes/write-record.ts` | `load` | 1 |
| `src/core/brain/notes/write-record.ts` | `test-inner` | 9 |
| `src/core/brain/notes/write-session/validate.ts` | `load` | 1 |
| `src/core/brain/notes/write-session/validate.ts` | `test-inner` | 1 |
| `src/core/brain/notes/writeback-contract.ts` | `load` | 2 |
| `src/core/brain/notes/writeback-contract.ts` | `test-inner` | 6 |
| `src/core/brain/path-constants.ts` | `form` | 3 |
| `src/core/brain/path-constants.ts` | `load` | 1 |
| `src/core/brain/paths.ts` | `declaration` | 5 |
| `src/core/brain/paths.ts` | `form` | 1 |
| `src/core/brain/paths.ts` | `load` | 13 |
| `src/core/brain/paths.ts` | `order` | 3 |
| `src/core/brain/policy/blocks/install.ts` | `load` | 4 |
| `src/core/brain/policy/blocks/lessons.ts` | `test-inner` | 1 |
| `src/core/brain/policy/config-exports.ts` | `load` | 1 |
| `src/core/brain/policy/config-exports.ts` | `test-inner` | 47 |
| `src/core/brain/policy/config-exports.ts` | `withheld` | 43 |
| `src/core/brain/policy/permissions/resolve.ts` | `boundary` | 1 |
| `src/core/brain/policy/safeguard.ts` | `boundary` | 1 |
| `src/core/brain/policy/safeguard.ts` | `test-inner` | 40 |
| `src/core/brain/policy/safety/context-guard.ts` | `test-inner` | 2 |
| `src/core/brain/policy/safety/context-guard.ts` | `withheld` | 3 |
| `src/core/brain/policy/settings-keys.ts` | `test-inner` | 1 |
| `src/core/brain/policy/settings-keys.ts` | `withheld` | 1 |
| `src/core/brain/policy/untrusted-source.ts` | `load` | 12 |
| `src/core/brain/policy/untrusted-source.ts` | `order` | 2 |
| `src/core/brain/policy/untrusted-source.ts` | `test-inner` | 8 |
| `src/core/brain/policy/untrusted-source.ts` | `withheld` | 4 |
| `src/core/brain/policy/vault-scope/defaults.ts` | `load` | 1 |
| `src/core/brain/policy/vault-scope/defaults.ts` | `test-inner` | 3 |
| `src/core/brain/progress.ts` | `form` | 7 |
| `src/core/brain/session-recall.ts` | `declaration` | 1 |
| `src/core/brain/session-recall.ts` | `load` | 2 |
| `src/core/brain/session-recall.ts` | `withheld` | 6 |
| `src/core/brain/sessions/head.ts` | `boundary` | 1 |
| `src/core/brain/sessions/registry.ts` | `load` | 4 |
| `src/core/brain/sessions/registry.ts` | `test-inner` | 4 |
| `src/core/brain/sessions/registry.ts` | `withheld` | 2 |
| `src/core/brain/sessions/types.ts` | `boundary` | 2 |
| `src/core/brain/sessions/types.ts` | `load` | 3 |
| `src/core/brain/sessions/types.ts` | `test-inner` | 8 |
| `src/core/brain/sessions/types.ts` | `withheld` | 1 |
| `src/core/brain/types.ts` | `form` | 6 |
| `src/core/brain/types.ts` | `load` | 6 |
| `src/core/brain/types.ts` | `order` | 2 |
| `src/core/claims/schema-vocab.ts` | `load` | 1 |
| `src/core/commitments/obligations.ts` | `declaration` | 1 |
| `src/core/commitments/obligations.ts` | `form` | 1 |
| `src/core/config.ts` | `form` | 7 |
| `src/core/config.ts` | `load` | 3 |
| `src/core/config.ts` | `order` | 2 |
| `src/core/decision-model/reports/labels.ts` | `test-inner` | 1 |
| `src/core/delivery/context-transforms.ts` | `load` | 1 |
| `src/core/delivery/digest.ts` | `load` | 1 |
| `src/core/delivery/inject-governor.ts` | `withheld` | 1 |
| `src/core/delivery/recall-inject.ts` | `withheld` | 3 |
| `src/core/dream/dream-plan.ts` | `test-inner` | 9 |
| `src/core/install/host-kinds.ts` | `test-inner` | 1 |
| `src/core/install/host-kinds.ts` | `withheld` | 2 |
| `src/core/install/hygiene/hardcoded-paths.ts` | `test-inner` | 1 |
| `src/core/install/hygiene/hardcoded-paths.ts` | `withheld` | 2 |
| `src/core/install/installed-version.ts` | `test-inner` | 3 |
| `src/core/install/installed-version.ts` | `withheld` | 4 |
| `src/core/install/managed-block.ts` | `test-inner` | 2 |
| `src/core/install/managed-block.ts` | `withheld` | 1 |
| `src/core/install/rules-block.ts` | `load` | 6 |
| `src/core/install/rules-block.ts` | `test-inner` | 4 |
| `src/core/install/rules-block.ts` | `withheld` | 2 |
| `src/core/repairs/records.ts` | `load` | 3 |
| `src/core/repairs/records.ts` | `withheld` | 7 |
| `src/core/rules/gates/recoverability.ts` | `boundary` | 1 |
| `src/core/rules/lifecycle/tombstone-read.ts` | `withheld` | 1 |
| `src/core/rules/merge-candidates.ts` | `test-inner` | 2 |
| `src/core/rules/merge-candidates.ts` | `withheld` | 1 |
| `src/core/rules/scoped-rule-key.ts` | `load` | 5 |
| `src/core/rules/scoped-rules.ts` | `boundary` | 1 |
| `src/core/rules/scoped-rules.ts` | `load` | 4 |
| `src/core/rules/scoped-rules.ts` | `order` | 3 |
| `src/core/rules/scoped-rules.ts` | `test-inner` | 7 |
| `src/core/rules/scoped-rules.ts` | `withheld` | 3 |
| `src/core/rules/standing-rules.ts` | `load` | 1 |
| `src/core/rules/standing-rules.ts` | `test-inner` | 6 |
| `src/core/rules/standing-rules.ts` | `withheld` | 3 |
| `src/core/rules/trust/owner-write-gate.ts` | `test-inner` | 1 |
| `src/core/rules/trust/untrusted-provenance.ts` | `boundary` | 1 |
| `src/core/rules/trust/untrusted-provenance.ts` | `test-inner` | 3 |
| `src/core/rules/trust/untrusted-provenance.ts` | `withheld` | 2 |
| `src/core/rules/write-disposition.ts` | `form` | 2 |
| `src/core/rules/write-disposition.ts` | `test-inner` | 18 |
| `src/core/rules/write-disposition.ts` | `withheld` | 7 |
| `src/core/runtime/host-facts.ts` | `form` | 4 |
| `src/core/runtime/host-facts.ts` | `load` | 7 |
| `src/core/runtime/host-facts.ts` | `order` | 1 |
| `src/core/runtime/host-facts.ts` | `test-inner` | 13 |
| `src/core/runtime/host-facts.ts` | `withheld` | 2 |
| `src/core/serving/token-source.ts` | `form` | 1 |
| `src/core/serving/token-source.ts` | `test-inner` | 3 |
| `src/core/snapshots/snapshot.ts` | `form` | 1 |
| `src/core/sources/answer-quotes/check.ts` | `load` | 1 |
| `src/core/sources/distill/distill-source.ts` | `declaration` | 1 |
| `src/core/sources/provenance/content-class.ts` | `load` | 1 |
| `src/core/sources/provenance/content-class.ts` | `mock` | 2 |
| `src/core/sources/provenance/reach-read.ts` | `declaration` | 1 |
| `src/core/sources/research/research.ts` | `declaration` | 2 |
| `src/core/store/appender.ts` | `form` | 6 |
| `src/core/store/appender.ts` | `order` | 2 |
| `src/core/store/constants.ts` | `cycle` | 1 |
| `src/core/store/constants.ts` | `load` | 5 |
| `src/core/store/dual-write-records.ts` | `declaration` | 5 |
| `src/core/store/dual-write-records.ts` | `load` | 1 |
| `src/core/store/envelope.ts` | `form` | 3 |
| `src/core/store/envelope.ts` | `load` | 2 |
| `src/core/store/fold.ts` | `load` | 1 |
| `src/core/store/format-doc.ts` | `load` | 6 |
| `src/core/store/lane-pages.ts` | `declaration` | 7 |
| `src/core/store/lane-pages.ts` | `form` | 2 |
| `src/core/store/lane-pages.ts` | `order` | 7 |
| `src/core/store/lane-standing.ts` | `declaration` | 1 |
| `src/core/store/lane-standing.ts` | `form` | 1 |
| `src/core/store/local-lock.ts` | `form` | 13 |
| `src/core/store/reader.ts` | `form` | 5 |
| `src/core/store/safe-fs.ts` | `form` | 3 |
| `src/core/store/setting-grammar.ts` | `load` | 2 |
| `src/core/store/state-digest.ts` | `declaration` | 1 |
| `src/core/store/store-init.ts` | `form` | 1 |
| `src/core/store/store-open.ts` | `declaration` | 102 |
| `src/core/store/store-open.ts` | `form` | 8 |
| `src/core/store/store-open.ts` | `load` | 10 |
| `src/core/store/store-paths.ts` | `load` | 3 |
| `src/core/store/store-relocation.ts` | `form` | 2 |
| `src/core/store/verified-prefixes.ts` | `load` | 1 |
| `src/core/topics/candidates.ts` | `form` | 1 |
| `src/core/topics/candidates.ts` | `test-inner` | 15 |
| `src/core/topics/decide-operations.ts` | `form` | 1 |
| `src/core/topics/decide-operations.ts` | `test-inner` | 11 |
| `src/core/topics/plan.ts` | `form` | 1 |
| `src/core/topics/plan.ts` | `test-inner` | 12 |
| `src/core/topics/planning.ts` | `form` | 1 |
| `src/core/topics/planning.ts` | `test-inner` | 2 |
| `src/core/topics/verdicts.ts` | `test-inner` | 10 |
| `src/core/upkeep/maintenance/action-scorer.ts` | `test-inner` | 1 |
| `src/core/upkeep/maintenance/collect.ts` | `test-inner` | 3 |
| `src/core/upkeep/maintenance/collect.ts` | `withheld` | 3 |
| `src/core/upkeep/maintenance/journal.ts` | `test-inner` | 9 |
| `src/core/vault.ts` | `form` | 4 |
| `src/core/vault.ts` | `load` | 2 |
| `src/core/vault.ts` | `mock` | 13 |
| `src/core/view/constants.ts` | `form` | 1 |
| `src/core/view/constants.ts` | `load` | 14 |
| `src/core/view/constants.ts` | `order` | 6 |
| `src/core/view/constants.ts` | `test-inner` | 13 |
| `src/core/view/pages.ts` | `form` | 3 |
| `src/core/view/pages.ts` | `test-inner` | 6 |
| `src/mcp/brain-tools.ts` | `load` | 1 |
| `src/mcp/brain/notes-tools.ts` | `order` | 2 |
| `src/mcp/tool-contract.ts` | `withheld` | 4 |
| `src/mcp/tools.ts` | `form` | 4 |
