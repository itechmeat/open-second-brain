/**
 * The session start hook's handling of the board's content in its payload
 * (change task-board; lead ruling on the report of WP12, items 3b and 5;
 * design D10.1, L4.3, L4.11). The hook runs at local reach on the machine
 * that holds the board; the cards are private and never leave it (L1, L4):
 *
 *  1. **A split delivery.** With chunked re-delivery on, the parts after
 *     the first are kept in the hook's state file, which lies under the
 *     vault on an unswitched machine. So the board's ready titles, and a
 *     notices block holding quiet questions, never enter a kept part: when
 *     the payload splits and either would fall outside the first part, the
 *     block is left out of the delivery and the notices block is delivered
 *     without the questions ({@link blocksForDelivery}).
 *  2. **The day of the quiet questions.** After it delivered a notice
 *     holding the quiet questions, the hook keeps the UTC day in this
 *     device's state for the store (`quiet-notice-day.ts`: a date and
 *     nothing else), so a notice only they make pending is shown once a
 *     day ({@link recordNoticeDelivered}); the same state is kept after its
 *     read for the notice found nothing to ask (`digest-brief.ts`). A
 *     state that cannot be written changes nothing else: the notice is
 *     shown again.
 *  3. **What the receipt may record**: {@link BoardPayloadParts} gives
 *     `board-receipt.ts` the notices block without the questions.
 */

import {
  openBoard,
  type BoardSessionGroup,
  type BoardStoreSource,
  type SessionBoardSource,
} from "../../src/core/board/index.ts";
import { MissingOperationError, requirePolicyOperations } from "../../src/core/paths/index.ts";
import {
  recordDreamDigestDelivered,
  type DreamDigestBrief,
} from "../../src/core/delivery/digest-brief.ts";

/** Say an operation the hook did not hand over; any other failure leaves its part out in silence. */
export function sayMissingOperation(err: unknown): void {
  if (err instanceof MissingOperationError) process.stderr.write(`o2b-hook: ${err.message}\n`);
}

/** The board of a session start: its one read, and what keeps the day of its quiet questions. */
export interface SessionStartBoard {
  readonly board: SessionBoardSource | null;
  readonly session: Pick<BoardSessionGroup, "recordQuietNoticeDay"> | null;
}

/**
 * This device's board for the notice and the block of a session start,
 * nothing of it read yet. Never throws: a hook that lacks an operation says
 * so and goes on without the board.
 */
export async function sessionStartBoard(
  vault: string,
  source: BoardStoreSource,
): Promise<SessionStartBoard> {
  try {
    const session = await openBoard().session();
    return { board: session.sessionBoardSource(vault, source), session };
  } catch (err) {
    sayMissingOperation(err);
    return { board: null, session: null };
  }
}

/** The board's content in one payload, and the notices block without it. */
export interface BoardPayloadParts {
  /** The ready titles block, or "". */
  readonly block: string;
  /** The notices block as built (the dream digest notice, the day note), or "". */
  readonly notices: string;
  /** The same notices block with no quiet question in it ("" when nothing else is left). */
  readonly noticesWithoutBoard: string;
}

/**
 * The parts of a payload whose notices block is `digestBlock`, rendered
 * from `digest`, and whose notices block without the digest notice is
 * `noteOnlyBlock`.
 */
export function boardPayloadParts(input: {
  readonly boardBlock: string;
  readonly digestBlock: string;
  readonly noteOnlyBlock: string;
  readonly digest: DreamDigestBrief | null;
}): BoardPayloadParts {
  const { boardBlock, digestBlock, noteOnlyBlock, digest } = input;
  const quiet = digest?.quiet;
  if (digest === null || quiet === undefined || !digestBlock.includes(digest.text)) {
    return { block: boardBlock, notices: digestBlock, noticesWithoutBoard: digestBlock };
  }
  return {
    block: boardBlock,
    notices: digestBlock,
    noticesWithoutBoard:
      quiet.without === null
        ? noteOnlyBlock
        : digestBlock.replace(digest.text, () => quiet.without?.text ?? ""),
  };
}

/**
 * `blocks` as they are delivered: unchanged unless `split` cuts them into
 * more than one part and the first part does not hold the ready titles
 * block or the notices block with quiet questions whole; then that block
 * is left out and the notices block is the one without the questions.
 */
export function blocksForDelivery(
  blocks: ReadonlyArray<string>,
  parts: BoardPayloadParts,
  split: (blocks: ReadonlyArray<string>) => ReadonlyArray<string>,
): string[] {
  const noticesHoldBoard = parts.notices !== parts.noticesWithoutBoard;
  if (parts.block === "" && !noticesHoldBoard) return [...blocks];
  const planned = split(blocks);
  if (planned.length <= 1) return [...blocks];
  const first = planned[0] ?? "";
  const blockOut = parts.block !== "" && !first.includes(parts.block);
  const noticesOut = noticesHoldBoard && !first.includes(parts.notices);
  if (!blockOut && !noticesOut) return [...blocks];
  return blocks.map((block) => {
    if (blockOut && block === parts.block) return "";
    if (noticesOut && block === parts.notices) return parts.noticesWithoutBoard;
    return block;
  });
}

/**
 * Record what of `notice` the delivered text `delivered` carried: the
 * dream digest's key in the delivered digests, and, for a notice holding
 * quiet questions, the day they were shown. A notice delivered without its
 * quiet questions records its dream digest only. `session` keeps the day of
 * the quiet questions; without it a notice that holds them says so on the
 * error output. Never throws.
 */
export function recordNoticeDelivered(
  vault: string,
  notice: DreamDigestBrief | null,
  delivered: string,
  session: SessionStartBoard["session"],
  now: Date = new Date(),
): void {
  try {
    if (notice === null) return;
    if (notice.quiet !== undefined) {
      requirePolicyOperations(session, ["recordQuietNoticeDay"], "recordNoticeDelivered");
    }
    if (delivered.includes(notice.text)) {
      recordDreamDigestDelivered(vault, notice.key);
      if (notice.quiet !== undefined) session?.recordQuietNoticeDay(notice.quiet.storeId, now);
      return;
    }
    const without = notice.quiet?.without ?? null;
    if (without !== null && delivered.includes(without.text)) {
      recordDreamDigestDelivered(vault, without.key);
    }
  } catch (err) {
    sayMissingOperation(err);
    // What was delivered is on stdout already; a record that fails changes nothing.
  }
}
