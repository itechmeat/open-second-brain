/**
 * The board's own refusals below local reach: each function that code
 * outside the module calls answers its refusal, or nothing, before it reads
 * the store it is handed or looks at the configured one. The tool above
 * them refuses first, so only a direct call shows the guard of each.
 */
import { TEST_BOARD, TEST_DREAM } from "../../helpers/board-dream.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { boardStoreWith } from "../../../src/core/maintenance/board-store.ts";
import { OWN_STORE } from "../../helpers/own-store.ts";
import { readLocal } from "../../../src/core/board/action-writes.ts";
import { boardHeldHere } from "../../../src/core/board/actions.ts";
import { boardItemSpec } from "../../../src/core/board/board-item-spec.ts";
import { checkTask } from "../../../src/core/board/check.ts";
import { REFUSAL_LOCAL_ONLY } from "../../../src/core/board/constants.ts";
import { readBoardDreamLogs } from "../../../src/core/board/dream-reads.ts";
import { withBoardPass } from "../../../src/core/board/dream-step.ts";
import { completeItem } from "../../../src/core/board/route-completion.ts";
import { boardSessionBlock, boardSessionStore } from "../../../src/core/board/session-block.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { dreamEnv, type DreamEnv } from "./fixtures/dream.ts";
import { ROUTE } from "./fixtures/dream-operations.ts";
import { card, topic, treeState } from "./fixtures/projection.ts";
import { BOARD_FOLD, BOARD_TOPICS } from "../../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

const PROJECT = "app";

let d: DreamEnv;
let identity: string;
let topicId: string;
beforeEach(() => {
  d = dreamEnv("o2b-board-below-");
  topicId = topic("House", "personal");
  identity = card(d.e.vault, "Renew the policy", { project: PROJECT, project_via: "repository" });
});
afterEach(() => {
  setSystemTime();
  d.e.cleanup();
});

/** The store of the test, and the names of its members a call reads. */
function watched(): { readonly store: StoreHandle; readonly read: string[] } {
  const read: string[] = [];
  const store = new Proxy(d.store(), {
    get(target, key, receiver) {
      read.push(String(key));
      return Reflect.get(target, key, receiver);
    },
  });
  return { store, read };
}

/**
 * `call` below local reach answers `refused` and reads no member of the
 * store; at local reach the same call reads it and answers something else.
 */
function refusesUnread(call: (store: StoreHandle) => unknown, refused: unknown): void {
  const below = watched();
  const before = treeState(d.e.storeRoot);
  expect(withPrivateWithheld(true, () => call(below.store))).toEqual(refused);
  expect(below.read).toEqual([]);
  expect(treeState(d.e.storeRoot)).toEqual(before);
  const local = watched();
  expect(call(local.store)).not.toEqual(refused);
  expect(local.read.length).toBeGreaterThan(0);
}

/** Make the configured store one that cannot be inspected: a look at it is an error, never "no store". */
function breakStore(): void {
  for (const name of ["shared", "private"]) {
    const path = join(d.e.storeRoot, name, "store.json");
    expect(existsSync(path)).toBe(true);
    writeFileSync(path, `${readFileSync(path, "utf8")}{`);
  }
}

describe("below local reach the board reads nothing", () => {
  test("boardHeldHere answers that the board is not held, without a look at the store", () => {
    const held = () => boardHeldHere(boardStoreWith(d.e.configPath, BOARD_FOLD), BOARD_HOST.view);
    expect(held()).toBe(true);
    expect(withPrivateWithheld(true, held)).toBe(false);
    breakStore();
    expect(held).toThrow();
    expect(withPrivateWithheld(true, held)).toBe(false);
  });

  test("completeItem refuses", () => {
    refusesUnread(
      (store) =>
        completeItem(d.e.vault, identity, {
          topics: BOARD_TOPICS,
          source: OWN_STORE,
          store,
          actor: "human",
          agent: "cli",
          boardHost: BOARD_HOST,
        }),
      { refused: REFUSAL_LOCAL_ONLY },
    );
  });

  test("checkTask refuses", () => {
    refusesUnread(
      (store) =>
        checkTask(d.e.vault, {
          ...BOARD_FOLD,
          session: "s-1",
          agent: "cli",
          store,
          configPath: undefined,
        }),
      {
        refused: REFUSAL_LOCAL_ONLY,
      },
    );
  });

  test("withBoardPass leaves the summary of the pass as it is", () => {
    const summary = { run_id: "r-1" } as never;
    refusesUnread(
      (store) =>
        withBoardPass(summary, { place: testPlace() } as never, d.e.vault, store, true, TEST_BOARD),
      summary,
    );
  });

  test("boardItemSpec builds no item", () => {
    const [id] = readLocal(d.store(), BOARD_TOPICS.foldTopics).fold.cards.keys();
    refusesUnread((store) => boardItemSpec(store, ROUTE, `${id}|${topicId}`, BOARD_TOPICS), null);
  });

  test("boardSessionBlock is empty", () => {
    refusesUnread(
      (store) =>
        boardSessionBlock(d.e.vault, { ...BOARD_FOLD, project: PROJECT, now: new Date(), store }),
      "",
    );
  });

  test("boardSessionStore names no store", () => {
    expect(boardSessionStore(OWN_STORE)?.root).toBe(d.e.storeRoot);
    expect(withPrivateWithheld(true, () => boardSessionStore(OWN_STORE))).toBeNull();
  });

  test("readBoardDreamLogs makes no reads", async () => {
    const logs = (store: StoreHandle) =>
      readBoardDreamLogs(d.e.vault, {
        leftMs: null,
        ...BOARD_FOLD,
        store,
        configPath: undefined,
        host: d.host,
        boardHost: BOARD_HOST,
        dream: TEST_DREAM,
      });
    const below = watched();
    expect(await withPrivateWithheld(true, () => logs(below.store))).toBeNull();
    expect(below.read).toEqual([]);
    expect(await logs(watched().store)).not.toBeNull();
  });
});
