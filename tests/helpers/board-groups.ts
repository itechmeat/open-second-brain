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
  session: {
    "./quiet-notice-day.ts": ["recordQuietNoticeDay"],
    "./session-block.ts": ["boardSessionBlock", "boardSessionStore", "sessionBoardSource"],
  },
  settings: { "./machine-settings.ts": ["boardMachineSettings"] },
};

/** The constants the door forwards from `constants.ts`. */
export const BOARD_DOOR_CONSTANTS: ReadonlyArray<string> = [
  "BOARD_ACTIONS",
  "BOARD_FENCE_ORIGIN",
  "BOARD_NEEDS_PRIVATE",
  "BOARD_READY_HEADING",
  "BOARD_READY_ORIGIN",
  "BOARD_SLICES",
  "CLOSE_REASONS",
  "COLUMN_DOING",
  "COLUMN_TODO",
  "COLUMN_WAITING",
  "ORIGIN_KINDS",
  "REFUSAL_LOCAL_ONLY",
  "REFUSAL_NEEDS_PRIVATE",
  "SESSION_BLOCK_MAX_CHARS",
  "WAITING_ON",
];

/** The types the door forwards, by the file that declares each. */
export const BOARD_DOOR_TYPES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "./actions.ts": ["BoardActionAnswer", "BoardActionContext", "BoardActionRequest"],
  "./constants.ts": ["BoardAction"],
  "./export.ts": ["ExportFormat"],
  "./projection.ts": ["BoardCaptureProject", "BoardCurrentProject"],
};
