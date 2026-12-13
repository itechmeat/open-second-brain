# Resolved pairs

The comparison is from the original base to the 142-file branch checkpoint. PR 1 is `decouple-store-and-diagnostics`, PR 2 is `relocate-serving-and-migration` and PR 3 is `decouple-storage-and-diagnostics`. Disposition identifies the change responsible for resolving the original pair. Inventory rows are evidence, never additional permissions. Reconcile drift by endpoint before each merge.

## Retired Y2 pairs in PR 1

| Importer under `src/` | Target under `src/` |
| --- | --- |
| `cli/brain/verbs/batch-plan.ts` | `mcp/brain/ingest-tools.ts` |
| `cli/brain/verbs/changes.ts` | `mcp/brain/changes-tools.ts` |
| `cli/brain/verbs/pulse-watch.ts` | `mcp/shared/protocol.ts` |
| `cli/brain/verbs/storage.ts` | `mcp/brain/storage-tools.ts` |
| `cli/brain/verbs/truth.ts` | `mcp/brain/knowledge-tools.ts` |
| `cli/brain/verbs/truth.ts` | `mcp/brain/time-bounds.ts` |
| `cli/dispatch.ts` | `mcp/capabilities.ts` |
| `cli/dispatch.ts` | `mcp/protocol.ts` |
| `cli/dispatch.ts` | `mcp/tool-contract.ts` |
| `cli/mcp-drain.ts` | `mcp/drain.ts` |
| `cli/mcp-fault-guard.ts` | `mcp/http.ts` |
| `cli/mcp-shared.ts` | `mcp/protocol.ts` |
| `cli/mcp-shared.ts` | `mcp/shared/protocol.ts` |
| `cli/shared-doctor.ts` | `mcp/protocol.ts` |
| `cli/shared-doctor.ts` | `mcp/shared/protocol.ts` |
| `cli/shared-update.ts` | `mcp/shared/protocol.ts` |
| `core/install/launcher-check.ts` | `cli/launcher-entries.ts` |
| `core/install/launcher-check.ts` | `cli/launcher-layout.ts` |
| `core/install/launcher-check.ts` | `cli/launcher.ts` |
| `openclaw/index.ts` | `mcp/vault-path-field.ts` |

## Remaining CLI to MCP pairs

PR 2 removes 14 original pairs at importer rewrite. PR 3 finishes access through the serving door and enforces the exact surviving dynamic list. Its three conditional rows expire individually under Decision 1. A move into core alone cannot supply their operations.

| Importer under `src/` | Target under `src/` | Kinds | Disposition |
| --- | --- | --- | --- |
| `cli/brain/verbs/pulse-watch.ts` | `mcp/shared/libc.ts` | dynamic | PR 2 |
| `cli/dispatch.ts` | `mcp/dream-executor.ts` | dynamic | PR 3, conditional |
| `cli/dispatch.ts` | `mcp/http.ts` | type+dynamic | PR 2 |
| `cli/dispatch.ts` | `mcp/profiles.ts` | dynamic | PR 2 |
| `cli/dispatch.ts` | `mcp/server.ts` | dynamic | PR 3, conditional |
| `cli/dispatch.ts` | `mcp/shared/launch.ts` | type | PR 2 |
| `cli/dispatch.ts` | `mcp/stdio.ts` | dynamic | PR 2 |
| `cli/dispatch.ts` | `mcp/token-source.ts` | dynamic | PR 2 |
| `cli/dispatch.ts` | `mcp/tools.ts` | dynamic | PR 3, conditional |
| `cli/mcp-shared.ts` | `mcp/shared/control.ts` | value | PR 2 |
| `cli/mcp-shared.ts` | `mcp/shared/lock.ts` | dynamic | PR 2 |
| `cli/mcp-shared.ts` | `mcp/shared/server.ts` | dynamic | PR 2 |
| `cli/mcp-shared.ts` | `mcp/shared/watch-module.ts` | dynamic | PR 2 |
| `cli/shared-doctor.ts` | `mcp/shared/handed-over.ts` | value | PR 2 |
| `cli/shared-doctor.ts` | `mcp/shared/lock.ts` | dynamic | PR 2 |
| `cli/shared-update.ts` | `mcp/shared/handed-over.ts` | value | PR 2 |
| `cli/shared-update.ts` | `mcp/shared/lock.ts` | dynamic | PR 2 |

## Other measured pairs at the checkpoint

The first five changes in doctor counts are ownership corrections only. The incoming paths to `core/brain/status.ts` from `core/brain/index.ts`, `cli/brain/verbs/init.ts`, `mcp/brain/context-active-tools.ts`, `mcp/resources-digest-readers.ts` and `mcp/tools.ts` stay in place under delivery.

The following 47 storage and 52 doctor pairs include all 14 raw signal pairs. PR 1 separates shared diagnostic facts and predicates and cuts two storage imports by lowering four layout constants. PR 2 relocates the state migration command, owner protection, time and edit history. Its ACL rewrite transfers the existing publication call to host code. PR 3 verifies that bound. PR 3 cuts the residual dependencies, verifies the four flat-root corrections and restricts any surviving doctor or repair imports to named assembly bindings. A retained binding or corrected owner is recorded separately from a removed import. Recheck any replacement after a partial extraction.

| Importer under `src/` | Target under `src/` | Kinds | Disposition |
| --- | --- | --- | --- |
| `cli/brain/verbs/attest.ts` | `core/brain/diagnostics.ts` | value | PR 1 |
| `cli/brain/verbs/doctor.ts` | `core/brain/diagnostics.ts` | value | PR 3 |
| `cli/brain/verbs/doctor.ts` | `core/brain/doctor-exits.ts` | value | PR 3 |
| `cli/brain/verbs/doctor.ts` | `core/brain/doctor.ts` | value | PR 3 |
| `cli/brain/verbs/doctor.ts` | `core/brain/doctor/entity-alias-verdicts.ts` | value | PR 3 |
| `cli/brain/verbs/doctor.ts` | `core/brain/doctor/unreadable-path.ts` | value | PR 3 |
| `cli/brain/verbs/doctor.ts` | `core/brain/health/remediation.ts` | value | PR 3 |
| `cli/brain/verbs/health-baseline.ts` | `core/brain/health/iso-time.ts` | value | PR 2 |
| `cli/brain/verbs/health.ts` | `core/brain/doctor.ts` | value | PR 3 |
| `cli/brain/verbs/history.ts` | `core/brain/health/edit-history.ts` | value | PR 2 |
| `cli/brain/verbs/protect.ts` | `core/brain/diagnostics.ts` | type | PR 1 |
| `cli/brain/verbs/query.ts` | `core/brain/health/iso-time.ts` | value | PR 2 |
| `cli/brain/verbs/repair-lane.ts` | `core/brain/diagnostics.ts` | value | PR 1 |
| `cli/install/install.ts` | `core/brain/diagnostics.ts` | type | PR 1 |
| `cli/install/render.ts` | `core/brain/diagnostics.ts` | type | PR 1 |
| `cli/search/verbs/check.ts` | `core/brain/diagnostics.ts` | value | PR 1 |
| `cli/store-path.ts` | `core/brain/doctor/store-check.ts` | value | PR 3 |
| `core/brain/digest-types.ts` | `core/brain/doctor.ts` | type | PR 3 |
| `core/brain/digest.ts` | `core/brain/doctor.ts` | type | PR 3 |
| `core/brain/health-baseline.ts` | `core/brain/health/iso-time.ts` | value | PR 2 |
| `core/brain/init-store.ts` | `core/brain/dream-owner/create.ts` | value | PR 3 |
| `core/brain/init-store.ts` | `core/view/writer.ts` | value | PR 3 |
| `core/brain/link-graph/orphan-repair.ts` | `core/brain/doctor/orphan-session-check.ts` | value | PR 1 |
| `core/brain/link-graph/orphan-repair.ts` | `core/brain/doctor/report.ts` | type | PR 3 |
| `core/brain/link-graph/orphan-repair.ts` | `core/brain/doctor/unreadable-path.ts` | type | PR 3 |
| `core/brain/log-events-at-reach.ts` | `core/brain/dream-plan.ts` | value | PR 3 |
| `core/brain/log-events-at-reach.ts` | `core/brain/temporal/period-common.ts` | value | PR 3 |
| `core/brain/log-events-at-reach.ts` | `core/brain/temporal/types.ts` | type | PR 3 |
| `core/brain/log-jsonl.ts` | `core/brain/untrusted-source.ts` | value | PR 3 |
| `core/brain/log.ts` | `core/brain/dream-plan.ts` | value | PR 3 |
| `core/brain/log.ts` | `core/brain/freeze-marker.ts` | value | PR 3 |
| `core/brain/next-step.ts` | `core/brain/diagnostics.ts` | value | PR 1 |
| `core/brain/notes/index-refresh.ts` | `core/brain/diagnostics.ts` | value | PR 1 |
| `core/brain/notes/scaffold-stub.ts` | `core/brain/diagnostics.ts` | value | PR 1 |
| `core/brain/observed-use.ts` | `core/brain/health/contradiction.ts` | value | PR 1 |
| `core/brain/operator-snapshot.ts` | `core/brain/diagnostics.ts` | value | PR 1 |
| `core/brain/operator-snapshot.ts` | `core/brain/doctor.ts` | value | PR 3 |
| `core/brain/page-lint.ts` | `core/brain/doctor/records.ts` | value | PR 1 |
| `core/brain/payload-inventory.ts` | `core/brain/continuity/store.ts` | value | PR 3 |
| `core/brain/payload-inventory.ts` | `core/brain/snapshot-gate.ts` | value | PR 3 |
| `core/brain/policy/blocks/embeddings.ts` | `core/brain/health/iso-time.ts` | value | PR 2 |
| `core/brain/policy/blocks/health.ts` | `core/brain/health/iso-time.ts` | value | PR 2 |
| `core/brain/preference-txn.ts` | `core/brain/health/edit-history.ts` | value | PR 2 |
| `core/brain/shared-namespace.ts` | `core/brain/signal.ts` | value | PR 3 |
| `core/brain/stale-dependency.ts` | `core/brain/doctor/records.ts` | value | PR 1 |
| `core/brain/stale-dependency.ts` | `core/brain/doctor/stale-dependency-check.ts` | value | PR 1 |
| `core/brain/store-record-visibility.ts` | `core/brain/memory-pages.ts` | value | PR 3 |
| `core/brain/tensions.ts` | `core/brain/health/contradiction.ts` | value | PR 1 |
| `core/brain/triggers/adapters.ts` | `core/brain/health/reconcile.ts` | type | PR 3 |
| `core/brain/triggers/scan.ts` | `core/brain/doctor.ts` | value | PR 3 |
| `core/brain/trust/operator-summary.ts` | `core/brain/diagnostics.ts` | type | PR 1 |
| `core/brain/trust/operator-summary.ts` | `core/brain/doctor.ts` | value | PR 3 |
| `core/brain/vitals.ts` | `core/brain/doctor.ts` | value | PR 3 |
| `core/brain/write-advisory.ts` | `core/brain/health/contradiction.ts` | value | PR 1 |
| `core/migration-gate.ts` | `core/store-migration/holder-liveness.ts` | value | PR 3 |
| `core/search/embeddings/sunset.ts` | `core/brain/health/iso-time.ts` | value | PR 2 |
| `core/state/machine-state.ts` | `core/store-migration/device-state-layout.ts` | value | PR 1 |
| `core/state/machine-state.ts` | `core/store-migration/journal.ts` | value | PR 1 |
| `core/state/migrate.ts` | `core/search/store/writer-lock.ts` | value | PR 2 |
| `core/state/state-moves.ts` | `core/brain/secrets/owner-acl.ts` | value | PR 2 |
| `core/state/surfaces.ts` | `core/brain/maintenance/journal.ts` | value | PR 3 |
| `core/state/surfaces.ts` | `core/brain/skill-rewrite-tasks.ts` | value | PR 3 |
| `core/store-migration/outcome.ts` | `core/brain/doctor/permissions-check.ts` | value | PR 1 |
| `core/store/appender.ts` | `core/repairs/requirement-gate.ts` | value | PR 3 |
| `core/store/content-write-gates.ts` | `core/brain/freeze-marker.ts` | value | PR 3 |
| `core/store/device-roster.ts` | `core/store-migration/migration-records.ts` | value | PR 3 |
| `core/store/fold-preferences.ts` | `core/repairs/records.ts` | value | PR 3 |
| `core/store/fold-setting-lists.ts` | `core/brain/schema-vocab.ts` | value | PR 3 |
| `core/store/fold-setting-lists.ts` | `core/pulse/name-rule.ts` | value | PR 3 |
| `core/store/fold-settings.ts` | `core/pulse/name-rule.ts` | value | PR 3 |
| `core/store/fresh-switch.ts` | `core/store-migration/migration-records.ts` | value | PR 3 |
| `core/store/lane-fold-cache.ts` | `core/repairs/records.ts` | value | PR 3 |
| `core/store/migration-availability.ts` | `core/store-migration/migration-records.ts` | value | PR 3 |
| `core/store/operation-privacy.ts` | `core/brain/expiration.ts` | value | PR 3 |
| `core/store/partition-leave.ts` | `core/board/quiet-notice-day.ts` | value | PR 3 |
| `core/store/partition-leave.ts` | `core/board/session-paths.ts` | value | PR 3 |
| `core/store/partition-leave.ts` | `core/brain/compiled-digest-path.ts` | value | PR 3 |
| `core/store/process-lock.ts` | `core/store-migration/holder-liveness.ts` | value | PR 3 |
| `core/store/process-lock.ts` | `core/store-migration/process-identity.ts` | value | PR 3 |
| `core/store/read/preferences.ts` | `core/brain/preference.ts` | value | PR 3 |
| `core/store/reference-privacy.ts` | `core/brain/temporal/period-common.ts` | value | PR 3 |
| `core/store/state-digest.ts` | `core/topics/fold.ts` | value | PR 3 |
| `core/store/state-digest.ts` | `core/topics/records.ts` | value | PR 3 |
| `core/store/store-location.ts` | `core/view/target.ts` | value | PR 3 |
| `core/store/store-only.ts` | `core/store-migration/migration-records.ts` | value | PR 3 |
| `core/store/store-status.ts` | `core/search/brain-store/index-summary.ts` | value | PR 3 |
| `core/store/store-status.ts` | `core/search/index.ts` | value | PR 3 |
| `core/store/store-status.ts` | `core/store-migration/auto-report.ts` | value | PR 3 |
| `core/store/store-status.ts` | `core/store-migration/cohort-here.ts` | value | PR 3 |
| `core/store/store-status.ts` | `core/store-migration/move-into-vault.ts` | value | PR 3 |
| `core/store/store-status.ts` | `core/topics/plan-outcome.ts` | value | PR 3 |
| `mcp/brain/brief-view-tools.ts` | `core/brain/diagnostics.ts` | value | PR 1 |
| `mcp/brain/health-tools.ts` | `core/brain/diagnostics.ts` | value | PR 3 |
| `mcp/brain/health-tools.ts` | `core/brain/doctor-exits.ts` | value | PR 3 |
| `mcp/brain/health-tools.ts` | `core/brain/doctor.ts` | value | PR 3 |
| `mcp/brain/health-tools.ts` | `core/brain/doctor/entity-alias-verdicts.ts` | value | PR 3 |
| `mcp/brain/health-tools.ts` | `core/brain/health/reconcile.ts` | value | PR 3 |
| `mcp/brain/ingest-source-tools.ts` | `core/brain/doctor/storage-capacity.ts` | value | PR 1 |
| `mcp/brain/query-tools.ts` | `core/brain/health/iso-time.ts` | value | PR 2 |

## Further removals after the checkpoint

The direction report (`bun run boundaries:report -- --json`) holds 17 direction faults, all `cli->mcp`, which are exactly the 17 remaining pairs above with the kinds listed there. Of the measured rows assigned to PR 1, the following 16 pairs no longer exist on this branch.

| Importer under `src/` | Target under `src/` | Removed by |
| --- | --- | --- |
| `cli/brain/verbs/attest.ts` | `core/brain/diagnostics.ts` | codes read from `core/brain/policy/signals/codes.ts` |
| `cli/brain/verbs/protect.ts` | `core/brain/diagnostics.ts` | consent vocabulary in `core/brain/policy/signals/consent.ts` |
| `cli/brain/verbs/repair-lane.ts` | `core/brain/diagnostics.ts` | codes read from `core/brain/policy/signals/codes.ts` |
| `cli/install/install.ts` | `core/brain/diagnostics.ts` | consent vocabulary in `core/brain/policy/signals/consent.ts` |
| `cli/install/render.ts` | `core/brain/diagnostics.ts` | consent vocabulary in `core/brain/policy/signals/consent.ts` |
| `cli/search/verbs/check.ts` | `core/brain/diagnostics.ts` | codes read from `core/brain/policy/signals/codes.ts` |
| `core/brain/next-step.ts` | `core/brain/diagnostics.ts` | registry in `core/brain/policy/signals/registry.ts` |
| `core/brain/notes/index-refresh.ts` | `core/brain/diagnostics.ts` | codes read from `core/brain/policy/signals/codes.ts` |
| `core/brain/notes/scaffold-stub.ts` | `core/brain/diagnostics.ts` | codes read from `core/brain/policy/signals/codes.ts` |
| `core/brain/operator-snapshot.ts` | `core/brain/diagnostics.ts` | registry in `core/brain/policy/signals/registry.ts` |
| `core/brain/trust/operator-summary.ts` | `core/brain/diagnostics.ts` | naming contract in `core/brain/policy/signals/naming.ts` |
| `core/brain/stale-dependency.ts` | `core/brain/doctor/stale-dependency-check.ts` | join in `core/brain/hygiene/stale-dependency-join.ts` |
| `core/state/machine-state.ts` | `core/store-migration/device-state-layout.ts` | directory names in `core/state/layout.ts` |
| `core/state/machine-state.ts` | `core/store-migration/journal.ts` | directory names in `core/state/layout.ts` |
| `core/store-migration/outcome.ts` | `core/brain/doctor/permissions-check.ts` | predicate in `core/brain/permissions/legacy-conflict.ts` |
| `mcp/brain/ingest-source-tools.ts` | `core/brain/doctor/storage-capacity.ts` | codes read from `core/brain/policy/signals/check-codes.ts` |

The other seven PR 1 rows remain, each for a reason the code shows; none can be cut in this pull request without a forbidden dependency or a later move:

| Importer under `src/` | Target under `src/` | What holds it |
| --- | --- | --- |
| `core/brain/link-graph/orphan-repair.ts` | `core/brain/doctor/orphan-session-check.ts` | The predicates read the log snapshot of `doctor/records.ts` and the sweep of `doctor/unreadable-path.ts`, which PR 3 relocates; moved before them, they would only exchange one doctor import for another. |
| `core/brain/page-lint.ts` | `core/brain/doctor/records.ts` | `collectAllBasenames` lists through `readSweptDir` of `doctor/unreadable-path.ts` (PR 3). |
| `core/brain/stale-dependency.ts` | `core/brain/doctor/records.ts` | `readAllRetiredRecords` lists through the same sweep (PR 3). |
| `core/brain/observed-use.ts` | `core/brain/health/contradiction.ts` | The stance primitives use `STANCE_SCRIPTS`, whose entry on the allowed list of `tests/core/no-named-language.test.ts` is held by this path; moving the table is the owner's decision. |
| `core/brain/tensions.ts` | `core/brain/health/contradiction.ts` | `detectNoteContradictions` shares `extractSpan` and the same stance table. |
| `core/brain/write-advisory.ts` | `core/brain/health/contradiction.ts` | `adviseOnIncoming` scores with `findNearDuplicates` of `core/brain/near-duplicate.ts`, owned by `core/search`, which neither `core/brain/notes` nor `core/audit` may import. |
| `mcp/brain/brief-view-tools.ts` | `core/brain/diagnostics.ts` | `doctorIssueRefs` needs `extractId` (delivery), link parsing (link-graph) and record refs (storage); no unit below the entry holds all three without a new upward dependency. |
