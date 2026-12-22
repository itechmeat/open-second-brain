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
  BoardSessionGroup,
  BoardSettingsGroup,
} from "./open.ts";
export {
  BOARD_ACTIONS,
  BOARD_FENCE_ORIGIN,
  BOARD_NEEDS_PRIVATE,
  BOARD_READY_HEADING,
  BOARD_READY_ORIGIN,
  BOARD_SLICES,
  CLOSE_REASONS,
  COLUMN_DOING,
  COLUMN_TODO,
  COLUMN_WAITING,
  ORIGIN_KINDS,
  REFUSAL_LOCAL_ONLY,
  REFUSAL_NEEDS_PRIVATE,
  SESSION_BLOCK_MAX_CHARS,
  WAITING_ON,
} from "./constants.ts";
export type { BoardActionAnswer, BoardActionContext, BoardActionRequest } from "./actions.ts";
export type { BoardAction } from "./constants.ts";
export type { ExportFormat } from "./export.ts";
export type { BoardCaptureProject, BoardCurrentProject } from "./projection.ts";
