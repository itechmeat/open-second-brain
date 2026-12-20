/**
 * The session-start context receipt without the board's ready titles and
 * quiet questions (change task-board; review of WP11, ruling 7; design L4).
 *
 * The hook's context receipt is a continuity record: a month shard under
 * the vault on an unswitched machine, a `shared` ledger row on a switched
 * one (it names no private page), so it lies outside this device's private
 * data and reaches every machine the vault or the shared partition syncs
 * to. The board block's titles and the quiet questions of the notices
 * block are private cards (L1), so nothing the receipt holds may be
 * derived from them:
 *
 *  - the block's item keeps its name (`board-ready`) and records size zero
 *    (bytes and tokens), and no hash; the notices block's item records the
 *    size of the notices without the quiet questions, and is left out when
 *    nothing but the questions was in it, so a notice only quiet questions
 *    made pending leaves no trace (review of WP12, ruling 1): when nothing
 *    else was delivered either, there is no receipt, as for an empty
 *    payload;
 *  - the payload's text hash, its character, byte and token counts, and a
 *    split delivery's UTF-16 count are taken over the delivered text with
 *    the block taken out and the notices without the questions, so two
 *    boards whose titles differ give the same receipt.
 *
 * Only what the receipt records changes; the delivered payload does not.
 */

import { BOARD_READY_HEADING, BOARD_READY_ORIGIN } from "../../src/core/board/session-block.ts";
import { QUIET_NOTICE_HEAD } from "../../src/core/delivery/digest-brief.ts";
import { BLOCK_SEPARATOR, SOURCE_SESSION_NOTICES } from "./active-context.ts";
import type { BoardPayloadParts } from "./board-session.ts";
import type { InjectionMeter } from "./standing-block.ts";

/** What the receipt is built from: the delivered text, the meter and a split delivery's meter. */
export interface BoardReceiptInput {
  readonly context: string;
  readonly meter: InjectionMeter;
  readonly reground: { readonly utf16_chars: number } | null;
}

/**
 * `context` with `block` replaced by `replacement`, or taken out with one
 * separator when that is ""; cut at `mark` (where the board's content
 * starts) when only part of the block was delivered.
 */
function withoutBlock(context: string, block: string, replacement: string, mark: string): string {
  const at = context.indexOf(block);
  if (at >= 0) {
    const before = context.slice(0, at);
    const after = context.slice(at + block.length);
    if (replacement !== "") return before + replacement + after;
    if (before.endsWith(BLOCK_SEPARATOR)) {
      return before.slice(0, -BLOCK_SEPARATOR.length) + after;
    }
    return after.startsWith(BLOCK_SEPARATOR)
      ? before + after.slice(BLOCK_SEPARATOR.length)
      : before + after;
  }
  // A delivery cut inside the block: everything from where the board's content starts goes.
  const cut = context.indexOf(mark);
  if (cut < 0) return context;
  const before = context.slice(0, cut);
  return before.endsWith(BLOCK_SEPARATOR) ? before.slice(0, -BLOCK_SEPARATOR.length) : before;
}

/**
 * `text`, a delivered text of a payload that carried the board's `parts`,
 * with the ready titles block taken out and the notices block without the
 * quiet questions, a delivery cut inside either included.
 */
export function textWithoutBoard(text: string, parts: BoardPayloadParts): string {
  let out = text;
  if (parts.notices !== parts.noticesWithoutBoard) {
    out = withoutBlock(out, parts.notices, parts.noticesWithoutBoard, QUIET_NOTICE_HEAD);
  }
  if (parts.block !== "") out = withoutBlock(out, parts.block, "", BOARD_READY_HEADING);
  return out;
}

/**
 * `delivery` as the session's injection ledger may record it: its first
 * part, the one emitted now, without the board's content
 * ({@link textWithoutBoard}). The ledger (the hook's state file, under the
 * vault on an unswitched machine) records the preference bullets an
 * emission delivered, matched by their line shape, so a card title shaped
 * as such a bullet would otherwise be kept there. The parts after the
 * first hold no board content already (`blocksForDelivery`) and are kept
 * as they are.
 */
export function deliveryWithoutBoard<D extends { readonly parts: ReadonlyArray<string> }>(
  delivery: D,
  parts: BoardPayloadParts,
): D {
  if (parts.block === "" && parts.notices === parts.noticesWithoutBoard) return delivery;
  const [first, ...rest] = delivery.parts;
  if (first === undefined) return delivery;
  return { ...delivery, parts: [textWithoutBoard(first, parts), ...rest] };
}

/**
 * `input` as the receipt may record it when the payload carried the
 * board's `parts`, or `null` when no receipt may be written (see the
 * module docblock).
 */
export function receiptWithoutBoard<T extends BoardReceiptInput>(
  input: T,
  parts: BoardPayloadParts,
): T | null {
  const noticesHoldBoard = parts.notices !== parts.noticesWithoutBoard;
  if (parts.block === "" && !noticesHoldBoard) return input;
  const noticesGone = noticesHoldBoard && parts.noticesWithoutBoard === "";
  const context = textWithoutBoard(input.context, parts);
  const removed = input.context.length - context.length;
  const sources = input.meter.sources
    .filter((source) => !(noticesGone && source.name === SOURCE_SESSION_NOTICES))
    .map((source) => {
      if (source.name === BOARD_READY_ORIGIN) return { ...source, text: "" };
      if (noticesHoldBoard && source.name === SOURCE_SESSION_NOTICES) {
        return { ...source, text: parts.noticesWithoutBoard };
      }
      return source;
    });
  if (context === "" && sources.length === 0) return null;
  return {
    ...input,
    context,
    meter: { ...input.meter, sources },
    reground:
      input.reground === null
        ? null
        : { ...input.reground, utf16_chars: Math.max(0, input.reground.utf16_chars - removed) },
  };
}
