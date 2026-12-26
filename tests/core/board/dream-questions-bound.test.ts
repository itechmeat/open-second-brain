/**
 * The bound of the `board-same` walk (change task-board, lead ruling 9 on
 * the code review of WP14): on a board of 1000 open cards of one project
 * whose 4500 similar pairs were all answered, the step's `questions` part
 * took 844 ms (median of seven), past the ruling's 200 ms; so a pass
 * examines at most {@link BOARD_SAME_PAIRS_PER_PASS} pairs, the oldest
 * first, and keeps its place (the last pair it examined) in this device's
 * scan ledger, where the next pass goes on; a board with no more pairs
 * than that examines every pair, the oldest first, as before.
 */
import { TEST_DREAM } from "../../helpers/board-dream.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { afterEach, describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";

import {
  offerBoardQuestions,
  sameSubjects,
  samePairsToExamine,
} from "../../../src/core/board/board-questions-operations.ts";
import { readLocal } from "../../../src/core/board/action-writes.ts";
import { BOARD_SAME_PAIRS_PER_PASS } from "../../../src/core/board/constants.ts";
import { readScanLedger } from "../../../src/core/board/scan-ledger.ts";
import { cardCreate, writeBoard } from "./fixtures/projection.ts";
import { SAME, itemsOf, opsEnv, type OpsEnv } from "./fixtures/dream-operations.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";

// One case walks over 500 pairs of cards; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: OpsEnv | undefined;
afterEach(() => {
  setSystemTime();
  env?.d.e.cleanup();
  env = undefined;
});

const PAIRS = Array.from({ length: 12 }, (_, i) => `p${String(i).padStart(2, "0")}`);

describe("the pairs a pass examines (pure)", () => {
  test("no more pairs than the bound: every pair, the oldest first, whatever place was kept", () => {
    expect(samePairsToExamine(PAIRS, "p05", 12)).toEqual(PAIRS);
    expect(samePairsToExamine(PAIRS, undefined, 20)).toEqual(PAIRS);
  });

  test("more pairs than the bound: the bound's worth after the kept place, round to the oldest", () => {
    expect(samePairsToExamine(PAIRS, undefined, 5)).toEqual(PAIRS.slice(0, 5));
    expect(samePairsToExamine(PAIRS, "p04", 5)).toEqual(PAIRS.slice(5, 10));
    expect(samePairsToExamine(PAIRS, "p09", 5)).toEqual([...PAIRS.slice(10), ...PAIRS.slice(0, 3)]);
  });

  test("a kept place that is no pair any more starts again at the oldest", () => {
    expect(samePairsToExamine(PAIRS, "gone", 5)).toEqual(PAIRS.slice(0, 5));
  });

  test("the bound is 500 pairs", () => {
    expect(BOARD_SAME_PAIRS_PER_PASS).toBe(500);
  });
});

describe("the place is kept in this device's scan ledger", () => {
  test("a board with more similar pairs than the bound: the pass keeps the last pair it examined; a board with fewer keeps none", async () => {
    const e = (env = opsEnv("o2b-questions-bound-"));
    const many = BOARD_SAME_PAIRS_PER_PASS + 1;
    const writes = Array.from({ length: many }, (_, k) =>
      ["renew", "check"].map((verb) =>
        cardCreate(`${verb} zq${k}a zq${k}b zq${k}c`, { project: "app" }),
      ),
    ).flat();
    for (let i = 0; i < writes.length; i += 100) writeBoard(e.d.e.vault, writes.slice(i, i + 100));
    const pairs = sameSubjects(readLocal(e.store(), BOARD_TOPICS.foldTopics).fold.cards.values());
    expect(pairs.length).toBe(many);
    expect(
      offerBoardQuestions({
        topics: BOARD_TOPICS,
        dream: TEST_DREAM,
        place: testPlace(),
        vault: e.d.e.vault,
        store: e.store(),
      }).produced,
    ).toBe(20);
    // The pass stopped at the open bound: its place is the twentieth pair, the oldest first.
    expect(readScanLedger(e.store().storeId).sameAfter).toBe(pairs[19]);
    expect(itemsOf(e, SAME).map((item) => item.body.subject)).toEqual(pairs.slice(0, 20));
  });

  test("a board with no more pairs than the bound keeps no place", async () => {
    const e = (env = opsEnv("o2b-questions-unbound-"));
    writeBoard(e.d.e.vault, [
      cardCreate("renew zqa zqb zqc", { project: "app" }),
      cardCreate("check zqa zqb zqc", { project: "app" }),
    ]);
    expect(
      offerBoardQuestions({
        topics: BOARD_TOPICS,
        dream: TEST_DREAM,
        place: testPlace(),
        vault: e.d.e.vault,
        store: e.store(),
      }).produced,
    ).toBe(1);
    expect(readScanLedger(e.store().storeId).sameAfter).toBeUndefined();
  });
});
