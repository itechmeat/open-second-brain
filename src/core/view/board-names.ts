/**
 * The board family's names and predicates. The implementation lives in
 * the rules module (`brain/gates/view-board.ts`); this module re-exports
 * it by name so every importer keeps its path.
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
  type BoardFamilyChoice,
  type BoardFamilyNames,
} from "../brain/gates/view-board.ts";
