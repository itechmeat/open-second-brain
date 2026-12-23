/**
 * The board reader's first line of the local rule, after the closing
 * review of WP1 (finding 1; design L1, D26 `readBoardFold`; spec
 * board-cards "The board is this device's own").
 *
 * The reader hands the fold only this device's `board` shards of the
 * `private` partition: a `board` record in the `shared` partition (which
 * no board writer makes, so it is written here straight through the store
 * appender, as an old or foreign writer would) is never read. The fold's
 * own second line is `fold-effects.test.ts`. The case of another device's
 * shard is `write.test.ts` "the device rule".
 */
import { afterEach, describe, expect, test } from "bun:test";
import { relative } from "node:path";

import { OWN_STORE } from "../../helpers/own-store.ts";
import { BOARD_STREAM } from "../../../src/core/board/constants.ts";
import { readBoardFold, type BoardRead } from "../../../src/core/board/read.ts";
import { newCardId } from "../../../src/core/board/records.ts";
import { writeBoardRecords } from "../../../src/core/board/write.ts";
import { appendStoreRecords } from "../../../src/core/store/dual-write.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { createBody, ulidAt } from "./fixtures/records.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function fold(answer: ReturnType<typeof readBoardFold>): BoardRead {
  if ("refused" in answer) throw new Error(`refused: ${answer.refused}`);
  return answer;
}

describe("the reader passes only this device's private board shards (review finding 1)", () => {
  test("a board record in the shared partition is not read: no card, no history", () => {
    env = makeStoreEnv("o2b-board-read-shared-", { legacyTree: false });
    const store = openStore({ root: env.storeRoot, device: "dev-a" });
    const theirs = newCardId(Date.now());
    const { authority: _a, ...body } = createBody(theirs, { authority: "human" });
    const [shared] = appendStoreRecords(
      store,
      [
        {
          stream: BOARD_STREAM,
          kind: "card-create",
          agent: "cli",
          body: { authority: "human", ...body },
        },
      ],
      { vault: null },
    );
    expect(relative(env.storeRoot, shared!.path).split(/[\\/]/)[0]).toBe("shared");

    const ours = newCardId(Date.now() + 1);
    const answer = writeBoardRecords(
      null,
      [{ kind: "card-create", body: createBody(ours, { authority: undefined }) }],
      { source: OWN_STORE, channel: "mcp", agent: "agent-1", store },
    );
    expect("written" in answer).toBe(true);
    const read = fold(readBoardFold(null, { ...BOARD_FOLD, store }));
    expect([...read.fold.cards.keys()]).toEqual([ours]);
    expect([...read.fold.history.keys()]).toEqual([ours]);
  });

  test("the writer refuses an undo whose target this board does not hold as unknown-target", () => {
    env = makeStoreEnv("o2b-board-read-undo-", { legacyTree: false });
    const store = openStore({ root: env.storeRoot, device: "dev-a" });
    const answer = writeBoardRecords(
      null,
      [{ kind: "board-undo", body: { target: ulidAt(Date.now()), seen: {} } }],
      { source: OWN_STORE, channel: "cli", agent: "cli", store },
    );
    expect(answer).toMatchObject({ refused: "unknown-target" });
  });
});
