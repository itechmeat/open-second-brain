/**
 * The task board handle: the operations of the board in groups loaded on
 * demand.
 *
 * `openBoard()` is synchronous, reads nothing and holds no state. Every
 * group is loaded through literal dynamic imports of its own files, so
 * loading the door loads only the door, its constants and this opener; a
 * caller loads the group it needs before its first read and passes the
 * members down. Each member is the function or value its file declares,
 * unchanged: the store, the host and the time of an operation arrive from
 * the caller.
 */

/** The actions operation group. */
export interface BoardActionsGroup extends Pick<
  typeof import("./actions.ts"),
  "boardHeldHere" | "boardNotHeldAnswer" | "runBoardAction"
> {}

/** The capture operation group. */
export interface BoardCaptureGroup extends Pick<
  typeof import("./capture.ts"),
  "CAPTURE_MANUAL" | "captureItems"
> {}

/** The project operation group. */
export interface BoardProjectGroup extends Pick<
  typeof import("./project-resolver.ts"),
  "resolveBoardProject"
> {}

/** The export operation group. */
export interface BoardExportGroup extends Pick<typeof import("./export.ts"), "exportSlice"> {}

/** The dreamLogs operation group. */
export interface BoardDreamLogsGroup extends Pick<
  typeof import("./dream-reads.ts"),
  "readBoardDreamLogs"
> {}

/** The passStep operation group: the part of the board in a pass of the dream. */
export interface BoardPassStepGroup extends Pick<
  typeof import("./dream-step.ts"),
  "boardDreamPassStep"
> {}

/** The session operation group. */
export interface BoardSessionGroup
  extends
    Pick<typeof import("./quiet-notice-day.ts"), "recordQuietNoticeDay">,
    Pick<
      typeof import("./session-block.ts"),
      "boardSessionBlock" | "boardSessionStore" | "sessionBoardSource"
    > {}

/** The quotes operation group: a session log read whole, and the check of the words relayed from it. */
export interface BoardQuotesGroup
  extends
    Pick<typeof import("./intake.ts"), "checkTurnsQuote">,
    Pick<typeof import("./provenance.ts"), "locateQuote" | "readSessionTurns"> {}

/** The settings operation group. */
export interface BoardSettingsGroup extends Pick<
  typeof import("./machine-settings.ts"),
  "boardMachineSettings"
> {}

/** The names of the board's files in a view folder, and whose file a name there is. */
export interface BoardNamesGroup extends Pick<
  typeof import("./board-names.ts"),
  | "boardFamilyNames"
  | "boardItemKey"
  | "boardNoteName"
  | "chooseBoardFamilyNames"
  | "entryTaking"
  | "isBoardFamilyPath"
  | "isBoardNoteName"
  | "isProjectPageFileName"
  | "projectPageName"
> {}

/** Whether sessions ran on this device while nothing was captured, for the doctor. */
export interface BoardHealthGroup extends Pick<
  typeof import("./capture-health.ts"),
  "captureHealth"
> {}

/** The cards that follow the work of sessions, brought in line after a captured event. */
export interface BoardObservedGroup extends Pick<
  typeof import("./observed-work.ts"),
  "observeWork"
> {}

/** What the board pages of the human view are made with: the vault projection, the columns and the marks. */
export interface BoardViewGroup
  extends
    Pick<
      typeof import("./constants.ts"),
      | "BOARD_COLUMNS"
      | "COLUMN_DOING"
      | "COLUMN_DONE"
      | "COLUMN_INBOX"
      | "COLUMN_TODO"
      | "COLUMN_WAITING"
      | "columnLabel"
    >,
    Pick<typeof import("./projection-rows.ts"), "MARK_CONFLICT" | "MARK_LOOKS_DONE">,
    Pick<typeof import("./projection.ts"), "buildBoard"> {}

/** The operations of the board in the work queue of the dream, built for the host file that registers them. */
export interface BoardDreamWorkGroup
  extends
    Pick<typeof import("./board-candidates-operation.ts"), "boardCandidatesOperation">,
    Pick<
      typeof import("./board-questions-operations.ts"),
      "boardRouteOperation" | "boardSameOperation"
    > {}

/** What the page of this device reads of the board: its slices, the parser of a level and the marks. */
export interface BoardPageGroup
  extends
    Pick<typeof import("./read.ts"), "boardHeld" | "boardTopicFoldOf">,
    Pick<typeof import("./render-text.ts"), "CAPTURE_HEALTH_PLACEHOLDER" | "facts">,
    Pick<
      typeof import("./show-answer.ts"),
      "levelSelector" | "parseBoardLevel" | "showBoardAnswer"
    > {}

/** The groups of the handle by name. */
export interface BoardGroups {
  readonly actions: BoardActionsGroup;
  readonly capture: BoardCaptureGroup;
  readonly project: BoardProjectGroup;
  readonly export: BoardExportGroup;
  readonly dreamLogs: BoardDreamLogsGroup;
  readonly passStep: BoardPassStepGroup;
  readonly session: BoardSessionGroup;
  readonly quotes: BoardQuotesGroup;
  readonly settings: BoardSettingsGroup;
  readonly names: BoardNamesGroup;
  readonly health: BoardHealthGroup;
  readonly observed: BoardObservedGroup;
  readonly view: BoardViewGroup;
  readonly dreamWork: BoardDreamWorkGroup;
  readonly page: BoardPageGroup;
}

/** The name of a group of the handle. */
export type BoardGroupName = keyof BoardGroups;

type Intersection<U> = (U extends unknown ? (u: U) => void : never) extends (i: infer I) => void
  ? I
  : never;

/** The members of several groups in one object. */
export type BoardGroupsOf<K extends BoardGroupName> = Intersection<BoardGroups[K]>;

/** The board handle: one loader per group, and the members of several groups at once. */
export interface BoardHandle {
  actions(): Promise<BoardActionsGroup>;
  capture(): Promise<BoardCaptureGroup>;
  project(): Promise<BoardProjectGroup>;
  export(): Promise<BoardExportGroup>;
  dreamLogs(): Promise<BoardDreamLogsGroup>;
  passStep(): Promise<BoardPassStepGroup>;
  session(): Promise<BoardSessionGroup>;
  quotes(): Promise<BoardQuotesGroup>;
  settings(): Promise<BoardSettingsGroup>;
  names(): Promise<BoardNamesGroup>;
  health(): Promise<BoardHealthGroup>;
  observed(): Promise<BoardObservedGroup>;
  view(): Promise<BoardViewGroup>;
  dreamWork(): Promise<BoardDreamWorkGroup>;
  page(): Promise<BoardPageGroup>;
  /** Load the named groups together and return their members in one object. */
  groups<K extends BoardGroupName>(...names: ReadonlyArray<K>): Promise<BoardGroupsOf<K>>;
}

export function openBoard(): BoardHandle {
  const handle: BoardHandle = {
    async actions(): Promise<BoardActionsGroup> {
      const actions = await import("./actions.ts");
      return {
        boardHeldHere: actions.boardHeldHere,
        boardNotHeldAnswer: actions.boardNotHeldAnswer,
        runBoardAction: actions.runBoardAction,
      };
    },
    async capture(): Promise<BoardCaptureGroup> {
      const capture = await import("./capture.ts");
      return {
        CAPTURE_MANUAL: capture.CAPTURE_MANUAL,
        captureItems: capture.captureItems,
      };
    },
    async project(): Promise<BoardProjectGroup> {
      const projectResolver = await import("./project-resolver.ts");
      return {
        resolveBoardProject: projectResolver.resolveBoardProject,
      };
    },
    async export(): Promise<BoardExportGroup> {
      const exporting = await import("./export.ts");
      return {
        exportSlice: exporting.exportSlice,
      };
    },
    async dreamLogs(): Promise<BoardDreamLogsGroup> {
      const dreamReads = await import("./dream-reads.ts");
      return {
        readBoardDreamLogs: dreamReads.readBoardDreamLogs,
      };
    },
    async passStep(): Promise<BoardPassStepGroup> {
      const dreamStep = await import("./dream-step.ts");
      return {
        boardDreamPassStep: dreamStep.boardDreamPassStep,
      };
    },
    async session(): Promise<BoardSessionGroup> {
      const [quietNoticeDay, sessionBlock] = await Promise.all([
        import("./quiet-notice-day.ts"),
        import("./session-block.ts"),
      ]);
      return {
        recordQuietNoticeDay: quietNoticeDay.recordQuietNoticeDay,
        boardSessionBlock: sessionBlock.boardSessionBlock,
        boardSessionStore: sessionBlock.boardSessionStore,
        sessionBoardSource: sessionBlock.sessionBoardSource,
      };
    },
    async quotes(): Promise<BoardQuotesGroup> {
      const [intake, provenance] = await Promise.all([
        import("./intake.ts"),
        import("./provenance.ts"),
      ]);
      return {
        checkTurnsQuote: intake.checkTurnsQuote,
        locateQuote: provenance.locateQuote,
        readSessionTurns: provenance.readSessionTurns,
      };
    },
    async settings(): Promise<BoardSettingsGroup> {
      const machineSettings = await import("./machine-settings.ts");
      return {
        boardMachineSettings: machineSettings.boardMachineSettings,
      };
    },
    async names(): Promise<BoardNamesGroup> {
      const boardNames = await import("./board-names.ts");
      return {
        boardFamilyNames: boardNames.boardFamilyNames,
        boardItemKey: boardNames.boardItemKey,
        boardNoteName: boardNames.boardNoteName,
        chooseBoardFamilyNames: boardNames.chooseBoardFamilyNames,
        entryTaking: boardNames.entryTaking,
        isBoardFamilyPath: boardNames.isBoardFamilyPath,
        isBoardNoteName: boardNames.isBoardNoteName,
        isProjectPageFileName: boardNames.isProjectPageFileName,
        projectPageName: boardNames.projectPageName,
      };
    },
    async health(): Promise<BoardHealthGroup> {
      const captureHealth = await import("./capture-health.ts");
      return {
        captureHealth: captureHealth.captureHealth,
      };
    },
    async observed(): Promise<BoardObservedGroup> {
      const observedWork = await import("./observed-work.ts");
      return {
        observeWork: observedWork.observeWork,
      };
    },
    async view(): Promise<BoardViewGroup> {
      const [constants, projectionRows, projection] = await Promise.all([
        import("./constants.ts"),
        import("./projection-rows.ts"),
        import("./projection.ts"),
      ]);
      return {
        BOARD_COLUMNS: constants.BOARD_COLUMNS,
        COLUMN_DOING: constants.COLUMN_DOING,
        COLUMN_DONE: constants.COLUMN_DONE,
        COLUMN_INBOX: constants.COLUMN_INBOX,
        COLUMN_TODO: constants.COLUMN_TODO,
        COLUMN_WAITING: constants.COLUMN_WAITING,
        columnLabel: constants.columnLabel,
        MARK_CONFLICT: projectionRows.MARK_CONFLICT,
        MARK_LOOKS_DONE: projectionRows.MARK_LOOKS_DONE,
        buildBoard: projection.buildBoard,
      };
    },
    async dreamWork(): Promise<BoardDreamWorkGroup> {
      const [candidates, questions] = await Promise.all([
        import("./board-candidates-operation.ts"),
        import("./board-questions-operations.ts"),
      ]);
      return {
        boardCandidatesOperation: candidates.boardCandidatesOperation,
        boardRouteOperation: questions.boardRouteOperation,
        boardSameOperation: questions.boardSameOperation,
      };
    },
    async page(): Promise<BoardPageGroup> {
      const [read, renderText, showAnswer] = await Promise.all([
        import("./read.ts"),
        import("./render-text.ts"),
        import("./show-answer.ts"),
      ]);
      return {
        boardHeld: read.boardHeld,
        boardTopicFoldOf: read.boardTopicFoldOf,
        CAPTURE_HEALTH_PLACEHOLDER: renderText.CAPTURE_HEALTH_PLACEHOLDER,
        facts: renderText.facts,
        levelSelector: showAnswer.levelSelector,
        parseBoardLevel: showAnswer.parseBoardLevel,
        showBoardAnswer: showAnswer.showBoardAnswer,
      };
    },
    async groups<K extends BoardGroupName>(...names: ReadonlyArray<K>): Promise<BoardGroupsOf<K>> {
      const loaded = await Promise.all(names.map((name) => handle[name]()));
      return Object.assign({}, ...loaded) as BoardGroupsOf<K>;
    },
  };
  return handle;
}
