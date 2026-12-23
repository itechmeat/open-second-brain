/**
 * The door of `core/pages`: the path and the least budget of the board's
 * HTML page, the page host the pulse board's record is built from, and the
 * opener of the pages handle. A caller builds that record synchronously,
 * which is why the door exports three values beside the opener; it loads no
 * page server and no renderer.
 */
export { BOARD_HTML_REFRESH_MIN_MS, boardHtmlPath, openPages } from "./load-pages.ts";
export { pulsePageHost } from "./pulse/watch-state.ts";
export type {
  PagesBoardPageGroup,
  PagesGroupName,
  PagesGroups,
  PagesHandle,
  PagesOpenerGroup,
  PagesUnitGroup,
  PagesWatchGroup,
  PagesWebSettingsGroup,
} from "./load-pages.ts";
export type { PulseWatchService, WatchClock } from "./pulse/watch.ts";
