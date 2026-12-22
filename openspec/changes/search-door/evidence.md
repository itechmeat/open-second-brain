# Evidence: search-door, part 1

## Catches around a call that takes a port

Each of the 55 catches rethrows `MissingOperationError` before it answers; everything else is absorbed as the second column says. The third column names the proof:

- `pair`: `tests/contract/search-refusals.test.ts` raises a missing operation and an ordinary failure behind the catch.
- `refusal`: `tests/contract/search-operations-required.test.ts` leaves a member out and requires the refusal; `refusal and absorbed` holds the absorbed failure there too.
- `list`: the place cannot be made to fail from outside without a production seam, because it composes its operations itself or the failing open has no parameter. The number of rethrowing catches per file is pinned in `tests/contract/search-refusals.test.ts`, and the composers are held complete by `tests/contract/search-config-composers.test.ts`.

Each rethrow was removed in turn in a scratch copy. The behaviour cases fail for every place marked `pair` or `refusal`; the pinned list fails for the rest.

| Place | Answer for any other failure | Proof |
| --- | --- | --- |
| `hooks/hygiene-digest.ts`, `computeDigest` | the dangling count is unmeasured, the findings still show | list |
| `hooks/nav-inject.ts`, `main` | an empty block, nothing is injected | list |
| `src/cli/dispatch.ts`, `cmdStatus` | the store block holds an error text | list |
| `src/cli/search/helpers.ts`, `resolveParkedTarget` | the plain target is unknown | list |
| `src/cli/search/verbs/query.ts`, `cmdSearchQuery` | one line that the refresh failed, the search still runs | list |
| `src/cli/search/verbs/watch.ts`, the indexing step | one line per failed step, the watcher goes on | list |
| `src/core/brain/doctor/chunk-holds-check.ts` | no finding, the embeddings check reports the configuration | pair |
| `src/core/brain/doctor/embedding-sunset-check.ts` | one uncertain entry | pair |
| `src/core/brain/doctor/embeddings-health-check.ts` | one uncertain entry | pair |
| `src/core/brain/doctor/rerank-health-check.ts` | no warning and no error | pair |
| `src/core/brain/doctor/run.ts`, `runDoctorPass` | a fail-soft check that throws reports nothing | pair |
| `src/core/brain/doctor/run.ts`, `runArchivedTreePass` | as above | list |
| `src/core/brain/doctor/store-side-pass.ts`, `runStoreSideDoctor` | as above | pair |
| `src/core/brain/runtime-notices.ts`, the search block | the notices without those of search | pair |
| `src/core/brain/session-lifecycle.ts`, the focus of a finished session | the capture goes on, the focus stays | pair |
| `src/core/brain/session-lifecycle.ts`, the anticipatory cache | the capture goes on without a refresh | pair |
| `src/core/brain/surprisal.ts`, `scoreSignalNovelty` | no novelty for any signal | pair |
| `src/core/brain/temporal/operator-snapshot.ts` | the index reads as absent | pair |
| `src/core/delivery/anticipatory-cache.ts`, `refreshAnticipatoryCache` | `refreshed: false` | pair |
| `src/core/delivery/store-status.ts`, `indexBlock` | the index block holds an error text | refusal |
| `src/core/install/doctor-readiness.ts`, `probeEmbeddingProvider` | a failed probe with the message | pair |
| `src/core/install/ownership-measure.ts`, `measureDataOwnership` | the index row is not measured | pair |
| `src/core/maintenance/ensure-current.ts`, the index step | one `search-reindex` error in the result | pair |
| `src/core/search/brain-store/catch-up.ts`, `catchUpBrainStore` | `skipped: "failed"` with the message | pair |
| `src/core/search/cross-vault.ts`, the session focus | no focus | pair |
| `src/core/search/cross-vault.ts`, the loop over origins | a warning that names the origin | pair |
| `src/core/search/dangling-targets.ts`, the configuration | an unreadable index | pair |
| `src/core/search/dangling-targets.ts`, the open | an unreadable index | list |
| `src/core/search/dangling-targets.ts`, the reads | an unreadable index | pair |
| `src/core/search/embeddings/configured-provider.ts` | no provider | pair |
| `src/core/search/gaps/gap-recall.ts`, `coverageOverAdmitted` | no coverage value | list |
| `src/core/search/indexer.ts`, `stagingSignatureMatches` | the staging file is built anew | list |
| `src/core/search/indexer.ts`, the open of `indexBehindCount` | an unmeasured count | pair |
| `src/core/search/indexer.ts`, the walk of `indexBehindCount` | an unmeasured count | pair |
| `src/core/search/link-ratchet.ts`, `measureFromIndex` | a measurement that names the unreadable index | pair |
| `src/core/search/link-ratchet.ts`, `measureVault` | as above | pair |
| `src/core/search/pipeline/outcome.ts`, `probeRetrievalCorpus` | an unknown coverage | pair |
| `src/core/search/pipeline/store-open.ts`, `backgroundBuildTarget` | the build stays in the search | pair |
| `src/core/search/pipeline/store-open.ts`, `openStagingIndex` | no staging index, the claim is released first | list |
| `src/core/search/pipeline/store-open.ts`, the upgrade in place | the message is kept and a rebuild may follow | list |
| `src/core/search/pipeline/store-open.ts`, the rebuild | the message is kept for the last open | list |
| `src/core/search/pipeline/store-open.ts`, the last open | a `SearchError` with both messages | list |
| `src/core/search/post-write-refresh.ts`, `readIndexEvidence` | an unreadable index | refusal and absorbed |
| `src/core/search/post-write-refresh.ts`, `claimPostWriteRefresh` | `not_claimed` with the message | pair |
| `src/core/search/search-config.ts`, the expansion of a registered provider | a provider that is not registered; the custody refusals leave by name as before | pair |
| `src/core/search/search.ts`, `measureIndexBehind` | an unmeasured count | pair |
| `src/core/search/self-heal.ts`, `healIndex` | a rebuild after a failed upgrade | list |
| `src/core/upkeep/hygiene/detectors/dedup.ts` | the lexical method | pair |
| `src/core/upkeep/hygiene/detectors/document-dedup.ts` | the lexical method | pair |
| `src/mcp/brain/hygiene-tools.ts`, `linkIntegrityView` | `measured: false` with a reason | list |
| `src/mcp/brain/notes-write-tools.ts`, `widenNearDuplicates` | a widening that is not available | list |
| `src/mcp/brain/pack-context-tools.ts`, the session focus | no focus | list |
| `src/mcp/brain/review-tools.ts`, `toolBrainReviewCandidates` | the report without novelty | list |
| `src/mcp/decision-answerable.ts`, `decisionAnswerableFor` | the mode reads as off | list |
| `src/mcp/search-tools.ts`, `buildSearchStatusBlock` | `exists: false` with an error text | list |

A catch that ends a command with an error line and a failing exit code, returns an error to a tool client, or rethrows what it does not know needs no rethrow: the refusal is visible there. These are the outer catches of the command verbs and of the tool handlers.

## Loads

The traces cover the hook entries and the routes of commands and tools, each with the default settings, with the decision rerank, with a secret reference and with both. No point rises above its base. The only files that arrive are those of the sets R, C, G, D and K of Decision 7 and the composer file `src/mcp/rule-claims-operations.ts` at tools that did not load it. The figures stand in Decision 7. The pins of the route tests of rules, claims, notes, link graph and portability and those of the hook entries are lowered to the measured figures; none is raised.

## Results

The capture of the ordered results is byte-identical to the base. The two controls behave as specified: a score multiplied by 1.0002 fails `tests/core/search/score-stability.test.ts`, and one multiplied by one plus a trillionth passes that test and changes the capture.

## Boundaries

`bun run boundaries:measure -- --module core/search` prints no `inner`, `shim`, `host` or `later` line. The baseline only loses entries; the C2 count of `search-config.ts` falls from 2 to 1, because the resolver and `searchConfigNeeds` read the environment through one function.
