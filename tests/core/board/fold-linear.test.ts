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
import * as fc from "fast-check";

import { foldBoard, type BoardFold } from "../../../src/core/board/fold.ts";
import { foldText, mixedBoard } from "./fixtures/mixed-board.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { foldBoard as releasedFold } from "../../fixtures/board-baseline/fold-v2.6.4.js";
import {
  asked,
  observedCreate,
  Reached,
  RULE_DONE,
  RULE_NOTE,
  RULE_TO_DOING,
  RULE_TO_TODO,
} from "./fixtures/observed-rule.ts";
import { at, createBody, evidenceEntry, MINUTE, placed, T0, ulidAt } from "./fixtures/records.ts";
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

/**
 * A server that still runs release 2.6.4 reads a board that holds records of
 * the rule for observed work: it leaves those cards out, lists their records
 * as refused, and reads every other card as if they were not there.
 */
describe("release 2.6.4 and the rule for observed work", () => {
  const OWN = ulidAt(T0);
  const OTHER = ulidAt(T0 + 1);

  function ownRecords(): StoreRecord[] {
    const create = at(0.5, "card-create", observedCreate(OWN), "worker");
    const note = asked(1.5, OWN, RULE_NOTE, [create.id]);
    const wait = asked(2.5, OWN, RULE_TO_TODO, [create.id]);
    const again = asked(3.5, OWN, RULE_TO_DOING, [wait.id]);
    const done = asked(4.5, OWN, RULE_DONE, [again.id]);
    return [create, note, wait, again, done];
  }

  test("the released rules list every record of the rule as malformed and a move by a hand under an unknown card", () => {
    const own = ownRecords();
    const f = releasedFold(placed(own));
    expect(f.cards.size).toBe(0);
    const listed = [...f.history.values()].flat().map((e) => [e.record, e.outcome, e.reason]);
    // The released checks refuse each field `rule` they do not know before they look for the card.
    expect(listed).toEqual(own.map((record) => [record.id, "refused", "malformed"]));
    // What a hand did to such a card is listed too, and makes no card either.
    const move = asked(
      5.5,
      OWN,
      { kind: "card-move", body: { authority: "human", to: "todo" } },
      [],
    );
    const g = releasedFold(placed([...own, move]));
    expect(g.cards.size).toBe(0);
    expect(g.history.get(OWN)!.at(-1)).toMatchObject({
      outcome: "refused",
      reason: "unknown-target",
    });
    // The present rules read the same records as one card.
    expect(foldBoard(placed(own), BOARD_FOLD).cards.get(OWN)!.state).toBe("done");
  });

  test("the released rules read every other card as before, whatever lies between", async () => {
    const reached = new Reached();
    const human = { authority: "human" } as const;
    const create = at(0, "card-create", createBody(OTHER));
    const other = [
      create,
      asked(1, OTHER, { kind: "card-move", body: { ...human, to: "doing" } }, [create.id]),
      asked(2, OTHER, { kind: "card-note", body: { ...human, progress: "half" } }, [create.id]),
      asked(
        3,
        OTHER,
        { kind: "card-evidence", body: { authority: "agent", evidence: [evidenceEntry()] } },
        [create.id],
      ),
      asked(4, OTHER, { kind: "card-close", body: { ...human, reason: "done" } }, [create.id]),
    ];
    // A record of the rule that names the other card is no record of a release before it either.
    const onOther = [RULE_NOTE, RULE_TO_TODO, RULE_DONE].map((ask, index) =>
      asked(5 + index, OTHER, ask, [create.id]),
    );
    await fc.assert(
      fc.property(
        fc.subarray(other.slice(1)).map((rest) => [create, ...rest]),
        fc.subarray([...ownRecords(), ...onOther], { minLength: 1 }),
        (theirs, own) => {
          const alone = releasedFold(placed(theirs)).cards.get(OTHER);
          const mixed = releasedFold(placed([...own, ...theirs]));
          expect(mixed.cards.get(OTHER)).toEqual(alone!);
          expect([...mixed.cards.keys()]).toEqual([OTHER]);
          reached.add(String(alone!.state));
          if (own.some((record) => record.body["card"] === OTHER)) reached.add("names the card");
        },
      ),
      { numRuns: 200, seed: 20_261 },
    );
    expect(reached.short(["todo", "doing", "done", "names the card"])).toEqual([]);
  });
});
