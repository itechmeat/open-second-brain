# The 89 flat files that stay

These files lie directly in `src/core` or `src/core/brain` after `settled-file-move`. Whether 86 of them move beside their modules is the open question of `feeder-file-move`. Such a move changes nothing for the callers: a file beside a module is still no door.

The figures are distinct importing files on the tree of this proposal, by the file the import names. 60 files have a caller, 29 have none. The lists of the gate count a name for the file that declares it, so a list can differ from this table by a file that is reached through another one. The recorded lists differ in one: `brain/freeze-marker.ts` is on none, because the callers take only `VaultFrozenError`, which it forwards from `store/freeze-gate.ts`. The lists also hold 37 flat files that are not in this table: `settled-file-move` moves 33 of them, and `agent-identity.ts`, `brain/claude-memory-plan.ts`, `brain/session-scope.ts` and `derived-store-guard.ts` are named in neither place.

## What ends the exception

| Key | Condition of the move into the module |
| --- | --- |
| A | The row is declared. Its door has to offer the names without making a load point gain a file. The file moves into the module on that day, once |
| B | An open change of the host group declares the row or part of it. After that, as under A |
| C | The row has no declaration and no change. It needs a declaration first, then as under A |

A star marks a file without a caller. It gets no line in a list, and D7 refuses the first import. It stays for the product code below the callers, and its move waits for the same condition.

`brain/intent-review.ts`, `brain/manifest.ts` and `brain/sdk.ts` have no place beside their module either. They wait for the door of their row alone.

| File under `src/core/` | Owner | cli | mcp | openclaw | hooks | Ends by |
| --- | --- | --- | --- | --- | --- | --- |
| `brain/artifact-ref-resolve.ts` | `core/store-engine` | 0 | 1 | 0 | 0 | A |
| `brain/artifact-ref-view.ts` | `core/store-engine` | 1 | 14 | 0 | 0 | A |
| `brain/audit-dirs.ts` | `core/paths` | 0 | 0 | 0 | 0 | A * |
| `brain/checkpoint-store.ts` | `core/store-engine` | 0 | 1 | 0 | 0 | A |
| `brain/claude-memory-manifest.ts` | `core/brain/sessions` | 0 | 0 | 0 | 0 | A * |
| `brain/claude-memory-parser.ts` | `core/brain/sessions` | 0 | 0 | 0 | 0 | A * |
| `brain/claude-memory-paths.ts` | `core/brain/sessions` | 0 | 0 | 0 | 0 | A * |
| `brain/config-template.ts` | `core/install` | 0 | 0 | 0 | 0 | B * |
| `brain/dedup-hash.ts` | `core/paths` | 2 | 1 | 0 | 0 | A |
| `brain/derived-artifact.ts` | `core/store-engine` | 0 | 0 | 0 | 0 | A * |
| `brain/export-transcripts.ts` | `core/brain/sessions` | 1 | 0 | 0 | 0 | A |
| `brain/freeze-marker.ts` | `core/store-engine` | 2 | 3 | 0 | 0 | A |
| `brain/gitignore-guard.ts` | `core/install` | 0 | 0 | 0 | 0 | B * |
| `brain/host-memory-promotions.ts` | `core/brain/sessions` | 1 | 0 | 0 | 0 | A |
| `brain/host-memory-write.ts` | `core/brain/sessions` | 0 | 2 | 0 | 0 | A |
| `brain/host-path-free.ts` | `core/text` | 0 | 0 | 0 | 0 | A * |
| `brain/idea-lineage.ts` | `core/brain/sessions` | 1 | 1 | 0 | 0 | A |
| `brain/idempotency-ledger.ts` | `core/store-engine` | 0 | 3 | 0 | 0 | A |
| `brain/idempotency-reach.ts` | `core/store-engine` | 0 | 0 | 0 | 0 | A * |
| `brain/import-census.ts` | `core/brain/sessions` | 2 | 1 | 0 | 0 | A |
| `brain/import-claude-memory.ts` | `core/brain/sessions` | 1 | 0 | 0 | 0 | A |
| `brain/intent-review.ts` | `core/rules` | 1 | 1 | 0 | 0 | A |
| `brain/ledger-shards.ts` | `core/store-engine` | 0 | 0 | 0 | 0 | A * |
| `brain/log-append-io.ts` | `core/store-engine` | 0 | 0 | 0 | 0 | A * |
| `brain/log-events-at-reach.ts` | `core/store-engine` | 0 | 6 | 0 | 0 | A |
| `brain/log-jsonl.ts` | `core/store-engine` | 0 | 1 | 0 | 1 | A |
| `brain/log.ts` | `core/store-engine` | 10 | 4 | 0 | 2 | A |
| `brain/manifest.ts` | `core/brain/notes` | 4 | 0 | 0 | 0 | A |
| `brain/near-duplicate.ts` | `core/text` | 2 | 1 | 0 | 0 | A |
| `brain/no-vault.ts` | `core/store-engine` | 0 | 0 | 0 | 0 | A * |
| `brain/pack-stamp.ts` | `core/paths` | 0 | 0 | 0 | 0 | A * |
| `brain/parse-error.ts` | `core/text` | 0 | 1 | 0 | 0 | A |
| `brain/path-constants.ts` | `core/paths` | 3 | 6 | 0 | 4 | A |
| `brain/paths.ts` | `core/store-engine` | 7 | 6 | 0 | 1 | A |
| `brain/payload-json.ts` | `core/text` | 4 | 0 | 0 | 0 | A |
| `brain/payload-registry.ts` | `core/store-engine` | 1 | 1 | 0 | 0 | A |
| `brain/present-time.ts` | `core/paths` | 1 | 1 | 0 | 0 | A |
| `brain/project-identity.ts` | `core/paths` | 0 | 1 | 0 | 3 | A |
| `brain/recent-turns.ts` | `core/brain/sessions` | 0 | 0 | 0 | 0 | A * |
| `brain/recompile.ts` | `core/brain/sessions` | 1 | 1 | 0 | 0 | A |
| `brain/record-name.ts` | `core/store-engine` | 0 | 0 | 0 | 0 | A * |
| `brain/record-origin.ts` | `core/store-engine` | 3 | 1 | 0 | 0 | A |
| `brain/regions.ts` | `core/text` | 1 | 0 | 0 | 0 | A |
| `brain/runtime-notices.ts` | `core/install` | 1 | 1 | 0 | 2 | B |
| `brain/scope-identity.ts` | `core/paths` | 0 | 2 | 0 | 2 | A |
| `brain/sdk.ts` | `core/serving` | 0 | 0 | 0 | 0 | B * |
| `brain/session-checkpoint.ts` | `core/brain/sessions` | 0 | 1 | 0 | 0 | A |
| `brain/session-lifecycle.ts` | `core/brain/sessions` | 1 | 0 | 0 | 1 | A |
| `brain/session-recall.ts` | `core/brain/sessions` | 2 | 1 | 0 | 0 | A |
| `brain/session-summary.ts` | `core/brain/sessions` | 1 | 1 | 0 | 0 | A |
| `brain/sync-lockfile.ts` | `core/store-engine` | 0 | 0 | 0 | 2 | A |
| `brain/tag-syntax.ts` | `core/text` | 0 | 0 | 0 | 0 | A * |
| `brain/temporal-extract.ts` | `core/paths` | 0 | 0 | 0 | 0 | A * |
| `brain/thread-topics.ts` | `core/brain/sessions` | 0 | 0 | 0 | 0 | A * |
| `brain/tool-outcome.ts` | `core/brain/sessions` | 0 | 0 | 0 | 1 | A |
| `brain/types.ts` | `core/paths` | 14 | 13 | 0 | 3 | A |
| `brain/undated-quantity.ts` | `core/text` | 0 | 0 | 0 | 0 | A * |
| `brain/vault-identity.ts` | `core/store-engine` | 6 | 1 | 0 | 0 | A |
| `brain/vault-instruction-file.ts` | `core/runtime` | 0 | 1 | 0 | 0 | B |
| `brain/vault-seed.ts` | `core/store-engine` | 0 | 0 | 0 | 0 | A * |
| `brain/wikilink.ts` | `core/text` | 8 | 9 | 0 | 0 | A |
| `brain/yaml-parse.ts` | `core/text` | 0 | 0 | 0 | 0 | A * |
| `config.ts` | `core/runtime` | 134 | 73 | 1 | 24 | B |
| `diff.ts` | `core/text` | 3 | 0 | 0 | 0 | A |
| `doctor.ts` | `core/install` | 1 | 1 | 1 | 0 | B |
| `fs-atomic.ts` | `core/fs` | 14 | 1 | 0 | 5 | A |
| `fs-lock.ts` | `core/fs` | 1 | 0 | 0 | 0 | A |
| `fs-utils.ts` | `core/fs` | 2 | 0 | 0 | 0 | A |
| `lock-wait-allowance.ts` | `core/fs` | 0 | 0 | 0 | 1 | A |
| `markdown-fence.ts` | `core/text` | 0 | 0 | 0 | 0 | A * |
| `math.ts` | `core/text` | 0 | 0 | 0 | 0 | A * |
| `migration-gate.ts` | `core/store-engine` | 11 | 6 | 0 | 1 | A |
| `origin-channel.ts` | `core/paths` | 2 | 0 | 0 | 0 | A |
| `path-safety.ts` | `core/fs` | 7 | 8 | 1 | 1 | A |
| `record-path.ts` | `core/paths` | 0 | 0 | 0 | 0 | A * |
| `redactor.ts` | `core/egress` | 1 | 3 | 0 | 0 | C |
| `scope-key.ts` | `core/paths` | 0 | 0 | 0 | 0 | A * |
| `shell-quote.ts` | `core/text` | 1 | 0 | 0 | 0 | A |
| `short-name.ts` | `core/paths` | 1 | 1 | 0 | 0 | A |
| `sqlite-close.ts` | `core/fs` | 2 | 0 | 0 | 0 | A |
| `sqlite-file-set.ts` | `core/fs` | 0 | 0 | 0 | 0 | A * |
| `strings.ts` | `core/text` | 0 | 0 | 0 | 0 | A * |
| `types.ts` | `core/paths` | 6 | 4 | 0 | 1 | A |
| `validate.ts` | `core/paths` | 1 | 1 | 0 | 0 | A |
| `vault-backing.ts` | `core/paths` | 0 | 0 | 0 | 0 | A * |
| `vault-presence.ts` | `core/paths` | 0 | 2 | 1 | 0 | A |
| `vault-unexaminable.ts` | `core/paths` | 2 | 3 | 0 | 1 | A |
| `vault.ts` | `core/paths` | 6 | 6 | 1 | 1 | A |
| `version.ts` | `core/paths` | 7 | 2 | 0 | 1 | A |

## Sums

| | cli | mcp | openclaw | hooks |
| --- | --- | --- | --- | --- |
| Files with a caller | 45 | 44 | 5 | 20 |
| Importing pairs | 284 | 199 | 5 | 58 |

By owner: `core/store-engine` 21, `core/paths` 20, `core/brain/sessions` 17, `core/text` 14, `core/fs` 7, `core/install` 4, `core/runtime` 2, and one each for `core/rules`, `core/brain/notes`, `core/serving` and `core/egress`.
