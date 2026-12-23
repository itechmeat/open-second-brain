/**
 * The key that shows a card's evidence once (review of WP18, finding 2;
 * lead ruling 2): it tells a missing field from a `null` one and from an
 * empty one, and takes every shape the record validator accepts, an entry
 * with no `span` field included, so the fold keeps what the committed fold
 * before the linear rewrite kept.
 */
import { describe, expect, test } from "bun:test";

import { foldBoard } from "../../../src/core/board/fold.ts";
import { at, createBody, placed, ulidAt, T0 } from "./fixtures/records.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

/** The evidence quotes the card shows after folding one create holding `evidence`. */
function shown(evidence: ReadonlyArray<Record<string, unknown>>): number {
  const card = ulidAt(T0 - 1);
  const body = createBody(card, { evidence });
  const record = at(0, "card-create", body);
  const board = foldBoard(placed([record]), {
    ...BOARD_FOLD,
    device: "dev-a",
    inboxExpiryDays: 14,
  });
  return board.cards.get(card)?.evidence.length ?? -1;
}

const base = {
  quote: "do it",
  turn: null,
  role: "user",
  span: null,
  lineage_root: "unknown",
  checked: false,
  generated: false,
};

describe("the evidence key", () => {
  test("an entry with no session and one with session null are two: both are shown", () => {
    const missing = { ...base };
    const nulled = { ...base, session: null };
    expect(shown([missing, nulled])).toBe(2);
  });

  test("an entry with turn null, one with turn 0 and one with no turn field are three", () => {
    const { turn: _turn, ...noTurn } = { ...base, session: "s-1" };
    expect(shown([{ ...base, session: "s-1" }, { ...base, session: "s-1", turn: 0 }, noTurn])).toBe(
      3,
    );
  });

  test("a single entry with no span field is kept, and the fold does not throw", () => {
    const { span: _span, ...noSpan } = { ...base, session: "s-1" };
    expect(shown([noSpan])).toBe(1);
  });

  test("two identical entries are still one", () => {
    expect(
      shown([
        { ...base, session: "s-1" },
        { ...base, session: "s-1" },
      ]),
    ).toBe(1);
  });
});
