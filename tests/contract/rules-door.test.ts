/**
 * The public surface of the door of `core/rules`: the door exports the
 * opener `openRules` and type names only, each type forwarded from the
 * file that declares it in a whole type statement. Every value the rule
 * lifecycle door exported is a member of exactly one group of the rules
 * handle; `GROUP_FILES` pins the files each group loads and `INVENTORY`
 * the members each file contributes, each member the identical binding
 * its file declares.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript-api";

import { sourcePath, sourceProgram } from "../helpers/source-program.ts";

setDefaultTimeout(60_000);
const REPO = resolve(import.meta.dir, "..", "..");
const DOOR = join(REPO, "src", "core", "rules", "index.ts");

interface Forwarded {
  readonly values: ReadonlyArray<string>;
  readonly types: ReadonlyArray<string>;
}

const INVENTORY: Readonly<Record<string, Forwarded>> = {
  "./active-budget-pressure.ts": { values: ["computeActiveBudgetPressure"], types: [] },
  "./active-budget.ts": {
    values: ["budgetActiveBodyContent", "wholeBodyCut"],
    types: ["BodyCut", "BudgetedBody"],
  },
  "./active.ts": {
    values: [
      "activeDigestPathForRead",
      "legacyActiveIsStale",
      "readActiveForReader",
      "readerNarrowsActive",
      "regenerateActive",
      "regenerateActiveQuiet",
      "renderActiveForReader",
    ],
    types: ["ActiveReaderOptions", "RegenerateActiveOptions", "RegenerateActiveResult"],
  },
  "./apply-evidence.ts": {
    values: [
      "BrainPreferenceNotFoundError",
      "appendApplyEvidence",
      "applyEvidencePrivacy",
      "isApplyEvidenceTargetPresent",
    ],
    types: ["AppendApplyEvidenceInput", "AppendApplyEvidenceOptions"],
  },
  "./capture-boundary.ts": {
    values: ["buildCaptureBoundary"],
    types: ["CaptureBoundary", "SessionCaptureDecision"],
  },
  "./claims-port.ts": { values: [], types: ["RuleCallerPort", "RuleClaimsPort"] },
  "./commitment.ts": { values: ["readCommitmentTier", "validateCommitmentTier"], types: [] },
  "./compiled-digest-path.ts": {
    values: ["compiledDigestPath", "digestCacheRoot", "digestsRenderedOnDemand"],
    types: [],
  },
  "./confidence.ts": {
    values: ["BAND_RANK", "computeConfidence", "evidenceShown", "rebandConfidence"],
    types: ["EvidenceFigures", "EvidenceRow", "RuleShown"],
  },
  "./dead-letter.ts": {
    values: [
      "DeadLetterError",
      "deadLetterPath",
      "isDeadLetterLane",
      "listDeadLetters",
      "readDeadLetter",
    ],
    types: ["DeadLetterPayload", "DeadLetterRecord"],
  },
  "./evidence-read.ts": {
    values: ["privateEvidenceCounts", "readEvidenceDays", "readStoreEvidence"],
    types: ["EvidenceDay"],
  },
  "./evidence.ts": {
    values: ["matchEvidenceForSlug"],
    types: ["CollectEvidenceOptions", "CollectedEvidence"],
  },
  "./expiration-set.ts": {
    values: [
      "EXPIRATION_CLEAR",
      "EXPIRATION_REFUSAL_CODE",
      "EXPIRATION_REFUSAL_CODES",
      "ExpirationTargetNotFoundError",
      "ExpirationValueError",
      "InvalidExpirationTargetError",
      "setExpiration",
    ],
    types: ["SetExpirationResult"],
  },
  "./expiration.ts": {
    values: ["filterExpired", "isExpired", "normalizeExpirationDate"],
    types: [],
  },
  "./extract-signals-prefilter.ts": {
    values: [
      "EXTRACT_MINING_TOMBSTONE_SKIP_REASON",
      "extractPrefilterActive",
      "planExtractSignalsPrefiltered",
      "recordExtractPrefilterCommit",
      "resolveExtractPrefilterConfig",
    ],
    types: [],
  },
  "./extract-signals.ts": {
    values: [
      "ExtractSignalsError",
      "buildMiningStep",
      "commitExtractedSignals",
      "selectMinedTurns",
    ],
    types: ["CommitExtractedSignalsResult", "ExtractedSignalItem"],
  },
  "./gates/durability.ts": {
    values: ["classifyDurability", "resolveDurabilityDenylist"],
    types: [],
  },
  "./gates/legacy-archive.ts": { values: ["readRemovalMarker", "sameVaultPath"], types: [] },
  "./gates/recoverability.ts": {
    values: ["DEFAULT_DESTRUCTIVE_BLAST_RADIUS", "classifyRecoverability"],
    types: ["DestructiveBlastRadius", "RecoverabilityVerdict"],
  },
  "./gates/repair-key.ts": { values: ["isExempt", "repairKey"], types: [] },
  "./gates/role-tokens.ts": {
    values: ["DEFAULT_ROLE_TOKENS", "loadVaultMap", "resolveRoleToken", "resolveTokens"],
    types: [],
  },
  "./gates/view-guard.ts": {
    values: ["inVault", "isInViewFolder", "viewFolderRefusalFor", "viewFolderRefusalWith"],
    types: [],
  },
  "./lessons-promotion.ts": {
    values: [
      "LESSONS_APPROVALS_FILE",
      "LESSON_PROMOTION_BLOCKED",
      "currentApprovalFor",
      "gatherLessonsPromotionInputs",
      "lessonApprovalCounts",
      "lessonIdsInBlockBody",
      "lessonPromotionCandidates",
      "lessonsApprovalsPath",
      "lessonsBlockLimit",
      "markLessonPromoted",
      "planLessonsBlock",
      "readLessonApprovals",
      "recordLessonApproval",
      "renderLessonsBlockWithDrops",
    ],
    types: [
      "LessonApprovalCounts",
      "LessonApprovalRow",
      "LessonPromotionCandidate",
      "LessonsBlockPlan",
      "RenderedLessonsBlock",
    ],
  },
  "./lessons.ts": {
    values: [
      "LESSON_STANCE",
      "LESSON_TIER",
      "computeLessons",
      "lessonsDigestPathForRead",
      "regenerateLessons",
      "regenerateLessonsQuiet",
      "renderLessonsForReader",
    ],
    types: [
      "ComputeLessonsOptions",
      "LessonEntry",
      "LessonStance",
      "LessonTier",
      "RegenerateLessonsOptions",
      "RegenerateLessonsResult",
    ],
  },
  "./lifecycle/correction.ts": { values: ["CorrectionError", "correct"], types: [] },
  "./lifecycle/curator.ts": { values: ["curatorSlices"], types: ["CuratorEntry"] },
  "./lifecycle/edit-history.ts": { values: ["readEditHistory", "renderEditHistory"], types: [] },
  "./lifecycle/memory-target.ts": { values: ["memoryIdOfStoreRef"], types: [] },
  "./lifecycle/signal-records.ts": { values: [], types: ["SignalArchivePlan", "SignalRecord"] },
  "./lifecycle/temporal-replace.ts": {
    values: ["TemporalReplaceError", "temporalReplace"],
    types: [],
  },
  "./lifecycle/tombstone-read.ts": { values: ["buildChainLookup"], types: [] },
  "./lifecycle/tombstone.ts": {
    values: ["TombstoneError", "resolveChainTipInVault", "supersede", "tombstone"],
    types: [],
  },
  "./memory-page-records.ts": {
    values: ["storePreferenceRecords", "storeRetiredRecords", "storeSignalRecords"],
    types: [],
  },
  "./memory-pages.ts": {
    values: [
      "INBOX_FOLDER_STATES",
      "UNSTAGED_STATES",
      "legacyMemoryPage",
      "memoryFolderPages",
      "memoryFromStore",
      "memoryPageExists",
      "memoryPageNamed",
      "memoryRecordReads",
      "memorySource",
      "signalPageRaw",
      "storeMemoryPage",
      "storeMemoryPageAt",
      "storeMemoryPages",
      "storeMemoryRead",
      "storePageInPreferenceFolders",
      "storePagesIn",
      "storeRecordPages",
    ],
    types: ["MemoryFolder", "MemoryPage", "MemoryPageKind", "StoreMemoryPage"],
  },
  "./merge-candidates.ts": {
    values: ["JACCARD_MERGE_SUGGEST_THRESHOLD", "findMergeCandidates"],
    types: [],
  },
  "./merge.ts": { values: ["BrainMergeError", "mergePreferences"], types: [] },
  "./most-applied.ts": { values: ["computeMostApplied"], types: [] },
  "./pref-audit.ts": {
    values: ["PREF_AUDIT_GRAMMAR", "readPrefAudit", "renderPrefAudit"],
    types: [],
  },
  "./preference-body.ts": { values: ["preferencePageProse"], types: [] },
  "./preference-page-write.ts": {
    values: [
      "existingPreferencePageText",
      "rewriteStorePreference",
      "routePreferencePage",
      "storePreferencePages",
      "writePreferencePageText",
    ],
    types: ["StorePreferencePage"],
  },
  "./preference-provenance.ts": {
    values: ["resolvePreferenceProvenance"],
    types: ["SessionRefOrigin", "SignalSessionRefLookup"],
  },
  "./preference-store.ts": {
    values: [
      "PREFERENCE_TEXT_FIELD",
      "holdsRuleRetiredUnused",
      "isRetiredEntry",
      "preferenceLockTarget",
      "preferencesStoreOnly",
      "storePreferenceEntries",
      "storePreferenceEntry",
    ],
    types: [],
  },
  "./preference-txn.ts": {
    values: [
      "BRAIN_COLLISION_KIND",
      "BrainCollisionError",
      "noForgottenReturn",
      "noRevisionRewind",
      "noUntrustedReplace",
      "writePreferenceTxn",
    ],
    types: [],
  },
  "./preference.ts": {
    values: [
      "BrainStatusFolderMismatchError",
      "DERIVED_FIELDS",
      "loadPreference",
      "moveToRetired",
      "normalizeDerivedKeys",
      "parsePinned",
      "parsePreference",
      "parsePreferenceMeta",
      "parseRetired",
      "parseRetiredMeta",
      "preferenceFromStoreEntry",
      "preferencePageBody",
      "preferencePresence",
      "preferencePrivacy",
      "preferenceStoreRecords",
      "resolvePreferenceSlug",
      "resolvedOwnerFor",
      "storeFieldsOf",
      "storePreferenceMeta",
      "withPreferenceProse",
      "wouldRewritePreference",
      "writePreference",
    ],
    types: ["PreferencePlanReads", "WritePreferenceInput"],
  },
  "./preferences-collect.ts": {
    values: [
      "PREFERENCE_ID_PREFIX",
      "collectPreferencePages",
      "collectPreferences",
      "formatOwnerScopeWarning",
      "listPreferenceFiles",
      "resolveOwnerScopeDelivery",
    ],
    types: ["OwnerScopeDelivery"],
  },
  "./retention.ts": {
    values: ["buildRetentionReview", "summarizeRetention"],
    types: ["RetentionReviewReport"],
  },
  "./restore.ts": {
    values: ["readRetirement", "restoreRule"],
    types: ["RestoreOutcome", "RestoreRuleOptions", "RuleRestore", "RuleRetirement"],
  },
  "./retire-siblings.ts": {
    values: [
      "RETIRE_SIBLING_TRIGGER_REASONS",
      "compareRetireSiblings",
      "planRetireSiblings",
      "retireSiblingPool",
    ],
    types: ["RetireSibling"],
  },
  "./rule-classify.ts": {
    values: [
      "CLASSIFY_BATCH_MAX",
      "ClassifyError",
      "classifyRules",
      "holdBackMisfiled",
      "listUnclassified",
      "ownerWordsOf",
      "unclassifiedIds",
    ],
    types: ["ClassifyItem"],
  },
  "./rule-state-place.ts": {
    values: ["isShownVersion", "ruleStateFields", "shownNow", "withRuleState"],
    types: ["CheckedRuleEntry"],
  },
  "./rule-subject-place.ts": { values: ["projectKey", "subjectPlacement"], types: [] },
  "./rule-subject-store.ts": { values: ["readRuleSubjects"], types: ["RuleSubjectRead"] },
  "./rule-subject-summary.ts": {
    values: ["readRuleSummary", "ruleSessionLines", "ruleSummaryOf", "writeRuleSummary"],
    types: [],
  },
  "./rule-subject-write.ts": {
    values: [
      "RuleSubjectRefusedError",
      "checkSubject",
      "recordSubject",
      "strikeLimitOf",
      "subjectOf",
    ],
    types: ["SubjectWrite"],
  },
  "./rule-choice.ts": {
    values: [
      "RULE_CHOICE_VERSION",
      "chooseDigestRules",
      "chooseRules",
      "readProjectTable",
      "rulesIn",
      "rulesLeftOut",
    ],
    types: ["ChosenDigests", "ProjectTable", "RuleReader", "RuleReceiver"],
  },
  "./rule-subject.ts": {
    values: [
      "PERSON_FACETS",
      "RULE_ABOUT",
      "RULE_QUARANTINE_KIND",
      "RULE_SUBJECT_KIND",
      "activeStrikes",
      "foldRuleSubjects",
      "heldBackFromAboutMe",
      "holdsOwnerSentence",
      "knownProjects",
      "movedAt",
      "movedAuthority",
      "namedProject",
      "personRuleProblem",
      "ruleStrikes",
      "strikeGateRemedy",
    ],
    types: ["PersonFacet", "RuleSubject", "RuleSubjectInput"],
  },
  "./scoped-rule-key.ts": { values: ["scopedRuleKey"], types: [] },
  "./scoped-rules.ts": {
    values: [
      "HARNESS_IDS",
      "SCOPED_RULES_HEADER",
      "SCOPED_RULES_MAX_CHARS_DEFAULT",
      "SCOPED_RULES_NOTICE_RESERVE",
      "SCOPED_RULE_AXES",
      "isHarnessId",
      "readScopedRules",
    ],
    types: ["HarnessId", "ScopedRuleIdentity", "ScopedRules"],
  },
  "./session-mining-ledger.ts": {
    values: ["minedTurnsHash", "readSessionMiningLedger"],
    types: ["MinedTurnMaterial", "SessionMiningEntry"],
  },
  "./session-mining-surveys.ts": { values: ["recordMiningSurvey"], types: [] },
  "./shared-namespace.ts": { values: ["mirrorSignal", "resolveSharedNamespace"], types: [] },
  "./signal-archive.ts": {
    values: ["archiveEnabled", "planSignalArchive", "selectArchivableSignals"],
    types: [],
  },
  "./signal-retire.ts": {
    values: [
      "InvalidSignalIdError",
      "SignalAlreadyRetiredError",
      "SignalNotFoundError",
      "retireSignal",
    ],
    types: [],
  },
  "./signal-state.ts": {
    values: [
      "removeStoreSignal",
      "routeSignalState",
      "signalsStoreOnly",
      "storeSignal",
      "writeStoreSignalStates",
    ],
    types: [],
  },
  "./signal.ts": {
    values: [
      "FACT_ROUTE_HOST",
      "parseSignal",
      "parseSignalPage",
      "parseStoreSignal",
      "resolveEffectiveScope",
      "signalRecordExists",
      "writeSignal",
    ],
    types: ["WriteSignalOptions"],
  },
  "./standing-rules-write.ts": {
    values: [
      "OperatorRuleTargetError",
      "clearOperatorRules",
      "readOperatorRules",
      "writeOperatorRules",
    ],
    types: ["OperatorRuleTarget"],
  },
  "./standing-rules.ts": {
    values: [
      "StandingRulesWriteRefusedError",
      "assertStandingRulesNotTargeted",
      "readStandingRules",
      "renderStandingRules",
      "renderStandingRulesFailure",
    ],
    types: ["StandingRules"],
  },
  "./trust/assess-rule-quality.ts": { values: ["assessRuleQuality"], types: [] },
  "./trust/compute-trust-verdict.ts": { values: ["computeTrustVerdict"], types: [] },
  "./trust/compute-verification-delta.ts": {
    values: ["computeVerificationDelta"],
    types: ["VerificationDeltaEntry", "VerificationDeltaSummaryCounts"],
  },
  "./trust/instruction-file-ceiling.ts": { values: ["checkInstructionFileCeiling"], types: [] },
  "./trust/maintenance-action.ts": {
    values: [],
    types: [
      "ActionCategory",
      "ActionItem",
      "MaintenanceCollectError",
      "MaintenanceCollectSignal",
      "OperatorSummaryMaintenance",
    ],
  },
  "./trust/operator-summary.ts": {
    values: ["buildOperatorSummary", "renderOperatorSummaryMarkdown"],
    types: ["OperatorDreamSummary", "SummaryDoctorPass"],
  },
  "./trust/owner-write-gate.ts": {
    values: ["refuseCrossOwnerWrite"],
    types: [],
  },
  "./trust/retrieval-gate.ts": {
    values: [
      "RETRIEVAL_TRUST_EXCLUSION_REASON",
      "classifyRetrievalTrust",
      "collectTrustGateRefusals",
      "trustGateAdjuster",
    ],
    types: [],
  },
  "./trust/retrieval-receipts.ts": {
    values: [
      "RETRIEVAL_TRUST_REFUSAL_LANE",
      "buildMemoryTrustAssessment",
      "buildRetrievalDecisionTrace",
    ],
    types: ["RetrievalTrustRefusal"],
  },
  "./trust/rank-verdict.ts": { values: [], types: ["RankAdjustExclusion", "RankAdjustVerdict"] },
  "./trust/role.ts": { values: ["BRAIN_ROLES"], types: [] },
  "./trust/self-approval-guardrail.ts": { values: ["applySelfApprovalGuardrail"], types: [] },
  "./trust/untrusted-provenance.ts": {
    values: [
      "INTAKE_TRUST",
      "UNTRUSTED_SOURCE_FRONTMATTER_KEY",
      "hasUntrustedSourceMarker",
      "sourceContentHashFrontmatter",
      "untrustedSourceFrontmatter",
    ],
    types: ["IntakeTrust"],
  },
  "./write-disposition.ts": {
    values: ["decideWriteDisposition", "refuseDocumentDeny", "substrateSubject"],
    types: ["ResolveWriteDispositionOptions", "WriteDispositionPolicy", "WriteSubject"],
  },
};

/** The groups of the handle and the files each loads; every value of the inventory is a member of one group. */
const GROUP_FILES: Readonly<Record<string, ReadonlyArray<string>>> = {
  facts: [
    "./gates/repair-key.ts",
    "./preference-provenance.ts",
    "./signal-archive.ts",
    "./trust/assess-rule-quality.ts",
    "./trust/compute-trust-verdict.ts",
    "./trust/instruction-file-ceiling.ts",
    "./trust/retrieval-receipts.ts",
    "./trust/role.ts",
    "./trust/self-approval-guardrail.ts",
    "./active-budget.ts",
    "./active-budget-pressure.ts",
  ],
  signals: ["./signal.ts", "./signal-state.ts"],
  preferencePages: ["./preference-page-write.ts", "./preference-store.ts"],
  preferences: [
    "./preference.ts",
    "./preference-txn.ts",
    "./preferences-collect.ts",
    "./preference-body.ts",
  ],
  pages: ["./memory-pages.ts"],
  pageRecords: ["./memory-page-records.ts"],
  gates: ["./write-disposition.ts", "./gates/view-guard.ts", "./trust/owner-write-gate.ts"],
  checks: [
    "./gates/recoverability.ts",
    "./gates/durability.ts",
    "./gates/legacy-archive.ts",
    "./commitment.ts",
    "./confidence.ts",
  ],
  vaultMap: ["./gates/role-tokens.ts"],
  subjects: [
    "./rule-subject.ts",
    "./rule-subject-write.ts",
    "./rule-subject-store.ts",
    "./rule-subject-summary.ts",
    "./rule-subject-place.ts",
    "./rule-classify.ts",
    "./rule-state-place.ts",
  ],
  evidence: [
    "./apply-evidence.ts",
    "./evidence.ts",
    "./evidence-read.ts",
    "./most-applied.ts",
    "./pref-audit.ts",
  ],
  lifecycle: [
    "./merge.ts",
    "./merge-candidates.ts",
    "./lifecycle/correction.ts",
    "./lifecycle/curator.ts",
    "./lifecycle/tombstone.ts",
    "./lifecycle/tombstone-read.ts",
    "./lifecycle/temporal-replace.ts",
    "./lifecycle/memory-target.ts",
    "./lifecycle/edit-history.ts",
    "./retire-siblings.ts",
    "./signal-retire.ts",
  ],
  expiry: ["./expiration.ts", "./expiration-set.ts", "./retention.ts"],
  digests: ["./active.ts", "./compiled-digest-path.ts", "./lessons.ts", "./lessons-promotion.ts"],
  capture: ["./capture-boundary.ts", "./session-mining-ledger.ts", "./session-mining-surveys.ts"],
  extraction: ["./extract-signals.ts", "./dead-letter.ts"],
  standing: [
    "./standing-rules.ts",
    "./standing-rules-write.ts",
    "./scoped-rules.ts",
    "./scoped-rule-key.ts",
  ],
  trust: [
    "./trust/retrieval-gate.ts",
    "./trust/untrusted-provenance.ts",
    "./trust/operator-summary.ts",
    "./trust/compute-verification-delta.ts",
  ],
  mirror: ["./shared-namespace.ts"],
  choice: ["./rule-choice.ts"],
  prefilter: ["./extract-signals-prefilter.ts"],
  restore: ["./restore.ts"],
};

/** The types the opener adds to the door, each forwarded from `./open.ts`. */
const OPENER_TYPES: ReadonlyArray<string> = [
  "RulesGroupName",
  "RulesGroups",
  "RulesGroupsOf",
  "RulesHandle",
  "RulesCaptureGroup",
  "RulesChecksGroup",
  "RulesChoiceGroup",
  "RulesEvidenceFiguresGroup",
  "RulesDigestsGroup",
  "RulesEvidenceGroup",
  "RulesExpiryGroup",
  "RulesExtractionGroup",
  "RulesFactsGroup",
  "RulesGatesGroup",
  "RulesLifecycleGroup",
  "RulesMirrorGroup",
  "RulesPageRecordsGroup",
  "RulesPagesGroup",
  "RulesPreferencePagesGroup",
  "RulesPreferencesGroup",
  "RulesPrefilterGroup",
  "RulesSignalsGroup",
  "RulesStandingGroup",
  "RulesSubjectsGroup",
  "RulesTrustGroup",
  "RulesVaultMapGroup",
  "RulesDocumentDenyGroup",
  "RulesEditHistoryGroup",
  "RulesRetrievalGroup",
  "RulesRecordReadsGroup",
  "RulesPinnedReadGroup",
  "RulesPreferenceTextGroup",
  "RulesPersonRulesGroup",
  "RulesDreamPassGroup",
  "RulesDreamScanGroup",
  "RulesUpkeepScanGroup",
  "RulesUpkeepRecordsGroup",
  "RulesUpkeepWorkGroup",
  "RulesUpkeepRecoveryGroup",
  "RulesDiagnosticReadsGroup",
  "RulesDiagnosticWorkGroup",
  "RulesRestoreGroup",
  "RulesRestoreReadsGroup",
];

/** The read groups: members of other groups repeated over fewer files, by the file that declares each. */
const READ_GROUPS: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<string>>>>> = {
  retrieval: {
    "./trust/retrieval-gate.ts": [
      "RETRIEVAL_TRUST_EXCLUSION_REASON",
      "classifyRetrievalTrust",
      "collectTrustGateRefusals",
      "trustGateAdjuster",
    ],
    "./trust/retrieval-receipts.ts": [
      "RETRIEVAL_TRUST_REFUSAL_LANE",
      "buildMemoryTrustAssessment",
      "buildRetrievalDecisionTrace",
    ],
  },
  recordReads: {
    "./memory-pages.ts": ["memoryFolderPages", "memoryPageNamed"],
    "./preference.ts": ["parsePreferenceMeta", "parseRetiredMeta"],
    "./signal.ts": ["parseSignalPage"],
    "./preferences-collect.ts": ["listPreferenceFiles"],
    "./lifecycle/tombstone-read.ts": ["buildChainLookup"],
    "./expiration.ts": ["filterExpired", "isExpired"],
  },
  documentDeny: { "./write-disposition.ts": ["refuseDocumentDeny"] },
  evidenceFigures: { "./confidence.ts": ["evidenceShown"] },
  editHistory: { "./lifecycle/edit-history.ts": ["readEditHistory", "renderEditHistory"] },
  pinnedRead: { "./preference.ts": ["parsePinned"] },
  preferenceText: { "./preference-body.ts": ["preferencePageBody", "withPreferenceProse"] },
  personRules: {
    "./rule-subject.ts": ["PERSON_FACETS", "foldRuleSubjects", "heldBackFromAboutMe"],
  },
  dreamPass: {
    "./active.ts": ["regenerateActiveQuiet"],
    "./confidence.ts": ["BAND_RANK", "computeConfidence", "rebandConfidence"],
    "./evidence-read.ts": ["privateEvidenceCounts", "readEvidenceDays"],
    "./evidence.ts": ["matchEvidenceForSlug"],
    "./expiration.ts": ["isExpired"],
    "./lessons.ts": ["computeLessons", "regenerateLessonsQuiet"],
    "./memory-pages.ts": ["storePagesIn"],
    "./preference-body.ts": ["preferencePageProse"],
    "./preference-store.ts": [
      "isRetiredEntry",
      "preferencesStoreOnly",
      "storePreferenceEntries",
      "storePreferenceEntry",
    ],
    "./preference-txn.ts": ["writePreferenceTxn"],
    "./preference.ts": [
      "loadPreference",
      "moveToRetired",
      "preferenceFromStoreEntry",
      "wouldRewritePreference",
    ],
    "./retire-siblings.ts": ["planRetireSiblings", "retireSiblingPool"],
    "./signal-archive.ts": ["planSignalArchive"],
    "./signal-state.ts": ["routeSignalState", "signalsStoreOnly", "writeStoreSignalStates"],
    "./trust/self-approval-guardrail.ts": ["applySelfApprovalGuardrail"],
  },
  dreamScan: {
    "./lifecycle/tombstone-read.ts": ["buildChainLookup"],
    "./memory-pages.ts": ["legacyMemoryPage", "storeMemoryPages"],
    "./preference.ts": ["parsePreferenceMeta"],
    "./signal.ts": ["parseSignalPage"],
  },
  upkeepScan: {
    "./memory-pages.ts": ["memoryFromStore", "storePagesIn"],
    "./preference.ts": ["parsePreference", "parsePreferenceMeta"],
    "./merge-candidates.ts": ["findMergeCandidates"],
    "./rule-subject-store.ts": ["readRuleSubjects"],
    "./rule-subject-summary.ts": ["ruleSummaryOf"],
    "./trust/retrieval-gate.ts": ["classifyRetrievalTrust"],
  },
  upkeepRecords: {
    "./memory-pages.ts": ["memoryFromStore"],
    "./preference.ts": ["parsePreference"],
    "./memory-page-records.ts": ["storePreferenceRecords"],
  },
  upkeepWork: {
    "./merge.ts": ["MERGE_POLICY_MEMBERS", "mergePreferences"],
    "./preference-page-write.ts": ["storePreferencePages"],
    "./preference-store.ts": ["storePreferenceEntry"],
  },
  upkeepRecovery: {
    "./capture-boundary.ts": ["buildCaptureBoundary"],
    "./dead-letter.ts": ["isDeadLetterLane"],
    "./extract-signals.ts": ["commitExtractedSignals"],
    "./gates/durability.ts": ["classifyDurability", "resolveDurabilityDenylist"],
  },
  diagnosticReads: {
    "./active-budget-pressure.ts": ["computeActiveBudgetPressure"],
    "./capture-boundary.ts": ["buildCaptureBoundary"],
    "./commitment.ts": ["readCommitmentTier", "validateCommitmentTier"],
    "./compiled-digest-path.ts": ["compiledDigestPath"],
    "./gates/legacy-archive.ts": ["readRemovalMarker"],
    "./lessons-promotion.ts": [
      "LESSONS_APPROVALS_FILE",
      "lessonIdsInBlockBody",
      "lessonsApprovalsPath",
      "planLessonsBlock",
      "readLessonApprovals",
    ],
    "./memory-page-records.ts": ["storePreferenceRecords", "storeSignalRecords"],
    "./memory-pages.ts": [
      "INBOX_FOLDER_STATES",
      "memoryFromStore",
      "signalPageRaw",
      "storeMemoryPage",
      "storeRecordPages",
    ],
    "./preference-store.ts": ["holdsRuleRetiredUnused"],
    "./preference.ts": [
      "BrainStatusFolderMismatchError",
      "parsePreference",
      "parsePreferenceMeta",
      "parseRetired",
      "parseRetiredMeta",
    ],
    "./rule-subject-store.ts": ["readRuleSubjects"],
    "./rule-subject-summary.ts": ["ruleSummaryOf"],
    "./signal-archive.ts": ["archiveEnabled", "selectArchivableSignals"],
    "./signal.ts": ["parseSignal", "parseStoreSignal"],
    "./trust/compute-trust-verdict.ts": ["computeTrustVerdict"],
    "./trust/compute-verification-delta.ts": ["computeVerificationDelta"],
    "./trust/instruction-file-ceiling.ts": ["checkInstructionFileCeiling"],
  },
  restoreReads: {
    "./evidence-read.ts": ["privateEvidenceCounts", "readStoreEvidence"],
    "./evidence.ts": ["matchEvidenceForSlug"],
    "./preference-store.ts": ["preferencesStoreOnly"],
  },
  diagnosticWork: {
    "./memory-page-records.ts": ["storePreferenceRecords"],
    "./memory-pages.ts": ["memoryFromStore", "storeMemoryPageAt"],
    "./preference-page-write.ts": ["routePreferencePage"],
    "./preference-store.ts": ["preferenceLockTarget", "preferencesStoreOnly"],
    "./preference.ts": [
      "loadPreference",
      "parsePreference",
      "preferencePrivacy",
      "preferenceStoreRecords",
      "storeFieldsOf",
    ],
  },
};

const sorted = (names: ReadonlyArray<string>): string[] => names.toSorted();
/** Every value of the inventory: the members of the groups, removed from the door's own exports. */
const memberValues = sorted(Object.values(INVENTORY).flatMap((f) => f.values));
/** The one member of a read group no full group repeats: the names a merge asks its caller for. */
const READ_GROUP_FACT = "MERGE_POLICY_MEMBERS";
const expectedValues = ["openRules"];
const expectedTypes = sorted([
  ...Object.values(INVENTORY).flatMap((f) => f.types),
  ...OPENER_TYPES,
]);

interface DoorStatements extends Forwarded {
  readonly origin: ReadonlyMap<string, string>;
}

function doorStatements(path: string): DoorStatements {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);
  const values: string[] = [];
  const types: string[] = [];
  const origin = new Map<string, string>();
  for (const statement of source.statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.exportClause === undefined ||
      !ts.isNamedExports(statement.exportClause) ||
      statement.moduleSpecifier === undefined ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      throw new Error(`${path}: a door holds only named re-exports`);
    }
    for (const element of statement.exportClause.elements) {
      if (element.isTypeOnly)
        throw new Error(`${path}: inline type modifier on ${element.name.text}`);
      (statement.isTypeOnly ? types : values).push(element.name.text);
      origin.set(element.name.text, statement.moduleSpecifier.text);
    }
  }
  return { values, types, origin };
}

/** The handlers of the routes of the change, moved to the door at demand. */
const ROUTE_HANDLERS: ReadonlyArray<string> = [
  "src/cli/brain/verbs/feedback.ts",
  "src/cli/brain/verbs/apply-evidence.ts",
  "src/cli/brain/verbs/retention.ts",
  "src/cli/brain/verbs/reject.ts",
  "src/cli/brain/verbs/merge.ts",
  "src/cli/brain/verbs/audit.ts",
  "src/cli/brain/verbs/lifecycle.ts",
  "src/cli/brain/verbs/expire.ts",
  "src/cli/brain/verbs/rules.ts",
  "src/cli/brain/verbs/standing-rules.ts",
  "src/cli/brain/verbs/extract-signals.ts",
  "src/cli/brain/verbs/signal.ts",
  "src/cli/brain/verbs/lessons.ts",
  "src/mcp/brain/feedback-tool.ts",
  "src/mcp/brain/evidence-tools.ts",
  "src/mcp/brain/expire-tools.ts",
  "src/mcp/brain/feedback-tools.ts",
  "src/mcp/brain/review-tools.ts",
  "src/mcp/brain/query-agent-tools.ts",
  "src/mcp/brain/extract-tools.ts",
  "src/mcp/brain/lifecycle-tools.ts",
  "src/mcp/brain/rules-tools.ts",
];

/** The table-time edges kept and pinned by name: the value is read when the tool table is built. */
const PINNED_TABLE_EDGES: Readonly<
  Record<string, Readonly<Record<string, ReadonlyArray<string>>>>
> = {
  "src/mcp/brain/feedback-tools.ts": {
    "../../core/rules/expiration-set.ts": ["EXPIRATION_CLEAR"],
  },
  "src/mcp/brain/rules-tools.ts": {
    "../../core/rules/rule-classify.ts": ["CLASSIFY_BATCH_MAX"],
    "../../core/rules/rule-subject.ts": ["PERSON_FACETS", "RULE_ABOUT"],
  },
};

function innerRuleImports(
  file: string,
): ReadonlyArray<{ specifier: string; names: ReadonlyArray<string> }> {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
  const found: Array<{ specifier: string; names: ReadonlyArray<string> }> = [];
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue;
    const specifier = statement.moduleSpecifier.text;
    if (!specifier.includes("core/rules/") || specifier.endsWith("core/rules/index.ts")) continue;
    const names: string[] = [];
    const clause = statement.importClause;
    if (clause?.name) names.push(clause.name.text);
    if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const element of clause.namedBindings.elements)
        names.push((element.propertyName ?? element.name).text);
    }
    found.push({ specifier, names: names.toSorted() });
  }
  return found;
}

/** The members of the first twenty groups, each in exactly one of them. */
const MEMBER_COUNT = 295;

describe("the door of core/rules", () => {
  test("the inventory holds the measured members", () => {
    expect(memberValues.length).toBe(MEMBER_COUNT);
  });

  test("it exports exactly its opener and whole-statement types", async () => {
    const statements = doorStatements(DOOR);
    expect(sorted(statements.values)).toEqual(expectedValues);
    expect(sorted(statements.types)).toEqual(expectedTypes);
    const loaded = await import(DOOR);
    expect(sorted(Object.keys(loaded))).toEqual(expectedValues);
  });

  test("the session codec is a fact of the text door: no export and no group of the rules door carries it", async () => {
    const codec = ["CODEC_ESC", "CODEC_ESC_LITERAL", "CODEC_VERSION", "compress", "expand"];
    const text = await import(join(REPO, "src", "core", "text", "index.ts"));
    const door = await import(DOOR);
    const handle = door.openRules() as Record<string, () => Promise<Record<string, unknown>>>;
    expect(Object.keys(INVENTORY).includes("./lifecycle/session-codec.ts")).toBe(false);
    for (const name of codec) {
      expect([name, name in text]).toEqual([name, true]);
      expect([name, name in door]).toEqual([name, false]);
      expect([name, memberValues.includes(name)]).toEqual([name, false]);
    }
    const loaded = await Promise.all(
      Object.entries(GROUP_FILES).map(async ([group, files]) => ({
        group,
        files,
        members: await handle[group]!(),
      })),
    );
    for (const { group, files, members } of loaded) {
      for (const name of codec) {
        expect([group, name, name in members]).toEqual([group, name, false]);
        for (const file of files) {
          expect([group, file, name, INVENTORY[file]!.values.includes(name)]).toEqual([
            group,
            file,
            name,
            false,
          ]);
        }
      }
    }
  });

  test("each type name is forwarded from the file that declares it", () => {
    const { origin } = doorStatements(DOOR);
    expect(origin.get("openRules")).toBe("./open.ts");
    for (const name of OPENER_TYPES) {
      expect([name, origin.get(name)]).toEqual([name, "./open.ts"]);
    }
    for (const [specifier, forwarded] of Object.entries(INVENTORY)) {
      for (const name of forwarded.types) {
        expect([name, origin.get(name)]).toEqual([name, specifier]);
      }
    }
  });

  test("each group holds exactly the values of its files, each the value its file declares", async () => {
    const { openRules } = await import(DOOR);
    const handle = openRules();
    const groups = Object.entries(GROUP_FILES);
    const loaded = await Promise.all(
      groups.map(async ([group, files]) => ({
        group,
        files,
        members: (await handle[group]()) as Record<string, unknown>,
        modules: (await Promise.all(
          files.map((file) => import(join(REPO, "src", "core", "rules", file))),
        )) as ReadonlyArray<Record<string, unknown>>,
      })),
    );
    const seen: string[] = [];
    for (const { group, files, members, modules } of loaded) {
      const expected = files.flatMap((file) => INVENTORY[file]?.values ?? []);
      expect([group, sorted(Object.keys(members))]).toEqual([group, sorted(expected)]);
      files.forEach((file, index) => {
        for (const name of INVENTORY[file]!.values) {
          expect([group, name, members[name] === modules[index]![name]]).toEqual([
            group,
            name,
            true,
          ]);
        }
      });
      seen.push(...expected);
    }
    expect(sorted(seen)).toEqual(memberValues);
    const [merged, signals, gates] = (await Promise.all([
      handle.groups("signals", "gates"),
      handle.signals(),
      handle.gates(),
    ])) as ReadonlyArray<Record<string, unknown>>;
    expect(sorted(Object.keys(merged!))).toEqual(
      sorted([...Object.keys(signals!), ...Object.keys(gates!)]),
    );
    for (const part of [signals!, gates!]) {
      for (const [name, member] of Object.entries(part)) {
        expect([name, merged![name] === member]).toEqual([name, true]);
      }
    }
  });

  test("each read group repeats exactly its members, each the binding its file declares", async () => {
    const handle = (await import(DOOR)).openRules() as unknown as Record<
      string,
      () => Promise<Record<string, unknown>>
    >;
    await Promise.all(
      Object.entries(READ_GROUPS).map(async ([group, byFile]) => {
        const members = await handle[group]!();
        expect([group, sorted(Object.keys(members))]).toEqual([
          group,
          sorted(Object.values(byFile).flat()),
        ]);
        await Promise.all(
          Object.entries(byFile).map(async ([file, names]) => {
            const declared = (await import(join(REPO, "src", "core", "rules", file))) as Record<
              string,
              unknown
            >;
            for (const name of names) {
              expect([group, name, name in declared && members[name] === declared[name]]).toEqual([
                group,
                name,
                true,
              ]);
              expect([name, memberValues.includes(name) || name === READ_GROUP_FACT]).toEqual([
                name,
                true,
              ]);
            }
          }),
        );
      }),
    );
  });

  test("every type name is a type only, and every value statement carries a value", () => {
    const program = sourceProgram([DOOR]);
    const checker = program.getTypeChecker();
    const symbol = checker.getSymbolAtLocation(program.getSourceFile(DOOR)!)!;
    const meanings = new Map<string, ts.SymbolFlags>();
    for (const exported of checker.getExportsOfModule(symbol)) {
      const target =
        exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
      meanings.set(exported.name, target.flags);
    }
    for (const name of expectedValues) {
      expect([name, (meanings.get(name) ?? 0) & ts.SymbolFlags.Value]).not.toEqual([name, 0]);
    }
    for (const name of expectedTypes) {
      const flags = meanings.get(name) ?? 0;
      expect([name, flags & ts.SymbolFlags.Value, (flags & ts.SymbolFlags.Type) !== 0]).toEqual([
        name,
        0,
        true,
      ]);
    }
  });

  test("each moved route handler imports no inner rules file, with the table-time edges pinned by name", () => {
    for (const handler of ROUTE_HANDLERS) {
      const inner = innerRuleImports(sourcePath(handler));
      const pinned = PINNED_TABLE_EDGES[handler] ?? {};
      const expected = Object.entries(pinned)
        .map(([specifier, names]) => ({ specifier, names: names.toSorted() }))
        .toSorted((a, b) => a.specifier.localeCompare(b.specifier));
      const actual = [...inner].toSorted((a, b) => a.specifier.localeCompare(b.specifier));
      expect([handler, actual]).toEqual([handler, expected]);
    }
  });
});
