/**
 * The order of the open proposals after a give-back (closure review of
 * WP18, finding 6): an undo of a close, then a record whose time is
 * earlier than the proposal the undo gives back. The fold works in one
 * canonical order (clock stamp, device, id, `prepareRecords`), and a
 * proposal's time is its clock stamp's, so a record whose time is earlier
 * is folded before the close whatever the order it was delivered in, and
 * the give-back puts both in time order, as the fold before the rewrite
 * did (its `exchange` sorted the whole list on a give-back and appended
 * later records; the golden digests of `fold-linear.test.ts` hold that
 * fold's whole result).
 */
import { describe, expect, test } from "bun:test";

import { foldBoard } from "../../../src/core/board/fold.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { at, createBody, idsOf, placed, T0, ulidAt } from "./fixtures/records.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

const proposals = (records: ReadonlyArray<StoreRecord>): string[] =>
  foldBoard(placed(records), { ...BOARD_FOLD, device: "dev-a", inboxExpiryDays: 14 }).proposals.map(
    (p) => p.record,
  );

describe("the order after a give-back", () => {
  test("an undo of a close, then a looks-done proposal whose time is earlier delivered last: the open proposals are in time order in every delivery order", () => {
    const a = ulidAt(T0 + 21);
    const b = ulidAt(T0 + 22);
    const createA = at(0, "card-create", createBody(a));
    const createB = at(0, "card-create", createBody(b, { title: "Return the keys" }));
    // An agent's close is a looks-done proposal; a person's close clears it, the undo gives it back.
    const looksDoneA = at(2, "card-close", {
      authority: "agent",
      card: a,
      reason: "done",
      seen: { lifecycle: idsOf(createA) },
    });
    const close = at(
      3,
      "card-close",
      { authority: "human", card: a, reason: "done", seen: { lifecycle: idsOf(createA) } },
      "cli",
    );
    const undo = at(4, "board-undo", { authority: "human", target: close.id, seen: {} }, "cli");
    const earlier = at(1, "card-close", {
      authority: "agent",
      card: b,
      reason: "done",
      seen: { lifecycle: idsOf(createB) },
    });
    const delivered = [createA, createB, looksDoneA, close, undo, earlier];
    expect(proposals(delivered.slice(0, 4))).toEqual([]);
    expect(proposals(delivered.slice(0, 5))).toEqual([looksDoneA.id]);
    for (const order of [delivered, delivered.toReversed(), [earlier, ...delivered.slice(0, 5)]]) {
      expect(proposals(order)).toEqual([earlier.id, looksDoneA.id]);
    }
  });
});
