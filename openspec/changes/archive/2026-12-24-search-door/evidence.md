# Evidence: search-door, part 1

## Catches around a call that takes a port

Each of the 59 catches rethrows `MissingOperationError` before it answers; everything else is absorbed as the second column says. The third column names the proof:

- `pair`: `tests/contract/search-refusals.test.ts` raises a missing operation and an ordinary failure behind the catch; for the trigger scan and the rerank fit `tests/core/brain/trigger-scan.test.ts` and `tests/core/search/rerank-fit-check.test.ts` do.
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
| `src/core/brain/temporal/operator-snapshot.ts`, the index | the index reads as absent | pair |
| `src/core/brain/temporal/operator-snapshot.ts`, the doctor pass | the snapshot names the failed probe | pair |
| `src/core/commitments/triggers/scan.ts`, the semantic health | the scan goes on without that source | pair |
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
| `src/core/rules/trust/operator-summary.ts`, `safeDoctor` | a summary without doctor findings | pair |
| `src/core/search/gaps/gap-loop.ts`, `autoCloseRecalledGaps` | the gap task stays open | pair |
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
| `src/core/search/pipeline/store-open.ts`, the last open | a `SearchError` with both messages | pair |
| `src/core/search/post-write-refresh.ts`, `readIndexEvidence` | an unreadable index | refusal and absorbed |
| `src/core/search/post-write-refresh.ts`, `claimPostWriteRefresh` | `not_claimed` with the message | pair |
| `src/core/search/rerank-fit-check.ts`, a sampled query | the query gives no signal | pair |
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

# Evidence: search-door, part 2

## Recorded shipped edges

The 38 edges of 20 files, equal to `RECORDED` of `tests/contract/search-door.test.ts`.

| File | Function that reads the inside | Inner files | Why it stays |
| --- | --- | --- | --- |
| `src/mcp/search-tools.ts` | the tool table, when it is built | `search-options-descriptor.ts` | The schema of the tool is a value of the table; the file loads 129 files, too many for the door |
| `hooks/gap-agenda.ts` | the entry, through `renderGapAgenda` | `gaps/gap-loop.ts` | The entry has no slack for the door and the opener |
| `src/core/snapshots/snapshot.ts` | the synchronous snapshot, restore and prune functions | `paths.ts`, `store-family.ts`, `store/lifecycle.ts`, `store/writer-lock.ts` | On the start path of hook entries that part 1 does not relieve |
| `src/core/store-migration/dry-run.ts` | `planMigrationDryRun` | `brain-store/constants.ts`, `index-estimate.ts` | Synchronous, on the same start path |
| `src/core/store-migration/legacy-claims.ts`, `legacy-scan.ts` | the synchronous scan of the legacy files | `store-family.ts` | As above |
| `src/core/store-migration/migration-records.ts` | `migratedMark` | `brain-store/record-text.ts` | As above |
| `src/core/store-migration/state-migrate.ts` | the plans and applications of a migration and a rollback | `store/writer-lock.ts` | As above |
| `src/core/store-migration/surface-map.ts` | the surface table | `freshen.ts` | As above |
| `src/core/brain/temporal/render/activity-line.ts`, `src/core/dream/freshness-trend.ts` | a forwarding statement each | `activity-line.ts`, `freshness-trend.ts` | They end with the declaration of their unit |
| `src/core/brain/doctor/chunk-holds-check.ts` | `makeChunkHoldsCheck` | `embedding-spend.ts`, `search-config.ts`, `store/chunks.ts`, `store/state.ts` | A check of the doctor returns synchronously; the doctor is not declared |
| `src/core/brain/doctor/embeddings-health-check.ts` | `makeEmbeddingsHealthCheck` | `embedding-spend.ts`, `indexer.ts`, `search-config.ts`, `store/counts.ts`, `store/state.ts`, `store/vectors.ts` | As above |
| `src/core/brain/doctor/embedding-sunset-check.ts` | `makeEmbeddingSunsetCheck` | `embeddings/signature.ts`, `embeddings/sunset.ts`, `search-config.ts` | As above |
| `src/core/brain/doctor/rerank-health-check.ts` | `makeRerankHealthCheck` | `embeddings/http-util.ts`, `embeddings/sunset.ts`, `rerank/registry.ts`, `rerank/sunset.ts`, `search-config.ts` | As above |
| `src/core/brain/doctor/recall-channel-coverage.ts`, `store-integrity.ts` | their checks | `recall-telemetry.ts`, `freshen.ts` | As above |
| `src/core/brain/doctor/health/concept-gap.ts` | the detection of concept gaps | `entities.ts` | As above |
| `src/core/upkeep/watchdog.ts`, `src/core/upkeep/storage/usage.ts` | `runBrainWatchdog`, `measureStorageUsage` | `paths.ts` | Synchronous reports of a unit that is not declared |

## Loads of part 2

The figures stand in Decision 7 of the design and in the pins of the route tests. The file sets of the traced points were compared with those of part 1; no point but `search vector-backfill` loads more files. The files that arrive are the door, the opener and `vocabulary.ts`; `belief-semantic-load.ts` at seven commands (the summary, the doctor in its three forms, the health report, the status and the trigger scan) and, past the point the routes trace, at `brain attest sign`, `brain attest verify` and the live explorer; and `self-heal.ts`, `index-repair.ts` and `entity-refresh.ts` at `brain status`, whose total falls from 1043 to 1038. Among the hook entries only the first three arrive. Every pin of the route tests of rules, claims, notes, link graph and portability and of the hook entries equals its measured figure; none is raised and no base column changed.

One search command loads more files than in part 1 and fewer than on the base: `search vector-backfill`, with 669, 478 and 480. `search watch` runs until it is stopped and has no traced figure.

## Results of part 2

The complete outcome of every dataset query of both committed recall corpora, each asked with the default options, with the keyword lane alone and with evidence and explanation, was captured on the base, in part 1 and in part 2, each in a fresh process with one fixed instant for the searches. The three captures are byte-identical. A score multiplied by 1.0002 fails `tests/core/search/score-stability.test.ts`; one multiplied by one plus a trillionth passes that test and changes the capture.

## Disabled behaviour

Each run disabled one behaviour in a disposable copy of the tree and ran `bun test` on the named file, which passes on the untouched copy. Every failure below is a failed assertion or an error raised by the removed behaviour, none a missing import.

| Behaviour removed | Test that fails |
| --- | --- |
| Noise of a billionth is added to each score; the final window is shuffled | promise 1 |
| The link pass runs on every run; a changed note counts as unchanged | promise 2 |
| Both visibility filters admit every page | promise 3 |
| The degradation warning is never given; the choice of the keyword lane is ignored | promise 4 |
| Every writer takes a lock name of its own; all indexes share one lock name | promises 5 and 6 |
| One count of the notes behind the index, one key of the build starts, or one weights file for every vault | promise 6 |
| A value of `negative-recall.ts` is exported by the door | the inventory of the door test and the closure of the load test |
| `search-config.ts` forwards `search` | the case of the resolver file in the door test |
| The group `config` imports `search.ts` too | the group case of the load test |
| `open.ts` imports `search.ts` statically | the closure case and the opener case of the load test |
| A test imports `brain-store/constants.ts` without an entry | the boundaries gate, rule D1 |

The guards added after the review were run one at a time, each with `bun test <file>`. The untouched copy passes all four files together: 51 pass, 0 fail.

| Behaviour removed | File | Assertion that fails |
| --- | --- | --- |
| `measureVault` checks no member before the copy | `tests/contract/search-operations-required.test.ts` | the link measurement case expects a `MissingOperationError`, nothing is raised |
| `measureVault` checks only the members every setting needs | the same | the same assertion, for the first member a secret reference asks for |
| `measureVault` leaves out the members of the decision model | the same | the same assertion, for the first member of the decision model |
| A missing operation in a sampled query of the rerank fit is no signal | `tests/core/search/rerank-fit-check.test.ts` | the refusal case expects the raised error, an inapplicable verdict is returned |
| The refusal does not wait for the other queries | the same | the settling case expects no answer yet, `answered` is true |
| A missing operation in the doctor pass of the trigger scan is a skipped source | `tests/core/brain/trigger-scan.test.ts` | the scan is expected to throw, it does not |
| A context pack loads its last groups after the demand log is written | `tests/cli/search-load-failure.test.ts` | the demand log is expected to be empty, it holds a record |
| `status` loads its store groups outside the guard | the same | the exit code is expected to be 0, it is 1 |
| `search query` loads its renderer after the refresh | the same | the group `index` is expected not to be asked for, it is |

Promise 6 fills the state list of the contract page: the build starts of two vaults are in flight together, both stores are caught up, a writer of one index is open while the other is indexed, feedback is folded for one vault, and an old index is counted for each. Two values are not filled there. `servedBuilds` is keyed by the open index itself, and `busySwitchWarned` only limits a repeated warning, so neither can carry a result from one vault to another.

## Loads that fail

A group that cannot be loaded is a new failure at the point of use, so no holder may stand open while a group is awaited. All 189 calls of the opener in `src` and `hooks` were read for one that waits outside a `try` after an interrupt handle, a process ceiling, a lock, a claim, a store, a server or a timer was taken. Eight did: `search index`, `search reindex`, `search vector-backfill` and the hook entries `active-inject`, `gap-promote`, `nav-inject`, `neighbour-updates` and `recall-inject`. The commands load before the handle exists or inside its `try`, where a self-heal run records the failure. The hooks load inside their `try`, after the switch and the payload are judged, and `recall-inject` arms its ceiling before any load. Two more places held a claim or a ceiling in another form: a background refresh loads the indexer inside its recording, so its claim goes, and `session-capture` cancels its ceiling also when the fallback drain fails. If the group with the claim's own operations cannot be loaded, the claim stays until its age limit.

`tests/hooks/search-load-failure.test.ts`, `tests/cli/search-load-failure.test.ts` and a case of `tests/cli/search-index-freshen.test.ts` run the real entries with a door that refuses named groups. A hook that is switched off asks for no group.

## Calls of functions that became asynchronous

Part 2 made eleven named functions of the shipped code asynchronous beside the opener: `benchHost`, `buildReaderAnticipatoryContext`, `readAnticipatoryContext`, `refreshAnticipatoryCache`, `drainAnticipatoryQueue`, `drainPass`, `processRequest`, `resolveTimeBounds`, `readPreference`, `readRuleTopic` and `readResource`. A script over the type checker read every expression of a promise type in `src`, `hooks`, `scripts`, `tests` and `plugins`: 6017 files, 619829 calls and 29316 expressions of a promise type. It reports a promise that is a statement of its own, a condition, an operand, a template part, a spread, the subject of a member access, an argument of an untyped parameter or a variable nobody reads, and an asynchronous function handed over where the result is ignored. The tree has the same 337 places as part 1, none added; those in the shipped code are entry points with their own `catch`, settled promises kept in a set, and streams. Eight awaits removed in a disposable copy were caught at every place: seven by the script, and one, an argument of a typed parameter, by the type check, which covers that form. A value of type `any` is outside what the script can see; no plain script file names one of the functions.

## State that holds no vault

`ceilings` of `embeddings/provider-semaphore.ts` is keyed by the endpoint of a provider. `expectedObjects` of `schema.ts` holds the objects of the reference schema. `queryGate` of `benchmark.ts` limits the queries of a measurement that run at once. `jiebaCut` and `tinySegment` of `dense-script-tokenizer.ts` hold a loaded tokenizer. `savepoints` of `store/atomic.ts` is a counter for names. `exitHookInstalled` of `store-exit.ts` and of `store/writer-lock.ts`, `shortWindowWarned` and `roundingFilesystemWarned` are flags of the process.

## Boundaries of part 2

`bun run boundaries:check` against the branch of part 1 passes. `module.json` lists 13 modules and 87 exceptions, equal to the lines the measurement prints. The opener recogniser knows `openSearch`, and the two censuses that use it keep their populations.
