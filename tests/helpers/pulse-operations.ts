/**
 * What the callers of production hand to the pulse board and to a render of
 * the human view, loaded once for a test file as its entry loads it.
 */
import {
  pulseViewOperations,
  viewRenderBoard,
  viewRenderPulse,
} from "../../src/core/maintenance/pulse-operations.ts";

/** The view and launch operations the pulse board and its watch service receive. */
export const PULSE_VIEW_OPERATIONS = await pulseViewOperations();

/** What a render of the human view takes from the pulse board. */
export const VIEW_PULSE = await viewRenderPulse();

/** What a render of the human view takes from the task board. */
export const VIEW_BOARD = await viewRenderBoard();
