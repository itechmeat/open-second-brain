/**
 * The registrations of the board's three dream work operations (change
 * task-board, WP14; design D8, D29 I2): `board-candidates` (a text
 * operation: the launched agent reads a range of a session's turns and
 * names candidates), `board-same` and `board-route` (closed questions with
 * an `ask` and no `use`: only the launched agent answers them). They are
 * registered when this module loads (an importer waits for it), as `src/core/topics/decide-operations.ts`
 * registers the topic operations. The fold of the shared queue reads an
 * item's traits from the registry and folds an operation this process never
 * registered with the default `cancel` predecessor instead of its own
 * `release`, so every entry that reads the queue imports this module: the
 * commands and tools of the dream, the maintenance lane, the digest and the
 * topics, the agent executor and the MCP dream executor. It is host code,
 * because it is where the board and the registry of the dream meet: the
 * board imports no value of the dream, and the upkeep takes the
 * registration from its caller (`boardDreamInputs` refuses without it). What the
 * operations read of the topics comes with the queue an item is reread,
 * served or applied in (`boardTopics` of its context).
 *
 * An answer the board cannot apply ends its item with the single effect
 * `rejected:<reason>` ({@link BOARD_APPLY_REJECTED}): `applyAccepted`
 * records the item applied with it, and no later pass applies or fails it
 * again (design D8 "One terminal path").
 */

import { openBoard } from "../board/index.ts";
import { openDream } from "../dream/index.ts";

const [
  { registerDreamWorkOperation },
  { boardCandidatesOperation, boardRouteOperation, boardSameOperation },
] = await Promise.all([openDream().registry(), openBoard().dreamWork()]);

/** The prefix of the terminal effect of a board item whose answer cannot be applied. */
export const BOARD_APPLY_REJECTED = "rejected:";

const rejected = (reason: string): string => `${BOARD_APPLY_REJECTED}${reason}`;

const same = boardSameOperation({ rejected });

/** The operation an entry looks up to know that the work of the board is registered. */
export const BOARD_DREAM_WORK: string = same.name;

registerDreamWorkOperation(boardCandidatesOperation({ rejected }));
registerDreamWorkOperation(same);
registerDreamWorkOperation(boardRouteOperation({ rejected }));
