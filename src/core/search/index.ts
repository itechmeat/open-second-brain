/**
 * The door of `core/search`: the opener of the search handle, the types of
 * its groups, the type inventory, and the values a table, a schema or a
 * constant of another module reads while its file is loaded. Every other
 * value is a member of a group the handle loads on demand.
 */
export { openSearch } from "./open.ts";
export type {
  SearchGroupName,
  SearchGroups,
  SearchGroupsOf,
  SearchHandle,
  SearchDiagnosticsGroup,
  SearchActivationGroup,
  SearchAnnotationsGroup,
  SearchBenchGroup,
  SearchBlockedRelationsGroup,
  SearchCapabilityGroup,
  SearchConfigGroup,
  SearchCrossVaultGroup,
  SearchDeliveryGroup,
  SearchEmbeddingGroup,
  SearchEventBackfillGroup,
  SearchEventTimeGroup,
  SearchExpansionGroup,
  SearchFileRecallGroup,
  SearchFocusGroup,
  SearchFreshnessGroup,
  SearchGapsGroup,
  SearchGatesGroup,
  SearchIndexGroup,
  SearchLinesGroup,
  SearchLinksGroup,
  SearchOpenLinksGroup,
  SearchMaintenanceGroup,
  SearchMemoryBenchGroup,
  SearchMigrationReadsGroup,
  SearchOptionsGroup,
  SearchPackStampGroup,
  SearchProgressGroup,
  SearchProvidersGroup,
  SearchRatchetGroup,
  SearchReadPlanGroup,
  SearchRecallTelemetryGroup,
  SearchRecordsGroup,
  SearchRegistriesGroup,
  SearchRenderGroup,
  SearchSearchGroup,
  SearchSetAsideGroup,
  SearchStampGroup,
  SearchStoreFilesGroup,
  SearchStoreGroup,
  SearchStoreRecordsGroup,
  SearchTelemetryGroup,
  SearchTextGroup,
  SearchTimeRangeGroup,
  SearchVectorBackfillGroup,
  SearchWalkGroup,
  SearchWatchGroup,
  SearchWeightsGroup,
  SearchWriterLockGroup,
} from "./open.ts";
export { EMBEDDING_QUOTA_MESSAGE, SEARCH_ERROR_CODES, SearchError } from "./search-error.ts";
export {
  CHANGES_DEFAULT_LIMIT,
  CHANGES_MAX_LIMIT,
  LONGMEMEVAL_SUITE_NAME,
  RECALL_INJECT_MAX_NOTES,
  RETRIEVAL_DEGRADATION,
  RETRIEVAL_DEGRADATION_CODES,
  RETRIEVAL_TRAIL_KEY,
  SEMANTIC_VECTOR_CODE,
  SURFACING_ADMISSION_FLOORS,
} from "./vocabulary.ts";
export type { BeliefSemanticRelevance } from "./belief-semantic-load.ts";
export type { BenchHost } from "./bench/phases.ts";
export type {
  BenchPinnedKnobs,
  BenchReport,
  BenchSampleRequest,
  BenchSuiteLoad,
  BenchSuiteLoadOptions,
  BenchSuiteRegistration,
} from "./bench/types.ts";
export type { RecallBenchmarkQueryResult, RecallBenchmarkReport } from "./benchmark.ts";
export type { BrainChangesView } from "./brain-store/changes-probe.ts";
export type { DanglingScanResult } from "./dangling-targets.ts";
export type { EmbeddingGateReason } from "./embedding-spend.ts";
export type { EmbeddingProvider } from "./embeddings/contract.ts";
export type { EmbeddingModelPreset } from "./embeddings/presets.ts";
export type { EmbeddingPriceSource } from "./embeddings/pricing.ts";
export type { EventAnchorBackfillResult } from "./event-anchor-backfill.ts";
export type { EventTimeStatus } from "./event-time-status.ts";
export type { ExplainRequest } from "./explain-envelope.ts";
export type { LearnedWeights } from "./feedback.ts";
export type { FreshenDecision, FreshenStatus } from "./freshen.ts";
export type { IndexCensus } from "./index-estimate.ts";
export type { EmbeddingSpendPreview, IndexVaultOptions } from "./indexer.ts";
export type {
  LinkRatchetCeiling,
  LinkRatchetMeasurement,
  LinkRatchetUnmeasurableReason,
  LinkRatchetVerdict,
} from "./link-ratchet.ts";
export type { MaintenanceSpendReceipt } from "./maintenance-spend-receipt.ts";
export type { StoredVectorSimilarity, StoredVectorStatus } from "./near-duplicate-vectors.ts";
export type { PackStampReads } from "./pack-stamp.ts";
export type { ParkedIndexStatus, ParkedIndexTarget } from "./parked-index.ts";
export type { DegreePredicate } from "./property-filter.ts";
export type { QueryByTopicOptions, RecordReads } from "./query.ts";
export type { RecallHintInput } from "./recall-hint.ts";
export type {
  RecallQualitySignals,
  RecallSignalsUnmeasured,
  RecallTelemetryOptions,
} from "./recall-telemetry.ts";
export type {
  RecallAbstainReason,
  RecallCandidate,
  RecallInjectDecision,
  RecallInjectDecisionModelInfo,
  RecallInjectFilter,
  RecallInjectFilterInput,
  RecallInjectFilterMode,
  RecallInjectFilterVerdict,
  RecallInjectOptions,
  RecallInjectedNote,
  RecallResultSet,
  RecallRetriever,
  RecallRetrieverFilter,
  RecallSliceOutcome,
} from "./recall-types.ts";
export type { RerankDelta, RerankEvalGateResult } from "./rerank-eval-gate.ts";
export type { BrainSearchResult, DuplicatePassageLocation } from "./search-result.ts";
export type { Store } from "./store.ts";
export type { EmbeddingSunsetSurvey, EmbeddingSunsetVerdict } from "./embeddings/sunset.ts";
export type { ChunkHoldExclusion, HeldChunkDocRow } from "./store/chunks.ts";
export type { DocumentInput } from "./store/documents.ts";
export type { KeywordHit } from "./store/keyword.ts";
export type { SurfacingKeyDecision } from "./surfacing-key.ts";
export type { TimeBounds } from "./time-range.ts";
export type {
  ChunkWindowCensus,
  CredentialSourceReport,
  EmbedderRecordCensus,
  IndexCheckReport,
  IndexStats,
  IndexStatusSnapshot,
  PendingVectorCensus,
  QueryIntent,
  ReindexStartInput,
  ResolvedEmbeddingConfig,
  ResolvedRerankConfig,
  ResolvedSearchConfig,
  SearchConfigOperations,
  SearchLaneTiming,
  SearchOutcome,
  SearchSessionFocus,
  VisibilityHonestyFinding,
} from "./types.ts";
export type { VectorBackfillResult } from "./vector-backfill.ts";
export type { RetrievalDegradationCode } from "./vocabulary.ts";
export type { WalkScope } from "./walker.ts";
