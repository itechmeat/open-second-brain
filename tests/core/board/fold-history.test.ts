/**
 * The card fold: history, undo, children and claims (task-board WP1, task
 * 1.4; design D2, D3; spec board-cards "Every card keeps its history", "A
 * transition can be undone", "Child cards", "A closed parent takes no new
 * child, and a crossed close keeps both writes", "A claim is a hint",
 * "Closing needs a reason", "Who may make a transition", "Rules and undo
 * are checked in the store").
 *
 * Records are built in memory and placed in the `private` partition; the
 * fold is pure, so each case folds the same records in every delivery
 * order it names.
 */
import { describe, expect, test } from "bun:test";

import { BOARD_CLAIM_STALE_MS } from "../../../src/core/board/constants.ts";
import { claimIsStale, foldBoard, type BoardFold } from "../../../src/core/board/fold.ts";
import { shortCardId } from "../../../src/core/board/records.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import {
  at,
  createBody,
  evidenceEntry,
  idsOf,
  MINUTE,
  placed,
  T0,
  ulidAt,
} from "./fixtures/records.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

const fold = (...records: StoreRecord[]): BoardFold => foldBoard(placed(records), BOARD_FOLD);
const reversed = (records: StoreRecord[]): StoreRecord[] => records.toReversed();

function outcomes(f: BoardFold, card: string): Array<[string, string]> {
  return (f.history.get(card) ?? []).map((entry) => [entry.kind, entry.outcome]);
}

describe("history", () => {
  test("lists every record with authority, agent, time, reason and outcome", () => {
    const card = ulidAt(T0);
    const create = at(0, "card-create", createBody(card), "agent-1");
    const move = at(
      1,
      "card-move",
      {
        authority: "human",
        card,
        to: "doing",
        seen: { lifecycle: idsOf(create) },
      },
      "cli",
    );
    const done = at(
      2,
      "card-close",
      {
        authority: "agent",
        card,
        reason: "done",
        evidence: "the renewal letter arrived",
        seen: { lifecycle: idsOf(move) },
      },
      "agent-1",
    );
    const late = at(
      3,
      "card-close",
      {
        authority: "agent",
        card,
        reason: "cancelled",
        relay: "drop it",
        seen: { lifecycle: idsOf(done) },
      },
      "agent-2",
    );
    const undo = at(
      4,
      "board-undo",
      {
        authority: "human",
        target: done.id,
        seen: { lifecycle: idsOf(done) },
      },
      "cli",
    );
    const f = fold(create, move, done, late, undo);
    const history = f.history.get(card)!;
    expect(history.map((entry) => [entry.record, entry.kind, entry.outcome])).toEqual([
      [create.id, "card-create", "applied"],
      [move.id, "card-move", "applied"],
      [done.id, "card-close", "undone"],
      [late.id, "card-close", "refused"],
      [undo.id, "board-undo", "applied"],
    ]);
    expect(history.map((entry) => entry.authority)).toEqual([
      "agent",
      "human",
      "agent",
      "agent",
      "human",
    ]);
    expect(history.map((entry) => entry.agent)).toEqual([
      "agent-1",
      "cli",
      "agent-1",
      "agent-2",
      "cli",
    ]);
    expect(history.map((entry) => entry.atMs)).toEqual([0, 1, 2, 3, 4].map((m) => T0 + m * MINUTE));
    expect(history[2]!.reason).toBe("done");
    expect(history[3]!.reason).toBe("not-permitted");
    expect(f.cards.get(card)!.state).toBe("doing");
    expect(f.cards.get(card)!.column).toBe("doing");
  });

  test("a refused record leaves the state unchanged and is listed as refused", () => {
    const card = ulidAt(T0 + 1);
    const create = at(0, "card-create", createBody(card, { column: "inbox", origin: "candidate" }));
    const accept = at(1, "card-move", {
      authority: "agent",
      card,
      to: "todo",
      seen: { lifecycle: idsOf(create) },
    });
    const f = fold(create, accept);
    expect(f.cards.get(card)!.state).toBe("inbox");
    expect(f.history.get(card)!.map((e) => [e.outcome, e.reason])).toEqual([
      ["applied", null],
      ["refused", "needs-relay"],
    ]);
  });

  test("a malformed record is refused by the fold and applies nothing", () => {
    const card = ulidAt(T0 + 2);
    const create = at(0, "card-create", createBody(card));
    const bad = at(1, "card-close", {
      authority: "human",
      card,
      seen: { lifecycle: idsOf(create) },
    });
    const f = fold(create, bad);
    expect(f.cards.get(card)!.state).toBe("todo");
    const entry = f.history.get(card)![1]!;
    expect(entry.outcome).toBe("refused");
    expect(entry.reason).toBe("malformed");
    expect(entry.field).toBe("reason");
  });

  test("an agent's close done without evidence is a looks-done proposal, column unchanged", () => {
    const card = ulidAt(T0 + 3);
    const create = at(0, "card-create", createBody(card));
    const close = at(1, "card-close", {
      authority: "agent",
      card,
      reason: "done",
      seen: { lifecycle: idsOf(create) },
    });
    const f = fold(create, close);
    expect(f.cards.get(card)!.state).toBe("todo");
    expect(f.proposals.map((p) => [p.card, p.proposal, p.record])).toEqual([
      [card, "looks-done", close.id],
    ]);
    expect(f.history.get(card)![1]!.outcome).toBe("refused");
    expect(f.history.get(card)![1]!.reason).toBe("looks-done");
  });

  test("a model's close, acceptance and topic edit outside a routing answer are refused", () => {
    const card = ulidAt(T0 + 15);
    const inbox = ulidAt(T0 + 16);
    const create = at(0, "card-create", createBody(card));
    const createInbox = at(0, "card-create", {
      ...createBody(inbox, { column: "inbox", origin: "candidate" }),
      authority: "model",
    });
    const close = at(1, "card-close", {
      authority: "model",
      card,
      reason: "done",
      evidence: "looks finished",
      seen: { lifecycle: idsOf(create) },
    });
    const cancel = at(2, "card-close", {
      authority: "model",
      card,
      reason: "cancelled",
      seen: { lifecycle: idsOf(create) },
    });
    const route = at(3, "card-edit", {
      authority: "model",
      card,
      topic: ulidAt(T0 + 17),
      seen: {},
    });
    const accept = at(4, "card-move", {
      authority: "model",
      card: inbox,
      to: "todo",
      seen: { lifecycle: idsOf(createInbox) },
    });
    const f = fold(create, createInbox, close, cancel, route, accept);
    expect(f.cards.get(card)!.state).toBe("todo");
    expect(f.cards.get(card)!.topic).toBeNull();
    expect(f.cards.get(inbox)!.state).toBe("inbox");
    expect(
      f.history
        .get(card)!
        .slice(1)
        .map((e) => [e.outcome, e.reason]),
    ).toEqual([
      ["refused", "looks-done"],
      ["refused", "not-permitted"],
      ["refused", "not-permitted"],
    ]);
    expect(f.history.get(inbox)![1]!.outcome).toBe("refused");
    expect(f.proposals.map((p) => [p.card, p.proposal])).toEqual([[card, "looks-done"]]);
  });

  test("an agent's done of an Inbox card with evidence only: refused, no proposal", () => {
    const card = ulidAt(T0 + 4);
    const create = at(0, "card-create", createBody(card, { column: "inbox", origin: "finding" }));
    const close = at(1, "card-close", {
      authority: "agent",
      card,
      reason: "done",
      evidence: "fixed in the last commit",
      seen: { lifecycle: idsOf(create) },
    });
    const f = fold(create, close);
    expect(f.cards.get(card)!.state).toBe("inbox");
    expect(f.proposals).toEqual([]);
    expect(f.history.get(card)![1]!.reason).toBe("needs-relay");
  });

  test("a corroborated move naming an evidence record the fold does not hold is refused", () => {
    const card = ulidAt(T0 + 5);
    const create = at(
      0,
      "card-create",
      createBody(card, {
        column: "inbox",
        origin: "candidate",
        authority: "model",
        evidence: [evidenceEntry({ lineage_root: "root-a" })],
      }),
    );
    const second = at(1, "card-evidence", {
      authority: "model",
      card,
      evidence: [evidenceEntry({ session: "s-2", lineage_root: "root-b" })],
      seen: {},
    });
    const missing = ulidAt(T0 + 99);
    const promote = (refs: string[]) =>
      at(2, "card-move", {
        authority: "model",
        card,
        to: "todo",
        rule: "corroborated",
        references: refs,
        seen: { lifecycle: idsOf(create) },
      });
    const unheld = fold(create, second, promote([create.id, missing]));
    expect(unheld.cards.get(card)!.state).toBe("inbox");
    expect(unheld.history.get(card)![2]!.reason).toBe("corroboration-not-held");
    const held = fold(create, second, promote([create.id, second.id]));
    expect(held.cards.get(card)!.state).toBe("todo");
  });
});

describe("undo", () => {
  test("undo of a cancellation, and undo of that undo", () => {
    const card = ulidAt(T0 + 6);
    const create = at(0, "card-create", createBody(card));
    const move = at(1, "card-move", {
      authority: "human",
      card,
      to: "doing",
      seen: { lifecycle: idsOf(create) },
    });
    const cancel = at(2, "card-close", {
      authority: "human",
      card,
      reason: "cancelled",
      seen: { lifecycle: idsOf(move) },
    });
    const undo = at(3, "board-undo", {
      authority: "human",
      target: cancel.id,
      seen: { lifecycle: idsOf(cancel) },
    });
    const back = fold(create, move, cancel, undo);
    expect(back.cards.get(card)!.state).toBe("doing");
    expect(outcomes(back, card).slice(2)).toEqual([
      ["card-close", "undone"],
      ["board-undo", "applied"],
    ]);
    const redo = at(4, "board-undo", {
      authority: "human",
      target: undo.id,
      seen: { lifecycle: idsOf(undo) },
    });
    const again = fold(create, move, cancel, undo, redo);
    expect(again.cards.get(card)!.state).toBe("cancelled");
    expect(again.cards.get(card)!.column).toBeNull();
    expect(outcomes(again, card).slice(2)).toEqual([
      ["card-close", "applied"],
      ["board-undo", "undone"],
      ["board-undo", "applied"],
    ]);
  });

  test("an agent cannot undo a human's move", () => {
    const card = ulidAt(T0 + 7);
    const create = at(0, "card-create", createBody(card));
    const move = at(1, "card-move", {
      authority: "human",
      card,
      to: "doing",
      seen: { lifecycle: idsOf(create) },
    });
    const undo = at(2, "board-undo", {
      authority: "agent",
      target: move.id,
      seen: { lifecycle: idsOf(move) },
    });
    const f = fold(create, move, undo);
    expect(f.cards.get(card)!.state).toBe("doing");
    expect(f.history.get(card)![2]!.reason).toBe("weaker-authority");
  });

  test("an agent's undo of its own relayed cancellation without new relay is refused", () => {
    const card = ulidAt(T0 + 8);
    const create = at(0, "card-create", createBody(card));
    const cancel = at(1, "card-close", {
      authority: "agent",
      card,
      reason: "cancelled",
      relay: "cancel the renewal",
      seen: { lifecycle: idsOf(create) },
    });
    const undo = at(2, "board-undo", {
      authority: "agent",
      target: cancel.id,
      seen: { lifecycle: idsOf(cancel) },
    });
    const f = fold(create, cancel, undo);
    expect(f.cards.get(card)!.state).toBe("cancelled");
    expect(f.history.get(card)![2]!.reason).toBe("needs-relay");
  });

  test("undo of an edit restores the field", () => {
    const card = ulidAt(T0 + 9);
    const create = at(0, "card-create", createBody(card));
    const edit = at(1, "card-edit", {
      authority: "human",
      card,
      title: "Renew both policies",
      seen: {},
    });
    const undo = at(2, "board-undo", {
      authority: "human",
      target: edit.id,
      seen: { title: idsOf(edit) },
    });
    expect(fold(create, edit).cards.get(card)!.title).toBe("Renew both policies");
    expect(fold(create, edit, undo).cards.get(card)!.title).toBe("Renew the house policy");
  });
});

describe("undo of edits", () => {
  test("undo of a waiting edit restores the condition, undo of a parent edit the parent", () => {
    const card = ulidAt(T0 + 13);
    const parent = ulidAt(T0 + 14);
    const createParent = at(0, "card-create", createBody(parent, { title: "Move house" }));
    const create = at(1, "card-create", {
      ...createBody(card, { column: "waiting", origin: "waiting" }),
      waiting_for: "the bank",
      waiting_on: "other",
    });
    const wait = at(2, "card-edit", {
      authority: "agent",
      card,
      waiting_for: "the broker",
      waiting_on: "user",
      seen: {},
    });
    const attach = at(3, "card-edit", {
      authority: "human",
      card,
      parent,
      seen: { parent: idsOf(createParent) },
    });
    const undoWait = at(4, "board-undo", {
      authority: "agent",
      target: wait.id,
      seen: { waiting: idsOf(wait) },
    });
    const undoAttach = at(5, "board-undo", {
      authority: "human",
      target: attach.id,
      seen: { parent: idsOf(attach) },
    });
    const edited = fold(createParent, create, wait, attach).cards.get(card)!;
    expect([edited.waitingFor, edited.waitingOn, edited.parent]).toEqual([
      "the broker",
      "user",
      parent,
    ]);
    const f = fold(createParent, create, wait, attach, undoWait, undoAttach);
    const shown = f.cards.get(card)!;
    expect([shown.waitingFor, shown.waitingOn, shown.parent]).toEqual(["the bank", "other", null]);
    expect(f.cards.get(parent)!.children).toEqual([]);
    expect(outcomes(f, card).map(([, o]) => o)).toEqual([
      "applied",
      "undone",
      "undone",
      "applied",
      "applied",
    ]);
  });
});

describe("children", () => {
  const parent = ulidAt(T0 + 10);
  const child = ulidAt(T0 + 11);
  const third = ulidAt(T0 + 12);
  const createParent = at(0, "card-create", createBody(parent, { title: "Move house" }));
  const createChild = at(
    1,
    "card-create",
    createBody(child, { title: "Book the van", parent, seen: { parent: idsOf(createParent) } }),
  );

  test("depth one: a child names its parent, the parent lists its open child", () => {
    const f = fold(createParent, createChild);
    expect(f.cards.get(child)!.parent).toBe(parent);
    expect(f.cards.get(parent)!.children).toEqual([child]);
    expect(f.cards.get(parent)!.openChildren).toEqual([child]);
  });

  test("a grandchild or a cycle is refused", () => {
    const createThird = at(2, "card-create", createBody(third, { title: "Pack books" }));
    const grandchild = at(3, "card-edit", {
      authority: "human",
      card: third,
      parent: child,
      seen: { parent: idsOf(createChild) },
    });
    const cycle = at(4, "card-edit", {
      authority: "human",
      card: parent,
      parent: child,
      seen: { parent: idsOf(createChild) },
    });
    const f = fold(createParent, createChild, createThird, grandchild, cycle);
    expect(f.cards.get(third)!.parent).toBeNull();
    expect(f.cards.get(parent)!.parent).toBeNull();
    expect(f.history.get(third)![1]!.reason).toBe("grandchild");
    expect(f.history.get(parent)![1]!.reason).toBe("grandchild");
  });

  test("closing a parent with an open child is refused, naming the child", () => {
    const close = at(2, "card-close", {
      authority: "human",
      card: parent,
      reason: "done",
      seen: { lifecycle: idsOf(createParent), parent: idsOf(createChild) },
    });
    const f = fold(createParent, createChild, close);
    expect(f.cards.get(parent)!.state).toBe("todo");
    const entry = f.history.get(parent)![1]!;
    expect([entry.outcome, entry.reason, entry.names]).toEqual([
      "refused",
      "open-children",
      [shortCardId(child)],
    ]);
  });

  test("a close that read no children is judged against the children the fold holds", () => {
    const close = at(2, "card-close", {
      authority: "human",
      card: parent,
      reason: "done",
      seen: { lifecycle: idsOf(createParent) },
    });
    expect(fold(createParent, createChild, close).cards.get(parent)!.state).toBe("todo");
  });

  test("a closed child no longer blocks the close", () => {
    const closeChild = at(2, "card-close", {
      authority: "human",
      card: child,
      reason: "done",
      seen: { lifecycle: idsOf(createChild) },
    });
    const close = at(3, "card-close", {
      authority: "human",
      card: parent,
      reason: "done",
      seen: { lifecycle: idsOf(createParent), parent: idsOf(createChild) },
    });
    const f = fold(createParent, createChild, closeChild, close);
    expect(f.cards.get(parent)!.state).toBe("done");
    expect(f.conflicts).toEqual([]);
  });

  test("a new child named on a parent already closed is refused parent-closed", () => {
    const close = at(1, "card-close", {
      authority: "human",
      card: parent,
      reason: "done",
      seen: { lifecycle: idsOf(createParent), parent: [] },
    });
    const afterClose = at(
      2,
      "card-create",
      createBody(child, { parent, seen: { parent: idsOf(close) } }),
    );
    const unread = at(2, "card-create", createBody(child, { parent }));
    for (const late of [afterClose, unread]) {
      const f = fold(createParent, close, late);
      expect(f.cards.has(child)).toBe(false);
      expect(f.history.get(child)![0]!.reason).toBe("parent-closed");
    }
  });

  test("a crossed close and new child from one set of heads keeps both writes, in either fold order", () => {
    // Process A closes the parent; process B, which read the same heads, creates a child of it.
    for (const [closeAt, childAt] of [
      [5, 6],
      [6, 5],
    ] as const) {
      const close = at(
        closeAt,
        "card-close",
        {
          authority: "agent",
          card: parent,
          reason: "done",
          evidence: "moved in",
          seen: { lifecycle: idsOf(createParent), parent: [] },
        },
        "agent-a",
      );
      const childFromSameHeads = at(
        childAt,
        "card-create",
        createBody(child, {
          title: "Book the van",
          parent,
          seen: { parent: idsOf(createParent) },
        }),
        "agent-b",
      );
      const f = fold(createParent, close, childFromSameHeads);
      expect(f.cards.get(parent)!.state).toBe("done");
      expect(f.cards.get(child)!.state).toBe("todo");
      expect(f.cards.get(child)!.parent).toBe(parent);
      expect(f.cards.get(parent)!.conflicts.map((c) => [c.kind, c.names])).toEqual([
        ["open-child", [shortCardId(child)]],
      ]);
      expect(f.conflicts.map((c) => [c.card, c.kind])).toEqual([[parent, "open-child"]]);
      expect(outcomes(f, parent).map(([, o]) => o)).toEqual(["applied", "applied"]);
      expect(outcomes(f, child)).toEqual([["card-create", "applied"]]);
    }
  });

  test("a crossed close and an edit naming the parent keeps both writes, in either fold order", () => {
    const createOther = at(1, "card-create", createBody(third, { title: "Pack books" }));
    for (const [closeAt, editAt] of [
      [5, 6],
      [6, 5],
    ] as const) {
      const close = at(
        closeAt,
        "card-close",
        {
          authority: "human",
          card: parent,
          reason: "cancelled",
          seen: { lifecycle: idsOf(createParent), parent: [] },
        },
        "cli",
      );
      const edit = at(
        editAt,
        "card-edit",
        {
          authority: "human",
          card: third,
          parent,
          seen: { parent: idsOf(createParent) },
        },
        "cli-2",
      );
      const f = fold(createParent, createOther, close, edit);
      expect(f.cards.get(parent)!.state).toBe("cancelled");
      expect(f.cards.get(third)!.parent).toBe(parent);
      expect(f.cards.get(parent)!.conflicts.map((c) => c.kind)).toEqual(["open-child"]);
      expect(f.history.get(third)!.map((e) => e.outcome)).toEqual(["applied", "applied"]);
    }
  });

  test("the open-child conflict ends when the child closes", () => {
    const close = at(5, "card-close", {
      authority: "human",
      card: parent,
      reason: "done",
      seen: { lifecycle: idsOf(createParent), parent: [] },
    });
    const childFromSameHeads = at(
      5,
      "card-create",
      createBody(child, { parent, seen: { parent: idsOf(createParent) } }),
    );
    const closeChild = at(6, "card-close", {
      authority: "human",
      card: child,
      reason: "done",
      seen: { lifecycle: idsOf(childFromSameHeads) },
    });
    const f = fold(createParent, close, childFromSameHeads, closeChild);
    expect(f.cards.get(parent)!.conflicts).toEqual([]);
    expect(f.conflicts).toEqual([]);
  });
});

describe("claims", () => {
  const card = ulidAt(T0 + 20);
  const create = at(0, "card-create", createBody(card));
  const claimBy = (minutes: number, agent: string) =>
    at(
      minutes,
      "card-claim",
      { authority: "agent", card, seen: { lifecycle: idsOf(create) } },
      agent,
    );

  test("two agents claim one card: both shown, and the card moves to Doing", () => {
    const f = fold(create, claimBy(1, "agent-a"), claimBy(2, "agent-b"));
    const shown = f.cards.get(card)!;
    expect(shown.state).toBe("doing");
    expect(shown.claims.map((c) => [c.agent, c.atMs])).toEqual([
      ["agent-a", T0 + MINUTE],
      ["agent-b", T0 + 2 * MINUTE],
    ]);
  });

  test("a claim older than a day is stale", () => {
    const shown = fold(create, claimBy(1, "agent-a")).cards.get(card)!;
    const claim = shown.claims[0]!;
    expect(claimIsStale(claim, claim.atMs + BOARD_CLAIM_STALE_MS)).toBe(false);
    expect(claimIsStale(claim, claim.atMs + BOARD_CLAIM_STALE_MS + 1)).toBe(true);
  });

  test("release removes only the caller's claim", () => {
    const release = at(3, "card-release", { authority: "agent", card, seen: {} }, "agent-a");
    const shown = fold(create, claimBy(1, "agent-a"), claimBy(2, "agent-b"), release).cards.get(
      card,
    )!;
    expect(shown.claims.map((c) => c.agent)).toEqual(["agent-b"]);
    expect(shown.state).toBe("doing");
  });

  test("a close clears every claim", () => {
    const a = claimBy(1, "agent-a");
    const close = at(3, "card-close", {
      authority: "human",
      card,
      reason: "done",
      seen: { lifecycle: idsOf(create) },
    });
    const shown = fold(create, a, claimBy(2, "agent-b"), close).cards.get(card)!;
    expect(shown.state).toBe("done");
    expect(shown.claims).toEqual([]);
  });
});

describe("merges", () => {
  test("the merged card names its target, the target shows the merged card's evidence", () => {
    const keep = ulidAt(T0 + 30);
    const gone = ulidAt(T0 + 31);
    const a = at(0, "card-create", createBody(keep));
    const b = at(
      1,
      "card-create",
      createBody(gone, { evidence: [evidenceEntry({ quote: "renew it", session: "s-9" })] }),
    );
    const merge = at(2, "card-close", {
      authority: "human",
      card: gone,
      reason: "merged",
      into: keep,
      seen: { lifecycle: idsOf(b) },
    });
    const f = fold(a, b, merge);
    expect(f.cards.get(gone)!.state).toBe("merged");
    expect(f.cards.get(gone)!.into).toBe(keep);
    expect(f.cards.get(keep)!.mergedFrom).toEqual([gone]);
    expect(f.cards.get(keep)!.evidence.map((e) => [e.card, e.entry.quote])).toEqual([
      [keep, "please renew the house policy"],
      [gone, "renew it"],
    ]);
  });

  test("a merge into a card the fold does not hold is refused", () => {
    const card = ulidAt(T0 + 32);
    const create = at(0, "card-create", createBody(card));
    const merge = at(1, "card-close", {
      authority: "human",
      card,
      reason: "superseded",
      into: ulidAt(T0 + 98),
      seen: { lifecycle: idsOf(create) },
    });
    const f = fold(create, merge);
    expect(f.cards.get(card)!.state).toBe("todo");
    expect(f.history.get(card)![1]!.reason).toBe("unknown-target");
  });
});

describe("delivery order", () => {
  test("any delivery order folds to the same cards and history", () => {
    const card = ulidAt(T0 + 40);
    const create = at(0, "card-create", createBody(card));
    const move = at(1, "card-move", {
      authority: "agent",
      card,
      to: "doing",
      seen: { lifecycle: idsOf(create) },
    });
    const note = at(2, "card-note", { authority: "agent", card, progress: "called the insurer" });
    const records = [create, move, note];
    const a = fold(...records);
    const b = fold(...reversed(records));
    expect(b.cards.get(card)).toEqual(a.cards.get(card)!);
    expect(b.history.get(card)).toEqual(a.history.get(card)!);
  });
});
