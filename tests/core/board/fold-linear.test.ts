/**
 * The board's fold made linear in the number of records (lead brief of
 * WP18, part 0) gives the same board as the committed fold did.
 *
 * Proof used: a golden digest. Each generated board (`mixed-board.ts`,
 * a few thousand records of every kind, with stale heads, ties in one
 * millisecond, parents changed by edits and undos of any record) was
 * folded by the committed fold before the rewrite, and the SHA-256 of its
 * whole result (`foldText`: every card, alias, retry, placement,
 * completion, proposal, conflict and history entry, maps and sets in their
 * own order) is kept here. The rewrite must give the same text, byte for
 * byte. A change of the fold's rules changes the digest on purpose; the
 * figures below then say what the generated board exercises.
 *
 * One property is left out of the text: `createdCounter`, the one field a
 * card gained after the rewrite (review of WP17, ruling 9: the ready order
 * keeps the order of creation inside one millisecond). Without it the
 * text is the committed fold's, so the digests below stay the ones the
 * committed fold gave; its value is asserted on its own.
 */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import { foldBoard, type BoardFold } from "../../../src/core/board/fold.ts";
import { foldText, mixedBoard } from "./fixtures/mixed-board.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { at, createBody, MINUTE, placed, T0, ulidAt } from "./fixtures/records.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

const fold = (count: number, seed: number): BoardFold =>
  foldBoard(placed(mixedBoard(count, seed)), {
    ...BOARD_FOLD,
    device: "dev-a",
    inboxExpiryDays: 14,
  });

const digest = (board: BoardFold): string =>
  createHash("sha256")
    .update(foldText(board, ["createdCounter"]))
    .digest("hex");

/** How many history entries of `kind` have `outcome`. */
function outcomes(board: BoardFold, kind: string, outcome: string): number {
  let count = 0;
  for (const entries of board.history.values()) {
    for (const entry of entries) if (entry.kind === kind && entry.outcome === outcome) count += 1;
  }
  return count;
}

describe("the linear fold gives the committed fold's whole result", () => {
  test.each([
    [3000, 11, "5325800bf669331ff14e0975771971a80154b819882a942d2674c70346e42378"],
    [2000, 29, "185fa0213da75a069f6a52e47c75df679d15f1e91e575a6830633f196ced6e60"],
  ])("%i generated records (seed %i) fold to the committed digest", (count, seed, expected) => {
    const board = fold(count, seed);
    const cards = [...board.cards.values()];
    // What the board exercises: children (set and moved), merges, crossed
    // closes of a parent, aliases, open proposals, conflicts of heads,
    // applied and undone records of every kind the rewrite touches.
    expect(cards.filter((card) => card.children.length > 0).length).toBeGreaterThan(20);
    expect(cards.filter((card) => card.mergedFrom.length > 0).length).toBeGreaterThan(5);
    expect(board.conflicts.some((conflict) => conflict.kind !== "heads")).toBe(true);
    expect(board.conflicts.some((conflict) => conflict.kind === "heads")).toBe(true);
    expect(board.aliases.size).toBeGreaterThan(10);
    expect(board.proposals.length).toBeGreaterThan(50);
    expect(outcomes(board, "card-edit", "applied")).toBeGreaterThan(30);
    expect(outcomes(board, "board-undo", "applied")).toBeGreaterThan(30);
    expect(outcomes(board, "card-ack", "applied")).toBeGreaterThan(10);
    expect(outcomes(board, "card-close", "undone")).toBeGreaterThan(0);
    expect(digest(board)).toBe(expected);
  });

  test("an undone ack gives its proposal back in time order (the restored list)", () => {
    expect(outcomes(fold(3000, 11), "card-ack", "undone")).toBe(1);
    // Review of WP18, finding 15: the proposal comes back, before the later one.
    const card = ulidAt(T0 - MINUTE);
    const create = at(0, "card-create", createBody(card));
    const seen = { lifecycle: [create.id] };
    const proposal = (minute: number, kind: string) =>
      at(minute, "card-proposal", { card, seen, authority: "model", proposal: kind }, "dream");
    const early = proposal(1, "quiet");
    const late = proposal(2, "looks-done");
    const ack = at(3, "card-ack", { card, seen, authority: "human", proposal: early.id }, "cli");
    const undo = at(4, "board-undo", { seen: {}, authority: "human", target: ack.id }, "cli");
    const opened = (records: ReadonlyArray<StoreRecord>) =>
      foldBoard(placed(records), {
        ...BOARD_FOLD,
        device: "dev-a",
        inboxExpiryDays: 14,
      }).proposals.map((p) => p.record);
    expect(opened([create, early, late, ack])).toEqual([late.id]);
    expect(opened([create, early, late, ack, undo])).toEqual([early.id, late.id]);
  });

  test("createdCounter is the counter of each card's create record's clock stamp", () => {
    const records = mixedBoard(2000, 29);
    const byId = new Map(records.map((record) => [record.id, record]));
    const board = foldBoard(placed(records), {
      ...BOARD_FOLD,
      device: "dev-a",
      inboxExpiryDays: 14,
    });
    const counters = new Set<number>();
    for (const card of board.cards.values()) {
      const create = board.history.get(card.id)!.find((entry) => entry.kind === "card-create")!;
      const counter = Number(byId.get(create.record)!.hlc.split(".")[1]);
      expect(card.createdCounter).toBe(counter);
      counters.add(counter);
    }
    expect(counters.size).toBeGreaterThan(1);
  });
});
