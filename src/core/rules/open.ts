/**
 * The rules handle: the operations of the rule lifecycle in groups loaded
 * on demand.
 *
 * `openRules()` is synchronous, reads nothing and holds no state. Every
 * group is loaded through literal dynamic imports of its own files, so
 * loading the door loads only the door and this opener; a caller loads the
 * groups it needs at the point where it needs them. Each member is the
 * function, class or value its file declares, unchanged: every operation
 * that touches a vault, a store or an identity receives it as a parameter,
 * and the rule writers take the policy and claims operations of their
 * caller as `RuleCallerPort`.
 */

/** The facts operation group. */
export interface RulesFactsGroup
  extends
    Pick<typeof import("./gates/repair-key.ts"), "isExempt" | "repairKey">,
    Pick<typeof import("./preference-provenance.ts"), "resolvePreferenceProvenance">,
    Pick<
      typeof import("./signal-archive.ts"),
      "archiveEnabled" | "planSignalArchive" | "selectArchivableSignals"
    >,
    Pick<typeof import("./trust/assess-rule-quality.ts"), "assessRuleQuality">,
    Pick<typeof import("./trust/compute-trust-verdict.ts"), "computeTrustVerdict">,
    Pick<typeof import("./trust/instruction-file-ceiling.ts"), "checkInstructionFileCeiling">,
    Pick<
      typeof import("./trust/retrieval-receipts.ts"),
      "RETRIEVAL_TRUST_REFUSAL_LANE" | "buildMemoryTrustAssessment" | "buildRetrievalDecisionTrace"
    >,
    Pick<typeof import("./trust/role.ts"), "BRAIN_ROLES">,
    Pick<typeof import("./trust/self-approval-guardrail.ts"), "applySelfApprovalGuardrail">,
    Pick<typeof import("./active-budget.ts"), "budgetActiveBodyContent" | "wholeBodyCut">,
    Pick<typeof import("./active-budget-pressure.ts"), "computeActiveBudgetPressure"> {}

/** The signals operation group. */
export interface RulesSignalsGroup
  extends
    Pick<
      typeof import("./signal.ts"),
      | "FACT_ROUTE_HOST"
      | "parseSignal"
      | "parseSignalPage"
      | "parseStoreSignal"
      | "resolveEffectiveScope"
      | "signalRecordExists"
      | "writeSignal"
    >,
    Pick<
      typeof import("./signal-state.ts"),
      | "removeStoreSignal"
      | "routeSignalState"
      | "signalsStoreOnly"
      | "storeSignal"
      | "writeStoreSignalStates"
    > {}

/** The preferencePages operation group. */
export interface RulesPreferencePagesGroup
  extends
    Pick<
      typeof import("./preference-page-write.ts"),
      | "existingPreferencePageText"
      | "rewriteStorePreference"
      | "routePreferencePage"
      | "storePreferencePages"
      | "writePreferencePageText"
    >,
    Pick<
      typeof import("./preference-store.ts"),
      | "PREFERENCE_TEXT_FIELD"
      | "holdsRuleRetiredUnused"
      | "isRetiredEntry"
      | "preferenceLockTarget"
      | "preferencesStoreOnly"
      | "storePreferenceEntries"
      | "storePreferenceEntry"
    > {}

/** The preferences operation group. */
export interface RulesPreferencesGroup
  extends
    Pick<
      typeof import("./preference.ts"),
      | "BrainStatusFolderMismatchError"
      | "DERIVED_FIELDS"
      | "loadPreference"
      | "moveToRetired"
      | "normalizeDerivedKeys"
      | "parsePinned"
      | "parsePreference"
      | "parsePreferenceMeta"
      | "parseRetired"
      | "parseRetiredMeta"
      | "preferenceFromStoreEntry"
      | "preferencePageBody"
      | "preferencePresence"
      | "preferencePrivacy"
      | "preferenceStoreRecords"
      | "resolvePreferenceSlug"
      | "resolvedOwnerFor"
      | "storeFieldsOf"
      | "storePreferenceMeta"
      | "withPreferenceProse"
      | "wouldRewritePreference"
      | "writePreference"
    >,
    Pick<
      typeof import("./preference-txn.ts"),
      | "BRAIN_COLLISION_KIND"
      | "BrainCollisionError"
      | "noForgottenReturn"
      | "noRevisionRewind"
      | "noUntrustedReplace"
      | "writePreferenceTxn"
    >,
    Pick<
      typeof import("./preferences-collect.ts"),
      | "PREFERENCE_ID_PREFIX"
      | "collectPreferencePages"
      | "collectPreferences"
      | "formatOwnerScopeWarning"
      | "listPreferenceFiles"
      | "resolveOwnerScopeDelivery"
    >,
    Pick<typeof import("./preference-body.ts"), "preferencePageProse"> {}

/** The pages operation group. */
export interface RulesPagesGroup extends Pick<
  typeof import("./memory-pages.ts"),
  | "INBOX_FOLDER_STATES"
  | "UNSTAGED_STATES"
  | "legacyMemoryPage"
  | "memoryFolderPages"
  | "memoryFromStore"
  | "memoryPageExists"
  | "memoryPageNamed"
  | "memoryRecordReads"
  | "memorySource"
  | "signalPageRaw"
  | "storeMemoryPage"
  | "storeMemoryPageAt"
  | "storeMemoryPages"
  | "storeMemoryRead"
  | "storePageInPreferenceFolders"
  | "storePagesIn"
  | "storeRecordPages"
> {}

/** The pageRecords operation group. */
export interface RulesPageRecordsGroup extends Pick<
  typeof import("./memory-page-records.ts"),
  "storePreferenceRecords" | "storeRetiredRecords" | "storeSignalRecords"
> {}

/** The gates operation group. */
export interface RulesGatesGroup
  extends
    Pick<
      typeof import("./write-disposition.ts"),
      "decideWriteDisposition" | "refuseDocumentDeny" | "substrateSubject"
    >,
    Pick<
      typeof import("./gates/view-guard.ts"),
      "inVault" | "isInViewFolder" | "viewFolderRefusalFor" | "viewFolderRefusalWith"
    >,
    Pick<typeof import("./trust/owner-write-gate.ts"), "refuseCrossOwnerWrite"> {}

/** The refusal of the permissions document alone, for a command that writes no page. */
export interface RulesDocumentDenyGroup extends Pick<
  typeof import("./write-disposition.ts"),
  "refuseDocumentDeny"
> {}

/** The checks operation group. */
export interface RulesChecksGroup
  extends
    Pick<
      typeof import("./gates/recoverability.ts"),
      "DEFAULT_DESTRUCTIVE_BLAST_RADIUS" | "classifyRecoverability"
    >,
    Pick<
      typeof import("./gates/durability.ts"),
      "classifyDurability" | "resolveDurabilityDenylist"
    >,
    Pick<typeof import("./gates/legacy-archive.ts"), "readRemovalMarker" | "sameVaultPath">,
    Pick<typeof import("./commitment.ts"), "readCommitmentTier" | "validateCommitmentTier">,
    Pick<
      typeof import("./confidence.ts"),
      "BAND_RANK" | "computeConfidence" | "evidenceShown" | "rebandConfidence"
    > {}

/** The evidence figures operation group: what a reader that serves a rule needs of the checks. */
export interface RulesEvidenceFiguresGroup extends Pick<
  typeof import("./confidence.ts"),
  "evidenceShown"
> {}

/** The vault map operation group. */
export interface RulesVaultMapGroup extends Pick<
  typeof import("./gates/role-tokens.ts"),
  "DEFAULT_ROLE_TOKENS" | "loadVaultMap" | "resolveRoleToken" | "resolveTokens"
> {}

/** The subjects operation group. */
export interface RulesSubjectsGroup
  extends
    Pick<
      typeof import("./rule-subject.ts"),
      | "PERSON_FACETS"
      | "RULE_ABOUT"
      | "RULE_QUARANTINE_KIND"
      | "RULE_SUBJECT_KIND"
      | "activeStrikes"
      | "foldRuleSubjects"
      | "heldBackFromAboutMe"
      | "holdsOwnerSentence"
      | "knownProjects"
      | "movedAt"
      | "movedAuthority"
      | "namedProject"
      | "personRuleProblem"
      | "ruleStrikes"
      | "strikeGateRemedy"
    >,
    Pick<
      typeof import("./rule-subject-write.ts"),
      "RuleSubjectRefusedError" | "checkSubject" | "recordSubject" | "strikeLimitOf" | "subjectOf"
    >,
    Pick<typeof import("./rule-subject-store.ts"), "readRuleSubjects">,
    Pick<
      typeof import("./rule-subject-summary.ts"),
      "readRuleSummary" | "ruleSessionLines" | "ruleSummaryOf" | "writeRuleSummary"
    >,
    Pick<typeof import("./rule-subject-place.ts"), "projectKey" | "subjectPlacement">,
    Pick<
      typeof import("./rule-classify.ts"),
      | "CLASSIFY_BATCH_MAX"
      | "ClassifyError"
      | "classifyRules"
      | "holdBackMisfiled"
      | "listUnclassified"
      | "ownerWordsOf"
      | "unclassifiedIds"
    >,
    Pick<
      typeof import("./rule-state-place.ts"),
      "isShownVersion" | "ruleStateFields" | "shownNow" | "withRuleState"
    > {}

/** The evidence operation group. */
export interface RulesEvidenceGroup
  extends
    Pick<
      typeof import("./apply-evidence.ts"),
      | "BrainPreferenceNotFoundError"
      | "appendApplyEvidence"
      | "applyEvidencePrivacy"
      | "isApplyEvidenceTargetPresent"
    >,
    Pick<typeof import("./evidence.ts"), "matchEvidenceForSlug">,
    Pick<
      typeof import("./evidence-read.ts"),
      "privateEvidenceCounts" | "readEvidenceDays" | "readStoreEvidence"
    >,
    Pick<typeof import("./most-applied.ts"), "computeMostApplied">,
    Pick<
      typeof import("./pref-audit.ts"),
      "PREF_AUDIT_GRAMMAR" | "readPrefAudit" | "renderPrefAudit"
    > {}

/** The lifecycle operation group. */
export interface RulesLifecycleGroup
  extends
    Pick<typeof import("./merge.ts"), "BrainMergeError" | "mergePreferences">,
    Pick<
      typeof import("./merge-candidates.ts"),
      "JACCARD_MERGE_SUGGEST_THRESHOLD" | "findMergeCandidates"
    >,
    Pick<typeof import("./lifecycle/correction.ts"), "CorrectionError" | "correct">,
    Pick<typeof import("./lifecycle/curator.ts"), "curatorSlices">,
    Pick<
      typeof import("./lifecycle/tombstone.ts"),
      "TombstoneError" | "resolveChainTipInVault" | "supersede" | "tombstone"
    >,
    Pick<typeof import("./lifecycle/tombstone-read.ts"), "buildChainLookup">,
    Pick<
      typeof import("./lifecycle/temporal-replace.ts"),
      "TemporalReplaceError" | "temporalReplace"
    >,
    Pick<typeof import("./lifecycle/memory-target.ts"), "memoryIdOfStoreRef">,
    Pick<typeof import("./lifecycle/edit-history.ts"), "readEditHistory" | "renderEditHistory">,
    Pick<
      typeof import("./retire-siblings.ts"),
      | "RETIRE_SIBLING_TRIGGER_REASONS"
      | "compareRetireSiblings"
      | "planRetireSiblings"
      | "retireSiblingPool"
    >,
    Pick<
      typeof import("./signal-retire.ts"),
      "InvalidSignalIdError" | "SignalAlreadyRetiredError" | "SignalNotFoundError" | "retireSignal"
    > {}

/** The vault edit history alone, for the command that shows it. */
export interface RulesEditHistoryGroup extends Pick<
  typeof import("./lifecycle/edit-history.ts"),
  "readEditHistory" | "renderEditHistory"
> {}

/** The expiry operation group. */
export interface RulesExpiryGroup
  extends
    Pick<
      typeof import("./expiration.ts"),
      "filterExpired" | "isExpired" | "normalizeExpirationDate"
    >,
    Pick<
      typeof import("./expiration-set.ts"),
      | "EXPIRATION_CLEAR"
      | "EXPIRATION_REFUSAL_CODE"
      | "EXPIRATION_REFUSAL_CODES"
      | "ExpirationTargetNotFoundError"
      | "ExpirationValueError"
      | "InvalidExpirationTargetError"
      | "setExpiration"
    >,
    Pick<typeof import("./retention.ts"), "buildRetentionReview" | "summarizeRetention"> {}

/** The digests operation group. */
export interface RulesDigestsGroup
  extends
    Pick<
      typeof import("./active.ts"),
      | "activeDigestPathForRead"
      | "legacyActiveIsStale"
      | "readActiveForReader"
      | "readerNarrowsActive"
      | "regenerateActive"
      | "regenerateActiveQuiet"
      | "renderActiveForReader"
    >,
    Pick<
      typeof import("./compiled-digest-path.ts"),
      "compiledDigestPath" | "digestCacheRoot" | "digestsRenderedOnDemand"
    >,
    Pick<
      typeof import("./lessons.ts"),
      | "LESSON_STANCE"
      | "LESSON_TIER"
      | "computeLessons"
      | "lessonsDigestPathForRead"
      | "regenerateLessons"
      | "regenerateLessonsQuiet"
      | "renderLessonsForReader"
    >,
    Pick<
      typeof import("./lessons-promotion.ts"),
      | "LESSONS_APPROVALS_FILE"
      | "LESSON_PROMOTION_BLOCKED"
      | "currentApprovalFor"
      | "gatherLessonsPromotionInputs"
      | "lessonApprovalCounts"
      | "lessonIdsInBlockBody"
      | "lessonPromotionCandidates"
      | "lessonsApprovalsPath"
      | "lessonsBlockLimit"
      | "markLessonPromoted"
      | "planLessonsBlock"
      | "readLessonApprovals"
      | "recordLessonApproval"
      | "renderLessonsBlockWithDrops"
    > {}

/** The capture operation group. */
export interface RulesCaptureGroup
  extends
    Pick<typeof import("./capture-boundary.ts"), "buildCaptureBoundary">,
    Pick<typeof import("./session-mining-ledger.ts"), "minedTurnsHash" | "readSessionMiningLedger">,
    Pick<typeof import("./session-mining-surveys.ts"), "recordMiningSurvey"> {}

/** The extraction operation group. */
export interface RulesExtractionGroup
  extends
    Pick<
      typeof import("./extract-signals.ts"),
      "ExtractSignalsError" | "buildMiningStep" | "commitExtractedSignals" | "selectMinedTurns"
    >,
    Pick<
      typeof import("./dead-letter.ts"),
      | "DeadLetterError"
      | "deadLetterPath"
      | "isDeadLetterLane"
      | "listDeadLetters"
      | "readDeadLetter"
    > {}

/** The standing operation group. */
export interface RulesStandingGroup
  extends
    Pick<
      typeof import("./standing-rules.ts"),
      | "StandingRulesWriteRefusedError"
      | "assertStandingRulesNotTargeted"
      | "readStandingRules"
      | "renderStandingRules"
      | "renderStandingRulesFailure"
    >,
    Pick<
      typeof import("./standing-rules-write.ts"),
      "OperatorRuleTargetError" | "clearOperatorRules" | "readOperatorRules" | "writeOperatorRules"
    >,
    Pick<
      typeof import("./scoped-rules.ts"),
      | "HARNESS_IDS"
      | "SCOPED_RULES_HEADER"
      | "SCOPED_RULES_MAX_CHARS_DEFAULT"
      | "SCOPED_RULES_NOTICE_RESERVE"
      | "SCOPED_RULE_AXES"
      | "isHarnessId"
      | "readScopedRules"
    >,
    Pick<typeof import("./scoped-rule-key.ts"), "scopedRuleKey"> {}

/** The trust operation group. */
export interface RulesTrustGroup
  extends
    Pick<
      typeof import("./trust/retrieval-gate.ts"),
      | "RETRIEVAL_TRUST_EXCLUSION_REASON"
      | "classifyRetrievalTrust"
      | "collectTrustGateRefusals"
      | "trustGateAdjuster"
    >,
    Pick<
      typeof import("./trust/untrusted-provenance.ts"),
      | "INTAKE_TRUST"
      | "UNTRUSTED_SOURCE_FRONTMATTER_KEY"
      | "hasUntrustedSourceMarker"
      | "sourceContentHashFrontmatter"
      | "untrustedSourceFrontmatter"
    >,
    Pick<
      typeof import("./trust/operator-summary.ts"),
      "buildOperatorSummary" | "renderOperatorSummaryMarkdown"
    >,
    Pick<typeof import("./trust/compute-verification-delta.ts"), "computeVerificationDelta"> {}

/** The mirror operation group. */
export interface RulesMirrorGroup extends Pick<
  typeof import("./shared-namespace.ts"),
  "mirrorSignal" | "resolveSharedNamespace"
> {}

/** The choice of the rules one receiver gets. */
export interface RulesChoiceGroup extends Pick<
  typeof import("./rule-choice.ts"),
  | "RULE_CHOICE_VERSION"
  | "chooseDigestRules"
  | "chooseRules"
  | "readProjectTable"
  | "rulesIn"
  | "rulesLeftOut"
> {}

/** The prefilter operation group. */
export interface RulesPrefilterGroup extends Pick<
  typeof import("./extract-signals-prefilter.ts"),
  | "EXTRACT_MINING_TOMBSTONE_SKIP_REASON"
  | "extractPrefilterActive"
  | "planExtractSignalsPrefiltered"
  | "recordExtractPrefilterCommit"
  | "resolveExtractPrefilterConfig"
> {}

/** The retrieval read group: what a search reads of the trust gate and the receipts. */
export interface RulesRetrievalGroup
  extends
    Pick<
      typeof import("./trust/retrieval-gate.ts"),
      | "RETRIEVAL_TRUST_EXCLUSION_REASON"
      | "classifyRetrievalTrust"
      | "collectTrustGateRefusals"
      | "trustGateAdjuster"
    >,
    Pick<
      typeof import("./trust/retrieval-receipts.ts"),
      "RETRIEVAL_TRUST_REFUSAL_LANE" | "buildMemoryTrustAssessment" | "buildRetrievalDecisionTrace"
    > {}

/** The recordReads read group: the readers and filters of memory records. */
export interface RulesRecordReadsGroup
  extends
    Pick<typeof import("./memory-pages.ts"), "memoryFolderPages" | "memoryPageNamed">,
    Pick<typeof import("./preference.ts"), "parsePreferenceMeta" | "parseRetiredMeta">,
    Pick<typeof import("./signal.ts"), "parseSignalPage">,
    Pick<typeof import("./preferences-collect.ts"), "listPreferenceFiles">,
    Pick<typeof import("./lifecycle/tombstone-read.ts"), "buildChainLookup">,
    Pick<typeof import("./expiration.ts"), "filterExpired" | "isExpired"> {}

/** The pinnedRead read group: the pinned mark of a page, for an index run. */
export interface RulesPinnedReadGroup extends Pick<
  typeof import("./preference.ts"),
  "parsePinned"
> {}

/** The preferenceText read group: the body of a preference page and the prose of its record. */
export interface RulesPreferenceTextGroup extends Pick<
  typeof import("./preference-body.ts"),
  "preferencePageBody" | "withPreferenceProse"
> {}

/** The personRules read group: what a page about the person reads of the rule subjects. */
export interface RulesPersonRulesGroup extends Pick<
  typeof import("./rule-subject.ts"),
  "PERSON_FACETS" | "foldRuleSubjects" | "heldBackFromAboutMe"
> {}

/** The dreamPass read group: what a dream pass plans and writes rules with. */
export interface RulesDreamPassGroup
  extends
    Pick<typeof import("./active.ts"), "regenerateActiveQuiet">,
    Pick<typeof import("./confidence.ts"), "BAND_RANK" | "computeConfidence" | "rebandConfidence">,
    Pick<typeof import("./evidence-read.ts"), "privateEvidenceCounts" | "readEvidenceDays">,
    Pick<typeof import("./evidence.ts"), "matchEvidenceForSlug">,
    Pick<typeof import("./expiration.ts"), "isExpired">,
    Pick<typeof import("./lessons.ts"), "computeLessons" | "regenerateLessonsQuiet">,
    Pick<typeof import("./memory-pages.ts"), "storePagesIn">,
    Pick<typeof import("./preference-body.ts"), "preferencePageProse">,
    Pick<
      typeof import("./preference-store.ts"),
      "isRetiredEntry" | "preferencesStoreOnly" | "storePreferenceEntries" | "storePreferenceEntry"
    >,
    Pick<typeof import("./preference-txn.ts"), "writePreferenceTxn">,
    Pick<
      typeof import("./preference.ts"),
      "loadPreference" | "moveToRetired" | "preferenceFromStoreEntry" | "wouldRewritePreference"
    >,
    Pick<typeof import("./retire-siblings.ts"), "planRetireSiblings" | "retireSiblingPool">,
    Pick<typeof import("./signal-archive.ts"), "planSignalArchive">,
    Pick<
      typeof import("./signal-state.ts"),
      "routeSignalState" | "signalsStoreOnly" | "writeStoreSignalStates"
    >,
    Pick<typeof import("./trust/self-approval-guardrail.ts"), "applySelfApprovalGuardrail"> {}

/** The restore operation group: what the records say of a retirement, and the write that ends it. */
export interface RulesRestoreGroup extends Pick<
  typeof import("./restore.ts"),
  "readRetirement" | "restoreRule"
> {}

/** The restoreReads read group: what the plan of a restore reads of the uses of a rule. */
export interface RulesRestoreReadsGroup
  extends
    Pick<typeof import("./evidence-read.ts"), "privateEvidenceCounts" | "readStoreEvidence">,
    Pick<typeof import("./evidence.ts"), "matchEvidenceForSlug">,
    Pick<typeof import("./preference-store.ts"), "preferencesStoreOnly"> {}

/** The dreamScan read group: the parsers and folds of one scan of the memory pages. */
export interface RulesDreamScanGroup
  extends
    Pick<typeof import("./lifecycle/tombstone-read.ts"), "buildChainLookup">,
    Pick<typeof import("./memory-pages.ts"), "legacyMemoryPage" | "storeMemoryPages">,
    Pick<typeof import("./preference.ts"), "parsePreferenceMeta">,
    Pick<typeof import("./signal.ts"), "parseSignalPage"> {}

/** The upkeepScan read group: what a hygiene scan reads of the rules, without the merge and the extraction. */
export interface RulesUpkeepScanGroup
  extends
    Pick<typeof import("./memory-pages.ts"), "memoryFromStore" | "storePagesIn">,
    Pick<typeof import("./preference.ts"), "parsePreference" | "parsePreferenceMeta">,
    Pick<typeof import("./merge-candidates.ts"), "findMergeCandidates">,
    Pick<typeof import("./rule-subject-store.ts"), "readRuleSubjects">,
    Pick<typeof import("./rule-subject-summary.ts"), "ruleSummaryOf">,
    Pick<typeof import("./trust/retrieval-gate.ts"), "classifyRetrievalTrust"> {}

/** The upkeepRecords read group: the preference records a scorecard reads. */
export interface RulesUpkeepRecordsGroup
  extends
    Pick<typeof import("./memory-pages.ts"), "memoryFromStore">,
    Pick<typeof import("./preference.ts"), "parsePreference">,
    Pick<typeof import("./memory-page-records.ts"), "storePreferenceRecords"> {}

/** The upkeepWork read group: what the application of a hygiene plan calls. */
export interface RulesUpkeepWorkGroup
  extends
    Pick<typeof import("./merge.ts"), "MERGE_POLICY_MEMBERS" | "mergePreferences">,
    Pick<typeof import("./preference-page-write.ts"), "storePreferencePages">,
    Pick<typeof import("./preference-store.ts"), "storePreferenceEntry"> {}

/** The upkeepRecovery read group: what the recovery of a failed delivery calls. */
export interface RulesUpkeepRecoveryGroup
  extends
    Pick<typeof import("./capture-boundary.ts"), "buildCaptureBoundary">,
    Pick<typeof import("./dead-letter.ts"), "isDeadLetterLane">,
    Pick<typeof import("./extract-signals.ts"), "commitExtractedSignals">,
    Pick<
      typeof import("./gates/durability.ts"),
      "classifyDurability" | "resolveDurabilityDenylist"
    > {}

/** The diagnosticReads read group: what the checks of a brain read of the rules. */
export interface RulesDiagnosticReadsGroup
  extends
    Pick<typeof import("./active-budget-pressure.ts"), "computeActiveBudgetPressure">,
    Pick<typeof import("./capture-boundary.ts"), "buildCaptureBoundary">,
    Pick<typeof import("./commitment.ts"), "readCommitmentTier" | "validateCommitmentTier">,
    Pick<typeof import("./compiled-digest-path.ts"), "compiledDigestPath">,
    Pick<typeof import("./gates/legacy-archive.ts"), "readRemovalMarker">,
    Pick<
      typeof import("./lessons-promotion.ts"),
      | "LESSONS_APPROVALS_FILE"
      | "lessonIdsInBlockBody"
      | "lessonsApprovalsPath"
      | "planLessonsBlock"
      | "readLessonApprovals"
    >,
    Pick<
      typeof import("./memory-page-records.ts"),
      "storePreferenceRecords" | "storeSignalRecords"
    >,
    Pick<
      typeof import("./memory-pages.ts"),
      | "INBOX_FOLDER_STATES"
      | "memoryFromStore"
      | "signalPageRaw"
      | "storeMemoryPage"
      | "storeRecordPages"
    >,
    Pick<typeof import("./preference-store.ts"), "holdsRuleRetiredUnused">,
    Pick<
      typeof import("./preference.ts"),
      | "BrainStatusFolderMismatchError"
      | "parsePreference"
      | "parsePreferenceMeta"
      | "parseRetired"
      | "parseRetiredMeta"
    >,
    Pick<typeof import("./rule-subject-store.ts"), "readRuleSubjects">,
    Pick<typeof import("./rule-subject-summary.ts"), "ruleSummaryOf">,
    Pick<typeof import("./signal-archive.ts"), "archiveEnabled" | "selectArchivableSignals">,
    Pick<typeof import("./signal.ts"), "parseSignal" | "parseStoreSignal">,
    Pick<typeof import("./trust/compute-trust-verdict.ts"), "computeTrustVerdict">,
    Pick<typeof import("./trust/compute-verification-delta.ts"), "computeVerificationDelta">,
    Pick<typeof import("./trust/instruction-file-ceiling.ts"), "checkInstructionFileCeiling"> {}

/** The diagnosticWork read group: what an approved repair and a remediation call. */
export interface RulesDiagnosticWorkGroup
  extends
    Pick<typeof import("./memory-page-records.ts"), "storePreferenceRecords">,
    Pick<typeof import("./memory-pages.ts"), "memoryFromStore" | "storeMemoryPageAt">,
    Pick<typeof import("./preference-page-write.ts"), "routePreferencePage">,
    Pick<typeof import("./preference-store.ts"), "preferenceLockTarget" | "preferencesStoreOnly">,
    Pick<
      typeof import("./preference.ts"),
      | "loadPreference"
      | "parsePreference"
      | "preferencePrivacy"
      | "preferenceStoreRecords"
      | "storeFieldsOf"
    > {}

/** Every group by name. */
export interface RulesGroups {
  readonly facts: RulesFactsGroup;
  readonly signals: RulesSignalsGroup;
  readonly preferencePages: RulesPreferencePagesGroup;
  readonly preferences: RulesPreferencesGroup;
  readonly pages: RulesPagesGroup;
  readonly pageRecords: RulesPageRecordsGroup;
  readonly gates: RulesGatesGroup;
  readonly documentDeny: RulesDocumentDenyGroup;
  readonly checks: RulesChecksGroup;
  readonly evidenceFigures: RulesEvidenceFiguresGroup;
  readonly vaultMap: RulesVaultMapGroup;
  readonly subjects: RulesSubjectsGroup;
  readonly evidence: RulesEvidenceGroup;
  readonly lifecycle: RulesLifecycleGroup;
  readonly editHistory: RulesEditHistoryGroup;
  readonly expiry: RulesExpiryGroup;
  readonly digests: RulesDigestsGroup;
  readonly capture: RulesCaptureGroup;
  readonly extraction: RulesExtractionGroup;
  readonly standing: RulesStandingGroup;
  readonly trust: RulesTrustGroup;
  readonly mirror: RulesMirrorGroup;
  readonly choice: RulesChoiceGroup;
  readonly prefilter: RulesPrefilterGroup;
  readonly retrieval: RulesRetrievalGroup;
  readonly recordReads: RulesRecordReadsGroup;
  readonly pinnedRead: RulesPinnedReadGroup;
  readonly preferenceText: RulesPreferenceTextGroup;
  readonly personRules: RulesPersonRulesGroup;
  readonly dreamPass: RulesDreamPassGroup;
  readonly restore: RulesRestoreGroup;
  readonly restoreReads: RulesRestoreReadsGroup;
  readonly dreamScan: RulesDreamScanGroup;
  readonly upkeepScan: RulesUpkeepScanGroup;
  readonly upkeepRecords: RulesUpkeepRecordsGroup;
  readonly upkeepWork: RulesUpkeepWorkGroup;
  readonly upkeepRecovery: RulesUpkeepRecoveryGroup;
  readonly diagnosticReads: RulesDiagnosticReadsGroup;
  readonly diagnosticWork: RulesDiagnosticWorkGroup;
}

/** The name of a group. */
export type RulesGroupName = keyof RulesGroups;

type Intersection<U> = (U extends unknown ? (u: U) => void : never) extends (i: infer I) => void
  ? I
  : never;

/** The members of several groups in one object. */
export type RulesGroupsOf<K extends RulesGroupName> = Intersection<RulesGroups[K]>;

/** The rules handle: one loader per group, and the members of several groups at once. */
export interface RulesHandle {
  facts(): Promise<RulesFactsGroup>;
  signals(): Promise<RulesSignalsGroup>;
  preferencePages(): Promise<RulesPreferencePagesGroup>;
  preferences(): Promise<RulesPreferencesGroup>;
  pages(): Promise<RulesPagesGroup>;
  pageRecords(): Promise<RulesPageRecordsGroup>;
  gates(): Promise<RulesGatesGroup>;
  documentDeny(): Promise<RulesDocumentDenyGroup>;
  checks(): Promise<RulesChecksGroup>;
  evidenceFigures(): Promise<RulesEvidenceFiguresGroup>;
  vaultMap(): Promise<RulesVaultMapGroup>;
  subjects(): Promise<RulesSubjectsGroup>;
  evidence(): Promise<RulesEvidenceGroup>;
  lifecycle(): Promise<RulesLifecycleGroup>;
  editHistory(): Promise<RulesEditHistoryGroup>;
  expiry(): Promise<RulesExpiryGroup>;
  digests(): Promise<RulesDigestsGroup>;
  capture(): Promise<RulesCaptureGroup>;
  extraction(): Promise<RulesExtractionGroup>;
  standing(): Promise<RulesStandingGroup>;
  trust(): Promise<RulesTrustGroup>;
  mirror(): Promise<RulesMirrorGroup>;
  choice(): Promise<RulesChoiceGroup>;
  prefilter(): Promise<RulesPrefilterGroup>;
  retrieval(): Promise<RulesRetrievalGroup>;
  recordReads(): Promise<RulesRecordReadsGroup>;
  pinnedRead(): Promise<RulesPinnedReadGroup>;
  preferenceText(): Promise<RulesPreferenceTextGroup>;
  personRules(): Promise<RulesPersonRulesGroup>;
  dreamPass(): Promise<RulesDreamPassGroup>;
  restore(): Promise<RulesRestoreGroup>;
  restoreReads(): Promise<RulesRestoreReadsGroup>;
  dreamScan(): Promise<RulesDreamScanGroup>;
  upkeepScan(): Promise<RulesUpkeepScanGroup>;
  upkeepRecords(): Promise<RulesUpkeepRecordsGroup>;
  upkeepWork(): Promise<RulesUpkeepWorkGroup>;
  upkeepRecovery(): Promise<RulesUpkeepRecoveryGroup>;
  diagnosticReads(): Promise<RulesDiagnosticReadsGroup>;
  diagnosticWork(): Promise<RulesDiagnosticWorkGroup>;
  /** Load the named groups together and return their members in one object. */
  groups<K extends RulesGroupName>(...names: ReadonlyArray<K>): Promise<RulesGroupsOf<K>>;
}

export function openRules(): RulesHandle {
  const handle: RulesHandle = {
    async facts(): Promise<RulesFactsGroup> {
      const [
        gatesRepairKey,
        preferenceProvenance,
        signalArchive,
        trustAssessRuleQuality,
        trustComputeTrustVerdict,
        trustInstructionFileCeiling,
        trustRetrievalReceipts,
        trustRole,
        trustSelfApprovalGuardrail,
        activeBudget,
        activeBudgetPressure,
      ] = await Promise.all([
        import("./gates/repair-key.ts"),
        import("./preference-provenance.ts"),
        import("./signal-archive.ts"),
        import("./trust/assess-rule-quality.ts"),
        import("./trust/compute-trust-verdict.ts"),
        import("./trust/instruction-file-ceiling.ts"),
        import("./trust/retrieval-receipts.ts"),
        import("./trust/role.ts"),
        import("./trust/self-approval-guardrail.ts"),
        import("./active-budget.ts"),
        import("./active-budget-pressure.ts"),
      ]);
      return {
        isExempt: gatesRepairKey.isExempt,
        repairKey: gatesRepairKey.repairKey,
        resolvePreferenceProvenance: preferenceProvenance.resolvePreferenceProvenance,
        archiveEnabled: signalArchive.archiveEnabled,
        planSignalArchive: signalArchive.planSignalArchive,
        selectArchivableSignals: signalArchive.selectArchivableSignals,
        assessRuleQuality: trustAssessRuleQuality.assessRuleQuality,
        computeTrustVerdict: trustComputeTrustVerdict.computeTrustVerdict,
        checkInstructionFileCeiling: trustInstructionFileCeiling.checkInstructionFileCeiling,
        RETRIEVAL_TRUST_REFUSAL_LANE: trustRetrievalReceipts.RETRIEVAL_TRUST_REFUSAL_LANE,
        buildMemoryTrustAssessment: trustRetrievalReceipts.buildMemoryTrustAssessment,
        buildRetrievalDecisionTrace: trustRetrievalReceipts.buildRetrievalDecisionTrace,
        BRAIN_ROLES: trustRole.BRAIN_ROLES,
        applySelfApprovalGuardrail: trustSelfApprovalGuardrail.applySelfApprovalGuardrail,
        budgetActiveBodyContent: activeBudget.budgetActiveBodyContent,
        wholeBodyCut: activeBudget.wholeBodyCut,
        computeActiveBudgetPressure: activeBudgetPressure.computeActiveBudgetPressure,
      };
    },
    async signals(): Promise<RulesSignalsGroup> {
      const [signal, signalState] = await Promise.all([
        import("./signal.ts"),
        import("./signal-state.ts"),
      ]);
      return {
        FACT_ROUTE_HOST: signal.FACT_ROUTE_HOST,
        parseSignal: signal.parseSignal,
        parseSignalPage: signal.parseSignalPage,
        parseStoreSignal: signal.parseStoreSignal,
        resolveEffectiveScope: signal.resolveEffectiveScope,
        signalRecordExists: signal.signalRecordExists,
        writeSignal: signal.writeSignal,
        removeStoreSignal: signalState.removeStoreSignal,
        routeSignalState: signalState.routeSignalState,
        signalsStoreOnly: signalState.signalsStoreOnly,
        storeSignal: signalState.storeSignal,
        writeStoreSignalStates: signalState.writeStoreSignalStates,
      };
    },
    async preferencePages(): Promise<RulesPreferencePagesGroup> {
      const [preferencePageWrite, preferenceStore] = await Promise.all([
        import("./preference-page-write.ts"),
        import("./preference-store.ts"),
      ]);
      return {
        existingPreferencePageText: preferencePageWrite.existingPreferencePageText,
        rewriteStorePreference: preferencePageWrite.rewriteStorePreference,
        routePreferencePage: preferencePageWrite.routePreferencePage,
        storePreferencePages: preferencePageWrite.storePreferencePages,
        writePreferencePageText: preferencePageWrite.writePreferencePageText,
        PREFERENCE_TEXT_FIELD: preferenceStore.PREFERENCE_TEXT_FIELD,
        holdsRuleRetiredUnused: preferenceStore.holdsRuleRetiredUnused,
        isRetiredEntry: preferenceStore.isRetiredEntry,
        preferenceLockTarget: preferenceStore.preferenceLockTarget,
        preferencesStoreOnly: preferenceStore.preferencesStoreOnly,
        storePreferenceEntries: preferenceStore.storePreferenceEntries,
        storePreferenceEntry: preferenceStore.storePreferenceEntry,
      };
    },
    async preferences(): Promise<RulesPreferencesGroup> {
      const [preference, preferenceTxn, preferencesCollect, preferenceBody] = await Promise.all([
        import("./preference.ts"),
        import("./preference-txn.ts"),
        import("./preferences-collect.ts"),
        import("./preference-body.ts"),
      ]);
      return {
        BrainStatusFolderMismatchError: preference.BrainStatusFolderMismatchError,
        DERIVED_FIELDS: preference.DERIVED_FIELDS,
        loadPreference: preference.loadPreference,
        moveToRetired: preference.moveToRetired,
        normalizeDerivedKeys: preference.normalizeDerivedKeys,
        parsePinned: preference.parsePinned,
        parsePreference: preference.parsePreference,
        parsePreferenceMeta: preference.parsePreferenceMeta,
        parseRetired: preference.parseRetired,
        parseRetiredMeta: preference.parseRetiredMeta,
        preferenceFromStoreEntry: preference.preferenceFromStoreEntry,
        preferencePageBody: preference.preferencePageBody,
        preferencePresence: preference.preferencePresence,
        preferencePrivacy: preference.preferencePrivacy,
        preferenceStoreRecords: preference.preferenceStoreRecords,
        resolvePreferenceSlug: preference.resolvePreferenceSlug,
        resolvedOwnerFor: preference.resolvedOwnerFor,
        storeFieldsOf: preference.storeFieldsOf,
        storePreferenceMeta: preference.storePreferenceMeta,
        withPreferenceProse: preference.withPreferenceProse,
        wouldRewritePreference: preference.wouldRewritePreference,
        writePreference: preference.writePreference,
        BRAIN_COLLISION_KIND: preferenceTxn.BRAIN_COLLISION_KIND,
        BrainCollisionError: preferenceTxn.BrainCollisionError,
        noRevisionRewind: preferenceTxn.noRevisionRewind,
        noForgottenReturn: preferenceTxn.noForgottenReturn,
        noUntrustedReplace: preferenceTxn.noUntrustedReplace,
        writePreferenceTxn: preferenceTxn.writePreferenceTxn,
        PREFERENCE_ID_PREFIX: preferencesCollect.PREFERENCE_ID_PREFIX,
        collectPreferencePages: preferencesCollect.collectPreferencePages,
        collectPreferences: preferencesCollect.collectPreferences,
        formatOwnerScopeWarning: preferencesCollect.formatOwnerScopeWarning,
        listPreferenceFiles: preferencesCollect.listPreferenceFiles,
        resolveOwnerScopeDelivery: preferencesCollect.resolveOwnerScopeDelivery,
        preferencePageProse: preferenceBody.preferencePageProse,
      };
    },
    async pages(): Promise<RulesPagesGroup> {
      const memoryPages = await import("./memory-pages.ts");
      return {
        INBOX_FOLDER_STATES: memoryPages.INBOX_FOLDER_STATES,
        UNSTAGED_STATES: memoryPages.UNSTAGED_STATES,
        legacyMemoryPage: memoryPages.legacyMemoryPage,
        memoryFolderPages: memoryPages.memoryFolderPages,
        memoryFromStore: memoryPages.memoryFromStore,
        memoryPageExists: memoryPages.memoryPageExists,
        memoryPageNamed: memoryPages.memoryPageNamed,
        memoryRecordReads: memoryPages.memoryRecordReads,
        memorySource: memoryPages.memorySource,
        signalPageRaw: memoryPages.signalPageRaw,
        storeMemoryPage: memoryPages.storeMemoryPage,
        storeMemoryPageAt: memoryPages.storeMemoryPageAt,
        storeMemoryPages: memoryPages.storeMemoryPages,
        storeMemoryRead: memoryPages.storeMemoryRead,
        storePageInPreferenceFolders: memoryPages.storePageInPreferenceFolders,
        storePagesIn: memoryPages.storePagesIn,
        storeRecordPages: memoryPages.storeRecordPages,
      };
    },
    async pageRecords(): Promise<RulesPageRecordsGroup> {
      const memoryPageRecords = await import("./memory-page-records.ts");
      return {
        storePreferenceRecords: memoryPageRecords.storePreferenceRecords,
        storeRetiredRecords: memoryPageRecords.storeRetiredRecords,
        storeSignalRecords: memoryPageRecords.storeSignalRecords,
      };
    },
    async gates(): Promise<RulesGatesGroup> {
      const [writeDisposition, gatesViewGuard, trustOwnerWriteGate] = await Promise.all([
        import("./write-disposition.ts"),
        import("./gates/view-guard.ts"),
        import("./trust/owner-write-gate.ts"),
      ]);
      return {
        decideWriteDisposition: writeDisposition.decideWriteDisposition,
        refuseDocumentDeny: writeDisposition.refuseDocumentDeny,
        substrateSubject: writeDisposition.substrateSubject,
        inVault: gatesViewGuard.inVault,
        isInViewFolder: gatesViewGuard.isInViewFolder,
        viewFolderRefusalFor: gatesViewGuard.viewFolderRefusalFor,
        viewFolderRefusalWith: gatesViewGuard.viewFolderRefusalWith,
        refuseCrossOwnerWrite: trustOwnerWriteGate.refuseCrossOwnerWrite,
      };
    },
    async documentDeny(): Promise<RulesDocumentDenyGroup> {
      const writeDisposition = await import("./write-disposition.ts");
      return {
        refuseDocumentDeny: writeDisposition.refuseDocumentDeny,
      };
    },
    async checks(): Promise<RulesChecksGroup> {
      const [gatesRecoverability, gatesDurability, gatesLegacyArchive, commitment, confidence] =
        await Promise.all([
          import("./gates/recoverability.ts"),
          import("./gates/durability.ts"),
          import("./gates/legacy-archive.ts"),
          import("./commitment.ts"),
          import("./confidence.ts"),
        ]);
      return {
        DEFAULT_DESTRUCTIVE_BLAST_RADIUS: gatesRecoverability.DEFAULT_DESTRUCTIVE_BLAST_RADIUS,
        classifyRecoverability: gatesRecoverability.classifyRecoverability,
        classifyDurability: gatesDurability.classifyDurability,
        resolveDurabilityDenylist: gatesDurability.resolveDurabilityDenylist,
        readRemovalMarker: gatesLegacyArchive.readRemovalMarker,
        sameVaultPath: gatesLegacyArchive.sameVaultPath,
        readCommitmentTier: commitment.readCommitmentTier,
        validateCommitmentTier: commitment.validateCommitmentTier,
        BAND_RANK: confidence.BAND_RANK,
        computeConfidence: confidence.computeConfidence,
        evidenceShown: confidence.evidenceShown,
        rebandConfidence: confidence.rebandConfidence,
      };
    },
    async evidenceFigures(): Promise<RulesEvidenceFiguresGroup> {
      const confidence = await import("./confidence.ts");
      return {
        evidenceShown: confidence.evidenceShown,
      };
    },
    async vaultMap(): Promise<RulesVaultMapGroup> {
      const gatesRoleTokens = await import("./gates/role-tokens.ts");
      return {
        DEFAULT_ROLE_TOKENS: gatesRoleTokens.DEFAULT_ROLE_TOKENS,
        loadVaultMap: gatesRoleTokens.loadVaultMap,
        resolveRoleToken: gatesRoleTokens.resolveRoleToken,
        resolveTokens: gatesRoleTokens.resolveTokens,
      };
    },
    async subjects(): Promise<RulesSubjectsGroup> {
      const [
        ruleSubject,
        ruleSubjectWrite,
        ruleSubjectStore,
        ruleSubjectSummary,
        ruleSubjectPlace,
        ruleClassify,
        ruleStatePlace,
      ] = await Promise.all([
        import("./rule-subject.ts"),
        import("./rule-subject-write.ts"),
        import("./rule-subject-store.ts"),
        import("./rule-subject-summary.ts"),
        import("./rule-subject-place.ts"),
        import("./rule-classify.ts"),
        import("./rule-state-place.ts"),
      ]);
      return {
        PERSON_FACETS: ruleSubject.PERSON_FACETS,
        RULE_ABOUT: ruleSubject.RULE_ABOUT,
        RULE_QUARANTINE_KIND: ruleSubject.RULE_QUARANTINE_KIND,
        RULE_SUBJECT_KIND: ruleSubject.RULE_SUBJECT_KIND,
        activeStrikes: ruleSubject.activeStrikes,
        foldRuleSubjects: ruleSubject.foldRuleSubjects,
        heldBackFromAboutMe: ruleSubject.heldBackFromAboutMe,
        holdsOwnerSentence: ruleSubject.holdsOwnerSentence,
        knownProjects: ruleSubject.knownProjects,
        movedAt: ruleSubject.movedAt,
        movedAuthority: ruleSubject.movedAuthority,
        namedProject: ruleSubject.namedProject,
        personRuleProblem: ruleSubject.personRuleProblem,
        ruleStrikes: ruleSubject.ruleStrikes,
        strikeGateRemedy: ruleSubject.strikeGateRemedy,
        RuleSubjectRefusedError: ruleSubjectWrite.RuleSubjectRefusedError,
        checkSubject: ruleSubjectWrite.checkSubject,
        recordSubject: ruleSubjectWrite.recordSubject,
        strikeLimitOf: ruleSubjectWrite.strikeLimitOf,
        subjectOf: ruleSubjectWrite.subjectOf,
        readRuleSubjects: ruleSubjectStore.readRuleSubjects,
        readRuleSummary: ruleSubjectSummary.readRuleSummary,
        ruleSessionLines: ruleSubjectSummary.ruleSessionLines,
        ruleSummaryOf: ruleSubjectSummary.ruleSummaryOf,
        writeRuleSummary: ruleSubjectSummary.writeRuleSummary,
        projectKey: ruleSubjectPlace.projectKey,
        subjectPlacement: ruleSubjectPlace.subjectPlacement,
        CLASSIFY_BATCH_MAX: ruleClassify.CLASSIFY_BATCH_MAX,
        ClassifyError: ruleClassify.ClassifyError,
        classifyRules: ruleClassify.classifyRules,
        holdBackMisfiled: ruleClassify.holdBackMisfiled,
        listUnclassified: ruleClassify.listUnclassified,
        ownerWordsOf: ruleClassify.ownerWordsOf,
        unclassifiedIds: ruleClassify.unclassifiedIds,
        isShownVersion: ruleStatePlace.isShownVersion,
        ruleStateFields: ruleStatePlace.ruleStateFields,
        shownNow: ruleStatePlace.shownNow,
        withRuleState: ruleStatePlace.withRuleState,
      };
    },
    async evidence(): Promise<RulesEvidenceGroup> {
      const [applyEvidence, evidence, evidenceRead, mostApplied, prefAudit] = await Promise.all([
        import("./apply-evidence.ts"),
        import("./evidence.ts"),
        import("./evidence-read.ts"),
        import("./most-applied.ts"),
        import("./pref-audit.ts"),
      ]);
      return {
        BrainPreferenceNotFoundError: applyEvidence.BrainPreferenceNotFoundError,
        appendApplyEvidence: applyEvidence.appendApplyEvidence,
        applyEvidencePrivacy: applyEvidence.applyEvidencePrivacy,
        isApplyEvidenceTargetPresent: applyEvidence.isApplyEvidenceTargetPresent,
        matchEvidenceForSlug: evidence.matchEvidenceForSlug,
        privateEvidenceCounts: evidenceRead.privateEvidenceCounts,
        readEvidenceDays: evidenceRead.readEvidenceDays,
        readStoreEvidence: evidenceRead.readStoreEvidence,
        computeMostApplied: mostApplied.computeMostApplied,
        PREF_AUDIT_GRAMMAR: prefAudit.PREF_AUDIT_GRAMMAR,
        readPrefAudit: prefAudit.readPrefAudit,
        renderPrefAudit: prefAudit.renderPrefAudit,
      };
    },
    async lifecycle(): Promise<RulesLifecycleGroup> {
      const [
        merge,
        mergeCandidates,
        lifecycleCorrection,
        lifecycleCurator,
        lifecycleTombstone,
        lifecycleTombstoneRead,
        lifecycleTemporalReplace,
        lifecycleMemoryTarget,
        lifecycleEditHistory,
        retireSiblings,
        signalRetire,
      ] = await Promise.all([
        import("./merge.ts"),
        import("./merge-candidates.ts"),
        import("./lifecycle/correction.ts"),
        import("./lifecycle/curator.ts"),
        import("./lifecycle/tombstone.ts"),
        import("./lifecycle/tombstone-read.ts"),
        import("./lifecycle/temporal-replace.ts"),
        import("./lifecycle/memory-target.ts"),
        import("./lifecycle/edit-history.ts"),
        import("./retire-siblings.ts"),
        import("./signal-retire.ts"),
      ]);
      return {
        BrainMergeError: merge.BrainMergeError,
        mergePreferences: merge.mergePreferences,
        JACCARD_MERGE_SUGGEST_THRESHOLD: mergeCandidates.JACCARD_MERGE_SUGGEST_THRESHOLD,
        findMergeCandidates: mergeCandidates.findMergeCandidates,
        CorrectionError: lifecycleCorrection.CorrectionError,
        correct: lifecycleCorrection.correct,
        curatorSlices: lifecycleCurator.curatorSlices,
        TombstoneError: lifecycleTombstone.TombstoneError,
        resolveChainTipInVault: lifecycleTombstone.resolveChainTipInVault,
        supersede: lifecycleTombstone.supersede,
        tombstone: lifecycleTombstone.tombstone,
        buildChainLookup: lifecycleTombstoneRead.buildChainLookup,
        TemporalReplaceError: lifecycleTemporalReplace.TemporalReplaceError,
        temporalReplace: lifecycleTemporalReplace.temporalReplace,
        memoryIdOfStoreRef: lifecycleMemoryTarget.memoryIdOfStoreRef,
        readEditHistory: lifecycleEditHistory.readEditHistory,
        renderEditHistory: lifecycleEditHistory.renderEditHistory,
        RETIRE_SIBLING_TRIGGER_REASONS: retireSiblings.RETIRE_SIBLING_TRIGGER_REASONS,
        compareRetireSiblings: retireSiblings.compareRetireSiblings,
        planRetireSiblings: retireSiblings.planRetireSiblings,
        retireSiblingPool: retireSiblings.retireSiblingPool,
        InvalidSignalIdError: signalRetire.InvalidSignalIdError,
        SignalAlreadyRetiredError: signalRetire.SignalAlreadyRetiredError,
        SignalNotFoundError: signalRetire.SignalNotFoundError,
        retireSignal: signalRetire.retireSignal,
      };
    },
    async editHistory(): Promise<RulesEditHistoryGroup> {
      const lifecycleEditHistory = await import("./lifecycle/edit-history.ts");
      return {
        readEditHistory: lifecycleEditHistory.readEditHistory,
        renderEditHistory: lifecycleEditHistory.renderEditHistory,
      };
    },
    async expiry(): Promise<RulesExpiryGroup> {
      const [expiration, expirationSet, retention] = await Promise.all([
        import("./expiration.ts"),
        import("./expiration-set.ts"),
        import("./retention.ts"),
      ]);
      return {
        filterExpired: expiration.filterExpired,
        isExpired: expiration.isExpired,
        normalizeExpirationDate: expiration.normalizeExpirationDate,
        EXPIRATION_CLEAR: expirationSet.EXPIRATION_CLEAR,
        EXPIRATION_REFUSAL_CODE: expirationSet.EXPIRATION_REFUSAL_CODE,
        EXPIRATION_REFUSAL_CODES: expirationSet.EXPIRATION_REFUSAL_CODES,
        ExpirationTargetNotFoundError: expirationSet.ExpirationTargetNotFoundError,
        ExpirationValueError: expirationSet.ExpirationValueError,
        InvalidExpirationTargetError: expirationSet.InvalidExpirationTargetError,
        setExpiration: expirationSet.setExpiration,
        buildRetentionReview: retention.buildRetentionReview,
        summarizeRetention: retention.summarizeRetention,
      };
    },
    async digests(): Promise<RulesDigestsGroup> {
      const [active, compiledDigestPath, lessons, lessonsPromotion] = await Promise.all([
        import("./active.ts"),
        import("./compiled-digest-path.ts"),
        import("./lessons.ts"),
        import("./lessons-promotion.ts"),
      ]);
      return {
        activeDigestPathForRead: active.activeDigestPathForRead,
        legacyActiveIsStale: active.legacyActiveIsStale,
        readActiveForReader: active.readActiveForReader,
        readerNarrowsActive: active.readerNarrowsActive,
        regenerateActive: active.regenerateActive,
        regenerateActiveQuiet: active.regenerateActiveQuiet,
        renderActiveForReader: active.renderActiveForReader,
        compiledDigestPath: compiledDigestPath.compiledDigestPath,
        digestCacheRoot: compiledDigestPath.digestCacheRoot,
        digestsRenderedOnDemand: compiledDigestPath.digestsRenderedOnDemand,
        LESSON_STANCE: lessons.LESSON_STANCE,
        LESSON_TIER: lessons.LESSON_TIER,
        computeLessons: lessons.computeLessons,
        lessonsDigestPathForRead: lessons.lessonsDigestPathForRead,
        regenerateLessons: lessons.regenerateLessons,
        regenerateLessonsQuiet: lessons.regenerateLessonsQuiet,
        renderLessonsForReader: lessons.renderLessonsForReader,
        LESSONS_APPROVALS_FILE: lessonsPromotion.LESSONS_APPROVALS_FILE,
        LESSON_PROMOTION_BLOCKED: lessonsPromotion.LESSON_PROMOTION_BLOCKED,
        currentApprovalFor: lessonsPromotion.currentApprovalFor,
        gatherLessonsPromotionInputs: lessonsPromotion.gatherLessonsPromotionInputs,
        lessonApprovalCounts: lessonsPromotion.lessonApprovalCounts,
        lessonIdsInBlockBody: lessonsPromotion.lessonIdsInBlockBody,
        lessonPromotionCandidates: lessonsPromotion.lessonPromotionCandidates,
        lessonsApprovalsPath: lessonsPromotion.lessonsApprovalsPath,
        lessonsBlockLimit: lessonsPromotion.lessonsBlockLimit,
        markLessonPromoted: lessonsPromotion.markLessonPromoted,
        planLessonsBlock: lessonsPromotion.planLessonsBlock,
        readLessonApprovals: lessonsPromotion.readLessonApprovals,
        recordLessonApproval: lessonsPromotion.recordLessonApproval,
        renderLessonsBlockWithDrops: lessonsPromotion.renderLessonsBlockWithDrops,
      };
    },
    async capture(): Promise<RulesCaptureGroup> {
      const [captureBoundary, sessionMiningLedger, sessionMiningSurveys] = await Promise.all([
        import("./capture-boundary.ts"),
        import("./session-mining-ledger.ts"),
        import("./session-mining-surveys.ts"),
      ]);
      return {
        buildCaptureBoundary: captureBoundary.buildCaptureBoundary,
        minedTurnsHash: sessionMiningLedger.minedTurnsHash,
        readSessionMiningLedger: sessionMiningLedger.readSessionMiningLedger,
        recordMiningSurvey: sessionMiningSurveys.recordMiningSurvey,
      };
    },
    async extraction(): Promise<RulesExtractionGroup> {
      const [extractSignals, deadLetter] = await Promise.all([
        import("./extract-signals.ts"),
        import("./dead-letter.ts"),
      ]);
      return {
        ExtractSignalsError: extractSignals.ExtractSignalsError,
        buildMiningStep: extractSignals.buildMiningStep,
        commitExtractedSignals: extractSignals.commitExtractedSignals,
        selectMinedTurns: extractSignals.selectMinedTurns,
        DeadLetterError: deadLetter.DeadLetterError,
        deadLetterPath: deadLetter.deadLetterPath,
        isDeadLetterLane: deadLetter.isDeadLetterLane,
        listDeadLetters: deadLetter.listDeadLetters,
        readDeadLetter: deadLetter.readDeadLetter,
      };
    },
    async standing(): Promise<RulesStandingGroup> {
      const [standingRules, standingRulesWrite, scopedRules, scopedRuleKey] = await Promise.all([
        import("./standing-rules.ts"),
        import("./standing-rules-write.ts"),
        import("./scoped-rules.ts"),
        import("./scoped-rule-key.ts"),
      ]);
      return {
        StandingRulesWriteRefusedError: standingRules.StandingRulesWriteRefusedError,
        assertStandingRulesNotTargeted: standingRules.assertStandingRulesNotTargeted,
        readStandingRules: standingRules.readStandingRules,
        renderStandingRules: standingRules.renderStandingRules,
        renderStandingRulesFailure: standingRules.renderStandingRulesFailure,
        OperatorRuleTargetError: standingRulesWrite.OperatorRuleTargetError,
        clearOperatorRules: standingRulesWrite.clearOperatorRules,
        readOperatorRules: standingRulesWrite.readOperatorRules,
        writeOperatorRules: standingRulesWrite.writeOperatorRules,
        HARNESS_IDS: scopedRules.HARNESS_IDS,
        SCOPED_RULES_HEADER: scopedRules.SCOPED_RULES_HEADER,
        SCOPED_RULES_MAX_CHARS_DEFAULT: scopedRules.SCOPED_RULES_MAX_CHARS_DEFAULT,
        SCOPED_RULES_NOTICE_RESERVE: scopedRules.SCOPED_RULES_NOTICE_RESERVE,
        SCOPED_RULE_AXES: scopedRules.SCOPED_RULE_AXES,
        isHarnessId: scopedRules.isHarnessId,
        readScopedRules: scopedRules.readScopedRules,
        scopedRuleKey: scopedRuleKey.scopedRuleKey,
      };
    },
    async trust(): Promise<RulesTrustGroup> {
      const [
        trustRetrievalGate,
        trustUntrustedProvenance,
        trustOperatorSummary,
        trustComputeVerificationDelta,
      ] = await Promise.all([
        import("./trust/retrieval-gate.ts"),
        import("./trust/untrusted-provenance.ts"),
        import("./trust/operator-summary.ts"),
        import("./trust/compute-verification-delta.ts"),
      ]);
      return {
        RETRIEVAL_TRUST_EXCLUSION_REASON: trustRetrievalGate.RETRIEVAL_TRUST_EXCLUSION_REASON,
        classifyRetrievalTrust: trustRetrievalGate.classifyRetrievalTrust,
        collectTrustGateRefusals: trustRetrievalGate.collectTrustGateRefusals,
        trustGateAdjuster: trustRetrievalGate.trustGateAdjuster,
        INTAKE_TRUST: trustUntrustedProvenance.INTAKE_TRUST,
        UNTRUSTED_SOURCE_FRONTMATTER_KEY: trustUntrustedProvenance.UNTRUSTED_SOURCE_FRONTMATTER_KEY,
        hasUntrustedSourceMarker: trustUntrustedProvenance.hasUntrustedSourceMarker,
        sourceContentHashFrontmatter: trustUntrustedProvenance.sourceContentHashFrontmatter,
        untrustedSourceFrontmatter: trustUntrustedProvenance.untrustedSourceFrontmatter,
        buildOperatorSummary: trustOperatorSummary.buildOperatorSummary,
        renderOperatorSummaryMarkdown: trustOperatorSummary.renderOperatorSummaryMarkdown,
        computeVerificationDelta: trustComputeVerificationDelta.computeVerificationDelta,
      };
    },
    async mirror(): Promise<RulesMirrorGroup> {
      const sharedNamespace = await import("./shared-namespace.ts");
      return {
        mirrorSignal: sharedNamespace.mirrorSignal,
        resolveSharedNamespace: sharedNamespace.resolveSharedNamespace,
      };
    },
    async choice(): Promise<RulesChoiceGroup> {
      const ruleChoice = await import("./rule-choice.ts");
      return {
        RULE_CHOICE_VERSION: ruleChoice.RULE_CHOICE_VERSION,
        chooseDigestRules: ruleChoice.chooseDigestRules,
        chooseRules: ruleChoice.chooseRules,
        readProjectTable: ruleChoice.readProjectTable,
        rulesIn: ruleChoice.rulesIn,
        rulesLeftOut: ruleChoice.rulesLeftOut,
      };
    },
    async prefilter(): Promise<RulesPrefilterGroup> {
      const extractSignalsPrefilter = await import("./extract-signals-prefilter.ts");
      return {
        EXTRACT_MINING_TOMBSTONE_SKIP_REASON:
          extractSignalsPrefilter.EXTRACT_MINING_TOMBSTONE_SKIP_REASON,
        extractPrefilterActive: extractSignalsPrefilter.extractPrefilterActive,
        planExtractSignalsPrefiltered: extractSignalsPrefilter.planExtractSignalsPrefiltered,
        recordExtractPrefilterCommit: extractSignalsPrefilter.recordExtractPrefilterCommit,
        resolveExtractPrefilterConfig: extractSignalsPrefilter.resolveExtractPrefilterConfig,
      };
    },
    async retrieval(): Promise<RulesRetrievalGroup> {
      const [trustRetrievalGate, trustRetrievalReceipts] = await Promise.all([
        import("./trust/retrieval-gate.ts"),
        import("./trust/retrieval-receipts.ts"),
      ]);
      return {
        RETRIEVAL_TRUST_EXCLUSION_REASON: trustRetrievalGate.RETRIEVAL_TRUST_EXCLUSION_REASON,
        classifyRetrievalTrust: trustRetrievalGate.classifyRetrievalTrust,
        collectTrustGateRefusals: trustRetrievalGate.collectTrustGateRefusals,
        trustGateAdjuster: trustRetrievalGate.trustGateAdjuster,
        RETRIEVAL_TRUST_REFUSAL_LANE: trustRetrievalReceipts.RETRIEVAL_TRUST_REFUSAL_LANE,
        buildMemoryTrustAssessment: trustRetrievalReceipts.buildMemoryTrustAssessment,
        buildRetrievalDecisionTrace: trustRetrievalReceipts.buildRetrievalDecisionTrace,
      };
    },
    async preferenceText(): Promise<RulesPreferenceTextGroup> {
      const { preferencePageBody, withPreferenceProse } = await import("./preference-body.ts");
      return { preferencePageBody, withPreferenceProse };
    },
    async recordReads(): Promise<RulesRecordReadsGroup> {
      const [
        memoryPages,
        preference,
        signal,
        preferencesCollect,
        lifecycleTombstoneRead,
        expiration,
      ] = await Promise.all([
        import("./memory-pages.ts"),
        import("./preference.ts"),
        import("./signal.ts"),
        import("./preferences-collect.ts"),
        import("./lifecycle/tombstone-read.ts"),
        import("./expiration.ts"),
      ]);
      return {
        memoryFolderPages: memoryPages.memoryFolderPages,
        memoryPageNamed: memoryPages.memoryPageNamed,
        parsePreferenceMeta: preference.parsePreferenceMeta,
        parseRetiredMeta: preference.parseRetiredMeta,
        parseSignalPage: signal.parseSignalPage,
        listPreferenceFiles: preferencesCollect.listPreferenceFiles,
        buildChainLookup: lifecycleTombstoneRead.buildChainLookup,
        filterExpired: expiration.filterExpired,
        isExpired: expiration.isExpired,
      };
    },
    async pinnedRead(): Promise<RulesPinnedReadGroup> {
      const preference = await import("./preference.ts");
      return { parsePinned: preference.parsePinned };
    },
    async personRules(): Promise<RulesPersonRulesGroup> {
      const ruleSubject = await import("./rule-subject.ts");
      return {
        PERSON_FACETS: ruleSubject.PERSON_FACETS,
        foldRuleSubjects: ruleSubject.foldRuleSubjects,
        heldBackFromAboutMe: ruleSubject.heldBackFromAboutMe,
      };
    },
    async dreamPass(): Promise<RulesDreamPassGroup> {
      const [
        active,
        confidence,
        evidenceRead,
        evidence,
        expiration,
        lessons,
        memoryPages,
        preferenceBody,
        preferenceStore,
        preferenceTxn,
        preference,
        retireSiblings,
        signalArchive,
        signalState,
        trustSelfApprovalGuardrail,
      ] = await Promise.all([
        import("./active.ts"),
        import("./confidence.ts"),
        import("./evidence-read.ts"),
        import("./evidence.ts"),
        import("./expiration.ts"),
        import("./lessons.ts"),
        import("./memory-pages.ts"),
        import("./preference-body.ts"),
        import("./preference-store.ts"),
        import("./preference-txn.ts"),
        import("./preference.ts"),
        import("./retire-siblings.ts"),
        import("./signal-archive.ts"),
        import("./signal-state.ts"),
        import("./trust/self-approval-guardrail.ts"),
      ]);
      return {
        regenerateActiveQuiet: active.regenerateActiveQuiet,
        BAND_RANK: confidence.BAND_RANK,
        computeConfidence: confidence.computeConfidence,
        rebandConfidence: confidence.rebandConfidence,
        privateEvidenceCounts: evidenceRead.privateEvidenceCounts,
        readEvidenceDays: evidenceRead.readEvidenceDays,
        matchEvidenceForSlug: evidence.matchEvidenceForSlug,
        isExpired: expiration.isExpired,
        computeLessons: lessons.computeLessons,
        regenerateLessonsQuiet: lessons.regenerateLessonsQuiet,
        storePagesIn: memoryPages.storePagesIn,
        preferencePageProse: preferenceBody.preferencePageProse,
        isRetiredEntry: preferenceStore.isRetiredEntry,
        preferencesStoreOnly: preferenceStore.preferencesStoreOnly,
        storePreferenceEntries: preferenceStore.storePreferenceEntries,
        storePreferenceEntry: preferenceStore.storePreferenceEntry,
        writePreferenceTxn: preferenceTxn.writePreferenceTxn,
        loadPreference: preference.loadPreference,
        moveToRetired: preference.moveToRetired,
        preferenceFromStoreEntry: preference.preferenceFromStoreEntry,
        wouldRewritePreference: preference.wouldRewritePreference,
        planRetireSiblings: retireSiblings.planRetireSiblings,
        retireSiblingPool: retireSiblings.retireSiblingPool,
        planSignalArchive: signalArchive.planSignalArchive,
        routeSignalState: signalState.routeSignalState,
        signalsStoreOnly: signalState.signalsStoreOnly,
        writeStoreSignalStates: signalState.writeStoreSignalStates,
        applySelfApprovalGuardrail: trustSelfApprovalGuardrail.applySelfApprovalGuardrail,
      };
    },
    async restore(): Promise<RulesRestoreGroup> {
      const restore = await import("./restore.ts");
      return {
        readRetirement: restore.readRetirement,
        restoreRule: restore.restoreRule,
      };
    },
    async restoreReads(): Promise<RulesRestoreReadsGroup> {
      const [evidenceRead, evidence, preferenceStore] = await Promise.all([
        import("./evidence-read.ts"),
        import("./evidence.ts"),
        import("./preference-store.ts"),
      ]);
      return {
        privateEvidenceCounts: evidenceRead.privateEvidenceCounts,
        readStoreEvidence: evidenceRead.readStoreEvidence,
        matchEvidenceForSlug: evidence.matchEvidenceForSlug,
        preferencesStoreOnly: preferenceStore.preferencesStoreOnly,
      };
    },
    async dreamScan(): Promise<RulesDreamScanGroup> {
      const [lifecycleTombstoneRead, memoryPages, preference, signal] = await Promise.all([
        import("./lifecycle/tombstone-read.ts"),
        import("./memory-pages.ts"),
        import("./preference.ts"),
        import("./signal.ts"),
      ]);
      return {
        buildChainLookup: lifecycleTombstoneRead.buildChainLookup,
        legacyMemoryPage: memoryPages.legacyMemoryPage,
        storeMemoryPages: memoryPages.storeMemoryPages,
        parsePreferenceMeta: preference.parsePreferenceMeta,
        parseSignalPage: signal.parseSignalPage,
      };
    },
    async upkeepScan(): Promise<RulesUpkeepScanGroup> {
      const [
        memoryPages,
        preference,
        mergeCandidates,
        ruleSubjectStore,
        ruleSubjectSummary,
        trustRetrievalGate,
      ] = await Promise.all([
        import("./memory-pages.ts"),
        import("./preference.ts"),
        import("./merge-candidates.ts"),
        import("./rule-subject-store.ts"),
        import("./rule-subject-summary.ts"),
        import("./trust/retrieval-gate.ts"),
      ]);
      return {
        memoryFromStore: memoryPages.memoryFromStore,
        storePagesIn: memoryPages.storePagesIn,
        parsePreference: preference.parsePreference,
        parsePreferenceMeta: preference.parsePreferenceMeta,
        findMergeCandidates: mergeCandidates.findMergeCandidates,
        readRuleSubjects: ruleSubjectStore.readRuleSubjects,
        ruleSummaryOf: ruleSubjectSummary.ruleSummaryOf,
        classifyRetrievalTrust: trustRetrievalGate.classifyRetrievalTrust,
      };
    },
    async upkeepRecords(): Promise<RulesUpkeepRecordsGroup> {
      const [memoryPages, preference, memoryPageRecords] = await Promise.all([
        import("./memory-pages.ts"),
        import("./preference.ts"),
        import("./memory-page-records.ts"),
      ]);
      return {
        memoryFromStore: memoryPages.memoryFromStore,
        parsePreference: preference.parsePreference,
        storePreferenceRecords: memoryPageRecords.storePreferenceRecords,
      };
    },
    async upkeepWork(): Promise<RulesUpkeepWorkGroup> {
      const [merge, preferencePageWrite, preferenceStore] = await Promise.all([
        import("./merge.ts"),
        import("./preference-page-write.ts"),
        import("./preference-store.ts"),
      ]);
      return {
        MERGE_POLICY_MEMBERS: merge.MERGE_POLICY_MEMBERS,
        mergePreferences: merge.mergePreferences,
        storePreferencePages: preferencePageWrite.storePreferencePages,
        storePreferenceEntry: preferenceStore.storePreferenceEntry,
      };
    },
    async upkeepRecovery(): Promise<RulesUpkeepRecoveryGroup> {
      const [captureBoundary, deadLetter, extractSignals, gatesDurability] = await Promise.all([
        import("./capture-boundary.ts"),
        import("./dead-letter.ts"),
        import("./extract-signals.ts"),
        import("./gates/durability.ts"),
      ]);
      return {
        buildCaptureBoundary: captureBoundary.buildCaptureBoundary,
        isDeadLetterLane: deadLetter.isDeadLetterLane,
        commitExtractedSignals: extractSignals.commitExtractedSignals,
        classifyDurability: gatesDurability.classifyDurability,
        resolveDurabilityDenylist: gatesDurability.resolveDurabilityDenylist,
      };
    },
    async diagnosticReads(): Promise<RulesDiagnosticReadsGroup> {
      const [
        activeBudgetPressure,
        captureBoundary,
        commitment,
        compiledDigestPath,
        gatesLegacyArchive,
        lessonsPromotion,
        memoryPageRecords,
        memoryPages,
        preferenceStore,
        preference,
        ruleSubjectStore,
        ruleSubjectSummary,
        signalArchive,
        signal,
        trustComputeTrustVerdict,
        trustComputeVerificationDelta,
        trustInstructionFileCeiling,
      ] = await Promise.all([
        import("./active-budget-pressure.ts"),
        import("./capture-boundary.ts"),
        import("./commitment.ts"),
        import("./compiled-digest-path.ts"),
        import("./gates/legacy-archive.ts"),
        import("./lessons-promotion.ts"),
        import("./memory-page-records.ts"),
        import("./memory-pages.ts"),
        import("./preference-store.ts"),
        import("./preference.ts"),
        import("./rule-subject-store.ts"),
        import("./rule-subject-summary.ts"),
        import("./signal-archive.ts"),
        import("./signal.ts"),
        import("./trust/compute-trust-verdict.ts"),
        import("./trust/compute-verification-delta.ts"),
        import("./trust/instruction-file-ceiling.ts"),
      ]);
      return {
        computeActiveBudgetPressure: activeBudgetPressure.computeActiveBudgetPressure,
        buildCaptureBoundary: captureBoundary.buildCaptureBoundary,
        readCommitmentTier: commitment.readCommitmentTier,
        validateCommitmentTier: commitment.validateCommitmentTier,
        compiledDigestPath: compiledDigestPath.compiledDigestPath,
        readRemovalMarker: gatesLegacyArchive.readRemovalMarker,
        LESSONS_APPROVALS_FILE: lessonsPromotion.LESSONS_APPROVALS_FILE,
        lessonIdsInBlockBody: lessonsPromotion.lessonIdsInBlockBody,
        lessonsApprovalsPath: lessonsPromotion.lessonsApprovalsPath,
        planLessonsBlock: lessonsPromotion.planLessonsBlock,
        readLessonApprovals: lessonsPromotion.readLessonApprovals,
        storePreferenceRecords: memoryPageRecords.storePreferenceRecords,
        storeSignalRecords: memoryPageRecords.storeSignalRecords,
        INBOX_FOLDER_STATES: memoryPages.INBOX_FOLDER_STATES,
        memoryFromStore: memoryPages.memoryFromStore,
        signalPageRaw: memoryPages.signalPageRaw,
        storeMemoryPage: memoryPages.storeMemoryPage,
        storeRecordPages: memoryPages.storeRecordPages,
        holdsRuleRetiredUnused: preferenceStore.holdsRuleRetiredUnused,
        BrainStatusFolderMismatchError: preference.BrainStatusFolderMismatchError,
        parsePreference: preference.parsePreference,
        parsePreferenceMeta: preference.parsePreferenceMeta,
        parseRetired: preference.parseRetired,
        parseRetiredMeta: preference.parseRetiredMeta,
        readRuleSubjects: ruleSubjectStore.readRuleSubjects,
        ruleSummaryOf: ruleSubjectSummary.ruleSummaryOf,
        archiveEnabled: signalArchive.archiveEnabled,
        selectArchivableSignals: signalArchive.selectArchivableSignals,
        parseSignal: signal.parseSignal,
        parseStoreSignal: signal.parseStoreSignal,
        computeTrustVerdict: trustComputeTrustVerdict.computeTrustVerdict,
        computeVerificationDelta: trustComputeVerificationDelta.computeVerificationDelta,
        checkInstructionFileCeiling: trustInstructionFileCeiling.checkInstructionFileCeiling,
      };
    },
    async diagnosticWork(): Promise<RulesDiagnosticWorkGroup> {
      const [memoryPageRecords, memoryPages, preferencePageWrite, preferenceStore, preference] =
        await Promise.all([
          import("./memory-page-records.ts"),
          import("./memory-pages.ts"),
          import("./preference-page-write.ts"),
          import("./preference-store.ts"),
          import("./preference.ts"),
        ]);
      return {
        storePreferenceRecords: memoryPageRecords.storePreferenceRecords,
        memoryFromStore: memoryPages.memoryFromStore,
        storeMemoryPageAt: memoryPages.storeMemoryPageAt,
        routePreferencePage: preferencePageWrite.routePreferencePage,
        preferenceLockTarget: preferenceStore.preferenceLockTarget,
        preferencesStoreOnly: preferenceStore.preferencesStoreOnly,
        loadPreference: preference.loadPreference,
        parsePreference: preference.parsePreference,
        preferencePrivacy: preference.preferencePrivacy,
        preferenceStoreRecords: preference.preferenceStoreRecords,
        storeFieldsOf: preference.storeFieldsOf,
      };
    },
    async groups<K extends RulesGroupName>(...names: ReadonlyArray<K>): Promise<RulesGroupsOf<K>> {
      const loaded = await Promise.all(names.map((name) => handle[name]()));
      return Object.assign({}, ...loaded) as RulesGroupsOf<K>;
    },
  };
  return handle;
}
