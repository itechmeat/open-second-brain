/**
 * What each group of the board handle holds: the files it loads, by the
 * name of the group, and the members it takes of each. The door test and
 * the load test hold the opener to this table.
 */
export const BOARD_GROUP_MEMBERS: Readonly<
  Record<string, Readonly<Record<string, ReadonlyArray<string>>>>
> = {
  actions: { "./actions.ts": ["boardHeldHere", "boardNotHeldAnswer", "runBoardAction"] },
  capture: { "./capture.ts": ["CAPTURE_MANUAL", "captureItems"] },
  project: { "./project-resolver.ts": ["resolveBoardProject"] },
  export: { "./export.ts": ["exportSlice"] },
  dreamLogs: { "./dream-reads.ts": ["readBoardDreamLogs"] },
  passStep: { "./dream-step.ts": ["boardDreamPassStep"] },
  session: {
    "./quiet-notice-day.ts": ["recordQuietNoticeDay"],
    "./session-block.ts": ["boardSessionBlock", "boardSessionStore", "sessionBoardSource"],
  },
  quotes: {
    "./intake.ts": ["checkTurnsQuote"],
    "./provenance.ts": ["locateQuote", "readSessionTurns"],
  },
  settings: { "./machine-settings.ts": ["boardMachineSettings"] },
  names: {
    "./board-names.ts": [
      "boardFamilyNames",
      "boardItemKey",
      "boardNoteName",
      "chooseBoardFamilyNames",
      "entryTaking",
      "isBoardFamilyPath",
      "isBoardNoteName",
      "isProjectPageFileName",
      "projectPageName",
    ],
  },
  health: { "./capture-health.ts": ["captureHealth"] },
  observed: { "./observed-work.ts": ["observeWork"] },
  view: {
    "./constants.ts": [
      "BOARD_COLUMNS",
      "COLUMN_DOING",
      "COLUMN_DONE",
      "COLUMN_INBOX",
      "COLUMN_TODO",
      "COLUMN_WAITING",
      "columnLabel",
    ],
    "./projection-rows.ts": ["MARK_CONFLICT", "MARK_LOOKS_DONE"],
    "./projection.ts": ["buildBoard"],
  },
  dreamWork: {
    "./board-candidates-operation.ts": ["boardCandidatesOperation"],
    "./board-questions-operations.ts": ["boardRouteOperation", "boardSameOperation"],
  },
  page: {
    "./read.ts": ["boardHeld", "boardTopicFoldOf"],
    "./render-text.ts": ["CAPTURE_HEALTH_PLACEHOLDER", "facts"],
    "./show-answer.ts": ["levelSelector", "parseBoardLevel", "showBoardAnswer"],
  },
};

/** The constants the door forwards from `constants.ts`. */
export const BOARD_DOOR_CONSTANTS: ReadonlyArray<string> = [
  "BOARD_ACTIONS",
  "BOARD_COLUMNS",
  "BOARD_FENCE_ORIGIN",
  "BOARD_NEEDS_PRIVATE",
  "BOARD_OPEN_TARGET",
  "BOARD_READY_HEADING",
  "BOARD_READY_ORIGIN",
  "BOARD_SLICES",
  "CLOSE_REASONS",
  "COLUMN_DOING",
  "COLUMN_TODO",
  "COLUMN_WAITING",
  "NEVER_OPENED",
  "ORIGIN_KINDS",
  "REFUSAL_HTML_REFUSED",
  "REFUSAL_LOCAL_ONLY",
  "REFUSAL_NEEDS_PRIVATE",
  "SESSION_BLOCK_MAX_CHARS",
  "VIEW_RENDER_KIND",
  "WAITING_ON",
  "columnLabel",
];

/** The types the door forwards, by the file that declares each. */
export const BOARD_DOOR_TYPES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "./actions.ts": ["BoardActionAnswer", "BoardActionContext", "BoardActionRequest"],
  "./board-item-spec.ts": ["BoardDreamFunctions", "BoardTopicReads"],
  "./board-names.ts": ["BoardFamilyChoice", "BoardFamilyNames"],
  "./board-pages.ts": [
    "BoardHtmlPublication",
    "BoardHtmlPublish",
    "BoardHtmlPublishOptions",
    "BoardPages",
    "HtmlStamp",
    "NoDesktopReason",
    "OpenResult",
    "OpenerProgram",
  ],
  "./constants.ts": ["BoardAction", "BoardColumn", "BoardSlice"],
  "./dream-step.ts": ["BoardDreamInputs", "BoardDreamTopics", "QuietQuestion", "QuietReader"],
  "./export.ts": ["ExportFormat"],
  "./fold-types.ts": ["BoardTopicFold"],
  "./intake.ts": ["SessionIntakeSource"],
  "./machine-settings.ts": ["BoardOpenCommand"],
  "./observed-record.ts": ["ObservedSettings"],
  "./observed-work.ts": [
    "ObservedAnswer",
    "ObservedCommit",
    "ObservedContext",
    "ObservedEvent",
    "ObservedFailure",
    "ObservedGit",
    "ObservedHost",
    "ShownLines",
  ],
  "./projection.ts": [
    "BoardAnswer",
    "BoardCaptureProject",
    "BoardCurrentProject",
    "BoardItem",
    "BoardItemDetail",
  ],
  "./provenance.ts": ["SessionTurnsRead"],
  "./read.ts": ["BoardStoreChoice", "BoardStoreSource"],
  "./render-text.ts": ["TextItem"],
  "./route-completion.ts": ["BoardTopicCompletion"],
  "./session-block.ts": ["SessionBoardSource"],
  "./show-answer.ts": ["BoardReadContext", "BoardShowRequest"],
};
