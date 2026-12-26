/**
 * Heads and conflicts of concurrent transitions (task-board WP1, task
 * 1.5; design D3.5; spec board-cards "Concurrent contradictory
 * transitions are shown").
 *
 * Each case folds two records that two processes of this device wrote
 * from the same heads, in both fold orders: the fold order comes from the
 * records' clocks, so each case is built twice with the clocks swapped.
 */
import { describe, expect, test } from "bun:test";

import { FIELD_GROUPS, groupHeads, groupOfRecord } from "../../../src/core/board/heads.ts";
import { foldBoard, type BoardFold } from "../../../src/core/board/fold.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import {
  asked,
  observedCreate,
  RULE,
  RULE_DONE,
  RULE_NOTE,
  RULE_TO_DOING,
  RULE_TO_TODO,
  type Ask,
} from "./fixtures/observed-rule.ts";
import { at, createBody, idsOf, placed, T0, ulidAt } from "./fixtures/records.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

const fold = (...records: StoreRecord[]): BoardFold => foldBoard(placed(records), BOARD_FOLD);
const card = ulidAt(T0 + 500);
const create = at(0, "card-create", createBody(card));
const fromCreate = { lifecycle: idsOf(create) };

/** Both fold orders of two records written from the same heads: [first minute, second minute]. */
const ORDERS = [
  [1, 2],
  [2, 1],
] as const;

function lifecycleConflicts(f: BoardFold): string[][] {
  return f.cards
    .get(card)!
    .conflicts.filter((c) => c.kind === "heads" && c.group === "lifecycle")
    .map((c) => [...c.heads]);
}

describe("field groups", () => {
  test("the seven groups of design D3.5", () => {
    expect([...FIELD_GROUPS]).toEqual([
      "lifecycle",
      "title",
      "due",
      "waiting",
      "topic",
      "parent",
      "project",
    ]);
  });

  test("each kind's group; additive records belong to none", () => {
    expect(groupOfRecord("card-move", { to: "doing" })).toEqual(["lifecycle"]);
    expect(groupOfRecord("card-close", { reason: "done" })).toEqual(["lifecycle"]);
    expect(groupOfRecord("card-edit", { title: "x", due: "2026-12-01" })).toEqual(["title", "due"]);
    expect(groupOfRecord("card-edit", { waiting_on: "user" })).toEqual(["waiting"]);
    for (const kind of [
      "card-claim",
      "card-release",
      "card-note",
      "card-evidence",
      "card-ack",
      "card-proposal",
    ]) {
      expect(groupOfRecord(kind, {})).toEqual([]);
    }
  });

  test("groupHeads keeps the records no later record of the group names in seen", () => {
    const a = at(1, "card-move", { authority: "agent", card, to: "doing", seen: fromCreate });
    const b = at(2, "card-close", {
      authority: "human",
      card,
      reason: "cancelled",
      seen: fromCreate,
    });
    const c = at(3, "card-reopen", { authority: "human", card, seen: { lifecycle: idsOf(a, b) } });
    expect(groupHeads([create, a, b], "lifecycle")).toEqual([a.id, b.id]);
    expect(groupHeads([create, a, b, c], "lifecycle")).toEqual([c.id]);
    expect(groupHeads([create, a, b, c], "title")).toEqual([]);
  });
});

describe("concurrent transitions", () => {
  test("done by A and cancelled by B from the same heads: both applied, a conflict naming both", () => {
    for (const [doneAt, cancelAt] of ORDERS) {
      const done = at(
        doneAt,
        "card-close",
        {
          authority: "agent",
          card,
          reason: "done",
          evidence: "renewed online",
          seen: fromCreate,
        },
        "agent-a",
      );
      const cancel = at(
        cancelAt,
        "card-close",
        {
          authority: "agent",
          card,
          reason: "cancelled",
          relay: "forget the renewal",
          seen: fromCreate,
        },
        "agent-b",
      );
      const f = fold(create, done, cancel);
      const later = doneAt > cancelAt ? done : cancel;
      const earlier = later === done ? cancel : done;
      expect(f.cards.get(card)!.state).toBe(later === done ? "done" : "cancelled");
      expect(f.history.get(card)!.map((e) => e.outcome)).toEqual(["applied", "applied", "applied"]);
      expect(lifecycleConflicts(f)).toEqual([[earlier.id, later.id]]);
      expect(f.conflicts.map((c) => [c.card, c.kind, c.group, [...c.heads]])).toEqual([
        [card, "heads", "lifecycle", [earlier.id, later.id]],
      ]);
    }
  });

  test("a later local change does not resolve a conflict it never saw", () => {
    // A moves to Doing then to Waiting without reading again; B cancels from the start.
    for (const cancelAt of [0.5, 3]) {
      const toDoing = at(
        1,
        "card-move",
        { authority: "agent", card, to: "doing", seen: fromCreate },
        "agent-a",
      );
      const toWaiting = at(
        2,
        "card-move",
        {
          authority: "agent",
          card,
          to: "waiting",
          waiting_for: "the insurer's reply",
          seen: { lifecycle: idsOf(toDoing) },
        },
        "agent-a",
      );
      const cancel = at(
        cancelAt,
        "card-close",
        {
          authority: "human",
          card,
          reason: "cancelled",
          seen: fromCreate,
        },
        "cli",
      );
      const f = fold(create, toDoing, toWaiting, cancel);
      const pair = cancelAt < 1 ? [cancel.id, toWaiting.id] : [toWaiting.id, cancel.id];
      expect(lifecycleConflicts(f)).toEqual([pair]);
      expect(f.history.get(card)!.every((e) => e.outcome === "applied")).toBe(true);
    }
  });

  test("a retitle by A and a due change by B from the same state: both applied, no conflict", () => {
    for (const [titleAt, dueAt] of ORDERS) {
      const title = at(
        titleAt,
        "card-edit",
        { authority: "human", card, title: "Renew both policies", seen: {} },
        "cli",
      );
      const due = at(
        dueAt,
        "card-edit",
        { authority: "human", card, due: "2026-12-01", seen: {} },
        "cli-2",
      );
      const f = fold(create, title, due);
      const shown = f.cards.get(card)!;
      expect([shown.title, shown.due]).toEqual(["Renew both policies", "2026-12-01"]);
      expect(shown.conflicts).toEqual([]);
      expect(f.conflicts).toEqual([]);
    }
  });

  test("the same outcome on both is no conflict", () => {
    for (const [aAt, bAt] of ORDERS) {
      const a = at(
        aAt,
        "card-move",
        { authority: "agent", card, to: "doing", seen: fromCreate },
        "agent-a",
      );
      const b = at(
        bAt,
        "card-move",
        { authority: "agent", card, to: "doing", seen: fromCreate },
        "agent-b",
      );
      const f = fold(create, a, b);
      expect(f.cards.get(card)!.state).toBe("doing");
      expect(f.conflicts).toEqual([]);
    }
  });

  test("a later record whose seen holds both heads clears the conflict and keeps every record", () => {
    for (const [doneAt, cancelAt] of ORDERS) {
      const done = at(
        doneAt,
        "card-close",
        { authority: "human", card, reason: "done", seen: fromCreate },
        "cli",
      );
      const cancel = at(
        cancelAt,
        "card-close",
        { authority: "human", card, reason: "cancelled", seen: fromCreate },
        "cli-2",
      );
      const reopen = at(
        3,
        "card-reopen",
        { authority: "human", card, seen: { lifecycle: idsOf(done, cancel) } },
        "cli",
      );
      const f = fold(create, done, cancel, reopen);
      expect(f.cards.get(card)!.state).toBe("todo");
      expect(f.cards.get(card)!.conflicts).toEqual([]);
      expect(f.conflicts).toEqual([]);
      expect(f.history.get(card)!.map((e) => [e.record, e.outcome])).toEqual([
        [create.id, "applied"],
        [(doneAt < cancelAt ? done : cancel).id, "applied"],
        [(doneAt < cancelAt ? cancel : done).id, "applied"],
        [reopen.id, "applied"],
      ]);
    }
  });

  test("a cancel judged from the heads before a close is permitted; from the heads after it, refused", () => {
    const done = at(
      1,
      "card-close",
      { authority: "human", card, reason: "done", seen: fromCreate },
      "cli",
    );
    const before = at(
      2,
      "card-close",
      {
        authority: "agent",
        card,
        reason: "cancelled",
        relay: "cancel it",
        seen: fromCreate,
      },
      "agent-b",
    );
    const after = at(
      2,
      "card-close",
      {
        authority: "agent",
        card,
        reason: "cancelled",
        relay: "cancel it",
        seen: { lifecycle: idsOf(done) },
      },
      "agent-b",
    );
    expect(fold(create, done, before).history.get(card)![2]!.outcome).toBe("applied");
    const refused = fold(create, done, after);
    expect(refused.history.get(card)![2]!.outcome).toBe("refused");
    expect(refused.cards.get(card)!.state).toBe("done");
  });
});

/**
 * An undo names the lifecycle its writer read, whatever it takes back. Only
 * one that changed the lifecycle is a change of it beside another record.
 */
describe("an undo beside a change of the lifecycle", () => {
  const human = { authority: "human" } as const;
  const undoOf = (minute: number, target: StoreRecord, seen: StoreRecord[]): StoreRecord =>
    asked(
      minute,
      card,
      { kind: "board-undo", body: { ...human, target: target.id } },
      idsOf(...seen),
      "cli",
      target.kind === "card-edit",
    );
  const claimBy = (minute: number, seen: StoreRecord): StoreRecord =>
    asked(minute, card, { kind: "card-claim", body: { authority: "agent" } }, [seen.id], "agent-a");
  const cancel = (minute: number, seen: StoreRecord): StoreRecord =>
    asked(minute, card, { kind: "card-close", body: { ...human, reason: "cancelled" } }, [seen.id]);

  const own = at(0, "card-create", observedCreate(card), "worker");
  const claim = claimBy(1, own);
  const proposal = asked(
    1,
    card,
    { kind: "card-close", body: { authority: "agent", reason: "done" } },
    [own.id],
  );
  /** What changes no lifecycle on a card in Doing: the records up to the one that is taken back. */
  const ADDITIVE: ReadonlyArray<readonly [string, ReadonlyArray<StoreRecord>]> = [
    [
      "a note",
      [asked(1, card, { kind: "card-note", body: { ...human, progress: "x" } }, [own.id])],
    ],
    ["a claim of a card in Doing", [claim]],
    [
      "a release",
      [
        claim,
        asked(2, card, { kind: "card-release", body: { authority: "agent" } }, [own.id], "agent-a"),
      ],
    ],
    [
      "an answer to a proposal",
      [
        proposal,
        asked(2, card, { kind: "card-ack", body: { ...human, proposal: proposal.id } }, [own.id]),
      ],
    ],
    [
      "a new title",
      [asked(1, card, { kind: "card-edit", body: { ...human, title: "y" } }, [own.id])],
    ],
  ];

  test.each(ADDITIVE)("taking back %s conflicts with no close or move", (_name, records) => {
    const target = records.at(-1)!;
    const first = undoOf(3, target, [own]);
    const others: ReadonlyArray<readonly [Ask, string]> = [
      [RULE_DONE, "done"],
      [{ kind: "card-move", body: { ...human, to: "todo" } }, "todo"],
    ];
    for (const [ask, state] of others) {
      for (const [undoAt, otherAt] of [
        [5, 6],
        [6, 5],
      ] as const) {
        const other = asked(otherAt, card, ask, [own.id]);
        for (const chain of [
          [undoOf(undoAt, target, [own])],
          [first, undoOf(undoAt, first, [first])],
        ]) {
          const f = fold(own, ...records, ...chain, other);
          expect(chain.map((undo) => verdictOf(f, undo)?.[0])).toEqual(
            chain.map((undo) => (undo === chain.at(-1) ? "applied" : "undone")),
          );
          expect<string>(f.cards.get(card)!.state).toBe(state);
          expect(lifecycleConflicts(f)).toEqual([]);
        }
      }
    }
  });

  test("it settles no conflict itself, and a change that names it has read what it names", () => {
    const note = asked(1, card, { kind: "card-note", body: { ...human, progress: "x" } }, [own.id]);
    const wait = asked(2, card, { kind: "card-move", body: { ...human, to: "todo" } }, [own.id]);
    const gone = cancel(3, own);
    const undo = undoOf(4, note, [wait, gone]);
    expect(lifecycleConflicts(fold(own, note, wait, gone, undo))).toEqual([[wait.id, gone.id]]);
    const reopen = asked(5, card, { kind: "card-reopen", body: human }, [undo.id]);
    expect(lifecycleConflicts(fold(own, note, wait, gone, undo, reopen))).toEqual([]);
  });

  test("taking back a move, or a claim that moved the card, conflicts with a cancellation", () => {
    const move = asked(1, card, { kind: "card-move", body: { ...human, to: "doing" } }, [
      create.id,
    ]);
    for (const [target, read] of [
      [move, move],
      [claimBy(1, create), create],
    ] as const) {
      for (const [undoAt, cancelAt] of [
        [2, 3],
        [3, 2],
      ] as const) {
        const undo = undoOf(undoAt, target, [read]);
        const gone = cancel(cancelAt, read);
        const heads = undoAt < cancelAt ? [undo.id, gone.id] : [gone.id, undo.id];
        expect(lifecycleConflicts(fold(create, target, undo, gone))).toEqual([heads]);
      }
    }
  });
});

/** The outcome and reason of `record` in the history. */
function verdictOf(f: BoardFold, record: StoreRecord): [string, string | null] | null {
  for (const entries of f.history.values()) {
    const entry = entries.find((e) => e.record === record.id);
    if (entry !== undefined) return [entry.outcome, entry.reason];
  }
  return null;
}

/**
 * The rule for observed work is judged by the records applied so far, never
 * by the heads its writer had seen, so a move by another hand wins whenever
 * it arrives.
 */
describe("the rule for observed work", () => {
  const CARD = ulidAt(T0);
  const stateOf = (f: BoardFold): string | undefined => f.cards.get(CARD)?.state;

  const create = at(0, "card-create", observedCreate(CARD), "worker");
  const human = { authority: "human" } as const;

  test("the way of one card: Doing, To do with a note, Doing again, Done", () => {
    const note = asked(1, CARD, RULE_NOTE, [create.id]);
    const wait = asked(2, CARD, RULE_TO_TODO, [create.id]);
    const again = asked(3, CARD, RULE_TO_DOING, [wait.id]);
    const done = asked(4, CARD, RULE_DONE, [again.id]);
    const records = [create, note, wait, again, done];
    const f = fold(...records);
    expect(records.map((r) => verdictOf(f, r)?.[0])).toEqual(records.map(() => "applied"));
    expect(stateOf(fold(create, note, wait))).toBe("todo");
    expect(stateOf(f)).toBe("done");
    expect(f.cards.get(CARD)!.conflicts).toEqual([]);
  });

  test("a note serves one move to To do, and an undone note serves none", () => {
    const note = asked(1, CARD, RULE_NOTE, [create.id]);
    const wait = asked(2, CARD, RULE_TO_TODO, [create.id]);
    const again = asked(3, CARD, RULE_TO_DOING, [wait.id]);
    const second = asked(4, CARD, RULE_TO_TODO, [again.id]);
    expect(verdictOf(fold(create, note, wait, again, second), second)).toEqual([
      "refused",
      "needs-note",
    ]);
    const undo = asked(1.5, CARD, { kind: "board-undo", body: { ...human, target: note.id } }, []);
    expect(verdictOf(fold(create, note, undo, wait), wait)).toEqual(["refused", "needs-note"]);
  });

  test("an agent's note is not the note of the rule", () => {
    const note = asked(
      1,
      CARD,
      { kind: "card-note", body: { authority: "agent", progress: "x" } },
      [create.id],
    );
    const wait = asked(2, CARD, RULE_TO_TODO, [create.id]);
    expect(verdictOf(fold(create, note, wait), wait)).toEqual(["refused", "needs-note"]);
  });

  test("a card an agent captured is refused to the rule", () => {
    const foreign = at(
      0,
      "card-create",
      createBody(CARD, { origin: "request", relay: "please renew the house policy" }),
    );
    const done = asked(1, CARD, RULE_DONE, [foreign.id]);
    const f = fold(foreign, done);
    expect(verdictOf(f, done)).toEqual(["refused", "not-permitted"]);
    expect(stateOf(f)).toBe("todo");
  });

  test("a close without evidence is refused and proposes nothing", () => {
    const close = asked(1, CARD, { kind: "card-close", body: { ...RULE, reason: "done" } }, [
      create.id,
    ]);
    const f = fold(create, close);
    expect(verdictOf(f, close)).toEqual(["refused", "not-permitted"]);
    expect(f.proposals).toEqual([]);
  });

  test("a record that names old heads does not take the card out of Done", () => {
    const done = asked(1, CARD, RULE_DONE, [create.id]);
    const note = asked(2, CARD, RULE_NOTE, [done.id]);
    const back = asked(3, CARD, RULE_TO_TODO, [create.id]);
    const f = fold(create, done, note, back);
    expect(verdictOf(f, back)).toEqual(["refused", "not-permitted"]);
    expect(stateOf(f)).toBe("done");
  });

  test("a parent with an open child stays open, also when the record does not name the child", () => {
    const child = at(
      1,
      "card-create",
      createBody(ulidAt(T0 + 9), {
        authority: "human",
        parent: CARD,
        seen: { parent: [create.id] },
      }),
    );
    const blind = at(2, "card-close", {
      ...RULE_DONE.body,
      card: CARD,
      seen: { lifecycle: [create.id], parent: [] },
    });
    expect(verdictOf(fold(create, child, blind), blind)).toEqual(["refused", "open-children"]);
  });

  test("a create under a retry key joins the rule's own card, never another one", () => {
    const retry = "session-1:turn-3/create";
    const again = at(1, "card-create", observedCreate(ulidAt(T0 + 7), { retry }), "worker");
    const own = at(0, "card-create", observedCreate(CARD, { retry }), "worker");
    expect(verdictOf(fold(own, again), again)).toEqual(["applied", "alias"]);
    const foreign = at(0, "card-create", createBody(CARD, { retry }));
    const f = fold(foreign, again);
    expect(verdictOf(f, again)).toEqual(["refused", "not-permitted"]);
    expect(f.cards.get(CARD)!.evidence).toHaveLength(1);
  });

  /** A hand's change of the card's column, from Doing after the create. */
  const HANDS: ReadonlyArray<readonly [string, Ask, string]> = [
    ["a person's move", { kind: "card-move", body: { ...human, to: "todo" } }, "todo"],
    [
      "a person's move into the column it is in",
      { kind: "card-move", body: { ...human, to: "doing" } },
      "doing",
    ],
    ["an agent's move", { kind: "card-move", body: { authority: "agent", to: "todo" } }, "todo"],
    [
      "a cancellation",
      { kind: "card-close", body: { ...human, reason: "cancelled" } },
      "cancelled",
    ],
    [
      "an agent's close",
      { kind: "card-close", body: { authority: "agent", reason: "done", evidence: "it runs" } },
      "done",
    ],
    ["a deferral", { kind: "card-defer", body: { ...human, until: "2026-12-01" } }, "deferred"],
  ];

  test.each(HANDS)("after %s the rule changes nothing on the card", (_name, ask, state) => {
    const hand = asked(1, CARD, ask, [create.id], "cli");
    const later = [RULE_NOTE, RULE_TO_TODO, RULE_TO_DOING, RULE_DONE].map((own, i) =>
      asked(2 + i, CARD, own, [hand.id]),
    );
    const f = fold(create, hand, ...later);
    expect(verdictOf(f, hand)?.[0]).toBe("applied");
    expect(later.map((record) => verdictOf(f, record))).toEqual(
      later.map(() => ["refused", "other-hand"]),
    );
    expect(stateOf(f)).toBe(state);
  });

  test.each(HANDS)("%s wins over a close of the rule at the same moment", (_name, ask, state) => {
    for (const [handAt, ruleAt] of [
      [1, 2],
      [2, 1],
    ] as const) {
      const hand = asked(handAt, CARD, ask, [create.id], "cli");
      const done = asked(ruleAt, CARD, RULE_DONE, [create.id]);
      expect(stateOf(fold(create, hand, done))).toBe(state);
      const after = asked(3, CARD, RULE_NOTE, [hand.id, done.id]);
      expect(verdictOf(fold(create, hand, done, after), after)?.[1]).toBe("other-hand");
    }
  });

  test("a claim out of To do takes the card from the rule, also when the rule closes it meanwhile", () => {
    const note = asked(1, CARD, RULE_NOTE, [create.id]);
    const wait = asked(2, CARD, RULE_TO_TODO, [create.id]);
    for (const [handAt, ruleAt] of [
      [3, 4],
      [4, 3],
    ] as const) {
      const claim = asked(
        handAt,
        CARD,
        { kind: "card-claim", body: { authority: "agent" } },
        [wait.id],
        "agent-2",
      );
      const done = asked(ruleAt, CARD, RULE_DONE, [wait.id]);
      const f = fold(create, note, wait, claim, done);
      expect(stateOf(f)).toBe("doing");
      expect(f.cards.get(CARD)!.claims).toHaveLength(1);
    }
  });

  test("a claim of a card in Doing and a new title leave the card with the rule", () => {
    const claim = asked(1, CARD, { kind: "card-claim", body: { authority: "agent" } }, [create.id]);
    const title = asked(2, CARD, { kind: "card-edit", body: { ...human, title: "The port" } }, []);
    const done = asked(3, CARD, RULE_DONE, [create.id]);
    expect(stateOf(fold(create, claim, title, done))).toBe("done");
  });

  test("the person undoes Done: the card is theirs, also after the undo is undone", () => {
    const done = asked(1, CARD, RULE_DONE, [create.id]);
    const undo = asked(2, CARD, { kind: "board-undo", body: { ...human, target: done.id } }, [
      done.id,
    ]);
    const again = asked(3, CARD, RULE_DONE, [undo.id]);
    const f = fold(create, done, undo, again);
    expect(stateOf(f)).toBe("doing");
    expect(verdictOf(f, again)).toEqual(["refused", "other-hand"]);
    const redo = asked(4, CARD, { kind: "board-undo", body: { ...human, target: undo.id } }, [
      undo.id,
    ]);
    const note = asked(5, CARD, RULE_NOTE, [redo.id]);
    const g = fold(create, done, undo, redo, note);
    expect(stateOf(g)).toBe("done");
    expect(verdictOf(g, note)).toEqual(["refused", "other-hand"]);
  });
});
