/** The board page step of a dream or worker pass, as an entry hands it in with the publisher loaded. */
import { boardPages } from "../../src/core/pages/html-state.ts";
import { boardPageStep } from "../../src/core/maintenance/pulse-operations.ts";
import type { BoardPageStep } from "../../src/core/pulse/view-operations.ts";
import { BOARD_FOLD } from "./board-topics.ts";
import { PULSE_VIEW_OPERATIONS } from "./pulse-operations.ts";

/**
 * The step around the production publisher, for a test that starts a pass
 * synchronously where an entry awaits `PULSE_VIEW_OPERATIONS.boardPage.load`.
 */
export function loadedBoardPageStep(): BoardPageStep {
  return boardPageStep((store, vault, nowMs, options) =>
    boardPages().refreshBoardHtml(store, vault, nowMs, { ...options, ...BOARD_FOLD }),
  );
}
