/**
 * The registrations of the board's three dream work operations (change
 * task-board, WP14; design D8, D29 I2): `board-candidates` (a text
 * operation: the launched agent reads a range of a session's turns and
 * names candidates), `board-same` and `board-route` (closed questions with
 * an `ask` and no `use`: only the launched agent answers them). They are
 * registered when this module loads, as `src/core/topics/decide-operations.ts`
 * registers the topic operations. The fold of the shared queue reads an
 * item's traits from the registry and folds an operation this process never
 * registered with the default `cancel` predecessor instead of its own
 * `release`, so every reader of the queue imports this module: the dream
 * pass, the agent executor, the status view, the MCP dream executor, and
 * the command and tool entries that read the queue for their topics. It
 * stands outside the board because it is where the board and the registry
 * of the dream meet: the board imports no value of the dream. What the
 * operations read of the topics comes with the queue an item is reread,
 * served or applied in (`boardTopics` of its context).
 *
 * An answer the board cannot apply ends its item with the single effect
 * `rejected:<reason>` ({@link BOARD_APPLY_REJECTED}): `applyAccepted`
 * records the item applied with it, and no later pass applies or fails it
 * again (design D8 "One terminal path").
 */

import { registerDreamWorkOperation } from "../../dream/queue/operations.ts";
import { boardCandidatesOperation } from "../../board/board-candidates-operation.ts";
import { boardRouteOperation, boardSameOperation } from "../../board/board-questions-operations.ts";

/** The prefix of the terminal effect of a board item whose answer cannot be applied. */
export const BOARD_APPLY_REJECTED = "rejected:";

const rejected = (reason: string): string => `${BOARD_APPLY_REJECTED}${reason}`;

registerDreamWorkOperation(boardCandidatesOperation({ rejected }));
registerDreamWorkOperation(boardSameOperation({ rejected }));
registerDreamWorkOperation(boardRouteOperation({ rejected }));
