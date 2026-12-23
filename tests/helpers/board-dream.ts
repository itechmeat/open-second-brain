/** What an entry of a pass hands the board, as the production entries build it, for one configuration. */
import type { BoardDreamInputs } from "../../src/core/board/index.ts";
import { BOARD_HOST } from "../../src/core/install/board-host.ts";
import { boardStoreSource, boardStoreWith } from "../../src/core/maintenance/board-store.ts";
import { boardDreamInputs } from "../../src/core/upkeep/maintenance/dream-pass-steps.ts";
import { BOARD_FOLD } from "./board-topics.ts";

/** The inputs under the configuration of the environment, read at each call. */
export const TEST_BOARD: BoardDreamInputs = await boardDreamInputs(
  BOARD_HOST,
  await boardStoreSource(undefined),
);

/** The functions of the pass the board calls. */
export const TEST_DREAM = TEST_BOARD.dream;

/** The same under the configuration at `configPath`. */
export function testBoard(configPath?: string): BoardDreamInputs {
  return { ...TEST_BOARD, source: boardStoreWith(configPath, BOARD_FOLD) };
}
