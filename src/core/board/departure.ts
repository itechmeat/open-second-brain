/**
 * The board's share of a partition's departure
 * (`../store/partition-leave.ts`, design Decision 2 of the change
 * `decouple-storage-and-diagnostics`): when this machine leaves the
 * private partition, its index of transcript paths and the quiet
 * notice's day state leave with the board. The board owner constructs it
 * and the command that leaves a partition supplies it, so storage never
 * imports the board for its cleanup.
 */

import type { ViewTargetHost } from "../paths/index.ts";
import type { BoardDeparture } from "../store/partition-leave.ts";
import { clearQuietNoticeDay } from "./quiet-notice-day.ts";
import { clearSessionPaths } from "./session-paths.ts";

/** The board's cleanup a partition's departure runs, with its view target resolution. */
export function boardDeparture(view: ViewTargetHost): BoardDeparture {
  return Object.freeze({
    viewTargets: view,
    clearSessionPaths: (
      home: Parameters<BoardDeparture["clearSessionPaths"]>[0],
      options?: Parameters<BoardDeparture["clearSessionPaths"]>[1],
    ): boolean => clearSessionPaths({ ...home, view }, options ?? {}),
    clearQuietNoticeDay: (storeId: string): boolean => clearQuietNoticeDay(storeId),
  });
}
