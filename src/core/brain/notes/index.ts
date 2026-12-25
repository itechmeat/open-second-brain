/**
 * The door of `core/brain/notes`: the opener of the notes handle, the
 * types of its groups and the type inventory. Every operation is a member
 * of a group the handle loads on demand.
 */
export { openNotes } from "./open.ts";
export type {
  NotesGroupName,
  NotesGroups,
  NotesGroupsOf,
  NotesHandle,
  NotesAdvisoriesGroup,
  NotesArtifactsGroup,
  NotesBatchGroup,
  NotesCreateGroup,
  NotesHistoryGroup,
  NotesLifecycleGroup,
  NotesLogGroup,
  NotesMarkerScanGroup,
  NotesMarkerWritebackGroup,
  NotesMarkersGroup,
  NotesPageIdsGroup,
  NotesPendingGroup,
  NotesPromptPrefixGroup,
  NotesPartEditGroup,
  NotesReadGroup,
  NotesRecordReadsGroup,
  NotesRetargetGroup,
  NotesScaffoldGroup,
  NotesSessionGroup,
  NotesSettlementGroup,
  NotesWalkGroup,
  NotesWritebackContractGroup,
} from "./open.ts";
export type { CreateNoteInput, CreateNoteResult } from "./create-note.ts";
export type { SourceCleanupEffects } from "./destructive-effects.ts";
export type { FolderLifecycleResult } from "./folder-lifecycle.ts";
export type {
  IndexEvidence,
  NoteRefreshOperations,
  PostWriteRefreshClaim,
} from "./index-refresh.ts";
export type { ParsedMarker } from "./inline.ts";
export type { NoteLifecycleResult, NoteReferenceReport } from "./lifecycle.ts";
export type { SkillProposalQueue } from "./marker-routing.ts";
export type { MarkerWritebackEntry } from "./marker-writeback.ts";
export type {
  BasenameReadPolicy,
  MarkerScanPolicy,
  NoteAttributePolicy,
  NoteBatchPolicy,
  NoteRootsPolicy,
  NoteTargetPolicy,
  NoteViewGuardPolicy,
  NoteWalkFile,
  NoteWalkPolicy,
  PendingPageResolutionPolicy,
  PendingResolutionPolicy,
  PendingSignalReads,
  RetiredReadPolicy,
  WikilinkRetargetPolicy,
} from "./note-walk.ts";
export type { PendingViewGuard } from "./pending/pending-lanes.ts";
export type {
  SettledRow,
  SettledWrite,
  StagedWrite,
  StagedWritePort,
} from "./pending/settlement.ts";
export type { NotePart, ReadNotePartInput } from "./read-note.ts";
export type { LogRecord, LogSnapshot, UnreadableLogDay } from "./record-reads.ts";
export type { NoteRevertEntry, NoteRevertSelector } from "./revert.ts";
export type { ScaffoldStubInput, ScaffoldStubResult } from "./scaffold-stub.ts";
export type {
  RetargetWikilinksOptions,
  WikilinkRetarget,
  WikilinkRetargetReport,
  WikilinkRewriteFailure,
} from "./wikilink-retarget.ts";
export type {
  CaptureRoutingHint,
  PreferenceForContradiction,
  WriteConflictAdvisory,
} from "./write-advisory.ts";
export type {
  AppendNoteOperation,
  NoteWriteAudit,
  UpdateNoteOperation,
  WriteBatchOpResult,
  WriteBatchReceipt,
  WriteBatchResult,
  WriteOperation,
} from "./write-batch.ts";
export type { WriteDestinationRow } from "./write-destinations.ts";
export type { NoteWriteRecord } from "./write-log.ts";
export type { WritePathAdvisoryField } from "./write-path-advisory.ts";
export type {
  SessionBindingPolicy,
  SessionSubmitPolicy,
  SourcePageClaim,
  SourcePageLookup,
  WriteSessionRequestReason,
} from "./write-session/engine.ts";
export type { WriteSessionEnvelope, WriteSessionIntent } from "./write-session/types.ts";
export type {
  ClaudeCodeInstructionRow,
  WritebackContractFinding,
  WritebackContractShadow,
} from "./writeback-contract.ts";
