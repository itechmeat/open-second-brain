# Files of the second move

86 files have a place beside their module. Three have none and stay until their own door can take them. Importers are distinct files of the measured tree.

| File under `src/core/` | Row | Place under `src/` | Importers |
| --- | --- | --- | --- |
| `brain/artifact-ref-resolve.ts` | `core/store-engine` | `core/store/artifact-ref-resolve.ts` | 7: src4 tests3 |
| `brain/artifact-ref-view.ts` | `core/store-engine` | `core/store/artifact-ref-view.ts` | 39: src32 tests7 |
| `brain/audit-dirs.ts` | `core/paths` | `core/vault/audit-dirs.ts` | 22: src15 tests7 |
| `brain/checkpoint-store.ts` | `core/store-engine` | `core/store/checkpoint-store.ts` | 5: src5 |
| `brain/claude-memory-manifest.ts` | `core/brain/sessions` | `core/brain/session-memory/claude-memory-manifest.ts` | 3: src1 tests2 |
| `brain/claude-memory-parser.ts` | `core/brain/sessions` | `core/brain/session-memory/claude-memory-parser.ts` | 3: src1 tests2 |
| `brain/claude-memory-paths.ts` | `core/brain/sessions` | `core/brain/session-memory/claude-memory-paths.ts` | 4: src2 tests2 |
| `brain/config-template.ts` | `core/install` | `core/installation/config-template.ts` | 39: src3 tests36 |
| `brain/dedup-hash.ts` | `core/paths` | `core/vault/dedup-hash.ts` | 27: src11 tests16 |
| `brain/derived-artifact.ts` | `core/store-engine` | `core/store/derived-artifact.ts` | 3: src2 tests1 |
| `brain/export-transcripts.ts` | `core/brain/sessions` | `core/brain/session-memory/export-transcripts.ts` | 3: src1 tests2 |
| `brain/freeze-marker.ts` | `core/store-engine` | `core/store/freeze-marker.ts` | 66: src17 tests49 |
| `brain/gitignore-guard.ts` | `core/install` | `core/installation/gitignore-guard.ts` | 4: src2 tests2 |
| `brain/host-memory-promotions.ts` | `core/brain/sessions` | `core/brain/session-memory/host-memory-promotions.ts` | 5: src1 tests4 |
| `brain/host-memory-write.ts` | `core/brain/sessions` | `core/brain/session-memory/host-memory-write.ts` | 10: src2 tests8 |
| `brain/host-path-free.ts` | `core/text` | `core/brain/text/host-path-free.ts` | 2: src2 |
| `brain/idea-lineage.ts` | `core/brain/sessions` | `core/brain/session-memory/idea-lineage.ts` | 3: src2 tests1 |
| `brain/idempotency-ledger.ts` | `core/store-engine` | `core/store/idempotency-ledger.ts` | 24: src14 tests10 |
| `brain/idempotency-reach.ts` | `core/store-engine` | `core/store/idempotency-reach.ts` | 1: src1 |
| `brain/import-census.ts` | `core/brain/sessions` | `core/brain/session-memory/import-census.ts` | 6: src4 tests2 |
| `brain/import-claude-memory.ts` | `core/brain/sessions` | `core/brain/session-memory/import-claude-memory.ts` | 9: src1 tests8 |
| `brain/intent-review.ts` | `core/rules` | stays | 11: src6 tests5 |
| `brain/ledger-shards.ts` | `core/store-engine` | `core/store/ledger-shards.ts` | 63: src48 tests15 |
| `brain/log-append-io.ts` | `core/store-engine` | `core/store/log-append-io.ts` | 2: src1 tests1 |
| `brain/log-events-at-reach.ts` | `core/store-engine` | `core/store/log-events-at-reach.ts` | 18: src18 |
| `brain/log-jsonl.ts` | `core/store-engine` | `core/store/log-jsonl.ts` | 46: src15 hooks1 tests30 |
| `brain/log.ts` | `core/store-engine` | `core/store/log.ts` | 200: src78 hooks2 tests120 |
| `brain/manifest.ts` | `core/brain/notes` | stays | 28: src11 tests17 |
| `brain/near-duplicate.ts` | `core/text` | `core/brain/text/near-duplicate.ts` | 16: src10 tests6 |
| `brain/no-vault.ts` | `core/store-engine` | `core/store/no-vault.ts` | 25: src24 tests1 |
| `brain/pack-stamp.ts` | `core/paths` | `core/vault/pack-stamp.ts` | 5: src3 tests2 |
| `brain/parse-error.ts` | `core/text` | `core/brain/text/parse-error.ts` | 6: src4 tests2 |
| `brain/path-constants.ts` | `core/paths` | `core/vault/path-constants.ts` | 159: src126 hooks4 tests29 |
| `brain/paths.ts` | `core/store-engine` | `core/store/brain-paths.ts` | 585: src216 hooks1 tests367 scripts1 |
| `brain/payload-json.ts` | `core/text` | `core/brain/text/payload-json.ts` | 6: src4 tests2 |
| `brain/payload-registry.ts` | `core/store-engine` | `core/store/payload-registry.ts` | 9: src4 tests5 |
| `brain/present-time.ts` | `core/paths` | `core/vault/present-time.ts` | 3: src2 tests1 |
| `brain/project-identity.ts` | `core/paths` | `core/vault/project-identity.ts` | 9: src4 hooks3 tests2 |
| `brain/recent-turns.ts` | `core/brain/sessions` | `core/brain/session-memory/recent-turns.ts` | 1: tests1 |
| `brain/recompile.ts` | `core/brain/sessions` | `core/brain/session-memory/recompile.ts` | 9: src4 tests5 |
| `brain/record-name.ts` | `core/store-engine` | `core/store/record-name.ts` | 4: src2 tests2 |
| `brain/record-origin.ts` | `core/store-engine` | `core/store/record-origin.ts` | 16: src13 tests3 |
| `brain/regions.ts` | `core/text` | `core/brain/text/regions.ts` | 4: src2 tests2 |
| `brain/runtime-notices.ts` | `core/install` | `core/installation/runtime-notices.ts` | 18: src2 hooks2 tests14 |
| `brain/scope-identity.ts` | `core/paths` | `core/vault/scope-identity.ts` | 8: src4 hooks2 tests2 |
| `brain/sdk.ts` | `core/serving` | stays | 3: tests3 |
| `brain/session-checkpoint.ts` | `core/brain/sessions` | `core/brain/session-memory/session-checkpoint.ts` | 4: src1 tests3 |
| `brain/session-lifecycle.ts` | `core/brain/sessions` | `core/brain/session-memory/session-lifecycle.ts` | 23: src1 hooks1 tests21 |
| `brain/session-recall.ts` | `core/brain/sessions` | `core/brain/session-memory/session-recall.ts` | 34: src8 tests26 |
| `brain/session-summary.ts` | `core/brain/sessions` | `core/brain/session-memory/session-summary.ts` | 11: src3 tests8 |
| `brain/sync-lockfile.ts` | `core/store-engine` | `core/store/sync-lockfile.ts` | 70: src33 hooks2 tests35 |
| `brain/tag-syntax.ts` | `core/text` | `core/brain/text/tag-syntax.ts` | 8: src4 tests4 |
| `brain/temporal-extract.ts` | `core/paths` | `core/vault/temporal-extract.ts` | 4: src2 tests2 |
| `brain/thread-topics.ts` | `core/brain/sessions` | `core/brain/session-memory/thread-topics.ts` | 2: src1 tests1 |
| `brain/tool-outcome.ts` | `core/brain/sessions` | `core/brain/session-memory/tool-outcome.ts` | 2: src1 hooks1 |
| `brain/types.ts` | `core/paths` | `core/vault/brain-types.ts` | 491: src279 hooks3 tests209 |
| `brain/undated-quantity.ts` | `core/text` | `core/brain/text/undated-quantity.ts` | 2: src1 tests1 |
| `brain/vault-identity.ts` | `core/store-engine` | `core/store/vault-identity.ts` | 205: src119 tests86 |
| `brain/vault-instruction-file.ts` | `core/runtime` | `core/config/vault-instruction-file.ts` | 2: src1 tests1 |
| `brain/vault-seed.ts` | `core/store-engine` | `core/store/vault-seed.ts` | 4: src3 tests1 |
| `brain/wikilink.ts` | `core/text` | `core/brain/text/wikilink.ts` | 97: src90 tests7 |
| `brain/yaml-parse.ts` | `core/text` | `core/brain/text/yaml-parse.ts` | 27: src8 tests19 |
| `config.ts` | `core/runtime` | `core/config/config.ts` | 1183: src320 hooks24 tests836 scripts3 |
| `diff.ts` | `core/text` | `core/brain/text/diff.ts` | 7: src6 tests1 |
| `doctor.ts` | `core/install` | `core/installation/doctor.ts` | 9: src4 tests5 |
| `fs-atomic.ts` | `core/fs` | `core/files/fs-atomic.ts` | 563: src187 hooks5 tests370 scripts1 |
| `fs-lock.ts` | `core/fs` | `core/files/fs-lock.ts` | 22: src20 tests2 |
| `fs-utils.ts` | `core/fs` | `core/files/fs-utils.ts` | 11: src10 tests1 |
| `lock-wait-allowance.ts` | `core/fs` | `core/files/lock-wait-allowance.ts` | 7: src4 hooks1 tests2 |
| `markdown-fence.ts` | `core/text` | `core/brain/text/markdown-fence.ts` | 3: src3 |
| `math.ts` | `core/text` | `core/brain/text/math.ts` | 9: src8 tests1 |
| `migration-gate.ts` | `core/store-engine` | `core/store/migration-gate.ts` | 91: src41 hooks1 tests49 |
| `origin-channel.ts` | `core/paths` | `core/vault/origin-channel.ts` | 49: src21 tests28 |
| `path-safety.ts` | `core/fs` | `core/files/path-safety.ts` | 128: src115 hooks1 tests12 |
| `record-path.ts` | `core/paths` | `core/vault/record-path.ts` | 6: src5 tests1 |
| `redactor.ts` | `core/egress` | `core/egress/redactor.ts` | 98: src55 tests43 |
| `scope-key.ts` | `core/paths` | `core/vault/scope-key.ts` | 14: src12 tests2 |
| `shell-quote.ts` | `core/text` | `core/brain/text/shell-quote.ts` | 8: src5 tests3 |
| `short-name.ts` | `core/paths` | `core/vault/short-name.ts` | 12: src10 tests2 |
| `sqlite-close.ts` | `core/fs` | `core/files/sqlite-close.ts` | 23: src20 tests3 |
| `sqlite-file-set.ts` | `core/fs` | `core/files/sqlite-file-set.ts` | 8: src7 tests1 |
| `strings.ts` | `core/text` | `core/brain/text/strings.ts` | 14: src13 tests1 |
| `types.ts` | `core/paths` | `core/vault/types.ts` | 111: src97 hooks1 tests13 |
| `validate.ts` | `core/paths` | `core/vault/validate.ts` | 23: src16 tests7 |
| `vault-backing.ts` | `core/paths` | `core/vault/vault-backing.ts` | 6: src2 tests4 |
| `vault-presence.ts` | `core/paths` | `core/vault/vault-presence.ts` | 4: src4 |
| `vault-unexaminable.ts` | `core/paths` | `core/vault/vault-unexaminable.ts` | 25: src22 hooks1 tests1 scripts1 |
| `vault.ts` | `core/paths` | `core/vault/vault.ts` | 288: src152 hooks1 tests133 scripts2 |
| `version.ts` | `core/paths` | `core/vault/version.ts` | 33: src20 hooks1 tests12 |
