/**
 * The door of `core/rules`: the opener of the rules handle, the types of
 * its groups and the type inventory. Every operation is a member of a
 * group the handle loads on demand.
 */
export { openRules } from "./open.ts";
export type {
  RulesGroupName,
  RulesGroups,
  RulesGroupsOf,
  RulesHandle,
  RulesUpkeepScanGroup,
  RulesUpkeepRecordsGroup,
  RulesUpkeepWorkGroup,
  RulesUpkeepRecoveryGroup,
  RulesDiagnosticReadsGroup,
  RulesDiagnosticWorkGroup,
  RulesCaptureGroup,
  RulesChecksGroup,
  RulesChoiceGroup,
  RulesEvidenceFiguresGroup,
  RulesDigestsGroup,
  RulesEvidenceGroup,
  RulesExpiryGroup,
  RulesExtractionGroup,
  RulesFactsGroup,
  RulesDocumentDenyGroup,
  RulesGatesGroup,
  RulesEditHistoryGroup,
  RulesLifecycleGroup,
  RulesMirrorGroup,
  RulesPageRecordsGroup,
  RulesPagesGroup,
  RulesPreferencePagesGroup,
  RulesPreferencesGroup,
  RulesPrefilterGroup,
  RulesRetrievalGroup,
  RulesPersonRulesGroup,
  RulesPinnedReadGroup,
  RulesPreferenceTextGroup,
  RulesDreamPassGroup,
  RulesDreamScanGroup,
  RulesRecordReadsGroup,
  RulesRestoreGroup,
  RulesRestoreReadsGroup,
  RulesSignalsGroup,
  RulesStandingGroup,
  RulesSubjectsGroup,
  RulesTrustGroup,
  RulesVaultMapGroup,
} from "./open.ts";
export type { BodyCut, BudgetedBody } from "./active-budget.ts";
export type {
  ActiveReaderOptions,
  RegenerateActiveOptions,
  RegenerateActiveResult,
} from "./active.ts";
export type { AppendApplyEvidenceInput, AppendApplyEvidenceOptions } from "./apply-evidence.ts";
export type { CaptureBoundary, SessionCaptureDecision } from "./capture-boundary.ts";
export type { RuleCallerPort, RuleClaimsPort } from "./claims-port.ts";
export type { ChosenDigests, ProjectTable, RuleReader, RuleReceiver } from "./rule-choice.ts";
export type { EvidenceFigures, EvidenceRow, RuleShown } from "./confidence.ts";
export type { DeadLetterPayload, DeadLetterRecord } from "./dead-letter.ts";
export type { EvidenceDay } from "./evidence-read.ts";
export type { CollectEvidenceOptions, CollectedEvidence } from "./evidence.ts";
export type { SetExpirationResult } from "./expiration-set.ts";
export type { CommitExtractedSignalsResult, ExtractedSignalItem } from "./extract-signals.ts";
export type { DestructiveBlastRadius, RecoverabilityVerdict } from "./gates/recoverability.ts";
export type {
  LessonApprovalCounts,
  LessonApprovalRow,
  LessonPromotionCandidate,
  LessonsBlockPlan,
  RenderedLessonsBlock,
} from "./lessons-promotion.ts";
export type {
  ComputeLessonsOptions,
  LessonEntry,
  LessonStance,
  LessonTier,
  RegenerateLessonsOptions,
  RegenerateLessonsResult,
} from "./lessons.ts";
export type { CuratorEntry } from "./lifecycle/curator.ts";
export type { SignalArchivePlan, SignalRecord } from "./lifecycle/signal-records.ts";
export type { MemoryFolder, MemoryPage, MemoryPageKind, StoreMemoryPage } from "./memory-pages.ts";
export type { StorePreferencePage } from "./preference-page-write.ts";
export type { SessionRefOrigin, SignalSessionRefLookup } from "./preference-provenance.ts";
export type { PreferencePlanReads, WritePreferenceInput } from "./preference.ts";
export type { OwnerScopeDelivery } from "./preferences-collect.ts";
export type { RestoreOutcome, RestoreRuleOptions, RuleRestore, RuleRetirement } from "./restore.ts";
export type { RetentionReviewReport } from "./retention.ts";
export type { RetireSibling } from "./retire-siblings.ts";
export type { ClassifyItem } from "./rule-classify.ts";
export type { CheckedRuleEntry } from "./rule-state-place.ts";
export type { RuleSubjectRead } from "./rule-subject-store.ts";
export type { SubjectWrite } from "./rule-subject-write.ts";
export type { PersonFacet, RuleSubject, RuleSubjectInput } from "./rule-subject.ts";
export type { HarnessId, ScopedRuleIdentity, ScopedRules } from "./scoped-rules.ts";
export type { MinedTurnMaterial, SessionMiningEntry } from "./session-mining-ledger.ts";
export type { WriteSignalOptions } from "./signal.ts";
export type { OperatorRuleTarget } from "./standing-rules-write.ts";
export type { StandingRules } from "./standing-rules.ts";
export type {
  VerificationDeltaEntry,
  VerificationDeltaSummaryCounts,
} from "./trust/compute-verification-delta.ts";
export type {
  ActionCategory,
  ActionItem,
  MaintenanceCollectError,
  MaintenanceCollectSignal,
  OperatorSummaryMaintenance,
} from "./trust/maintenance-action.ts";
export type { OperatorDreamSummary, SummaryDoctorPass } from "./trust/operator-summary.ts";
export type { RankAdjustExclusion, RankAdjustVerdict } from "./trust/rank-verdict.ts";
export type { RetrievalTrustRefusal } from "./trust/retrieval-receipts.ts";
export type { IntakeTrust } from "./trust/untrusted-provenance.ts";
export type { ResolveWriteDispositionOptions, WriteSubject } from "./write-disposition.ts";
export type { WriteDispositionPolicy } from "./write-disposition.ts";
