# Owners of the flat-root files

One row per file that lies directly in `src/core` or `src/core/brain` and stays there after this change. `Owner before` is the first catalogue group that matched, `none` when no group did. A row in bold changes an owner that existed.

| File under `src/core/` | Owner before | Owner recorded |
| --- | --- | --- |
| `brain/applier-capability.ts` | none | `core/audit` |
| `brain/artifact-ref-resolve.ts` | none | `core/store-engine` |
| `brain/artifact-ref-view.ts` | none | `core/store-engine` |
| `brain/audit-dirs.ts` | none | `core/paths` |
| `brain/authored-at-backfill.ts` | none | `core/repairs` |
| `brain/checkpoint-store.ts` | none | `core/store-engine` |
| `brain/claude-memory-manifest.ts` | `core/brain/sessions` | `core/brain/sessions` |
| `brain/claude-memory-parser.ts` | `core/brain/sessions` | `core/brain/sessions` |
| `brain/claude-memory-paths.ts` | `core/brain/sessions` | `core/brain/sessions` |
| `brain/config-template.ts` | none | `core/install` |
| `brain/count-guard.ts` | none | `core/answers` |
| `brain/dedup-hash.ts` | `core/integrity` | **`core/paths`** |
| `brain/dedup-index-cache.ts` | none | `core/audit` |
| `brain/deep-synthesis.ts` | none | `core/brain/temporal` |
| `brain/delivery-shaping.ts` | none | `core/answers` |
| `brain/derived-artifact.ts` | none | `core/store-engine` |
| `brain/diarization.ts` | none | `core/brain/temporal` |
| `brain/document-retire.ts` | none | `core/snapshots` |
| `brain/exact-state.ts` | none | `core/commitments` |
| `brain/explorer-console.ts` | none | `core/brain/temporal` |
| `brain/explorer.ts` | none | `core/brain/temporal` |
| `brain/export-transcripts.ts` | `core/brain/sessions` | `core/brain/sessions` |
| `brain/freeze-marker.ts` | `core/store-engine` | `core/store-engine` |
| `brain/freshness.ts` | none | `core/sources` |
| `brain/generation-reports.ts` | none | `core/audit` |
| `brain/gitignore-guard.ts` | none | `core/install` |
| `brain/host-memory-promotions.ts` | `core/brain/sessions` | `core/brain/sessions` |
| `brain/host-memory-write.ts` | `core/brain/sessions` | `core/brain/sessions` |
| `brain/host-path-free.ts` | none | `core/text` |
| `brain/idea-discovery.ts` | none | `core/brain/temporal` |
| `brain/idea-lineage.ts` | none | `core/brain/sessions` |
| `brain/idempotency-ledger.ts` | `core/store-engine` | `core/store-engine` |
| `brain/idempotency-reach.ts` | `core/store-engine` | `core/store-engine` |
| `brain/import-census.ts` | `core/brain/sessions` | `core/brain/sessions` |
| `brain/import-claude-memory.ts` | `core/brain/sessions` | `core/brain/sessions` |
| `brain/intent-review.ts` | none | `core/rules` |
| `brain/ledger-shards.ts` | `core/store-engine` | `core/store-engine` |
| `brain/llm-step.ts` | none | `core/answers` |
| `brain/log-append-io.ts` | `core/store-engine` | `core/store-engine` |
| `brain/log-chain.ts` | `core/store-engine` | **`core/audit`** |
| `brain/log-days.ts` | `core/store-engine` | **`core/audit`** |
| `brain/log-events-at-reach.ts` | `core/store-engine` | `core/store-engine` |
| `brain/log-jsonl.ts` | `core/store-engine` | `core/store-engine` |
| `brain/log.ts` | `core/store-engine` | `core/store-engine` |
| `brain/manifest.ts` | none | `core/brain/notes` |
| `brain/marginal-value-stop.ts` | none | `core/answers` |
| `brain/mcp-route-metrics.ts` | none | `core/audit` |
| `brain/model-window.ts` | none | `core/answers` |
| `brain/near-duplicate.ts` | `core/text` | `core/text` |
| `brain/next-step.ts` | none | `core/answers` |
| `brain/no-vault.ts` | `core/store-engine` | `core/store-engine` |
| `brain/offset-cursor.ts` | none | `core/answers` |
| `brain/owner-scope-view.ts` | none | `core/sources` |
| `brain/pack-stamp.ts` | `core/brain/portability` | **`core/paths`** |
| `brain/parse-error.ts` | `core/text` | `core/text` |
| `brain/path-constants.ts` | `core/paths` | `core/paths` |
| `brain/paths.ts` | `core/store-engine` | `core/store-engine` |
| `brain/payload-json.ts` | `core/store-engine` | **`core/text`** |
| `brain/payload-registry.ts` | `core/store-engine` | `core/store-engine` |
| `brain/planted-rows.ts` | none | `core/repairs` |
| `brain/present-time.ts` | `core/paths` | `core/paths` |
| `brain/privacy-marker-restamp.ts` | none | `core/repairs` |
| `brain/profile-doc.ts` | none | `core/brain/temporal` |
| `brain/progress.ts` | none | `core/answers` |
| `brain/project-identity.ts` | `core/paths` | `core/paths` |
| `brain/reach-view.ts` | none | `core/sources` |
| `brain/recent-turns.ts` | `core/brain/sessions` | `core/brain/sessions` |
| `brain/recompile.ts` | none | `core/brain/sessions` |
| `brain/record-name.ts` | none | `core/store-engine` |
| `brain/record-origin.ts` | none | `core/store-engine` |
| `brain/regions.ts` | none | `core/text` |
| `brain/repeat-call.ts` | none | `core/answers` |
| `brain/report-snapshot.ts` | none | `core/brain/temporal` |
| `brain/response-checks.ts` | none | `core/answers` |
| `brain/response-shape.ts` | none | `core/answers` |
| `brain/review-candidates.ts` | none | `core/brain/temporal` |
| `brain/runtime-notices.ts` | none | `core/install` |
| `brain/scope-identity.ts` | `core/paths` | `core/paths` |
| `brain/sdk.ts` | none | `core/serving` |
| `brain/semantics-backfill.ts` | none | `core/repairs` |
| `brain/session-checkpoint.ts` | `core/brain/sessions` | `core/brain/sessions` |
| `brain/session-lifecycle.ts` | `core/brain/sessions` | `core/brain/sessions` |
| `brain/session-recall.ts` | `core/brain/sessions` | `core/brain/sessions` |
| `brain/session-summary.ts` | `core/brain/sessions` | `core/brain/sessions` |
| `brain/set-primary.ts` | none | `core/repairs` |
| `brain/surprisal.ts` | none | `core/brain/temporal` |
| `brain/sync-lockfile.ts` | `core/store-engine` | `core/store-engine` |
| `brain/tag-syntax.ts` | `core/text` | `core/text` |
| `brain/temporal-extract.ts` | none | `core/paths` |
| `brain/thread-topics.ts` | none | `core/brain/sessions` |
| `brain/tool-outcome.ts` | none | `core/brain/sessions` |
| `brain/types.ts` | `core/paths` | `core/paths` |
| `brain/undated-quantity.ts` | none | `core/text` |
| `brain/vault-dirty.ts` | none | `cli` |
| `brain/vault-identity.ts` | `core/store-engine` | `core/store-engine` |
| `brain/vault-instruction-file.ts` | none | `core/runtime` |
| `brain/vault-seed.ts` | `core/store-engine` | `core/store-engine` |
| `brain/wikilink.ts` | `core/text` | `core/text` |
| `brain/yaml-parse.ts` | `core/text` | `core/text` |
| `config.ts` | `core/runtime` | `core/runtime` |
| `diff.ts` | `core/text` | `core/text` |
| `doctor.ts` | `core/install` | `core/install` |
| `fs-atomic.ts` | `core/fs` | `core/fs` |
| `fs-lock.ts` | `core/fs` | `core/fs` |
| `fs-utils.ts` | `core/fs` | `core/fs` |
| `identity-reminder.ts` | none | `openclaw` |
| `lock-wait-allowance.ts` | `core/fs` | `core/fs` |
| `markdown-fence.ts` | `core/text` | `core/text` |
| `math.ts` | `core/text` | `core/text` |
| `migration-gate.ts` | `core/store-engine` | `core/store-engine` |
| `origin-channel.ts` | `core/paths` | `core/paths` |
| `path-safety.ts` | `core/fs` | `core/fs` |
| `record-path.ts` | `core/paths` | `core/paths` |
| `redactor.ts` | `core/egress` | `core/egress` |
| `removed-surfaces.ts` | none | `core/repairs` |
| `route-scope.ts` | none | `core/answers` |
| `scope-key.ts` | `core/paths` | `core/paths` |
| `shell-quote.ts` | `core/text` | `core/text` |
| `short-name.ts` | none | `core/paths` |
| `sqlite-close.ts` | `core/fs` | `core/fs` |
| `sqlite-file-set.ts` | `core/fs` | `core/fs` |
| `strings.ts` | `core/text` | `core/text` |
| `types.ts` | `core/paths` | `core/paths` |
| `validate.ts` | `core/paths` | `core/paths` |
| `vault-backing.ts` | `core/paths` | `core/paths` |
| `vault-presence.ts` | `core/paths` | `core/paths` |
| `vault-unexaminable.ts` | `core/paths` | `core/paths` |
| `vault.ts` | `core/paths` | `core/paths` |
| `version.ts` | `core/paths` | `core/paths` |

## Files that end

| File under `src/core/` | Why it ends | Importers that move |
| --- | --- | --- |
| `agent-identity.ts` | forwards from the paths door | 27: src24 tests3 |
| `brain/claude-memory-plan.ts` | forwards from the paths door | 3: src2 tests1 |
| `brain/claude-memory-render.ts` | forwards from the paths door | 4: src2 tests2 |
| `brain/content-hash.ts` | drained shim, waits for the open pull request that imports it | 0 |
| `brain/index.ts` | a barrel that no shipped file imports; its two test importers take the real files | 2: tests2 |
| `brain/note-path.ts` | shim to the paths door | 2: src2 |
| `brain/session-scope.ts` | forwards from the text door | 2: tests2 |
| `brain/time.ts` | shim to the paths door | 72: src58 tests14 |
| `fs-identity.ts` | drained shim, waits for the open pull request that imports it | 0 |
| `fs-stamp.ts` | drained shim, waits for the open pull request that imports it | 0 |

## Files that leave before this change

`derived-store-guard.ts` enters `core/fs` and `reconciliation-report.ts` the engine with the change `store-engine-release`.
