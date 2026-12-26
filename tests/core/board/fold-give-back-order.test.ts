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
    /** The edits: an undo of one names no lifecycle, an undo of that undo does. */
    const edits = new Set<string>();
    const heads = new Map([
      [OWN, [records[0]!.id]],
      [FOREIGN, [records[1]!.id]],
    ]);
    const undoable = new Map<string, StoreRecord[]>([
      [OWN, []],
      [FOREIGN, []],
    ]);
    for (const [index, step] of history.entries()) {
      const known = heads.get(step.card)!;
      const undone = undoable.get(step.card)!.at(-1 - step.behind);
      const target = undone?.id;
      if (step.ask === "undo" && target === undefined) continue;
      const ask: Ask =
        step.ask === "undo"
          ? { kind: "board-undo", body: { authority: step.by, relay: "take it back", target } }
          : step.ask;
      const seen = known[Math.max(0, known.length - 1 - step.behind)]!;
      const ofEdit = step.ask === "undo" && edits.has(undone!.id);
      const record = asked(index + 1, step.card, ask, [seen], step.by, ofEdit);
      if (ask.kind === "card-edit") edits.add(record.id);
      records.push(record);
      cardOf.set(record.id, step.card);
      if (MOVES.has(ask.kind) || (ask.kind === "board-undo" && !ofEdit)) known.push(record.id);
      undoable.get(step.card)!.push(record);
    }
    return { records, cardOf };
  }

  /** What a writer names as read: of the applied records those that no later one names. */
  const headsOf = (applied: ReadonlyArray<StoreRecord>): string[] => {
    const kinds = new Set([...MOVES, "card-create", "board-undo"]);
    const seenIn = (r: StoreRecord) => (r.body["seen"] as { lifecycle?: string[] })?.lifecycle;
    const moves = applied.filter(
      (r) => kinds.has(r.kind) && (r.kind !== "board-undo" || seenIn(r) !== undefined),
    );
    const read = moves.map((r) => seenIn(r) ?? []);
    return moves
      .filter((record, index) => !read.slice(index + 1).some((seen) => seen.includes(record.id)))
      .map((record) => record.id);
  };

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
    /** The rule's applied notes: what one gives a reason for falls with it. */
    readonly #notes = new Set<string>();
    readonly #targets = new Map<string, string>();
    readonly #stateAfter: Map<string, string>;

    /** An account of the card the record `create` opened in `state`. */
    constructor(create: string, state: string) {
      this.#stateAfter = new Map([[create, state]]);
    }

    /** A refused record: its writer read the card as it stood. */
    refused(record: StoreRecord, state: string): void {
      this.#stateAfter.set(record.id, state);
    }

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
      const [head] = (body["seen"] as { lifecycle?: string[] }).lifecycle ?? [];
      const saw = this.#stateAfter.get(head ?? "") ?? from;
      const ofNote = target !== null && this.#notes.has(this.#root(target));
      const moved =
        (to !== from && !ofNote) ||
        MOVES.has(kind) ||
        (target !== null && this.#movers.has(target)) ||
        (kind === "card-claim" && saw === "todo");
      if (moved) this.#movers.add(id);
      if (MOVES.has(kind) || kind === "board-undo") this.#stateAfter.set(id, to);
      if (body["rule"] !== undefined) {
        this.note = kind === "card-note" ? { id, voided: false } : null;
        if (this.note !== null) this.#notes.add(id);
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
        const opened = fold(records.slice(0, 1)).cards.get(OWN)!.state;
        const account = new Account(records[0]!.id, opened);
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
          if (card === OWN && !applied) account.refused(record, to);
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
          const moves = rule.map((r, index) => asked(30 + index, OWN, r, [head]));
          const unopposed = fold([...base, ...moves]);
          const ruled = moves.some(
            (record) => MOVES.has(record.kind) && outcomeOf(unopposed, record) === "applied",
          );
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
            const ownMoves = own.filter((record) => MOVES.has(record.kind));
            expect(ownMoves.map((record) => outcomeOf(f, record))).toEqual(
              ownMoves.map(() => "refused"),
            );
            reached.add(`${ask.kind} from ${from}`);
            if (ruled && handAt === 40) reached.add(`${ask.kind} after a move of the rule`);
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

  /** An agent's close without a relay proposes that the card is done. */
  const PROPOSAL: Ask = { kind: "card-close", body: { authority: "agent", reason: "done" } };
  /**
   * What a hand may ask beside the rule: its moves and what changes only claims
   * and proposals, an answer to a proposal and the undo of a note included.
   */
  const besideAsks = (by: "human" | "agent"): ReadonlyArray<Ask | "ack" | "undo"> => [
    ...handAsks(by),
    "ack",
    PROPOSAL,
  ];
  /** What the rule writes in one run, each move with its note. */
  const RULE_RUNS: ReadonlyArray<ReadonlyArray<Ask>> = [
    [RULE_DONE],
    [RULE_NOTE, RULE_TO_TODO],
    [RULE_TO_DOING],
    [RULE_NOTE, RULE_TO_TODO, RULE_DONE],
    [RULE_TO_DOING, RULE_DONE],
  ];
  type Later = { readonly ask: Ask | "undo"; readonly by: "human" | "agent" | "rule" };
  const laterOf = (by: "human" | "agent"): fc.Arbitrary<Later> =>
    fc.record({ by: fc.constant(by), ask: fc.constantFrom(...handAsks(by)) });
  const later: fc.Arbitrary<Later> = fc.oneof(
    laterOf("human"),
    laterOf("agent"),
    fc.record({ by: fc.constant("rule" as const), ask: fc.constantFrom(...RULE_ASKS) }),
  );

  /** What a fold shows, without its times and with its history in the order of the ids. */
  const shown = (f: BoardFold): unknown =>
    JSON.parse(
      JSON.stringify(
        {
          cards: [...f.cards.values()],
          proposals: f.proposals,
          conflicts: f.conflicts,
          history: [...f.history.values()]
            .flat()
            .toSorted((a, b) => (a.record < b.record ? -1 : 1)),
        },
        (key, value: unknown) => (key === "atMs" || key === "updatedMs" ? undefined : value),
      ),
    );

  /** Four parts, each with histories of its own: one test of them all takes seconds on a busy machine. */
  const PARTS = [1, 2, 3, 4] as const;
  const PART_RUNS = 500;
  const besideReached = new Reached();
  const partsDone: number[] = [];

  test.each(PARTS)(
    "beside a move of the rule the order changes nothing: not the card, its claims and proposals, nor what is written later, part %i",
    async (part) => {
      await fc.assert(
        fc.property(
          fc.constantFrom(...WAYS),
          fc.boolean(),
          fc.boolean(),
          fc.constantFrom<"human" | "agent">("human", "agent"),
          fc.nat(besideAsks("human").length - 1),
          fc.constantFrom(...RULE_RUNS),
          fc.array(later, { maxLength: 4 }),
          fc.boolean(),
          (way, claimed, proposed, by, which, rule, then, isRead) => {
            const base = [at(0, "card-create", observedCreate(OWN), "worker")];
            let head = base[0]!.id;
            for (const [index, ask] of way.entries()) {
              const record = asked(1 + index, OWN, ask, [head]);
              base.push(record);
              if (ask.kind === "card-move") head = record.id;
            }
            const from = fold(base).cards.get(OWN)!.state;
            const before = by === "agent" ? "other-agent" : "agent";
            if (claimed && from === "doing") {
              const ask: Ask = { kind: "card-claim", body: { authority: "agent" } };
              base.push(asked(10, OWN, ask, [head], before));
            }
            if (proposed) base.push(asked(11, OWN, PROPOSAL, [head], before));
            const wanted = besideAsks(by)[which]!;
            const note = base.findLast((record) => record.kind === "card-note");
            if (wanted === "ack" && !proposed) return;
            if (wanted === "undo" && note === undefined) return;
            const relayed: RecordBody = { authority: by, relay: "not yet" };
            const special: Readonly<Record<"ack" | "undo", Ask>> = {
              ack: { kind: "card-ack", body: { ...relayed, proposal: base.at(-1)!.id } },
              undo: { kind: "board-undo", body: { ...relayed, target: note?.id } },
            };
            const ask = typeof wanted === "string" ? special[wanted] : wanted;
            const own = rule.map((r, index) => asked(30 + index, OWN, r, [head]));
            const unopposed = fold([...base, ...own]);
            const move = own.findLast(
              (r) => r.kind !== "card-note" && outcomeOf(unopposed, r) === "applied",
            );
            // Another agent that has read the move of the rule claims the card.
            if (isRead && move !== undefined) {
              const claim: Ask = { kind: "card-claim", body: { authority: "agent" } };
              own.push(asked(35, OWN, claim, [move.id], "reader"));
              besideReached.add(`${ask.kind} beside a move another hand read`);
            }
            const { id } = asked(60, OWN, ask, [head], by);
            const laterIds = then.map((_, index) => asked(70 + index, OWN, RULE_NOTE, [head]).id);
            const orders = [20, 40].map((time) => {
              const records = [...base, { ...asked(time, OWN, ask, [head], by), id }, ...own];
              let f = fold(records);
              const states = [shown(f)];
              for (const [index, step] of then.entries()) {
                const inOrder = f.history.get(OWN)!.map((entry) => entry.record);
                const applied = records
                  .filter((record) => outcomeOf(f, record) === "applied")
                  .toSorted((a, b) => inOrder.indexOf(a.id) - inOrder.indexOf(b.id));
                const target = applied.findLast((record) => record.kind !== "card-create")?.id;
                if (step.ask === "undo" && target === undefined) continue;
                const next: Ask =
                  step.ask === "undo"
                    ? {
                        kind: "board-undo",
                        body: { authority: step.by, relay: "take it back", target },
                      }
                    : step.ask;
                const heads = headsOf(applied);
                const ofEdit =
                  step.ask === "undo" &&
                  records.some((r) => r.id === target && r.kind === "card-edit");
                records.push({
                  ...asked(70 + index, OWN, next, heads, step.by, ofEdit),
                  id: laterIds[index]!,
                });
                f = fold(records);
                states.push(shown(f));
                if (outcomeOf(f, records.at(-1)!) === "applied")
                  besideReached.add(`then ${next.kind}`);
              }
              return states;
            });
            expect(orders[1]).toEqual(orders[0]);
            const first = fold([...base, { ...asked(40, OWN, ask, [head], by), id }, ...own]);
            const ruled = own.some(
              (r) =>
                r.body["rule"] !== undefined &&
                r.kind !== "card-note" &&
                outcomeOf(first, r) === "applied",
            );
            besideReached.add(`${ask.kind} ${ruled ? "beside" : "over"} ${rule.at(-1)!.kind}`);
            if (claimed && from === "doing") besideReached.add("claimed before");
            if (proposed) besideReached.add("proposed before");
          },
        ),
        { numRuns: PART_RUNS, seed: RUNS.seed + part },
      );
      partsDone.push(part);
    },
  );

  test("the histories of the four parts reach every situation", () => {
    // Filled by the parts above: this says something only when each of them ran and passed.
    expect(partsDone).toEqual([...PARTS]);
    expect(
      besideReached.short([
        "card-claim beside card-close",
        "card-claim beside card-move",
        "card-release beside card-close",
        "card-move over card-close",
        "card-move over card-move",
        "card-close over card-close",
        "card-close beside card-close",
        "card-defer over card-close",
        "card-ack beside card-close",
        "card-note beside card-close",
        "card-edit beside card-close",
        "board-undo beside card-close",
        "card-claim beside a move another hand read",
        "card-defer beside a move another hand read",
        "claimed before",
        "proposed before",
        "then card-move",
        "then card-close",
        "then card-defer",
        "then card-claim",
        "then card-reopen",
        "then board-undo",
      ]),
    ).toEqual([]);
  });

  /** A record of a hand and a close by the rule of the same moment, the hand's first and second. */
  const besideClose = (
    base: ReadonlyArray<StoreRecord>,
    ask: Ask,
    seen: string,
  ): ReadonlyArray<{ hand: StoreRecord; records: ReadonlyArray<StoreRecord> }> =>
    [20, 40].map((time) => {
      const hand = asked(time, OWN, ask, [seen], "human");
      return { hand, records: [...base, hand, asked(30, OWN, RULE_DONE, [seen])] };
    });
  const created = at(0, "card-create", observedCreate(OWN), "worker");
  const by = { authority: "human" };

  const claimed: Ask = { kind: "card-claim", body: { authority: "agent" } };

  test.each([
    ["claim", { kind: "card-claim", body: by }, "doing"],
    ["deferral", { kind: "card-defer", body: { ...by, condition: "a release" } }, "deferred"],
  ] as ReadonlyArray<readonly [string, Ask, string]>)(
    "a %s whose writer had not read the close goes first, also behind a claim that had read it",
    (_name, ask, state) => {
      const note = asked(1, OWN, RULE_NOTE, [created.id]);
      const wait = asked(2, OWN, RULE_TO_TODO, [created.id]);
      const done = asked(30, OWN, RULE_DONE, [wait.id]);
      const reader = asked(35, OWN, claimed, [done.id], "reader");
      for (const time of [20, 40]) {
        const hand = asked(time, OWN, ask, [wait.id], "human");
        const card = fold([created, note, wait, done, reader, hand]).cards.get(OWN)!;
        expect([time, card.state, card.closeReason]).toEqual([time, state, null]);
      }
    },
  );

  test("a close refused for an open child stays refused when the card is claimed after the child was closed", () => {
    const child = ulidAt(T0 + 9);
    const body = createBody(child, { ...by, parent: OWN, seen: { parent: [created.id] } });
    const opened = at(1, "card-create", body);
    const done = asked(2, OWN, RULE_DONE, [created.id]);
    const close: Ask = { kind: "card-close", body: { ...by, reason: "done" } };
    const closed = asked(3, child, close, [opened.id]);
    const claim = asked(4, OWN, claimed, [created.id], "agent");
    const f = fold([created, opened, done, closed, claim]);
    const { state, claims } = f.cards.get(OWN)!;
    expect([state, claims.length, outcomeOf(f, done)]).toEqual(["doing", 1, "refused"]);
  });

  test("a refused move of the rule takes no later record of a hand along behind the last one", () => {
    const refused = asked(1, OWN, RULE_TO_TODO, [created.id]);
    const note = asked(2, OWN, RULE_NOTE, [created.id]);
    const wait: Ask = { kind: "card-move", body: { ...by, to: "waiting", waiting_for: "a word" } };
    const moved = asked(3, OWN, wait, [created.id], "human");
    const undo: Ask = { kind: "board-undo", body: { ...by, target: note.id } };
    const taken = asked(4, OWN, undo, [moved.id], "human");
    const close: Ask = { kind: "card-close", body: { ...by, reason: "done" } };
    const closed = asked(5, OWN, close, [taken.id], "human");
    // Its writer had read neither the undo nor the close after it.
    const last = asked(6, OWN, { kind: "card-move", body: { ...by, to: "todo" } }, [moved.id]);
    const f = fold([created, refused, note, moved, taken, closed, last]);
    expect(f.cards.get(OWN)!.state).toBe("todo");
    expect(outcomeOf(f, refused)).toBe("refused");
  });

  test("a note a person took back gives no reason to a move of the rule, whoever claims the card later", () => {
    const note = asked(1, OWN, RULE_NOTE, [created.id]);
    const undo: Ask = { kind: "board-undo", body: { ...by, target: note.id } };
    const taken = asked(2, OWN, undo, [created.id], "human");
    const wait = asked(3, OWN, RULE_TO_TODO, [created.id]);
    const claim = asked(4, OWN, claimed, [created.id], "agent");
    // Also one that names nothing, as an earlier version writes it.
    for (const seen of [{}, { lifecycle: [created.id] }]) {
      const f = fold([created, note, { ...taken, body: { ...taken.body, seen } }, wait, claim]);
      expect([f.cards.get(OWN)!.state, f.cards.get(OWN)!.notes]).toEqual(["doing", []]);
    }
  });

  test("a card a person moves at the moment the rule closes it keeps its claim", () => {
    const claim = asked(
      1,
      OWN,
      { kind: "card-claim", body: { authority: "agent" } },
      [created.id],
      "agent",
    );
    const move: Ask = { kind: "card-move", body: { ...by, to: "waiting", waiting_for: "a word" } };
    for (const { records } of besideClose([created, claim], move, created.id)) {
      const { state, claims } = fold(records).cards.get(OWN)!;
      expect({ state, claims: claims.map((held) => held.record) }).toEqual({
        state: "waiting",
        claims: [claim.id],
      });
    }
  });

  test("a card claimed at the moment the rule closes it can be moved and closed afterwards", () => {
    const note = asked(1, OWN, RULE_NOTE, [created.id]);
    const wait = asked(2, OWN, RULE_TO_TODO, [created.id]);
    const claim: Ask = { kind: "card-claim", body: by };
    const next: ReadonlyArray<readonly [Ask, string]> = [
      [{ kind: "card-move", body: { ...by, to: "waiting", waiting_for: "a word" } }, "waiting"],
      [{ kind: "card-close", body: { ...by, reason: "done" } }, "done"],
    ];
    for (const { records } of besideClose([created, note, wait], claim, wait.id)) {
      const f = fold(records);
      const applied = records.filter((record) => outcomeOf(f, record) === "applied");
      for (const [ask, state] of next) {
        const later = asked(50, OWN, ask, headsOf(applied), "human");
        const after = fold([...records, later]);
        expect(outcomeOf(after, later)).toBe("applied");
        expect<string>(after.cards.get(OWN)!.state).toBe(state);
      }
    }
  });

  test.each([
    ["deferral", { kind: "card-defer", body: { ...by, condition: "after the release" } }],
    ["cancellation", { kind: "card-close", body: { ...by, reason: "cancelled" } }],
  ] as ReadonlyArray<readonly [string, Ask]>)(
    "a person's %s from the moment the rule closed the card can be undone",
    (_name, ask) => {
      for (const { hand, records } of besideClose([created], ask, created.id)) {
        const undo: Ask = { kind: "board-undo", body: { ...by, target: hand.id } };
        const taken = asked(50, OWN, undo, [hand.id], "human");
        const after = fold([...records, taken]);
        expect(outcomeOf(after, taken)).toBe("applied");
        expect(after.cards.get(OWN)!.state).toBe("doing");
      }
    },
  );

  test("a claim of a card read in Doing leaves the card with the rule, whichever comes first", () => {
    const claim: Ask = { kind: "card-claim", body: { authority: "agent" } };
    const wait = asked(31, OWN, RULE_TO_TODO, [created.id]);
    // Another agent that has read the move of the rule holds it in its place.
    const release: Ask = { kind: "card-release", body: { authority: "agent" } };
    const read = asked(35, OWN, release, [wait.id], "other-agent");
    for (const [time, between] of [
      [20, []],
      [20, [read]],
      [40, []],
      [40, [read]],
    ] as const) {
      const records = [
        created,
        asked(time, OWN, claim, [created.id], "agent"),
        asked(30, OWN, RULE_NOTE, [created.id]),
        wait,
        ...between,
      ];
      const { state, claims } = fold(records).cards.get(OWN)!;
      expect({ state, claims: claims.length }).toEqual({ state: "todo", claims: 1 });
      const done = asked(50, OWN, RULE_DONE, [wait.id]);
      expect(outcomeOf(fold([...records, done]), done)).toBe("applied");
    }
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
