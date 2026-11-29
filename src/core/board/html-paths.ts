/**
 * What the view pass needs of the board's HTML page before it loads the
 * page's publisher (change task-board, WP17; design D20.7): the page's
 * path, whose absence spares the pass the publisher's modules, and the
 * least budget its rewrite runs in. `html-state.ts` is the page's only
 * writer; nothing here writes.
 */

import { join } from "node:path";

import { BOARD_HTML_REL } from "../store/store-paths.ts";

/**
 * The least time a caller's budget must still hold for the view pass to
 * rewrite the page (design D20.7): below it the rewrite is skipped and the
 * old page stays until the next board command or dream pass.
 */
export const BOARD_HTML_REFRESH_MIN_MS = 250;

/** The page of a store's device state: `<device state>/board/board.html`. */
export function boardHtmlPath(store: { readonly deviceStateDir: string }): string {
  return join(store.deviceStateDir, BOARD_HTML_REL);
}
