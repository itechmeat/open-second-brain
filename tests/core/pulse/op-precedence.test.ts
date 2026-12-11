/**
 * One change of an item per step, and a silent op never hides a spoken
 * one (change pulse-causal-scope; spec `pulse-trigger` "A change is made
 * at the scope of its cause").
 *
 * Two records of one item that land between two rebuilds (a sync, or a
 * write and the renumber the board owes after it) make one change of the
 * item. Every pair of a silent op (a renumber, the owner's move, the
 * owner's close, withdrawal, reopen and answer from a terminal, the
 * owner's mark of a notice seen) with a spoken one (an agent's edit,
 * reopen, relayed answer, close and withdrawal) is put on one item of
 * the board in one step, and the change of the rebuild after it is read:
 * the spoken record wins, its op, its id, its text and its spoken text,
 * with the token the item holds now and the token it held before; the one
 * exception is an item the step ended, which is told by its end, since no
 * ask stands on an item that is over. A first sight of an item is told
 * by its own words, never by a move of it that the owner made.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { pulseSentence } from "../../../src/core/pulse/sentences.ts";
import type { PulseChanges, PulseItemChange } from "../../../src/core/pulse/types.ts";
import type { StoreRecord } from "../../../src/core/store/envelope.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import {
  AFTER_AT,
  BASELINE_AT,
  NEXT_AT,
  burstBoard,
  itemsIn,
  moveRec,
  type BoardItem,
  type BurstBoard,
} from "./fixtures/burst-board.ts";
import { putRecords, type Machine } from "./fixtures/machines.ts";
import { raiseRec, ref, renumberRec, transitionRec } from "./fixtures/records.ts";

const DEVICE = "dev-a";
const stores: TestStore[] = [];
afterEach(() => {
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

/** The changes of the rebuild after `records` land on the board together, in one step. */
function oneStep(records: (b: BurstBoard) => ReadonlyArray<StoreRecord>) {
  const board = burstBoard();
  const store = makeTestStore("o2b-precedence-");
  stores.push(store);
  const m: Machine = { root: store.root, device: DEVICE };
  const handle = openStore({ root: store.root, device: DEVICE });
  const config = join(dirname(store.root), "config.yaml");
  writeFileSync(config, "agent_name: owner-agent\n");
  const refresh = (now: number): PulseChanges =>
    refreshPulse(handle, { now: () => now, configPath: config }).changes;
  putRecords(m, board.records);
  refresh(BASELINE_AT);
  const made = records(board);
  putRecords(m, made);
  return { board, made, changes: refresh(AFTER_AT) };
}

/** An open question of `alpha` held on its own number, and a closed one with its close. */
const openOf = (b: BurstBoard): BoardItem => itemsIn(b, "alpha", "open")[0]!;
const doneOf = (b: BurstBoard): BoardItem => itemsIn(b, "alpha", "done")[0]!;
/** The open question another machine raised on a number `alpha` held: a renumber is owed. */
const displacedOpen = (b: BurstBoard): BoardItem => itemsIn(b, "alpha", "open", true)[0]!;
const displacedDone = (b: BurstBoard): BoardItem => itemsIn(b, "alpha", "done", true)[0]!;

const FIRST = NEXT_AT;
const SECOND = NEXT_AT + 1000;

/** The owner's verbs from a terminal: the product's fixed sentence, so silent. */
const owner = {
  close: (item: string, at: number) =>
    transitionRec({
      at,
      item,
      op: "closed",
      authority: "human",
      agent: "owner",
      text: pulseSentence("item.closed_by_owner_terminal"),
      fixed: true,
    }),
  withdraw: (item: string, at: number) =>
    transitionRec({
      at,
      item,
      op: "withdrawn",
      authority: "human",
      agent: "owner",
      text: pulseSentence("item.withdrawn_by_owner_terminal"),
      fixed: true,
    }),
  reopen: (item: BoardItem, at: number) =>
    transitionRec({
      at,
      item: item.id,
      op: "reopened",
      authority: "human",
      agent: "owner",
      closes: item.closeRef!,
      text: pulseSentence("item.reopened_by_owner_terminal"),
      fixed: true,
    }),
  answer: (item: string, at: number) =>
    transitionRec({
      at,
      item,
      op: "answered",
      authority: "human",
      agent: "owner",
      answer: "The second one.",
      text: pulseSentence("item.answered_by_owner_terminal"),
      fixed: true,
    }),
  seen: (item: string, at: number) =>
    transitionRec({
      at,
      item,
      op: "closed",
      authority: "human",
      agent: "owner",
      text: pulseSentence("item.seen_by_owner"),
      fixed: true,
      via: "seen",
    }),
};

/** An agent's own words: spoken as written. */
const agent = {
  edit: (item: string, at: number) =>
    transitionRec({
      at,
      item,
      op: "edited",
      fields: { summary: "I need your approval to continue." },
      text: "I need your approval to continue.",
    }),
  reopen: (item: BoardItem, at: number) =>
    transitionRec({
      at,
      item: item.id,
      op: "reopened",
      closes: item.closeRef!,
      text: "Reopened: the index broke again.",
    }),
  answer: (item: string, at: number) =>
    transitionRec({
      at,
      item,
      op: "answered",
      answer: "Use the first option.",
      text: "The owner said to use the first option.",
    }),
  // A close after the owner's answer names the answer it saw, as the handler writes it.
  // A close after a reopen names the round it closes.
  close: (item: string, at: number, sees: string | null = null, round = 1) =>
    transitionRec({ at, item, op: "closed", text: "Done: the index is rebuilt.", sees, round }),
  withdraw: (item: string, at: number, sees: string | null = null, round = 1) =>
    transitionRec({ at, item, op: "withdrawn", text: "Not needed any more.", sees, round }),
};

/** What the one change of `item` says: op, record, whether a voice says it, tokens. */
function told(changes: PulseChanges, item: string) {
  const mine = changes.changes.filter((c) => c.item === item);
  expect(mine).toHaveLength(1);
  const c = mine[0]! as PulseItemChange;
  return { op: c.op, id: c.id, spoken: c.spoken, token: c.token, previous: c.previous_token };
}

describe("each record alone: the silent ops are silent and the spoken ones spoken", () => {
  test.each([
    ["the owner's close", (b: BurstBoard) => owner.close(openOf(b).id, FIRST), "closed", false],
    [
      "the owner's withdrawal",
      (b: BurstBoard) => owner.withdraw(openOf(b).id, FIRST),
      "withdrawn",
      false,
    ],
    ["the owner's reopen", (b: BurstBoard) => owner.reopen(doneOf(b), FIRST), "reopened", false],
    ["the owner's answer", (b: BurstBoard) => owner.answer(openOf(b).id, FIRST), "answered", false],
    [
      "the owner's move",
      (b: BurstBoard) => moveRec(openOf(b).id, b.ids.beta, 41, FIRST),
      "moved",
      false,
    ],
    [
      "a renumber",
      (b: BurstBoard) => renumberRec({ at: FIRST, item: displacedOpen(b).id, n: 70 }),
      "renumbered",
      false,
    ],
    ["an agent's edit", (b: BurstBoard) => agent.edit(openOf(b).id, FIRST), "edited", true],
    ["an agent's reopen", (b: BurstBoard) => agent.reopen(doneOf(b), FIRST), "reopened", true],
    [
      "an agent's relayed answer",
      (b: BurstBoard) => agent.answer(openOf(b).id, FIRST),
      "answered",
      true,
    ],
    ["an agent's close", (b: BurstBoard) => agent.close(openOf(b).id, FIRST), "closed", true],
    [
      "an agent's withdrawal",
      (b: BurstBoard) => agent.withdraw(openOf(b).id, FIRST),
      "withdrawn",
      true,
    ],
  ] as const)("%s", (_label, record, op, spoken) => {
    const { made, changes } = oneStep((b) => [record(b)]);
    const item = made[0]!.body["item"] as string;
    const c = told(changes, item);
    expect(c.op).toBe(op);
    expect(c.spoken !== null).toBe(spoken);
  });

  test("the owner's mark of a notice seen is silent", () => {
    const { made, changes } = oneStep((b) => [
      owner.seen(itemsIn(b, "alpha", "open").find((i) => i.kind === "notice")!.id, FIRST),
    ]);
    const c = told(changes, made[0]!.body["item"] as string);
    expect([c.op, c.spoken]).toEqual(["closed", null]);
  });
});

/**
 * One pair of a step: the item it acts on, the silent record and the
 * spoken one (either order), the op and the record that must be told.
 */
interface Pair {
  readonly item: (b: BurstBoard) => BoardItem;
  readonly records: (b: BurstBoard, item: BoardItem) => ReadonlyArray<StoreRecord>;
  /** The op told, and the index in `records` of the record it carries. */
  readonly op: PulseItemChange["op"];
  readonly by: number;
  /** Whether a voice says the change. */
  readonly spoken: boolean;
  /** Whether the item's token changed in the step. */
  readonly renumbered?: boolean;
}

const PAIRS: Readonly<Record<string, Pair>> = {
  // A renumber with each spoken op: the spoken record, with the new token.
  "a renumber and an agent's edit": {
    item: displacedOpen,
    records: (_b, i) => [renumberRec({ at: FIRST, item: i.id, n: 70 }), agent.edit(i.id, SECOND)],
    op: "edited",
    by: 1,
    spoken: true,
    renumbered: true,
  },
  "an agent's edit and then a renumber": {
    item: displacedOpen,
    records: (_b, i) => [agent.edit(i.id, FIRST), renumberRec({ at: SECOND, item: i.id, n: 70 })],
    op: "edited",
    by: 0,
    spoken: true,
    renumbered: true,
  },
  "a renumber and an agent's relayed answer": {
    item: displacedOpen,
    records: (_b, i) => [renumberRec({ at: FIRST, item: i.id, n: 70 }), agent.answer(i.id, SECOND)],
    op: "answered",
    by: 1,
    spoken: true,
    renumbered: true,
  },
  "a renumber and an agent's reopen": {
    item: displacedDone,
    records: (_b, i) => [renumberRec({ at: FIRST, item: i.id, n: 71 }), agent.reopen(i, SECOND)],
    op: "reopened",
    by: 1,
    spoken: true,
    renumbered: true,
  },
  "a renumber and an agent's close": {
    item: displacedOpen,
    records: (_b, i) => [renumberRec({ at: FIRST, item: i.id, n: 70 }), agent.close(i.id, SECOND)],
    op: "closed",
    by: 1,
    spoken: true,
    renumbered: true,
  },
  "a renumber and an agent's withdrawal": {
    item: displacedOpen,
    records: (_b, i) => [
      renumberRec({ at: FIRST, item: i.id, n: 70 }),
      agent.withdraw(i.id, SECOND),
    ],
    op: "withdrawn",
    by: 1,
    spoken: true,
    renumbered: true,
  },
  // The owner's move with each spoken op.
  "the owner's move and an agent's edit": {
    item: openOf,
    records: (b, i) => [moveRec(i.id, b.ids.beta, 41, FIRST), agent.edit(i.id, SECOND)],
    op: "edited",
    by: 1,
    spoken: true,
    renumbered: true,
  },
  "the owner's move and an agent's relayed answer": {
    item: openOf,
    records: (b, i) => [moveRec(i.id, b.ids.beta, 41, FIRST), agent.answer(i.id, SECOND)],
    op: "answered",
    by: 1,
    spoken: true,
    renumbered: true,
  },
  "the owner's move and an agent's reopen": {
    item: doneOf,
    records: (b, i) => [moveRec(i.id, b.ids.beta, 41, FIRST), agent.reopen(i, SECOND)],
    op: "reopened",
    by: 1,
    spoken: true,
    renumbered: true,
  },
  "the owner's move and an agent's close": {
    item: openOf,
    records: (b, i) => [moveRec(i.id, b.ids.beta, 41, FIRST), agent.close(i.id, SECOND)],
    op: "closed",
    by: 1,
    spoken: true,
    renumbered: true,
  },
  "the owner's move and an agent's withdrawal": {
    item: openOf,
    records: (b, i) => [moveRec(i.id, b.ids.beta, 41, FIRST), agent.withdraw(i.id, SECOND)],
    op: "withdrawn",
    by: 1,
    spoken: true,
    renumbered: true,
  },
  // The owner's reopen with each spoken op an agent makes after it.
  "the owner's reopen and an agent's edit": {
    item: doneOf,
    records: (_b, i) => [owner.reopen(i, FIRST), agent.edit(i.id, SECOND)],
    op: "edited",
    by: 1,
    spoken: true,
  },
  "the owner's reopen and an agent's relayed answer": {
    item: doneOf,
    records: (_b, i) => [owner.reopen(i, FIRST), agent.answer(i.id, SECOND)],
    op: "answered",
    by: 1,
    spoken: true,
  },
  // Ended in the step: told by its end, whoever ended it.
  "the owner's reopen and an agent's close": {
    item: doneOf,
    records: (_b, i) => [owner.reopen(i, FIRST), agent.close(i.id, SECOND, null, 2)],
    op: "closed",
    by: 1,
    spoken: true,
  },
  "the owner's reopen and an agent's withdrawal": {
    item: doneOf,
    records: (_b, i) => [owner.reopen(i, FIRST), agent.withdraw(i.id, SECOND, null, 2)],
    op: "withdrawn",
    by: 1,
    spoken: true,
  },
  // The owner's answer with each spoken op.
  "the owner's answer and an agent's edit": {
    item: openOf,
    records: (_b, i) => [owner.answer(i.id, FIRST), agent.edit(i.id, SECOND)],
    op: "edited",
    by: 1,
    spoken: true,
  },
  "an agent's edit and then the owner's answer": {
    item: openOf,
    records: (_b, i) => [agent.edit(i.id, FIRST), owner.answer(i.id, SECOND)],
    op: "edited",
    by: 0,
    spoken: true,
  },
  "the owner's answer and an agent's relayed answer": {
    item: openOf,
    records: (_b, i) => [owner.answer(i.id, FIRST), agent.answer(i.id, SECOND)],
    op: "answered",
    by: 1,
    spoken: true,
  },
  "the owner's answer and an agent's close": {
    item: openOf,
    records: (_b, i) => {
      const answer = owner.answer(i.id, FIRST);
      return [answer, agent.close(i.id, SECOND, answer.id)];
    },
    op: "closed",
    by: 1,
    spoken: true,
  },
  "the owner's answer and an agent's withdrawal": {
    item: openOf,
    records: (_b, i) => {
      const answer = owner.answer(i.id, FIRST);
      return [answer, agent.withdraw(i.id, SECOND, answer.id)];
    },
    op: "withdrawn",
    by: 1,
    spoken: true,
  },
  // The owner's close or withdrawal with a spoken op: the item is over, told by its end.
  "an agent's edit and then the owner's close": {
    item: openOf,
    records: (_b, i) => [agent.edit(i.id, FIRST), owner.close(i.id, SECOND)],
    op: "closed",
    by: 1,
    spoken: false,
  },
  "an agent's relayed answer and then the owner's close": {
    item: openOf,
    records: (_b, i) => [agent.answer(i.id, FIRST), owner.close(i.id, SECOND)],
    op: "closed",
    by: 1,
    spoken: false,
  },
  "an agent's edit and then the owner's withdrawal": {
    item: openOf,
    records: (_b, i) => [agent.edit(i.id, FIRST), owner.withdraw(i.id, SECOND)],
    op: "withdrawn",
    by: 1,
    spoken: false,
  },
  "the owner's close and an agent's reopen": {
    item: openOf,
    records: (_b, i) => {
      const close = owner.close(i.id, FIRST);
      return [close, agent.reopen({ ...i, closeRef: close.body["ref"] as string }, SECOND)];
    },
    op: "reopened",
    by: 1,
    spoken: true,
  },
  "the owner's withdrawal and an agent's reopen": {
    item: openOf,
    records: (_b, i) => {
      const close = owner.withdraw(i.id, FIRST);
      return [close, agent.reopen({ ...i, closeRef: close.body["ref"] as string }, SECOND)];
    },
    op: "reopened",
    by: 1,
    spoken: true,
  },
  "an agent's edit of a notice and then the owner's mark of it seen": {
    item: (b) => itemsIn(b, "alpha", "open").find((i) => i.kind === "notice")!,
    records: (_b, i) => [agent.edit(i.id, FIRST), owner.seen(i.id, SECOND)],
    op: "closed",
    by: 1,
    spoken: false,
  },
  // Two silent ops: the order of the table.
  "a renumber and the owner's move": {
    item: displacedOpen,
    records: (b, i) => [
      renumberRec({ at: FIRST, item: i.id, n: 70 }),
      moveRec(i.id, b.ids.beta, 42, SECOND),
    ],
    op: "moved",
    by: 1,
    spoken: false,
    renumbered: true,
  },
  "the owner's reopen and a renumber": {
    item: displacedDone,
    records: (_b, i) => [owner.reopen(i, FIRST), renumberRec({ at: SECOND, item: i.id, n: 71 })],
    op: "reopened",
    by: 0,
    spoken: false,
    renumbered: true,
  },
};

describe("a silent op never hides a spoken one in the same step", () => {
  test.each(Object.entries(PAIRS))("%s", (_label, pair) => {
    let target: BoardItem | null = null;
    const { made, changes, board } = oneStep((b) => {
      target = pair.item(b);
      return pair.records(b, target);
    });
    const item = target!.id;
    const before = board.items.find((i) => i.id === item)!;
    const c = told(changes, item);
    expect(c.op).toBe(pair.op);
    expect(c.id).toBe(made[pair.by]!.id);
    expect(c.spoken !== null).toBe(pair.spoken);
    if (pair.spoken) {
      // The record's own words, as written.
      expect(c.spoken).toBe(made[pair.by]!.body["text"] as string);
    }
    // The token the item holds now, and the one it held before the step.
    if (pair.renumbered === true) {
      expect(c.previous).not.toBeNull();
      expect(c.token).not.toBe(c.previous);
    } else {
      expect(c.previous).toBeNull();
    }
    expect(before).toBeDefined();
  });
});

describe("an item ended again in the step it was reopened is told by its end", () => {
  test("open, closed, reopened and closed again in one step: closed, the last close's record", () => {
    const { made, changes } = oneStep((b) => {
      const i = openOf(b);
      const close = agent.close(i.id, FIRST);
      return [
        close,
        agent.reopen({ ...i, closeRef: close.body["ref"] as string }, FIRST + 500),
        agent.close(i.id, SECOND, null, 2),
      ];
    });
    const c = told(changes, made[0]!.body["item"] as string);
    expect([c.op, c.id]).toEqual(["closed", made[2]!.id]);
  });
});

describe("a first sight is told by the item's own words", () => {
  test("an item another machine raised and the owner moved: its raise, spoken", () => {
    const { made, changes } = oneStep((b) => {
      const item = ref(FIRST);
      return [
        raiseRec({
          at: FIRST,
          item,
          project_id: b.ids.alpha,
          n: 80,
          device: "dev-b",
          summary: "Which region should the bucket live in?",
          text: "Which region should the bucket live in?",
        }),
        moveRec(item, b.ids.beta, 43, SECOND),
      ];
    });
    const c = told(changes, made[0]!.body["item"] as string);
    expect([c.op, c.id]).toEqual(["raised", made[0]!.id]);
    expect(c.spoken).not.toBeNull();
  });
});
