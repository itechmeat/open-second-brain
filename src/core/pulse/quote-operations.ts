/**
 * The task board's reading of a session log and its check of a relayed
 * request, which the pulse board looks for the owner's words with. The
 * caller takes them from the board's group `quotes`. Types only: this file
 * loads nothing.
 */

import type { BoardQuotesGroup } from "../board/index.ts";

/** The operations that find the owner's words in the log of the calling session. */
export type PulseQuoteOperations = Readonly<BoardQuotesGroup>;
