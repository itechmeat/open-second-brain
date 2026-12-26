/**
 * The policy operations and the claims operations the rules module takes
 * from its caller, for tests: the policy operations taken once from the
 * rulePolicy method of one policy handle, which stays open for the test
 * process, with the members of its scope and binding groups the notes
 * operations read, joined with the operations of the claims door and the
 * rules operations a notes or link graph caller takes from the groups of
 * the rules door, with the link graph operations a doctor pass carries and
 * the notes operations other modules take from the notes door.
 */

import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { loadDreamStatusOperations } from "../../src/core/dream/pass-operations.ts";
import type { DreamDecisionReads, DreamOwnerStatusReads } from "../../src/core/dream/index.ts";
import type { DoctorBoardPort, DoctorViewPort } from "../../src/core/brain/doctor/index.ts";
import { openClaims } from "../../src/core/claims/index.ts";
import type { PolicyGroupsOf } from "../../src/core/brain/policy/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { openLinkGraph } from "../../src/core/brain/link-graph/index.ts";
import { openBoard } from "../../src/core/board/index.ts";
import { openTopics } from "../../src/core/topics/index.ts";
import { openView } from "../../src/core/view/index.ts";
import { openNotes } from "../../src/core/brain/notes/index.ts";
import type {
  BacklinkIndexPort,
  OrphanRepairPolicy,
  OrphanSessionPort,
  PreferencePagePolicy,
  RepairLinkPolicy,
} from "../../src/core/brain/link-graph/index.ts";
import type {
  RuleCallerPort,
  RulesDreamScanGroup,
  RulesUpkeepWorkGroup,
} from "../../src/core/rules/index.ts";
import type {
  DeadLetterPort,
  HygieneMembersPort,
  LintPreferencesPort,
  PageDuplicatesPort,
  PageLintSchemaPort,
  StoreMemoryPort,
} from "../../src/core/upkeep/ports.ts";
import type {
  MarkerScanPolicy,
  NoteAdvisoryPolicy,
  NoteAttributePolicy,
  NoteBatchPolicy,
  NoteWalkPolicy,
  BasenameReadPolicy,
  PendingResolutionPolicy,
  PendingSignalReads,
  RetiredReadPolicy,
  WikilinkRetargetPolicy,
} from "../../src/core/brain/notes/note-walk.ts";
import type {
  NotesGroupsOf,
  PendingViewGuard,
  SessionBindingPolicy,
} from "../../src/core/brain/notes/index.ts";
import { primarySourcePage } from "../../src/core/sources/ingest/ingest.ts";
import type { MarkerGrammarPort } from "../../src/core/brain/text/neutralize-markdown.ts";
import type { RecordReads } from "../../src/core/search/query.ts";
import { recordReads } from "./search-ports.ts";
import { refuseDocumentDeny } from "../../src/core/rules/write-disposition.ts";

/** The disposition resolver and its sources, for the tests that pin their verdicts. */
export {
  refuseDocumentDeny,
  resolveWriteDisposition,
  WRITE_APPROVAL_SOURCES,
} from "../../src/core/rules/write-disposition.ts";

const policy = openPolicy({ vault: null, configPath: "unused" });
const claims = await openClaims().groups(
  "attributes",
  "claimGraph",
  "deadEnds",
  "derivedFacts",
  "entityIndex",
  "entityScope",
  "guards",
  "ledger",
  "schemaPack",
);
const rules = await openRules().groups(
  "dreamScan",
  "evidence",
  "gates",
  "pageRecords",
  "pages",
  "preferencePages",
  "preferences",
  "signals",
  "vaultMap",
);

const notes = await openNotes().groups(
  "artifacts",
  "log",
  "markers",
  "pageIds",
  "pending",
  "recordReads",
  "retarget",
  "walk",
);

/** The notes operations the synchronous functions of other modules read from their caller. */
type NotesPortOperations = Pick<
  NotesGroupsOf<
    "artifacts" | "log" | "markers" | "pageIds" | "pending" | "recordReads" | "retarget" | "walk"
  >,
  | "MergeChainError"
  | "appendBrainNote"
  | "assertStagedTargetsAtReach"
  | "basenameCollides"
  | "buildNoteWalkRules"
  | "collectAllBasenames"
  | "discoverMarkers"
  | "discoverMarkersDetailed"
  | "isFeedbackMarker"
  | "listPendingLane"
  | "listPendingPages"
  | "pageIdToPath"
  | "readAllRetiredRecords"
  | "readLogSnapshot"
  | "reportMergeChain"
  | "resolveCanonicalId"
  | "resolveNoteRoots"
  | "retargetWikilinks"
  | "setMergedInto"
  | "stageForReview"
  | "validateArtifact"
  | "walkMarkdownFiles"
>;

/** The marker grammar of the notes module, as a writer of caller text takes it. */
export const testMarkerGrammar: MarkerGrammarPort = {
  markerGrammar: notes.MARKDOWN_MARKER_GRAMMAR,
};

const dreamStatus = await loadDreamStatusOperations();

const viewWriterRole = await openTopics().viewWriter();
const board = await openBoard().groups("names", "health");
const viewFacts = await openView().writerFacts();

const linkGraph = await openLinkGraph().groups("backlinks", "sessionRefs");

/** Every operation the link graph files read from their caller, and the ones a doctor pass carries. */
type LinkGraphCallerOperations = BacklinkIndexPort &
  OrphanSessionPort &
  OrphanRepairPolicy &
  PreferencePagePolicy &
  RepairLinkPolicy;

/** Every operation the notes files read from their caller. */
type NotesCallerOperations = NoteBatchPolicy &
  NoteAdvisoryPolicy &
  NoteAttributePolicy &
  NoteWalkPolicy &
  MarkerScanPolicy &
  BasenameReadPolicy &
  PendingResolutionPolicy &
  PendingSignalReads &
  RetiredReadPolicy &
  WikilinkRetargetPolicy;

/** The policy and claims operations, as a caller passes them. */
export const testRulePolicy: RuleCallerPort &
  PolicyGroupsOf<"scope" | "binding"> &
  NotesCallerOperations &
  NotesPortOperations &
  MarkerGrammarPort &
  LinkGraphCallerOperations &
  RulesDreamScanGroup &
  DreamDecisionReads &
  DreamOwnerStatusReads &
  DoctorBoardPort &
  DoctorViewPort &
  HygieneMembersPort &
  RulesUpkeepWorkGroup &
  DeadLetterPort &
  LintPreferencesPort &
  PageDuplicatesPort &
  PageLintSchemaPort &
  StoreMemoryPort &
  RecordReads &
  Pick<SessionBindingPolicy, "primarySourcePage"> = {
  primarySourcePage,
  ...(await openRules().groups("upkeepWork", "upkeepRecovery")),
  memoryFromStore: rules.memoryFromStore,
  preferencesStoreOnly: rules.preferencesStoreOnly,
  normalizeEntityName: (await openClaims().groups("upkeepReads")).normalizeEntityName,
  ...(await policy.rulePolicy()),
  ...(await policy.groups("scope", "binding")),
  ...recordReads,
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
  deriveFact: claims.deriveFact,
  DeriveFactError: claims.DeriveFactError,
  parseDeriveFactInput: claims.parseDeriveFactInput,
  assignNoteAttribute: claims.assignNoteAttribute,
  AttributeVocabularyError: claims.AttributeVocabularyError,
  readAttributes: claims.readAttributes,
  validateAttributeAssignment: claims.validateAttributeAssignment,
  appendApplyEvidence: rules.appendApplyEvidence,
  applyEvidencePrivacy: rules.applyEvidencePrivacy,
  isApplyEvidenceTargetPresent: rules.isApplyEvidenceTargetPresent,
  viewFolderRefusalWith: rules.viewFolderRefusalWith,
  refuseCrossOwnerWrite: rules.refuseCrossOwnerWrite,
  decideWriteDisposition: rules.decideWriteDisposition,
  refuseDocumentDeny: rules.refuseDocumentDeny,
  storeRetiredRecords: rules.storeRetiredRecords,
  storeRecordPages: rules.storeRecordPages,
  UNSTAGED_STATES: rules.UNSTAGED_STATES,
  storePagesIn: rules.storePagesIn,
  storePageInPreferenceFolders: rules.storePageInPreferenceFolders,
  storeMemoryRead: rules.storeMemoryRead,
  ENTITY_STATUS_SCOPE: claims.ENTITY_STATUS_SCOPE,
  vaultPageInStatusScope: claims.vaultPageInStatusScope,
  buildBacklinkIndex: linkGraph.buildBacklinkIndex,
  ORPHAN_SESSION_SITE: linkGraph.ORPHAN_SESSION_SITE,
  collectKnownSessionIds: linkGraph.collectKnownSessionIds,
  scanOrphanedSessionRefs: linkGraph.scanOrphanedSessionRefs,
  signalPageRaw: rules.signalPageRaw,
  buildChainLookup: rules.buildChainLookup,
  legacyMemoryPage: rules.legacyMemoryPage,
  parseSignalPage: rules.parseSignalPage,
  storeMemoryPages: rules.storeMemoryPages,
  memoryPageExists: rules.memoryPageExists,
  rewriteStorePreference: rules.rewriteStorePreference,
  storePreferencePages: rules.storePreferencePages,
  parsePreference: rules.parsePreference,
  parsePreferenceMeta: rules.parsePreferenceMeta,
  parseRetired: rules.parseRetired,
  resolvePreferenceSlug: rules.resolvePreferenceSlug,
  writePreference: rules.writePreference,
  parseSignal: rules.parseSignal,
  parseStoreSignal: rules.parseStoreSignal,
  routeSignalState: rules.routeSignalState,
  writeSignal: rules.writeSignal,
  loadVaultMap: rules.loadVaultMap,
  resolveTokens: rules.resolveTokens,
  ...testMarkerGrammar,
  MergeChainError: notes.MergeChainError,
  appendBrainNote: notes.appendBrainNote,
  assertStagedTargetsAtReach: notes.assertStagedTargetsAtReach,
  basenameCollides: notes.basenameCollides,
  buildNoteWalkRules: notes.buildNoteWalkRules,
  collectAllBasenames: notes.collectAllBasenames,
  discoverMarkers: notes.discoverMarkers,
  discoverMarkersDetailed: notes.discoverMarkersDetailed,
  isFeedbackMarker: notes.isFeedbackMarker,
  listPendingLane: notes.listPendingLane,
  listPendingPages: notes.listPendingPages,
  pageIdToPath: notes.pageIdToPath,
  readAllRetiredRecords: notes.readAllRetiredRecords,
  readLogSnapshot: notes.readLogSnapshot,
  reportMergeChain: notes.reportMergeChain,
  resolveCanonicalId: notes.resolveCanonicalId,
  resolveNoteRoots: notes.resolveNoteRoots,
  retargetWikilinks: notes.retargetWikilinks,
  setMergedInto: notes.setMergedInto,
  stageForReview: notes.stageForReview,
  validateArtifact: notes.validateArtifact,
  walkMarkdownFiles: notes.walkMarkdownFiles,
  decisionModelModeFor: dreamStatus.decisions.decisionModelModeFor,
  decisionThresholdsPathFor: dreamStatus.decisions.decisionThresholdsPathFor,
  mayShareRecord: dreamStatus.decisions.mayShareRecord,
  resolveDecisionModelConfig: dreamStatus.decisions.resolveDecisionModelConfig,
  loadBrainConfig: dreamStatus.settings.loadBrainConfig,
  VIEW_WRITER_KINDS: viewWriterRole.VIEW_WRITER_KINDS,
  foldViewWriter: viewWriterRole.foldViewWriter,
  chooseBoardFamilyNames: board.chooseBoardFamilyNames,
  entryTaking: board.entryTaking,
  captureHealth: board.captureHealth,
  VIEW_PASS_KIND: viewFacts.VIEW_PASS_KIND,
  VIEW_RENDER_KIND: viewFacts.VIEW_RENDER_KIND,
  VIEW_WRITER_HERE_COMMAND: viewFacts.VIEW_WRITER_HERE_COMMAND,
  VIEW_WRITER_SILENCE_DAYS: viewFacts.VIEW_WRITER_SILENCE_DAYS,
  VIEW_WRITER_SILENCE_MS: viewFacts.VIEW_WRITER_SILENCE_MS,
};

/** What an applied note of the review queue asks its caller for. */
export const testViewGuard = (): PendingViewGuard => ({
  viewFolderRefusal: (vault, relPath, surface) =>
    rules.viewFolderRefusalWith(vault, relPath, surface, processDirsEnv()),
});

/** The deny consult with the test policy bound at the fourth parameter. */
export function refuseDocumentDenyWithTestPolicy(
  vault: string,
  lane: Parameters<typeof refuseDocumentDeny>[1],
  platformDirsEnv: Parameters<typeof refuseDocumentDeny>[2],
  subject?: Parameters<typeof refuseDocumentDeny>[4],
  opts?: Parameters<typeof refuseDocumentDeny>[5],
): void {
  refuseDocumentDeny(vault, lane, platformDirsEnv, testRulePolicy, subject, opts);
}
