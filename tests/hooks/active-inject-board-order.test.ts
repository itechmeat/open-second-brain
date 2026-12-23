/**
 * The board's ready titles at session start refuse before they read
 * (task-board WP11 11.1, brief point 2; design L2, L3). Below local reach
 * `boardSessionBlock` reads nothing at all; on a machine without the
 * private partition, or with no store, it answers "" after the held check
 * alone. The hook's glue (`buildAgentContextBlocks`) asks the same check
 * first, so neither the project resolver nor its git probe runs where the
 * board is not held. Each "nothing read" is a spy on the readers, run in
 * this process (the spies of `intake-order.test.ts`). The hook hands one
 * source of the board to the block and to its notice's quiet questions,
 * and they share its one read (lead ruling on the report of WP12, item 4;
 * when it is read at all: `active-inject-board-reads.test.ts`).
 */
import { TEST_DREAM } from "../helpers/board-dream.ts";
import { testPlace } from "../helpers/dream-place.ts";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";

import { OWN_STORE } from "../helpers/own-store.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { buildAgentContextBlocks } from "../../hooks/lib/agent-context-blocks.ts";
import {
  agentContextLimits,
  createInjectionMeter,
  resolveInjectionLimits,
} from "../../hooks/lib/active-context.ts";
import * as resolver from "../../src/core/board/project-resolver.ts";
import { runBoardDreamStep } from "../../src/core/board/dream-step.ts";
import * as boardRead from "../../src/core/board/read.ts";
import {
  boardSessionBlock,
  sessionBoardSource,
  type SessionBoardSource,
} from "../../src/core/board/session-block.ts";
import { pendingDreamDigest } from "../../src/core/delivery/digest-brief.ts";
import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import * as gitReader from "../../src/core/project-history/git/reader.ts";
import { withPrivateWithheld } from "../../src/core/store/caller-reach.ts";
import * as streamRead from "../../src/core/store/read/stream-read.ts";
import { gitSandbox, type GitSandbox } from "../core/brain/git/fixtures/layouts.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { readyCards } from "./fixtures/board-hook.ts";
import { card } from "../core/board/fixtures/projection.ts";
import { BOARD_TOPICS } from "../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

const restores: Array<() => void> = [];
let env: StoreEnv | undefined;
let sandbox: GitSandbox | undefined;
afterEach(() => {
  for (const restore of restores.splice(0).toReversed()) restore();
  sandbox?.cleanup();
  sandbox = undefined;
  env?.cleanup();
  env = undefined;
});

/** The file functions a read goes through. */
const FS_READERS = [
  "readFileSync",
  "readdirSync",
  "statSync",
  "lstatSync",
  "existsSync",
  "realpathSync",
  "openSync",
] as const;

/** Spies on `names` of `module`, restored after the test. */
function spies<M extends object>(module: M, names: ReadonlyArray<keyof M & string>) {
  const made = names.map((name) => {
    // oxlint-disable-next-line typescript/no-explicit-any -- spyOn's key type is narrower than keyof M
    const spy = spyOn(module as any, name);
    restores.push(() => spy.mockRestore());
    return spy;
  });
  return () => made.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
}

/** The board's readers, the resolver and its git probe: their calls, counted together. */
function boardReaders(): () => number {
  const counts = [
    spies(boardRead, ["readBoardFold", "readBoardRecords"]),
    spies(resolver, ["resolveBoardProject"]),
    spies(gitReader, ["readGitRepositoryLayout"]),
  ];
  return () => counts.reduce((sum, count) => sum + count(), 0);
}

/** The glue's blocks for a session in `dir`, as the hook asks for them (with its source of the board, when given). */
async function glue(vault: string, dir: string, board?: SessionBoardSource | null) {
  const limits = resolveInjectionLimits(vault);
  return buildAgentContextBlocks({
    vault,
    workspaceDir: dir,
    limits: agentContextLimits(limits, 0, null),
    meter: createInjectionMeter(limits.injectBudgetChars),
    remainingMs: 4000,
    ...(board !== undefined ? { board } : {}),
  });
}

describe("boardSessionBlock refuses before it reads", () => {
  test("below local reach: no block, and nothing is read, not even the store's configuration", () => {
    const e = (env = makeStoreEnv("o2b-board-order-local-"));
    readyCards(e, "app", 2);
    const stores = spies(boardRead, ["configuredBoardStore", "lookAtConfiguredBoardStore"]);
    const settings = spies(streamRead, ["readStreamRecords"]);
    const readers = boardReaders();
    const files = spies(fs, FS_READERS);
    const block = withPrivateWithheld(true, () =>
      boardSessionBlock(e.vault, { source: OWN_STORE, project: "app", now: new Date() }),
    );
    expect(block).toBe("");
    expect({ files: files(), stores: stores(), settings: settings(), readers: readers() }).toEqual({
      files: 0,
      stores: 0,
      settings: 0,
      readers: 0,
    });
  });

  test("sessionBoardSource, the hook's one read (lead ruling on the report of WP12, item 4): below local reach null, and nothing is read, not even the store's configuration", () => {
    const e = (env = makeStoreEnv("o2b-board-order-session-read-"));
    readyCards(e, "app", 2);
    const stores = spies(boardRead, ["configuredBoardStore", "lookAtConfiguredBoardStore"]);
    const settings = spies(streamRead, ["readStreamRecords"]);
    const readers = boardReaders();
    const files = spies(fs, FS_READERS);
    const board = withPrivateWithheld(true, () => sessionBoardSource(e.vault, OWN_STORE));
    expect(board).toBeNull();
    expect({ files: files(), stores: stores(), settings: settings(), readers: readers() }).toEqual({
      files: 0,
      stores: 0,
      settings: 0,
      readers: 0,
    });
  });

  test("a store opened with shared only, and a machine with no store: no block, and no board, setting or repository is read", () => {
    for (const partitions of [["shared"], []] as const) {
      const e = (env = makeStoreEnv("o2b-board-order-unheld-", { partitions: [...partitions] }));
      const settings = spies(streamRead, ["readStreamRecords"]);
      const readers = boardReaders();
      expect(
        boardSessionBlock(e.vault, { source: OWN_STORE, project: "app", now: new Date() }),
      ).toBe("");
      expect({ settings: settings(), readers: readers() }).toEqual({ settings: 0, readers: 0 });
      for (const restore of restores.splice(0).toReversed()) restore();
      env.cleanup();
      env = undefined;
    }
  });
});

describe("the hook's glue asks the same check before it resolves the session's project", () => {
  test("below local reach: no board block, and neither the resolver, its git probe nor the board is read", async () => {
    const e = (env = makeStoreEnv("o2b-board-order-glue-local-"));
    const sb = (sandbox = gitSandbox("o2b-board-order-glue-local-"));
    const app = sb.repo("app");
    readyCards(e, "app", 2);
    const readers = boardReaders();
    const blocks = await withPrivateWithheld(true, () => glue(e.vault, app));
    expect({ block: blocks.boardBlock, readers: readers() }).toEqual({ block: "", readers: 0 });
  });

  test("a store opened with shared only, and a machine with no store: neither the resolver, its git probe nor the board is read", async () => {
    for (const partitions of [["shared"], []] as const) {
      const e = (env = makeStoreEnv("o2b-board-order-glue-", { partitions: [...partitions] }));
      const sb = (sandbox = gitSandbox("o2b-board-order-glue-"));
      const app = sb.repo("app");
      const readers = boardReaders();
      // oxlint-disable-next-line no-await-in-loop -- one store at a time, each cleaned before the next
      const blocks = await glue(e.vault, app);
      expect({ block: blocks.boardBlock, readers: readers() }).toEqual({ block: "", readers: 0 });
      for (const restore of restores.splice(0).toReversed()) restore();
      sb.cleanup();
      sandbox = undefined;
      env.cleanup();
      env = undefined;
    }
  });

  test("with the board held, the glue resolves the project and reads the board once", async () => {
    const e = (env = makeStoreEnv("o2b-board-order-glue-held-"));
    const sb = (sandbox = gitSandbox("o2b-board-order-glue-held-"));
    const app = sb.repo("app");
    readyCards(e, "app", 1);
    const fold = spies(boardRead, ["readBoardFold"]);
    const resolved = spies(resolver, ["resolveBoardProject"]);
    const blocks = await glue(e.vault, app);
    expect(blocks.boardBlock).toContain("- Ready card 1");
    expect({ fold: fold(), resolved: resolved() }).toEqual({ fold: 1, resolved: 1 });
  });

  test("the hook's one read (lead ruling on the report of WP12, item 4): with the board's source of sessionBoardSource, the block and the notice's quiet questions read it once between them", async () => {
    const e = (env = makeStoreEnv("o2b-board-order-one-read-"));
    const sb = (sandbox = gitSandbox("o2b-board-order-one-read-"));
    const app = sb.repo("app");
    readyCards(e, "app", 1);
    card(e.vault, "Water the plants");
    runBoardDreamStep({
      topics: BOARD_TOPICS,
      dream: TEST_DREAM,
      boardHost: BOARD_HOST,
      place: testPlace(),
      vault: e.vault,
      store: boardRead.configuredBoardStore(OWN_STORE)!,
      nowMs: Date.now() + 31 * 86_400_000,
      owned: true,
    });
    const reads = spies(boardRead, ["readBoardRecords"]);
    const board = sessionBoardSource(e.vault, OWN_STORE);
    const notice = pendingDreamDigest(e.vault, undefined, TRANSPORT_REACH.local, board);
    const blocks = await glue(e.vault, app, board);
    expect(notice?.text).toMatch(/\nc-[0-9a-z]+: Water the plants\n/u);
    expect(blocks.boardBlock).toContain("- Ready card 1");
    expect(reads()).toBe(1);
  });

  test("where the hook found no board to read (null), neither the block nor the notice reads one", async () => {
    const e = (env = makeStoreEnv("o2b-board-order-no-read-"));
    const sb = (sandbox = gitSandbox("o2b-board-order-no-read-"));
    const app = sb.repo("app");
    readyCards(e, "app", 1);
    const readers = boardReaders();
    const notice = pendingDreamDigest(e.vault, undefined, TRANSPORT_REACH.local, null);
    const blocks = await glue(e.vault, app, null);
    expect({ notice, block: blocks.boardBlock, readers: readers() }).toEqual({
      notice: null,
      block: "",
      readers: 0,
    });
  });
});
