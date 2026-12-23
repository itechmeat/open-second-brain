/**
 * The retry index, the capture receipts, the completions and the aliases
 * of one capture's records (task-board WP2, task 2.2; design D2 item 1,
 * D6.4.1, D6.4.3, D29 I3; spec board-capture "A retry or a repeat never
 * makes a second card", its fold part).
 *
 * Every record a capture writes carries `retry`: the capture's retry key
 * and the step it wrote. The first record of a key in fold order names the
 * card the capture went to, whatever its step; a later `card-create` of
 * that key is an alias of that card. Each case with two or more records is
 * folded in both delivery orders (the records given forwards and
 * backwards), which must give the same board.
 */
import { describe, expect, test } from "bun:test";

import { retryValue } from "../../../src/core/board/constants.ts";
import { foldBoard, type BoardFold } from "../../../src/core/board/fold.ts";
import { shortCardId } from "../../../src/core/board/records.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { at, createBody, evidenceEntry, idsOf, placed, T0, ulidAt } from "./fixtures/records.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

/** Fold `records` in both delivery orders; both must agree, and the first is returned. */
function foldBothWays(records: ReadonlyArray<StoreRecord>): BoardFold {
  const forwards = foldBoard(placed(records), BOARD_FOLD);
  const backwards = foldBoard(placed(records.toReversed()), BOARD_FOLD);
  expect(summary(backwards)).toEqual(summary(forwards));
  return forwards;
}

/** What a delivery order must not change: cards, aliases, retries, placements, completions. */
function summary(fold: BoardFold): unknown {
  return {
    cards: [...fold.cards.values()].map((card) => ({
      id: card.id,
      state: card.state,
      project: card.project,
      quotes: card.evidence.map((item) => item.entry.quote),
      aliases: card.aliases.map((alias) => [alias.id, alias.project]),
    })),
    aliases: [...fold.aliases],
    retries: [...fold.retries],
    placements: [...fold.placements],
    completions: [...fold.completions].map(([identity, records]) => [
      identity,
      records.map((r) => r.id),
    ]),
  };
}

// Each quote its own span: one span of one turn is one quote, shown once (lead ruling on the report of WP11).
const quote = (text: string) => [
  evidenceEntry({ quote: text, span: { start: 0, end: text.length } }),
];

describe("the retry index", () => {
  test("a create, an evidence record and an acceptance each map their key to the card", () => {
    const created = ulidAt(T0 + 101);
    const equivalent = ulidAt(T0 + 102);
    const candidate = ulidAt(T0 + 103);
    const records = [
      at(1, "card-create", createBody(created, { retry: retryValue("k-create", "create") })),
      at(2, "card-create", createBody(equivalent, { title: "Write the migration notes" })),
      at(3, "card-evidence", {
        authority: "agent",
        card: equivalent,
        evidence: quote("write the migration notes"),
        seen: {},
        retry: retryValue("k-evidence", "evidence"),
      }),
      at(4, "card-create", createBody(candidate, { column: "inbox", origin: "candidate" })),
      at(5, "card-move", {
        authority: "agent",
        card: candidate,
        to: "todo",
        relay: "please do renew it",
        seen: {},
        retry: retryValue("k-accept", "accept"),
      }),
    ];
    const fold = foldBothWays(records);
    expect(new Map(fold.retries)).toEqual(
      new Map([
        ["k-create", created],
        ["k-evidence", equivalent],
        ["k-accept", candidate],
      ]),
    );
    expect(fold.cards.get(candidate)!.state).toBe("todo");
  });

  test("a request's evidence and acceptance under one key name its card; a key held only by evidence too", () => {
    const candidate = ulidAt(T0 + 111);
    const create = at(
      0,
      "card-create",
      createBody(candidate, { column: "inbox", origin: "candidate" }),
    );
    const evidence = at(1, "card-evidence", {
      authority: "agent",
      card: candidate,
      evidence: quote("renew the policy"),
      seen: {},
      retry: retryValue("k-request", "evidence"),
    });
    // Interrupted after its evidence step: the key is held by the evidence record alone.
    const interrupted = foldBothWays([create, evidence]);
    expect(interrupted.retries.get("k-request")).toBe(candidate);
    expect(interrupted.cards.get(candidate)!.state).toBe("inbox");
    const accept = at(2, "card-move", {
      authority: "agent",
      card: candidate,
      to: "todo",
      relay: "renew the policy",
      seen: { lifecycle: idsOf(create) },
      retry: retryValue("k-request", "accept"),
    });
    const done = foldBothWays([create, evidence, accept]);
    expect(done.retries.get("k-request")).toBe(candidate);
    expect(done.cards.get(candidate)!.state).toBe("todo");
    expect(done.cards.get(candidate)!.evidence.map((e) => e.entry.quote)).toEqual([
      "please renew the house policy",
      "renew the policy",
    ]);
  });

  test("a record without retry, or refused, holds no key", () => {
    const card = ulidAt(T0 + 121);
    const fold = foldBothWays([
      at(1, "card-create", createBody(card)),
      // A model may not create a To do card: refused, so its key names nothing.
      at(2, "card-create", {
        ...createBody(ulidAt(T0 + 122)),
        authority: "model",
        retry: retryValue("k-refused", "create"),
      }),
    ]);
    expect([...fold.retries]).toEqual([]);
  });
});

describe("two executions of one capture (design D6.4.1, D29 I3)", () => {
  const first = ulidAt(T0 + 201);
  const second = ulidAt(T0 + 202);
  const key = retryValue("k-twice", "create");

  test("two creates of one key: one card, the later an alias whose evidence joins it", () => {
    const a = at(
      1,
      "card-create",
      createBody(first, {
        retry: key,
        project: "app",
        project_via: "linked",
        evidence: quote("send the report"),
      }),
      "agent-1",
    );
    const b = at(
      2,
      "card-create",
      createBody(second, {
        retry: key,
        project: "other",
        project_via: "repository",
        evidence: quote("send the report today"),
      }),
      "agent-2",
    );
    const move = at(3, "card-move", {
      authority: "agent",
      card: second,
      to: "doing",
      seen: { lifecycle: idsOf(a) },
    });
    const fold = foldBothWays([a, b, move]);
    expect([...fold.cards.keys()]).toEqual([first]);
    expect(fold.aliases.get(second)).toBe(first);
    expect(fold.retries.get("k-twice")).toBe(first);
    const card = fold.cards.get(first)!;
    // The card keeps its own project; the alias's evidence joins it.
    expect(card.project).toBe("app");
    expect(card.evidence.map((e) => e.entry.quote)).toEqual([
      "send the report",
      "send the report today",
    ]);
    // The alias's id resolves to the card for a later move.
    expect(card.state).toBe("doing");
    // What `why` names: the alias, with the project it had, in the card's history.
    expect(card.aliases).toEqual([
      {
        id: second,
        identity: shortCardId(second),
        record: b.id,
        project: "other",
        projectVia: "repository",
        agent: "agent-2",
        atMs: T0 + 2 * 60_000,
      },
    ]);
    const history = fold.history.get(first)!;
    expect(history.map((h) => [h.record, h.outcome, h.reason, h.names])).toEqual([
      [a.id, "applied", null, []],
      [b.id, "applied", "alias", [shortCardId(second)]],
      [move.id, "applied", null, []],
    ]);
    expect(fold.history.has(second)).toBe(false);
  });

  test("the first create in fold order names the card, whichever id it has", () => {
    const early = at(1, "card-create", createBody(second, { retry: key }));
    const late = at(2, "card-create", createBody(first, { retry: key }));
    const fold = foldBothWays([early, late]);
    expect([...fold.cards.keys()]).toEqual([second]);
    expect(fold.aliases.get(first)).toBe(second);
    expect(fold.retries.get("k-twice")).toBe(second);
  });

  test("evidence of key K on card X first, then a create of K with id Y: one card X, Y its alias", () => {
    const x = ulidAt(T0 + 211);
    const y = ulidAt(T0 + 212);
    const createX = at(0, "card-create", createBody(x, { evidence: quote("renew it") }));
    const evidence = at(1, "card-evidence", {
      authority: "agent",
      card: x,
      evidence: quote("renew the house policy"),
      seen: {},
      retry: retryValue("k-race", "evidence"),
    });
    const createY = at(
      2,
      "card-create",
      createBody(y, { retry: retryValue("k-race", "create"), evidence: quote("renew it soon") }),
    );
    const fold = foldBothWays([createX, evidence, createY]);
    expect([...fold.cards.keys()]).toEqual([x]);
    expect(fold.aliases.get(y)).toBe(x);
    expect(fold.retries.get("k-race")).toBe(x);
    expect(fold.cards.get(x)!.evidence.map((e) => e.entry.quote)).toEqual([
      "renew it",
      "renew the house policy",
      "renew it soon",
    ]);
  });

  test("a later evidence record of the key that names another card stays there; the key keeps the first", () => {
    const x = ulidAt(T0 + 221);
    const z = ulidAt(T0 + 222);
    const fold = foldBothWays([
      at(1, "card-create", createBody(x, { retry: retryValue("k-split", "create") })),
      at(2, "card-create", createBody(z, { title: "Another task" })),
      at(3, "card-evidence", {
        authority: "agent",
        card: z,
        evidence: quote("another quote"),
        seen: {},
        retry: retryValue("k-split", "evidence"),
      }),
    ]);
    expect(fold.retries.get("k-split")).toBe(x);
    expect(fold.cards.get(z)!.evidence.map((e) => e.entry.quote)).toEqual([
      "please renew the house policy",
      "another quote",
    ]);
    expect([...fold.aliases]).toEqual([]);
  });
});

describe("capture receipts (design D6.4.3, finding 7 of the fifth acceptance review)", () => {
  const identity = "pledge:renew-the-policy";
  const receipt = (minutes: number, key: string, id: string = identity, extra = {}) =>
    at(minutes, "board-receipt", {
      authority: "agent",
      identity: id,
      retry: retryValue(key, "on-board"),
      ...extra,
    });

  test("a receipt maps its key to the projected identity and changes no card, column or placement", () => {
    const card = ulidAt(T0 + 301);
    const create = at(0, "card-create", createBody(card));
    const placement = at(1, "board-placement", {
      authority: "agent",
      identity,
      column: "doing",
      seen: {},
    });
    const before = foldBothWays([create, placement]);
    const after = foldBothWays([create, placement, receipt(2, "k-pledge")]);
    expect(after.retries.get("k-pledge")).toBe(identity);
    expect(summary({ ...after, retries: before.retries })).toEqual(summary(before));
    expect(after.placements.get(identity)!.column).toBe("doing");
  });

  test("a second receipt of the same key changes nothing", () => {
    const once = foldBothWays([receipt(1, "k-pledge")]);
    const twice = foldBothWays([
      receipt(1, "k-pledge"),
      receipt(2, "k-pledge", "obligation:rent@2026-12-01"),
    ]);
    expect(summary(twice)).toEqual(summary(once));
    expect(twice.retries.get("k-pledge")).toBe(identity);
    expect(twice.cards.size).toBe(0);
    expect(twice.placements.size).toBe(0);
  });

  test("a receipt that names a card identity, or carries a title, is refused as malformed", () => {
    const card = ulidAt(T0 + 311);
    const cardReceipt = receipt(1, "k-card", shortCardId(card));
    const titled = receipt(2, "k-titled", identity, { title: "Renew the policy" });
    const fold = foldBothWays([cardReceipt, titled]);
    expect([...fold.retries]).toEqual([]);
    const refused = [...fold.history.values()]
      .flat()
      .map((h) => [h.record, h.outcome, h.reason, h.field]);
    expect(refused).toEqual(
      expect.arrayContaining([
        [cardReceipt.id, "refused", "malformed", "identity"],
        [titled.id, "refused", "malformed", "title"],
      ]),
    );
    expect(refused).toHaveLength(2);
  });
});

describe("completions", () => {
  test("a board-done record is indexed under its identity and changes no card", () => {
    // A milestone identity names its owner topic's id and the item's id (design D4).
    const MILESTONE = `milestone:${ulidAt(T0 + 402)}/ship`;
    const card = ulidAt(T0 + 401);
    const create = at(0, "card-create", createBody(card));
    const done = at(1, "board-done", {
      authority: "agent",
      identity: MILESTONE,
      actor: "agent:agent-1",
      evidence: "the release is tagged",
      seen: {},
    });
    const before = foldBothWays([create]);
    const after = foldBothWays([create, done]);
    expect(after.completions.get(MILESTONE)!.map((r) => r.id)).toEqual([done.id]);
    expect(summary({ ...after, completions: before.completions })).toEqual(summary(before));
  });
});
