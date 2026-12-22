# Design

## Context

Figures were measured with `bun run boundaries:measure -- --module core/search`, a static closure of value imports, and the resolve tracer of `tests/helpers/route-load-trace.ts`, on the tree that holds the declared notes module and before the declarations of the link graph and portability. Projections come from replaying the traces without the edges a part removes. A projection decides the shape; the measurement of tasks 0 and 7 decides acceptance.

| Fact | Figure |
| --- | --- |
| Files of the unit | 219 |
| Names outside code and tests take (values, types) | 418 (311, 107) |
| Edges to inner files of declared modules | 74: policy 12, secrets 17, claims 15, decision model 9, rules 21 |
| Edges to host files | 7 to `src/core/config.ts`, 1 to `src/core/runtime/platform-dirs.ts` |
| Edges to the link graph | 2 |
| Exceptions left once the host edges are gone | 92 |
| Carried C2 and L1 entries | 9 and 7 |
| Shipped importers: `src/cli`, `src/core`, `src/mcp`, `hooks`, `scripts` | 57, 52, 33, 6, 1 |
| Importers under `tests` | 664 files with 1659 edges |
| `search-config.ts`: files loaded, of them search files | 524, 164 |
| The resolver without its re-exports | 249, 65 |
| Eager closure of the doors of policy, secrets and the decision model | 73, 221, 256 |

Two importers are of class `reachable`: `src/core/brain/owner-scope-view.ts` and `src/core/brain/reach-view.ts`, both to `result-filters.ts`.

The declared state search is specified against: `openLinkGraph` with 15 groups and 46 members, where the two edges of `graph-prepass.ts` and `result-filters.ts` are recorded until search takes the snapshot reader from its caller, and `openPortability`, whose group `origins` the function `searchAcrossVaults` already awaits. Portability needs nothing more from search. The link graph change also deletes `src/core/search/correction-coupling.ts`. After both, `allow` has 13 modules: the 11 the listing prints now (`core/brain/notes`, `core/brain/policy`, `core/brain/secrets`, `core/claims`, `core/decision-model`, `core/fs`, `core/integrity`, `core/paths`, `core/rules`, `core/store-engine`, `core/text`), the link graph and portability.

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
5. **The search trust gate mode.** `SEARCH_TRUST_GATE_MODE`, its variable and setting names, the two legacy names, `isSearchTrustGateMode`, `resolveSearchTrustGateLegacyEnabled` and their types move from `src/core/rules/trust/retrieval-gate.ts` to the existing `src/core/search/trust-gate-mode.ts`. No shipped file outside rules and search reads them. `trustGateAdjuster` takes the literal union. The group `trust` of the rules handle loses five members and the rules door the type `SearchTrustGateMode`.
6. **Rank verdicts.** `rank-adjust.ts` declares the three small constructors `keepVerdict`, `multiplyVerdict` and `excludeVerdict` it re-exports now, over the type of the rules door. `multiplyVerdict` leaves the rules file, which has no use of it.
7. **Forwards that only tests read.** `RELATIONAL_ARM_REFUSAL_REASON` keeps the tokens the arm raises itself. `entity-alias.ts` stops forwarding `PERSON_NICKNAMES_ARTIFACT_REL`, `PersonNicknameConfigError` and `resolvePersonNicknameMap`, and `link-constraints.ts` stops forwarding `linkConstraintAllows`; the tests take the declaring files.
8. **Rerank metadata fields.** `post-rank.ts` reads `RERANK_QUESTIONS` for its field names only. The rerank adapter hands those names to the metadata reader instead.
9. **Vocabulary of `src/core/audit`.** `RECALL_TELEMETRY_MODES`, `RECALL_TELEMETRY_STATUSES`, `RECALL_CHANNELS`, `SURFACING_TIERS`, `NEGATIVE_RECALL_STATE`, `NEGATIVE_RECALL_UNKNOWN_REASONS` and `PACKING_POLICIES` are declared in `audit/continuity/telemetry-facts.ts`, `audit/gate-telemetry.ts` and `audit/receipts/char-budget.ts`; search forwards them. Every shipped importer outside takes the declaring file, which the forwarding file loads already.

**The end of the re-exports.** `search-config.ts` re-exports 134 names, and 17 of the files it takes them from are loaded for no other reason. The statements are removed. Inside the unit 2 files, in shipped code outside 17 files and under `tests` 42 files import a forwarded name; each takes the declaring file. This is what pays for every opener of part 1.

## Decision 3. Read groups of the neighbours (part 1)

A search must not load the wide groups that hold the members it reads: over the present hook traces the rules group `facts` adds 13 files, `trust` 4, `signals` 7 and `expiry` 28, and the claims group `entityScope` 1. A read group repeats bindings of other groups over a smaller file set, as the group `binding` of the policy handle does.

| Handle | Group | Members | Files |
| --- | --- | --- | --- |
| rules | `retrieval` | `RETRIEVAL_TRUST_EXCLUSION_REASON`, `classifyRetrievalTrust`, `collectTrustGateRefusals`, `trustGateAdjuster`, `RETRIEVAL_TRUST_REFUSAL_LANE`, `buildMemoryTrustAssessment`, `buildRetrievalDecisionTrace` | `trust/retrieval-gate.ts`, `trust/retrieval-receipts.ts` |
| rules | `recordReads` | `memoryFolderPages`, `memoryPageNamed`, `parsePreferenceMeta`, `parseRetiredMeta`, `parsePinned`, `parseSignalPage`, `listPreferenceFiles`, `buildChainLookup`, `filterExpired`, `isExpired` | `memory-pages.ts`, `preference.ts`, `signal.ts`, `preferences-collect.ts`, `lifecycle/tombstone-read.ts`, `expiration.ts` |
| claims | `entityReads` | `listEntities`, `resolvePersonDerivedIndex`, `ENTITY_STATUS_SCOPE`, `entityStatusInScope`, `normalizeEntityName`, `derivePersonNameVariants`, `isPersonCategory`, `personNameComparisonForm` | `entities/registry.ts`, `entities/status-scope.ts`, `entities/canonical.ts`, `entities/person-variants.ts` |
| policy | `settingReads` | `loadIntegrityConfigSafe`, `readBrainSettingsFromStore`, `readSettingsInStore` (the function `brainSettingsFromStore` of `load.ts`, which takes its vault and configuration path; the handle's member of that name is bound to the handle) | `load.ts`, `settings-source.ts` |
| policy | `checkpoint` | `throwIfAborted` | `safeguard.ts`, which the door already loads |
| policy | `scope` | gains `admitToIndex` | `vault-scope/index-admission.ts`, already in the closure of the group |
| link graph | `snapshot` | `getGraphSnapshot`, `degreeForPath` | `graph-index.ts` |

If a trace shows that `recordReads` adds a file at the pack stamp, `listPreferenceFiles` gets a group of its own; task 2.2 measures it.

**The decision model door becomes light.** It exports values eagerly today. With `search_rerank_kind` set to `decision-model`, opening it at the hooks that resolve a search configuration would add up to 29 files. It takes the shape of the other light doors: `openDecisionModel`, types, and groups that follow its callers, among them `config` (`resolveDecisionModelConfig`, `decisionThresholdsPathFor`, `decisionModelModeFor`) and `rerank` (what `rerank/decision-model.ts` reads). Six shipped files import its values now and take their groups at their demand points: `src/cli/decision-model.ts`, `src/cli/brain/verbs/extract-signals.ts`, `src/core/claims/label-suggest.ts`, `src/core/claims/tension-verdicts.ts`, `src/core/rules/extract-signals-prefilter.ts` and `src/mcp/brain/extract-tools.ts`. Task 1.1 lists them again on the merged base.

**The secrets door stays eager.** Only `resolveNamedSecret` and `resolveMergedValue` are needed, and only for a reference or a registered provider. The composer supplies two synchronous forwarders that load the door on their first call, the form `hooks/lib/hook-vault.ts` uses for `store-only.ts`.

## Decision 4. Ports (part 1)

Every port is a `Pick` over the group types of the owner's door, with `readDeviceId` typed by its function. The check runs first in the function that takes the port.

| Port | Members | Taken by | Passed by |
| --- | --- | --- | --- |
| P1 `SearchConfigOperations` | `resolveVaultScope` (policy `resolveVaultScopeAt`), `resolveNamedSecret`, `resolveMergedValue`, `readDeviceId`; with the rerank kind `decision-model` also `resolveDecisionModelConfig`, `decisionThresholdsPathFor`, `decisionModelModeFor` | `resolveSearchConfig` and the resolutions below it, `embeddings/registry.ts`, and `brain-store/catch-up.ts` through the resolved configuration | Every caller of `resolveSearchConfig`, beside `protectToOwner`: 63 calls in 46 shipped files. The value is composed in `src/cli/brain/helpers.ts`, `src/mcp/rule-claims-operations.ts` and `hooks/lib/hook-vault.ts`, and by the background reindex child for itself |
| P2 `WalkScope` | `matchScope`, `mayDescend`, `admitToIndex` | `walkVault` | `indexVault` from P6; `src/cli/brain/verbs/links.ts` and `deep-synthesis.ts` |
| P3 `RecordReads` | `memoryFolderPages`, `memoryPageNamed`, `parsePreferenceMeta`, `parseRetiredMeta`, `parseSignalPage`, `buildChainLookup`, `filterExpired`, `isExpired` | `queryByPreference`, `queryByRuleTopic` | The query verb of the command line, `query-tools.ts` and the resource record readers of the server |
| P4 `PackStampReads` | `readSettingsInStore`, `readBrainSettingsFromStore`, `loadIntegrityConfigSafe`, `listPreferenceFiles` | `buildPackStamp`, `packStampTokens` | The callers of the context pack and of the anticipatory cache, with P1 |
| P5 `SearchReadOperations` | The rules group `retrieval`; the claims group `entityReads` and `loadSchemaPack`; the link graph group `snapshot` | The synchronous stages: `post-rank.ts`, `relational-arm.ts`, `query-shape.ts`, `query-expansion.ts`, `entity-alias.ts`, `graph-prepass.ts`, `result-filters.ts` | `search`, which composes it for itself |
| P6 `IndexRunOperations` | P2, `pathCovers`, `throwIfAborted`, `loadSchemaPack`, `parsePinned` | The passes of `indexer.ts` | `indexVault`, `reindexVault` and `indexRootCoverage`, which compose what they read |

1. **Why P5 and P6 are composed inside.** `search` and `indexVault` are asynchronous and are the points where the operations run. `probeRetrievalCorpus` of `pipeline/outcome.ts` already opens doors in that way. Passing the values from every caller would change 20 shipped and 648 test calls of `search` and would load the groups before a request is known to be valid. The composition is one function in `pipeline/request.ts`, called after request validation and before the index opens. It takes an optional replacement so that a test can remove one member. The link graph group is loaded only for a request that needs the snapshot.
2. **Operations with one demand point load there.** `Store.open` awaits the policy group `settingReads` only when the semantic lane is on and the stored stamps differ from the running ones; `applyDecisionModelRerank` awaits the group `rerank`; `loadBeliefSemanticRelevance` the claims group `beliefs`; `planRead` the group `snapshot`. `buildRetrievalPlan` is synchronous and takes `loadSchemaPack` from its callers.
3. **The decision members of P1.** The composer reads the rerank kind through a predicate search exports, loads the group `config` only for `decision-model`, and ignores a configuration it cannot read, because the resolver then raises the read error it raises today. The prompt hook passes `skipDecisionModelRerank`, so it never loads the group `rerank`.
4. **The resolved configuration carries P1** as it carries `ownerProtection`, `platformDirsEnv` and `resolveSecret` now. A linked vault and the child check resolve again without a new parameter.
5. **Synchronous callers.** The doctor checks read P1 from the check context, which carries `protectToOwner` today; `runtime-notices.ts`, `store-status.ts`, `ownership-measure.ts`, the two duplicate detectors, `onboarding.ts` and the schema lint take it from their caller beside that value.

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
| `store.ts`, the stamp check | The open fails | The group is checked when it is loaded; `openReadOrSelfHeal` rethrows every error that is no `SearchError` |
| `rerank/decision-model.ts`, the adapter | The order without the rerank | The group is loaded and checked before the `try` |
| `catch-up.ts`, `catchUpBrainStore` | `skipped: "failed"` with a message | `readDeviceId` is checked with P1; the catch rethrows |
| `cross-vault.ts`, the session focus and the loop over origins | No focus; an origin that is not reached | Both catches rethrow; an origin that fails for another reason stays a warning |
| `dangling-targets.ts`, `gap-recall.ts`, `link-ratchet.ts`, `post-write-refresh.ts`, `store-open.ts`, `search.ts` | An unreadable or unmeasured index | Every catch around `resolveSearchConfig`, `Store.open` or a run rethrows |
| `belief-semantic-load.ts` | A disclosed query failure | The group is loaded and checked before the first provider call |
| `registry.ts`, `post-rank.ts`, `gap-loop.ts`, `provider-consent.ts`, `result-filters.ts` | None: these catches surround no port call after Decision 2 | No change |

Outside search the same rule holds for the catch around a call that takes a port:

- **Commands, tools and libraries rethrow:** the retrieval plan and corpus probes of the tools, `src/core/delivery/store-status.ts`, `src/core/upkeep/hygiene/detectors/dedup.ts` and `document-dedup.ts`, `src/core/maintenance/ensure-current.ts` and the reindex task, the legacy claim and scan files of the store migration, the dream scan, and the context pack.
- **The doctor** composes P1 once before it runs a check. `chunk-holds-check.ts`, `embeddings-health-check.ts`, `embedding-sunset-check.ts`, `rerank-health-check.ts`, `recall-channel-coverage.ts` and `store-integrity.ts` rethrow, so that a finding never stands for a missing operation.
- **Runtime notices** (`src/core/brain/runtime-notices.ts`) and the session lifecycle check P1 at their entry, before their blocks of best effort. Status and doctor callers show the refusal.
- **Hooks** stay fail-open. `hooks/recall-inject.ts`, `hooks/neighbour-updates.ts` and `hooks/gap-promote.ts` compose and check outside their inner catches; the outer catch ends the hook as it does for any failure, and where the hook writes a decision record it records an error rather than an empty result. A test composes the operations of each hook and requires every member, so a missing one fails there.

Task 3.1 lists every catch around a port call again on the merged base, one evidence row per place.

## Decision 6. The door (part 2)

`index.ts` exports `openSearch`, types, and these 11 values, which a table, a schema or a class check reads when its file is loaded:

| File | Values | Read at load by |
| --- | --- | --- |
| `search-error.ts` | `SearchError`, `SEARCH_ERROR_CODES` | the error table of the server |
| `capability-tier.ts` | `SEMANTIC_VECTOR_CODE` | the vector backfill command |
| `retrieval-trail.ts` | `RETRIEVAL_TRAIL_KEY`, `RETRIEVAL_DEGRADATION_CODES` | the output schema of the search tool |
| `recall-types.ts` | `RECALL_INJECT_MAX_NOTES` | `src/core/delivery/recall-inject.ts` |
| `brain-store/record-text.ts` | `MIGRATED_FIELD` | the store migration records |
| `vocabulary.ts` (new) | `SURFACING_ADMISSION_FLOORS`, `CHANGES_DEFAULT_LIMIT`, `CHANGES_MAX_LIMIT`, `LONGMEMEVAL_SUITE_NAME` | the prompt recall, the changes tool, the bench command |

The first five have no value import. `vocabulary.ts` exists because the files that declare its four values load up to 329 files; those files import them from it. The door loads 8 files.

`open.ts` has the method `groups` and 14 groups. Each file with a member outside code takes belongs to one group:

| Group | Files |
| --- | --- |
| `config` | `search-config.ts`, `paths.ts` |
| `search` | `search.ts`, `cross-vault.ts`, `cards.ts`, `file-recall.ts`, `evidence-pack.ts`, `explain-envelope.ts`, `enrich.ts`, `graph-prepass.ts`, `result-filters.ts`, `pipeline/outcome.ts`, `surfacing-gate.ts`, `recall-hint.ts` and the structured recall document |
| `records` | `query.ts` |
| `index` | `indexer.ts`, `self-heal.ts`, `index-watch.ts`, `watch-runner.ts`, `walker.ts`, `index-estimate.ts`, `parked-index.ts`, `parked-set-aside.ts`, `vector-backfill.ts`, `event-anchor-backfill.ts` |
| `freshness` | `freshen.ts`, `build-progress.ts`, `post-write-refresh.ts` |
| `store` | `store.ts`, `store/*`, `store-family.ts`, `schema.ts`, `brain-store/location.ts`, `brain-store/constants.ts`, `brain-store/index-summary.ts`, `brain-store/changes-probe.ts` |
| `bench` | `benchmark.ts`, `tuning.ts`, `tuning-store.ts`, `rerank-eval-gate.ts`, `rerank-fit-check.ts`, `bench/*` |
| `telemetry` | `recall-telemetry.ts`, `recall-adequacy.ts`, `query-demand.ts`, `reinforce.ts`, `feedback.ts`, `feedback-capture.ts`, `surfacing-key.ts`, `retrieval-plan.ts` |
| `providers` | `embeddings/*`, `rerank/registry.ts`, `rerank/sunset.ts`, `provider-consent.ts`, `provider-probe.ts`, `embedding-spend.ts`, `near-duplicate-vectors.ts` |
| `gaps` | `gaps/gap-loop.ts`, `gaps/gap-recall.ts` |
| `links` | `link-constraints.ts`, `link-ratchet.ts`, `dangling-targets.ts` |
| `focus` | `session-focus.ts`, `activation/store.ts` |
| `stamp` | `pack-stamp.ts`, `attestation-index-stamp.ts`, `belief-semantic-load.ts` |
| `text` | `line-numbering.ts`, `snippet-window.ts`, `recall-budget.ts`, `fts.ts`, `fts-match-mode.ts`, `disclosure-mode.ts`, `time-range.ts`, `property-filter.ts`, `property-pushdown.ts`, `trigram-prefilter.ts`, `coverage.ts`, `entities.ts`, `with-timeout.ts`, `activity-line.ts`, `freshness-trend.ts`, and the functions of `capability-tier.ts` and `retrieval-trail.ts` |

A group that would add a file at a route of another module is split along the files that route reads, and the group count of the delta follows; task 7.3 decides this by the traces. A name only tests take is in no group. The types are the 107 of the listing without those only tests take, forwarded from their files.

**Consumers.** One form: `const { member } = await (await import("<door>")).openSearch().<group>()` where the operation runs. A synchronous helper takes the members it reads as a parameter typed by a narrow `Pick`. `src/cli/brain/query-render.ts` receives the two queries from its verb. The bench command loads `loadLongMemEvalFixture` when it runs.

## Decision 7. Loads

The base is the measured figure, not the pin: 16 traced hook entries equal their pin, and the 8 below load 2 to 6 files fewer. No pin rises; a pin with slack is lowered to the head figure in the part that changes its entry.

| Hook entry | Pin | Base | Part 1, configuration only | with a search run | with the decision rerank |
| --- | --- | --- | --- | --- | --- |
| `session-capture` | 658 | 654 | 517 | - | 530 |
| `recall-inject` | 555 | 553 | 488 | 542 | 550 |
| `nav-inject` | 534 | 532 | 336 | - | 349 |
| `neighbour-updates` | 567 | 565 | 404 | - | 406 |
| `subagent-inject` | 675 | 673 | 535 | - | 548 |
| `subagent-inject`, sub-agent delivery | 678 | 676 | 552 | - | 565 |
| `active-inject` | 943 | 937 | 870 | - | 872 |
| `gap-promote` | 548 | 546 | 483 | 525 | 538 |

A dash marks an entry that does not load `search.ts` once the re-exports are gone. The last three columns are projections. The figures with a search run include the openers of rules, claims and the link graph; the last column adds the opener and the group `config` of the decision model to the larger of the two before it. `recall-inject` has the least room, 3 files with the decision rerank.

Of the other 16 entries, ten load no search file. `log-catchup` loads one and `gap-agenda` six, neither of them a file that takes a port. `pulse-reply`, `view-render`, `stop-log-guardrail` and `pulse-session-end` load 21 through `src/core/snapshots/snapshot.ts`, `store.ts` not among them; task 0.2 confirms that part 1 adds nothing there.

Owned routes: `search status`, `search check`, `search reindex`, `search plan`, `search focus` and `search set-aside` load 679 files each on the base; `search status` is projected at 649 after part 1. This specification therefore accepts no growth of an owned route by name. If a route of search still exceeds its base after compensation, at most four opener files are accepted, with the figure stated in the evidence and pinned. `search query` and the bare search did not finish under the tracer, and the tool routes were not traced; task 0.3 obtains both.

Part 2 adds the door to a point that keeps a search value: 8 files less those the point loads already. `src/core/delivery/recall-inject.ts` reads `recall-types.ts` and `retrieval-trail.ts` through its present imports, so the door costs it at most 6. Task 7.3 decides each conversion by its trace; one that would grow a hook or a foreign route stays a recorded edge.

`hooks/lib/active-context.ts` reaches search through three places only: `runtime-notices.ts`, files of the store migration, and `src/core/snapshots/snapshot.ts`. It loses the wide configuration file in part 1 without a change of its own. `hooks/lib/board-receipt.ts` loads no search file.

## Decision 8. Recorded edges (part 2)

| Importers | Reason |
| --- | --- |
| Files under `tests` | A test of the inside reads the inside (B1); route, door and promise tests use the door |
| `src/mcp/search-tools.ts` to `search-options-descriptor.ts` | The input schema and its limits are needed when the tool table is built; the file loads 129 files and cannot be an eager member |
| `src/core/snapshots/snapshot.ts` and the store migration files to `store-family.ts`, `paths.ts`, `store/lifecycle.ts`, `store/writer-lock.ts`, `brain-store/constants.ts`, `index-estimate.ts` | Synchronous reads on the start path of `active-inject`; the door would add files there |
| `src/core/brain/owner-scope-view.ts`, `src/core/brain/reach-view.ts` to `result-filters.ts` | Class `reachable`: search reaches both files, so an import of the door would close a cycle through it |
| `src/core/brain/session-lifecycle.ts` to `session-focus.ts` | A synchronous read in the session hooks, kept if the group adds a file there |
| `hooks/neighbour-updates.ts` to `store/state.ts`, `store/brain-records.ts` | Synchronous reads inside one database handle, kept if the group adds a file |
| `hooks/recall-inject.ts` to `recall-telemetry.ts` | Kept if the group adds a file; the entry has the least room |
| `src/core/brain/temporal/render/activity-line.ts`, `src/core/dream/freshness-trend.ts` | Forwarding files of other units; they end with the declaration of their unit |
| Synchronous importers of units that are not declared, below an entry that cannot pass the member without a contract change of its own | The disposition the notes module used: the door follows with the change of that unit. The evidence names each file and function |

The 9 C2 and 7 L1 entries stay carried. Every row with a condition is decided by task 7.3, and the final list is pinned in the door test.

## Decision 9. Declaration (part 2)

Layer `domain`, tier 1, level declared. `allow` and `exceptions` are the lines the measurement prints after part 1, forecast 13 and 92, each condition in the form of rule M1. `forbidExternal` is omitted, because carried L1 entries load packages. No accept file is written.

State, one S1 line per value on the contract page, its end being the search handle that a composition opens per vault: `store-exit.ts` `openWriters`; `store/writer-lock.ts` `liveLeases`; `store/lifecycle.ts` `busySwitchWarned`; `brain-store/catch-up.ts` `states` and `visibilityCache`; `pipeline/store-open.ts` `servedBuilds` and `startingBuilds`; `search.ts` `behindMemo`; `feedback.ts` `REFRESHED`. The map `ceilings` of `embeddings/provider-semaphore.ts` is keyed by a provider endpoint and holds no vault. The `let` bindings of `dense-script-tokenizer.ts`, `schema.ts`, `store-exit.ts`, `store/atomic.ts` and `store/writer-lock.ts` are read again in task 9.2 and either listed or named in the evidence with the reason they hold no vault.

## Decision 10. Tests

1. **Behaviour.** The capture of the full ordered results of the committed corpora with a fixed clock, on the base and the head of each part, with the two controls of the specification. The outputs and exit codes of the owned routes are captured the same way.
2. **Required members.** One table per port, one case per member and one without the value: the refusal names the member, and a vault, an index and a store path that fail on any access stay untouched. Each row of Decision 5 that names a port has two cases: the missing operation is refused, and the failure absorbed today is absorbed.
3. **Doors.** `tests/contract/search-door.test.ts` pins values, types, groups, files per group, binding identity, the closure of 8 files and the recorded list. The door tests of rules, claims, policy, the link graph, the decision model and the kernel follow their inventories.
4. **Loads.** `tests/hooks/hook-load-pins.test.ts` with equal or lower pins, and a second run of the entries of the table with the decision rerank set; `tests/cli/search-routes.test.ts` and `tests/mcp/search-routes.test.ts` with one pinned figure per owned route; the route tests of the other modules unchanged or lower.
5. **Censuses.** `tests/helpers/opener-forms.ts` learns `openSearch` and `openDecisionModel`. Populations and registries stay equal; a write reached only through a port member keeps its handlers.
6. **Promises.** `tests/contract/search-promises.test.ts`: deterministic ranking, an unchanged vault, visibility, the missing semantic lane, one writer, and last two vaults. Each has a recorded disabled-behaviour run.

## Risks

- **An absorbed refusal in a new place.** Decision 5 is a list, and the base moves. The cases per member run through the public functions, so a catch that hides the refusal fails them.
- **Synchronous loads are invisible to the static graph.** The custody forwarders and the rerank adapter load by `require`. The traces decide, not the listing.
- **Large test churn.** 107 test files call the resolver. The search fixture helper supplies P1; a test that calls the resolver itself takes the helper's value.
- **Drift of the neighbours.** Counts in the deltas for rules, claims, policy and the link graph follow the merged base, not this text.

## Open questions

1. The traces of `search query`, the bare search and the tool routes (task 0.3).
2. The final load figure of each group and of the door at each consumer (task 7.3), and with it the conditional rows of Decision 8.
3. Whether the pack stamp needs a rules group of its own (task 2.2).
