/**
 * The board fold after the closing review of WP1: the device rule, what an
 * undo restores, the card's last record, acknowledgements, and the history
 * of an undo whose target the fold does not hold (design L1, D2, D2.1,
 * D3.1, D3.4, D7.4; spec board-cards "The board is this device's own", "A
 * transition can be undone", "A claim is a hint", "Every card keeps its
 * history", board-inbox "Expiry").
 *
 * Records are built in memory; every case folds in both delivery orders.
 */
import { describe, expect, test } from "bun:test";

import { foldBoard, type BoardFold, type FoldBoardOptions } from "../../../src/core/board/fold.ts";
import type { StorePartition } from "../../../src/core/store-engine/index.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { at, createBody, DAY, idsOf, MINUTE, placed, T0, ulidAt } from "./fixtures/records.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

const OPTIONS: FoldBoardOptions = { ...BOARD_FOLD, device: "dev-a" };

/** Minutes after `T0` of `days` days. */
const later = (days: number): number => (days * DAY) / MINUTE;

/** Fold `records` in both delivery orders and check both give the same cards and history. */
function fold(records: StoreRecord[], options: FoldBoardOptions = OPTIONS): BoardFold {
  const forward = foldBoard(placed(records), options);
  const backward = foldBoard(placed(records.toReversed()), options);
  expect(snapshot(backward)).toEqual(snapshot(forward));
  return forward;
}

function snapshot(f: BoardFold): unknown {
  return {
    cards: [...f.cards.values()].map((card) => ({
      id: card.id,
      state: card.state,
      updatedMs: card.updatedMs,
      claims: card.claims.map((claim) => claim.record),
      proposals: card.proposals.map((p) => p.record),
    })),
    proposals: f.proposals.map((p) => p.record),
    history: [...f.history].map(([key, entries]) => [
      key,
      entries.map((e) => [e.record, e.outcome, e.reason]),
    ]),
  };
}

const outcome = (f: BoardFold, card: string, record: StoreRecord) =>
  (f.history.get(card) ?? []).find((entry) => entry.record === record.id);

describe("the fold folds this device's private records only (review finding 1)", () => {
  test("a record of another device is listed as refused and applies nothing", () => {
    const card = ulidAt(T0 + 1);
    const create = at(0, "card-create", createBody(card));
    const theirs = ulidAt(T0 + 2);
    const theirCreate = at(1, "card-create", createBody(theirs), "agent-2", "dev-b");
    const theirMove = at(
      2,
      "card-move",
      { authority: "agent", card, to: "doing", seen: { lifecycle: idsOf(create) } },
      "agent-2",
      "dev-b",
    );
    const f = fold([create, theirCreate, theirMove]);
    expect([...f.cards.keys()]).toEqual([card]);
    expect(f.cards.get(card)!.state).toBe("todo");
    expect(outcome(f, card, theirMove)).toMatchObject({
      outcome: "refused",
      reason: "foreign-device",
    });
    expect(outcome(f, theirs, theirCreate)).toMatchObject({
      outcome: "refused",
      reason: "foreign-device",
    });
  });

  test("a record placed in a partition other than private is listed as refused", () => {
    const card = ulidAt(T0 + 3);
    const create = at(0, "card-create", createBody(card));
    const shared: Array<{ record: StoreRecord; partition: StorePartition }> = [
      { record: create, partition: "shared" },
    ];
    for (const order of [shared, shared.toReversed()]) {
      const f = foldBoard(order, OPTIONS);
      expect(f.cards.size).toBe(0);
      expect(outcome(f, card, create)).toMatchObject({ outcome: "refused", reason: "not-private" });
    }
    // The partition rule holds without a device too.
    expect(foldBoard(shared, BOARD_FOLD).cards.size).toBe(0);
  });

  test("a record with no device is refused", () => {
    const card = ulidAt(T0 + 4);
    const create = { ...at(0, "card-create", createBody(card)), device: "" } as StoreRecord;
    for (const options of [OPTIONS, BOARD_FOLD]) {
      const f = foldBoard(placed([create]), options);
      expect(f.cards.size).toBe(0);
      expect(outcome(f, card, create)).toMatchObject({ outcome: "refused", reason: "no-device" });
    }
  });

  test("a record's agent name is bounded by the store envelope: one line of at most 200", () => {
    // Review finding 4 names "an agent name": the envelope's existing, stricter bound wins.
    const card = ulidAt(T0 + 5);
    expect(() => at(0, "card-create", createBody(card), "a".repeat(201))).toThrow("200");
    expect(() => at(0, "card-create", createBody(card), "one\ntwo")).toThrow("one line");
  });
});

describe("an undo restores what its target changed (review findings 2 and 3)", () => {
  test("the undo of a claim gives the column back and removes the claim; its undo claims again", () => {
    const card = ulidAt(T0 + 10);
    const create = at(0, "card-create", createBody(card));
    const claim = at(1, "card-claim", {
      authority: "agent",
      card,
      seen: { lifecycle: idsOf(create) },
    });
    const undo = at(2, "board-undo", { authority: "human", target: claim.id, seen: {} }, "cli");
    const redo = at(3, "board-undo", { authority: "human", target: undo.id, seen: {} }, "cli");
    const claimed = fold([create, claim]).cards.get(card)!;
    expect([claimed.state, claimed.claims.length]).toEqual(["doing", 1]);
    const undone = fold([create, claim, undo]);
    expect(undone.cards.get(card)!.state).toBe("todo");
    expect(undone.cards.get(card)!.claims).toEqual([]);
    expect(outcome(undone, card, claim)!.outcome).toBe("undone");
    const again = fold([create, claim, undo, redo]).cards.get(card)!;
    expect([again.state, again.claims.map((c) => c.record)]).toEqual(["doing", [claim.id]]);
  });

  test("the undo of a close gives back the claims and the looks-done proposal it cleared", () => {
    const card = ulidAt(T0 + 11);
    const create = at(0, "card-create", createBody(card));
    const lifecycle = { lifecycle: idsOf(create) };
    const looksDone = at(1, "card-close", {
      authority: "agent",
      card,
      reason: "done",
      seen: lifecycle,
    });
    const claim = at(2, "card-claim", { authority: "agent", card, seen: lifecycle }, "agent-2");
    const close = at(
      3,
      "card-close",
      { authority: "human", card, reason: "done", seen: { lifecycle: idsOf(create) } },
      "cli",
    );
    const undo = at(4, "board-undo", { authority: "human", target: close.id, seen: {} }, "cli");
    const redo = at(5, "board-undo", { authority: "human", target: undo.id, seen: {} }, "cli");

    const closed = fold([create, looksDone, claim, close]);
    expect(closed.cards.get(card)!.state).toBe("done");
    expect(closed.cards.get(card)!.claims).toEqual([]);
    expect(closed.proposals).toEqual([]);

    const undone = fold([create, looksDone, claim, close, undo]);
    const back = undone.cards.get(card)!;
    expect(back.state).toBe("doing");
    expect(back.claims.map((c) => c.record)).toEqual([claim.id]);
    expect(back.proposals.map((p) => [p.record, p.proposal])).toEqual([
      [looksDone.id, "looks-done"],
    ]);
    expect(undone.proposals.map((p) => p.record)).toEqual([looksDone.id]);

    const redone = fold([create, looksDone, claim, close, undo, redo]);
    expect(redone.cards.get(card)!.state).toBe("done");
    expect(redone.cards.get(card)!.claims).toEqual([]);
    expect(redone.proposals).toEqual([]);
  });

  test("the undo of a release is judged and gives the claim back", () => {
    const card = ulidAt(T0 + 12);
    const create = at(0, "card-create", createBody(card, { column: "todo" }));
    const lifecycle = { lifecycle: idsOf(create) };
    const claim = at(1, "card-claim", { authority: "agent", card, seen: lifecycle });
    const release = at(2, "card-release", { authority: "agent", card, seen: {} });
    const undo = at(3, "board-undo", { authority: "agent", target: release.id, seen: {} });
    const released = fold([create, claim, release]).cards.get(card)!;
    expect(released.claims).toEqual([]);
    const undone = fold([create, claim, release, undo]);
    expect(outcome(undone, card, undo)!.outcome).toBe("applied");
    expect(outcome(undone, card, release)!.outcome).toBe("undone");
    expect(undone.cards.get(card)!.claims.map((c) => c.record)).toEqual([claim.id]);
  });

  test("the undo of an ack is judged and opens the proposal again", () => {
    const card = ulidAt(T0 + 13);
    const create = at(0, "card-create", createBody(card));
    const proposal = at(1, "card-proposal", {
      authority: "model",
      card,
      proposal: "quiet",
      seen: {},
    });
    const ack = at(
      2,
      "card-ack",
      { authority: "human", card, proposal: proposal.id, seen: {} },
      "cli",
    );
    const undo = at(3, "board-undo", { authority: "human", target: ack.id, seen: {} }, "cli");
    expect(fold([create, proposal, ack]).proposals).toEqual([]);
    const undone = fold([create, proposal, ack, undo]);
    expect(outcome(undone, card, undo)!.outcome).toBe("applied");
    expect(undone.proposals.map((p) => p.record)).toEqual([proposal.id]);
    expect(undone.cards.get(card)!.proposals.map((p) => p.record)).toEqual([proposal.id]);
  });
});

describe("only an applied record is the card's last record (review finding 5)", () => {
  test("a refused move does not reset the Inbox expiry clock", () => {
    const card = ulidAt(T0 + 20);
    const create = at(0, "card-create", createBody(card, { column: "inbox", origin: "finding" }));
    const move = at(later(31), "card-move", {
      authority: "agent",
      card,
      to: "todo",
      seen: { lifecycle: idsOf(create) },
    });
    const expire = at(later(31) + 1, "card-expire", {
      authority: "model",
      card,
      rule: "expiry",
      seen: { lifecycle: idsOf(create) },
    });
    const f = fold([create, move, expire]);
    expect(outcome(f, card, move)).toMatchObject({ outcome: "refused", reason: "needs-relay" });
    expect(outcome(f, card, expire)!.outcome).toBe("applied");
    expect(f.cards.get(card)!.state).toBe("expired");
    const refusedOnly = fold([create, move]);
    expect(refusedOnly.cards.get(card)!.updatedMs).toBe(T0);
  });
});

describe("acknowledgements, claims on a closed card, and the gaps the review listed", () => {
  test("an ack naming a proposal the fold does not hold is refused unknown-target (finding 9)", () => {
    const card = ulidAt(T0 + 30);
    const create = at(0, "card-create", createBody(card));
    const ack = at(
      1,
      "card-ack",
      { authority: "human", card, proposal: ulidAt(T0 + 99), seen: {} },
      "cli",
    );
    const f = fold([create, ack]);
    expect(outcome(f, card, ack)).toMatchObject({ outcome: "refused", reason: "unknown-target" });
  });

  test("a claim on a Done card is the table's 'any state' claim record: applied, the card stays Done", () => {
    // Finding 9, second half, is refuted by design D2: the row "any state | same state:
    // evidence, note, claim record, proposal, ack" permits it for a human and an agent.
    const card = ulidAt(T0 + 31);
    const create = at(0, "card-create", createBody(card));
    const close = at(1, "card-close", {
      authority: "human",
      card,
      reason: "done",
      seen: { lifecycle: idsOf(create) },
    });
    const claim = at(2, "card-claim", {
      authority: "agent",
      card,
      seen: { lifecycle: idsOf(close) },
    });
    const f = fold([create, close, claim]);
    expect(outcome(f, card, claim)!.outcome).toBe("applied");
    expect(f.cards.get(card)!.state).toBe("done");
  });

  test("two creates of one id give one card; the second is refused not-permitted", () => {
    const card = ulidAt(T0 + 32);
    const first = at(0, "card-create", createBody(card));
    const second = at(1, "card-create", createBody(card, { title: "Another title" }));
    const f = fold([first, second]);
    expect(f.cards.size).toBe(1);
    expect(f.cards.get(card)!.title).toBe("Renew the house policy");
    expect(outcome(f, card, second)).toMatchObject({ outcome: "refused", reason: "not-permitted" });
  });

  test("a note on a card the fold does not hold is refused unknown-target", () => {
    const card = ulidAt(T0 + 33);
    const note = at(0, "card-note", { authority: "agent", card, progress: "started", seen: {} });
    const f = fold([note]);
    expect(f.cards.size).toBe(0);
    expect(outcome(f, card, note)).toMatchObject({ outcome: "refused", reason: "unknown-target" });
  });
});

describe("an undo whose target the fold does not hold (review finding 11)", () => {
  test("is logged under no key of its own and applies nothing", () => {
    const card = ulidAt(T0 + 40);
    const create = at(0, "card-create", createBody(card));
    const undo = at(
      1,
      "board-undo",
      { authority: "human", target: ulidAt(T0 + 98), seen: {} },
      "cli",
    );
    const f = fold([create, undo]);
    expect([...f.history.keys()]).toEqual([card]);
    expect(f.history.get(card)!.map((e) => e.record)).toEqual([create.id]);
  });

  test("an undo of a known target that is not undoable is logged under the target's card", () => {
    const card = ulidAt(T0 + 41);
    const create = at(0, "card-create", createBody(card));
    const undo = at(1, "board-undo", { authority: "human", target: create.id, seen: {} }, "cli");
    const f = fold([create, undo]);
    expect([...f.history.keys()]).toEqual([card]);
    expect(outcome(f, card, undo)).toMatchObject({ outcome: "refused", reason: "unknown-target" });
  });
});
