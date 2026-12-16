/**
 * The board family's names and owned-path predicate (change task-board,
 * WP4; design D13). The facts live in the board module, below the view;
 * this path keeps its exports by name.
 */

export {
  boardFamilyNames,
  boardItemKey,
  boardNoteName,
  chooseBoardFamilyNames,
  entryTaking,
  isBoardFamilyPath,
  isBoardNoteName,
  isProjectPageFileName,
  projectPageName,
} from "../board/board-names.ts";
export type { BoardFamilyChoice, BoardFamilyNames } from "../board/board-names.ts";
