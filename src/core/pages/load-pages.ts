/**
 * The pages handle, and what the view pass needs of the board's HTML page
 * before it loads the page's publisher (change task-board, WP17; design
 * D20.7): the page's path, whose absence spares the pass the publisher's
 * modules, and the least budget its rewrite runs in.
 *
 * `openPages()` is synchronous, reads nothing and holds no state. Every
 * group is loaded through literal dynamic imports of its own files, so
 * neither the page server nor a renderer is loaded with the door. Each
 * member is the function or value its file declares, unchanged.
 * `html-state.ts` is the only writer of the board's page; nothing here
 * writes.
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

/** The HTML page of the task board: its publication, its refresh and the show of a board with it. */
export interface PagesBoardPageGroup extends Pick<typeof import("./html-state.ts"), "boardPages"> {}

/** The watch service of the pulse board, with the server of its web page. */
export interface PagesWatchGroup extends Pick<
  typeof import("./pulse/watch.ts"),
  | "SYSTEM_WATCH_CLOCK"
  | "appendPulseWatchLog"
  | "pulseWatchStatus"
  | "spawnPulseWatch"
  | "startPulseWatch"
> {}

/** Whether the machine lets the watch service start by itself, and whether an installed unit runs it. */
export interface PagesUnitGroup extends Pick<
  typeof import("./pulse/watch-unit.ts"),
  "PULSE_WATCH_CONFIG_EXIT" | "pulseWatchAutoOff" | "pulseWatchUnitInstalled"
> {}

/** The settings of the pulse board's web page. */
export interface PagesWebSettingsGroup extends Pick<
  typeof import("./pulse/web-settings.ts"),
  "PULSE_WEB_PORT" | "readPulseWebSettings"
> {}

/** The program that opens a page on this machine's desktop. */
export interface PagesOpenerGroup
  extends
    Pick<typeof import("./desktop.ts"), "noDesktopReason">,
    Pick<typeof import("./opener.ts"), "openTarget" | "openerProgram"> {}

/** The groups of the handle by name. */
export interface PagesGroups {
  readonly boardPage: PagesBoardPageGroup;
  readonly watch: PagesWatchGroup;
  readonly unit: PagesUnitGroup;
  readonly webSettings: PagesWebSettingsGroup;
  readonly opener: PagesOpenerGroup;
}

/** The name of a group of the handle. */
export type PagesGroupName = keyof PagesGroups;

/** The pages handle: one loader per group. */
export interface PagesHandle {
  boardPage(): Promise<PagesBoardPageGroup>;
  watch(): Promise<PagesWatchGroup>;
  unit(): Promise<PagesUnitGroup>;
  webSettings(): Promise<PagesWebSettingsGroup>;
  opener(): Promise<PagesOpenerGroup>;
}

/** The operations of the pages of this machine. */
export function openPages(): PagesHandle {
  return {
    async boardPage(): Promise<PagesBoardPageGroup> {
      const htmlState = await import("./html-state.ts");
      return {
        boardPages: htmlState.boardPages,
      };
    },
    async watch(): Promise<PagesWatchGroup> {
      const watch = await import("./pulse/watch.ts");
      return {
        SYSTEM_WATCH_CLOCK: watch.SYSTEM_WATCH_CLOCK,
        appendPulseWatchLog: watch.appendPulseWatchLog,
        pulseWatchStatus: watch.pulseWatchStatus,
        spawnPulseWatch: watch.spawnPulseWatch,
        startPulseWatch: watch.startPulseWatch,
      };
    },
    async unit(): Promise<PagesUnitGroup> {
      const watchUnit = await import("./pulse/watch-unit.ts");
      return {
        PULSE_WATCH_CONFIG_EXIT: watchUnit.PULSE_WATCH_CONFIG_EXIT,
        pulseWatchAutoOff: watchUnit.pulseWatchAutoOff,
        pulseWatchUnitInstalled: watchUnit.pulseWatchUnitInstalled,
      };
    },
    async webSettings(): Promise<PagesWebSettingsGroup> {
      const webSettings = await import("./pulse/web-settings.ts");
      return {
        PULSE_WEB_PORT: webSettings.PULSE_WEB_PORT,
        readPulseWebSettings: webSettings.readPulseWebSettings,
      };
    },
    async opener(): Promise<PagesOpenerGroup> {
      const [desktop, opener] = await Promise.all([import("./desktop.ts"), import("./opener.ts")]);
      return {
        noDesktopReason: desktop.noDesktopReason,
        openTarget: opener.openTarget,
        openerProgram: opener.openerProgram,
      };
    },
  };
}
