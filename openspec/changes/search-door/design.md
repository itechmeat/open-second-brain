# Design

## Context

Figures were measured with `bun run boundaries:measure -- --module core/search`, a static closure of value imports, and the resolve tracer of `tests/helpers/route-load-trace.ts`, on the tree that holds the declared notes, link graph and portability modules. A figure marked "projected" comes from replaying a trace without the edges a part removes and with the files it adds; it decides the shape. The measurement of tasks 6 and 7 decides acceptance.

| Fact | Figure |
| --- | --- |
| Files of the unit | 218 |
| Names outside code and tests take (values, types) | 417 (310, 107) |
| Edges to inner files of declared modules | 76: policy 12, secrets 17, claims 15, decision model 9, rules 21, link graph 2 |
| Edges to host files | 7 to `src/core/config.ts`, 1 to `src/core/runtime/platform-dirs.ts` |
| Exceptions the measurement prints | 89 |
| Carried C2 and L1 entries | 9 and 7 |
| Shipped importers: `src/cli`, `src/core`, `src/mcp`, `hooks`, `scripts` | 57, 51, 33, 6, 1 |
| Importers under `tests` | 664 files with 1660 edges |
| `search-config.ts`: files loaded, of them search files | 517, 163 |
| The same file without its re-exports | 311, 65 |
| Eager closure of the doors of policy, secrets and the decision model | 73, 219, 254 |

Two importers are of class `reachable`: `src/core/brain/owner-scope-view.ts` and `src/core/brain/reach-view.ts`, both to `result-filters.ts`.

The neighbours on this base: the rules handle has 20 groups with 305 members, the claims handle 23 with 142, the link graph handle 15 with 46, the portability handle 10 with 44. The policy door is eager with 73 files and its handle has seven groups, nine after this change; the link graph handle has 16 groups with 48 members after it. The two edges of `graph-prepass.ts` and `result-filters.ts` to the link graph are recorded until search takes the snapshot reader from its caller. `searchAcrossVaults` already awaits the group `origins` of portability, which needs nothing more from search.

The measurement prints 13 modules for `allow`: `core/brain/link-graph`, `core/brain/notes`, `core/brain/policy`, `core/brain/portability`, `core/brain/secrets`, `core/claims`, `core/decision-model`, `core/fs`, `core/integrity`, `core/paths`, `core/rules`, `core/store-engine` and `core/text`.

## Decision 1. Two parts, split by kind of work

| Part | Work | Acceptance |
| --- | --- | --- |
| 1 | The light door of the decision model, names from kernel doors, the end of the re-exports, read groups of the neighbours, ports | The measurement prints no `inner`, `shim`, `host` or `later` line; loads, ranking and outputs as Decisions 7 and 10 state |
| 2 | The search door, its consumers, the declaration, contract page and records | The gate accepts the declaration; route pins and promises pass; the change is ready for archive |

Part 1 changes how search gets what it reads, part 2 how others reach search. No further split has a dependency or safety reason: the light decision model door comes first inside part 1 because the ports open it. Neither part leaves a requirement of `openspec/specs/` false: a delta takes effect at archive, which the last task of part 2 performs.

## Decision 2. Names that need no port (part 1)

1. **From the `core/paths` door:** `isTombstoned`, `normalizeChainLink`, `SUPERSEDED_BY_KEY`, `MAX_CHAIN_DEPTH`, `resolveChainTip`, `requireOwnerProtection`, `SecretReferenceError`, `isSecretReferenceValue`, `ConfigReadError`, `discoverConfigAt` and `resolveDefaultConfigPath`. The last two replace `discoverConfig` and `defaultConfigPath`; the platform directories they need are already in the resolver's options and in `ResolvedSearchConfig`. The `processDirsEnv()` default parameters of `brain-store/location.ts` become required, and the callers supply them.
2. **From the `core/text` door:** `fenceUntrustedContent`, `neutralizeSingleLine` and `normalizeSchemaToken`.
3. **Custody refusals by name.** `search-config.ts` recognises `SecretStoreLockedError` and `SecretStoreKeyfileMissingError` by the name of the error, as `isCustodyNamedError` of `src/core/decision-model/config.ts` does.
4. **The missing index code.** `dangling-targets.ts` and `post-write-refresh.ts` call `requireNextStep` with the literal `search-index-missing`, as command files do. A code that drifts still fails when the file loads.
5. **The search trust gate mode.** `SEARCH_TRUST_GATE_MODE`, its variable and setting names, the two legacy names, `isSearchTrustGateMode`, `resolveSearchTrustGateLegacyEnabled` and their types move from `src/core/rules/trust/retrieval-gate.ts` to the existing `src/core/search/trust-gate-mode.ts`. No shipped file outside rules and search reads them. `trustGateAdjuster` and the exported type `ActiveSearchTrustGateMode` of the rules file, which derives from the moved type, use the literal union, so that rules takes no type from search. The group `trust` of the rules handle loses five members and the rules door the type `SearchTrustGateMode`.
6. **Rank verdicts.** `rank-adjust.ts` declares the three small constructors `keepVerdict`, `multiplyVerdict` and `excludeVerdict` it re-exports now, over the type of the rules door. `multiplyVerdict` leaves the rules file, which has no use of it.
7. **Forwards that only tests read.** `RELATIONAL_ARM_REFUSAL_REASON` keeps the tokens the arm raises itself. `entity-alias.ts` stops forwarding `PERSON_NICKNAMES_ARTIFACT_REL`, `PersonNicknameConfigError` and `resolvePersonNicknameMap`, and `link-constraints.ts` stops forwarding `linkConstraintAllows`; the tests take the declaring files.
8. **Rerank metadata fields.** `post-rank.ts` reads `RERANK_QUESTIONS` for its field names only. The rerank adapter hands those names to the metadata reader instead.
9. **Vocabulary of `src/core/audit`.** `RECALL_TELEMETRY_MODES`, `RECALL_TELEMETRY_STATUSES`, `RECALL_CHANNELS`, `SURFACING_TIERS`, `NEGATIVE_RECALL_STATE`, `NEGATIVE_RECALL_UNKNOWN_REASONS` and `PACKING_POLICIES` are declared in `audit/continuity/telemetry-facts.ts`, `audit/gate-telemetry.ts` and `audit/receipts/char-budget.ts`; search forwards them. Every shipped importer outside takes the declaring file, which the forwarding file loads already.

**The end of the re-exports.** `search-config.ts` re-exports 134 names, and 17 of the files it takes them from are loaded for no other reason. The statements are removed. Inside the unit 2 files, in shipped code outside 17 files and under `tests` 42 files import a forwarded name; each takes the declaring file. This is what pays for every opener of part 1.

## Decision 3. Read groups of the neighbours (part 1)

A search must not load the wide groups that hold the members it reads, such as the rules groups `facts`, `signals` and `expiry`: they add files at the hooks. A read group repeats bindings of other groups over a smaller file set, as the group `binding` of the policy handle does.

| Handle | Group | Members | Files |
| --- | --- | --- | --- |
| rules | `retrieval` | `RETRIEVAL_TRUST_EXCLUSION_REASON`, `classifyRetrievalTrust`, `collectTrustGateRefusals`, `trustGateAdjuster`, `RETRIEVAL_TRUST_REFUSAL_LANE`, `buildMemoryTrustAssessment`, `buildRetrievalDecisionTrace` | `trust/retrieval-gate.ts`, `trust/retrieval-receipts.ts` |
| rules | `recordReads` | `memoryFolderPages`, `memoryPageNamed`, `parsePreferenceMeta`, `parseRetiredMeta`, `parseSignalPage`, `listPreferenceFiles`, `buildChainLookup`, `filterExpired`, `isExpired` | `memory-pages.ts`, `preference.ts`, `signal.ts`, `preferences-collect.ts`, `lifecycle/tombstone-read.ts`, `expiration.ts` |
| rules | `pinnedRead` | `parsePinned`, for an index run, which loads no other reader of `recordReads` | `preference.ts` |
| claims | `entityReads` | `listEntities`, `resolvePersonDerivedIndex`, `ENTITY_STATUS_SCOPE`, `entityStatusInScope`, `normalizeEntityName`, `derivePersonNameVariants`, `isPersonCategory`, `personNameComparisonForm` | `entities/registry.ts`, `entities/status-scope.ts`, `entities/canonical.ts`, `entities/person-variants.ts` |
| policy | `settingReads` | `loadIntegrityConfigSafe`, `readBrainSettingsFromStore`, `readSettingsInStore` (the function `brainSettingsFromStore` of `load.ts`, which takes its vault and configuration path; the handle's member of that name is bound to the handle) | `load.ts`, `settings-source.ts` |
| policy | `checkpoint` | `throwIfAborted` | `safeguard.ts`, which the door already loads |
| policy | `scope` | gains `admitToIndex` | `vault-scope/index-admission.ts`, already in the closure of the group |
| link graph | `snapshot` | `getGraphSnapshot`, `degreeForPath` | `graph-index.ts` |

The pack stamp takes `listPreferenceFiles` from `recordReads`. The two hooks that build a stamp, `session-capture` and `active-inject`, load every file of that group already, so the group adds nothing there and needs no split.

The policy handle wraps each member of a group in the check that refuses a closed handle. A composer therefore never closes the handle while a configuration or an operations value that carries its members is in use.

**The decision model door becomes light.** It exported values eagerly on the base. Its closure of 254 files would land at every hook that resolves a search configuration with `search_rerank_kind` set to `decision-model`. It takes the shape of the other light doors: `openDecisionModel`, types, and groups that follow its callers, among them `config` (`resolveDecisionModelConfig`, `decisionThresholdsPathFor`, `decisionModelModeFor`) and `rerank` (what `rerank/decision-model.ts` reads). Six shipped files import its values now and take their groups at their demand points: `src/cli/decision-model.ts`, `src/cli/brain/verbs/extract-signals.ts`, `src/core/claims/label-suggest.ts`, `src/core/claims/tension-verdicts.ts`, `src/core/rules/extract-signals-prefilter.ts` and `src/mcp/brain/extract-tools.ts`. The three files of claims and rules take the members they read as parameters where the reader is synchronous. `extract-signals-prefilter.ts` also calls `decisionTokenImpactSource` while its file loads; `EXTRACT_PREFILTER_TOKEN_SOURCE` becomes the literal `decision_model:extract_prefilter`, and a test holds it equal to the result of that function.

**The secrets door stays eager** and is loaded only where a value needs it. No synchronous forwarder is used: rule L1 admits no new `require` under `src`. Search exports one synchronous predicate, `searchConfigNeeds(configPath)`, beside the resolver. It discovers the configuration the resolver would read, reads the environment through the one function of the file the resolver reads it through, and answers two questions:

- `custody`: some value of that configuration or of the environment is a secret reference, or an embedding provider is configured whose name is not built in. A registered rerank provider names a variable of the environment, so it needs custody only when that value is a reference;
- `decision`: the rerank kind is `decision-model`.

The asynchronous composer awaits the secrets door or the group `config` of the decision model only when the answer is yes. A configuration that cannot be read answers no to both, and the resolver then raises the read error it raises today. The resolver calls the same predicate at its entry, so the composer and the check cannot disagree.

Every one of the 63 calls outside search lies below an asynchronous entry, so no call needs a synchronous load. The calls inside synchronous functions are listed in Decision 4, item 5.

## Decision 4. Ports (part 1)

Every port is a `Pick` over the group types of the owner's door, with `readDeviceId` typed by its function. The check runs first in the function that takes the port.

| Port | Members | Taken by | Passed by |
| --- | --- | --- | --- |
| P1 `SearchConfigOperations` | Always `resolveVaultScope` (policy `resolveVaultScopeAt`) and `readDeviceId`; when `custody` holds also `resolveNamedSecret` and `resolveMergedValue`; when `decision` holds also `resolveDecisionModelConfig`, `decisionThresholdsPathFor` and `decisionModelModeFor` | `resolveSearchConfig` and the resolutions below it, `embeddings/registry.ts`, and `brain-store/catch-up.ts` through the resolved configuration | Every caller of `resolveSearchConfig`, beside `protectToOwner`: 63 calls in 46 shipped files outside search |
| P2 `WalkScope` | `matchScope`, `mayDescend`, `admitToIndex` | `walkVault`, `indexBehindCount`, `measureVault` | `indexVault` from P6; `src/cli/brain/verbs/links.ts` and `deep-synthesis.ts`; `src/cli/search/verbs/status.ts` and `measureIndexBehind` of `search.ts` for `indexBehindCount`; `scripts/link-ratchet.ts` for `measureVault` |
| P3 `RecordReads` | `memoryFolderPages`, `memoryPageNamed`, `parsePreferenceMeta`, `parseRetiredMeta`, `parseSignalPage`, `buildChainLookup`, `filterExpired`, `isExpired` | `queryByPreference`, `queryByRuleTopic` | The query verb of the command line, `query-tools.ts` and the resource record readers of the server |
| P4 `PackStampReads` | `readSettingsInStore`, `readBrainSettingsFromStore`, `loadIntegrityConfigSafe`, `listPreferenceFiles` | `buildPackStamp`, `packStampTokens` | The callers of the context pack and of the anticipatory cache, with P1 |
| P5 `SearchReadOperations` | The rules group `retrieval`; the claims group `entityReads` and `loadSchemaPack`; the link graph group `snapshot` | The synchronous stages: `post-rank.ts`, `relational-arm.ts`, `query-shape.ts`, `query-expansion.ts`, `entity-alias.ts`, `graph-prepass.ts`, `result-filters.ts` | `search`, which composes it for its inner run |
| P6 `IndexRunOperations` | P2, `pathCovers`, `throwIfAborted`, `loadSchemaPack`, `parsePinned` | The passes of `indexer.ts` | `indexVault`, `reindexVault` and `indexRootCoverage`, which compose it for their inner runs |

1. **Why P5 and P6 are composed inside.** `search` and `indexVault` are asynchronous and are the points where the operations run. `probeRetrievalCorpus` of `pipeline/outcome.ts` already opens doors in that way. Passing the values from every caller would change 20 shipped and 648 test calls of `search` and would load the groups before a request is known to be valid. Each public function therefore has two steps. `search` validates the request, composes P5 with one function of `pipeline/request.ts`, and calls the inner function `runSearch(request, opts, operations)`, whose operations parameter is required and checked before the index opens. `indexVault`, `reindexVault` and `indexRootCoverage` call inner functions of the same form. The inner functions are production code on every path; a test that removes a member calls them, and no parameter exists for tests only. The link graph group is loaded only for a request that needs the snapshot.
2. **Operations with one demand point load there.** `Store.open` awaits the policy group `settingReads` only when the semantic lane is on and the stored stamps differ from the running ones; `applyDecisionModelRerank` awaits the group `rerank`; `loadBeliefSemanticRelevance` the claims group `beliefs`; `planRead` the group `snapshot`. `buildRetrievalPlan` is synchronous and takes `loadSchemaPack` from its callers.
3. **Who composes P1.** Three functions build the value: one in `src/cli/helpers.ts` for commands, which every command loads already, one in `src/mcp/rule-claims-operations.ts` for tools, one in `hooks/lib/hook-vault.ts` for hooks. The background reindex child builds it for itself through the first. The direct callers, among them `src/cli/search/helpers.ts`, the query and rerank evaluation verbs, `src/cli/onboarding.ts`, `src/mcp/search-tools.ts`, the doctor verb and `hooks/hygiene-digest.ts`, await a composer and pass its value on; none builds one. Outside those three functions no shipped file writes an object of this type. The prompt hook passes `skipDecisionModelRerank`, so it never loads the group `rerank`.
4. **The resolved configuration carries P1** as it carries `ownerProtection`, `platformDirsEnv` and `resolveSecret` now, so the child check of a background build resolves again without a new parameter. A linked vault is resolved with the configuration file and environment of the request, on which alone both answers depend, so the carried value holds what it needs. When `custody` does not hold, the carried `resolveSecret` raises `MissingOperationError` naming `resolveNamedSecret`; a value that is no reference never reaches it.
5. **Synchronous callers.** Each takes P1 from its caller beside `protectToOwner`; the asynchronous entry composes it.

| Synchronous function | Asynchronous entry that composes |
| --- | --- |
| `doctorDbPath` and the four doctor checks that resolve, through the check context | the doctor, status, summary, health and explorer verbs, the trigger scan, and the health and trigger tools |
| `collectRuntimeNoticesJudged` | `hooks/active-inject.ts` and `hooks/subagent-inject.ts` before they call `assembleActiveContext`, the onboarding verb, and the server for `src/mcp/tools.ts` |
| `indexBlock` of `store-status.ts`, `measureDataOwnership`, `buildOnboardingChecklist`, `searchIndexExists` | the status, install, bootstrap, init and onboarding commands |
| `resolveConfig` and `resolveParkedTarget` of `src/cli/search/helpers.ts` | the search verbs |
| The two semantic duplicate detectors | their callers; `runHygieneScan` runs the lexical ones, which resolve no configuration, so it takes no port, and `hooks/hygiene-digest.ts` composes P1 for its link measurement |
| `packIndexPath` of `pack-stamp.ts`, through `packContext` and `refreshAnticipatoryCache` | the context pack and anticipate commands and tools, `hooks/session-capture.ts`, the session lifecycle |
| `decisionAnswerableFor` | the context pack and recall gate tools |
| The `lint` report of `src/mcp/schema-tools.ts` | the handler itself, whose type already admits a promise |

6. **Which binding a composer passes.** A presence check cannot tell a permissive function from the real one, and visibility and custody depend on both. For each of the three composers a test asserts that `resolveNamedSecret` and `resolveMergedValue` are the bindings of the secrets door. The policy handle wraps its members for each handle, so identity cannot be observed there; for `resolveVaultScope` and P2 the test resolves and walks a vault with an excluded folder and requires the result of the policy door itself. A census in the same test allows the names of P1 and P2 to be taken only from those doors.
7. **A bundle for the write routes.** `noteRefreshOperations(searchOperations)` of `post-write-refresh.ts` replaces the constant the note commands and tools passed, and checks the members it closes over.

## Decision 5. How a missing operation surfaces (part 1)

`requirePolicyOperations` raises a plain `TypeError`. A catch cannot tell it from a `TypeError` that is absorbed today, so letting every `TypeError` through would turn absorbed failures into refusals. The helper therefore raises the subclass `MissingOperationError`, which the paths door exports. Constants are checked by `requireOperationFacts`. The messages do not change.

First rule: check before the `try`. Second rule, where the operation is obtained or checked inside a `try` further up: the first statement of the catch rethrows `MissingOperationError`. Everything else is absorbed as before.

| Place | Answer a missing operation would give today | How it surfaces |
| --- | --- | --- |
| `query-shape.ts` and `retrieval-plan.ts`, `summarySurfaceVocabulary` | An empty vocabulary | P5 is checked in `search`, and `buildRetrievalPlan` checks its member first; the catch keeps an unreadable pack |
| `relational-arm.ts`, `relationalEdgeVocabulary` | The default edge vocabulary | Checked in `search` |
| `query-expansion.ts`, `matchEntities` | No expansion | Checked in `search`, the constant by presence |
| `entity-alias.ts`, the person index | The query without aliases | Checked in `search` |
| `search-config.ts`, the expansion of a registered provider | `null`, reported as a provider that is not registered | P1 is checked at the entry of the resolver; the catch rethrows `MissingOperationError` beside the three custody refusals |
| `configured-provider.ts`, `resolveConfiguredEmbeddingProvider` | `null`, no provider | The catch rethrows |
| `pack-stamp.ts`, `storeSettingsLine` and the token read | The mark of an unreadable source inside a valid stamp | P4 is checked at the entry of `buildPackStamp` and `packStampTokens` |
| `query.ts`, the parsers inside two loops | The page is skipped | P3 is checked before the first folder read |
| `walker.ts`, the folder reads | A folder without files | `walkVault` is a generator today, whose body starts at the first step; it becomes a plain function that checks P2 and returns the generator |
| `indexer.ts`, the schema pack read | A run that records the pack as unreadable | P6 is checked in `indexVault` before the write lock |
| `indexer.ts`, per-file catches | One error line per file | As above |
| `store.ts`, the stamp check | The open fails | The group is checked when it is loaded, and the open raises the refusal |
| `store-open.ts`, `openReadOrSelfHeal` | After a failed repair the last catch wraps any error of the retried open into a `SearchError`; the catches around the upgrade and the rebuild keep only the message | All three rethrow `MissingOperationError` first. The two earlier catches of the open already rethrow what is no `SearchError` |
| `indexer.ts`, `indexBehindCount`, and `search.ts`, `measureIndexBehind` | `null`, an unmeasured index | P2 is checked at the entry, before the store opens; both catches rethrow |
| `link-ratchet.ts`, `measureVault` | A measurement of another reason | P1 and P2 are checked at the entry, before the vault is copied |
| `rerank/decision-model.ts`, the adapter | The order without the rerank | The group is loaded and checked before the `try` |
| `catch-up.ts`, `catchUpBrainStore` | `skipped: "failed"` with a message | `readDeviceId` is checked with P1; the catch rethrows |
| `cross-vault.ts`, the session focus and the loop over origins | No focus; an origin that is not reached | Both catches rethrow; an origin that fails for another reason stays a warning |
| `dangling-targets.ts`, `gap-recall.ts`, `link-ratchet.ts`, `post-write-refresh.ts`, `store-open.ts`, `search.ts` | An unreadable or unmeasured index | Every catch around `resolveSearchConfig`, `Store.open` or a run rethrows |
| `belief-semantic-load.ts` | A disclosed query failure | The group is loaded and checked before the first provider call |
| `registry.ts`, `post-rank.ts`, `provider-consent.ts`, `result-filters.ts` | None: these catches surround no port call after Decision 2 | No change |
| `gap-loop.ts` | A recall that failed: the gap task stays open | The catch around the recall rethrows |

Outside search the same rule holds for the catch around a call that takes a port:

- **Commands, tools and libraries rethrow:** the retrieval plan and corpus probes of the tools, `src/core/delivery/store-status.ts`, `src/core/upkeep/hygiene/detectors/dedup.ts` and `document-dedup.ts`, `src/core/maintenance/ensure-current.ts` and the reindex task, the legacy claim and scan files of the store migration, the dream scan, and the context pack.
- **The doctor** composes P1 once before it runs a check. `chunk-holds-check.ts`, `embeddings-health-check.ts`, `embedding-sunset-check.ts` and `rerank-health-check.ts` rethrow, and so do the three loops that run a check marked fail-soft, so that a finding never stands for a missing operation. `recall-channel-coverage.ts` and `store-integrity.ts` hold no port call.
- **Runtime notices** (`src/core/brain/runtime-notices.ts`) and the session lifecycle check P1 at their entry, before their blocks of best effort. Status and doctor callers show the refusal.
- **Hooks** stay fail-open. `hooks/neighbour-updates.ts` and `hooks/gap-promote.ts` compose and check outside their inner catches. `hooks/recall-inject.ts` loads and composes inside one inner `try`, whose catch records an error decision and ends the hook. `hooks/hygiene-digest.ts` composes P1 in `computeDigest` after its gates and before the scan, outside the catch that leaves the dangling count unmeasured. In the others the outer catch ends the hook as it does for any failure, and where the hook writes a decision record it records an error rather than an empty result. A test composes the operations of each hook and requires every member, so a missing one fails there.

`evidence.md` lists every catch around a port call again, one row per place.

## Decision 6. The door (part 2)

`index.ts` exports `openSearch`, types, and these 12 values, which a table, a schema or a class check reads when its file is loaded:

| File | Values | Read at load by |
| --- | --- | --- |
| `search-error.ts` | `SearchError`, `SEARCH_ERROR_CODES`, `EMBEDDING_QUOTA_MESSAGE` | the error table of the server and the class checks of the commands |
| `vocabulary.ts` (new) | `RETRIEVAL_TRAIL_KEY`, `RETRIEVAL_DEGRADATION`, `RETRIEVAL_DEGRADATION_CODES`, `SEMANTIC_VECTOR_CODE`, `RECALL_INJECT_MAX_NOTES`, `SURFACING_ADMISSION_FLOORS`, `CHANGES_DEFAULT_LIMIT`, `CHANGES_MAX_LIMIT`, `LONGMEMEVAL_SUITE_NAME` | the output schema of the search tool, the vector backfill command, the prompt recall, the changes tool, the bench command |

Neither file has a value import, so the door loads 4 files: itself, `open.ts` and these two. `vocabulary.ts` exists because the files that used to declare its values load up to 329 files; those files import them from it, and no old place re-exports them. It also declares `DEFAULT_HYBRID_DEADLINE_MS` and `INDEX_STALE_SECONDS`, which only files of the module read: with the first of them there, `search-config.ts` no longer loads the pipeline, and `cards.ts` loads `self-heal.ts` where a card is expanded. These two cuts pay for the door at the hooks. `MIGRATED_FIELD` is not among the values: its only reader outside is `src/core/store-migration/migration-records.ts`, which lies on the start path of four hooks that gain nothing from part 1, so that edge stays recorded.

`open.ts` has the method `groups` and 44 groups with 233 members. The traces decide the cut: a group that brought a file its route does not read was split along the files that route reads. Each file with a member that code outside takes belongs to one group:

| Group | Files |
| --- | --- |
| `config` | `search-config.ts` |
| `delivery` | `recall-hint.ts`, `surfacing-key.ts` |
| `recallTelemetry` | `recall-telemetry.ts` |
| `focus` | `session-focus.ts` |
| `packStamp` | `pack-stamp.ts` |
| `lines` | `line-numbering.ts`, `snippet-window.ts` |
| `progress` | `build-progress.ts` |
| `maintenance` | `freshen.ts`, `self-heal.ts`, `index-repair.ts`, `store/writer-lock.ts` |
| `store` | `store.ts` |
| `storeRecords` | `brain-store/location.ts`, `brain-store/constants.ts`, `store/state.ts`, `store/brain-records.ts` |
| `gaps` | `gaps/gap-loop.ts`, `gaps/gap-recall.ts` |
| `ratchet` | `link-ratchet.ts` |
| `embedding` | `embeddings/provider.ts` |
| `search` | `search.ts`, `pipeline/outcome.ts`, `pipeline/request.ts`, `property-pushdown.ts` |
| `options` | `search-options-descriptor.ts` |
| `render` | `evidence-pack.ts`, `explain-envelope.ts`, `enrich.ts`, `serialize.ts`, `index-estimate.ts`, `retrieval-trail.ts`, `types.ts` |
| `records` | `query.ts` |
| `index` | `indexer.ts`, `parked-index.ts` |
| `freshness` | `post-write-refresh.ts` |
| `storeFiles` | `schema.ts`, `store/lifecycle.ts`, `store/embedding-abi.ts`, `store/vectors.ts`, `store/sql.ts`, `brain-store/index-summary.ts`, `brain-store/changes-probe.ts` |
| `telemetry` | `recall-adequacy.ts`, `query-demand.ts`, `reinforce.ts`, `retrieval-plan.ts` |
| `bench` | `benchmark.ts`, `tuning.ts`, `tuning-store.ts`, `rerank-eval-gate.ts`, `rerank-fit-check.ts` |
| `memoryBench` | `bench/fixture.ts`, `bench/guards.ts`, `bench/locomo.ts`, `bench/longmemeval.ts`, `bench/phases.ts`, `bench/replay.ts` |
| `providers` | `embeddings/pricing.ts`, `embeddings/credential-report.ts`, `provider-consent.ts`, `provider-probe.ts`, `embedding-spend.ts`, `near-duplicate-vectors.ts` |
| `links` | `dangling-targets.ts` |
| `activation` | `activation/store.ts` |
| `stamp` | `attestation-index-stamp.ts`, `belief-semantic-load.ts` |
| `text` | `fts.ts`, `fts-match-mode.ts`, `disclosure-mode.ts`, `property-filter.ts`, `trigram-prefilter.ts`, `coverage.ts`, `with-timeout.ts`, `structured-query.ts` |
| `walk` | `walker.ts` |
| `blockedRelations` | `link-constraints.ts` |
| `timeRange` | `time-range.ts` |
| `capability` | `capability-tier.ts` |
| `expansion` | `cards.ts` |
| `fileRecall` | `file-recall.ts` |
| `readPlan` | `graph-prepass.ts` |
| `gates` | `surfacing-gate.ts` |
| `crossVault` | `cross-vault.ts` |
| `watch` | `index-watch.ts`, `watch-runner.ts` |
| `vectorBackfill` | `vector-backfill.ts` |
| `eventTime` | `event-time-status.ts` |
| `setAside` | `parked-set-aside.ts` |
| `eventBackfill` | `event-anchor-backfill.ts` |
| `registries` | `embeddings/registry.ts`, `embeddings/presets.ts`, `rerank/registry.ts` |
| `weights` | `feedback.ts`, `feedback-capture.ts` |

A name that only tests or a recorded importer take is in no group. The door forwards 86 types from their files.

**Consumers.** One form: `const { member } = await (await import("<door>")).openSearch().<group>()` where the operation runs. A synchronous helper takes the members it reads as a parameter typed by a narrow `Pick`. `src/cli/brain/query-render.ts` receives the two queries from its verb. The bench command loads `loadLongMemEvalFixture` when it runs.

## Decision 7. Loads

**The base is one for both parts:** the traces of the merged tree before part 1. All 24 hook rows equal their pin on it. The comparison is of sets, as rule D6 asks: for each traced point the evidence lists the files that leave and the files that arrive. A file may arrive only if this section names it for that point, and the total may not rise at a hook or a route of another module. A pin with slack is lowered to the head figure in the part that changes its entry.

**The files that may arrive.** Each set is named once here and by its letter below.

| Set | Files |
| --- | --- |
| R | `src/core/rules/index.ts`, `src/core/rules/open.ts` |
| C | `src/core/claims/index.ts`, `src/core/claims/open.ts` |
| G | `src/core/brain/link-graph/index.ts`, `src/core/brain/link-graph/open.ts` |
| D, only with the decision rerank | `src/core/decision-model/index.ts`, `src/core/decision-model/open.ts` |
| K, only when `custody` holds | `index.ts`, `store.ts`, `exec.ts`, `bundle.ts`, `sync-exposure.ts`, `device-token-path.ts`, `token-store.ts`, `crypto.ts`, `owner-copy.ts` and `attestation-paths.ts` of `src/core/brain/secrets/`, `src/core/reliability/audit.ts`, `src/core/agent-identity.ts` |
| S, part 2 | `index.ts`, `open.ts` and `vocabulary.ts` of `src/core/search/` |
| T, part 2, commands of the doctor, the health report, the summary, the status, the trigger scan, `brain attest sign`, `brain attest verify` and the live explorer | `belief-semantic-load.ts` of `src/core/search/`, which the group `stamp` loads with the index stamp |
| U, part 2, `brain status` | `self-heal.ts`, `index-repair.ts` and `entity-refresh.ts` of `src/core/search/`, which the group `maintenance` loads with the freshness status |

The reason is the same for each: the point runs an operation of that module, and the door with its opener is the smallest way to it. Files a part creates by itself, such as a port type file without a value, are not loaded.

**Hooks.** Base and part 1 measured. The arrivals of part 1 stand in brackets; D and K arrive only under their condition. The last two columns are the measured figures of part 2, without a condition and with D; the files of S are the only arrivals. The column of K was measured in part 1 and not again, because part 2 touches neither the composers' need for custody nor a custody file.

| Hook entry | Base | Part 1 | with D | with K | Part 2 | with D |
| --- | --- | --- | --- | --- | --- | --- |
| `session-capture` | 645 | 509 (R) | 522 | 523 | 497 | 511 |
| `recall-inject`, gated off | 543 | 482 | 482 | 482 | 298 | not run |
| `recall-inject`, with a search run | 567 | 542 (C) | 544 | 542 | 539 | 541 |
| `nav-inject`, gated off | 525 | 292 | 292 | 292 | 219 | not run |
| `nav-inject`, enabled | 527 | 336 | 349 | 352 | 322 | 336 |
| `neighbour-updates` | 558 | 369 | 371 | 369 | 354 | 356 |
| `subagent-inject` | 666 | 500 | 500 | 500 | 472 | 472 |
| `subagent-inject`, sub-agent delivery | 669 | 509 | 522 | 517 | 494 | 508 |
| `active-inject` | 930 | 853 | 855 | 853 | 841 | 843 |
| `gap-promote`, enabled | 536 | 472 | 485 | 487 | 459 | 472 |
| `hygiene-digest`, past its gates | 590 | 504 | 517 | 518 | 494 | 507 |

`gap-promote` whose gap loop is off loads 286 files in part 2 against 470 in part 1. `hygiene-digest` stops at its gates with the default settings, with 160 files, none of them of search; the load test has a row for the full run.

Of the other entries, ten load no search file with the default settings, `hygiene-digest` among them. `log-catchup` loads one and `gap-agenda` six, `pulse-reply`, `view-render`, `stop-log-guardrail` and `pulse-session-end` 21 each through `src/core/snapshots/snapshot.ts` and the store migration. Part 1 removes nothing there and adds nothing, so these entries cannot pay for the door and keep their recorded edges.

**Routes of other modules.** Every traced command that resolves a configuration loses files in part 1, measured: `brain doctor` 1065 to 999, `brain status` 1107 to 1043, `brain hygiene` 726 to 586, `brain context-pack` 670 to 525, `brain deep-synthesis` 613 to 574 (R, C), `brain clusters` 627 to 455, `brain bridges` 619 to 410, `status` 712 to 547, `onboarding` 752 to 590. `brain note`, `brain attest` and `brain snapshot` lose one file. The tools lose less, because the server loads every tool file at its start.

**Compensation inside part 1.** Two changes pay for D and K at the points where the removal of the re-exports does not:

- `src/cli/search.ts` imports the files of all its verbs when it loads. Its handler is asynchronous and awaits each verb, so it imports the file of the verb it runs. The rerank evaluation alone is 56 files of every search command now.
- `changes-tools.ts`, `recall-bench-tools.ts`, `hygiene-tools.ts` and `recall-coerce-tools.ts` under `src/mcp/brain/` are the only tool files that import `brain-store/changes-probe.ts`, `tuning.ts`, `link-ratchet.ts` and `retrieval-plan.ts`. Their asynchronous handlers import them when they run. Each removes one file from every tool.

| Tools of the server | Base | Part 1 | with D | with K | with both |
| --- | --- | --- | --- | --- | --- |
| Tools that run no search operation, `brain_hygiene`, `brain_tune` and `brain_maintenance` among them | 1582 | 1572 | 1572 | 1572 | 1572 |
| `brain_search`, `brain_deep_synthesis` | 1582 | 1576 (R, C) | 1578 | 1579 | 1581 |
| `brain_changes` | 1582 | 1573 | 1575 | 1576 | 1578 |
| `brain_context` | 1590 | 1579 | 1579 | 1579 | 1579 |
| `brain_status` | 1605 | 1594 | 1596 | 1597 | 1599 |
| `brain_doctor`, `brain_health`, `brain_trigger` | 1602 | 1591 | 1593 | 1594 | 1596 |
| `brain_create_note` | 1603 | 1592 | 1594 | 1595 | 1597 |

The composer file `src/mcp/rule-claims-operations.ts` arrives at the tools that did not load it.

In part 2 the tool files take search at their demand points, which removes far more than the files of S. A tool that runs no search operation falls from 1572 to about 1494. The tools of search, base, part 1 and part 2: `brain_search` 1582, 1576, 1561; `brain_search_expand` 1582, 1572, 1505; `brain_recall_feedback` 1582, 1576, 1553; `brain_tune` 1582, 1572, 1554; `brain_benchmark` 1582, 1576, 1558; `brain_changes` 1582, 1573, 1497; `brain_file_context` 1588, 1580, 1557; `second_brain_status` 1582, 1572, 1500.

The conditions of the table are those of part 1; the last column is part 2 without a condition.

| Routes of search | Base | Part 1 | with D | with K | with both | Part 2 |
| --- | --- | --- | --- | --- | --- | --- |
| `search query` and the bare search, with an index | 669 | 578 | 580 | 593 | 595 | 568 |
| `search query` that builds the missing index | 866 | 813 | 815 | 819 | 821 | not traced |
| `search rerank-eval` | 669 | 555 | 555 | 555 | 555 | 610, with a dataset |
| `search index`, `search reindex` | 669 | 510 | 523 | 524 | 537 | 498, 502 |
| `search status` | 669 | 473 | 486 | 489 | 502 | 469 |
| `search provider list`, `search rerank-provider list` | 669 | 347 | 360 | 390 | 403 | 330 |
| `brain sgrep` | 608 | 569 | 582 | 584 | 597 | 557 |
| `brain changes` | 610 | 444 | 457 | 459 | 472 | 431 |
| `brain file-context` | 627 | 586 | 599 | 601 | 614 | 586 |
| `brain benchmark` | 608 | 497 | 497 | 497 | 497 | 564, with a dataset |
| `brain bench` | 692 | 657 | 657 | 657 | 657 | 842, with a fixture |

With a secret reference the base of the routes that resolve one is 673 instead of 669, and four files above the others of the table. The rows with a dataset or a fixture were traced in part 1 without one, so their figures are not comparable across the row; with the same input `search rerank-eval` loads 669, 618 and 610 files, `brain benchmark run` 608, 570 and 564, and `brain bench memory` 857, 843 and 842 on the base, in part 1 and in part 2. No route of the trace rises above its base, so no growth is accepted. One command rises in part 2 against part 1 and stays far below its base: `search vector-backfill` 669, 478 and 480. `search watch` runs until it is stopped and is not traced. `search reindex` is traced with the clock at its launch: its writer lease ages against file times, so under the fixed instant of the other routes the lease could look stale and the run could end with exit code 1. Both forms load 502 files. Every figure is pinned or stated in the evidence.

**Why two traces did not finish.** `search query` and the bare search finish in under a second when the vault has an index, and also when they build it. They hang when a background build is started that brings no index: `awaitStartedBuild` of `pipeline/store-open.ts` waits until a time measured by `Date.now()`, and the tracer freezes that clock. With a held writer lock the same command ends after ten seconds with the ordinary clock and never with the frozen one. The product is not at fault and does not change. A traced route builds the index of its fixture first, as `buildSearchIndex` of `tests/hooks/hook-load-pins.test.ts` does.

`hooks/lib/active-context.ts` reaches search through three places only: `runtime-notices.ts`, files of the store migration, and `src/core/snapshots/snapshot.ts`. It loses the wide configuration file in part 1 without a change of its own. `hooks/lib/board-receipt.ts` loads no search file.

## Decision 8. Recorded edges (part 2)

Files under `tests` keep their edges: a test of the inside reads the inside (B1), while the route, door and promise tests use the door. The shipped edges are 38 in 20 files, pinned by reason in `RECORDED` of `tests/contract/search-door.test.ts`; `evidence.md` names what each file reads and why it stays:

| Importers | Reason |
| --- | --- |
| `src/mcp/search-tools.ts` to `search-options-descriptor.ts` | Table: the input schema and its limits are needed when the tool table is built, and the file loads 129 files, so it cannot be an eager member |
| `src/core/snapshots/snapshot.ts`, six files of `src/core/store-migration/` and `hooks/gap-agenda.ts` | Start path: synchronous reads below hook entries that part 1 does not relieve; the groups would add up to 40 files |
| `src/core/brain/temporal/render/activity-line.ts`, `src/core/dream/freshness-trend.ts` | Forwarder: files of other units that end with the declaration of their unit |
| Seven checks under `src/core/brain/doctor/`, `src/core/upkeep/watchdog.ts`, `src/core/upkeep/storage/usage.ts` | Synchronous: importers of units that are not declared, whose callers cannot await or pass the member without a contract change of their own; the door follows with the change of that unit |

The ownership rule at a path, `isPathOwnerVisible`, is not an operation of search: it rests on the frontmatter read and the ownership predicate alone. It stands beside the reach rule in `src/core/sources/provenance/reach-read.ts`, below search, so `src/core/brain/owner-scope-view.ts` and `src/mcp/brain/reach-readable.ts` read it there and hold no edge into search, and the two module cycles through the first of them are gone.

Three importers that were in doubt convert: `src/core/brain/session-lifecycle.ts` takes `focus`, `hooks/neighbour-updates.ts` takes `storeRecords`, and `hooks/recall-inject.ts` takes `recallTelemetry`. Each group adds no file to the trace of its hook.  The 9 C2 and 7 L1 entries stay carried, among them the `require` by which `rerank/index.ts` loads its neighbour file. The final list is pinned in the door test.

## Decision 9. Declaration (part 2)

Layer `domain`, tier 1, level declared. `allow` and `exceptions` are the lines the measurement prints after part 1, 13 modules and 87 exceptions, each condition in the form of rule M1. `forbidExternal` is omitted, because carried L1 entries load packages. No accept file is written.

State, one S1 line per value on the contract page, its end being the search handle that a composition opens per vault: `store-exit.ts` `openWriters`; `store/writer-lock.ts` `liveLeases`; `store/lifecycle.ts` `busySwitchWarned`; `brain-store/catch-up.ts` `states` and `visibilityCache`; `pipeline/store-open.ts` `servedBuilds` and `startingBuilds`; `search.ts` `behindMemo`; `feedback.ts` `REFRESHED`. The map `ceilings` of `embeddings/provider-semaphore.ts` is keyed by a provider endpoint and holds no vault. The `let` bindings of `dense-script-tokenizer.ts`, `schema.ts`, `store-exit.ts`, `store/atomic.ts` and `store/writer-lock.ts` hold no vault; the evidence names each with its reason.

## Decision 10. Tests

1. **Behaviour.** The capture of the full ordered results of the committed corpora with a fixed clock, on the base and the head of each part, with the two controls of the specification. The outputs and exit codes of the owned routes are captured the same way.
2. **Required members.** One table per port, one case per member and one without the value: the refusal names the member, and a vault, an index and a store path that fail on any access stay untouched. The cases of P5 and P6 call the inner run functions. The self-heal has its own case: an open that fails after a failed rebuild because a member is missing raises `MissingOperationError`, and one that fails for another reason raises the `SearchError` of today. Each row of Decision 5 that names a port has two cases: the missing operation is refused, and the failure absorbed today is absorbed.
3. **Doors.** `tests/contract/search-door.test.ts` pins values, types, groups, files per group, binding identity, the closure of 4 files and the recorded list. The door tests of rules, claims, policy, the link graph, the decision model and the kernel follow their inventories.
4. **Loads.** `tests/hooks/hook-load-pins.test.ts` with equal or lower pins, rows for the enabled prompt recall, the enabled navigation map and the full hygiene digest, and a second run of the entries of the table with the decision rerank set. The evidence compares the sets with the files Decision 7 admits. New are `tests/cli/search-routes.test.ts` and `tests/mcp/search-routes.test.ts` with one pinned figure per owned route; the route tests of the other modules unchanged or lower.
5. **Censuses.** `tests/helpers/opener-forms.ts` learns `openSearch` and `openDecisionModel`. Populations and registries stay equal but for `brain_changes`, which the file-level sweep of the visibility census now sees through the composer file and which is classified excluded; a composer test per shipped composer holds the bindings of Decision 4, item 6; a write reached only through a port member keeps its handlers.
6. **Promises.** `tests/contract/search-promises.test.ts`: deterministic ranking, an unchanged vault, visibility, the missing semantic lane, one writer, and last two vaults. Each has a recorded disabled-behaviour run.

## Risks

- **An absorbed refusal in a new place.** Decision 5 is a list, and the base moves. `tests/contract/search-refusals.test.ts` raises a missing operation and an ordinary failure behind each catch it can reach from outside, and pins the number of rethrowing catches per file for the rest.
- **The composer and the resolver disagree about a need.** Both call `searchConfigNeeds`, and the cases of P1 cover a reference in the configuration, a reference in the environment, a registered provider and each rerank kind.
- **Large test churn.** 107 test files call the resolver. The search fixture helper supplies P1; a test that calls the resolver itself takes the helper's value.
- **Drift of the neighbours.** Counts in the deltas for rules, claims, policy and the link graph were read from the present base. Small fixes to those modules can still change one, so task 0.1 compares them again.

## Open questions

None.
