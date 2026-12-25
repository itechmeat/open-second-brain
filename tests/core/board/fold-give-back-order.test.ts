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
import * as fc from "fast-check";

import { foldBoard, type BoardFold } from "../../../src/core/board/fold.ts";
import type { RecordBody, StoreRecord } from "../../../src/core/store-engine/index.ts";
import {
  asked,
  observedCreate,
  Reached,
  RULE,
  RULE_DONE,
  RULE_NOTE,
  RULE_TO_DOING,
  RULE_TO_TODO,
  type Ask,
} from "./fixtures/observed-rule.ts";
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

/**
 * Laws of the rule for observed work over generated histories of one board:
 * what of the rule is applied is exactly what the specification allows it,
 * a move by another hand wins whichever record is ordered first, and the
 * board is the same in every order its records are read in.
 */
describe("the rule for observed work, over generated histories", () => {
  const RUNS = { numRuns: 1000, seed: 20_261 };
  const OWN = ulidAt(T0);
  const FOREIGN = ulidAt(T0 + 1);
  const fold = (records: ReadonlyArray<StoreRecord>): BoardFold =>
    foldBoard(placed(records), BOARD_FOLD);

  /** A step of a history: who asks for what on which card, and how old the heads are it read. */
  interface Step {
    readonly card: string;
    readonly ask: Ask | "undo";
    readonly by: "human" | "agent" | "rule";
    /** How many lifecycle records back the writer's view lies. */
    readonly behind: number;
  }

  const RULE_ASKS: ReadonlyArray<Ask> = [
    RULE_NOTE,
    RULE_NOTE,
    RULE_TO_TODO,
    RULE_TO_TODO,
    RULE_TO_DOING,
    RULE_DONE,
    { kind: "card-close", body: { ...RULE, reason: "done" } },
    { kind: "card-close", body: { ...RULE, reason: "cancelled", evidence: "x" } },
    { kind: "card-move", body: { ...RULE, to: "waiting", waiting_for: "a review" } },
    { kind: "card-evidence", body: { ...RULE, evidence: observedCreate(OWN)["evidence"] } },
    { kind: "card-edit", body: { ...RULE, title: "Another title" } },
  ];

  const handAsks = (authority: "human" | "agent"): ReadonlyArray<Ask | "undo"> => {
    const by: RecordBody = { authority, relay: "please do it" };
    return [
      { kind: "card-move", body: { ...by, to: "todo" } },
      { kind: "card-move", body: { ...by, to: "doing" } },
      { kind: "card-move", body: { ...by, to: "waiting", waiting_for: "the bank" } },
      { kind: "card-close", body: { ...by, reason: "done" } },
      { kind: "card-close", body: { ...by, reason: "cancelled" } },
      { kind: "card-defer", body: { ...by, condition: "after the release" } },
      { kind: "card-reopen", body: by },
      { kind: "card-claim", body: by },
      { kind: "card-release", body: by },
      { kind: "card-note", body: { ...by, progress: "half" } },
      { kind: "card-edit", body: { ...by, title: "The port" } },
      "undo",
    ];
  };

  const card = fc.constantFrom(OWN, OWN, OWN, FOREIGN);
  const behind = fc.constantFrom(0, 0, 0, 1, 2);
  const ruleStep: fc.Arbitrary<Step> = fc.record({
    card,
    behind,
    by: fc.constant("rule" as const),
    ask: fc.constantFrom(...RULE_ASKS),
  });
  const handStep = (by: "human" | "agent"): fc.Arbitrary<Step> =>
    fc.record({ card, behind, by: fc.constant(by), ask: fc.constantFrom(...handAsks(by)) });
  /** The rule's own way to a state another hand and the rule both act on. */
  const WAYS: ReadonlyArray<ReadonlyArray<Ask>> = [
    [],
    [RULE_NOTE],
    [RULE_NOTE, RULE_TO_TODO],
    [RULE_NOTE, RULE_TO_TODO, RULE_TO_DOING],
    [RULE_NOTE, RULE_TO_TODO, RULE_TO_DOING, RULE_NOTE],
  ];

  const someSteps = fc.array(
    fc.oneof(
      { weight: 4, arbitrary: ruleStep },
      { weight: 1, arbitrary: handStep("human") },
      { weight: 1, arbitrary: handStep("agent") },
    ),
    { minLength: 1, maxLength: 10 },
  );
  /** A history: a way of the rule on its own card, then steps of anybody on either card. */
  const steps = fc
    .tuple(fc.constantFrom(...WAYS), someSteps)
    .map(([way, then]): Step[] => [
      ...way.map((ask) => ({ card: OWN, ask, by: "rule" as const, behind: 0 })),
      ...then,
    ]);

  /** The kinds that name a column or a history state for the card. */
  const MOVES = new Set(["card-move", "card-close", "card-defer", "card-reopen"]);

  /** The records of `history`: a card of the rule and one an agent captured, then the steps. */
  function recordsOf(history: ReadonlyArray<Step>): {
    readonly records: ReadonlyArray<StoreRecord>;
    readonly cardOf: ReadonlyMap<string, string>;
  } {
    const records = [
      at(0, "card-create", observedCreate(OWN), "worker"),
      at(0, "card-create", createBody(FOREIGN)),
    ];
    const cardOf = new Map<string, string>();
    const heads = new Map([
      [OWN, [records[0]!.id]],
      [FOREIGN, [records[1]!.id]],
    ]);
    const undoable = new Map<string, string[]>([
      [OWN, []],
      [FOREIGN, []],
    ]);
    for (const [index, step] of history.entries()) {
      const known = heads.get(step.card)!;
      const target = undoable.get(step.card)!.at(-1 - step.behind);
      if (step.ask === "undo" && target === undefined) continue;
      const ask: Ask =
        step.ask === "undo"
          ? { kind: "board-undo", body: { authority: step.by, relay: "take it back", target } }
          : step.ask;
      const seen = known[Math.max(0, known.length - 1 - step.behind)]!;
      const record = asked(index + 1, step.card, ask, [seen], step.by);
      records.push(record);
      cardOf.set(record.id, step.card);
      if (MOVES.has(ask.kind) || ask.kind === "board-undo") known.push(record.id);
      undoable.get(step.card)!.push(record.id);
    }
    return { records, cardOf };
  }

  const outcomeOf = (f: BoardFold, record: StoreRecord): string | undefined =>
    [...f.history.values()].flat().find((entry) => entry.record === record.id)?.outcome;

  /**
   * The specification's own account of the rule's card, kept beside the fold:
   * whether another hand moved it, and whether a note of the rule waits for a
   * move. It reads the column before and after each record from the fold of
   * the records so far, and nothing of how the fold judges.
   */
  class Account {
    otherHand = false;
    /** The rule's last note since its last move; `voided` while an undo of it is in force. */
    note: { readonly id: string; voided: boolean } | null = null;
    /** The applied records that moved the card, a move into its own column included. */
    readonly #movers = new Set<string>();
    readonly #targets = new Map<string, string>();
    readonly #stateAfter = new Map<string, string>();

    allows(record: StoreRecord, from: string): boolean {
      const { kind, body } = record;
      if (this.otherHand) return false;
      if (kind === "card-note") return true;
      if (kind === "card-move" && from === "todo") return body["to"] === "doing";
      if (kind === "card-move" && from === "doing") {
        return body["to"] === "todo" && this.note !== null && !this.note.voided;
      }
      const open = from === "doing" || from === "todo";
      return (
        kind === "card-close" && open && body["reason"] === "done" && body["evidence"] !== undefined
      );
    }

    /** Take an applied record of the card into the account; whether it was a move by another hand. */
    take(record: StoreRecord, from: string, to: string): boolean {
      const { id, kind, body } = record;
      const target = kind === "board-undo" ? String(body["target"]) : null;
      if (target !== null) {
        this.#targets.set(id, target);
        if (this.note?.id === this.#root(target)) this.note.voided = !this.note.voided;
      }
      const [head] = (body["seen"] as { lifecycle: string[] }).lifecycle;
      const saw = this.#stateAfter.get(head!) ?? from;
      const moved =
        to !== from ||
        MOVES.has(kind) ||
        (target !== null && this.#movers.has(target)) ||
        (kind === "card-claim" && saw === "todo");
      if (moved) this.#movers.add(id);
      if (MOVES.has(kind) || kind === "board-undo") this.#stateAfter.set(id, to);
      if (body["rule"] !== undefined) {
        this.note = kind === "card-note" ? { id, voided: false } : null;
        return false;
      }
      this.otherHand ||= moved;
      return moved;
    }

    #root(id: string): string {
      const target = this.#targets.get(id);
      return target === undefined ? id : this.#root(target);
    }
  }

  test("of the rule exactly the allowed records are applied, whatever the history", async () => {
    const reached = new Reached();
    await fc.assert(
      fc.property(steps, (history) => {
        const { records, cardOf } = recordsOf(history);
        const account = new Account();
        for (let index = 2; index < records.length; index += 1) {
          const record = records[index]!;
          const card = cardOf.get(record.id)!;
          const after = fold(records.slice(0, index + 1));
          const from = fold(records.slice(0, index)).cards.get(card)!.state;
          const to = after.cards.get(card)!.state;
          const applied = outcomeOf(after, record) === "applied";
          if (record.body["rule"] !== undefined) {
            const expected = card === OWN && account.allows(record, from);
            const { kind, body } = record;
            expect({ kind, body, from, applied }).toEqual({ kind, body, from, applied: expected });
            if (!applied) expect(to).toBe(from);
            reached.add(applied ? `rule ${record.kind} ${from} ${to}` : "refused");
            if (card === FOREIGN) reached.add("foreign card");
            else if (account.otherHand) reached.add("after another hand");
          }
          if (card === OWN && applied && account.take(record, from, to)) {
            reached.add(`hand ${record.kind}`);
          }
        }
      }),
      RUNS,
    );
    expect(
      reached.short([
        "refused",
        "foreign card",
        "after another hand",
        "rule card-note doing doing",
        "rule card-move doing todo",
        "rule card-move todo doing",
        "rule card-close doing done",
        "rule card-close todo done",
        "hand card-move",
        "hand card-close",
        "hand card-defer",
        "hand card-claim",
        "hand board-undo",
      ]),
    ).toEqual([]);
  });

  /** What a hand may ask that moves an open card; a claim does so out of To do only. */
  const movesOf = (by: "human" | "agent"): ReadonlyArray<Ask | "undo"> =>
    handAsks(by).filter(
      (ask) => ask === "undo" || ask.kind === "card-claim" || MOVES.has(ask.kind),
    );

  test("a move by another hand at the same moment wins, whichever record is ordered first", async () => {
    const reached = new Reached();
    await fc.assert(
      fc.property(
        fc.constantFrom(...WAYS),
        fc.constantFrom<"human" | "agent">("human", "agent"),
        fc.nat(movesOf("human").length - 1),
        fc.array(fc.constantFrom(RULE_DONE, RULE_DONE, RULE_DONE, ...RULE_ASKS), {
          minLength: 1,
          maxLength: 3,
        }),
        (way, by, which, rule) => {
          const start = at(0, "card-create", observedCreate(OWN), "worker");
          const base = [start];
          let head = start.id;
          let lastMove: string | null = null;
          for (const [index, ask] of way.entries()) {
            const record = asked(1 + index, OWN, ask, [head]);
            base.push(record);
            if (ask.kind === "card-move") head = lastMove = record.id;
          }
          const from = fold(base).cards.get(OWN)!.state;
          const wanted = movesOf(by)[which]!;
          if (wanted === "undo" && lastMove === null) return;
          const ask: Ask =
            wanted === "undo"
              ? {
                  kind: "board-undo",
                  body: { authority: by, relay: "take it back", target: lastMove },
                }
              : wanted;
          if (ask.kind === "card-claim" && from !== "todo") return;
          const alone = asked(20, OWN, ask, [head], by);
          const byHand = fold([...base, alone]).cards.get(OWN)!;
          if (outcomeOf(fold([...base, alone]), alone) !== "applied") return;
          for (const handAt of [20, 40]) {
            const hand = asked(handAt, OWN, ask, [head], by);
            const own = rule.map((r, index) => asked(30 + index, OWN, r, [head]));
            const late = rule.map((r, index) => asked(50 + index, OWN, r, [head, hand.id]));
            const f = fold([...base, hand, ...own, ...late]);
            const { state, before, closeReason, deferCondition, waitingFor } = f.cards.get(OWN)!;
            expect({ state, before, closeReason, deferCondition, waitingFor }).toEqual({
              state: byHand.state,
              before: byHand.before,
              closeReason: byHand.closeReason,
              deferCondition: byHand.deferCondition,
              waitingFor: byHand.waitingFor,
            });
            expect(late.map((record) => outcomeOf(f, record))).toEqual(late.map(() => "refused"));
            const ruled = own.filter(
              (record) => record.kind !== "card-note" && outcomeOf(f, record) === "applied",
            );
            reached.add(`${ask.kind} from ${from}`);
            if (ruled.length > 0) reached.add(`${ask.kind} after a move of the rule`);
          }
        },
      ),
      RUNS,
    );
    expect(
      reached.short([
        "card-move from doing",
        "card-move from todo",
        "card-close from doing",
        "card-defer from todo",
        "card-claim from todo",
        "board-undo from todo",
        "card-move after a move of the rule",
        "card-close after a move of the rule",
        "card-defer after a move of the rule",
        "card-claim after a move of the rule",
        "board-undo after a move of the rule",
      ]),
    ).toEqual([]);
  });

  test("the board is the same in every order its records are read in, also read twice", async () => {
    const reached = new Reached();
    await fc.assert(
      fc.property(
        steps
          .map((history) => recordsOf(history).records)
          .chain((records) =>
            fc.tuple(
              fc.constant(records),
              fc.shuffledSubarray(records, { minLength: records.length }),
              fc.subarray(records),
            ),
          ),
        ([records, shuffled, twice]) => {
          expect(fold([...shuffled, ...twice])).toEqual(fold(records));
          const moved = shuffled.some((record, index) => record !== records[index]);
          if (moved) reached.add("another order");
          if (twice.length > 0) reached.add("read twice");
        },
      ),
      RUNS,
    );
    expect(reached.short(["another order", "read twice"], 100)).toEqual([]);
  });
});
