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
