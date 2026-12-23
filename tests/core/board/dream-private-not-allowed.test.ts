/**
 * A board item is never handed to an agent that may not see private work
 * (change task-board, design D29 I2): every board queue item names the
 * private partition among its sources, and with private work not allowed
 * (`dream_agent_private: off` in the machine config, a run record whose
 * `private_allowed` is false) neither the launched agent executor's offer
 * nor the MCP dream executor's take serves one; the session log a
 * `board-candidates` item points to is not read for it, and the item stays
 * ready. With private work allowed the same setup serves the item and reads
 * the log (the control).
 *
 * Which executor takes which board operation: the launched agent executor
 * may take all three (`board-candidates` is a text operation;
 * `board-same` and `board-route` have an ask with no decision model use),
 * and a run it starts takes them through the MCP dream executor. The
 * decision executor takes none: it takes only operations whose ask names
 * a decision model use.
 */
import { TEST_DREAM } from "../../helpers/board-dream.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import {
  afterEach,
  describe,
  expect,
  setDefaultTimeout,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import * as fs from "node:fs";
import { appendFileSync } from "node:fs";

import { readLocal } from "../../../src/core/board/action-writes.ts";
import * as boardItemSpec from "../../../src/core/board/board-item-spec.ts";
import * as provenance from "../../../src/core/board/provenance.ts";
import * as regularFile from "../../../src/core/fs/index.ts";
import { setBrainSetting } from "../../../src/core/brain/policy/settings-write.ts";
import { readDreamOwner } from "../../../src/core/dream/owner/owner.ts";
import {
  agentOperations,
  prepareClosedQuestions,
  runAgentExecutor,
} from "../../helpers/dream-assembly.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import {
  boardPass,
  CANDIDATES,
  fakeAgent,
  itemsOf,
  opsEnv,
  plainTurns,
  queueOf,
  ROUTE,
  SAME,
  writeLog,
  type OpsEnv,
} from "./fixtures/dream-operations.ts";
import { card, topic } from "./fixtures/projection.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { testDreamStatus } from "../../helpers/dream-operations.ts";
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

const BOARD_OPERATIONS = [CANDIDATES, SAME, ROUTE] as const;
/** The request a candidate would come from, in turn 2 of the log. */
const REQUEST = "Please remind me to renew the passport before the trip";

/**
 * A machine that holds the private partition, owns the dream and has
 * `board.capture` on, `dream_agent_private` set to `allowed` in its config;
 * a session log whose turn 2 holds {@link REQUEST}, offered by the board's
 * dream step, and, with `questions`, a `board-same` and a `board-route`
 * item about two open cards and a topic. The log's path.
 */
async function produced(
  prefix: string,
  allowed: boolean,
  questions = true,
): Promise<{ e: OpsEnv; path: string }> {
  const e = (env = opsEnv(prefix));
  setBrainSetting(
    {
      forgetDreamOwnerCheck: () => {},
      vault: e.d.e.vault,
      configPath: e.d.e.configPath,
      authority: "human",
      agent: "cli",
    },
    "board.capture",
    "on",
  );
  appendFileSync(e.d.e.configPath, `dream_agent_private: ${allowed ? "on" : "off"}\n`);
  const turns = plainTurns(4);
  turns[2] = { role: "user", text: REQUEST };
  const path = writeLog(e, "s-1", turns);
  await boardPass(e);
  if (!questions) return { e, path };
  const a = card(e.d.e.vault, "Fix the garden gate latch");
  const b = card(e.d.e.vault, "Fix the garden gate hinge");
  const t = topic("Garden gate repairs", "personal");
  const fold = readLocal(e.store(), BOARD_TOPICS.foldTopics).fold;
  const idOf = (identity: string) =>
    [...fold.cards.values()].find((c) => c.identity === identity)!.id;
  for (const [operation, subject] of [
    [SAME, [idOf(a), idOf(b)].toSorted().join("|")],
    [ROUTE, `${idOf(a)}|${t}`],
  ] as const) {
    boardItemSpec.produceBoardItem(e.store(), {
      topics: BOARD_TOPICS,
      dream: TEST_DREAM,
      place: testPlace(),
      vault: e.d.e.vault,
      operation,
      subject,
    });
  }
  return { e, path };
}

/**
 * From here on: the calls that read the log at `path` (the serve's readers
 * and the file system's, by the path they were given) and the serves of a
 * board question, which read the board and the topics.
 */
function watchReads(path: string) {
  const logReaders = [
    spyOn(provenance, "readSessionTurns"),
    spyOn(regularFile, "hashRegularPrefix"),
    ...(["lstatSync", "openSync", "readFileSync"] as const).map((name) => spyOn(fs, name)),
  ];
  const questions = spyOn(boardItemSpec, "boardQuestionServed");
  restores.push(() => {
    for (const spy of [...logReaders, questions]) spy.mockRestore();
  });
  return {
    logReads: () =>
      logReaders
        .flatMap((spy) => spy.mock.calls as unknown as unknown[][])
        .filter((args) => args[0] === path).length,
    questionServes: () => questions.mock.calls.map((args) => args[1]),
  };
}

/** An item as [operation, state, ready, leased]. */
type ItemState = [string, string, boolean, boolean];

/** Each board operation's items as {@link ItemState}. */
const statesOf = (e: OpsEnv): ItemState[] =>
  BOARD_OPERATIONS.flatMap((op) =>
    itemsOf(e, op).map((i): ItemState => [op, i.state, i.ready, i.lease !== null]),
  );

/** One item of each board operation, waiting, ready and leased by nobody. */
const READY = BOARD_OPERATIONS.map((op): ItemState => [op, "waiting", true, false]);

describe("the board's dream step produces a private item a candidate would come from", () => {
  test("board.capture on and a session log with a request: one board-candidates item in the private partition, naming the log and this device, ready; the board-same and board-route items the board's producer makes are private too", async () => {
    const { e, path } = await produced("o2b-board-private-step-", false);
    expect(statesOf(e)).toEqual(READY);
    const items = BOARD_OPERATIONS.flatMap((op) => itemsOf(e, op));
    expect(items.map((i) => i.partition)).toEqual(["private", "private", "private"]);
    expect(items[0]!.body.subject).toBe(path);
    expect(items[0]!.body.payload["device"]).toBe(e.store().device);
  });
});

describe("the launched agent executor's offer (dream_agent_private as the config resolves it)", () => {
  test("it may take every board operation while no decision model is active", () => {
    const e = (env = opsEnv("o2b-board-private-ops-"));
    expect(
      agentOperations(
        testPlace(e.d.e.configPath),
        {},
        restrictToOwner,
        processDirsEnv(),
        testDreamStatus.decisions,
      ),
    ).toEqual(expect.arrayContaining([...BOARD_OPERATIONS]));
  });

  for (const op of BOARD_OPERATIONS) {
    test(`${op}, off: no work, nothing started, neither the log nor the board read for the item, which stays ready`, async () => {
      const { e, path } = await produced("o2b-board-private-agent-off-", false);
      const reads = watchReads(path);
      const result = await runAgentExecutor(queueOf(e), readDreamOwner(e.store()).owner!, {
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        place: testPlace(e.d.e.configPath),
        env: {},
        operations: [op],
      });
      expect(result).toEqual({ status: "skipped", reason: "no-work" });
      expect([reads.logReads(), reads.questionServes()]).toEqual([0, []]);
      expect(statesOf(e)).toEqual(READY);
    });

    test(`${op}, on (the control): the offer serves the item, ${op === CANDIDATES ? "reading the log" : "reading the board"}, and stops only for want of a command`, async () => {
      const { e, path } = await produced("o2b-board-private-agent-on-", true);
      const reads = watchReads(path);
      const result = await runAgentExecutor(queueOf(e), readDreamOwner(e.store()).owner!, {
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        place: testPlace(e.d.e.configPath),
        env: {},
        operations: [op],
      });
      expect(result).toEqual({ status: "skipped", reason: "no-command" });
      if (op === CANDIDATES) expect(reads.logReads()).toBeGreaterThan(0);
      else expect(reads.questionServes()).toEqual([op]);
    });
  }
});

describe("the dream's front door hands the launched agent the board's host", () => {
  test("board-candidates the only ready work: prepareClosedQuestions serves the item, reading the log, and stops only for want of a command", async () => {
    const { e, path } = await produced("o2b-board-private-front-door-", true, false);
    expect(statesOf(e)).toEqual([[CANDIDATES, "waiting", true, false]]);
    const reads = watchReads(path);
    const run = await prepareClosedQuestions(e.d.e.vault, {
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      place: testPlace(e.d.e.configPath),
      env: {},
    });
    expect(run?.agent).toEqual({ status: "skipped", reason: "no-command", answered: 0 });
    expect(reads.logReads()).toBeGreaterThan(0);
  });
});

describe("the MCP dream executor's take (a run record's private_allowed)", () => {
  test("false: the take hands no board item, serves none, reads neither the log nor the board for one, and every item stays ready", async () => {
    const { e, path } = await produced("o2b-board-private-take-off-", false);
    expect(statesOf(e)).toEqual(READY);
    const reads = watchReads(path);
    const handed = await fakeAgent(e, () => undefined, BOARD_OPERATIONS, {
      privateAllowed: false,
    });
    expect(handed).toEqual([]);
    expect([reads.logReads(), reads.questionServes()]).toEqual([0, []]);
    expect(statesOf(e)).toEqual(READY);
  });

  test("true (the control): the take hands an item of every board operation, the candidates item with the log's turns read now", async () => {
    const { e, path } = await produced("o2b-board-private-take-on-", true);
    const reads = watchReads(path);
    const handed = await fakeAgent(e, () => undefined, BOARD_OPERATIONS);
    expect(handed.map((h) => h.item["operation"]).toSorted()).toEqual(
      [...BOARD_OPERATIONS].toSorted(),
    );
    expect(reads.logReads()).toBeGreaterThan(0);
    expect(reads.questionServes().toSorted()).toEqual([ROUTE, SAME]);
    const candidates = handed.find((h) => h.item["operation"] === CANDIDATES)!.item;
    expect(candidates["payload"]).toMatchObject({
      path,
      turns: expect.arrayContaining([{ index: 2, role: "user", text: REQUEST }]),
    });
  });
});
