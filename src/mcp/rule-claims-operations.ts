/**
 * The claims operations the rule writers take from a tool of this server,
 * composed at the demand point: the claims door loads when a rule tool
 * opens its policy, and no tool registry imports this file. The policy
 * groups a notes tool hands over load here the same way.
 */

import { openDream, type DreamStatusOperations } from "../core/dream/index.ts";
import type { BoardNamesGroup } from "../core/board/index.ts";
import type { TopicsViewWriterGroup } from "../core/topics/index.ts";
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
import type { DigestTopicReview } from "../core/delivery/digest-types.ts";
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
  machinePlace,
  resolveMaintenanceCustomTasksSwitch,
  resolveMaintenanceEmbeddings,
  resolveVault,
} from "../core/config.ts";
import type { SourceReadPort } from "../core/brain/portability/index.ts";
import type { BacklinkIndexPort, OrphanSessionPort } from "../core/brain/link-graph/index.ts";
import type { IntakeReviewPort } from "../core/sources/intake/intake-reach.ts";
import type { RuleClaimsPort, RulesDreamScanGroup } from "../core/rules/index.ts";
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

/** The review of topics a digest shows, with the queue operations its read and its check take. */
export async function digestTopicReview(): Promise<DigestTopicReview> {
  const { openTopics } = await import("../core/topics/index.ts");
  const { loadTopicReviewOperations, readTopicReview, renderTopicReview } =
    await openTopics().review();
  const { openDream } = await import("../core/dream/index.ts");
  const { dreamWorkOperation } = await openDream().queue();
  return {
    readTopicReview,
    renderTopicReview,
    dreamWorkOperation,
    ...(await loadTopicReviewOperations()),
  };
}

/**
 * The record views, the notes operations and the link graph operations the
 * doctor pass reads, with the operations of the work queue registered.
 */
export async function doctorReadOperations(): Promise<
  BasenameReadPolicy &
    RetiredReadPolicy &
    NotesRecordReadsGroup &
    Pick<NotesPageIdsGroup, "pageIdToPath" | "reportMergeChain"> &
    MarkerGrammarPort &
    BacklinkIndexPort &
    OrphanSessionPort &
    StoreMemoryPort &
    PayloadReferencesPort &
    RulesDreamScanGroup &
    DreamStatusOperations["decisions"] &
    DreamStatusOperations["settings"] &
    Pick<TopicsViewWriterGroup, "VIEW_WRITER_KINDS" | "foldViewWriter"> &
    Pick<BoardNamesGroup, "chooseBoardFamilyNames" | "entryTaking">
> {
  // The doctor reads the work queue, and reads from the registry who answers
  // each item: the topics register first and the board after them.
  const { openTopics } = await import("../core/topics/index.ts");
  await (await openTopics().work()).registerTopicWork();
  const role = await openTopics().viewWriter();
  const { openBoard } = await import("../core/board/index.ts");
  const boardNames = await openBoard().names();
  await import("../core/maintenance/board-dream-work.ts");
  const { loadDreamStatusOperations } = await openDream().operations();
  const { decisions, settings } = await loadDreamStatusOperations();
  const rules = await (
    await import("../core/rules/index.ts")
  )
    .openRules()
    .groups("dreamScan", "pages", "pageRecords", "preferences", "signals");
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
  const payloads = await (await import("../core/upkeep/index.ts")).openUpkeep().payloads();
  return {
    VIEW_WRITER_KINDS: role.VIEW_WRITER_KINDS,
    foldViewWriter: role.foldViewWriter,
    chooseBoardFamilyNames: boardNames.chooseBoardFamilyNames,
    entryTaking: boardNames.entryTaking,
    storeRecordPages: rules.storeRecordPages,
    UNSTAGED_STATES: rules.UNSTAGED_STATES,
    storeRetiredRecords: rules.storeRetiredRecords,
    parseRetired: rules.parseRetired,
    storePagesIn: rules.storePagesIn,
    memoryFromStore: rules.memoryFromStore,
    resolveVault,
    outsideReferences: payloads.outsideReferences,
    storeMemoryRead: rules.storeMemoryRead,
    parseSignal: rules.parseSignal,
    buildChainLookup: rules.buildChainLookup,
    legacyMemoryPage: rules.legacyMemoryPage,
    parsePreferenceMeta: rules.parsePreferenceMeta,
    parseSignalPage: rules.parseSignalPage,
    storeMemoryPages: rules.storeMemoryPages,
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
    decisionModelModeFor: decisions.decisionModelModeFor,
    decisionThresholdsPathFor: decisions.decisionThresholdsPathFor,
    mayShareRecord: decisions.mayShareRecord,
    resolveDecisionModelConfig: decisions.resolveDecisionModelConfig,
    loadBrainConfig: settings.loadBrainConfig,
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

/** What the verdicts on duplicates read; the decision operations load only for a pair to judge. */
export function dedupVerdictOperations(scan: HygieneScanPort): DedupVerdictPort {
  return {
    memoryFromStore: scan.memoryFromStore,
    parsePreference: scan.parsePreference,
    parsePreferenceMeta: scan.parsePreferenceMeta,
    storePagesIn: scan.storePagesIn,
    decisionOperations: async () => {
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
    },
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
    | "agentHost"
    | "customTaskRunner"
    | "customTaskSettings"
    | "maintenanceEmbeddings"
    | "relinkOperations"
    | "newSnapshotGate"
    | "dreamProcess"
    | "place"
  >
> {
  const claims = await (
    await import("../core/claims/index.ts")
  )
    .openClaims()
    .groups("upkeepReads", "extraction");
  const rules = await (await import("../core/rules/index.ts")).openRules().groups("signals");
  const { AGENT_PROGRAMS } = await import("../core/runtime/run-program.ts");
  const { RUNNING_PROCESS } = await import("../core/runtime/process-alive.ts");
  const { createCustomTaskRunner } = await import("../core/runtime/custom-task-host.ts");
  const { oneRecoveryPointGate } = await import("../core/snapshots/snapshot-gate.ts");
  return {
    agentHost: AGENT_PROGRAMS,
    dreamProcess: RUNNING_PROCESS,
    place: machinePlace(configPath),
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
