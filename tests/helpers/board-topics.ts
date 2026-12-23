/**
 * What the topics hand the board, loaded as the production callers load it:
 * the fold every read of the board takes, the reads of its questions, the
 * role of the view writer, and what completes a milestone.
 */
import { openTopics } from "../../src/core/topics/index.ts";

export const BOARD_TOPICS = await openTopics().groups("fold", "reads", "writes", "viewWriter");

/** The topic fold alone, beside an open store. */
export const BOARD_FOLD = Object.freeze({ foldTopics: BOARD_TOPICS.foldTopics });
