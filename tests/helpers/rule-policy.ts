/**
 * The policy operations and the claims operations the rules module takes
 * from its caller, for tests: the policy operations taken once from the
 * rulePolicy method of one policy handle, which stays open for the test
 * process, with the members of its scope and binding groups the notes
 * operations read, joined with the operations of the claims door and the
 * rules operations a notes or link graph caller takes from the groups of
 * the rules door, with the link graph operations a doctor pass carries.
 */

import { viewFolderRefusal } from "../../src/core/view/vault-guard.ts";
import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { openClaims } from "../../src/core/claims/index.ts";
import type { PolicyGroupsOf } from "../../src/core/brain/policy/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { openLinkGraph } from "../../src/core/brain/link-graph/index.ts";
import { openNotes } from "../../src/core/brain/notes/index.ts";
import type {
  BacklinkIndexPort,
  OrphanRepairPolicy,
  OrphanSessionPort,
  PreferencePagePolicy,
  RepairLinkPolicy,
} from "../../src/core/brain/link-graph/index.ts";
import type { RuleCallerPort } from "../../src/core/rules/index.ts";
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
  "evidence",
  "gates",
  "pageRecords",
  "pages",
  "preferencePages",
  "preferences",
  "signals",
  "vaultMap",
);

const linkGraph = await openLinkGraph().groups("backlinks", "sessionRefs");
const { readLogSnapshot } = await openNotes().recordReads();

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
  LinkGraphCallerOperations = {
  ...(await policy.rulePolicy()),
  ...(await policy.groups("scope", "binding")),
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
  readLogSnapshot,
  signalPageRaw: rules.signalPageRaw,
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
};

/** What an applied note of the review queue asks its caller for. */
export const testViewGuard = () => ({ viewFolderRefusal });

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
