/**
 * The search handle: the operations that index a vault, rank what they find
 * and measure the result, in groups loaded on demand.
 *
 * `openSearch()` is synchronous, reads nothing and holds no state. Every
 * group is loaded through literal dynamic imports of its own files, so
 * loading the door loads only the door, this opener and the files of the
 * values a table reads at load; a caller loads the groups it needs at the
 * point where it needs them. Each member is the function, class or value its
 * file declares, unchanged. The groups are cut along what the hooks and the
 * routes of other modules read, so that none loads a file it does not run.
 */

/** The resolver of the search configuration and what it needs. */
export interface SearchConfigGroup extends Pick<
  typeof import("./search-config.ts"),
  "SEARCH_CONFIG_MEMBERS" | "resolveCredentialContext" | "resolveSearchConfig" | "searchConfigNeeds"
> {}

/** The hint and the admission key of an injected recall. */
export interface SearchDeliveryGroup
  extends
    Pick<typeof import("./recall-hint.ts"), "deriveRecallHint">,
    Pick<typeof import("./surfacing-key.ts"), "computeSurfacingKey"> {}

/** The records of the recall telemetry. */
export interface SearchRecallTelemetryGroup extends Pick<
  typeof import("./recall-telemetry.ts"),
  | "RECALL_SIGNALS_UNMEASURED_CARDS"
  | "deriveRecallSignals"
  | "emitRecallTelemetry"
  | "recallTelemetryEnvelope"
  | "summarizeRecallTelemetry"
> {}

/** The session focus. */
export interface SearchFocusGroup extends Pick<
  typeof import("./session-focus.ts"),
  | "clearSessionFocus"
  | "normalizeSessionFocus"
  | "readActiveSessionFocus"
  | "readSessionFocus"
  | "scoreSessionFocusTarget"
  | "sessionFocusIsActive"
  | "sessionFocusPath"
  | "writeSessionFocus"
> {}

/** The provenance stamp of a context pack. */
export interface SearchPackStampGroup extends Pick<
  typeof import("./pack-stamp.ts"),
  "PACK_STAMP_READ_MEMBERS" | "buildPackStamp" | "packStampTokens"
> {}

/** Line pointers and snippet windows. */
export interface SearchLinesGroup
  extends
    Pick<
      typeof import("./line-numbering.ts"),
      "charSpanToLineSpan" | "formatLinePointer" | "parseLinePointer"
    >,
    Pick<
      typeof import("./snippet-window.ts"),
      | "ELLIPSIS"
      | "HEAD_WINDOW_START"
      | "NO_MATCH_OFFSET"
      | "alignToCodePointStart"
      | "caseInsensitiveIndex"
      | "markWindow"
      | "matchOffset"
      | "snippetAround"
      | "windowStartWithin"
    > {}

/** The state of a running index build. */
export interface SearchProgressGroup extends Pick<
  typeof import("./build-progress.ts"),
  "indexBuildDetails" | "readIndexBuild"
> {}

/** The freshening, the repair and the writer lock of an index. */
export interface SearchMaintenanceGroup
  extends
    Pick<
      typeof import("./freshen.ts"),
      | "freshenStatus"
      | "maybeFreshenIndex"
      | "recordFreshenOutcome"
      | "releaseFreshen"
      | "renderFreshenStatus"
      | "serializeFreshenStatus"
      | "settleFreshenPending"
    >,
    Pick<typeof import("./self-heal.ts"), "healIndex">,
    Pick<typeof import("./index-repair.ts"), "owesRepairBeyondUpgrade" | "planIndexRepair">,
    Pick<
      typeof import("./store/writer-lock.ts"),
      | "WRITER_LEASE_BLOCKING_BUDGET_MS"
      | "acquireWriterLock"
      | "isWriterLockHeld"
      | "keepWriterLeasesFresh"
    > {}

/** The index store. */
export interface SearchStoreGroup extends Pick<typeof import("./store.ts"), "Store"> {}

/** The reads of the indexed brain store. */
export interface SearchStoreRecordsGroup
  extends
    Pick<typeof import("../store/index-location.ts"), "probeIndexedStore" | "storeIndexPath">,
    Pick<
      typeof import("./brain-store/constants.ts"),
      "SEARCH_SOURCES" | "STORE_INDEX_GENERATION_KEY" | "isSearchSource"
    >,
    Pick<
      typeof import("./store/state.ts"),
      | "EMBEDDING_VEC_VERSION_STATE_KEY"
      | "INTEGRITY_CHECKED_AT_STATE_KEY"
      | "INTEGRITY_FAULT_STATE_KEY"
      | "LAST_INDEXED_AT_STATE_KEY"
      | "deleteState"
      | "describeUnreadableIndex"
      | "getState"
      | "setState"
    >,
    Pick<typeof import("./store/brain-records.ts"), "getRecord" | "headSeq" | "ownRecordsTail"> {}

/** The gap agenda and the recall that closes a gap. */
export interface SearchGapsGroup
  extends
    Pick<typeof import("./gaps/gap-loop.ts"), "autoCloseRecalledGaps" | "promoteGapsToTasks">,
    Pick<
      typeof import("./gaps/gap-recall.ts"),
      "GAP_RECALL_MAX_ROWS" | "gapScopedRecallRetriever"
    > {}

/** The measurement of unresolved links. */
export interface SearchRatchetGroup extends Pick<
  typeof import("./link-ratchet.ts"),
  | "DANGLING_LINK_DEFINITION"
  | "LINK_RATCHET_FIX_COMMAND"
  | "judgeSubject"
  | "measureFromIndex"
  | "measureVault"
  | "parseCeiling"
  | "serializeCeiling"
> {}

/** The provider of the configured embedder. */
export interface SearchEmbeddingGroup extends Pick<
  typeof import("./embeddings/provider.ts"),
  "makeProvider"
> {}

/** The search, the verdict on its corpus and the limits of a request. */
export interface SearchSearchGroup
  extends
    Pick<typeof import("./search.ts"), "search">,
    Pick<typeof import("./pipeline/outcome.ts"), "corpusVerdictAtReach" | "probeRetrievalCorpus">,
    Pick<typeof import("./pipeline/request.ts"), "SEARCH_LIMIT_MAX" | "SEARCH_LIMIT_MIN">,
    Pick<typeof import("./property-pushdown.ts"), "SEARCH_KINDS" | "isSearchKind"> {}

/** The table of the search options and the schema derived from it. */
export interface SearchOptionsGroup extends Pick<
  typeof import("./search-options-descriptor.ts"),
  "SEARCH_OPTION_ROWS" | "deriveSearchInputSchema"
> {}

/** The serialized and printed forms of a result and a status. */
export interface SearchRenderGroup
  extends
    Pick<typeof import("./evidence-pack.ts"), "serializeEvidencePack">,
    Pick<
      typeof import("./explain-envelope.ts"),
      "EXPLAIN_OFF" | "explainEnvelope" | "retrievalTraceUnavailableReason"
    >,
    Pick<typeof import("./enrich.ts"), "projectScoreBreakdown">,
    Pick<
      typeof import("./serialize.ts"),
      | "serializeChunkWindowCensus"
      | "serializeEmbedderRecordCensus"
      | "serializeIndexStatus"
      | "serializePendingVectorCensus"
      | "serializeSearchCard"
      | "serializeStampMismatches"
      | "serializeVisibilityHonestyFinding"
    >,
    Pick<
      typeof import("./index-estimate.ts"),
      "describeIndexEstimate" | "estimateIndexBuild" | "formatEstimateBytes" | "readIndexCensus"
    >,
    Pick<
      typeof import("./retrieval-trail.ts"),
      "describeRetrievalDegradation" | "retrievalTrailEnvelope"
    >,
    Pick<typeof import("./types.ts"), "chunkWindowDiagnosticCode"> {}

/** The queries over memory records and the log. */
export interface SearchRecordsGroup extends Pick<
  typeof import("./query.ts"),
  | "BrainNotFoundError"
  | "queryByIds"
  | "queryByLogSince"
  | "queryByPreference"
  | "queryByRuleTopic"
  | "readAllLogEntries"
> {}

/** The index runs, their status and a parked index. */
export interface SearchIndexGroup
  extends
    Pick<
      typeof import("./indexer.ts"),
      | "embeddingSpendOf"
      | "embeddingTextGate"
      | "estimatePendingEmbeddingSpend"
      | "indexBehindCount"
      | "indexCheck"
      | "indexStatus"
      | "indexVault"
      | "parkedIndexStatus"
      | "reindexVault"
    >,
    Pick<typeof import("./parked-index.ts"), "describeKeptParkedIndex"> {}

/** The refresh of the index after a note write. */
export interface SearchFreshnessGroup extends Pick<
  typeof import("./post-write-refresh.ts"),
  "claimNoteWriteRefresh" | "noteRefreshOperations"
> {}

/** The parts of the index store a repair or a health check reads. */
export interface SearchStoreFilesGroup
  extends
    Pick<typeof import("./schema.ts"), "LATEST_SCHEMA_VERSION">,
    Pick<typeof import("./store/lifecycle.ts"), "runIntegrityCheck">,
    Pick<
      typeof import("./store/embedding-abi.ts"),
      | "EMBEDDING_ABI_FIX_COMMAND"
      | "contradictedAbiFields"
      | "peekEmbeddingAbiSync"
      | "runtimeEmbeddingAbi"
    >,
    Pick<typeof import("./store/vectors.ts"), "loadVecExtension">,
    Pick<typeof import("./store/sql.ts"), "nowIso">,
    Pick<typeof import("./brain-store/index-summary.ts"), "readStoreIndexSummary">,
    Pick<typeof import("./brain-store/changes-probe.ts"), "buildBrainChanges"> {}

/** Recall adequacy, the demand of queries, the reinforcement of a page and the retrieval plan. */
export interface SearchTelemetryGroup
  extends
    Pick<typeof import("./recall-adequacy.ts"), "assessRecallAdequacy">,
    Pick<
      typeof import("./query-demand.ts"),
      | "aggregateQueryDemand"
      | "recordQueryDemand"
      | "recordRecallAdequacyDemand"
      | "serializeQueryDemandReport"
    >,
    Pick<typeof import("./reinforce.ts"), "recordReinforce">,
    Pick<typeof import("./retrieval-plan.ts"), "buildRetrievalPlan" | "serializeRetrievalPlan"> {}

/** The recall benchmark, the tuning of ranking weights and the rerank evaluation. */
export interface SearchBenchGroup
  extends
    Pick<typeof import("./benchmark.ts"), "parseRecallBenchmarkDataset" | "runRecallBenchmark">,
    Pick<typeof import("./tuning.ts"), "tuneRecall">,
    Pick<typeof import("./tuning-store.ts"), "loadTunedParameters" | "resetTuning">,
    Pick<typeof import("./rerank-eval-gate.ts"), "runRerankEvalGate">,
    Pick<typeof import("./rerank-fit-check.ts"), "rerankFitCheck"> {}

/** The memory benchmark harness: its fixtures, phases, guards and suites. */
export interface SearchMemoryBenchGroup
  extends
    Pick<typeof import("./bench/fixture.ts"), "loadBenchFixture">,
    Pick<typeof import("./bench/guards.ts"), "BenchRefusalError">,
    Pick<typeof import("./bench/locomo.ts"), "loadLocomoFixture">,
    Pick<typeof import("./bench/longmemeval.ts"), "loadLongMemEvalFixture">,
    Pick<typeof import("./bench/phases.ts"), "runMemoryBench">,
    Pick<typeof import("./bench/replay.ts"), "loadReplayBenchFixture"> {}

/** The prices, sunsets, consent and probe of the providers. */
export interface SearchProvidersGroup
  extends
    Pick<
      typeof import("./embeddings/pricing.ts"),
      "EMBEDDING_PRICE_MODEL_KEY" | "EMBEDDING_PRICE_RATE_KEY" | "isEmbeddingPriceSource"
    >,
    Pick<
      typeof import("./embeddings/credential-report.ts"),
      "EMBEDDING_KEY_CONFIG" | "EMBEDDING_KEY_ENV"
    >,
    Pick<
      typeof import("./provider-consent.ts"),
      "providerConsentIsDeclined" | "resolveProviderConsent"
    >,
    Pick<typeof import("./provider-probe.ts"), "PROVIDER_PROBE">,
    Pick<
      typeof import("./embedding-spend.ts"),
      | "COST_GATE_KEY"
      | "EMBEDDING_GATE_REASON"
      | "FORCE_COST_FLAG"
      | "PRICE_UNKNOWN_LABEL"
      | "USD_DECIMALS"
      | "formatEstimatedUsd"
    >,
    Pick<typeof import("./near-duplicate-vectors.ts"), "storedVectorSimilarities"> {}

/** The unresolved link targets. */
export interface SearchLinksGroup extends Pick<
  typeof import("./dangling-targets.ts"),
  "DANGLING_SCAN" | "DANGLING_SCAN_DEFAULT_LIMIT" | "listDanglingTargets"
> {}

/** What a page names outside its private regions. */
export interface SearchOpenLinksGroup extends Pick<
  typeof import("./open-links.ts"),
  "openNamesOf"
> {}

/** The access events and the activation state. */
export interface SearchActivationGroup extends Pick<
  typeof import("./activation/store.ts"),
  | "ACCESS_EVENT_MAX_COUNT"
  | "ACCESS_EVENT_RETENTION_DAYS"
  | "computeActivationState"
  | "loadAccessEvents"
  | "sweepActivationEvents"
> {}

/** The index stamp of an attestation and the semantic relevance of beliefs. */
export interface SearchStampGroup
  extends
    Pick<typeof import("./attestation-index-stamp.ts"), "attestationIndexStampReader">,
    Pick<
      typeof import("./belief-semantic-load.ts"),
      "discloseSpentQuery" | "loadBeliefSemanticRelevance" | "spentQueryDisclosure"
    > {}

/** The text predicates and the parsed arguments of a query. */
export interface SearchTextGroup
  extends
    Pick<typeof import("./fts.ts"), "buildFtsMatch">,
    Pick<
      typeof import("./fts-match-mode.ts"),
      "FTS_MATCH_MODE" | "FTS_MATCH_MODES" | "isFtsMatchMode"
    >,
    Pick<
      typeof import("./disclosure-mode.ts"),
      "DISCLOSURE_MODE" | "DISCLOSURE_MODES" | "isDisclosureMode"
    >,
    Pick<typeof import("./property-filter.ts"), "parseDegreePredicate">,
    Pick<typeof import("./trigram-prefilter.ts"), "planTrigramPrefilter">,
    Pick<typeof import("./coverage.ts"), "isRareTerm">,
    Pick<typeof import("./with-timeout.ts"), "withTimeout">,
    Pick<
      typeof import("./structured-query.ts"),
      "parseStructuredRecallQueryDocument" | "structuredRecallQueryText"
    > {}

/** The walk over the pages of a vault. */
export interface SearchWalkGroup extends Pick<
  typeof import("./walker.ts"),
  "WALK_SCOPE_MEMBERS" | "walkVault"
> {}

/** The relation rows a schema blocks. */
export interface SearchBlockedRelationsGroup extends Pick<
  typeof import("./link-constraints.ts"),
  "readBlockedRelationRows"
> {}

/** The time bounds and the time range of a request. */
export interface SearchTimeRangeGroup extends Pick<
  typeof import("./time-range.ts"),
  "parseTimeBounds" | "resolveTimeRange"
> {}

/** The semantic capability of a configuration. */
export interface SearchCapabilityGroup extends Pick<
  typeof import("./capability-tier.ts"),
  | "SEMANTIC_CAPABILITY_CODE"
  | "resolveSemanticCapability"
  | "semanticCapabilityIsBlocked"
  | "semanticCapabilityLabel"
> {}

/** The expansion of a hit. */
export interface SearchExpansionGroup extends Pick<typeof import("./cards.ts"), "expandHit"> {}

/** The listings of the properties and of the comments of the notes. */
export interface SearchAnnotationsGroup extends Pick<
  typeof import("./annotations.ts"),
  "listComments" | "listProperties"
> {}

/** The recall for a file. */
export interface SearchFileRecallGroup extends Pick<
  typeof import("./file-recall.ts"),
  "fileContextRecall"
> {}

/** The reading plan over the link graph. */
export interface SearchReadPlanGroup extends Pick<
  typeof import("./graph-prepass.ts"),
  "planRead"
> {}

/** The gates that decide whether a request needs a recall. */
export interface SearchGatesGroup extends Pick<
  typeof import("./surfacing-gate.ts"),
  "evaluateGradedSurfacing" | "evaluateSurfacingGate"
> {}

/** The search over several vaults. */
export interface SearchCrossVaultGroup extends Pick<
  typeof import("./cross-vault.ts"),
  "searchAcrossVaults"
> {}

/** The watcher of the index. */
export interface SearchWatchGroup
  extends
    Pick<typeof import("./index-watch.ts"), "IndexWatchPlanner">,
    Pick<typeof import("./watch-runner.ts"), "IndexWatchRunner"> {}

/** The plan of the vector backfill. */
export interface SearchVectorBackfillGroup extends Pick<
  typeof import("./vector-backfill.ts"),
  "planVectorBackfill"
> {}

/** The state of the event time column and its printed forms. */
export interface SearchEventTimeGroup extends Pick<
  typeof import("./event-time-status.ts"),
  "eventTimeStatus" | "renderEventTimeStatus" | "serializeEventTimeStatus"
> {}

/** The setting aside of a parked index. */
export interface SearchSetAsideGroup extends Pick<
  typeof import("./parked-set-aside.ts"),
  "setAsideParkedIndex"
> {}

/** The plan of the event time backfill. */
export interface SearchEventBackfillGroup extends Pick<
  typeof import("./event-anchor-backfill.ts"),
  "planEventAnchorBackfill"
> {}

/** The registered providers and the embedding model presets. */
export interface SearchRegistriesGroup
  extends
    Pick<
      typeof import("./embeddings/registry.ts"),
      | "addProviderProfile"
      | "envKeyList"
      | "getProviderProfile"
      | "loadProviderRegistry"
      | "removeProviderProfile"
    >,
    Pick<
      typeof import("./embeddings/presets.ts"),
      "EMBEDDING_MODEL_PRESETS" | "RECOMMENDED_EMBEDDING_MODEL"
    >,
    Pick<
      typeof import("./rerank/registry.ts"),
      | "addRerankProviderProfile"
      | "getRerankProviderProfile"
      | "loadRerankRegistry"
      | "removeRerankProviderProfile"
    > {}

/** The feedback on recall and the learned weights. */
export interface SearchWeightsGroup
  extends
    Pick<
      typeof import("./feedback.ts"),
      | "LEARNED_WEIGHT_MAX"
      | "LEARNED_WEIGHT_MIN"
      | "loadFeedbackEvents"
      | "readLearnedWeights"
      | "resetLearnedWeights"
    >,
    Pick<typeof import("./feedback-capture.ts"), "captureRecallFeedback"> {}

/**
 * The read group of the store migration: the estimate of the index its dry
 * run prints, and the streams that become documents.
 */
export interface SearchMigrationReadsGroup
  extends
    Pick<typeof import("./brain-store/constants.ts"), "SEARCHABLE_STORE_STREAMS">,
    Pick<typeof import("./index-estimate.ts"), "estimateIndexBuild"> {}

/** The read group of a state move: whether a writer of an index is at work before the state moves. */
export interface SearchWriterLockGroup extends Pick<
  typeof import("./store/writer-lock.ts"),
  "isWriterLockHeld"
> {}

/** The diagnostics read group: what the checks of a brain read of the index and the endpoints. */
export interface SearchDiagnosticsGroup
  extends
    Pick<typeof import("./embedding-spend.ts"), "chunkHoldExclusion">,
    Pick<typeof import("./embeddings/http-util.ts"), "assertHttpEgressEndpoint">,
    Pick<typeof import("./embeddings/signature.ts"), "LOCAL_EMBEDDING_MODEL">,
    Pick<
      typeof import("./embeddings/sunset.ts"),
      | "EMBEDDING_SUNSET"
      | "EMBEDDING_SUNSET_SOURCE"
      | "EMBEDDING_SUNSET_SURVEY"
      | "EMBEDDING_SUNSET_SURVEY_HORIZON_DAYS"
      | "EMBEDDING_SUNSET_UNDETERMINED_REASON"
      | "classifyEmbeddingSunset"
    >,
    Pick<typeof import("./entities.ts"), "extractEntities">,
    Pick<typeof import("./freshen.ts"), "readFreshenState">,
    Pick<typeof import("./indexer.ts"), "readPendingVectorCensus">,
    Pick<typeof import("./recall-telemetry.ts"), "summarizeRecallTelemetry">,
    Pick<typeof import("./rerank/registry.ts"), "loadRerankRegistry">,
    Pick<typeof import("./rerank/sunset.ts"), "RERANK_SUNSET_SURVEY" | "classifyRerankSunset">,
    Pick<typeof import("./search-config.ts"), "resolveSearchConfig">,
    Pick<typeof import("./store/chunks.ts"), "heldChunkDocCensus">,
    Pick<typeof import("./store/counts.ts"), "staleBaseline">,
    Pick<typeof import("./store/state.ts"), "LAST_INDEXED_AT_STATE_KEY" | "withReadonlyIndex">,
    Pick<typeof import("./store/vectors.ts"), "staleEmbeddings"> {}

/** The groups of the search handle by name. */
export interface SearchGroups {
  config: SearchConfigGroup;
  delivery: SearchDeliveryGroup;
  recallTelemetry: SearchRecallTelemetryGroup;
  focus: SearchFocusGroup;
  packStamp: SearchPackStampGroup;
  lines: SearchLinesGroup;
  progress: SearchProgressGroup;
  maintenance: SearchMaintenanceGroup;
  store: SearchStoreGroup;
  storeRecords: SearchStoreRecordsGroup;
  gaps: SearchGapsGroup;
  ratchet: SearchRatchetGroup;
  embedding: SearchEmbeddingGroup;
  search: SearchSearchGroup;
  options: SearchOptionsGroup;
  render: SearchRenderGroup;
  records: SearchRecordsGroup;
  index: SearchIndexGroup;
  freshness: SearchFreshnessGroup;
  storeFiles: SearchStoreFilesGroup;
  telemetry: SearchTelemetryGroup;
  bench: SearchBenchGroup;
  memoryBench: SearchMemoryBenchGroup;
  providers: SearchProvidersGroup;
  links: SearchLinksGroup;
  openLinks: SearchOpenLinksGroup;
  activation: SearchActivationGroup;
  stamp: SearchStampGroup;
  text: SearchTextGroup;
  walk: SearchWalkGroup;
  blockedRelations: SearchBlockedRelationsGroup;
  timeRange: SearchTimeRangeGroup;
  capability: SearchCapabilityGroup;
  expansion: SearchExpansionGroup;
  annotations: SearchAnnotationsGroup;
  fileRecall: SearchFileRecallGroup;
  readPlan: SearchReadPlanGroup;
  gates: SearchGatesGroup;
  crossVault: SearchCrossVaultGroup;
  watch: SearchWatchGroup;
  vectorBackfill: SearchVectorBackfillGroup;
  eventTime: SearchEventTimeGroup;
  setAside: SearchSetAsideGroup;
  eventBackfill: SearchEventBackfillGroup;
  registries: SearchRegistriesGroup;
  weights: SearchWeightsGroup;
  diagnostics: SearchDiagnosticsGroup;
  migrationReads: SearchMigrationReadsGroup;
  writerLock: SearchWriterLockGroup;
}

/** The name of a group of the search handle. */
export type SearchGroupName = keyof SearchGroups;

/** The members of the named groups in one object. */
export type SearchGroupsOf<K extends SearchGroupName> = {
  [N in K]: (group: SearchGroups[N]) => void;
}[K] extends (group: infer G) => void
  ? G
  : never;

/** The search handle: every group is a member that loads its own files. */
export interface SearchHandle {
  config(): Promise<SearchConfigGroup>;
  delivery(): Promise<SearchDeliveryGroup>;
  recallTelemetry(): Promise<SearchRecallTelemetryGroup>;
  focus(): Promise<SearchFocusGroup>;
  packStamp(): Promise<SearchPackStampGroup>;
  lines(): Promise<SearchLinesGroup>;
  progress(): Promise<SearchProgressGroup>;
  maintenance(): Promise<SearchMaintenanceGroup>;
  store(): Promise<SearchStoreGroup>;
  storeRecords(): Promise<SearchStoreRecordsGroup>;
  gaps(): Promise<SearchGapsGroup>;
  ratchet(): Promise<SearchRatchetGroup>;
  embedding(): Promise<SearchEmbeddingGroup>;
  search(): Promise<SearchSearchGroup>;
  options(): Promise<SearchOptionsGroup>;
  render(): Promise<SearchRenderGroup>;
  records(): Promise<SearchRecordsGroup>;
  index(): Promise<SearchIndexGroup>;
  freshness(): Promise<SearchFreshnessGroup>;
  storeFiles(): Promise<SearchStoreFilesGroup>;
  telemetry(): Promise<SearchTelemetryGroup>;
  bench(): Promise<SearchBenchGroup>;
  memoryBench(): Promise<SearchMemoryBenchGroup>;
  providers(): Promise<SearchProvidersGroup>;
  links(): Promise<SearchLinksGroup>;
  openLinks(): Promise<SearchOpenLinksGroup>;
  activation(): Promise<SearchActivationGroup>;
  stamp(): Promise<SearchStampGroup>;
  text(): Promise<SearchTextGroup>;
  walk(): Promise<SearchWalkGroup>;
  blockedRelations(): Promise<SearchBlockedRelationsGroup>;
  timeRange(): Promise<SearchTimeRangeGroup>;
  capability(): Promise<SearchCapabilityGroup>;
  expansion(): Promise<SearchExpansionGroup>;
  annotations(): Promise<SearchAnnotationsGroup>;
  fileRecall(): Promise<SearchFileRecallGroup>;
  readPlan(): Promise<SearchReadPlanGroup>;
  gates(): Promise<SearchGatesGroup>;
  crossVault(): Promise<SearchCrossVaultGroup>;
  watch(): Promise<SearchWatchGroup>;
  vectorBackfill(): Promise<SearchVectorBackfillGroup>;
  eventTime(): Promise<SearchEventTimeGroup>;
  setAside(): Promise<SearchSetAsideGroup>;
  eventBackfill(): Promise<SearchEventBackfillGroup>;
  registries(): Promise<SearchRegistriesGroup>;
  weights(): Promise<SearchWeightsGroup>;
  diagnostics(): Promise<SearchDiagnosticsGroup>;
  migrationReads(): Promise<SearchMigrationReadsGroup>;
  writerLock(): Promise<SearchWriterLockGroup>;
  /** Load the named groups together and return their members in one object. */
  groups<K extends SearchGroupName>(...names: ReadonlyArray<K>): Promise<SearchGroupsOf<K>>;
}

/** Open the search handle. */
export function openSearch(): SearchHandle {
  const handle: SearchHandle = {
    async config(): Promise<SearchConfigGroup> {
      const searchConfig = await import("./search-config.ts");
      return {
        SEARCH_CONFIG_MEMBERS: searchConfig.SEARCH_CONFIG_MEMBERS,
        resolveCredentialContext: searchConfig.resolveCredentialContext,
        resolveSearchConfig: searchConfig.resolveSearchConfig,
        searchConfigNeeds: searchConfig.searchConfigNeeds,
      };
    },
    async delivery(): Promise<SearchDeliveryGroup> {
      const [recallHint, surfacingKey] = await Promise.all([
        import("./recall-hint.ts"),
        import("./surfacing-key.ts"),
      ]);
      return {
        deriveRecallHint: recallHint.deriveRecallHint,
        computeSurfacingKey: surfacingKey.computeSurfacingKey,
      };
    },
    async recallTelemetry(): Promise<SearchRecallTelemetryGroup> {
      const recallTelemetry = await import("./recall-telemetry.ts");
      return {
        RECALL_SIGNALS_UNMEASURED_CARDS: recallTelemetry.RECALL_SIGNALS_UNMEASURED_CARDS,
        deriveRecallSignals: recallTelemetry.deriveRecallSignals,
        emitRecallTelemetry: recallTelemetry.emitRecallTelemetry,
        recallTelemetryEnvelope: recallTelemetry.recallTelemetryEnvelope,
        summarizeRecallTelemetry: recallTelemetry.summarizeRecallTelemetry,
      };
    },
    async focus(): Promise<SearchFocusGroup> {
      const sessionFocus = await import("./session-focus.ts");
      return {
        clearSessionFocus: sessionFocus.clearSessionFocus,
        normalizeSessionFocus: sessionFocus.normalizeSessionFocus,
        readActiveSessionFocus: sessionFocus.readActiveSessionFocus,
        readSessionFocus: sessionFocus.readSessionFocus,
        scoreSessionFocusTarget: sessionFocus.scoreSessionFocusTarget,
        sessionFocusIsActive: sessionFocus.sessionFocusIsActive,
        sessionFocusPath: sessionFocus.sessionFocusPath,
        writeSessionFocus: sessionFocus.writeSessionFocus,
      };
    },
    async packStamp(): Promise<SearchPackStampGroup> {
      const packStamp = await import("./pack-stamp.ts");
      return {
        PACK_STAMP_READ_MEMBERS: packStamp.PACK_STAMP_READ_MEMBERS,
        buildPackStamp: packStamp.buildPackStamp,
        packStampTokens: packStamp.packStampTokens,
      };
    },
    async lines(): Promise<SearchLinesGroup> {
      const [lineNumbering, snippetWindow] = await Promise.all([
        import("./line-numbering.ts"),
        import("./snippet-window.ts"),
      ]);
      return {
        charSpanToLineSpan: lineNumbering.charSpanToLineSpan,
        formatLinePointer: lineNumbering.formatLinePointer,
        parseLinePointer: lineNumbering.parseLinePointer,
        ELLIPSIS: snippetWindow.ELLIPSIS,
        HEAD_WINDOW_START: snippetWindow.HEAD_WINDOW_START,
        NO_MATCH_OFFSET: snippetWindow.NO_MATCH_OFFSET,
        alignToCodePointStart: snippetWindow.alignToCodePointStart,
        caseInsensitiveIndex: snippetWindow.caseInsensitiveIndex,
        markWindow: snippetWindow.markWindow,
        matchOffset: snippetWindow.matchOffset,
        snippetAround: snippetWindow.snippetAround,
        windowStartWithin: snippetWindow.windowStartWithin,
      };
    },
    async progress(): Promise<SearchProgressGroup> {
      const buildProgress = await import("./build-progress.ts");
      return {
        indexBuildDetails: buildProgress.indexBuildDetails,
        readIndexBuild: buildProgress.readIndexBuild,
      };
    },
    async maintenance(): Promise<SearchMaintenanceGroup> {
      const [freshen, selfHeal, indexRepair, writerLock] = await Promise.all([
        import("./freshen.ts"),
        import("./self-heal.ts"),
        import("./index-repair.ts"),
        import("./store/writer-lock.ts"),
      ]);
      return {
        freshenStatus: freshen.freshenStatus,
        maybeFreshenIndex: freshen.maybeFreshenIndex,
        recordFreshenOutcome: freshen.recordFreshenOutcome,
        releaseFreshen: freshen.releaseFreshen,
        renderFreshenStatus: freshen.renderFreshenStatus,
        serializeFreshenStatus: freshen.serializeFreshenStatus,
        settleFreshenPending: freshen.settleFreshenPending,
        healIndex: selfHeal.healIndex,
        owesRepairBeyondUpgrade: indexRepair.owesRepairBeyondUpgrade,
        planIndexRepair: indexRepair.planIndexRepair,
        WRITER_LEASE_BLOCKING_BUDGET_MS: writerLock.WRITER_LEASE_BLOCKING_BUDGET_MS,
        acquireWriterLock: writerLock.acquireWriterLock,
        isWriterLockHeld: writerLock.isWriterLockHeld,
        keepWriterLeasesFresh: writerLock.keepWriterLeasesFresh,
      };
    },
    async store(): Promise<SearchStoreGroup> {
      const store = await import("./store.ts");
      return {
        Store: store.Store,
      };
    },
    async storeRecords(): Promise<SearchStoreRecordsGroup> {
      const [location, constants, state, brainRecords] = await Promise.all([
        import("../store/index-location.ts"),
        import("./brain-store/constants.ts"),
        import("./store/state.ts"),
        import("./store/brain-records.ts"),
      ]);
      return {
        probeIndexedStore: location.probeIndexedStore,
        storeIndexPath: location.storeIndexPath,
        SEARCH_SOURCES: constants.SEARCH_SOURCES,
        STORE_INDEX_GENERATION_KEY: constants.STORE_INDEX_GENERATION_KEY,
        isSearchSource: constants.isSearchSource,
        EMBEDDING_VEC_VERSION_STATE_KEY: state.EMBEDDING_VEC_VERSION_STATE_KEY,
        INTEGRITY_CHECKED_AT_STATE_KEY: state.INTEGRITY_CHECKED_AT_STATE_KEY,
        INTEGRITY_FAULT_STATE_KEY: state.INTEGRITY_FAULT_STATE_KEY,
        LAST_INDEXED_AT_STATE_KEY: state.LAST_INDEXED_AT_STATE_KEY,
        deleteState: state.deleteState,
        describeUnreadableIndex: state.describeUnreadableIndex,
        getState: state.getState,
        setState: state.setState,
        getRecord: brainRecords.getRecord,
        headSeq: brainRecords.headSeq,
        ownRecordsTail: brainRecords.ownRecordsTail,
      };
    },
    async gaps(): Promise<SearchGapsGroup> {
      const [gapLoop, gapRecall] = await Promise.all([
        import("./gaps/gap-loop.ts"),
        import("./gaps/gap-recall.ts"),
      ]);
      return {
        autoCloseRecalledGaps: gapLoop.autoCloseRecalledGaps,
        promoteGapsToTasks: gapLoop.promoteGapsToTasks,
        GAP_RECALL_MAX_ROWS: gapRecall.GAP_RECALL_MAX_ROWS,
        gapScopedRecallRetriever: gapRecall.gapScopedRecallRetriever,
      };
    },
    async ratchet(): Promise<SearchRatchetGroup> {
      const linkRatchet = await import("./link-ratchet.ts");
      return {
        DANGLING_LINK_DEFINITION: linkRatchet.DANGLING_LINK_DEFINITION,
        LINK_RATCHET_FIX_COMMAND: linkRatchet.LINK_RATCHET_FIX_COMMAND,
        judgeSubject: linkRatchet.judgeSubject,
        measureFromIndex: linkRatchet.measureFromIndex,
        measureVault: linkRatchet.measureVault,
        parseCeiling: linkRatchet.parseCeiling,
        serializeCeiling: linkRatchet.serializeCeiling,
      };
    },
    async embedding(): Promise<SearchEmbeddingGroup> {
      const provider = await import("./embeddings/provider.ts");
      return {
        makeProvider: provider.makeProvider,
      };
    },
    async search(): Promise<SearchSearchGroup> {
      const [search, outcome, request, propertyPushdown] = await Promise.all([
        import("./search.ts"),
        import("./pipeline/outcome.ts"),
        import("./pipeline/request.ts"),
        import("./property-pushdown.ts"),
      ]);
      return {
        search: search.search,
        corpusVerdictAtReach: outcome.corpusVerdictAtReach,
        probeRetrievalCorpus: outcome.probeRetrievalCorpus,
        SEARCH_LIMIT_MAX: request.SEARCH_LIMIT_MAX,
        SEARCH_LIMIT_MIN: request.SEARCH_LIMIT_MIN,
        SEARCH_KINDS: propertyPushdown.SEARCH_KINDS,
        isSearchKind: propertyPushdown.isSearchKind,
      };
    },
    async options(): Promise<SearchOptionsGroup> {
      const searchOptionsDescriptor = await import("./search-options-descriptor.ts");
      return {
        SEARCH_OPTION_ROWS: searchOptionsDescriptor.SEARCH_OPTION_ROWS,
        deriveSearchInputSchema: searchOptionsDescriptor.deriveSearchInputSchema,
      };
    },
    async render(): Promise<SearchRenderGroup> {
      const [
        evidencePack,
        explainEnvelope,
        enrich,
        serialize,
        indexEstimate,
        retrievalTrail,
        types,
      ] = await Promise.all([
        import("./evidence-pack.ts"),
        import("./explain-envelope.ts"),
        import("./enrich.ts"),
        import("./serialize.ts"),
        import("./index-estimate.ts"),
        import("./retrieval-trail.ts"),
        import("./types.ts"),
      ]);
      return {
        serializeEvidencePack: evidencePack.serializeEvidencePack,
        EXPLAIN_OFF: explainEnvelope.EXPLAIN_OFF,
        explainEnvelope: explainEnvelope.explainEnvelope,
        retrievalTraceUnavailableReason: explainEnvelope.retrievalTraceUnavailableReason,
        projectScoreBreakdown: enrich.projectScoreBreakdown,
        serializeChunkWindowCensus: serialize.serializeChunkWindowCensus,
        serializeEmbedderRecordCensus: serialize.serializeEmbedderRecordCensus,
        serializeIndexStatus: serialize.serializeIndexStatus,
        serializePendingVectorCensus: serialize.serializePendingVectorCensus,
        serializeSearchCard: serialize.serializeSearchCard,
        serializeStampMismatches: serialize.serializeStampMismatches,
        serializeVisibilityHonestyFinding: serialize.serializeVisibilityHonestyFinding,
        describeIndexEstimate: indexEstimate.describeIndexEstimate,
        estimateIndexBuild: indexEstimate.estimateIndexBuild,
        formatEstimateBytes: indexEstimate.formatEstimateBytes,
        readIndexCensus: indexEstimate.readIndexCensus,
        describeRetrievalDegradation: retrievalTrail.describeRetrievalDegradation,
        retrievalTrailEnvelope: retrievalTrail.retrievalTrailEnvelope,
        chunkWindowDiagnosticCode: types.chunkWindowDiagnosticCode,
      };
    },
    async records(): Promise<SearchRecordsGroup> {
      const query = await import("./query.ts");
      return {
        BrainNotFoundError: query.BrainNotFoundError,
        queryByLogSince: query.queryByLogSince,
        queryByIds: query.queryByIds,
        queryByPreference: query.queryByPreference,
        queryByRuleTopic: query.queryByRuleTopic,
        readAllLogEntries: query.readAllLogEntries,
      };
    },
    async index(): Promise<SearchIndexGroup> {
      const [indexer, parkedIndex] = await Promise.all([
        import("./indexer.ts"),
        import("./parked-index.ts"),
      ]);
      return {
        embeddingSpendOf: indexer.embeddingSpendOf,
        embeddingTextGate: indexer.embeddingTextGate,
        estimatePendingEmbeddingSpend: indexer.estimatePendingEmbeddingSpend,
        indexBehindCount: indexer.indexBehindCount,
        indexCheck: indexer.indexCheck,
        indexStatus: indexer.indexStatus,
        indexVault: indexer.indexVault,
        reindexVault: indexer.reindexVault,
        describeKeptParkedIndex: parkedIndex.describeKeptParkedIndex,
        parkedIndexStatus: indexer.parkedIndexStatus,
      };
    },
    async freshness(): Promise<SearchFreshnessGroup> {
      const postWriteRefresh = await import("./post-write-refresh.ts");
      return {
        claimNoteWriteRefresh: postWriteRefresh.claimNoteWriteRefresh,
        noteRefreshOperations: postWriteRefresh.noteRefreshOperations,
      };
    },
    async storeFiles(): Promise<SearchStoreFilesGroup> {
      const [schema, lifecycle, embeddingAbi, vectors, sql, indexSummary, changesProbe] =
        await Promise.all([
          import("./schema.ts"),
          import("./store/lifecycle.ts"),
          import("./store/embedding-abi.ts"),
          import("./store/vectors.ts"),
          import("./store/sql.ts"),
          import("./brain-store/index-summary.ts"),
          import("./brain-store/changes-probe.ts"),
        ]);
      return {
        LATEST_SCHEMA_VERSION: schema.LATEST_SCHEMA_VERSION,
        runIntegrityCheck: lifecycle.runIntegrityCheck,
        EMBEDDING_ABI_FIX_COMMAND: embeddingAbi.EMBEDDING_ABI_FIX_COMMAND,
        contradictedAbiFields: embeddingAbi.contradictedAbiFields,
        peekEmbeddingAbiSync: embeddingAbi.peekEmbeddingAbiSync,
        runtimeEmbeddingAbi: embeddingAbi.runtimeEmbeddingAbi,
        loadVecExtension: vectors.loadVecExtension,
        nowIso: sql.nowIso,
        readStoreIndexSummary: indexSummary.readStoreIndexSummary,
        buildBrainChanges: changesProbe.buildBrainChanges,
      };
    },
    async telemetry(): Promise<SearchTelemetryGroup> {
      const [recallAdequacy, queryDemand, reinforce, retrievalPlan] = await Promise.all([
        import("./recall-adequacy.ts"),
        import("./query-demand.ts"),
        import("./reinforce.ts"),
        import("./retrieval-plan.ts"),
      ]);
      return {
        assessRecallAdequacy: recallAdequacy.assessRecallAdequacy,
        aggregateQueryDemand: queryDemand.aggregateQueryDemand,
        recordQueryDemand: queryDemand.recordQueryDemand,
        recordRecallAdequacyDemand: queryDemand.recordRecallAdequacyDemand,
        serializeQueryDemandReport: queryDemand.serializeQueryDemandReport,
        recordReinforce: reinforce.recordReinforce,
        buildRetrievalPlan: retrievalPlan.buildRetrievalPlan,
        serializeRetrievalPlan: retrievalPlan.serializeRetrievalPlan,
      };
    },
    async bench(): Promise<SearchBenchGroup> {
      const [benchmark, tuning, tuningStore, rerankEvalGate, rerankFitCheck] = await Promise.all([
        import("./benchmark.ts"),
        import("./tuning.ts"),
        import("./tuning-store.ts"),
        import("./rerank-eval-gate.ts"),
        import("./rerank-fit-check.ts"),
      ]);
      return {
        parseRecallBenchmarkDataset: benchmark.parseRecallBenchmarkDataset,
        runRecallBenchmark: benchmark.runRecallBenchmark,
        tuneRecall: tuning.tuneRecall,
        loadTunedParameters: tuningStore.loadTunedParameters,
        resetTuning: tuningStore.resetTuning,
        runRerankEvalGate: rerankEvalGate.runRerankEvalGate,
        rerankFitCheck: rerankFitCheck.rerankFitCheck,
      };
    },
    async memoryBench(): Promise<SearchMemoryBenchGroup> {
      const [fixture, guards, locomo, longmemeval, phases, replay] = await Promise.all([
        import("./bench/fixture.ts"),
        import("./bench/guards.ts"),
        import("./bench/locomo.ts"),
        import("./bench/longmemeval.ts"),
        import("./bench/phases.ts"),
        import("./bench/replay.ts"),
      ]);
      return {
        loadBenchFixture: fixture.loadBenchFixture,
        BenchRefusalError: guards.BenchRefusalError,
        loadLocomoFixture: locomo.loadLocomoFixture,
        loadLongMemEvalFixture: longmemeval.loadLongMemEvalFixture,
        runMemoryBench: phases.runMemoryBench,
        loadReplayBenchFixture: replay.loadReplayBenchFixture,
      };
    },
    async providers(): Promise<SearchProvidersGroup> {
      const [
        pricing,
        credentialReport,
        providerConsent,
        providerProbe,
        embeddingSpend,
        nearDuplicateVectors,
      ] = await Promise.all([
        import("./embeddings/pricing.ts"),
        import("./embeddings/credential-report.ts"),
        import("./provider-consent.ts"),
        import("./provider-probe.ts"),
        import("./embedding-spend.ts"),
        import("./near-duplicate-vectors.ts"),
      ]);
      return {
        EMBEDDING_PRICE_MODEL_KEY: pricing.EMBEDDING_PRICE_MODEL_KEY,
        EMBEDDING_PRICE_RATE_KEY: pricing.EMBEDDING_PRICE_RATE_KEY,
        isEmbeddingPriceSource: pricing.isEmbeddingPriceSource,
        EMBEDDING_KEY_CONFIG: credentialReport.EMBEDDING_KEY_CONFIG,
        EMBEDDING_KEY_ENV: credentialReport.EMBEDDING_KEY_ENV,
        providerConsentIsDeclined: providerConsent.providerConsentIsDeclined,
        resolveProviderConsent: providerConsent.resolveProviderConsent,
        PROVIDER_PROBE: providerProbe.PROVIDER_PROBE,
        COST_GATE_KEY: embeddingSpend.COST_GATE_KEY,
        EMBEDDING_GATE_REASON: embeddingSpend.EMBEDDING_GATE_REASON,
        FORCE_COST_FLAG: embeddingSpend.FORCE_COST_FLAG,
        PRICE_UNKNOWN_LABEL: embeddingSpend.PRICE_UNKNOWN_LABEL,
        USD_DECIMALS: embeddingSpend.USD_DECIMALS,
        formatEstimatedUsd: embeddingSpend.formatEstimatedUsd,
        storedVectorSimilarities: nearDuplicateVectors.storedVectorSimilarities,
      };
    },
    async links(): Promise<SearchLinksGroup> {
      const danglingTargets = await import("./dangling-targets.ts");
      return {
        DANGLING_SCAN: danglingTargets.DANGLING_SCAN,
        DANGLING_SCAN_DEFAULT_LIMIT: danglingTargets.DANGLING_SCAN_DEFAULT_LIMIT,
        listDanglingTargets: danglingTargets.listDanglingTargets,
      };
    },
    async openLinks(): Promise<SearchOpenLinksGroup> {
      const openLinks = await import("./open-links.ts");
      return {
        openNamesOf: openLinks.openNamesOf,
      };
    },
    async activation(): Promise<SearchActivationGroup> {
      const store = await import("./activation/store.ts");
      return {
        ACCESS_EVENT_MAX_COUNT: store.ACCESS_EVENT_MAX_COUNT,
        ACCESS_EVENT_RETENTION_DAYS: store.ACCESS_EVENT_RETENTION_DAYS,
        computeActivationState: store.computeActivationState,
        loadAccessEvents: store.loadAccessEvents,
        sweepActivationEvents: store.sweepActivationEvents,
      };
    },
    async stamp(): Promise<SearchStampGroup> {
      const [attestationIndexStamp, beliefSemanticLoad] = await Promise.all([
        import("./attestation-index-stamp.ts"),
        import("./belief-semantic-load.ts"),
      ]);
      return {
        attestationIndexStampReader: attestationIndexStamp.attestationIndexStampReader,
        discloseSpentQuery: beliefSemanticLoad.discloseSpentQuery,
        loadBeliefSemanticRelevance: beliefSemanticLoad.loadBeliefSemanticRelevance,
        spentQueryDisclosure: beliefSemanticLoad.spentQueryDisclosure,
      };
    },
    async text(): Promise<SearchTextGroup> {
      const [
        fts,
        ftsMatchMode,
        disclosureMode,
        propertyFilter,
        trigramPrefilter,
        coverage,
        withTimeout,
        structuredQuery,
      ] = await Promise.all([
        import("./fts.ts"),
        import("./fts-match-mode.ts"),
        import("./disclosure-mode.ts"),
        import("./property-filter.ts"),
        import("./trigram-prefilter.ts"),
        import("./coverage.ts"),
        import("./with-timeout.ts"),
        import("./structured-query.ts"),
      ]);
      return {
        buildFtsMatch: fts.buildFtsMatch,
        FTS_MATCH_MODE: ftsMatchMode.FTS_MATCH_MODE,
        FTS_MATCH_MODES: ftsMatchMode.FTS_MATCH_MODES,
        isFtsMatchMode: ftsMatchMode.isFtsMatchMode,
        DISCLOSURE_MODE: disclosureMode.DISCLOSURE_MODE,
        DISCLOSURE_MODES: disclosureMode.DISCLOSURE_MODES,
        isDisclosureMode: disclosureMode.isDisclosureMode,
        parseDegreePredicate: propertyFilter.parseDegreePredicate,
        planTrigramPrefilter: trigramPrefilter.planTrigramPrefilter,
        isRareTerm: coverage.isRareTerm,
        withTimeout: withTimeout.withTimeout,
        parseStructuredRecallQueryDocument: structuredQuery.parseStructuredRecallQueryDocument,
        structuredRecallQueryText: structuredQuery.structuredRecallQueryText,
      };
    },
    async walk(): Promise<SearchWalkGroup> {
      const walker = await import("./walker.ts");
      return {
        WALK_SCOPE_MEMBERS: walker.WALK_SCOPE_MEMBERS,
        walkVault: walker.walkVault,
      };
    },
    async blockedRelations(): Promise<SearchBlockedRelationsGroup> {
      const linkConstraints = await import("./link-constraints.ts");
      return {
        readBlockedRelationRows: linkConstraints.readBlockedRelationRows,
      };
    },
    async timeRange(): Promise<SearchTimeRangeGroup> {
      const timeRange = await import("./time-range.ts");
      return {
        parseTimeBounds: timeRange.parseTimeBounds,
        resolveTimeRange: timeRange.resolveTimeRange,
      };
    },
    async capability(): Promise<SearchCapabilityGroup> {
      const capabilityTier = await import("./capability-tier.ts");
      return {
        SEMANTIC_CAPABILITY_CODE: capabilityTier.SEMANTIC_CAPABILITY_CODE,
        resolveSemanticCapability: capabilityTier.resolveSemanticCapability,
        semanticCapabilityIsBlocked: capabilityTier.semanticCapabilityIsBlocked,
        semanticCapabilityLabel: capabilityTier.semanticCapabilityLabel,
      };
    },
    async expansion(): Promise<SearchExpansionGroup> {
      const cards = await import("./cards.ts");
      return {
        expandHit: cards.expandHit,
      };
    },
    async annotations(): Promise<SearchAnnotationsGroup> {
      const annotations = await import("./annotations.ts");
      return {
        listComments: annotations.listComments,
        listProperties: annotations.listProperties,
      };
    },
    async fileRecall(): Promise<SearchFileRecallGroup> {
      const fileRecall = await import("./file-recall.ts");
      return {
        fileContextRecall: fileRecall.fileContextRecall,
      };
    },
    async readPlan(): Promise<SearchReadPlanGroup> {
      const graphPrepass = await import("./graph-prepass.ts");
      return {
        planRead: graphPrepass.planRead,
      };
    },
    async gates(): Promise<SearchGatesGroup> {
      const surfacingGate = await import("./surfacing-gate.ts");
      return {
        evaluateGradedSurfacing: surfacingGate.evaluateGradedSurfacing,
        evaluateSurfacingGate: surfacingGate.evaluateSurfacingGate,
      };
    },
    async crossVault(): Promise<SearchCrossVaultGroup> {
      const crossVault = await import("./cross-vault.ts");
      return {
        searchAcrossVaults: crossVault.searchAcrossVaults,
      };
    },
    async watch(): Promise<SearchWatchGroup> {
      const [indexWatch, watchRunner] = await Promise.all([
        import("./index-watch.ts"),
        import("./watch-runner.ts"),
      ]);
      return {
        IndexWatchPlanner: indexWatch.IndexWatchPlanner,
        IndexWatchRunner: watchRunner.IndexWatchRunner,
      };
    },
    async vectorBackfill(): Promise<SearchVectorBackfillGroup> {
      const vectorBackfill = await import("./vector-backfill.ts");
      return {
        planVectorBackfill: vectorBackfill.planVectorBackfill,
      };
    },
    async eventTime(): Promise<SearchEventTimeGroup> {
      const eventTimeStatus = await import("./event-time-status.ts");
      return {
        eventTimeStatus: eventTimeStatus.eventTimeStatus,
        renderEventTimeStatus: eventTimeStatus.renderEventTimeStatus,
        serializeEventTimeStatus: eventTimeStatus.serializeEventTimeStatus,
      };
    },
    async setAside(): Promise<SearchSetAsideGroup> {
      const parkedSetAside = await import("./parked-set-aside.ts");
      return {
        setAsideParkedIndex: parkedSetAside.setAsideParkedIndex,
      };
    },
    async eventBackfill(): Promise<SearchEventBackfillGroup> {
      const eventAnchorBackfill = await import("./event-anchor-backfill.ts");
      return {
        planEventAnchorBackfill: eventAnchorBackfill.planEventAnchorBackfill,
      };
    },
    async registries(): Promise<SearchRegistriesGroup> {
      const [embeddingsRegistry, presets, rerankRegistry] = await Promise.all([
        import("./embeddings/registry.ts"),
        import("./embeddings/presets.ts"),
        import("./rerank/registry.ts"),
      ]);
      return {
        addProviderProfile: embeddingsRegistry.addProviderProfile,
        envKeyList: embeddingsRegistry.envKeyList,
        getProviderProfile: embeddingsRegistry.getProviderProfile,
        loadProviderRegistry: embeddingsRegistry.loadProviderRegistry,
        removeProviderProfile: embeddingsRegistry.removeProviderProfile,
        EMBEDDING_MODEL_PRESETS: presets.EMBEDDING_MODEL_PRESETS,
        RECOMMENDED_EMBEDDING_MODEL: presets.RECOMMENDED_EMBEDDING_MODEL,
        addRerankProviderProfile: rerankRegistry.addRerankProviderProfile,
        getRerankProviderProfile: rerankRegistry.getRerankProviderProfile,
        loadRerankRegistry: rerankRegistry.loadRerankRegistry,
        removeRerankProviderProfile: rerankRegistry.removeRerankProviderProfile,
      };
    },
    async weights(): Promise<SearchWeightsGroup> {
      const [feedback, feedbackCapture] = await Promise.all([
        import("./feedback.ts"),
        import("./feedback-capture.ts"),
      ]);
      return {
        LEARNED_WEIGHT_MAX: feedback.LEARNED_WEIGHT_MAX,
        LEARNED_WEIGHT_MIN: feedback.LEARNED_WEIGHT_MIN,
        loadFeedbackEvents: feedback.loadFeedbackEvents,
        readLearnedWeights: feedback.readLearnedWeights,
        resetLearnedWeights: feedback.resetLearnedWeights,
        captureRecallFeedback: feedbackCapture.captureRecallFeedback,
      };
    },
    async diagnostics(): Promise<SearchDiagnosticsGroup> {
      const [
        embeddingSpend,
        embeddingsHttpUtil,
        embeddingsSignature,
        embeddingsSunset,
        entities,
        freshen,
        indexer,
        recallTelemetry,
        rerankRegistry,
        rerankSunset,
        searchConfig,
        storeChunks,
        storeCounts,
        storeState,
        storeVectors,
      ] = await Promise.all([
        import("./embedding-spend.ts"),
        import("./embeddings/http-util.ts"),
        import("./embeddings/signature.ts"),
        import("./embeddings/sunset.ts"),
        import("./entities.ts"),
        import("./freshen.ts"),
        import("./indexer.ts"),
        import("./recall-telemetry.ts"),
        import("./rerank/registry.ts"),
        import("./rerank/sunset.ts"),
        import("./search-config.ts"),
        import("./store/chunks.ts"),
        import("./store/counts.ts"),
        import("./store/state.ts"),
        import("./store/vectors.ts"),
      ]);
      return {
        chunkHoldExclusion: embeddingSpend.chunkHoldExclusion,
        assertHttpEgressEndpoint: embeddingsHttpUtil.assertHttpEgressEndpoint,
        LOCAL_EMBEDDING_MODEL: embeddingsSignature.LOCAL_EMBEDDING_MODEL,
        EMBEDDING_SUNSET: embeddingsSunset.EMBEDDING_SUNSET,
        EMBEDDING_SUNSET_SOURCE: embeddingsSunset.EMBEDDING_SUNSET_SOURCE,
        EMBEDDING_SUNSET_SURVEY: embeddingsSunset.EMBEDDING_SUNSET_SURVEY,
        EMBEDDING_SUNSET_SURVEY_HORIZON_DAYS: embeddingsSunset.EMBEDDING_SUNSET_SURVEY_HORIZON_DAYS,
        EMBEDDING_SUNSET_UNDETERMINED_REASON: embeddingsSunset.EMBEDDING_SUNSET_UNDETERMINED_REASON,
        classifyEmbeddingSunset: embeddingsSunset.classifyEmbeddingSunset,
        extractEntities: entities.extractEntities,
        readFreshenState: freshen.readFreshenState,
        readPendingVectorCensus: indexer.readPendingVectorCensus,
        summarizeRecallTelemetry: recallTelemetry.summarizeRecallTelemetry,
        loadRerankRegistry: rerankRegistry.loadRerankRegistry,
        RERANK_SUNSET_SURVEY: rerankSunset.RERANK_SUNSET_SURVEY,
        classifyRerankSunset: rerankSunset.classifyRerankSunset,
        resolveSearchConfig: searchConfig.resolveSearchConfig,
        heldChunkDocCensus: storeChunks.heldChunkDocCensus,
        staleBaseline: storeCounts.staleBaseline,
        LAST_INDEXED_AT_STATE_KEY: storeState.LAST_INDEXED_AT_STATE_KEY,
        withReadonlyIndex: storeState.withReadonlyIndex,
        staleEmbeddings: storeVectors.staleEmbeddings,
      };
    },
    async migrationReads(): Promise<SearchMigrationReadsGroup> {
      const [constants, indexEstimate] = await Promise.all([
        import("./brain-store/constants.ts"),
        import("./index-estimate.ts"),
      ]);
      return {
        SEARCHABLE_STORE_STREAMS: constants.SEARCHABLE_STORE_STREAMS,
        estimateIndexBuild: indexEstimate.estimateIndexBuild,
      };
    },
    async writerLock(): Promise<SearchWriterLockGroup> {
      const writerLock = await import("./store/writer-lock.ts");
      return {
        isWriterLockHeld: writerLock.isWriterLockHeld,
      };
    },
    async groups<K extends SearchGroupName>(
      ...names: ReadonlyArray<K>
    ): Promise<SearchGroupsOf<K>> {
      const loaded = await Promise.all(names.map((name) => handle[name]()));
      return Object.assign({}, ...loaded) as SearchGroupsOf<K>;
    },
  };
  return handle;
}
