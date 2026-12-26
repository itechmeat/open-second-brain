/**
 * A dream session over board items, whose text is read from their logs
 * when a take hands them out: a lease that ends between two parts of one
 * does not end the session's work, and a large item that came back keeps
 * no smaller one behind it waiting (spec dream-model-work).
 */
import { afterEach, expect, setDefaultTimeout, setSystemTime, spyOn, test } from "bun:test";

import { DREAM_RUN_ENV, DREAM_TOKEN_ENV } from "../../../src/core/paths/index.ts";
import { openDream } from "../../../src/core/dream/index.ts";
import { openDreamExecutor } from "../../../src/mcp/dream-executor.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";
import { testDreamExecutor, testDreamOperations } from "../../helpers/dream-operations.ts";
import { onDay, readDreamOwner } from "./fixtures/dream.ts";
import {
  dreamWorkOperation,
  FIXTURE_CLOSED,
  registerFixtureOperations,
} from "../../helpers/dream-queue-fixtures.ts";
import {
  boardPass,
  CANDIDATES,
  createDreamRun,
  itemsOf,
  opsEnv,
  plainTurns,
  queueOf,
  writeLog,
  type OpsEnv,
} from "./fixtures/dream-operations.ts";

setDefaultTimeout(60_000);

let env: OpsEnv | undefined;
afterEach(() => {
  setSystemTime();
  env?.d.e.cleanup();
  env = undefined;
});

const longTurns = [
  { role: "user" as const, text: 'please "check" the garden\n'.repeat(1_800) },
  { role: "assistant" as const, text: "done" },
];

interface Handed {
  readonly id: string;
  readonly generation: number;
  readonly part?: number;
  readonly parts?: number;
}

/** A session of `batch` items per take on the clock `clock`. */
function session(
  e: OpsEnv,
  clock: { ms: number },
  batch: number,
  operations: ReadonlyArray<string> = [CANDIDATES],
  itemBudget = 100,
) {
  const store = e.store();
  const run = createDreamRun(store.deviceStateDir, {
    ownerRevision: readDreamOwner(store).owner!.revision,
    budgetMs: 3_600_000,
    operations,
    privateAllowed: true,
    itemBudget,
    batch,
    agent: "fake-agent",
    now: clock.ms,
  });
  const opened = openDreamExecutor({
    dream: testDreamExecutor,
    preferencePageProse: testDreamOperations.preferencePageProse,
    boardTopics: BOARD_TOPICS,
    env: { [DREAM_RUN_ENV]: run.record.run, [DREAM_TOKEN_ENV]: run.token },
    configPath: e.d.e.configPath,
    vault: null,
    now: () => clock.ms,
  });
  if (!opened.ok) throw new Error(opened.reason);
  const call = async (name: string, args: object = {}): Promise<any> => {
    const out = (await opened.server.handleAsync({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    })) as { result: { content: Array<{ text: string }> } };
    return JSON.parse(out.result.content[0]!.text);
  };
  return {
    take: async (): Promise<Handed[]> => {
      const got = await call("dream_work_take");
      return batch === 1 ? (got.item === null ? [] : [got.item]) : got.items;
    },
    answer: async (item: Handed): Promise<string> => {
      const one = { id: item.id, generation: item.generation, value: { candidates: [] } };
      return batch === 1
        ? (await call("dream_work_answer", { ...one, model: "m" })).status
        : (await call("dream_work_answer", { model: "m", answers: [one] })).results[0].status;
    },
    finish: () => call("dream_work_finish"),
  };
}

test("the lease ends between two parts: the session goes on, and the item is handed out again", async () => {
  const e = (env = opsEnv("o2b-session-lease-"));
  writeLog(e, "l-0", longTurns);
  writeLog(e, "l-1", longTurns);
  await boardPass(e);
  const clock = { ms: Date.now() };
  const { take, answer } = session(e, clock, 10);
  const [lost] = await take();
  expect(lost).toMatchObject({ part: 1, parts: 2 });
  clock.ms += 16 * 60_000;
  const answered: string[] = [];
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- one take after the other
    const [item] = await take();
    if (item === undefined) break;
    if (item.part !== item.parts) continue;
    // oxlint-disable-next-line no-await-in-loop -- answered before the next take
    expect(await answer(item)).toBe("accepted");
    answered.push(item.id);
  }
  expect(answered).toHaveLength(2);
  expect(answered.at(-1)).toBe(lost!.id);
  expect(itemsOf(e).map((i) => i.state)).toEqual(["accepted", "accepted"]);
});

test("large items that came back stand first in the queue: the small one behind them is handed out first", async () => {
  const e = (env = opsEnv("o2b-session-room-"));
  const clock = { ms: Date.now() };
  for (const name of ["l-0", "l-1"]) {
    writeLog(e, name, longTurns);
    // oxlint-disable-next-line no-await-in-loop -- one log after the other
    await boardPass(e);
    const before = session(e, clock, 1);
    // oxlint-disable-next-line no-await-in-loop -- handed out and given back
    expect((await before.take())[0]).toMatchObject({ part: 1 });
    // oxlint-disable-next-line no-await-in-loop -- handed out and given back
    await before.finish();
  }
  const large = new Set(itemsOf(e).map((i) => i.id));
  expect(large.size).toBe(2);
  writeLog(e, "s-0", plainTurns(4));
  await boardPass(e);
  const [first] = await session(e, clock, 1).take();
  expect(first!.part).toBeUndefined();
  expect(large.has(first!.id)).toBe(false);
});

test("a question that cannot be read now hides no log behind it", async () => {
  const e = (env = opsEnv("o2b-session-hidden-"));
  const other = registerFixtureOperations();
  try {
    const { produceWork } = await openDream().queue();
    // The older of the two, so its turn comes first.
    onDay(1);
    other.unavailable.add("q-0");
    produceWork(queueOf(e), {
      operation: FIXTURE_CLOSED,
      subject: "q-0",
      occurrence: "2026-12-01/q-0",
      input: "q-0",
      prompt_version: "1",
      schema_version: "1",
      answer_schema: { enum: ["yes", "no"] },
      after: [],
      resources: [],
      evidence: ["ev-0"],
      payload: { text: "short" },
      sources: ["shared"],
    });
    onDay(2);
    writeLog(e, "s-0", plainTurns(4));
    await boardPass(e);
    const clock = { ms: Date.now() };
    const [first] = await session(e, clock, 1, [FIXTURE_CLOSED, CANDIDATES]).take();
    expect(first?.id).toBe(itemsOf(e)[0]!.id);
  } finally {
    other.unregister();
  }
});

test("a session of one item reads no large log for work it does not hand out", async () => {
  const e = (env = opsEnv("o2b-session-one-"));
  const clock = { ms: Date.now() };
  writeLog(e, "l-0", longTurns);
  await boardPass(e);
  const before = session(e, clock, 1);
  const [large] = await before.take();
  await before.finish();
  writeLog(e, "s-0", plainTurns(4));
  await boardPass(e);
  const served = spyOn(dreamWorkOperation(CANDIDATES)!, "serve");
  try {
    const [small] = await session(e, clock, 1, [CANDIDATES], 1).take();
    expect(small!.id).not.toBe(large!.id);
    // The large one stands first in the queue: read once to be passed over, never for a turn.
    expect(served.mock.calls.filter(([item]) => item.id === large!.id)).toHaveLength(1);
  } finally {
    served.mockRestore();
  }
});
