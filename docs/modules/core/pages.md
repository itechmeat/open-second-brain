# Module `core/pages`

The host module of Open Second Brain that shows a brain as pages on the user's own machine: the HTML page of the task board with its publication and its opener, and the live web page of the pulse board with its server, its watch service and the unit that starts it. It is used through its door, `src/core/pages/index.ts`. The door exports three values a caller needs in a synchronous record, `boardHtmlPath`, `BOARD_HTML_REFRESH_MIN_MS` and `pulsePageHost`, and `openPages()` with the groups `boardPage`, `watch`, `unit`, `webSettings` and `opener`, each loaded with its own files at the point of use. Loading the door loads no server and no renderer. The commands, tools and hooks also take `heldBrain`, `heldCommandSettings`, `runningPulseWatch` and `servedPulseWebAddress` from the door, four reads of the watch service's state in the file the door loads for `pulsePageHost`, and the types `PulseWatchState`, `PulseWatchStatus` and `PulseWatchUnitPlace`. The names and groups are pinned in `tests/contract/pages-door.test.ts`.

What a page shows is read through the doors of `core/board` and `core/pulse`. The board gives the reads and renderers of its page as one group, the pulse board gives the order of the owner and the reads of the page in theirs, and the files here that answer synchronously load those groups together with themselves. The human view and the command that rebuilds it receive the operations of the pages from `core/maintenance` and import nothing here.

## State

The module owns the board's page with its stamp and lock in the device state of the store, and the state file, the lock and the log of the watch service. In the process it keeps the watch services this process runs, in `pulse/watch-state.ts`. The cards, the items and the settings belong to the modules called.

## Promises

1. The page of the board, its stamp and its folder are readable by their owner only (`tests/core/board/state-modes.test.ts`, `tests/core/board/html-publish.test.ts`).
2. Below local reach the page is neither written nor read, and one that is there stays as it is (`tests/contract/pages-promises.test.ts`).
3. Without the private partition no page is written (`tests/contract/pages-promises.test.ts`).
4. One process at a time publishes, and one that lost its lock puts nothing in place (`tests/core/board/html-publish-fence.test.ts`, `tests/core/board/html-publish-review.test.ts`).
5. With an access token set, the page server answers no request but `/health` without it, and it always refuses a foreign host (`tests/core/pulse/web-server.test.ts`).
6. The settings of the page server are those of the configuration it is given (`tests/contract/pages-promises.test.ts`).
