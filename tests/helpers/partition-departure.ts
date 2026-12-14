/**
 * The operations a partition's departure takes (`leavePartition` of
 * `src/core/store/partition-leave.ts`), as the command line supplies
 * them: the board's cleanup and the folder of the compiled digest caches.
 * Tests that leave a partition spread it into the options.
 */

import { BOARD_DEPARTURE } from "../../src/core/board/departure.ts";
import { digestCacheRoot } from "../../src/core/brain/compiled-digest-path.ts";

export const PARTITION_DEPARTURE = Object.freeze({ board: BOARD_DEPARTURE, digestCacheRoot });
