/**
 * Ready, the ready order, deferral, deadline collisions and Waiting
 * (task-board WP3, task 3.4; design D4 "Ready", "Deferral", "Conflict note
 * on deadlines", "Waiting"; spec board-projection "Ready is computed", "A
 * deferred card hides until its condition", "Colliding deadlines get a
 * conflict note", "Waiting carries its condition").
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";

import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { newCardId, shortCardId } from "../../../src/core/board/records.ts";
import { isReady, readyOrder, type ReadyOrderItem } from "../../../src/core/board/ready.ts";
import { writeBoardRecords, type BoardWrite } from "../../../src/core/board/write.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import {
  boardRecords,
  card,
  cardCreate,
  identities,
  itemOf,
  localBoard,
  placement,
  pledge,
  treeState,
  writeBoard,
  writeSource,
} from "./fixtures/projection.ts";

const { BOARD_HOST } = await openInstall().boardHost();

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

const at = (iso: string): Date => new Date(`${iso}T12:00:00Z`);

/** A card created through the writer: its full id, identity and the create record. */
function created(
  vault: string,
  title: string,
  over: Record<string, unknown> = {},
): { id: string; identity: string; record: StoreRecord } {
  const write = cardCreate(title, over);
  const [record] = writeBoard(vault, [write]);
  const id = String(write.body["card"]);
  return { id, identity: shortCardId(id), record: record! };
}

/** A card created in To do and moved to Doing; the move record is its last lifecycle record. */
function doingCard(
  vault: string,
  title: string,
): { id: string; identity: string; record: StoreRecord } {
  const card = created(vault, title);
  const [moved] = writeBoard(vault, [move(card.id, "doing", card.record.id)]);
  return { ...card, record: moved! };
}

function move(
  card: string,
  to: string,
  last: string,
  over: Record<string, unknown> = {},
): BoardWrite {
  return { kind: "card-move", body: { card, to, seen: { lifecycle: [last] }, ...over } };
}

describe("ready", () => {
  test("ready is To do, not deferred, no waiting_for and no open child", () => {
    env = makeStoreEnv("o2b-ready-ready-");
    const todo = created(env.vault, "Plain card");
    const doing = doingCard(env.vault, "Busy card");
    const parent = created(env.vault, "Parent card");
    created(env.vault, "Child card", { parent: parent.id });
    const deferred = created(env.vault, "Later card");
    writeBoard(env.vault, [
      {
        kind: "card-defer",
        body: { card: deferred.id, until: "2026-07-01", seen: { lifecycle: [deferred.record.id] } },
      },
    ]);
    const waiting = created(env.vault, "Blocked card");
    writeBoard(env.vault, [
      move(waiting.id, "waiting", waiting.record.id, { waiting_for: "the invoice" }),
    ]);
    const answer = localBoard(env.vault);
    const ready = answer.items.filter((item) => item.ready).map((item) => item.identity);
    expect(ready.toSorted()).toEqual(
      [todo.identity, answer.items.find((i) => i.title === "Child card")!.identity].toSorted(),
    );
    expect(itemOf(answer, doing.identity)?.ready).toBe(false);
    expect(itemOf(answer, parent.identity)).toMatchObject({
      ready: false,
      marks: ["open-children"],
    });
    expect(itemOf(answer, waiting.identity)?.ready).toBe(false);
    expect(identities(answer)).not.toContain(deferred.identity);
    expect(isReady(itemOf(answer, todo.identity)!, { items: [] })).toBe(false);
  });

  test("the order: overdue first, then due date, then undated by age, then identity", () => {
    const items: ReadyOrderItem[] = [
      { identity: "c-undated-new", due: null, overdue: false, createdMs: 2_000 },
      { identity: "c-dated-later", due: "2026-06-30", overdue: false },
      { identity: "c-overdue-recent", due: "2026-06-18", overdue: true },
      { identity: "c-undated-old-b", due: null, overdue: false, createdMs: 1_000 },
      { identity: "c-dated-soon", due: "2026-06-21", overdue: false },
      { identity: "c-overdue-oldest", due: "2026-06-01", overdue: true },
      { identity: "c-undated-old-a", due: null, overdue: false, createdMs: 1_000 },
      { identity: "c-same-day-b", due: "2026-06-21", overdue: false },
    ];
    const expected = [
      "c-overdue-oldest",
      "c-overdue-recent",
      "c-dated-soon",
      "c-same-day-b",
      "c-dated-later",
      "c-undated-old-a",
      "c-undated-old-b",
      "c-undated-new",
    ];
    expect(items.toSorted(readyOrder).map((i) => i.identity)).toEqual(expected);
    expect(
      items
        .toReversed()
        .toSorted(readyOrder)
        .map((i) => i.identity),
    ).toEqual(expected);
  });

  test("undated items of one millisecond keep their order of creation: the clock counter, then the identity (review of WP17, ruling 9)", () => {
    // Cards created in one millisecond share createdMs; the counter of their
    // create records' clock stamps is their order of creation on this device.
    const items: ReadyOrderItem[] = [
      { identity: "c-aaaaaaaa", due: null, overdue: false, createdMs: 1_000, createdCounter: 2 },
      { identity: "c-zzzzzzzz", due: null, overdue: false, createdMs: 1_000, createdCounter: 0 },
      { identity: "c-mmmmmmmm", due: null, overdue: false, createdMs: 1_000, createdCounter: 1 },
      { identity: "c-bbbbbbbb", due: null, overdue: false, createdMs: 1_000, createdCounter: 1 },
      { identity: "c-older000", due: null, overdue: false, createdMs: 999, createdCounter: 7 },
    ];
    const expected = ["c-older000", "c-zzzzzzzz", "c-bbbbbbbb", "c-mmmmmmmm", "c-aaaaaaaa"];
    expect(items.toSorted(readyOrder).map((i) => i.identity)).toEqual(expected);
    expect(
      items
        .toReversed()
        .toSorted(readyOrder)
        .map((i) => i.identity),
    ).toEqual(expected);
  });

  test("a missing counter sorts before every present one, so the order is total (review of WP18, finding 8)", () => {
    const items: ReadyOrderItem[] = [
      { identity: "c-aaaaaaaa", due: null, overdue: false, createdMs: 1_000, createdCounter: 2 },
      { identity: "c-bbbbbbbb", due: null, overdue: false, createdMs: 1_000 },
      { identity: "c-cccccccc", due: null, overdue: false, createdMs: 1_000, createdCounter: 1 },
    ];
    const [a, b, c] = items as [ReadyOrderItem, ReadyOrderItem, ReadyOrderItem];
    expect([readyOrder(b, a), readyOrder(b, c), readyOrder(c, a)].map(Math.sign)).toEqual([
      -1, -1, -1,
    ]);
    const expected = ["c-bbbbbbbb", "c-cccccccc", "c-aaaaaaaa"];
    expect(items.toSorted(readyOrder).map((i) => i.identity)).toEqual(expected);
    expect(
      items
        .toReversed()
        .toSorted(readyOrder)
        .map((i) => i.identity),
    ).toEqual(expected);
  });

  test("cards written one after another in one millisecond are ready in the order they were written, whatever their identities", () => {
    env = makeStoreEnv("o2b-board-ready-same-ms-");
    const ms = Date.UTC(2026, 5, 20, 9, 0, 0);
    // Identities that sort against the order of creation.
    const ids = [3, 2, 1, 0].map((n) => `${newCardId(ms).slice(0, 10)}${"Z".repeat(15)}${n}`);
    const frozen = spyOn(Date, "now").mockReturnValue(ms);
    try {
      ["First", "Second", "Third", "Fourth"].forEach((title, i) =>
        card(env!.vault, title, { card: ids[i] }),
      );
    } finally {
      frozen.mockRestore();
    }
    const ready = localBoard(env.vault).items.filter((item) => item.ready);
    expect(ready.map((item) => item.title)).toEqual(["First", "Second", "Third", "Fourth"]);
    expect(ready.map((item) => item.identity)).toEqual(ids.map(shortCardId));
  });

  test("the board lists each column in the ready order", () => {
    env = makeStoreEnv("o2b-ready-board-order-");
    const later = created(env.vault, "Later", { due: "2026-06-30" });
    const overdue = created(env.vault, "Overdue", { due: "2026-06-10" });
    const undated = created(env.vault, "Undated");
    const soon = created(env.vault, "Soon", { due: "2026-06-20" });
    const todo = localBoard(env.vault).items.filter((item) => item.column === "todo");
    expect(todo.map((item) => item.identity)).toEqual([
      overdue.identity,
      soon.identity,
      later.identity,
      undated.identity,
    ]);
  });
});

describe("deferral", () => {
  test("a card deferred until a date is back in the column it had on that date, with no record written", () => {
    env = makeStoreEnv("o2b-ready-defer-date-");
    const card = doingCard(env.vault, "Doing card");
    writeBoard(env.vault, [
      {
        kind: "card-defer",
        body: { card: card.id, until: "2026-06-21", seen: { lifecycle: [card.record.id] } },
      },
    ]);
    expect(
      identities(localBoard(env.vault, { kind: "common" }, { now: at("2026-06-20") })),
    ).not.toContain(card.identity);
    const before = treeState(env.storeRoot);
    const back = localBoard(env.vault, { kind: "common" }, { now: at("2026-06-21") });
    expect(itemOf(back, card.identity)?.column).toBe("doing");
    expect(treeState(env.storeRoot)).toEqual(before);
  });

  test("a card deferred until a condition stays deferred", () => {
    env = makeStoreEnv("o2b-ready-defer-condition-");
    const card = created(env.vault, "Some day card");
    writeBoard(env.vault, [
      {
        kind: "card-defer",
        body: { card: card.id, condition: "after the move", seen: { lifecycle: [card.record.id] } },
      },
    ]);
    expect(
      identities(localBoard(env.vault, { kind: "common" }, { now: at("2027-06-19") })),
    ).not.toContain(card.identity);
  });
});

describe("collisions", () => {
  test("two accepted visible items of one debtor due the same day name each other", () => {
    env = makeStoreEnv("o2b-ready-collide-");
    writeSource(env.vault);
    const p = pledge(env.vault, "Send the draft", "2026-06-25");
    const card = created(env.vault, "Renew the house policy", { due: "2026-06-25" });
    const answer = localBoard(env.vault);
    expect(itemOf(answer, card.identity)?.conflict).toEqual({
      note: "also due that day",
      with: [`pledge:${p}`],
    });
    expect(itemOf(answer, `pledge:${p}`)?.conflict).toEqual({
      note: "also due that day",
      with: [card.identity],
    });
  });

  test("different debtors, undated items and Inbox candidates never collide", () => {
    env = makeStoreEnv("o2b-ready-no-collide-");
    const mine = created(env.vault, "Mine", { due: "2026-06-25" });
    const theirs = created(env.vault, "Theirs", { due: "2026-06-25", debtor: "agent:helper" });
    const candidate = created(env.vault, "Candidate", { due: "2026-06-25", column: "inbox" });
    const undatedA = created(env.vault, "Undated A");
    const undatedB = created(env.vault, "Undated B");
    const answer = localBoard(env.vault);
    for (const card of [mine, theirs, candidate, undatedA, undatedB]) {
      expect(itemOf(answer, card.identity)?.conflict).toBeNull();
    }
  });
});

describe("waiting", () => {
  test("a Waiting move without a condition is refused", () => {
    env = makeStoreEnv("o2b-ready-waiting-refused-");
    const card = created(env.vault, "Card");
    const answer = writeBoardRecords(env.vault, [move(card.id, "waiting", card.record.id)], {
      source: OWN_STORE,
      channel: "cli",
      boardHost: BOARD_HOST,
    });
    expect(answer).toMatchObject({ refused: "malformed", field: "waiting_for" });
  });

  test("a move from Waiting back to To do clears the condition", () => {
    env = makeStoreEnv("o2b-ready-waiting-clear-");
    const card = created(env.vault, "Card");
    const [waited] = writeBoard(env.vault, [
      move(card.id, "waiting", card.record.id, { waiting_for: "the invoice", waiting_on: "other" }),
    ]);
    expect(itemOf(localBoard(env.vault), card.identity)).toMatchObject({
      column: "waiting",
      waitingFor: "the invoice",
    });
    writeBoard(env.vault, [move(card.id, "todo", waited!.id)]);
    expect(itemOf(localBoard(env.vault), card.identity)).toMatchObject({
      column: "todo",
      waitingFor: null,
      waitingOn: null,
    });
  });

  test("an agent's move to Waiting for a missing credential with waiting_on user is in waitingOn", () => {
    env = makeStoreEnv("o2b-ready-waiting-user-");
    const card = created(env.vault, "Deploy the site");
    writeBoard(
      env.vault,
      [
        move(card.id, "waiting", card.record.id, {
          waiting_for: "the deploy key from the user",
          waiting_on: "user",
        }),
      ],
      "mcp",
    );
    expect(itemOf(localBoard(env.vault), card.identity)?.waitingOn).toBe("user");
  });

  test("a placement of a pledge in Waiting carries the condition and waiting_on, no title, on this device", () => {
    env = makeStoreEnv("o2b-ready-waiting-pledge-");
    writeSource(env.vault);
    const p = pledge(env.vault, "Send the draft", "2026-06-25");
    writeBoard(env.vault, [
      placement(`pledge:${p}`, "waiting", { waiting_for: "the figures", waiting_on: "other" }),
    ]);
    expect(itemOf(localBoard(env.vault), `pledge:${p}`)).toMatchObject({
      column: "waiting",
      waitingFor: "the figures",
      waitingOn: "other",
      ready: false,
    });
    const records = boardRecords(env.storeRoot, "private");
    expect(records.map((r) => r.device)).toEqual(["dev-a"]);
    const body = records[0]!.record.body;
    for (const key of ["title", "due", "fulfilled", "completions"])
      expect(body).not.toHaveProperty(key);
    expect(JSON.stringify(body)).not.toContain("Send the draft");
    expect(boardRecords(env.storeRoot, "shared")).toEqual([]);
  });
});
