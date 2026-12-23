/**
 * Inbox expiry (task-board WP8 8.3; design D7.4, D29 "Readers of a fold";
 * spec board-inbox "Unaccepted candidates expire to history").
 *
 * The test's clock is set to the time the call names (`setSystemTime`,
 * reset after each test), so the writer judges the expiry record, and the
 * store stamps it, at that time, as the dream step would at that time.
 */
import { afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { chmodSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { CARD_EXPIRE_KIND, RULE_EXPIRY, BOARD_STREAM } from "../../../src/core/board/constants.ts";
import { expireInbox } from "../../../src/core/board/expire.ts";
import * as boardRead from "../../../src/core/board/read.ts";
import { readBoardFold } from "../../../src/core/board/read.ts";
import { clockFilePath } from "../../../src/core/store/clock-store.ts";
import * as dualWrite from "../../../src/core/store/dual-write.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { clockForward, DAY, humanContext, run } from "./fixtures/actions.ts";
import { boardRecords, card, treeState } from "./fixtures/projection.ts";

const { BOARD_HOST } = await openInstall().boardHost();

let env: StoreEnv | undefined;
let locked: string[] = [];
afterEach(() => {
  setSystemTime();
  for (const path of locked) chmodSync(path, 0o644);
  locked = [];
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string): StoreEnv {
  env = makeStoreEnv(prefix);
  return env;
}

function cardOf(e: StoreEnv, identity: string) {
  const read = readBoardFold(e.vault, { source: OWN_STORE });
  if ("refused" in read) throw new Error("refused");
  return [...read.fold.cards.values()].find((c) => c.identity === identity)!;
}

const expiries = (e: StoreEnv) =>
  boardRecords(e.storeRoot, "private")
    .map((r) => r.record)
    .filter((r) => r.kind === CARD_EXPIRE_KIND);

/**
 * An accepted card and an Inbox candidate whose last record, a note, is
 * five days after its creation (so a clock taken from the creation is seen),
 * and the time of that last record.
 */
function twoCards(e: StoreEnv) {
  const todo = card(e.vault, "Pay the bill");
  const inbox = card(e.vault, "Pack the books", { column: "inbox", origin: "candidate" });
  const created = cardOf(e, inbox).createdMs;
  setSystemTime(new Date(created + 5 * DAY));
  run(e.vault, { action: "note", id: inbox, progress: "two boxes packed" }, humanContext());
  const last = cardOf(e, inbox).updatedMs;
  expect(last).toBeGreaterThanOrEqual(created + 5 * DAY);
  return { inbox, todo, created, last };
}

/** Run the expiry at `nowMs`, the clock set there first. */
function expireAt(e: StoreEnv, nowMs: number) {
  setSystemTime(new Date(nowMs));
  return expireInbox(e.vault, nowMs, { source: OWN_STORE, boardHost: BOARD_HOST });
}

describe("expireInbox (8.3, design D7.4)", () => {
  test("an Inbox card at the threshold stays; one day past it is expired by the rule; an accepted card never is", () => {
    const e = setup("o2b-expire-threshold-");
    const { inbox, todo, last } = twoCards(e);
    const days = 30;
    const at = expireAt(e, last + days * DAY);
    expect(at).toEqual({ expired: [], deferred: [], refused: null });
    expect(expiries(e)).toEqual([]);
    const past = expireAt(e, last + (days + 1) * DAY);
    expect(past).toEqual({ expired: [inbox], deferred: [], refused: null });
    expect(cardOf(e, inbox).state).toBe("expired");
    expect(cardOf(e, todo).state).toBe("todo");
    const written = expiries(e);
    expect(written.map((r) => [r.body["rule"], r.body["authority"]])).toEqual([
      [RULE_EXPIRY, "model"],
    ]);
    // A year later the accepted card is still in To do, and nothing more is written.
    expect(expireAt(e, last + 365 * DAY)).toEqual({ expired: [], deferred: [], refused: null });
    expect(cardOf(e, todo).state).toBe("todo");
    expect(expiries(e).length).toBe(1);
  });

  test("the expiry counts from the last record, not from the creation: a card with a later note", () => {
    const e = setup("o2b-expire-last-record-");
    const { inbox, created, last } = twoCards(e);
    // A month and a day after the creation, but only 26 days after the note.
    expect(expireAt(e, created + 31 * DAY)).toEqual({ expired: [], deferred: [], refused: null });
    expect(cardOf(e, inbox).state).toBe("inbox");
    expect(expireAt(e, last + 31 * DAY)).toEqual({ expired: [inbox], deferred: [], refused: null });
  });

  test("an undo or a reopen brings an expired card back to Inbox, where an accept takes it to To do", () => {
    const e = setup("o2b-expire-back-");
    const { inbox, last } = twoCards(e);
    const other = card(e.vault, "Sort the photos", { column: "inbox", origin: "candidate" });
    const otherLast = cardOf(e, other).updatedMs;
    expect(expireAt(e, Math.max(last, otherLast) + 31 * DAY).expired.toSorted()).toEqual(
      [inbox, other].toSorted(),
    );
    // design D2: from a history state back to the column before it (Limits: nothing is deleted).
    for (const [id, action] of [
      [inbox, "undo"],
      [other, "reopen"],
    ] as const) {
      const back = run(e.vault, { action, id }, humanContext());
      expect({ action, refusal: back.refusal, state: cardOf(e, id).state }).toEqual({
        action,
        refusal: null,
        state: "inbox",
      });
      const accepted = run(e.vault, { action: "accept", id }, humanContext());
      expect({ action, refusal: accepted.refusal, state: cardOf(e, id).state }).toEqual({
        action,
        refusal: null,
        state: "todo",
      });
    }
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "with this device's board shard unreadable, nothing is expired; the first call after it reads again expires (POSIX only)",
    () => {
      const e = setup("o2b-expire-deferred-");
      const { inbox, last } = twoCards(e);
      const shards = join(e.storeRoot, "private", BOARD_STREAM);
      const files = (readdirSync(shards, { recursive: true }) as string[])
        .map((rel) => join(shards, rel))
        .filter((path) => path.endsWith(".jsonl"));
      expect(files.length).toBeGreaterThan(0);
      for (const path of files) {
        chmodSync(path, 0o000);
        locked.push(path);
      }
      const before = treeState(e.storeRoot);
      const deferred = expireAt(e, last + 31 * DAY);
      expect(deferred.expired).toEqual([]);
      expect(deferred.deferred.length).toBeGreaterThan(0);
      expect(treeState(e.storeRoot)).toEqual(before);
      for (const path of locked) chmodSync(path, 0o644);
      locked = [];
      expect(expiries(e)).toEqual([]);
      expect(expireAt(e, last + 32 * DAY)).toEqual({
        expired: [inbox],
        deferred: [],
        refused: null,
      });
    },
  );

  test("a machine without the private partition answers the refusal after the held check alone: no board record is read, nothing written", () => {
    env = makeStoreEnv("o2b-expire-shared-", { partitions: ["shared"] });
    const before = treeState(env.storeRoot);
    // The held check answers before any read (review of the WP8 fixes, point 12):
    // a read that failed and was caught would answer the same, so the read is watched.
    const read = spyOn(boardRead, "readBoardRecords");
    try {
      expect(
        expireInbox(env.vault, Date.now(), { source: OWN_STORE, boardHost: BOARD_HOST }),
      ).toEqual({
        expired: [],
        deferred: [],
        refused: "needs-private",
      });
      expect(read).toHaveBeenCalledTimes(0);
    } finally {
      read.mockRestore();
    }
    expect(treeState(env.storeRoot)).toEqual(before);
  });
});

/*
 * The writer's stamps (review of the WP8 fixes, findings 2 and 6, lead ruling
 * 2): the judge stamps a batch as the appender will, never bumped past the
 * newest record, and `expired` names only what the fold read after the write
 * shows expired, never the list of records the call meant to write.
 */
describe("expireInbox answers what the fold applied", () => {
  test("the newest record stamped more than the drift bound ahead, the device clock at the wall clock: an expiry after a reopen is not written, and the card is not named expired", () => {
    const e = setup("o2b-expire-ahead-");
    const inbox = card(e.vault, "Pack the books", { column: "inbox", origin: "candidate" });
    const created = cardOf(e, inbox).createdMs;
    // Expired a month later, then reopened then.
    expect(expireAt(e, created + 31 * DAY).expired).toEqual([inbox]);
    run(e.vault, { action: "reopen", id: inbox }, humanContext());
    expect(cardOf(e, inbox).state).toBe("inbox");
    // Another card written with the wall clock three months ahead: the newest record.
    setSystemTime(new Date(created + 93 * DAY));
    card(e.vault, "Sort the photos", { column: "todo" });
    // The wall clock back, and this device's clock file with it.
    setSystemTime();
    clockForward(e.storeRoot, Date.now());
    const before = expiries(e).length;
    const answer = expireInbox(e.vault, created + 93 * DAY, {
      source: OWN_STORE,
      boardHost: BOARD_HOST,
    });
    // Written out, not computed from the state (lead ruling 11 on the review of WP10).
    expect(answer.expired).toEqual([]);
    expect(cardOf(e, inbox).state).toBe("inbox");
    expect(expiries(e).length).toBe(before);
  });

  test("this device's clock file removed between the judgement and the append: the expiry is written behind, the fold does not apply it, and the card is not named expired", () => {
    const e = setup("o2b-expire-clock-gone-");
    const inbox = card(e.vault, "Pack the books", { column: "inbox", origin: "candidate" });
    const last = cardOf(e, inbox).updatedMs;
    // This device's clock a month and a day ahead of the wall clock: the judge stamps then.
    clockForward(e.storeRoot, last + 31 * DAY);
    const store = openStore({ root: e.storeRoot, device: "dev-a" });
    const clock = clockFilePath(store.deviceStateDir, "dev-a");
    const original = dualWrite.appendStoreRecords;
    let appends = 0;
    const append = spyOn(dualWrite, "appendStoreRecords").mockImplementation((...args) => {
      appends += 1;
      rmSync(clock, { force: true });
      return original(...args);
    });
    let answer: ReturnType<typeof expireInbox>;
    try {
      answer = expireInbox(e.vault, last + 31 * DAY + 1, {
        source: OWN_STORE,
        boardHost: BOARD_HOST,
      });
    } finally {
      append.mockRestore();
    }
    expect(appends).toBe(1);
    expect(expiries(e).length).toBe(1);
    expect(cardOf(e, inbox).state).toBe("inbox");
    expect(answer).toEqual({ expired: [], deferred: [], refused: null });
  });
});
