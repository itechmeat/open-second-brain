/**
 * The claims operations the rule writers take from a tool of this server,
 * composed at the demand point: the claims door loads when a rule tool
 * opens its policy, and no tool registry imports this file. The policy
 * groups a notes tool hands over load here the same way.
 */

import type {
  EntityAliasVerdictPort,
  DoctorReadsPort,
  DoctorRepairPort,
  DoctorMigrationPort,
  DoctorUpkeepPort,
} from "../core/brain/doctor/index.ts";
import type { PolicyGroupName, PolicyGroupsOf } from "../core/brain/policy/index.ts";
import type {
  BasenameReadPolicy,
  NoteRootsPolicy,
  NoteBatchPolicy,
  NoteTargetPolicy,
  RetiredReadPolicy,
  WikilinkRetargetPolicy,
  SessionSubmitPolicy,
  NotesLogGroup,
  NotesMarkersGroup,
  NotesPageIdsGroup,
  NotesRecordReadsGroup,
  NotesRetargetGroup,
  NotesWalkGroup,
} from "../core/brain/notes/index.ts";
import type { MarkerGrammarPort } from "../core/brain/text/neutralize-markdown.ts";
import type {
  MaintenanceCollectPolicy,
  CustomTaskSettingsPort,
  DedupVerdictPort,
  HygieneApplyPort,
  HygieneScanPort,
  PayloadReferencesPort,
  StoreMemoryPort,
  LaneTaskBuildOptions,
  PageLintPolicy,
} from "../core/upkeep/index.ts";
import type { SnapshotHygieneScan } from "../core/brain/temporal/operator-snapshot.ts";
import {
  MAINTENANCE_CUSTOM_TASKS_CONFIG_KEY,
  MAINTENANCE_CUSTOM_TASKS_ENV,
  resolveMaintenanceCustomTasksSwitch,
  resolveMaintenanceEmbeddings,
  resolveVault,
} from "../core/config.ts";
import type { SourceReadPort } from "../core/brain/portability/index.ts";
import type { BacklinkIndexPort, OrphanSessionPort } from "../core/brain/link-graph/index.ts";
import type { IntakeReviewPort } from "../core/sources/intake/intake-reach.ts";
import type { RuleClaimsPort } from "../core/rules/index.ts";
import type { TransitionImport } from "../core/view/auto-render.ts";
import type { PackStampReads, RecordReads, SearchConfigOperations } from "../core/search/index.ts";

/** The claims door's operations, as the rule writers read them from their caller. */
export async function ruleClaimsOperations(): Promise<RuleClaimsPort> {
  const claims = await (
    await import("../core/claims/index.ts")
  )
    .openClaims()
    .groups("claimGraph", "deadEnds", "entityIndex", "guards", "ledger", "schemaPack");
  return {
    loadSchemaPack: claims.loadSchemaPack,
    listDeadEnds: claims.listDeadEnds,
    buildEntityIndex: claims.buildEntityIndex,
    guardEntityMerge: claims.guardEntityMerge,
    mergeFrontmatterTiered: claims.mergeFrontmatterTiered,
    FrontmatterTierConflictError: claims.FrontmatterTierConflictError,
    buildClaimGraph: claims.buildClaimGraph,
    whatContests: claims.whatContests,
    whatReplaced: claims.whatReplaced,
    readClaimEvents: claims.readClaimEvents,
    appendClaimEvent: claims.appendClaimEvent,
    ClaimWindowRefusal: claims.ClaimWindowRefusal,
    correctionEndState: claims.correctionEndState,
    isValidityPoint: claims.isValidityPoint,
  };
}

/**
 * The members of the named policy operation groups a notes tool hands
 * over, loaded at the demand point.
 */
export async function policyGroups<K extends PolicyGroupName>(
  ...names: K[]
): Promise<PolicyGroupsOf<K>> {
  const { openPolicy } = await import("../core/brain/policy/index.ts");
  return openPolicy({ vault: null, configPath: "unused" }).groups(...names);
}

/**
 * The import of late legacy writes the view step of a dream pass runs, with
 * the preference bodies it takes, loaded before the pass begins.
 */
export async function loadTransitionImport(): Promise<TransitionImport> {
  const { openRules } = await import("../core/rules/index.ts");
  const { preferencePageBody, withPreferenceProse } = await openRules().preferenceText();
  const { openStoreMigration } = await import("../core/store-migration/index.ts");
  const { runAutoTransition } = await openStoreMigration().transition();
  return { preferenceText: { preferencePageBody, withPreferenceProse }, runAutoTransition };
}

/** The schema pack read and the write binding check the submit of a write session reads. */
export async function sessionSubmitOperations(): Promise<SessionSubmitPolicy> {
  const { checkWriteBinding } = await policyGroups("binding");
  const claims = await (await import("../core/claims/index.ts")).openClaims().groups("schemaPack");
  return { checkWriteBinding, loadSchemaPack: claims.loadSchemaPack };
}

/** The view folder guard, the owner gate and the review disposition of a note write. */
async function noteGateOperations() {
  const rules = await (await import("../core/rules/index.ts")).openRules().groups("gates");
  return {
    viewFolderRefusalWith: rules.viewFolderRefusalWith,
    refuseCrossOwnerWrite: rules.refuseCrossOwnerWrite,
    decideWriteDisposition: rules.decideWriteDisposition,
    refuseDocumentDeny: rules.refuseDocumentDeny,
  };
}

/** The vault scope, write binding and gate operations a note write reads. */
export async function noteWriteOperations() {
  return { ...(await policyGroups("scope", "binding")), ...(await noteGateOperations()) };
}

/** The vault map readers a walk over the note roots reads. */
export async function vaultMapOperations(): Promise<
  Pick<NoteRootsPolicy, "loadVaultMap" | "resolveTokens">
> {
  const rules = await (await import("../core/rules/index.ts")).openRules().groups("vaultMap");
  return { loadVaultMap: rules.loadVaultMap, resolveTokens: rules.resolveTokens };
}

/** The walk over the note roots and the marker reader a scan of the open loops runs. */
export async function openLoopOperations(): Promise<
  Pick<NotesWalkGroup, "buildNoteWalkRules" | "resolveNoteRoots" | "walkMarkdownFiles"> &
    Pick<NotesMarkersGroup, "discoverMarkers">
> {
  const notes = await (
    await import("../core/brain/notes/index.ts")
  )
    .openNotes()
    .groups("walk", "markers");
  return {
    buildNoteWalkRules: notes.buildNoteWalkRules,
    resolveNoteRoots: notes.resolveNoteRoots,
    walkMarkdownFiles: notes.walkMarkdownFiles,
    discoverMarkers: notes.discoverMarkers,
  };
}

/** The merge chain, the preference pages and the folder pages the duplicate and lint scans read. */
export async function mergedLinkOperations(): Promise<MaintenanceCollectPolicy> {
  const notes = await (await import("../core/brain/notes/index.ts")).openNotes().groups("pageIds");
  const rules = await (
    await import("../core/rules/index.ts")
  )
    .openRules()
    .groups("preferencePages", "pages");
  return {
    MergeChainError: notes.MergeChainError,
    resolveCanonicalId: notes.resolveCanonicalId,
    memoryFolderPages: rules.memoryFolderPages,
    preferencesStoreOnly: rules.preferencesStoreOnly,
    rewriteStorePreference: rules.rewriteStorePreference,
    storePreferencePages: rules.storePreferencePages,
  };
}

/** The wikilink retarget, with the vault scope and the preference page writers it reads. */
export async function retargetOperations(): Promise<WikilinkRetargetPolicy & NotesRetargetGroup> {
  const scope = await policyGroups("scope");
  const rules = await (
    await import("../core/rules/index.ts")
  )
    .openRules()
    .groups("preferencePages");
  const notes = await (await import("../core/brain/notes/index.ts")).openNotes().groups("retarget");
  return {
    basenameCollides: notes.basenameCollides,
    retargetWikilinks: notes.retargetWikilinks,
    resolveVaultScopeAt: scope.resolveVaultScopeAt,
    matchScope: scope.matchScope,
    mayDescend: scope.mayDescend,
    pathCovers: scope.pathCovers,
    rewriteStorePreference: rules.rewriteStorePreference,
    storePreferencePages: rules.storePreferencePages,
  };
}

/** What a note or folder move reads: its targets and the retarget of the links to them. */
export async function noteLifecycleOperations(): Promise<
  NoteTargetPolicy & WikilinkRetargetPolicy
> {
  const policy = await policyGroups("scope", "binding");
  const rules = await (
    await import("../core/rules/index.ts")
  )
    .openRules()
    .groups("gates", "preferencePages");
  return {
    resolveVaultScopeAt: policy.resolveVaultScopeAt,
    inspectPathAt: policy.inspectPathAt,
    matchScope: policy.matchScope,
    mayDescend: policy.mayDescend,
    pathCovers: policy.pathCovers,
    checkWriteBinding: policy.checkWriteBinding,
    viewFolderRefusalWith: rules.viewFolderRefusalWith,
    rewriteStorePreference: rules.rewriteStorePreference,
    storePreferencePages: rules.storePreferencePages,
  };
}

/** What a pass and a repair of the doctor read of the store migration. */
async function doctorMigrationReads(): Promise<DoctorMigrationPort> {
  const migration = await (
    await import("../core/store-migration/index.ts")
  )
    .openStoreMigration()
    .groups("diagnostics", "report", "sizes");
  return {
    AUTO_MIGRATION_STATE: migration.AUTO_MIGRATION_STATE,
    autoMigrationReport: migration.autoMigrationReport,
    cohortStatusHere: migration.cohortStatusHere,
    describeBytes: migration.describeBytes,
    interruptedSwitch: migration.interruptedSwitch,
    legacyDeviceEvidence: migration.legacyDeviceEvidence,
    legacyTreeRemovedRecords: migration.legacyTreeRemovedRecords,
    migrationDir: migration.migrationDir,
    migrationStoreHere: migration.migrationStoreHere,
    misfiledLaneIds: migration.misfiledLaneIds,
    ownMigrationRunRead: migration.ownMigrationRunRead,
    readSelfHealUpgradeLock: migration.readSelfHealUpgradeLock,
    readSyncCopiesArchive: migration.readSyncCopiesArchive,
    relocationSurface: migration.relocationSurface,
    selfHealUpgradeLockPath: migration.selfHealUpgradeLockPath,
    standingDoneRecords: migration.standingDoneRecords,
    syncCopiesListPath: migration.syncCopiesListPath,
    treeBytes: migration.treeBytes,
  };
}

/**
 * What the doctor pass reads from other modules: the diagnostic groups of
 * the settings, the rules, the claims and the search index, three groups of
 * upkeep, the reads of the store migration, the record views, the notes
 * operations and the link graph operations.
 */
export async function doctorReadOperations(): Promise<
  DoctorReadsPort &
    DoctorUpkeepPort &
    DoctorMigrationPort &
    BasenameReadPolicy &
    RetiredReadPolicy &
    NotesRecordReadsGroup &
    Pick<NotesPageIdsGroup, "pageIdToPath" | "reportMergeChain"> &
    MarkerGrammarPort &
    BacklinkIndexPort &
    OrphanSessionPort &
    StoreMemoryPort &
    PayloadReferencesPort
> {
  const rules = await (
    await import("../core/rules/index.ts")
  )
    .openRules()
    .groups("diagnosticReads", "pages", "pageRecords", "preferences", "signals");
  const links = await (
    await import("../core/brain/link-graph/index.ts")
  )
    .openLinkGraph()
    .groups("backlinks", "sessionRefs");
  const notes = await (
    await import("../core/brain/notes/index.ts")
  )
    .openNotes()
    .groups("markers", "pageIds", "recordReads");
  const claims = await (await import("../core/claims/index.ts")).openClaims().diagnosticReads();
  const search = await (await import("../core/search/index.ts")).openSearch().diagnostics();
  const settings = await (
    await import("../core/brain/policy/index.ts")
  )
    .openPolicy({ vault: null, configPath: "unused" })
    .diagnosticSettings();
  const upkeep = await (
    await import("../core/upkeep/index.ts")
  )
    .openUpkeep()
    .groups("payloads", "staleDependencies", "storageSizes");
  const storeReads = await doctorMigrationReads();
  return {
    ...storeReads,
    BRAIN_SESSION_PAYLOAD_DEFAULTS: settings.BRAIN_SESSION_PAYLOAD_DEFAULTS,
    brainConfigExists: settings.brainConfigExists,
    denyRulesOutside: settings.denyRulesOutside,
    INJECT_BUDGET_CHARS_DEFAULT: settings.INJECT_BUDGET_CHARS_DEFAULT,
    loadBrainConfig: settings.loadBrainConfig,
    loadBrainConfigDetailedAt: settings.loadBrainConfigDetailedAt,
    loadPermissionsDocument: settings.loadPermissionsDocument,
    loadPermissionsDocumentForAt: settings.loadPermissionsDocumentForAt,
    PERMISSIONS_DOCUMENT_REL: settings.PERMISSIONS_DOCUMENT_REL,
    PERMISSIONS_SETTING_LABEL: settings.PERMISSIONS_SETTING_LABEL,
    PermissionsDocumentError: settings.PermissionsDocumentError,
    readSettingsInStore: settings.readSettingsInStore,
    resolveEmbeddingSunsetDeclaration: settings.resolveEmbeddingSunsetDeclaration,
    resolveHealth: settings.resolveHealth,
    resolveLessonsPromotionScopes: settings.resolveLessonsPromotionScopes,
    resolveSessionPayloadPolicy: settings.resolveSessionPayloadPolicy,
    resolveStorage: settings.resolveStorage,
    resolveVaultScopeAt: settings.resolveVaultScopeAt,
    STORE_SETTINGS_SOURCE: settings.STORE_SETTINGS_SOURCE,
    storedPermissionsText: settings.storedPermissionsText,
    walkVaultScopeAt: settings.walkVaultScopeAt,
    archiveEnabled: rules.archiveEnabled,
    BrainStatusFolderMismatchError: rules.BrainStatusFolderMismatchError,
    buildCaptureBoundary: rules.buildCaptureBoundary,
    checkInstructionFileCeiling: rules.checkInstructionFileCeiling,
    compiledDigestPath: rules.compiledDigestPath,
    computeActiveBudgetPressure: rules.computeActiveBudgetPressure,
    computeTrustVerdict: rules.computeTrustVerdict,
    computeVerificationDelta: rules.computeVerificationDelta,
    INBOX_FOLDER_STATES: rules.INBOX_FOLDER_STATES,
    lessonIdsInBlockBody: rules.lessonIdsInBlockBody,
    LESSONS_APPROVALS_FILE: rules.LESSONS_APPROVALS_FILE,
    lessonsApprovalsPath: rules.lessonsApprovalsPath,
    parsePreference: rules.parsePreference,
    parsePreferenceMeta: rules.parsePreferenceMeta,
    parseRetiredMeta: rules.parseRetiredMeta,
    parseStoreSignal: rules.parseStoreSignal,
    planLessonsBlock: rules.planLessonsBlock,
    readCommitmentTier: rules.readCommitmentTier,
    readLessonApprovals: rules.readLessonApprovals,
    readRemovalMarker: rules.readRemovalMarker,
    readRuleSubjects: rules.readRuleSubjects,
    ruleSummaryOf: rules.ruleSummaryOf,
    selectArchivableSignals: rules.selectArchivableSignals,
    signalPageRaw: rules.signalPageRaw,
    storeMemoryPage: rules.storeMemoryPage,
    storePreferenceRecords: rules.storePreferenceRecords,
    storeSignalRecords: rules.storeSignalRecords,
    validateCommitmentTier: rules.validateCommitmentTier,
    anyDiffersOnlyByQuoteVariant: claims.anyDiffersOnlyByQuoteVariant,
    BRAIN_CONFIG_TARGET: claims.BRAIN_CONFIG_TARGET,
    buildEntityIndex: claims.buildEntityIndex,
    conflictClaimants: claims.conflictClaimants,
    entityIndexOver: claims.entityIndexOver,
    ENTITY_CONFLICT_KIND: claims.ENTITY_CONFLICT_KIND,
    ENTITY_QUOTE_VARIANT_CAUSE: claims.ENTITY_QUOTE_VARIANT_CAUSE,
    ENTITY_STATUS_SCOPE: claims.ENTITY_STATUS_SCOPE,
    entityLexicalAliasCandidates: claims.entityLexicalAliasCandidates,
    entityStatusInScope: claims.entityStatusInScope,
    findMalformedEntityLabels: claims.findMalformedEntityLabels,
    isPersonCategory: claims.isPersonCategory,
    listDeadEnds: claims.listDeadEnds,
    normalizeEntityName: claims.normalizeEntityName,
    PERSON_NICKNAMES_ARTIFACT_REL: claims.PERSON_NICKNAMES_ARTIFACT_REL,
    resolveEntitySemanticDedupConfig: claims.resolveEntitySemanticDedupConfig,
    resolvePersonDerivedIndex: claims.resolvePersonDerivedIndex,
    schemaMutationAuditDir: claims.schemaMutationAuditDir,
    assertHttpEgressEndpoint: search.assertHttpEgressEndpoint,
    chunkHoldExclusion: search.chunkHoldExclusion,
    classifyEmbeddingSunset: search.classifyEmbeddingSunset,
    classifyRerankSunset: search.classifyRerankSunset,
    EMBEDDING_SUNSET: search.EMBEDDING_SUNSET,
    EMBEDDING_SUNSET_SOURCE: search.EMBEDDING_SUNSET_SOURCE,
    EMBEDDING_SUNSET_SURVEY: search.EMBEDDING_SUNSET_SURVEY,
    EMBEDDING_SUNSET_SURVEY_HORIZON_DAYS: search.EMBEDDING_SUNSET_SURVEY_HORIZON_DAYS,
    EMBEDDING_SUNSET_UNDETERMINED_REASON: search.EMBEDDING_SUNSET_UNDETERMINED_REASON,
    extractEntities: search.extractEntities,
    heldChunkDocCensus: search.heldChunkDocCensus,
    LAST_INDEXED_AT_STATE_KEY: search.LAST_INDEXED_AT_STATE_KEY,
    loadRerankRegistry: search.loadRerankRegistry,
    LOCAL_EMBEDDING_MODEL: search.LOCAL_EMBEDDING_MODEL,
    readFreshenState: search.readFreshenState,
    readPendingVectorCensus: search.readPendingVectorCensus,
    RERANK_SUNSET_SURVEY: search.RERANK_SUNSET_SURVEY,
    resolveSearchConfig: search.resolveSearchConfig,
    staleBaseline: search.staleBaseline,
    staleEmbeddings: search.staleEmbeddings,
    summarizeRecallTelemetry: search.summarizeRecallTelemetry,
    withReadonlyIndex: search.withReadonlyIndex,
    auditStaleDependencies: upkeep.auditStaleDependencies,
    buildPayloadInventory: upkeep.buildPayloadInventory,
    findOversizedContinuityRows: upkeep.findOversizedContinuityRows,
    isNameablePlace: upkeep.isNameablePlace,
    outsideReferences: upkeep.outsideReferences,
    forecastStorageUsage: upkeep.forecastStorageUsage,
    measureStorageUsage: upkeep.measureStorageUsage,
    StaleDependencyReadError: upkeep.StaleDependencyReadError,
    STORAGE_FORECAST_TIER: upkeep.STORAGE_FORECAST_TIER,
    storeRecordPages: rules.storeRecordPages,
    UNSTAGED_STATES: rules.UNSTAGED_STATES,
    storeRetiredRecords: rules.storeRetiredRecords,
    parseRetired: rules.parseRetired,
    storePagesIn: rules.storePagesIn,
    memoryFromStore: rules.memoryFromStore,
    resolveVault,
    storeMemoryRead: rules.storeMemoryRead,
    parseSignal: rules.parseSignal,
    buildBacklinkIndex: links.buildBacklinkIndex,
    ORPHAN_SESSION_SITE: links.ORPHAN_SESSION_SITE,
    collectKnownSessionIds: links.collectKnownSessionIds,
    scanOrphanedSessionRefs: links.scanOrphanedSessionRefs,
    collectAllBasenames: notes.collectAllBasenames,
    readAllRetiredRecords: notes.readAllRetiredRecords,
    readLogSnapshot: notes.readLogSnapshot,
    pageIdToPath: notes.pageIdToPath,
    reportMergeChain: notes.reportMergeChain,
    markerGrammar: notes.MARKDOWN_MARKER_GRAMMAR,
  };
}

/** What a repair and a remediation take beyond the pass: the rule writers and the repair codes. */
export async function doctorRepairOperations(): Promise<DoctorRepairPort> {
  const work = await (await import("../core/rules/index.ts")).openRules().diagnosticWork();
  const signals = await (
    await import("../core/brain/policy/index.ts")
  )
    .openPolicy({ vault: null, configPath: "unused" })
    .diagnosticSignals();
  return {
    storePreferenceRecords: work.storePreferenceRecords,
    memoryFromStore: work.memoryFromStore,
    storeMemoryPageAt: work.storeMemoryPageAt,
    routePreferencePage: work.routePreferencePage,
    preferenceLockTarget: work.preferenceLockTarget,
    preferencesStoreOnly: work.preferencesStoreOnly,
    loadPreference: work.loadPreference,
    parsePreference: work.parsePreference,
    preferencePrivacy: work.preferencePrivacy,
    preferenceStoreRecords: work.preferenceStoreRecords,
    storeFieldsOf: work.storeFieldsOf,
    REPAIR_CODE: signals.REPAIR_CODE,
    resolveSignal: signals.resolveSignal,
  };
}

/** The backlink index build of the link graph module. */
export async function backlinkIndexOperation(): Promise<
  Pick<BacklinkIndexPort, "buildBacklinkIndex">
> {
  const links = await (
    await import("../core/brain/link-graph/index.ts")
  )
    .openLinkGraph()
    .groups("backlinks");
  return { buildBacklinkIndex: links.buildBacklinkIndex };
}

/** The backlink index build with the page view it reads, for the resources that render from it. */
export async function resourceBacklinkOperations(): Promise<BacklinkIndexPort> {
  const rules = await (await import("../core/rules/index.ts")).openRules().groups("pages");
  return { ...(await backlinkIndexOperation()), storePagesIn: rules.storePagesIn };
}

/** The notes operations the lint of written pages calls, and the page view its basename index reads. */
export async function pageLintOperations(): Promise<PageLintPolicy> {
  const rules = await (await import("../core/rules/index.ts")).openRules().groups("pages");
  const notes = await (
    await import("../core/brain/notes/index.ts")
  )
    .openNotes()
    .groups("artifacts", "pageIds", "recordReads");
  const claims = await (await import("../core/claims/index.ts")).openClaims().groups("schemaPack");
  return {
    loadSchemaPack: claims.loadSchemaPack,
    storeRecordPages: rules.storeRecordPages,
    UNSTAGED_STATES: rules.UNSTAGED_STATES,
    collectAllBasenames: notes.collectAllBasenames,
    MergeChainError: notes.MergeChainError,
    pageIdToPath: notes.pageIdToPath,
    reportMergeChain: notes.reportMergeChain,
    resolveCanonicalId: notes.resolveCanonicalId,
    validateArtifact: notes.validateArtifact,
  };
}

/** The review queue operations and the marker grammar an intake of extracted entities reads. */
export async function intakeReviewOperations(): Promise<IntakeReviewPort> {
  const notes = await (
    await import("../core/brain/notes/index.ts")
  )
    .openNotes()
    .groups("markers", "pending");
  return {
    assertStagedTargetsAtReach: notes.assertStagedTargetsAtReach,
    listPendingPages: notes.listPendingPages,
    stageForReview: notes.stageForReview,
    markerGrammar: notes.MARKDOWN_MARKER_GRAMMAR,
  };
}

/** The log note writer a session checkpoint appends its diary line with. */
export async function logNoteOperation(): Promise<NotesLogGroup> {
  const notes = await (await import("../core/brain/notes/index.ts")).openNotes().groups("log");
  return { appendBrainNote: notes.appendBrainNote };
}

/** What a write batch reads beside a note write: the evidence writer and its judges. */
export async function noteBatchOperations(): Promise<
  Pick<
    NoteBatchPolicy,
    "appendApplyEvidence" | "applyEvidencePrivacy" | "isApplyEvidenceTargetPresent"
  >
> {
  const rules = await (await import("../core/rules/index.ts")).openRules().groups("evidence");
  return {
    appendApplyEvidence: rules.appendApplyEvidence,
    applyEvidencePrivacy: rules.applyEvidencePrivacy,
    isApplyEvidenceTargetPresent: rules.isApplyEvidenceTargetPresent,
  };
}

/** The signal page readers the sources dashboard reads. */
export async function sourceReadOperations(): Promise<SourceReadPort> {
  const rules = await (
    await import("../core/rules/index.ts")
  )
    .openRules()
    .groups("pages", "signals");
  return { memoryFolderPages: rules.memoryFolderPages, parseSignalPage: rules.parseSignalPage };
}

/** The reads of memory records a query by preference or topic runs. */
export async function recordReadOperations(): Promise<RecordReads> {
  const rules = await (await import("../core/rules/index.ts")).openRules().groups("recordReads");
  return {
    buildChainLookup: rules.buildChainLookup,
    filterExpired: rules.filterExpired,
    isExpired: rules.isExpired,
    memoryFolderPages: rules.memoryFolderPages,
    memoryPageNamed: rules.memoryPageNamed,
    parsePreferenceMeta: rules.parsePreferenceMeta,
    parseRetiredMeta: rules.parseRetiredMeta,
    parseSignalPage: rules.parseSignalPage,
  };
}

/** The setting and rule page reads the provenance stamp of a context pack runs. */
export async function packStampOperations(): Promise<PackStampReads> {
  const policy = await policyGroups("settingReads");
  const rules = await (await import("../core/rules/index.ts")).openRules().groups("recordReads");
  return { ...policy, listPreferenceFiles: rules.listPreferenceFiles };
}

/**
 * What a resolution of the search configuration at `configPath` takes from
 * its caller. The custody and the decision model are loaded only when that
 * configuration asks for them. The policy handle stays open: the resolved
 * configuration carries its members.
 */
export async function searchConfigOperations(configPath: string): Promise<SearchConfigOperations> {
  const { searchConfigNeeds } = await (
    await import("../core/search/index.ts")
  )
    .openSearch()
    .config();
  const { readDeviceId } = await import("../core/config.ts");
  const policy = await policyGroups("scope");
  const needs = searchConfigNeeds(configPath);
  let operations: SearchConfigOperations = {
    readDeviceId,
    resolveVaultScope: policy.resolveVaultScopeAt,
  };
  if (needs.custody) {
    const secrets = await import("../core/brain/secrets/index.ts");
    operations = {
      ...operations,
      resolveMergedValue: secrets.resolveMergedValue,
      resolveNamedSecret: secrets.resolveNamedSecret,
    };
  }
  if (needs.decision) {
    const decision = await (
      await import("../core/decision-model/index.ts")
    )
      .openDecisionModel()
      .groups("config");
    operations = {
      ...operations,
      decisionModelModeFor: decision.decisionModelModeFor,
      decisionThresholdsPathFor: decision.decisionThresholdsPathFor,
      resolveDecisionModelConfig: decision.resolveDecisionModelConfig,
    };
  }
  return operations;
}

/** What a hygiene scan reads of the rules and the claims. */
export async function hygieneScanOperations(): Promise<HygieneScanPort> {
  const {
    classifyRetrievalTrust,
    findMergeCandidates,
    memoryFromStore,
    parsePreference,
    parsePreferenceMeta,
    readRuleSubjects,
    ruleSummaryOf,
    storePagesIn,
  } = await (await import("../core/rules/index.ts")).openRules().groups("upkeepScan");
  const {
    computeTruthStateWithConflicts,
    readClaimEvents,
    ENTITY_STATUS_SCOPE,
    entityStatusInScope,
    BRAIN_ENTITY_KIND,
  } = await (await import("../core/claims/index.ts")).openClaims().groups("upkeepScan");
  return {
    classifyRetrievalTrust,
    findMergeCandidates,
    memoryFromStore,
    parsePreference,
    parsePreferenceMeta,
    readRuleSubjects,
    ruleSummaryOf,
    storePagesIn,
    computeTruthStateWithConflicts,
    readClaimEvents,
    ENTITY_STATUS_SCOPE,
    entityStatusInScope,
    BRAIN_ENTITY_KIND,
  };
}

/** The hygiene scan of an operator snapshot, bound to its operations. */
export async function snapshotHygieneScan(): Promise<SnapshotHygieneScan> {
  const operations = await hygieneScanOperations();
  const { runHygieneScan } = await (
    await import("../core/upkeep/index.ts")
  )
    .openUpkeep()
    .hygieneScan();
  return (vault, options) => runHygieneScan(vault, { ...options, operations });
}

/** What the application of a hygiene plan calls beside the policy of its writes. */
export async function hygieneApplyOperations(): Promise<HygieneApplyPort> {
  const rules = await (await import("../core/rules/index.ts")).openRules().groups("upkeepWork");
  const claims = await (
    await import("../core/claims/index.ts")
  )
    .openClaims()
    .groups("ledger", "upkeepReads");
  return {
    MERGE_POLICY_MEMBERS: rules.MERGE_POLICY_MEMBERS,
    mergePreferences: rules.mergePreferences,
    storePreferenceEntry: rules.storePreferenceEntry,
    storePreferencePages: rules.storePreferencePages,
    appendClaimEvent: claims.appendClaimEvent,
    buildEntityIndex: claims.buildEntityIndex,
    normalizeEntityName: claims.normalizeEntityName,
  };
}

/** The operations of the decision model a verdict on duplicates calls. */
const decisionOperations: DedupVerdictPort["decisionOperations"] = async () => {
  const {
    advisoryDecisionConfig,
    advisoryUseActive,
    pageEgressFacts,
    DEDUP_QUESTIONS,
    orderByVerdicts,
    runPairVerdicts,
  } = await (
    await import("../core/decision-model/index.ts")
  )
    .openDecisionModel()
    .groups("advisory", "questions", "verdicts");
  return {
    advisoryDecisionConfig,
    advisoryUseActive,
    pageEgressFacts,
    DEDUP_QUESTIONS,
    orderByVerdicts,
    runPairVerdicts,
  };
};

/** What the verdicts on duplicates read; the decision operations load only for a pair to judge. */
export function dedupVerdictOperations(scan: HygieneScanPort): DedupVerdictPort {
  return {
    memoryFromStore: scan.memoryFromStore,
    parsePreference: scan.parsePreference,
    parsePreferenceMeta: scan.parsePreferenceMeta,
    storePagesIn: scan.storePagesIn,
    decisionOperations,
  };
}

/** What the verdicts on alias candidates read; the decision operations load only for a candidate. */
export function entityAliasVerdictOperations(
  reads: Omit<EntityAliasVerdictPort, "decisionOperations">,
): EntityAliasVerdictPort {
  return {
    ENTITY_STATUS_SCOPE: reads.ENTITY_STATUS_SCOPE,
    buildEntityIndex: reads.buildEntityIndex,
    decisionOperations,
    entityLexicalAliasCandidates: reads.entityLexicalAliasCandidates,
    entityStatusInScope: reads.entityStatusInScope,
    resolveEntitySemanticDedupConfig: reads.resolveEntitySemanticDedupConfig,
  };
}

/** The switch of the custom maintenance tasks, read from the configuration. */
export const customTaskSettings: CustomTaskSettingsPort = {
  MAINTENANCE_CUSTOM_TASKS_CONFIG_KEY,
  MAINTENANCE_CUSTOM_TASKS_ENV,
  resolveMaintenanceCustomTasksSwitch,
};

/** What the tasks of the maintenance lane take from their caller, bound to `configPath`. */
export async function laneTaskOperations(
  configPath: string,
): Promise<
  Pick<
    LaneTaskBuildOptions,
    | "customTaskRunner"
    | "customTaskSettings"
    | "maintenanceEmbeddings"
    | "relinkOperations"
    | "newSnapshotGate"
  >
> {
  const claims = await (
    await import("../core/claims/index.ts")
  )
    .openClaims()
    .groups("upkeepReads", "extraction");
  const rules = await (await import("../core/rules/index.ts")).openRules().groups("signals");
  const { createCustomTaskRunner } = await import("../core/runtime/custom-task-host.ts");
  const { oneRecoveryPointGate } = await import("../core/snapshots/snapshot-gate.ts");
  return {
    customTaskRunner: createCustomTaskRunner,
    customTaskSettings,
    maintenanceEmbeddings: resolveMaintenanceEmbeddings,
    relinkOperations: {
      ENTITY_STATUS_SCOPE: claims.ENTITY_STATUS_SCOPE,
      MIN_ANCHOR_FORM_LENGTH: claims.MIN_ANCHOR_FORM_LENGTH,
      buildAnchorables: claims.buildAnchorables,
      buildEntityIndex: claims.buildEntityIndex,
      entityMatchForms: claims.entityMatchForms,
      entityStatusInScope: claims.entityStatusInScope,
      matchFormVariants: claims.matchFormVariants,
      matchVariantsOccurIn: claims.matchVariantsOccurIn,
      normalizeEntityName: claims.normalizeEntityName,
      parseSignal: rules.parseSignal,
      resolveEntityLexicon: claims.resolveEntityLexicon,
    },
    newSnapshotGate: () => oneRecoveryPointGate(() => ({ configPath })),
  };
}
