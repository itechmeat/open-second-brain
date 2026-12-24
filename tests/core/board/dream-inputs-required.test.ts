/**
 * The pass, as the board takes it from its caller: an entry that lacks a
 * function of the pass, or a part of the source of the store, refuses it by
 * name before it reads anything, below local reach too, and the step of a
 * pass refuses before the pass starts. The session start says the name of
 * what it lacks and goes on.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { recordNoticeDelivered, sessionStartBoard } from "../../../hooks/lib/board-session.ts";
import {
  offerSessionLogs,
  OFFER_DREAM,
} from "../../../src/core/board/board-candidates-operation.ts";
import { PRODUCE_DREAM, produceBoardItem } from "../../../src/core/board/board-item-spec.ts";
import { offerBoardQuestions } from "../../../src/core/board/board-questions-operations.ts";
import { readBoardDreamLogs } from "../../../src/core/board/dream-reads.ts";
import {
  boardDreamPassStep,
  runBoardDreamStep,
  withBoardPass,
} from "../../../src/core/board/dream-step.ts";
import type { BoardDreamInputs } from "../../../src/core/board/index.ts";
import { MissingOperationError } from "../../../src/core/paths/index.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { TEST_BOARD } from "../../helpers/board-dream.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { dreamWorkOperation } from "../../helpers/dream-queue-fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { BOARD_FOLD, BOARD_TOPICS } from "../../helpers/board-topics.ts";

let env: StoreEnv;
beforeEach(() => {
  env = makeStoreEnv("o2b-board-dream-inputs-");
});
afterEach(() => env.cleanup());

/** `record` without `member`; each function it still has fails the test when it is called. */
function without<T extends object>(record: T, member: string): T {
  const parts = Object.entries(record)
    .filter(([name]) => name !== member)
    .map(([name, value]) => [
      name,
      typeof value !== "function"
        ? value
        : () => {
            throw new Error(`${name} was called before the refusal`);
          },
    ]);
  return Object.fromEntries(parts) as T;
}

/** A store whose every property fails the test. */
const untouched = new Proxy({} as never, {
  get(_target, key) {
    throw new Error(`the store was read (${String(key)}) before the refusal`);
  },
});

type Entry = readonly [string, ReadonlyArray<string>, (inputs: BoardDreamInputs) => unknown];

const STEP = [...OFFER_DREAM, "withDreamPassLock"];
const pass = (inputs: BoardDreamInputs) =>
  withBoardPass({} as never, { place: testPlace() } as never, env.vault, untouched, true, inputs);

const FUNCTIONS: ReadonlyArray<Entry> = [
  ["boardDreamPassStep, before a pass starts", STEP, (inputs) => boardDreamPassStep(inputs)],
  ["withBoardPass", STEP, pass],
  [
    "runBoardDreamStep",
    OFFER_DREAM,
    ({ dream, boardHost }) =>
      runBoardDreamStep({
        topics: BOARD_TOPICS,
        place: testPlace(),
        vault: env.vault,
        store: untouched,
        nowMs: 0,
        owned: true,
        boardHost,
        dream,
      }),
  ],
  [
    "offerSessionLogs",
    OFFER_DREAM,
    ({ dream }) =>
      offerSessionLogs({
        topics: BOARD_TOPICS,
        place: testPlace(),
        vault: env.vault,
        store: untouched,
        logs: [],
        dream,
      }),
  ],
  [
    "offerBoardQuestions",
    PRODUCE_DREAM,
    ({ dream }) =>
      offerBoardQuestions({
        topics: BOARD_TOPICS,
        place: testPlace(),
        vault: env.vault,
        store: untouched,
        dream,
      }),
  ],
  [
    "produceBoardItem",
    PRODUCE_DREAM,
    ({ dream }) =>
      produceBoardItem(untouched, {
        topics: BOARD_TOPICS,
        place: testPlace(),
        vault: env.vault,
        operation: "board-same",
        subject: "a|b",
        dream,
      }),
  ],
  [
    "readBoardDreamLogs",
    ["readDreamWork"],
    ({ dream, boardHost }) =>
      readBoardDreamLogs(env.vault, {
        leftMs: null,
        ...BOARD_FOLD,
        boardHost,
        dream,
        store: untouched,
        configPath: undefined,
      }),
  ],
];

const SOURCES: ReadonlyArray<Entry> = [
  ["boardDreamPassStep", ["look", "configPath"], (inputs) => boardDreamPassStep(inputs)],
  ["withBoardPass", ["look", "configPath"], pass],
  [
    "readBoardDreamLogs",
    ["look", "configPath"],
    (inputs) => readBoardDreamLogs(null, { ...inputs, leftMs: null }),
  ],
];

/** What `run` ends with, thrown or rejected; `null` when it ends well. */
async function refusal(run: () => unknown): Promise<unknown> {
  try {
    await run();
    return null;
  } catch (err) {
    return err;
  }
}

/** `call` refuses `member` by its name, at local reach and below it. */
async function refusesByName(member: string, call: () => unknown): Promise<void> {
  for (const withheld of [false, true]) {
    // oxlint-disable-next-line no-await-in-loop -- one reach after the other
    const err = await refusal(() => withPrivateWithheld(withheld, call));
    expect([member, err instanceof MissingOperationError]).toEqual([member, true]);
    expect((err as Error).message).toContain(member);
  }
}

describe("an entry refuses a pass that lacks a function", () => {
  for (const [name, members, call] of FUNCTIONS) {
    test(name, async () => {
      for (const member of members) {
        const inputs = { ...TEST_BOARD, dream: without(TEST_BOARD.dream, member) };
        // oxlint-disable-next-line no-await-in-loop -- one member after the other
        await refusesByName(member, () => call(inputs));
      }
    });
  }
});

describe("an entry of the pass refuses a source that lacks a part", () => {
  for (const [name, members, call] of SOURCES) {
    test(name, async () => {
      for (const member of members) {
        const inputs = { ...TEST_BOARD, source: without(TEST_BOARD.source, member) };
        // oxlint-disable-next-line no-await-in-loop -- one member after the other
        await refusesByName(member, () => call(inputs));
      }
    });
  }
});

describe("a work operation refuses a context without the function of the queue", () => {
  const item = { id: "i", body: { payload: {}, subject: "a|b", operation: "x" } } as never;
  const context = {
    store: untouched,
    vault: null,
    now: 0,
    place: testPlace(),
    boardHost: TEST_BOARD.boardHost,
    work: {},
  } as never;

  for (const name of ["board-candidates", "board-same", "board-route"]) {
    test(`${name} rereads no input`, async () => {
      await refusesByName("dreamWorkInputHash", () =>
        dreamWorkOperation(name)!.currentInput(item, context),
      );
    });
  }

  for (const name of ["board-same", "board-route"]) {
    test(`${name} serves nothing`, async () => {
      await refusesByName("dreamWorkInputHash", () =>
        dreamWorkOperation(name)!.serve!(item, context),
      );
    });
  }
});

describe("a session start that lacks an operation of the board", () => {
  /** What `run` writes to the error output. */
  async function said(run: () => unknown): Promise<string> {
    const lines: string[] = [];
    const spy = spyOn(process.stderr, "write").mockImplementation((line) => {
      lines.push(String(line));
      return true;
    });
    try {
      await run();
    } finally {
      spy.mockRestore();
    }
    return lines.join("");
  }

  test("goes on without the board and names the operation", async () => {
    let made: unknown;
    const line = await said(async () => {
      made = await sessionStartBoard(env.vault, without(TEST_BOARD.source, "look"));
    });
    expect(made).toEqual({ board: null, session: null });
    expect(line).toContain("look");
  });

  test("names the keeper of the day of a notice that holds quiet questions", async () => {
    const notice = { key: "k", text: "Quiet", quiet: { storeId: "s", without: null } } as never;
    expect(
      await said(() => recordNoticeDelivered(env.vault, notice, "Quiet", {} as never)),
    ).toContain("recordQuietNoticeDay");
    expect(await said(() => recordNoticeDelivered(env.vault, notice, "Quiet", null))).toContain(
      "recordNoticeDelivered",
    );
  });
});
