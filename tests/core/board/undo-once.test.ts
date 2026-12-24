/**
 * An undo is judged against the state its target's effect is in (review of
 * WP2, finding 1; design D2.1, D3.2; spec board-cards "A transition can be
 * undone"). A target that is already undone, and not done again by an undo
 * of that undo, is refused with the refusal the permission table gives a
 * target that cannot be undone (`unknown-target`), so the fold never
 * restores an effect twice.
 *
 * Records are built in memory; every case folds in both delivery orders.
 */
import { describe, expect, test } from "bun:test";

import { retryValue } from "../../../src/core/board/constants.ts";
import { foldBoard, type BoardFold, type FoldBoardOptions } from "../../../src/core/board/fold.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { seededRandom } from "../store/fixtures/fold-records.ts";
import { at, createBody, evidenceEntry, idsOf, placed, T0, ulidAt } from "./fixtures/records.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

const OPTIONS: FoldBoardOptions = { ...BOARD_FOLD, device: "dev-a" };

function snapshot(f: BoardFold): unknown {
  return {
    cards: [...f.cards.values()].map((card) => ({
      id: card.id,
      state: card.state,
      claims: card.claims.map((claim) => claim.record),
    })),
    history: [...f.history].map(([key, entries]) => [
      key,
      entries.map((e) => [e.record, e.outcome, e.reason]),
    ]),
  };
}

/** Fold `records` in both delivery orders and check both give the same board. */
function fold(records: StoreRecord[]): BoardFold {
  const forward = foldBoard(placed(records), OPTIONS);
  const backward = foldBoard(placed(records.toReversed()), OPTIONS);
  expect(snapshot(backward)).toEqual(snapshot(forward));
  return forward;
}

const outcome = (f: BoardFold, card: string, record: StoreRecord) =>
  (f.history.get(card) ?? []).find((entry) => entry.record === record.id);

/** A card in To do, claimed (so in Doing with one claim), closed as done by the human. */
function claimedAndClosed(card: string) {
  const create = at(0, "card-create", createBody(card, { authority: "human" }), "cli");
  const claim = at(
    1,
    "card-claim",
    { authority: "human", card, seen: { lifecycle: idsOf(create) } },
    "cli",
  );
  const c1 = at(
    2,
    "card-close",
    { authority: "human", card, reason: "done", seen: { lifecycle: idsOf(create) } },
    "cli",
  );
  return { create, claim, c1 };
}

const undoOf = (minutes: number, target: StoreRecord, seen: StoreRecord[]): StoreRecord =>
  at(
    minutes,
    "board-undo",
    { authority: "human", target: target.id, seen: { lifecycle: idsOf(...seen) } },
    "cli",
  );

describe("an undo of a target that is already undone is refused (review of WP2, finding 1)", () => {
  test("the reviewer's sequence: the card is done by C2, the claim is held once, U2 is refused", () => {
    const card = ulidAt(T0 + 100);
    const { create, claim, c1 } = claimedAndClosed(card);
    const u1 = undoOf(3, c1, [c1]);
    const c2 = at(
      4,
      "card-close",
      { authority: "human", card, reason: "done", seen: { lifecycle: idsOf(u1) } },
      "cli",
    );
    const u2 = undoOf(5, c1, [c2]);
    const f = fold([create, claim, c1, u1, c2, u2]);
    const folded = f.cards.get(card)!;
    expect(folded.state).toBe("done");
    expect(folded.claims).toEqual([]);
    expect(outcome(f, card, c1)!.outcome).toBe("undone");
    expect(outcome(f, card, u1)!.outcome).toBe("applied");
    expect(outcome(f, card, c2)!.outcome).toBe("applied");
    expect(outcome(f, card, u2)).toMatchObject({ outcome: "refused", reason: "unknown-target" });
    // C2's own undo gives the claim back once: the claim is listed once.
    const u3 = undoOf(6, c2, [c2]);
    const reopened = fold([create, claim, c1, u1, c2, u2, u3]).cards.get(card)!;
    expect(reopened.state).toBe("doing");
    expect(reopened.claims.map((c) => c.record)).toEqual([claim.id]);
  });

  test("without C2, a second undo of C1 is refused and the claim is held once", () => {
    const card = ulidAt(T0 + 101);
    const { create, claim, c1 } = claimedAndClosed(card);
    const u1 = undoOf(3, c1, [c1]);
    const u2 = undoOf(4, c1, [u1]);
    const f = fold([create, claim, c1, u1, u2]);
    expect(f.cards.get(card)!.state).toBe("doing");
    expect(f.cards.get(card)!.claims.map((c) => c.record)).toEqual([claim.id]);
    expect(outcome(f, card, u2)).toMatchObject({ outcome: "refused", reason: "unknown-target" });
  });

  test("an undo of an undo restores its target's effect once, and its own undo reverts it once", () => {
    const card = ulidAt(T0 + 102);
    const { create, claim, c1 } = claimedAndClosed(card);
    const u1 = undoOf(3, c1, [c1]);
    const redo = undoOf(4, u1, [u1]);
    const again = undoOf(5, redo, [redo]);
    const redone = fold([create, claim, c1, u1, redo]);
    expect(redone.cards.get(card)!.state).toBe("done");
    expect(redone.cards.get(card)!.claims).toEqual([]);
    expect(outcome(redone, card, c1)!.outcome).toBe("applied");
    expect(outcome(redone, card, u1)!.outcome).toBe("undone");
    const back = fold([create, claim, c1, u1, redo, again]);
    expect(back.cards.get(card)!.state).toBe("doing");
    expect(back.cards.get(card)!.claims.map((c) => c.record)).toEqual([claim.id]);
    // The history follows the state: C1 is undone again, U1 is in force again.
    expect(outcome(back, card, c1)!.outcome).toBe("undone");
    expect(outcome(back, card, u1)!.outcome).toBe("applied");
    expect(outcome(back, card, redo)!.outcome).toBe("undone");
    expect(outcome(back, card, again)!.outcome).toBe("applied");
  });

  test("an undo of an undo of an undo is refused when its effect's record is undone by another undo", () => {
    const card = ulidAt(T0 + 103);
    const { create, claim, c1 } = claimedAndClosed(card);
    const u1 = undoOf(3, c1, [c1]);
    const redo = undoOf(4, u1, [u1]);
    // C1 is in force again, so a second undo of it applies.
    const u2 = undoOf(5, c1, [redo]);
    // Undoing `redo` would bring U1 back, an undo of C1, which U2 already undid.
    const late = undoOf(6, redo, [u2]);
    // And U1 is undone by `redo`: a second undo of U1 is refused too.
    const twice = undoOf(7, u1, [u2]);
    const f = fold([create, claim, c1, u1, redo, u2, late, twice]);
    expect(f.cards.get(card)!.state).toBe("doing");
    expect(f.cards.get(card)!.claims.map((c) => c.record)).toEqual([claim.id]);
    expect(outcome(f, card, u2)!.outcome).toBe("applied");
    expect(outcome(f, card, late)).toMatchObject({ outcome: "refused", reason: "unknown-target" });
    expect(outcome(f, card, twice)).toMatchObject({ outcome: "refused", reason: "unknown-target" });
  });
});

describe("an undo of an undo (review of WP3 and WP5, finding 7 and its missing test)", () => {
  test("an undo whose target is a refused undo is refused unknown-target and changes nothing", () => {
    const card = ulidAt(T0 + 104);
    const { create, claim, c1 } = claimedAndClosed(card);
    const u1 = undoOf(3, c1, [c1]);
    // A second undo of C1, refused: U1 is in force.
    const u2 = undoOf(4, c1, [u1]);
    const u3 = undoOf(5, u2, [u2]);
    const f = fold([create, claim, c1, u1, u2, u3]);
    expect(f.cards.get(card)!.state).toBe("doing");
    expect(f.cards.get(card)!.claims.map((c) => c.record)).toEqual([claim.id]);
    expect(outcome(f, card, c1)!.outcome).toBe("undone");
    expect(outcome(f, card, u1)!.outcome).toBe("applied");
    expect(outcome(f, card, u2)).toMatchObject({ outcome: "refused", reason: "unknown-target" });
    expect(outcome(f, card, u3)).toMatchObject({ outcome: "refused", reason: "unknown-target" });
  });

  test("the known limit (design Limits 26): an undo of an undo replays the whole-life snapshot, so a move made between them is lost", () => {
    const card = ulidAt(T0 + 105);
    const create = at(0, "card-create", createBody(card, { authority: "human" }), "cli");
    const m1 = at(
      1,
      "card-move",
      { authority: "human", card, to: "doing", seen: { lifecycle: idsOf(create) } },
      "cli",
    );
    const u1 = undoOf(2, m1, [m1]);
    const m2 = at(
      3,
      "card-close",
      { authority: "human", card, reason: "done", seen: { lifecycle: idsOf(u1) } },
      "cli",
    );
    const u2 = undoOf(4, u1, [m2]);
    const f = fold([create, m1, u1, m2, u2]);
    // The card is back in Doing as M1 left it; the close M2 is lost, not restored twice.
    expect(f.cards.get(card)!.state).toBe("doing");
    expect(outcome(f, card, m1)!.outcome).toBe("applied");
    expect(outcome(f, card, u1)!.outcome).toBe("undone");
    expect(outcome(f, card, u2)!.outcome).toBe("applied");
    // The history still lists M2 as applied: what the limit loses is its effect.
    expect(outcome(f, card, m2)!.outcome).toBe("applied");
  });
});

describe("an undone record keeps its retry key (review of WP2, finding 8, first point)", () => {
  test("a create cannot be undone, so its key names its card for good; a retry joins it", () => {
    const card = ulidAt(T0 + 200);
    const retry = ulidAt(T0 + 201);
    const create = at(
      0,
      "card-create",
      createBody(card, { retry: retryValue("k-kept", "create") }),
    );
    const undo = undoOf(1, create, [create]);
    const again = at(
      2,
      "card-create",
      createBody(retry, { retry: retryValue("k-kept", "create") }),
    );
    const f = fold([create, undo, again]);
    expect(outcome(f, card, undo)).toMatchObject({ outcome: "refused", reason: "unknown-target" });
    expect([...f.cards.keys()]).toEqual([card]);
    expect(f.aliases.get(retry)).toBe(card);
    expect(f.retries.get("k-kept")).toBe(card);
  });

  test("the first record of a key undone keeps the key: a retried create answers that card", () => {
    const card = ulidAt(T0 + 202);
    const retry = ulidAt(T0 + 203);
    const create = at(0, "card-create", createBody(card));
    const evidence = at(1, "card-evidence", {
      authority: "agent",
      card,
      evidence: [evidenceEntry({ quote: "renew it" })],
      seen: {},
      retry: retryValue("k-undone", "evidence"),
    });
    const undo = at(2, "board-undo", { authority: "agent", target: evidence.id, seen: {} });
    const again = at(
      3,
      "card-create",
      createBody(retry, { retry: retryValue("k-undone", "create") }),
    );
    const f = fold([create, evidence, undo, again]);
    expect(outcome(f, card, evidence)!.outcome).toBe("undone");
    expect([...f.cards.keys()]).toEqual([card]);
    expect(f.retries.get("k-undone")).toBe(card);
    expect(f.aliases.get(retry)).toBe(card);
  });
});

describe("the property: at most one undo of a record is in force, and every effect is restored once", () => {
  test("random chains of undos over one close keep the history and the card in step", () => {
    const random = seededRandom(9001);
    const pick = (n: number): number => Math.floor(random() * n);
    for (let run = 0; run < 300; run += 1) {
      const card = ulidAt(T0 + 1000 + run);
      const { create, claim, c1 } = claimedAndClosed(card);
      const records: StoreRecord[] = [create, claim, c1];
      const targets: StoreRecord[] = [c1];
      const steps = 1 + pick(7);
      for (let step = 0; step < steps; step += 1) {
        const target = targets[pick(targets.length)]!;
        // Judged against the current state: the writer read the latest record.
        const undo = undoOf(3 + step, target, [records.at(-1)!]);
        records.push(undo);
        targets.push(undo);
      }
      const f = fold(records);
      const entries = f.history.get(card)!;
      const outcomeOf = (id: string) => entries.find((e) => e.record === id)!.outcome;
      const label = `run ${run}: ${records.map((r) => r.body["target"] ?? r.kind).join(" ")}`;
      for (const target of targets) {
        const inForce = records.filter(
          (r) => r.body["target"] === target.id && outcomeOf(r.id) === "applied",
        );
        expect({ label, inForce: inForce.length <= 1 }).toEqual({ label, inForce: true });
        if (outcomeOf(target.id) === "refused") continue;
        // A record is undone exactly when one undo of it is in force.
        expect({ label, undone: outcomeOf(target.id) === "undone" }).toEqual({
          label,
          undone: inForce.length === 1,
        });
      }
      const folded = f.cards.get(card)!;
      const closed = outcomeOf(c1.id) === "applied";
      expect({ label, state: folded.state, claims: folded.claims.length }).toEqual({
        label,
        state: closed ? "done" : "doing",
        claims: closed ? 0 : 1,
      });
    }
  });
});
