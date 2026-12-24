/**
 * No quadratic step is left in the board's fold (review of WP18, finding
 * 7; lead ruling 7). Proof by counts, not by time: the work the fold does
 * is counted for two sizes of one sequence, and grows no faster than the
 * size.
 *
 *  - The reviewer's sequence: N cards, a looks-done proposal each, a close
 *    each, an undo of each close. The proposals given back are counted by a
 *    spy on the proposal book's `push`.
 *  - One card with N edits of its title that each name only the create in
 *    their `seen` (N concurrent heads), and N moves each naming the one
 *    before: the reads of `seen` are counted through a getter on each
 *    record's body, which the test builds.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";

import { ProposalBook } from "../../../src/core/board/fold-index.ts";
import { foldBoard } from "../../../src/core/board/fold.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { at, createBody, placed, ulidAt, T0, MINUTE } from "./fixtures/records.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

const restores: Array<() => void> = [];
afterEach(() => {
  for (const restore of restores.splice(0)) restore();
});

const fold = (records: ReadonlyArray<StoreRecord>) =>
  foldBoard(placed(records), { ...BOARD_FOLD, device: "dev-a", inboxExpiryDays: 14 });

/** The reviewer's sequence over `n` cards. */
function proposalsGivenBack(n: number): StoreRecord[] {
  const out: StoreRecord[] = [];
  let minute = 0;
  const cards = Array.from({ length: n }, (_, i) => ulidAt(T0 - (n - i) * MINUTE));
  const creates = cards.map((card) => {
    const record = at(minute++, "card-create", createBody(card, { title: `Card ${card}` }));
    out.push(record);
    return record;
  });
  for (const [i, card] of cards.entries()) {
    out.push(
      at(
        minute++,
        "card-proposal",
        {
          card,
          seen: { lifecycle: [creates[i]!.id] },
          authority: "model",
          proposal: "looks-done",
        },
        "dream",
      ),
    );
  }
  const closes = cards.map((card, i) => {
    const record = at(
      minute++,
      "card-close",
      {
        card,
        seen: { lifecycle: [creates[i]!.id] },
        authority: "human",
        reason: "done",
      },
      "cli",
    );
    out.push(record);
    return record;
  });
  for (const close of closes) {
    out.push(at(minute++, "board-undo", { seen: {}, authority: "human", target: close.id }, "cli"));
  }
  return out;
}

/** One card with `n` concurrent title edits and `n` chained moves; its `seen` reads counted in `reads`. */
function editChain(n: number, reads: { count: number }): StoreRecord[] {
  const card = ulidAt(T0 - MINUTE);
  const create = at(0, "card-create", createBody(card));
  const out: StoreRecord[] = [create];
  let previous = create.id;
  for (let i = 1; i <= 2 * n; i++) {
    const edit = i <= n;
    const seen = edit ? { title: [create.id] } : { lifecycle: [previous] };
    const built = edit
      ? at(i, "card-edit", { card, authority: "human", title: `Title ${i}`, seen }, "cli")
      : at(
          i,
          "card-move",
          { card, authority: "human", to: i % 2 === 0 ? "doing" : "todo", seen },
          "cli",
        );
    // The record as built, its body's `seen` read through a counting getter.
    const body: Record<string, unknown> = { ...built.body };
    Object.defineProperty(body, "seen", {
      enumerable: true,
      get: () => {
        reads.count += 1;
        return seen;
      },
    });
    const record = { ...built, body } as StoreRecord;
    out.push(record);
    if (!edit) previous = record.id;
  }
  return out;
}

describe("the fold's work grows no faster than its records", () => {
  test("the reviewer's sequence: the proposals the book takes grow linearly with the cards", () => {
    const count = (n: number): number => {
      const spy = spyOn(ProposalBook.prototype, "push");
      restores.push(() => spy.mockRestore());
      const board = fold(proposalsGivenBack(n));
      expect(board.proposals.length).toBe(n);
      const calls = spy.mock.calls.length;
      spy.mockRestore();
      return calls;
    };
    const small = count(100);
    const large = count(400);
    expect(small).toBeGreaterThan(0);
    expect(large / small).toBeLessThanOrEqual(4 * 1.1);
  });

  test("a chain of edits on one card: the reads of seen grow linearly with the edits", () => {
    const count = (n: number): number => {
      const reads = { count: 0 };
      const records = editChain(n, reads);
      reads.count = 0;
      fold(records);
      return reads.count;
    };
    const small = count(100);
    const large = count(400);
    expect(small).toBeGreaterThan(0);
    expect(large / small).toBeLessThanOrEqual(4 * 1.1);
  });
});
