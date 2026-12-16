/**
 * The operations a partition's departure takes (`leavePartition` of
 * `src/core/store/partition-leave.ts`), as the command line supplies
 * them: the board's cleanup and the folder of the compiled digest caches.
 * Tests that leave a partition spread it into the options.
 */

import { boardDeparture } from "../../src/core/board/departure.ts";
import { digestCacheRoot } from "../../src/core/brain/compiled-digest-path.ts";
import { VIEW_TARGET_HOST } from "../../src/core/config.ts";

export const PARTITION_DEPARTURE = Object.freeze({
  board: boardDeparture(VIEW_TARGET_HOST),
  digestCacheRoot,
});
