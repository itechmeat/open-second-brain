import { TEST_DREAM } from "../../helpers/board-dream.ts";
import { testPlace } from "../../helpers/dream-place.ts";
/**
 * The board's queue operations (task-board WP14 14.1b, 14.1c; design D8,
 * D8.1, D29 I2, L1, L7): the production of `board-candidates` over the
 * scan ledger, every board item private and naming this device, and what a
 * queue item holds of a session and of the board.
 *
 * The answer's apply, its checks and its bounds:
 * `dream-operations-answer.test.ts`.
 */
import { afterEach, describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { readLocal } from "../../../src/core/board/action-writes.ts";
import { produceBoardItem } from "../../../src/core/board/board-item-spec.ts";
import { runBoardDreamStep } from "../../../src/core/board/dream-step.ts";
import { scanLedgerPath, writeScanLedger } from "../../../src/core/board/scan-ledger.ts";
import { takeDreamOwner } from "../../../src/core/dream/owner/owner.ts";
import { dreamWorkOperation } from "../../../src/core/dream/queue/operations.ts";
import type { DreamWorkContext } from "../../../src/core/dream/index.ts";
import { MissingOperationError } from "../../../src/core/paths/index.ts";
import {
  approveWork,
  applyAccepted,
  cancelWork,
  dreamQueueOn,
  queueStatusAt,
} from "../../../src/core/dream/queue/queue.ts";
import { waitingByOperation } from "../../../src/core/dream/queue/status-view.ts";
import { dreamWorkBodyRejection } from "../../../src/core/dream/queue/records.ts";
import { DREAM_WORK_ITEM_KIND } from "../../../src/core/dream/queue/constants.ts";
import { BOARD_HOST } from "../../../src/core/install/board-host.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { SETTING_SET_KIND } from "../../../src/core/store/constants.ts";
import { gitSandbox } from "../brain/git/fixtures/layouts.ts";
import { ok } from "./fixtures/actions.ts";
import { seedSessions } from "./fixtures/capture-health.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import {
  applyWithReads,
  boardPass,
  CANDIDATES,
  fakeAgent,
  filesText,
  itemsOf,
  ledgerOf,
  opsEnv,
  plainTurns,
  queueOf,
  quote,
  ROUTE,
  SAME,
  writeLog,
  type OpsEnv,
} from "./fixtures/dream-operations.ts";
import { liveRequest, readsOf } from "./fixtures/dream.ts";
import { card, topic, topicStatus } from "./fixtures/projection.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { testDreamStatus } from "../../helpers/dream-operations.ts";
import { TEST_WORK } from "../../helpers/dream-queue-fixtures.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: OpsEnv | undefined;
const restores: Array<() => void> = [];
afterEach(() => {
  for (const restore of restores.splice(0).toReversed()) restore();
  setSystemTime();
  env?.d.e.cleanup();
  env = undefined;
});

const setup = (prefix: string, options: Parameters<typeof opsEnv>[1] = {}): OpsEnv =>
  (env = opsEnv(prefix, options));

/** Seed the ledger: `path` covered up to turn `completed`, no open offer. */
function seedCompleted(e: OpsEnv, path: string, completed: number): void {
  writeScanLedger(e.store().storeId, { entries: { [path]: { completed, outstanding: null } } });
}

/** Eleven turns, 0 to 10, the user's request at turn 6. */
function elevenTurns() {
  const turns = plainTurns(11);
  turns[6] = { role: "user", text: "Please remind me to renew the passport before the trip" };
  return turns;
}

const RENEW = {
  title: "Renew the passport",
  quotes: [quote(6, "remind me to renew the passport")],
};

/** The fake agent answers every candidates item with `candidates`; the executor's answers. */
const answerWith = async (e: OpsEnv, candidates: unknown[]) =>
  (await fakeAgent(e, () => ({ candidates }))).map((r) => r.result);

/** The cards of this device's board, by title. */
const cardsByTitle = (e: OpsEnv) =>
  new Map(
    [...readLocal(e.store(), BOARD_TOPICS.foldTopics).fold.cards.values()].map((c) => [c.title, c]),
  );

describe("the production of board-candidates over the ledger (14.1b)", () => {
  test("one item per admitted log with turns after its completed turn and no open offer: private, naming this device; a log of another workspace gets none and is withheld", async () => {
    const e = setup("o2b-ops-one-");
    const mine = writeLog(e, "s-mine", plainTurns(5));
    writeLog(e, "s-other", plainTurns(3), join(e.d.e.parent, "elsewhere"));
    const result = await boardPass(e);
    expect(result.withheldLogs).toBe(1);
    const items = itemsOf(e);
    expect(items.map((i) => [i.body.subject, i.body.occurrence, i.partition])).toEqual([
      [mine, "0-4", "private"],
    ]);
    expect(items[0]!.body.payload["device"]).toBe(e.store().device);
    expect(ledgerOf(e, mine)?.outstanding).toEqual(
      expect.objectContaining({ item: items[0]!.id, from: 0, to: 4 }),
    );
  });

  test("the reviewer's sequence (finding 8 of the fifth acceptance review): turns 1 to 10 offered, turn 11 appended before the answer, the recheck keeps the item current, the request of turn 6 becomes a candidate, the range completes at 10 and the next pass offers turn 11 alone", async () => {
    const e = setup("o2b-ops-reviewer-");
    const path = writeLog(e, "s-1", elevenTurns());
    seedCompleted(e, path, 0);
    await boardPass(e);
    const [first] = itemsOf(e);
    expect(first!.body.occurrence).toBe("1-10");
    writeLog(e, "s-1", [...elevenTurns(), ...plainTurns(1, 11)]);
    const answered = await answerWith(e, [RENEW]);
    expect(answered).toEqual([expect.objectContaining({ status: "accepted" })]);
    expect(itemsOf(e).map((i) => [i.id, i.state])).toEqual([[first!.id, "accepted"]]);
    await applyWithReads(e);
    expect(cardsByTitle(e).get("Renew the passport")?.state).toBe("inbox");
    await boardPass(e);
    const after = itemsOf(e);
    expect(after.map((i) => [i.body.occurrence, i.state])).toEqual([
      ["1-10", "finished"],
      ["11-11", "waiting"],
    ]);
    expect(ledgerOf(e, path)).toEqual({
      completed: 10,
      outstanding: expect.objectContaining({ item: after[1]!.id, from: 11, to: 11 }),
    });
  });

  test("an item cancelled because a turn inside its range changed: no successor, the offer cleared, completed kept, and the next pass offers the range again under a new item id", async () => {
    const e = setup("o2b-ops-changed-");
    const path = writeLog(e, "s-1", plainTurns(5));
    await boardPass(e);
    const [first] = itemsOf(e);
    const turns = plainTurns(5);
    turns[2] = { role: "user", text: "Turn 2 rewritten by the host" };
    writeLog(e, "s-1", turns);
    // The fake agent's take rechecks the item: its input changed.
    expect(await fakeAgent(e, () => ({ candidates: [] }))).toEqual([]);
    const [closed] = itemsOf(e);
    expect(closed!.closed).toEqual({ reason: "cancelled", note: "subject gone", successor: null });
    expect(itemsOf(e).length).toBe(1);
    await boardPass(e);
    const after = itemsOf(e);
    expect(after.length).toBe(2);
    expect(after[1]!.id).not.toBe(first!.id);
    expect(after[1]!.body.occurrence).toBe("0-4");
    expect(ledgerOf(e, path)).toEqual({
      completed: null,
      outstanding: expect.objectContaining({ item: after[1]!.id, from: 0, to: 4 }),
    });
  });

  test("finding 4 of the closure check: turns 1 to 10 cancelled without their bytes changing, by a person and by a recheck that found the log gone for a moment, are offered again under 1-10/return-1, then 1-10/return-2, whose answer completes the range; every occurrence is a string the queue accepts", async () => {
    const e = setup("o2b-ops-return-");
    const path = writeLog(e, "s-1", elevenTurns());
    seedCompleted(e, path, 0);
    await boardPass(e);
    const [first] = itemsOf(e);
    cancelWork(queueOf(e), first!.id, "not now");
    await boardPass(e);
    const second = itemsOf(e)[1]!;
    expect(second.body.occurrence).toBe("1-10/return-1");
    expect(second.id).not.toBe(first!.id);
    // The log is gone for a moment: the take's recheck closes the item, subject gone.
    const kept = readFileSync(path);
    renameSync(path, `${path}.away`);
    expect(await fakeAgent(e, () => ({ candidates: [] }))).toEqual([]);
    renameSync(`${path}.away`, path);
    expect(readFileSync(path).equals(kept)).toBe(true);
    expect(itemsOf(e)[1]!.closed?.note).toBe("subject gone");
    await boardPass(e);
    const third = itemsOf(e)[2]!;
    expect(third.body.occurrence).toBe("1-10/return-2");
    await answerWith(e, []);
    await boardPass(e);
    expect(itemsOf(e)[2]!.state).toBe("finished");
    expect(ledgerOf(e, path)).toEqual({ completed: 10, outstanding: null });
    for (const item of itemsOf(e)) {
      expect(typeof item.body.occurrence).toBe("string");
      expect(dreamWorkBodyRejection(DREAM_WORK_ITEM_KIND, { ...item.body })).toBeNull();
    }
  });

  test("a crash after the return-1 item was produced and before the ledger recorded it produces no return-2 item: the open id is the outstanding offer", async () => {
    const e = setup("o2b-ops-crash-return-");
    const path = writeLog(e, "s-1", elevenTurns());
    seedCompleted(e, path, 0);
    await boardPass(e);
    cancelWork(queueOf(e), itemsOf(e)[0]!.id, "not now");
    const before = readFileSync(scanLedgerPath(e.store().storeId));
    await boardPass(e);
    const reopened = itemsOf(e)[1]!;
    expect(reopened.body.occurrence).toBe("1-10/return-1");
    // The ledger's write of that pass is lost.
    writeFileSync(scanLedgerPath(e.store().storeId), before);
    await boardPass(e);
    expect(itemsOf(e).map((i) => i.body.occurrence)).toEqual(["1-10", "1-10/return-1"]);
    expect(ledgerOf(e, path)?.outstanding?.item).toBe(reopened.id);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "the queue's fold not whole (POSIX only): with the dream-work shard unreadable the pass clears no offer and produces no item, a log with no offer included",
    async () => {
      const e = setup("o2b-ops-unread-queue-");
      const path = writeLog(e, "s-1", plainTurns(5));
      await boardPass(e);
      cancelWork(queueOf(e), itemsOf(e)[0]!.id, "not now");
      writeLog(e, "s-2", plainTurns(3));
      const ledgerBefore = readFileSync(scanLedgerPath(e.store().storeId), "utf8");
      const shardDir = join(e.d.e.storeRoot, "private", "dream-work", e.store().device);
      const shard = join(shardDir, readdirSync(shardDir)[0]!);
      chmodSync(shard, 0o000);
      restores.push(() => chmodSync(shard, 0o600));
      await boardPass(e);
      expect(readFileSync(scanLedgerPath(e.store().storeId), "utf8")).toBe(ledgerBefore);
      chmodSync(shard, 0o600);
      expect(itemsOf(e).length).toBe(1);
      expect(ledgerOf(e, path)?.outstanding).not.toBeNull();
    },
  );

  test("an answer ended as rejected:quote-missing completes its range as an applied one does: finished, nothing written, nothing offered again", async () => {
    const e = setup("o2b-ops-rejected-");
    const path = writeLog(e, "s-1", plainTurns(5));
    await boardPass(e);
    await answerWith(e, [
      { title: "Water the plants", quotes: [quote(0, "water the plants daily")] },
    ]);
    await boardPass(e);
    const [item] = itemsOf(e);
    expect(item!.state).toBe("finished");
    expect(item!.applied?.effects).toEqual(["rejected:quote-missing"]);
    expect(cardsByTitle(e).size).toBe(0);
    expect(ledgerOf(e, path)).toEqual({ completed: 4, outstanding: null });
    await boardPass(e);
    expect(itemsOf(e).length).toBe(1);
  });

  test("a crash after the item was produced and before its answer leaves the offer outstanding: no second item while it is open", async () => {
    const e = setup("o2b-ops-open-");
    const path = writeLog(e, "s-1", plainTurns(5));
    await boardPass(e);
    const entry = ledgerOf(e, path);
    writeLog(e, "s-1", plainTurns(7));
    await boardPass(e);
    await boardPass(e);
    expect(itemsOf(e).length).toBe(1);
    expect(ledgerOf(e, path)).toEqual(entry);
  });

  test("a crash after the apply and before the reconciliation: the next pass completes the range and offers nothing twice", async () => {
    const e = setup("o2b-ops-crash-apply-");
    const path = writeLog(e, "s-1", plainTurns(5));
    await boardPass(e);
    await answerWith(e, []);
    await applyWithReads(e);
    expect(ledgerOf(e, path)?.outstanding).not.toBeNull();
    await boardPass(e);
    expect(ledgerOf(e, path)).toEqual({ completed: 4, outstanding: null });
    expect(itemsOf(e).length).toBe(1);
  });

  test("a log longer than the payload bound is offered in consecutive ranges; completed never passes the last turn of an applied offer", async () => {
    const e = setup("o2b-ops-long-");
    const long = Array.from({ length: 6 }, (_, i) => ({
      role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
      text: `Long turn ${i} `.padEnd(25_000, "w"),
    }));
    const path = writeLog(e, "s-1", long);
    const ranges: string[] = [];
    for (let i = 0; i < 3; i++) {
      // oxlint-disable-next-line no-await-in-loop -- one pass after another
      await boardPass(e);
      const open = itemsOf(e).at(-1)!;
      ranges.push(open.body.occurrence);
      expect(ledgerOf(e, path)?.completed).toBe(i === 0 ? null : i * 2 - 1);
      // oxlint-disable-next-line no-await-in-loop -- one range answered before the next pass
      await answerWith(e, []);
    }
    await boardPass(e);
    expect(ranges).toEqual(["0-1", "2-3", "4-5"]);
    expect(ledgerOf(e, path)).toEqual({ completed: 5, outstanding: null });
  });

  test("an answer held for review under dream.apply_drafts: review keeps the offer outstanding and open, and no new item is produced until it is approved", async () => {
    const e = setup("o2b-ops-review-");
    appendRecord(e.store(), {
      partition: "shared",
      stream: "settings",
      kind: SETTING_SET_KIND,
      agent: "o2b",
      body: { authority: "human", key: "dream.apply_drafts", value: "review" },
    });
    const path = writeLog(e, "s-1", plainTurns(5));
    await boardPass(e);
    await answerWith(e, []);
    writeLog(e, "s-1", plainTurns(7));
    await boardPass(e);
    const [held] = itemsOf(e);
    expect(held!.state).toBe("awaiting-review");
    expect(itemsOf(e).length).toBe(1);
    expect(ledgerOf(e, path)?.outstanding?.item).toBe(held!.id);
    approveWork(queueOf(e), held!.id);
    await boardPass(e);
    expect(itemsOf(e).map((i) => [i.body.occurrence, i.state])).toEqual([
      ["0-4", "finished"],
      ["5-6", "waiting"],
    ]);
  });

  test("the payload the agent is served holds the user and assistant turns with their indexes and no tool output, and the stored payload no turn at all: a tool result that prints a board is in neither", async () => {
    const e = setup("o2b-ops-payload-");
    const board = "## Ready on the board zqtoolboardzq c-12345678 Water the plants";
    writeLog(e, "s-1", [
      { role: "user", text: "Show me the board please" },
      { role: "tool", text: board },
      { role: "assistant", text: "Here is what is ready today" },
    ]);
    await boardPass(e);
    const stored = itemsOf(e)[0]!.body.payload;
    expect(stored["turns"]).toBeUndefined();
    const [handed] = await fakeAgent(e, () => undefined);
    const payload = handed!.item["payload"] as Record<string, unknown>;
    expect(payload["turns"]).toEqual([
      { index: 0, role: "user", text: "Show me the board please" },
      { index: 2, role: "assistant", text: "Here is what is ready today" },
    ]);
    expect(JSON.stringify(payload)).not.toContain("zqtoolboardzq");
    expect(JSON.stringify(stored)).not.toContain("zqtoolboardzq");
  });
});

describe("every board item is private and of this device (14.1b; design D29 I2, L1, L7)", () => {
  test("items of the three operations are in the private partition and name this device, and a second production of the same log, pair or route queues nothing new", async () => {
    const e = setup("o2b-ops-three-");
    writeLog(e, "s-1", plainTurns(3));
    const a = card(e.d.e.vault, "Fix the garden gate latch");
    const b = card(e.d.e.vault, "Fix the garden gate hinge");
    const t = topic("Garden gate repairs", "personal");
    const fold = readLocal(e.store(), BOARD_TOPICS.foldTopics).fold;
    const idOf = (identity: string) =>
      [...fold.cards.values()].find((c) => c.identity === identity)!.id;
    const pair = [idOf(a), idOf(b)].toSorted().join("|");
    const route = `${idOf(a)}|${t}`;
    for (let i = 0; i < 2; i++) {
      // oxlint-disable-next-line no-await-in-loop -- one pass after another
      await boardPass(e);
      produceBoardItem(e.store(), {
        topics: BOARD_TOPICS,
        dream: TEST_DREAM,
        place: testPlace(),
        vault: e.d.e.vault,
        operation: SAME,
        subject: pair,
      });
      produceBoardItem(e.store(), {
        topics: BOARD_TOPICS,
        dream: TEST_DREAM,
        place: testPlace(),
        vault: e.d.e.vault,
        operation: ROUTE,
        subject: route,
      });
    }
    // The pass asks about every pair and route too (14.1e): one item a subject.
    const named: Record<string, string> = { [CANDIDATES]: "", [SAME]: pair, [ROUTE]: route };
    for (const operation of [CANDIDATES, SAME, ROUTE]) {
      const subjects = itemsOf(e, operation).map((i) => i.body.subject);
      expect(new Set(subjects).size).toBe(subjects.length);
      expect(subjects.filter((s) => !named[operation] || s === named[operation]).length).toBe(1);
      for (const item of itemsOf(e, operation)) {
        expect([item.partition, item.body.payload["device"]]).toEqual([
          "private",
          e.store().device,
        ]);
      }
    }
  });

  test("the census: no module of src/core/board/ other than board-item-spec.ts calls produceWork or produceWorkBatch, and every call there is made by produceBoardItem after boardItemSpec", () => {
    const dir = join(import.meta.dir, "..", "..", "..", "src", "core", "board");
    const callers = readdirSync(dir)
      .filter((name) => name.endsWith(".ts"))
      .filter((name) => /\bproduceWork(Batch)?\(/u.test(readFileSync(join(dir, name), "utf8")));
    expect(callers).toEqual(["board-item-spec.ts"]);
    const text = readFileSync(join(dir, "board-item-spec.ts"), "utf8");
    const producer = text.slice(text.indexOf("export function produceBoardItem("));
    const body = producer.slice(0, producer.indexOf("\n}\n"));
    expect(text.match(/\bproduceWork(Batch)?\(/gu)?.length).toBe(1);
    expect(body).toMatch(/\bproduceWork\(/u);
    expect(body.indexOf("boardItemSpec(")).toBeGreaterThan(-1);
    expect(body.indexOf("boardItemSpec(")).toBeLessThan(body.indexOf("produceWork("));
  });
});

/** Two To do cards of one project, a topic sharing their words; the cards' ids and the topic's. */
function cardsAndTopic(e: OpsEnv) {
  const a = card(e.d.e.vault, "Fix the garden gate latch");
  const b = card(e.d.e.vault, "Fix the garden gate hinge");
  const t = topic("Garden gate repairs", "personal");
  const fold = readLocal(e.store(), BOARD_TOPICS.foldTopics).fold;
  const idOf = (identity: string) =>
    [...fold.cards.values()].find((c) => c.identity === identity)!.id;
  return { a, b, t, pair: [idOf(a), idOf(b)].toSorted().join("|"), route: `${idOf(a)}|${t}` };
}

const contextOf = (e: OpsEnv) => ({
  store: e.store(),
  place: testPlace(),
  vault: e.d.e.vault,
  now: Date.now(),
  work: TEST_WORK,
  boardTopics: BOARD_TOPICS,
});

describe("the recheck, the device rule and the apply of the board operations (14.1c)", () => {
  test.each(["board-candidates", "board-same", "board-route"])(
    "a queue made without the topic reads is refused by name before %s reads anything",
    (operation) => {
      const e = setup("o2b-ops-no-topics-");
      const { boardTopics: _left, ...lacking } = contextOf(e);
      const item = { body: { operation, payload: {} } } as unknown as Parameters<
        NonNullable<ReturnType<typeof dreamWorkOperation>>["currentInput"]
      >[0];
      const reread = (context: DreamWorkContext) =>
        dreamWorkOperation(operation)!.currentInput(item, context);
      expect(() => reread(lacking)).toThrow(MissingOperationError);
      expect(() =>
        reread({ ...lacking, boardTopics: { foldTopics: BOARD_TOPICS.foldTopics } as never }),
      ).toThrow("readTopicsOf");
    },
  );

  test("each operation's currentInput answers the unchanged input while nothing changed and null once its card or its log changed; the take's recheck then cancels each item, subject gone, with no successor", async () => {
    const e = setup("o2b-ops-recheck-");
    const { a, pair, route } = cardsAndTopic(e);
    writeLog(e, "s-1", plainTurns(3));
    await boardPass(e);
    produceBoardItem(e.store(), {
      topics: BOARD_TOPICS,
      dream: TEST_DREAM,
      place: testPlace(),
      vault: e.d.e.vault,
      operation: SAME,
      subject: pair,
    });
    produceBoardItem(e.store(), {
      topics: BOARD_TOPICS,
      dream: TEST_DREAM,
      place: testPlace(),
      vault: e.d.e.vault,
      operation: ROUTE,
      subject: route,
    });
    // The pass also asks about card b's route (14.1e): this test's items are named by subject.
    const of = (op: string, s: string) => itemsOf(e, op).find((i) => i.body.subject === s)!;
    const items = [itemsOf(e, CANDIDATES)[0]!, of(SAME, pair), of(ROUTE, route)];
    for (const item of items) {
      const operation = dreamWorkOperation(item.body.operation)!;
      expect(operation.currentInput(item, contextOf(e))).toEqual({
        input_hash: item.body.input_hash,
      });
    }
    ok(e.d.e.vault, { action: "edit", id: a, title: "Fix the garden gate latch today" });
    const turns = plainTurns(3);
    turns[1] = { role: "assistant", text: "Turn 1 rewritten" };
    writeLog(e, "s-1", turns);
    for (const item of items) {
      expect(dreamWorkOperation(item.body.operation)!.currentInput(item, contextOf(e))).toBeNull();
    }
    // Only card b's route, unchanged, is handed; the three changed items, and none else, are closed.
    const handed = await fakeAgent(e, () => undefined, [CANDIDATES, SAME, ROUTE]);
    const others = itemsOf(e, ROUTE).filter((i) => i.body.subject !== route);
    expect(handed.map((h) => h.item["id"])).toEqual(others.map((i) => i.id));
    const gone = { reason: "cancelled" as const, note: "subject gone", successor: null };
    const closed = [CANDIDATES, SAME, ROUTE]
      .flatMap((op) => itemsOf(e, op))
      .filter((i) => i.closed);
    expect(closed.map((i) => [i.id, i.closed])).toEqual(items.map((i) => [i.id, gone]));
  });

  test("the device rule (design L7, lead ruling on the report of WP14's second part, part B, and on the report of its third part, part A point 2): items another device produced, on a store opened as this device that holds the private partition and owns the dream: a waiting one is neither leased, served nor rechecked and stays waiting, an accepted one stays accepted with no record written for it, and this device's board shards hold nothing of them; the producing device's next pass applies the accepted one", async () => {
    const e = setup("o2b-ops-device-");
    writeLog(e, "s-1", plainTurns(3));
    await boardPass(e);
    await answerWith(e, []);
    // The second log's item is produced by the step alone: the first stays accepted.
    writeLog(e, "s-2", plainTurns(3));
    runBoardDreamStep({
      topics: BOARD_TOPICS,
      dream: TEST_DREAM,
      boardHost: BOARD_HOST,
      place: testPlace(),
      vault: e.d.e.vault,
      store: e.store(),
      nowMs: Date.now(),
      owned: true,
      reads: await readsOf(e.d),
    });
    const [answered, waiting] = itemsOf(e);
    expect(itemsOf(e).map((i) => i.state)).toEqual(["accepted", "waiting"]);
    const own = e.store().device;
    const other = own === "dev-b" ? "dev-c" : "dev-b";
    // The device id stays switched across the awaits below; `restores` puts it back.
    const previous = process.env["O2B_DEVICE_ID"];
    const restore = () => {
      if (previous === undefined) delete process.env["O2B_DEVICE_ID"];
      else process.env["O2B_DEVICE_ID"] = previous;
    };
    restores.push(restore);
    process.env["O2B_DEVICE_ID"] = other;
    const store = e.store();
    expect(store.device).toBe(other);
    takeDreamOwner(store, "claude", { writer: "o2b", authority: "human", force: true });
    expect(await fakeAgent(e, () => ({ candidates: [] }))).toEqual([]);
    const there = await applyWithReads(e);
    expect([there.applied, there.failed]).toEqual([[], []]);
    expect(itemsOf(e).map((i) => [i.id, i.state, i.applied?.effects])).toEqual([
      [answered!.id, "accepted", undefined],
      [waiting!.id, "waiting", undefined],
    ]);
    expect(itemsOf(e)[1]!.lease).toBeNull();
    const shard = join(e.d.e.storeRoot, "private", "dream-work", other);
    expect(filesText(shard)).not.toContain(answered!.id);
    expect(existsSync(join(e.d.e.storeRoot, "private", "board", other))).toBe(false);
    // Back on the producing device: its next pass applies the accepted answer.
    restore();
    expect(e.store().device).toBe(own);
    takeDreamOwner(e.store(), "claude", { writer: "o2b", authority: "human", force: true });
    const here = await applyWithReads(e);
    expect(here.applied).toEqual([answered!.id]);
    expect([itemsOf(e)[0]!.state, itemsOf(e)[0]!.applied?.effects]).toEqual(["finished", []]);
  });

  test("finding 1 of the first post-cut check, end to end: a board-same and a board-route item are waiting for the agent in the status view, never no-executor; the fake agent answers them through the MCP dream executor, and the next pass applies them: a merge proposal on both cards, the card's topic set by rule", async () => {
    const e = setup("o2b-ops-questions-");
    const { a, b, t, pair, route } = cardsAndTopic(e);
    produceBoardItem(e.store(), {
      topics: BOARD_TOPICS,
      dream: TEST_DREAM,
      place: testPlace(),
      vault: e.d.e.vault,
      operation: SAME,
      subject: pair,
    });
    produceBoardItem(e.store(), {
      topics: BOARD_TOPICS,
      dream: TEST_DREAM,
      place: testPlace(),
      vault: e.d.e.vault,
      operation: ROUTE,
      subject: route,
    });
    const status = queueStatusAt(e.d.e.storeRoot, { device: e.store().device });
    const groups = waitingByOperation(status, {
      decisions: testDreamStatus.decisions,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      place: testPlace(e.d.e.configPath),
      env: {},
    });
    for (const op of [SAME, ROUTE]) {
      const group = groups.find((g) => g.operation === op)!;
      expect({ use: group.use, reasons: group.reasons }).toEqual({
        use: null,
        reasons: { "no-agent": 1 },
      });
    }
    const answered = await fakeAgent(e, (item) => (item["operation"] === SAME ? "same" : "yes"), [
      SAME,
      ROUTE,
    ]);
    expect(answered.map((r) => r.result?.["status"])).toEqual(["accepted", "accepted"]);
    await boardPass(e);
    const cards = new Map(
      [...readLocal(e.store(), BOARD_TOPICS.foldTopics).fold.cards.values()].map((c) => [
        c.identity,
        c,
      ]),
    );
    for (const id of [a, b]) {
      expect(cards.get(id)!.proposals.map((p) => p.proposal)).toContain("merge");
    }
    expect(cards.get(a)!.topic).toBe(t);
    expect(cards.get(b)!.topic).toBeNull();
    expect(itemsOf(e, SAME)[0]!.state).toBe("finished");
    expect(itemsOf(e, ROUTE)[0]!.state).toBe("finished");
  });

  test("finding 1 of the closure review, end to end: a session of the unlinked repository app, its request captured live; the pass offers the log in the private partition, the agent's answer is stored there, and the candidate joins or stands beside the captured card on this device's board, in Inbox of app", async () => {
    const e = setup("o2b-ops-closure-");
    const sb = gitSandbox("o2b-ops-closure-git-");
    restores.push(() => sb.cleanup());
    const app = sb.repo("app");
    seedSessions(e.d.e, [{ id: "s-app", hooks: true, ago: 0, summary: false }]);
    writeLog(
      e,
      "s-app",
      [
        { role: "user", text: "Please remind me to buy a birthday present for Sam" },
        { role: "assistant", text: "I will put it on the board" },
      ],
      app,
    );
    liveRequest(
      e.d.e.vault,
      "Buy a birthday present",
      "remind me to buy a birthday present",
      "s-app",
    );
    await boardPass(e);
    const [item] = itemsOf(e);
    expect([item!.partition, item!.body.payload["project"]]).toEqual(["private", "app"]);
    await answerWith(e, [
      {
        title: "Buy a birthday present",
        quotes: [quote(0, "remind me to buy a birthday present")],
      },
    ]);
    expect(filesText(join(e.d.e.storeRoot, "shared"))).not.toContain("birthday");
    await applyWithReads(e);
    expect(itemsOf(e)[0]!.applied?.effects).not.toContain("rejected:quote-missing");
    const cards = [...readLocal(e.store(), BOARD_TOPICS.foldTopics).fold.cards.values()].filter(
      (c) => c.title.includes("birthday present"),
    );
    const checked = cards.flatMap((c) =>
      c.evidence.filter((ev) => ev.entry.checked && ev.entry.session === "s-app"),
    );
    expect(checked.length).toBeGreaterThan(0);
    const fromDream = cards.find((c) => c.evidence.some((ev) => ev.entry.checked));
    expect(fromDream!.state === "inbox" ? fromDream!.project : "joined").toBe(
      fromDream!.state === "inbox" ? "app" : "joined",
    );
    expect(readdirSync(join(e.d.e.storeRoot, "private", "board"))).toEqual([e.store().device]);
  });

  test("an accepted board-candidates answer on a store opened without the private partition: applyAccepted reads none of it, writes nothing and records no attempt; the item stays accepted for a store that holds it", async () => {
    const e = setup("o2b-ops-unheld-apply-");
    writeLog(e, "s-1", elevenTurns());
    await boardPass(e);
    await answerWith(e, [RENEW]);
    // The same store as a machine sees it that holds the shared partition only.
    const shared = { ...e.store(), partitions: new Set(["shared"] as const) };
    const result = applyAccepted(
      dreamQueueOn(shared, {
        place: testPlace(),
        vault: e.d.e.vault,
        writer: "o2b",
        boardHost: BOARD_HOST,
        boardTopics: BOARD_TOPICS,
      }),
    );
    expect(result).toEqual({ applied: [], failed: [] });
    expect(itemsOf(e)[0]!.state).toBe("accepted");
    expect(itemsOf(e)[0]!.attempts).toBe(0);
    expect(cardsByTitle(e).size).toBe(0);
    // A store that holds the private partition, opened as another device that owns the
    // dream: only the device rule keeps the item from it (review of WP14, ruling 11).
    const own = e.store().device;
    const other = own === "dev-b" ? "dev-c" : "dev-b";
    const previous = process.env["O2B_DEVICE_ID"];
    const restore = () => {
      if (previous === undefined) delete process.env["O2B_DEVICE_ID"];
      else process.env["O2B_DEVICE_ID"] = previous;
    };
    restores.push(restore);
    process.env["O2B_DEVICE_ID"] = other;
    takeDreamOwner(e.store(), "claude", { writer: "o2b", authority: "human", force: true });
    expect([e.store().device, e.store().partitions.has("private")]).toEqual([other, true]);
    const there = applyAccepted(
      dreamQueueOn(e.store(), {
        place: testPlace(),
        vault: e.d.e.vault,
        writer: "o2b",
        boardHost: BOARD_HOST,
        boardTopics: BOARD_TOPICS,
      }),
    );
    expect(there).toEqual({ applied: [], failed: [] });
    expect([itemsOf(e)[0]!.state, itemsOf(e)[0]!.attempts]).toEqual(["accepted", 0]);
    restore();
    takeDreamOwner(e.store(), "claude", { writer: "o2b", authority: "human", force: true });
    await applyWithReads(e);
    expect(itemsOf(e)[0]!.state).toBe("finished");
  });

  test("reads made for one store are not applied to an item of another: the item stays accepted and nothing is written, until reads of its own store are given", async () => {
    const e = setup("o2b-ops-other-store-");
    writeLog(e, "s-1", elevenTurns());
    await boardPass(e);
    await answerWith(e, [RENEW]);
    const [item] = itemsOf(e);
    expect(item!.state).toBe("accepted");
    const reads = await readsOf(e.d);
    expect(reads.applied?.has(item!.id)).toBe(true);
    applyAccepted(queueOf(e), { boardReads: { ...reads, storeId: "another-store" } });
    expect(itemsOf(e)[0]!.state).toBe("accepted");
    expect(cardsByTitle(e).has("Renew the passport")).toBe(false);
    applyAccepted(queueOf(e), { boardReads: reads });
    expect(itemsOf(e)[0]!.state).toBe("finished");
    expect(cardsByTitle(e).has("Renew the passport")).toBe(true);
  });

  test("every operation of the board checks its input itself, so a pass leaves the refusal to its apply", () => {
    for (const operation of [CANDIDATES, SAME, ROUTE]) {
      expect(dreamWorkOperation(operation)?.checksInputItself).toBe(true);
    }
  });

  test("a stale board-route answer ends rejected:stale with nothing written: the card retitled between the answer and the apply, or the topic closed", async () => {
    for (const change of ["retitle", "close"] as const) {
      const e = setup(`o2b-ops-stale-${change}-`);
      const { a, t, route } = cardsAndTopic(e);
      produceBoardItem(e.store(), {
        topics: BOARD_TOPICS,
        dream: TEST_DREAM,
        place: testPlace(),
        vault: e.d.e.vault,
        operation: ROUTE,
        subject: route,
      });
      // oxlint-disable-next-line no-await-in-loop -- each change on its own store, one after the other
      await fakeAgent(e, () => "yes", [ROUTE]);
      if (change === "retitle") {
        ok(e.d.e.vault, { action: "edit", id: a, title: "Fix the garden gate latch today" });
      } else {
        topicStatus(t, "done");
      }
      applyAccepted(queueOf(e));
      expect(itemsOf(e, ROUTE)[0]!.applied?.effects).toEqual(["rejected:stale"]);
      const fold = readLocal(e.store(), BOARD_TOPICS.foldTopics).fold;
      expect([...fold.cards.values()].find((c) => c.identity === a)!.topic).toBeNull();
      setSystemTime();
      env?.d.e.cleanup();
      env = undefined;
    }
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "an apply that throws (this device's board shard folder made read-only, POSIX only) leaves the item accepted, and the first pass after the folder is writable again applies it once",
    async () => {
      const e = setup("o2b-ops-apply-throws-");
      card(e.d.e.vault, "A card so the board shard exists");
      writeLog(e, "s-1", elevenTurns());
      await boardPass(e);
      await answerWith(e, [RENEW]);
      const dir = join(e.d.e.storeRoot, "private", "board", e.store().device);
      const shards = readdirSync(dir).map((name) => join(dir, name));
      for (const shard of shards) chmodSync(shard, 0o444);
      chmodSync(dir, 0o555);
      restores.push(() => {
        chmodSync(dir, 0o755);
        for (const shard of shards) chmodSync(shard, 0o644);
      });
      const failed = await applyWithReads(e);
      expect(failed.applied).toEqual([]);
      expect(itemsOf(e)[0]!.state).toBe("accepted");
      chmodSync(dir, 0o755);
      for (const shard of shards) chmodSync(shard, 0o644);
      await boardPass(e);
      await boardPass(e);
      expect(itemsOf(e)[0]!.state).toBe("finished");
      expect([...cardsByTitle(e).keys()].filter((t) => t === "Renew the passport").length).toBe(1);
    },
  );

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a recheck whose read of the board or of the log is not whole (POSIX only) leaves the item open and unleased, never cancelled, and keeps it current once the read is whole again",
    async () => {
      const e = setup("o2b-ops-recheck-unread-");
      const { pair } = cardsAndTopic(e);
      const path = writeLog(e, "s-1", plainTurns(3));
      await boardPass(e);
      produceBoardItem(e.store(), {
        topics: BOARD_TOPICS,
        dream: TEST_DREAM,
        place: testPlace(),
        vault: e.d.e.vault,
        operation: SAME,
        subject: pair,
      });
      const dir = join(e.d.e.storeRoot, "private", "board", e.store().device);
      const shard = join(dir, readdirSync(dir)[0]!);
      chmodSync(shard, 0o000);
      chmodSync(path, 0o000);
      restores.push(() => {
        chmodSync(shard, 0o644);
        chmodSync(path, 0o644);
      });
      for (const op of [CANDIDATES, SAME]) {
        const item = itemsOf(e, op)[0]!;
        expect(dreamWorkOperation(op)!.currentInput(item, contextOf(e))).toEqual(
          expect.objectContaining({ unavailable: true }),
        );
      }
      expect(await fakeAgent(e, () => undefined, [CANDIDATES, SAME])).toEqual([]);
      expect(itemsOf(e, CANDIDATES)[0]!.state).toBe("waiting");
      expect(itemsOf(e, SAME)[0]!.state).toBe("waiting");
      chmodSync(shard, 0o644);
      chmodSync(path, 0o644);
      const handed = await fakeAgent(e, () => undefined, [CANDIDATES, SAME]);
      expect(handed.map((h) => h.item["operation"]).toSorted()).toEqual([CANDIDATES, SAME]);
    },
  );
});
