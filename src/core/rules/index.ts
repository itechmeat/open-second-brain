/**
 * The door of `core/rules`: the pinned value and type inventory measured on the merged base,
 * plus the names the lifecycle replay takes through the door as stated contract additions.
 */
export { computeActiveBudgetPressure } from "./active-budget-pressure.ts";
export { budgetActiveBodyContent, wholeBodyCut } from "./active-budget.ts";
export type { BodyCut, BudgetedBody } from "./active-budget.ts";
export {
  activeDigestPathForRead,
  legacyActiveIsStale,
  readActiveForReader,
  readerNarrowsActive,
  regenerateActive,
  regenerateActiveQuiet,
  renderActiveForReader,
} from "./active.ts";
export type {
  ActiveReaderOptions,
  RegenerateActiveOptions,
  RegenerateActiveResult,
} from "./active.ts";
export {
  BrainPreferenceNotFoundError,
  appendApplyEvidence,
  applyEvidencePrivacy,
  isApplyEvidenceTargetPresent,
} from "./apply-evidence.ts";
export type { AppendApplyEvidenceInput, AppendApplyEvidenceOptions } from "./apply-evidence.ts";
export { buildCaptureBoundary } from "./capture-boundary.ts";
export type { CaptureBoundary, SessionCaptureDecision } from "./capture-boundary.ts";
export type { RuleCallerPort, RuleClaimsPort } from "./claims-port.ts";
export { readCommitmentTier, validateCommitmentTier } from "./commitment.ts";
export {
  compiledDigestPath,
  digestCacheRoot,
  digestsRenderedOnDemand,
} from "./compiled-digest-path.ts";
export { BAND_RANK, computeConfidence, rebandConfidence } from "./confidence.ts";
export {
  DeadLetterError,
  deadLetterPath,
  isDeadLetterLane,
  listDeadLetters,
  readDeadLetter,
} from "./dead-letter.ts";
export type { DeadLetterPayload, DeadLetterRecord } from "./dead-letter.ts";
export { privateEvidenceCounts, readEvidenceDays } from "./evidence-read.ts";
export type { EvidenceDay } from "./evidence-read.ts";
export { matchEvidenceForSlug } from "./evidence.ts";
export type { CollectEvidenceOptions, CollectedEvidence } from "./evidence.ts";
export {
  EXPIRATION_CLEAR,
  EXPIRATION_REFUSAL_CODE,
  EXPIRATION_REFUSAL_CODES,
  ExpirationTargetNotFoundError,
  ExpirationValueError,
  InvalidExpirationTargetError,
  setExpiration,
} from "./expiration-set.ts";
export type { SetExpirationResult } from "./expiration-set.ts";
export { filterExpired, isExpired, normalizeExpirationDate } from "./expiration.ts";
export {
  EXTRACT_MINING_TOMBSTONE_SKIP_REASON,
  extractPrefilterActive,
  planExtractSignalsPrefiltered,
  recordExtractPrefilterCommit,
  resolveExtractPrefilterConfig,
} from "./extract-signals-prefilter.ts";
export {
  ExtractSignalsError,
  buildMiningStep,
  commitExtractedSignals,
  selectMinedTurns,
} from "./extract-signals.ts";
export type { CommitExtractedSignalsResult, ExtractedSignalItem } from "./extract-signals.ts";
export { classifyDurability, resolveDurabilityDenylist } from "./gates/durability.ts";
export { readRemovalMarker, sameVaultPath } from "./gates/legacy-archive.ts";
export {
  DEFAULT_DESTRUCTIVE_BLAST_RADIUS,
  classifyRecoverability,
} from "./gates/recoverability.ts";
export type { DestructiveBlastRadius, RecoverabilityVerdict } from "./gates/recoverability.ts";
export { isExempt, repairKey } from "./gates/repair-key.ts";
export {
  DEFAULT_ROLE_TOKENS,
  loadVaultMap,
  resolveRoleToken,
  resolveTokens,
} from "./gates/role-tokens.ts";
export {
  inVault,
  isInViewFolder,
  viewFolderRefusalFor,
  viewFolderRefusalWith,
} from "./gates/view-guard.ts";
export {
  VIEW_ABOUT_ME_PAGE,
  VIEW_DECISIONS_DIR,
  VIEW_DECISIONS_PAGE,
  VIEW_HISTORY_DIR,
  VIEW_PROJECTS_DIR,
  VIEW_PULSE_PAGE,
  VIEW_REPORTS_DIR,
  VIEW_RULES_PAGE,
  VIEW_SOURCES_DIR,
  VIEW_TOPIC_ARCHIVE_PAGE,
  VIEW_TOPIC_ARCHIVE_SUFFIX_SPACED,
  VIEW_TOPIC_PAGE,
} from "./gates/view-names.ts";
export {
  RESERVED_DEVICE_NAME_RE,
  isRetiringPageShape,
  isTopicArchivePage,
  isTopicMainPage,
  pageFileInside,
  retiringPageFile,
  topicPageNames,
} from "./gates/view-paths.ts";
export {
  LESSONS_APPROVALS_FILE,
  LESSON_PROMOTION_BLOCKED,
  currentApprovalFor,
  gatherLessonsPromotionInputs,
  lessonApprovalCounts,
  lessonIdsInBlockBody,
  lessonPromotionCandidates,
  lessonsApprovalsPath,
  lessonsBlockLimit,
  markLessonPromoted,
  planLessonsBlock,
  readLessonApprovals,
  recordLessonApproval,
  renderLessonsBlockWithDrops,
} from "./lessons-promotion.ts";
export type {
  LessonApprovalCounts,
  LessonApprovalRow,
  LessonPromotionCandidate,
  LessonsBlockPlan,
  RenderedLessonsBlock,
} from "./lessons-promotion.ts";
export {
  LESSON_STANCE,
  LESSON_TIER,
  computeLessons,
  lessonsDigestPathForRead,
  regenerateLessons,
  regenerateLessonsQuiet,
  renderLessonsForReader,
} from "./lessons.ts";
export type {
  ComputeLessonsOptions,
  LessonEntry,
  LessonStance,
  LessonTier,
  RegenerateLessonsOptions,
  RegenerateLessonsResult,
} from "./lessons.ts";
export { CorrectionError, correct } from "./lifecycle/correction.ts";
export { curatorSlices } from "./lifecycle/curator.ts";
export type { CuratorEntry } from "./lifecycle/curator.ts";
export { readEditHistory, renderEditHistory } from "./lifecycle/edit-history.ts";
export { memoryIdOfStoreRef } from "./lifecycle/memory-target.ts";
export {
  PAGE_LIFECYCLE,
  isMergeResolved,
  mergePointerLookup,
  readMergedInto,
} from "./lifecycle/page-axes.ts";
export type { MergePointerLookup, PageLifecycle } from "./lifecycle/page-axes.ts";
export {
  CODEC_ESC,
  CODEC_ESC_LITERAL,
  CODEC_VERSION,
  compress,
  expand,
} from "./lifecycle/session-codec.ts";
export type { SignalArchivePlan, SignalRecord } from "./lifecycle/signal-records.ts";
export { TemporalReplaceError, temporalReplace } from "./lifecycle/temporal-replace.ts";
export { buildChainLookup } from "./lifecycle/tombstone-read.ts";
export {
  TombstoneError,
  resolveChainTipInVault,
  supersede,
  tombstone,
} from "./lifecycle/tombstone.ts";
export {
  storePreferenceRecords,
  storeRetiredRecords,
  storeSignalRecords,
} from "./memory-page-records.ts";
export {
  INBOX_FOLDER_STATES,
  UNSTAGED_STATES,
  legacyMemoryPage,
  memoryFolderPages,
  memoryFromStore,
  memoryPageExists,
  memoryPageNamed,
  memoryRecordReads,
  memorySource,
  signalPageRaw,
  storeMemoryPage,
  storeMemoryPageAt,
  storeMemoryPages,
  storeMemoryRead,
  storePageInPreferenceFolders,
  storePagesIn,
  storeRecordPages,
} from "./memory-pages.ts";
export type { MemoryFolder, MemoryPage, MemoryPageKind, StoreMemoryPage } from "./memory-pages.ts";
export { JACCARD_MERGE_SUGGEST_THRESHOLD, findMergeCandidates } from "./merge-candidates.ts";
export { BrainMergeError, mergePreferences } from "./merge.ts";
export { computeMostApplied } from "./most-applied.ts";
export { PREF_AUDIT_GRAMMAR, readPrefAudit, renderPrefAudit } from "./pref-audit.ts";
export { preferencePageProse } from "./preference-body.ts";
export {
  existingPreferencePageText,
  rewriteStorePreference,
  routePreferencePage,
  storePreferencePages,
  writePreferencePageText,
} from "./preference-page-write.ts";
export type { StorePreferencePage } from "./preference-page-write.ts";
export { resolvePreferenceProvenance } from "./preference-provenance.ts";
export type { SessionRefOrigin, SignalSessionRefLookup } from "./preference-provenance.ts";
export {
  PREFERENCE_TEXT_FIELD,
  isRetiredEntry,
  preferenceLockTarget,
  preferencesStoreOnly,
  storePreferenceEntry,
} from "./preference-store.ts";
export {
  BRAIN_COLLISION_KIND,
  BrainCollisionError,
  noRevisionRewind,
  writePreferenceTxn,
} from "./preference-txn.ts";
export {
  BrainStatusFolderMismatchError,
  DERIVED_FIELDS,
  loadPreference,
  moveToRetired,
  normalizeDerivedKeys,
  parsePinned,
  parsePreference,
  parsePreferenceMeta,
  parseRetired,
  parseRetiredMeta,
  preferenceFromStoreEntry,
  preferencePageBody,
  preferencePresence,
  preferencePrivacy,
  preferenceStoreRecords,
  resolvePreferenceSlug,
  resolvedOwnerFor,
  storeFieldsOf,
  storePreferenceMeta,
  withPreferenceProse,
  wouldRewritePreference,
  writePreference,
} from "./preference.ts";
export type { WritePreferenceInput } from "./preference.ts";
export {
  PREFERENCE_ID_PREFIX,
  collectPreferencePages,
  collectPreferences,
  formatOwnerScopeWarning,
  listPreferenceFiles,
  resolveOwnerScopeDelivery,
} from "./preferences-collect.ts";
export type { OwnerScopeDelivery } from "./preferences-collect.ts";
export { buildRetentionReview, summarizeRetention } from "./retention.ts";
export type { RetentionReviewReport } from "./retention.ts";
export {
  RETIRE_SIBLING_TRIGGER_REASONS,
  compareRetireSiblings,
  planRetireSiblings,
  retireSiblingPool,
} from "./retire-siblings.ts";
export type { RetireSibling } from "./retire-siblings.ts";
export {
  CLASSIFY_BATCH_MAX,
  ClassifyError,
  classifyRules,
  holdBackMisfiled,
  listUnclassified,
  ownerWordsOf,
  unclassifiedIds,
} from "./rule-classify.ts";
export type { ClassifyItem } from "./rule-classify.ts";
export { isShownVersion, ruleStateFields, shownNow, withRuleState } from "./rule-state-place.ts";
export type { CheckedRuleEntry } from "./rule-state-place.ts";
export { projectKey, subjectPlacement } from "./rule-subject-place.ts";
export { readRuleSubjects } from "./rule-subject-store.ts";
export type { RuleSubjectRead } from "./rule-subject-store.ts";
export {
  readRuleSummary,
  ruleSessionLines,
  ruleSummaryOf,
  writeRuleSummary,
} from "./rule-subject-summary.ts";
export {
  RuleSubjectRefusedError,
  checkSubject,
  recordSubject,
  strikeLimitOf,
  subjectOf,
} from "./rule-subject-write.ts";
export type { SubjectWrite } from "./rule-subject-write.ts";
export {
  PERSON_FACETS,
  RULE_ABOUT,
  RULE_QUARANTINE_KIND,
  RULE_SUBJECT_KIND,
  activeStrikes,
  foldRuleSubjects,
  heldBackFromAboutMe,
  holdsOwnerSentence,
  knownProjects,
  movedAt,
  movedAuthority,
  namedProject,
  personRuleProblem,
  ruleStrikes,
  strikeGateRemedy,
} from "./rule-subject.ts";
export type { PersonFacet, RuleSubject, RuleSubjectInput } from "./rule-subject.ts";
export { scopedRuleKey } from "./scoped-rule-key.ts";
export {
  HARNESS_IDS,
  SCOPED_RULES_HEADER,
  SCOPED_RULES_MAX_CHARS_DEFAULT,
  SCOPED_RULES_NOTICE_RESERVE,
  SCOPED_RULE_AXES,
  isHarnessId,
  readScopedRules,
} from "./scoped-rules.ts";
export type { HarnessId, ScopedRuleIdentity, ScopedRules } from "./scoped-rules.ts";
export { minedTurnsHash, readSessionMiningLedger } from "./session-mining-ledger.ts";
export type { MinedTurnMaterial, SessionMiningEntry } from "./session-mining-ledger.ts";
export { recordMiningSurvey } from "./session-mining-surveys.ts";
export {
  mirrorNote,
  mirrorReportFields,
  mirrorSignal,
  resolveSharedNamespace,
} from "./shared-namespace.ts";
export type { MirrorOutcome } from "./shared-namespace.ts";
export { archiveEnabled, planSignalArchive, selectArchivableSignals } from "./signal-archive.ts";
export {
  InvalidSignalIdError,
  SignalAlreadyRetiredError,
  SignalNotFoundError,
  retireSignal,
} from "./signal-retire.ts";
export {
  removeStoreSignal,
  routeSignalState,
  signalsStoreOnly,
  writeStoreSignalStates,
} from "./signal-state.ts";
export {
  FACT_ROUTE_HOST,
  parseSignal,
  parseSignalPage,
  parseStoreSignal,
  resolveEffectiveScope,
  signalRecordExists,
  writeSignal,
} from "./signal.ts";
export type { WriteSignalOptions } from "./signal.ts";
export {
  OperatorRuleTargetError,
  clearOperatorRules,
  readOperatorRules,
  writeOperatorRules,
} from "./standing-rules-write.ts";
export type { OperatorRuleTarget } from "./standing-rules-write.ts";
export {
  StandingRulesWriteRefusedError,
  assertStandingRulesNotTargeted,
  readStandingRules,
  renderStandingRules,
  renderStandingRulesFailure,
} from "./standing-rules.ts";
export type { StandingRules } from "./standing-rules.ts";
export { assessRuleQuality } from "./trust/assess-rule-quality.ts";
export { computeTrustVerdict } from "./trust/compute-trust-verdict.ts";
export { computeVerificationDelta } from "./trust/compute-verification-delta.ts";
export type {
  VerificationDeltaEntry,
  VerificationDeltaSummaryCounts,
} from "./trust/compute-verification-delta.ts";
export { checkInstructionFileCeiling } from "./trust/instruction-file-ceiling.ts";
export type {
  ActionCategory,
  ActionItem,
  MaintenanceCollectError,
  MaintenanceCollectSignal,
  OperatorSummaryMaintenance,
} from "./trust/maintenance-action.ts";
export { buildOperatorSummary, renderOperatorSummaryMarkdown } from "./trust/operator-summary.ts";
export type { OperatorDreamSummary, SummaryDoctorPass } from "./trust/operator-summary.ts";
export { OWNER_SCOPE_WRITES_KEY, refuseCrossOwnerWrite } from "./trust/owner-write-gate.ts";
export {
  RETRIEVAL_TRUST_EXCLUSION_REASON,
  SEARCH_TRUST_GATE_MODE,
  SEARCH_TRUST_GATE_MODE_CONFIG,
  SEARCH_TRUST_GATE_MODE_ENV,
  classifyRetrievalTrust,
  collectTrustGateRefusals,
  isSearchTrustGateMode,
  resolveSearchTrustGateLegacyEnabled,
  trustGateAdjuster,
} from "./trust/retrieval-gate.ts";
export type { SearchTrustGateMode } from "./trust/retrieval-gate.ts";
export {
  RETRIEVAL_TRUST_REFUSAL_LANE,
  buildMemoryTrustAssessment,
  buildRetrievalDecisionTrace,
} from "./trust/retrieval-receipts.ts";
export type { RetrievalTrustRefusal } from "./trust/retrieval-receipts.ts";
export { BRAIN_ROLES } from "./trust/role.ts";
export {
  DEFAULT_BEGIN_MARKER,
  DEFAULT_END_MARKER,
  RULES_BLOCK_ID,
  RULES_BLOCK_MARKERS,
} from "./trust/rules-block-id.ts";
export type { RulesBlockId } from "./trust/rules-block-id.ts";
export { applySelfApprovalGuardrail } from "./trust/self-approval-guardrail.ts";
export {
  INTAKE_TRUST,
  UNTRUSTED_SOURCE_FRONTMATTER_KEY,
  hasUntrustedSourceMarker,
  sourceContentHashFrontmatter,
  untrustedSourceFrontmatter,
} from "./trust/untrusted-provenance.ts";
export type { IntakeTrust } from "./trust/untrusted-provenance.ts";
export {
  WriteRefusedError,
  decideWriteDisposition,
  refuseDocumentDeny,
  substrateSubject,
} from "./write-disposition.ts";
export type { ResolveWriteDispositionOptions, WriteSubject } from "./write-disposition.ts";
