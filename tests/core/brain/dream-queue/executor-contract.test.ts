import {
  CLOSED_OPERATIONS,
  readTopicQuestionState,
  useOfOperation,
  produceTopicQuestions,
} from "../../../helpers/topic-operations.ts";
import { testAgentStateDir, testPlace } from "../../../helpers/dream-place.ts";
/**
 * The executor contract (change task-board, WP13 13.1; design D8 "The
 * executor contract"; spec board-dream "Every board operation has an
 * executor"): who answers an operation, its question and its answer shape
 * are registered with the operation (its `ask`, read through
 * `dreamWorkAsk`), and the decision executor, the launched agent's offer,
 * the MCP dream executor and the status view read it instead of lists of
 * the topic operations.
 *
 *  - The seven topic operations are asked, answered and shaped exactly as
 *    before the change: the values below were pinned from the tree before
 *    it (the question strings of the MCP executor's former table).
 *  - An operation with an `ask` and no `use` is the launched agent's only:
 *    offered to it, never taken by the decision executor, waiting for the
 *    agent in the status view, served by the MCP executor.
 *  - A closed operation with neither `ask` nor `text` stays `no-executor`.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { agentOperations } from "../../../helpers/dream-assembly.ts";
import { resolveDreamAgentConfig } from "../../../../src/core/dream/queue/agent-config.ts";
import { recordDreamAgentVerification } from "../../../../src/core/dream/queue/agent-verified.ts";
import { runDecisionExecutor } from "../../../../src/core/dream/queue/decision-executor.ts";
import * as dreamSession from "../../../../src/core/paths/index.ts";
import {
  askedOperationNames,
  dreamWorkAsk,
  registerDreamWorkOperation,
  textOperationNames,
  type DreamWorkAsk,
} from "../../../../src/core/dream/queue/operations.ts";
import {
  produceWork,
  queueStatusAt,
  type ProduceSpec,
} from "../../../../src/core/dream/queue/queue.ts";
import { createDreamRun } from "../../../../src/core/dream/queue/run-record.ts";
import { executorFor, waitingByOperation } from "../../../../src/core/dream/queue/status-view.ts";
import { readDreamOwner } from "../../../../src/core/dream/owner/owner.ts";
import type { DecisionModelUse } from "../../../../src/core/decision-model/contract.ts";
import {
  TOPIC_MILESTONE_KIND,
  TOPIC_QUESTION_KIND,
} from "../../../../src/core/topics/constants.ts";
import { DAY_MS } from "../../../../src/core/store/constants.ts";
import { DECIDE_ASKS, isChoiceOperation } from "../../../../src/core/topics/decide-questions.ts";
import { openDreamExecutor, type DreamExecutorServer } from "../../../../src/mcp/dream-executor.ts";
import { FakeDecisionProvider } from "../../../helpers/fake-decision-provider.ts";
import {
  registerFixtureOperations,
  FIXTURE_CLOSED,
} from "../../../helpers/dream-queue-fixtures.ts";
import { runCli } from "../../../helpers/run-cli.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../../helpers/cli-timeout.ts";
import { closedFixture, type ClosedFixture } from "../../topics/fixtures/closed-fixture.ts";
import { restrictToOwner } from "../../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import {
  testDreamStatus,
  testDreamExecutor,
  testDreamOperations,
} from "../../../helpers/dream-operations.ts";
import { BOARD_TOPICS } from "../../../helpers/board-topics.ts";

/** The host inputs entry code supplies: owner protection and the platform directories. */
const host = () => ({ protectToOwner: restrictToOwner, platformDirsEnv: processDirsEnv() });

/** `agentOperations` with the host inputs supplied. */
const operationsFor = (configPath: string, env: Parameters<typeof agentOperations>[1]) =>
  agentOperations(
    testPlace(configPath),
    env,
    restrictToOwner,
    processDirsEnv(),
    testDreamStatus.decisions,
  );

const SEVEN = [
  "topic-route",
  "topic-new",
  "topic-same",
  "event-kind",
  "question-resolved",
  "milestone-done",
  "human-readable",
] as const;
type Seven = (typeof SEVEN)[number];

/** Pinned from the tree before the change: the MCP executor's question of each operation. */
const QUESTION: Readonly<Record<Seven, string>> = {
  "topic-route":
    "Which of the listed topics does the record belong to? Answer with one option, or `none`.",
  "topic-new":
    "Is this group of records a real topic worth tracking? Answer p, the probability of yes.",
  "topic-same": "Are these two topics the same topic? Answer `same` or `different`.",
  "event-kind": "What kind of event is this record within its topic? Answer with one option.",
  "question-resolved":
    "Does the record resolve one of the topic's open questions? Answer with its key, or `none`.",
  "milestone-done": "Do the records show the milestone is done? Answer p, the probability of yes.",
  "human-readable":
    "Is this note worth showing to a person in the history? Answer p, the probability of yes.",
};
/** Pinned: the answer shape of each operation, its item's schema aside. */
const CHOICE_SHAPE = {
  type: "choice",
  answer_with: "value",
  value: "one of the options, as a string",
  confidence: "the probability of the chosen option, 0 to 1",
};
const PROBABILITY_SHAPE = {
  type: "probability",
  answer_with: "value",
  value: "p, the probability of yes, 0 to 1",
};
const SHAPE: Readonly<Record<Seven, Record<string, string>>> = {
  "topic-route": CHOICE_SHAPE,
  "topic-new": PROBABILITY_SHAPE,
  "topic-same": CHOICE_SHAPE,
  "event-kind": CHOICE_SHAPE,
  "question-resolved": CHOICE_SHAPE,
  "milestone-done": PROBABILITY_SHAPE,
  "human-readable": PROBABILITY_SHAPE,
};
/** Pinned: the decision model use under which the decision executor takes each operation. */
const USE: Readonly<Record<Seven, DecisionModelUse>> = {
  "topic-route": "topic_route",
  "topic-new": "topic_new",
  "topic-same": "topic_same",
  "event-kind": "event_kind",
  "question-resolved": "question_resolved",
  "milestone-done": "milestone_done",
  "human-readable": "human_readable",
};
const USES = SEVEN.map((op) => USE[op]);
const all = (mode: string): string => USES.map((use) => `${use}:${mode}`).join(",");

const ASKED = "fixture-asked";
const ASKED_QUESTION = "Is the fixture item done? Answer p, the probability of yes.";

let f: ClosedFixture;
const removals: Array<() => void> = [];
const PINNED = ["O2B_DEVICE_ID", "XDG_STATE_HOME", "LOCALAPPDATA"] as const;
let pinnedBefore: Record<string, string | undefined> = {};

beforeEach(() => {
  f = closedFixture();
  pinnedBefore = Object.fromEntries(PINNED.map((k) => [k, process.env[k]]));
  process.env["O2B_DEVICE_ID"] = "dev-a";
  process.env["XDG_STATE_HOME"] = join(f.m.parent, "state", "dev-a");
  process.env["LOCALAPPDATA"] = join(f.m.parent, "state", "dev-a");
});

afterEach(() => {
  for (const remove of removals.splice(0).toReversed()) remove();
  for (const k of PINNED) {
    if (pinnedBefore[k] === undefined) delete process.env[k];
    else process.env[k] = pinnedBefore[k];
  }
  f.cleanup();
});

/**
 * The five decisions of one theme that ask `topic-new`: from three sessions
 * on three days, the bar a new topic needs. Decisions, not notes: a note
 * would add a history question to the pinned counts.
 */
function newTopicDecisions(): void {
  [
    "Deprecation windows for the public API start next quarter",
    "Deprecation windows for the public API were drafted",
    "Deprecation windows for the public API got reviewed",
    "Deprecation windows for the public API were approved",
    "Deprecation windows for the public API announced today",
  ].forEach((text, i) => {
    if (i === 2 || i === 4) f.nextDay();
    f.decided(text, { session: `s${Math.ceil(i / 2)}` });
  });
}

/** Seeds that ask every one of the seven operations, produced into the queue. */
function sevenItems(): void {
  const shard = f.seedTopic("Shard compaction keeps monthly shard files small");
  f.seedTopic("Shard compaction window settings");
  f.signal("Shard compaction thresholds were tuned today");
  f.holdRecord(shard, f.held("We decided to compact shards monthly"));
  f.note("A note for the weekly history");
  f.seedItem(shard, TOPIC_QUESTION_KIND, { text: "Which compaction window ships first" });
  f.holdRecord(shard, f.signal("Shard compaction window answered: the nightly one ships first"));
  f.seedItem(shard, TOPIC_MILESTONE_KIND, { text: "Ship the first compaction window" });
  f.holdRecord(shard, f.signal("Shard compaction window shipped and the rollup ledger closed"));
  newTopicDecisions();
  produce();
  for (const op of SEVEN) expect(f.items(op).length).toBeGreaterThan(0);
}

function produce(): void {
  produceTopicQuestions(f.queue, readTopicQuestionState(f.a, f.still())!, {
    until: Number.POSITIVE_INFINITY,
    clock: f.still,
  });
}

/**
 * The variable of a run's credential beside its id: the `DREAM_*_ENV` export of
 * the paths door other than the run id's.
 */
const CREDENTIAL_ENV = String(
  Object.entries(dreamSession).find(
    ([name]) => name.startsWith("DREAM_") && name.endsWith("_ENV") && name !== "DREAM_RUN_ENV",
  )?.[1],
);

/** The environment naming a live run to the dream executor: its id and its credential. */
function runEnv(run: ReturnType<typeof createDreamRun>): Record<string, string> {
  const { record, ...credential } = run;
  return {
    [dreamSession.DREAM_RUN_ENV]: record.run,
    [CREDENTIAL_ENV]: String(Object.values(credential)[0]),
  };
}

/**
 * A run of this device's dream owner over `operations`, with its credential,
 * made at `now`: the fixture's clock, which every server in this process reads.
 */
function newRun(operations: ReadonlyArray<string>, now: number = f.still()) {
  const owner = readDreamOwner(f.a).owner!;
  return createDreamRun(f.a.deviceStateDir, {
    ownerRevision: owner.revision,
    budgetMs: 600_000,
    operations,
    privateAllowed: true,
    itemBudget: 1000,
    agent: "contract-agent",
    now,
  });
}

function serverFor(operations: ReadonlyArray<string>): DreamExecutorServer {
  const run = newRun(operations);
  const opened = openDreamExecutor({
    preferencePageProse: testDreamOperations.preferencePageProse,
    boardTopics: BOARD_TOPICS,
    dream: testDreamExecutor,
    env: runEnv(run),
    configPath: f.configPath,
    vault: null,
    now: f.still,
  });
  if (!opened.ok) throw new Error(opened.reason);
  return opened.server;
}

// oxlint-disable-next-line typescript/no-explicit-any -- the tool's JSON answer
function call(server: DreamExecutorServer, name: string, args: Record<string, unknown> = {}): any {
  const out = server.handle({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  }) as { result: { content: Array<{ text: string }> } };
  return JSON.parse(out.result.content[0]!.text);
}

/** Every item the server hands out, taken one after the other until none is left. */
function takeAll(server: DreamExecutorServer): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (;;) {
    const took = call(server, "dream_work_take");
    if (took.item === null) return out;
    out.push(took.item);
  }
}

/** The status view's groups under `env`: operation to its use, reasons and executor. */
function view(env: Record<string, string | undefined>) {
  const groups = waitingByOperation(queueStatusAt(f.m.root("dev-a"), { now: f.still() }), {
    ...host(),
    decisions: testDreamStatus.decisions,
    place: testPlace(f.configPath),
    env,
    now: f.still(),
  });
  return new Map(
    groups.map((g) => [
      g.operation,
      {
        use: g.use as string | null,
        reasons: g.reasons,
        executor: executorFor(g.operation, {
          ...host(),
          decisions: testDreamStatus.decisions,
          place: testPlace(f.configPath),
          env,
        }),
      },
    ]),
  );
}

/** A verified dream agent for this machine; its environment. */
function verifiedAgent(): Record<string, string> {
  const env = {
    XDG_STATE_HOME: process.env["XDG_STATE_HOME"]!,
    OPEN_SECOND_BRAIN_DREAM_AGENT_COMMAND: JSON.stringify(["fake-agent"]),
  };
  const { command } = resolveDreamAgentConfig({ config: {}, env });
  recordDreamAgentVerification(
    command!,
    { agent: "custom", model: "m", programVersion: null },
    testAgentStateDir(),
  );
  return env;
}

/** The decision executor's run under `env`, with a provider that answers nothing usable. */
async function decide(env: Record<string, string | undefined>) {
  const provider = new FakeDecisionProvider({ answer: () => ({ invalid: true }) });
  const result = await runDecisionExecutor(f.queue, {
    ...host(),
    until: Number.POSITIVE_INFINITY,
    clock: f.still,
    place: testPlace(f.configPath),
    provider,
    env,
  });
  return { result, uses: provider.requests.map((r) => r.use) };
}

describe("the seven topic operations are asked, answered and shaped as before (13.1)", () => {
  test("each registers its ask: the question, the answer shape isChoiceOperation gives and its decision model use", () => {
    expect([...CLOSED_OPERATIONS]).toEqual([...SEVEN]);
    for (const op of SEVEN) {
      expect(dreamWorkAsk(op)).toEqual({
        question: QUESTION[op],
        answer: isChoiceOperation(op) ? "choice" : "probability",
        use: USE[op],
      });
      const declared: DreamWorkAsk = DECIDE_ASKS[op];
      expect(declared).toEqual(dreamWorkAsk(op)!);
      expect(useOfOperation(op)).toBe(USE[op] as ReturnType<typeof useOfOperation>);
    }
  });

  test("the MCP dream executor serves each with the pinned question and answer shape", () => {
    sevenItems();
    const items = takeAll(serverFor(SEVEN));
    const seen = new Set<string>();
    for (const item of items) {
      const op = item["operation"] as Seven;
      seen.add(op);
      expect(item["question"]).toBe(QUESTION[op]);
      const { options, ...shape } = item["answer_shape"] as Record<string, unknown>;
      expect(shape).toEqual(SHAPE[op]);
      expect(options === undefined).toBe(SHAPE[op] === PROBABILITY_SHAPE);
    }
    expect([...seen].toSorted()).toEqual([...SEVEN].toSorted());
  });

  test("the launched agent is offered each unless its use is answered by the decision model", () => {
    const seven = (list: string[]): string[] => list.filter((op) => SEVEN.includes(op as Seven));
    expect(seven(operationsFor(f.configPath, {}))).toEqual([...SEVEN]);
    expect(seven(operationsFor(f.configPath, f.env(all("off"))))).toEqual([...SEVEN]);
    expect(seven(operationsFor(f.configPath, f.env(all("enforce"))))).toEqual([]);
    expect(seven(operationsFor(f.configPath, f.env(all("shadow"))))).toEqual([]);
    for (const op of SEVEN) {
      expect(seven(operationsFor(f.configPath, f.env(`${USE[op]}:enforce`)))).toEqual(
        SEVEN.filter((other) => other !== op),
      );
    }
  });

  test("the decision executor takes each under its own use only, and nothing with no model", async () => {
    sevenItems();
    expect((await decide({})).result.status).toBe("not-configured");
    for (const op of SEVEN) {
      // oxlint-disable-next-line no-await-in-loop -- one use at a time
      const { result, uses } = await decide(f.env(`${USE[op]}:enforce`));
      if (result.status !== "ran") throw new Error(result.status);
      expect(Object.keys(result.asked)).toEqual([...SEVEN]);
      const asked = Object.entries(result.asked).filter(([, n]) => n > 0);
      expect(asked).toEqual([[op, f.items(op).length]]);
      expect(new Set(uses)).toEqual(new Set([USE[op]]));
    }
  });

  test("the status view: no-model without a model or an agent, not-reached with either, each with its use", () => {
    sevenItems();
    const expectAll = (
      groups: ReturnType<typeof view>,
      reason: string,
      executor: boolean,
    ): void => {
      for (const op of SEVEN) {
        expect(groups.get(op)).toEqual({
          use: USE[op],
          reasons: { [reason]: f.items(op).length },
          executor,
        });
      }
    };
    expectAll(view({}), "no-model", false);
    expectAll(view(f.env(all("enforce"))), "not-reached", true);
    expectAll(view(f.env(all("shadow"))), "not-reached", true);
    expectAll(view(verifiedAgent()), "not-reached", true);
  });

  // The budget of a test that starts the command line (`tests/helpers/cli-timeout.ts`).
  test(
    "a spawned o2b mcp --tool-profile dream-executor serves a topic-new question with the question DECIDE_ASKS registers",
    async () => {
      // The spawned server reads the wall clock: it rechecks the question's
      // records for recency (`topics.quiet_days`) and the run for expiry at
      // the time the suite runs. So the records are written a few days
      // before that time, not at the fixture's fixed dates, and the run is
      // made at it: at the fixed dates, the take would serve nothing once
      // the suite runs a month after them.
      f.setClock(Math.max(f.still(), Date.now() - 3 * DAY_MS));
      newTopicDecisions();
      produce();
      expect(f.items("topic-new").length).toBe(1);
      const run = newRun(["topic-new"], Date.now());
      const lines = [
        { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "dream_work_take", arguments: {} },
        },
      ];
      const r = await runCli(
        ["mcp", "--tool-profile", "dream-executor", "--config", f.configPath],
        {
          env: {
            ...runEnv(run),
            O2B_DEVICE_ID: "dev-a",
            HOME: join(f.m.parent, "home"),
            XDG_STATE_HOME: process.env["XDG_STATE_HOME"]!,
            LOCALAPPDATA: process.env["LOCALAPPDATA"]!,
            OPEN_SECOND_BRAIN_STORE_ROOT: f.m.root("dev-a"),
          },
          stdin: `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
        },
      );
      expect(r.returncode).toBe(0);
      const answers = r.stdout
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map(
          (line) =>
            JSON.parse(line) as { id: number; result: { content: Array<{ text: string }> } },
        );
      const take = answers.find((a) => a.id === 2)!;
      const item = JSON.parse(take.result.content[0]!.text).item as Record<string, unknown>;
      expect(item["operation"]).toBe("topic-new");
      expect(item["question"]).toBe(DECIDE_ASKS["topic-new"].question);
      expect(item["question"]).toBe(QUESTION["topic-new"]);
    },
    CLI_SPAWN_BUDGET_MS,
  );
});

/** Register an operation with an ask and no use (removed after the test) and queue one item of it. */
function registerAsked(): void {
  removals.push(
    registerDreamWorkOperation({
      name: ASKED,
      closedPredecessor: "release",
      ask: { question: ASKED_QUESTION, answer: "probability" },
      validate: (answer) =>
        typeof (answer.value as { p?: unknown } | undefined)?.p === "number"
          ? null
          : "the answer must carry p",
      currentInput: (item) => ({ input_hash: item.body.input_hash }),
      apply: () => [],
    }),
  );
  const spec: ProduceSpec = {
    operation: ASKED,
    subject: "s1",
    occurrence: "2026-12-01/s1",
    input: "s1",
    prompt_version: "1",
    schema_version: "1",
    answer_schema: { type: "probability" },
    after: [],
    resources: [],
    evidence: ["ev-s1"],
    payload: { about: "s1" },
    sources: ["shared"],
  };
  produceWork(f.queue, spec);
}

describe("an operation with an ask and no use is the launched agent's (13.1)", () => {
  test("offered by agentOperations whatever the decision model answers: the exact offer under each mode is the text operations, the asks no model answers, and it (review of WP13, ruling 7)", () => {
    registerAsked();
    // Pinned: the text operations and the asks without a use this build registers
    // (the board's three since WP14 14.1b).
    const TEXT = ["board-candidates", "rollup-summary", "topic-wording"];
    const AGENT_ONLY = ["board-route", "board-same"];
    const offer = (env: Record<string, string | undefined>) =>
      operationsFor(f.configPath, env).toSorted();
    const set = (...names: string[]) => names.toSorted();
    expect(textOperationNames().toSorted()).toEqual(TEXT);
    expect(offer({})).toEqual(set(...TEXT, ...SEVEN, ...AGENT_ONLY, ASKED));
    expect(offer(f.env(all("off")))).toEqual(set(...TEXT, ...SEVEN, ...AGENT_ONLY, ASKED));
    expect(offer(f.env(all("enforce")))).toEqual(set(...TEXT, ...AGENT_ONLY, ASKED));
    expect(offer(f.env(all("shadow")))).toEqual(set(...TEXT, ...AGENT_ONLY, ASKED));
    expect(offer(f.env(`${USE["topic-same"]}:enforce`))).toEqual(
      set(...TEXT, ...SEVEN.filter((op) => op !== "topic-same"), ...AGENT_ONLY, ASKED),
    );
  });

  test("never taken by the decision executor, whatever use is in force", async () => {
    registerAsked();
    const { result } = await decide(f.env(all("enforce")));
    if (result.status !== "ran") throw new Error(result.status);
    expect(Object.keys(result.asked)).not.toContain(ASKED);
    const [item] = f.items(ASKED);
    expect({ state: item!.state, attempts: item!.attempts }).toEqual({
      state: "waiting",
      attempts: 0,
    });
  });

  test("the status view: waiting for the agent (no-agent without one, not-reached with one), never no-executor", () => {
    registerAsked();
    expect(view({}).get(ASKED)).toEqual({
      use: null,
      reasons: { "no-agent": 1 },
      executor: false,
    });
    expect(view(f.env(all("enforce"))).get(ASKED)).toEqual({
      use: null,
      reasons: { "no-agent": 1 },
      executor: false,
    });
    expect(view(verifiedAgent()).get(ASKED)).toEqual({
      use: null,
      reasons: { "not-reached": 1 },
      executor: true,
    });
  });

  test("the MCP executor serves it with its question and answer shape, and takes its answer", () => {
    registerAsked();
    const server = serverFor([ASKED]);
    const [item] = takeAll(server);
    expect(item!["question"]).toBe(ASKED_QUESTION);
    expect(item!["answer_shape"]).toEqual(PROBABILITY_SHAPE);
    const answered = call(server, "dream_work_answer", {
      id: item!["id"],
      generation: item!["generation"],
      value: 0.8,
      model: "m",
    });
    expect(answered.status).toBe("accepted");
    expect(f.items(ASKED)[0]!.answer?.value).toEqual({
      p: 0.8,
      provider: "contract-agent",
      model: "m",
    });
  });
});

describe("an operation with a use the decision executor builds no request for (review of WP13, finding 5)", () => {
  const UNBUILT = "fixture-unbuilt";
  test("never taken by the decision executor under its use, no count becomes NaN, and the item waits untouched", async () => {
    const remove = registerDreamWorkOperation({
      name: UNBUILT,
      closedPredecessor: "release",
      ask: { question: ASKED_QUESTION, answer: "probability", use: "topic_route" },
      validate: () => null,
      currentInput: (item) => ({ input_hash: item.body.input_hash }),
      apply: () => [],
    });
    try {
      produceWork(f.queue, {
        operation: UNBUILT,
        subject: "u1",
        occurrence: "2026-12-01/u1",
        input: "u1",
        prompt_version: "1",
        schema_version: "1",
        answer_schema: { type: "probability" },
        after: [],
        resources: [],
        evidence: ["ev-u1"],
        payload: { about: "u1" },
        sources: ["shared"],
      });
      const { result, uses } = await decide(f.env(all("enforce")));
      if (result.status !== "ran") throw new Error(result.status);
      expect(Object.keys(result.asked)).toEqual([...SEVEN]);
      for (const n of Object.values(result.asked)) expect(Number.isFinite(n)).toBe(true);
      expect(uses).toEqual([]);
      const [item] = f.items(UNBUILT);
      expect({ state: item!.state, attempts: item!.attempts, release: item!.last_release }).toEqual(
        { state: "waiting", attempts: 0, release: null },
      );
    } finally {
      remove();
    }
  });
});

describe("a closed operation with neither ask nor text (13.1)", () => {
  test("stays no-executor, is offered to nobody and served with its own schema only", () => {
    const ops = registerFixtureOperations("release");
    removals.push(() => ops.unregister());
    produceWork(f.queue, {
      operation: FIXTURE_CLOSED,
      subject: "c1",
      occurrence: "2026-12-01/c1",
      input: "c1",
      prompt_version: "1",
      schema_version: "1",
      answer_schema: { enum: ["yes", "no"] },
      after: [],
      resources: [],
      evidence: ["ev-c1"],
      payload: { question: "about c1?" },
      sources: ["shared"],
    });
    expect(dreamWorkAsk(FIXTURE_CLOSED)).toBeNull();
    for (const env of [{}, f.env(all("enforce")), verifiedAgent()]) {
      expect(view(env).get(FIXTURE_CLOSED)).toEqual({
        use: null,
        reasons: { "no-executor": 1 },
        executor: false,
      });
      expect(operationsFor(f.configPath, env)).not.toContain(FIXTURE_CLOSED);
    }
  });
});

describe("the executors read the ask, not the topic lists (13.1, closing review part 3 finding 12)", () => {
  test("no module of the dream queue, and not the MCP dream executor, imports a topic list name of the topics", () => {
    const root = join(import.meta.dir, "..", "..", "..", "..");
    const queueDir = join(root, "src", "core", "dream", "queue");
    const files = [
      ...readdirSync(queueDir)
        .filter((name) => name.endsWith(".ts"))
        .map((name) => join(queueDir, name)),
      join(root, "src", "mcp", "dream-executor.ts"),
    ];
    const banned = new Set([
      "CLOSED_OPERATIONS",
      "useOfOperation",
      "isClosedOperation",
      "isChoiceOperation",
    ]);
    const found: string[] = [];
    const importRe =
      /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["'][^"']*decide-(?:operations|questions)\.ts["']/gu;
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(importRe)) {
        for (const raw of match[1]!.split(",")) {
          const name = raw
            .trim()
            .replace(/^type\s+/u, "")
            .split(/\s+as\s+/u)[0]!
            .trim();
          if (banned.has(name)) found.push(`${file.slice(root.length + 1)}: ${name}`);
        }
      }
    }
    expect(found).toEqual([]);
  });

  test("no executor holds a table of operation names: a registered operation's name is spelled in the four executors only as a case of the decision executor's request builder, whose cases are exactly the seven (review of WP13, ruling 7)", () => {
    const root = join(import.meta.dir, "..", "..", "..", "..");
    const queueDir = join(root, "src", "core", "dream", "queue");
    const files = [
      join(queueDir, "decision-executor.ts"),
      join(queueDir, "agent-executor.ts"),
      join(queueDir, "status-view.ts"),
      join(root, "src", "mcp", "dream-executor.ts"),
    ];
    const names = [...new Set([...askedOperationNames(), ...textOperationNames(), ...SEVEN])];
    const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    const spelled = new RegExp(`["'\`](${names.map(escape).join("|")})["'\`]`, "u");
    const found: string[] = [];
    const cases: string[] = [];
    for (const file of files) {
      const lines = readFileSync(file, "utf8").split("\n");
      const builder = lines.findIndex((line) => line.startsWith("function buildRequest("));
      const builderEnd =
        builder < 0 ? -1 : lines.findIndex((line, i) => i > builder && line === "}");
      lines.forEach((line, i) => {
        const match = spelled.exec(line);
        if (match === null) return;
        const inBuilder = file.endsWith("decision-executor.ts") && i > builder && i < builderEnd;
        if (inBuilder && /^\s*case ["'`][^"'`]+["'`]:/u.test(line)) {
          cases.push(match[1]!);
          return;
        }
        found.push(`${file.slice(root.length + 1)}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(found).toEqual([]);
    expect(cases).toEqual([...SEVEN]);
  });
});
