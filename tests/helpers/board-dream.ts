/** What an entry of a pass hands the board, as the production entries build it, for one configuration. */
import "../../src/core/maintenance/board-dream-work.ts";
import type { BoardDreamInputs } from "../../src/core/board/index.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { boardStoreSource, boardStoreWith } from "../../src/core/maintenance/board-store.ts";
import { openUpkeep } from "../../src/core/upkeep/index.ts";
import { BOARD_FOLD } from "./board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

const { boardDreamInputs } = await openUpkeep().dreamSteps();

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
