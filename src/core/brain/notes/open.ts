/**
 * The notes handle: the operations over the notes of a vault, the staged
 * lanes and the write sessions in groups loaded on demand.
 *
 * `openNotes()` is synchronous, reads nothing and holds no state. Every
 * group is loaded through literal dynamic imports of its own files, so
 * loading the door loads only the door and this opener; a caller loads the
 * groups it needs at the point where it needs them. Each member is the
 * function, class or value its file declares, unchanged: every operation
 * that touches a vault, a store or an identity receives it as a parameter,
 * and the operations of other modules arrive as a parameter from the
 * caller, in the ports `note-walk.ts` declares.
 */

/** The log operation group. */
export interface NotesLogGroup extends Pick<typeof import("./note.ts"), "appendBrainNote"> {}

/** The create operation group. */
export interface NotesCreateGroup extends Pick<typeof import("./create-note.ts"), "createNote"> {}

/** The batch operation group. */
export interface NotesBatchGroup extends Pick<
  typeof import("./write-batch.ts"),
  "applyWriteBatch"
> {}

/** The operation group of an edit of a part of a note. */
export interface NotesPartEditGroup extends Pick<
  typeof import("./section-edit.ts"),
  "editedText"
> {}

/** The operation group of a read of a part of a note. */
export interface NotesReadGroup extends Pick<typeof import("./read-note.ts"), "readNotePart"> {}

/** The scaffold operation group. */
export interface NotesScaffoldGroup extends Pick<
  typeof import("./scaffold-stub.ts"),
  "requireScaffoldPolicy" | "scaffoldStub"
> {}

/** The lifecycle operation group. */
export interface NotesLifecycleGroup
  extends
    Pick<typeof import("./folder-lifecycle.ts"), "folderLifecycle" | "isFolderLifecycleAction">,
    Pick<typeof import("./lifecycle.ts"), "noteLifecycle"> {}

/** The session operation group. */
export interface NotesSessionGroup
  extends
    Pick<
      typeof import("./write-session/engine.ts"),
      | "WriteSessionRequestError"
      | "abandonSession"
      | "approveSession"
      | "noSourcePageNamed"
      | "openArtifactSession"
      | "sessionEnvelope"
      | "sessionNamesSourcePage"
      | "sessionTargetWithheld"
    >,
    Pick<
      typeof import("./write-session/panel.ts"),
      "dispatchSubmit" | "openPanelSession" | "submitToPanelSession"
    >,
    Pick<
      typeof import("./write-session/personas.ts"),
      "listPersonas" | "removePersona" | "setPersona"
    >,
    Pick<
      typeof import("./write-session/store.ts"),
      "listWriteSessions" | "readWriteSession" | "sweepWriteSessions"
    > {}

/** The artifacts operation group. */
export interface NotesArtifactsGroup extends Pick<
  typeof import("./write-session/validate.ts"),
  "validateArtifact"
> {}

/** The pending operation group. */
export interface NotesPendingGroup extends Pick<
  typeof import("./pending/pending-lanes.ts"),
  | "InvalidPendingIdError"
  | "PendingApplyConflictError"
  | "PendingSignalNotFoundError"
  | "applyPendingLane"
  | "assertStagedTargetsAtReach"
  | "laneOfId"
  | "listPendingLane"
  | "listPendingPages"
  | "rejectPendingLane"
  | "settledEntryIsPrivate"
  | "stageForReview"
> {}

/** The settlement operation group. */
export interface NotesSettlementGroup extends Pick<
  typeof import("./pending/settlement.ts"),
  "interestFolder" | "recordPendingInterest" | "settledWriteReport"
> {}

/** The history operation group. */
export interface NotesHistoryGroup
  extends
    Pick<typeof import("./log-window.ts"), "LogWindowBoundError">,
    Pick<
      typeof import("./revert.ts"),
      "NOTE_REVERT_ACTION" | "applyNoteRevert" | "noteRevertDigest" | "planNoteRevert"
    >,
    Pick<typeof import("./write-destinations.ts"), "listWriteDestinations">,
    Pick<typeof import("./write-log.ts"), "isLegacyPairDevice" | "listNoteWrites">,
    Pick<typeof import("./write-record.ts"), "WRITE_IMAGE_RETENTION_DAYS" | "pruneWriteImages"> {}

/** The advisories operation group. */
export interface NotesAdvisoriesGroup extends Pick<
  typeof import("./write-advisory.ts"),
  "adviseIncomingFeedback" | "adviseUnroutableCapture" | "captureRoutingHintField"
> {}

/** The markers operation group. */
export interface NotesMarkersGroup extends Pick<
  typeof import("./inline.ts"),
  "MARKDOWN_MARKER_GRAMMAR" | "discoverMarkers" | "discoverMarkersDetailed" | "isFeedbackMarker"
> {}

/** The markerScan operation group. */
export interface NotesMarkerScanGroup extends Pick<
  typeof import("./inline-scan.ts"),
  "scanInline"
> {}

/** The markerWriteback operation group. */
export interface NotesMarkerWritebackGroup extends Pick<
  typeof import("./marker-writeback.ts"),
  "MarkerWritebackGuardrailError" | "applyMarkerWritebacks"
> {}

/** The writebackContract operation group. */
export interface NotesWritebackContractGroup extends Pick<
  typeof import("./writeback-contract.ts"),
  | "WRITEBACK_CONTRACT_FINDING"
  | "WRITEBACK_CONTRACT_RECOVERY"
  | "auditClaudeCodeInstructions"
  | "auditWorkspaceWritebackContract"
  | "resolveShadowedInstructionContracts"
> {}

/** The walk operation group. */
export interface NotesWalkGroup extends Pick<
  typeof import("./note-walk.ts"),
  "buildNoteWalkRules" | "resolveNoteRoots" | "tensionNoteWalk" | "walkMarkdownFiles"
> {}

/** The recordReads operation group. */
export interface NotesRecordReadsGroup extends Pick<
  typeof import("./record-reads.ts"),
  "collectAllBasenames" | "readAllRetiredRecords" | "readLogSnapshot"
> {}

/** The pageIds operation group. */
export interface NotesPageIdsGroup extends Pick<
  typeof import("./page-meta/page-id.ts"),
  "MergeChainError" | "pageIdToPath" | "reportMergeChain" | "resolveCanonicalId" | "setMergedInto"
> {}

/** The retarget operation group. */
export interface NotesRetargetGroup extends Pick<
  typeof import("./wikilink-retarget.ts"),
  "basenameCollides" | "retargetWikilinks"
> {}

/** The promptPrefix operation group. */
export interface NotesPromptPrefixGroup extends Pick<
  typeof import("./prompt-prefix.ts"),
  "canonicalSegment" | "deterministicPrefix" | "emitPromptPrefixMetric" | "summarizePrefixPass"
> {}

/** The groups of the handle by name. */
export interface NotesGroups {
  readonly log: NotesLogGroup;
  readonly create: NotesCreateGroup;
  readonly batch: NotesBatchGroup;
  readonly read: NotesReadGroup;
  readonly partEdit: NotesPartEditGroup;
  readonly scaffold: NotesScaffoldGroup;
  readonly lifecycle: NotesLifecycleGroup;
  readonly session: NotesSessionGroup;
  readonly artifacts: NotesArtifactsGroup;
  readonly pending: NotesPendingGroup;
  readonly settlement: NotesSettlementGroup;
  readonly history: NotesHistoryGroup;
  readonly advisories: NotesAdvisoriesGroup;
  readonly markers: NotesMarkersGroup;
  readonly markerScan: NotesMarkerScanGroup;
  readonly markerWriteback: NotesMarkerWritebackGroup;
  readonly writebackContract: NotesWritebackContractGroup;
  readonly walk: NotesWalkGroup;
  readonly recordReads: NotesRecordReadsGroup;
  readonly pageIds: NotesPageIdsGroup;
  readonly retarget: NotesRetargetGroup;
  readonly promptPrefix: NotesPromptPrefixGroup;
}

/** The name of a group of the handle. */
export type NotesGroupName = keyof NotesGroups;

type Intersection<U> = (U extends unknown ? (u: U) => void : never) extends (i: infer I) => void
  ? I
  : never;

/** The members of several groups in one object. */
export type NotesGroupsOf<K extends NotesGroupName> = Intersection<NotesGroups[K]>;

/** The notes handle: one loader per group, and the members of several groups at once. */
export interface NotesHandle {
  log(): Promise<NotesLogGroup>;
  create(): Promise<NotesCreateGroup>;
  batch(): Promise<NotesBatchGroup>;
  read(): Promise<NotesReadGroup>;
  partEdit(): Promise<NotesPartEditGroup>;
  scaffold(): Promise<NotesScaffoldGroup>;
  lifecycle(): Promise<NotesLifecycleGroup>;
  session(): Promise<NotesSessionGroup>;
  artifacts(): Promise<NotesArtifactsGroup>;
  pending(): Promise<NotesPendingGroup>;
  settlement(): Promise<NotesSettlementGroup>;
  history(): Promise<NotesHistoryGroup>;
  advisories(): Promise<NotesAdvisoriesGroup>;
  markers(): Promise<NotesMarkersGroup>;
  markerScan(): Promise<NotesMarkerScanGroup>;
  markerWriteback(): Promise<NotesMarkerWritebackGroup>;
  writebackContract(): Promise<NotesWritebackContractGroup>;
  walk(): Promise<NotesWalkGroup>;
  recordReads(): Promise<NotesRecordReadsGroup>;
  pageIds(): Promise<NotesPageIdsGroup>;
  retarget(): Promise<NotesRetargetGroup>;
  promptPrefix(): Promise<NotesPromptPrefixGroup>;
  /** Load the named groups together and return their members in one object. */
  groups<K extends NotesGroupName>(...names: ReadonlyArray<K>): Promise<NotesGroupsOf<K>>;
}

export function openNotes(): NotesHandle {
  const handle: NotesHandle = {
    async log(): Promise<NotesLogGroup> {
      const note = await import("./note.ts");
      return {
        appendBrainNote: note.appendBrainNote,
      };
    },
    async create(): Promise<NotesCreateGroup> {
      const createNote = await import("./create-note.ts");
      return {
        createNote: createNote.createNote,
      };
    },
    async batch(): Promise<NotesBatchGroup> {
      const writeBatch = await import("./write-batch.ts");
      return {
        applyWriteBatch: writeBatch.applyWriteBatch,
      };
    },
    async read(): Promise<NotesReadGroup> {
      const readNote = await import("./read-note.ts");
      return {
        readNotePart: readNote.readNotePart,
      };
    },
    async partEdit(): Promise<NotesPartEditGroup> {
      const sectionEdit = await import("./section-edit.ts");
      return {
        editedText: sectionEdit.editedText,
      };
    },
    async scaffold(): Promise<NotesScaffoldGroup> {
      const scaffoldStub = await import("./scaffold-stub.ts");
      return {
        requireScaffoldPolicy: scaffoldStub.requireScaffoldPolicy,
        scaffoldStub: scaffoldStub.scaffoldStub,
      };
    },
    async lifecycle(): Promise<NotesLifecycleGroup> {
      const [folderLifecycle, lifecycle] = await Promise.all([
        import("./folder-lifecycle.ts"),
        import("./lifecycle.ts"),
      ]);
      return {
        folderLifecycle: folderLifecycle.folderLifecycle,
        isFolderLifecycleAction: folderLifecycle.isFolderLifecycleAction,
        noteLifecycle: lifecycle.noteLifecycle,
      };
    },
    async session(): Promise<NotesSessionGroup> {
      const [engine, panel, personas, store] = await Promise.all([
        import("./write-session/engine.ts"),
        import("./write-session/panel.ts"),
        import("./write-session/personas.ts"),
        import("./write-session/store.ts"),
      ]);
      return {
        WriteSessionRequestError: engine.WriteSessionRequestError,
        abandonSession: engine.abandonSession,
        approveSession: engine.approveSession,
        noSourcePageNamed: engine.noSourcePageNamed,
        openArtifactSession: engine.openArtifactSession,
        sessionEnvelope: engine.sessionEnvelope,
        sessionNamesSourcePage: engine.sessionNamesSourcePage,
        sessionTargetWithheld: engine.sessionTargetWithheld,
        dispatchSubmit: panel.dispatchSubmit,
        openPanelSession: panel.openPanelSession,
        submitToPanelSession: panel.submitToPanelSession,
        listPersonas: personas.listPersonas,
        removePersona: personas.removePersona,
        setPersona: personas.setPersona,
        listWriteSessions: store.listWriteSessions,
        readWriteSession: store.readWriteSession,
        sweepWriteSessions: store.sweepWriteSessions,
      };
    },
    async artifacts(): Promise<NotesArtifactsGroup> {
      const validate = await import("./write-session/validate.ts");
      return {
        validateArtifact: validate.validateArtifact,
      };
    },
    async pending(): Promise<NotesPendingGroup> {
      const pendingLanes = await import("./pending/pending-lanes.ts");
      return {
        InvalidPendingIdError: pendingLanes.InvalidPendingIdError,
        PendingApplyConflictError: pendingLanes.PendingApplyConflictError,
        PendingSignalNotFoundError: pendingLanes.PendingSignalNotFoundError,
        applyPendingLane: pendingLanes.applyPendingLane,
        assertStagedTargetsAtReach: pendingLanes.assertStagedTargetsAtReach,
        laneOfId: pendingLanes.laneOfId,
        listPendingLane: pendingLanes.listPendingLane,
        listPendingPages: pendingLanes.listPendingPages,
        rejectPendingLane: pendingLanes.rejectPendingLane,
        settledEntryIsPrivate: pendingLanes.settledEntryIsPrivate,
        stageForReview: pendingLanes.stageForReview,
      };
    },
    async settlement(): Promise<NotesSettlementGroup> {
      const settlement = await import("./pending/settlement.ts");
      return {
        interestFolder: settlement.interestFolder,
        recordPendingInterest: settlement.recordPendingInterest,
        settledWriteReport: settlement.settledWriteReport,
      };
    },
    async history(): Promise<NotesHistoryGroup> {
      const [logWindow, revert, writeDestinations, writeLog, writeRecord] = await Promise.all([
        import("./log-window.ts"),
        import("./revert.ts"),
        import("./write-destinations.ts"),
        import("./write-log.ts"),
        import("./write-record.ts"),
      ]);
      return {
        LogWindowBoundError: logWindow.LogWindowBoundError,
        NOTE_REVERT_ACTION: revert.NOTE_REVERT_ACTION,
        applyNoteRevert: revert.applyNoteRevert,
        noteRevertDigest: revert.noteRevertDigest,
        planNoteRevert: revert.planNoteRevert,
        listWriteDestinations: writeDestinations.listWriteDestinations,
        isLegacyPairDevice: writeLog.isLegacyPairDevice,
        listNoteWrites: writeLog.listNoteWrites,
        WRITE_IMAGE_RETENTION_DAYS: writeRecord.WRITE_IMAGE_RETENTION_DAYS,
        pruneWriteImages: writeRecord.pruneWriteImages,
      };
    },
    async advisories(): Promise<NotesAdvisoriesGroup> {
      const writeAdvisory = await import("./write-advisory.ts");
      return {
        adviseIncomingFeedback: writeAdvisory.adviseIncomingFeedback,
        adviseUnroutableCapture: writeAdvisory.adviseUnroutableCapture,
        captureRoutingHintField: writeAdvisory.captureRoutingHintField,
      };
    },
    async markers(): Promise<NotesMarkersGroup> {
      const inline = await import("./inline.ts");
      return {
        MARKDOWN_MARKER_GRAMMAR: inline.MARKDOWN_MARKER_GRAMMAR,
        discoverMarkers: inline.discoverMarkers,
        discoverMarkersDetailed: inline.discoverMarkersDetailed,
        isFeedbackMarker: inline.isFeedbackMarker,
      };
    },
    async markerScan(): Promise<NotesMarkerScanGroup> {
      const inlineScan = await import("./inline-scan.ts");
      return {
        scanInline: inlineScan.scanInline,
      };
    },
    async markerWriteback(): Promise<NotesMarkerWritebackGroup> {
      const markerWriteback = await import("./marker-writeback.ts");
      return {
        MarkerWritebackGuardrailError: markerWriteback.MarkerWritebackGuardrailError,
        applyMarkerWritebacks: markerWriteback.applyMarkerWritebacks,
      };
    },
    async writebackContract(): Promise<NotesWritebackContractGroup> {
      const writebackContract = await import("./writeback-contract.ts");
      return {
        WRITEBACK_CONTRACT_FINDING: writebackContract.WRITEBACK_CONTRACT_FINDING,
        WRITEBACK_CONTRACT_RECOVERY: writebackContract.WRITEBACK_CONTRACT_RECOVERY,
        auditClaudeCodeInstructions: writebackContract.auditClaudeCodeInstructions,
        auditWorkspaceWritebackContract: writebackContract.auditWorkspaceWritebackContract,
        resolveShadowedInstructionContracts: writebackContract.resolveShadowedInstructionContracts,
      };
    },
    async walk(): Promise<NotesWalkGroup> {
      const noteWalk = await import("./note-walk.ts");
      return {
        buildNoteWalkRules: noteWalk.buildNoteWalkRules,
        resolveNoteRoots: noteWalk.resolveNoteRoots,
        tensionNoteWalk: noteWalk.tensionNoteWalk,
        walkMarkdownFiles: noteWalk.walkMarkdownFiles,
      };
    },
    async recordReads(): Promise<NotesRecordReadsGroup> {
      const recordReads = await import("./record-reads.ts");
      return {
        collectAllBasenames: recordReads.collectAllBasenames,
        readAllRetiredRecords: recordReads.readAllRetiredRecords,
        readLogSnapshot: recordReads.readLogSnapshot,
      };
    },
    async pageIds(): Promise<NotesPageIdsGroup> {
      const pageId = await import("./page-meta/page-id.ts");
      return {
        MergeChainError: pageId.MergeChainError,
        pageIdToPath: pageId.pageIdToPath,
        reportMergeChain: pageId.reportMergeChain,
        resolveCanonicalId: pageId.resolveCanonicalId,
        setMergedInto: pageId.setMergedInto,
      };
    },
    async retarget(): Promise<NotesRetargetGroup> {
      const wikilinkRetarget = await import("./wikilink-retarget.ts");
      return {
        basenameCollides: wikilinkRetarget.basenameCollides,
        retargetWikilinks: wikilinkRetarget.retargetWikilinks,
      };
    },
    async promptPrefix(): Promise<NotesPromptPrefixGroup> {
      const promptPrefix = await import("./prompt-prefix.ts");
      return {
        canonicalSegment: promptPrefix.canonicalSegment,
        deterministicPrefix: promptPrefix.deterministicPrefix,
        emitPromptPrefixMetric: promptPrefix.emitPromptPrefixMetric,
        summarizePrefixPass: promptPrefix.summarizePrefixPass,
      };
    },
    async groups<K extends NotesGroupName>(...names: ReadonlyArray<K>): Promise<NotesGroupsOf<K>> {
      const loaded = await Promise.all(names.map((name) => handle[name]()));
      return Object.assign({}, ...loaded) as NotesGroupsOf<K>;
    },
  };
  return handle;
}
