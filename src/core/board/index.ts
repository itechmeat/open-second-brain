/**
 * The door of `core/board`: the opener of the board handle, the constants
 * that tables of commands, tools and hooks read while they load, and types.
 * Every operation is a member of a group the handle loads on demand.
 */
export { openBoard } from "./open.ts";
export type {
  BoardGroupName,
  BoardGroups,
  BoardGroupsOf,
  BoardHandle,
  BoardActionsGroup,
  BoardCaptureGroup,
  BoardProjectGroup,
  BoardExportGroup,
  BoardDreamLogsGroup,
  BoardPassStepGroup,
  BoardSessionGroup,
  BoardQuotesGroup,
  BoardSettingsGroup,
  BoardNamesGroup,
  BoardHealthGroup,
  BoardObservedGroup,
  BoardViewGroup,
  BoardDreamWorkGroup,
  BoardPageGroup,
} from "./open.ts";
export {
  BOARD_ACTIONS,
  BOARD_COLUMNS,
  BOARD_FENCE_ORIGIN,
  BOARD_NEEDS_PRIVATE,
  BOARD_OPEN_TARGET,
  BOARD_READY_HEADING,
  BOARD_READY_ORIGIN,
  BOARD_SLICES,
  CLOSE_REASONS,
  COLUMN_DOING,
  COLUMN_TODO,
  COLUMN_WAITING,
  NEVER_OPENED,
  ORIGIN_KINDS,
  REFUSAL_HTML_REFUSED,
  REFUSAL_LOCAL_ONLY,
  REFUSAL_NEEDS_PRIVATE,
  SESSION_BLOCK_MAX_CHARS,
  VIEW_RENDER_KIND,
  WAITING_ON,
  columnLabel,
} from "./constants.ts";
export type { BoardActionAnswer, BoardActionContext, BoardActionRequest } from "./actions.ts";
export type { BoardDreamFunctions, BoardTopicReads } from "./board-item-spec.ts";
export type { BoardFamilyChoice, BoardFamilyNames } from "./board-names.ts";
export type {
  BoardHtmlPublication,
  BoardHtmlPublish,
  BoardHtmlPublishOptions,
  BoardPages,
  HtmlStamp,
  NoDesktopReason,
  OpenResult,
  OpenerProgram,
} from "./board-pages.ts";
export type { BoardAction, BoardColumn, BoardSlice } from "./constants.ts";
export type {
  BoardDreamInputs,
  BoardDreamTopics,
  QuietQuestion,
  QuietReader,
} from "./dream-step.ts";
export type { ExportFormat } from "./export.ts";
export type { SessionIntakeSource } from "./intake.ts";
export type { BoardOpenCommand } from "./machine-settings.ts";
export type {
  BoardAnswer,
  BoardCaptureProject,
  BoardCurrentProject,
  BoardItem,
  BoardItemDetail,
} from "./projection.ts";
export type { BoardTopicFold } from "./fold-types.ts";
export type {
  ObservedAnswer,
  ObservedCommit,
  ObservedContext,
  ObservedEvent,
  ObservedFailure,
  ObservedGit,
  ObservedHost,
  ShownLines,
} from "./observed-work.ts";
export type { ObservedSettings } from "./observed-record.ts";
export type { SessionTurnsRead } from "./provenance.ts";
export type { BoardStoreChoice, BoardStoreSource } from "./read.ts";
export type { TextItem } from "./render-text.ts";
export type { BoardTopicCompletion } from "./route-completion.ts";
export type { SessionBoardSource } from "./session-block.ts";
export type { BoardReadContext, BoardShowRequest } from "./show-answer.ts";
