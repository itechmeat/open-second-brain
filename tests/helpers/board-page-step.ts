/** The board page step of a dream or worker pass, as an entry hands it in with the publisher loaded. */
import { boardPages } from "../../src/core/board/html-state.ts";
import { boardPageStep } from "../../src/core/maintenance/pulse-operations.ts";
import type { BoardPageStep } from "../../src/core/pulse/view-operations.ts";

/**
 * The step around the production publisher, for a test that starts a pass
 * synchronously where an entry awaits `PULSE_VIEW_OPERATIONS.boardPage.load`.
 */
export function loadedBoardPageStep(): BoardPageStep {
  return boardPageStep(boardPages().refreshBoardHtml);
}
