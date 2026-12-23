import {
  readTopicQuestionState,
  produceTopicQuestions,
} from "../../../helpers/topic-operations.ts";
import { testAgentStateDir, testPlace } from "../../../helpers/dream-place.ts";
/**
 * The pin of the seven topic operations' executors (change task-board,
 * lead ruling on the report of WP14's second part, part A point 4): what
 * each executor does with a topic operation, held as literals measured on
 * the committed tree before the board's `serve` and `deviceBound` traits
 * were added, so a change of any executor's reading of a topic operation
 * fails here.
 *
 *  - the question and the answer shape the MCP dream executor serves;
 *  - the decision model uses the decision executor asks under each mode;
 *  - the operations the launched agent is offered under each mode;
 *  - the status view's use, reasons and executor of each operation, with
 *    no model and no agent, under each mode, and with a verified agent.
 *
 * The seeds are those of `executor-contract.test.ts`: records that ask
 * every one of the seven operations.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";

import { agentOperations } from "../../../helpers/dream-assembly.ts";
import { resolveDreamAgentConfig } from "../../../../src/core/dream/queue/agent-config.ts";
import { recordDreamAgentVerification } from "../../../../src/core/dream/queue/agent-verified.ts";
import { runDecisionExecutor } from "../../../../src/core/dream/queue/decision-executor.ts";
import * as dreamSession from "../../../../src/core/paths/index.ts";
import { queueStatusAt } from "../../../../src/core/dream/queue/queue.ts";
import { createDreamRun } from "../../../../src/core/dream/queue/run-record.ts";
import { executorFor, waitingByOperation } from "../../../../src/core/dream/queue/status-view.ts";
import { readDreamOwner } from "../../../../src/core/dream/owner/owner.ts";
import {
  TOPIC_MILESTONE_KIND,
  TOPIC_QUESTION_KIND,
} from "../../../../src/core/topics/constants.ts";
import { openDreamExecutor } from "../../../../src/mcp/dream-executor.ts";
import { FakeDecisionProvider } from "../../../helpers/fake-decision-provider.ts";
import { closedFixture, type ClosedFixture } from "../../topics/fixtures/closed-fixture.ts";
import { restrictToOwner } from "../../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import {
  testDreamStatus,
  testDreamExecutor,
  testDreamOperations,
} from "../../../helpers/dream-operations.ts";
import { BOARD_TOPICS } from "../../../helpers/board-topics.ts";

const SEVEN = [
  "topic-route",
  "topic-new",
  "topic-same",
  "event-kind",
  "question-resolved",
  "milestone-done",
  "human-readable",
] as const;
const USES = [
  "topic_route",
  "topic_new",
  "topic_same",
  "event_kind",
  "question_resolved",
  "milestone_done",
  "human_readable",
] as const;
const all = (mode: string): string => USES.map((use) => `${use}:${mode}`).join(",");
const MODES = ["off", "shadow", "enforce"] as const;

let f: ClosedFixture;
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
  for (const k of PINNED) {
    if (pinnedBefore[k] === undefined) delete process.env[k];
    else process.env[k] = pinnedBefore[k];
  }
  f.cleanup();
});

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
  // Decisions from three sessions on three days, the bar a new topic needs;
  // not notes, which would add history questions to the pinned counts.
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
  produceTopicQuestions(f.queue, readTopicQuestionState(f.a, f.still())!, {
    until: Number.POSITIVE_INFINITY,
    clock: f.still,
  });
}

/** The variable of a run's credential beside its id. */
const CREDENTIAL_ENV = String(
  Object.entries(dreamSession).find(
    ([name]) => name.startsWith("DREAM_") && name.endsWith("_ENV") && name !== "DREAM_RUN_ENV",
  )?.[1],
);

/** Every item the MCP dream executor hands a run over the seven, one take after the other. */
function servedItems(): Array<Record<string, unknown>> {
  const owner = readDreamOwner(f.a).owner!;
  const { record, ...credential } = createDreamRun(f.a.deviceStateDir, {
    ownerRevision: owner.revision,
    budgetMs: 600_000,
    operations: SEVEN,
    privateAllowed: true,
    itemBudget: 1000,
    agent: "pin-agent",
    now: f.still(),
  });
  const opened = openDreamExecutor({
    preferencePageProse: testDreamOperations.preferencePageProse,
    boardTopics: BOARD_TOPICS,
    dream: testDreamExecutor,
    env: {
      [dreamSession.DREAM_RUN_ENV]: record.run,
      [CREDENTIAL_ENV]: String(Object.values(credential)[0]),
    },
    configPath: f.configPath,
    vault: null,
    now: f.still,
  });
  if (!opened.ok) throw new Error(opened.reason);
  const out: Array<Record<string, unknown>> = [];
  for (;;) {
    const answer = opened.server.handle({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "dream_work_take", arguments: {} },
    }) as { result: { content: Array<{ text: string }> } };
    const item = JSON.parse(answer.result.content[0]!.text).item as Record<string, unknown> | null;
    if (item === null) return out;
    out.push(item);
  }
}

/** What the MCP executor served per operation: its question and its answer shape without options. */
function served(): Record<string, { question: unknown; shape: unknown; options: boolean }> {
  const out: Record<string, { question: unknown; shape: unknown; options: boolean }> = {};
  for (const item of servedItems()) {
    const { options, ...shape } = item["answer_shape"] as Record<string, unknown>;
    out[item["operation"] as string] = {
      question: item["question"],
      shape,
      options: Array.isArray(options),
    };
  }
  return out;
}

/** The uses the decision executor asked under `env` (sorted, once each), or its status. */
async function decided(env: Record<string, string | undefined>): Promise<string[] | string> {
  const provider = new FakeDecisionProvider({ answer: () => ({ invalid: true }) });
  const result = await runDecisionExecutor(f.queue, {
    platformDirsEnv: processDirsEnv(),
    protectToOwner: restrictToOwner,
    until: Number.POSITIVE_INFINITY,
    clock: f.still,
    place: testPlace(f.configPath),
    provider,
    env,
  });
  if (result.status !== "ran") return result.status;
  return [...new Set(provider.requests.map((r) => r.use as string))].toSorted();
}

/** The seven, as `agentOperations` offers them under `env`. */
function offered(env: Record<string, string | undefined>): string[] {
  return agentOperations(
    testPlace(f.configPath),
    env,
    restrictToOwner,
    processDirsEnv(),
    testDreamStatus.decisions,
  ).filter((op) => (SEVEN as readonly string[]).includes(op));
}

/** The status view of the seven under `env`: use, reasons and executor per operation. */
function viewed(env: Record<string, string | undefined>): Record<string, unknown> {
  const groups = waitingByOperation(queueStatusAt(f.m.root("dev-a"), { now: f.still() }), {
    decisions: testDreamStatus.decisions,
    platformDirsEnv: processDirsEnv(),
    protectToOwner: restrictToOwner,
    place: testPlace(f.configPath),
    env,
    now: f.still(),
  });
  return Object.fromEntries(
    groups
      .filter((g) => (SEVEN as readonly string[]).includes(g.operation))
      .map((g) => [
        g.operation,
        {
          use: g.use,
          count: g.count,
          reasons: g.reasons,
          executor: executorFor(g.operation, {
            decisions: testDreamStatus.decisions,
            platformDirsEnv: processDirsEnv(),
            protectToOwner: restrictToOwner,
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

/** Compare `actual` with the literal measured on the tree before part B. */
function pin(actual: unknown, pinned: unknown): void {
  expect(actual).toEqual(pinned);
}

describe("the pin of the seven topic operations' executors (part A point 4)", () => {
  test("the MCP dream executor serves each with the pinned question and answer shape", () => {
    sevenItems();
    pin(served(), SERVED);
  });

  for (const mode of ["none", ...MODES] as const) {
    test(`the decision executor asks the pinned uses, each mode on its own items: ${mode}`, async () => {
      sevenItems();
      pin(await decided(mode === "none" ? {} : f.env(all(mode))), DECIDED[mode]);
    });
  }

  test("the launched agent is offered the pinned operations under each mode", () => {
    const out: Record<string, unknown> = { none: offered({}) };
    for (const mode of MODES) out[mode] = offered(f.env(all(mode)));
    out["one-enforce"] = Object.fromEntries(
      USES.map((use) => [use, offered(f.env(`${use}:enforce`))]),
    );
    pin(out, OFFERED);
  });

  test("the status view gives the pinned use, reasons and executor of each operation", () => {
    sevenItems();
    const out: Record<string, unknown> = { none: viewed({}) };
    for (const mode of MODES) out[mode] = viewed(f.env(all(mode)));
    out["agent"] = viewed(verifiedAgent());
    out["agent-enforce"] = viewed({ ...verifiedAgent(), ...f.env(all("enforce")) });
    pin(out, VIEWED);
  });
});

// ----- The literals, measured on the committed tree before part B ---------

const SERVED: unknown = {
  "event-kind": {
    options: true,
    question: "What kind of event is this record within its topic? Answer with one option.",
    shape: {
      answer_with: "value",
      confidence: "the probability of the chosen option, 0 to 1",
      type: "choice",
      value: "one of the options, as a string",
    },
  },
  "human-readable": {
    options: false,
    question:
      "Is this note worth showing to a person in the history? Answer p, the probability of yes.",
    shape: {
      answer_with: "value",
      type: "probability",
      value: "p, the probability of yes, 0 to 1",
    },
  },
  "milestone-done": {
    options: false,
    question: "Do the records show the milestone is done? Answer p, the probability of yes.",
    shape: {
      answer_with: "value",
      type: "probability",
      value: "p, the probability of yes, 0 to 1",
    },
  },
  "question-resolved": {
    options: true,
    question:
      "Does the record resolve one of the topic's open questions? Answer with its key, or `none`.",
    shape: {
      answer_with: "value",
      confidence: "the probability of the chosen option, 0 to 1",
      type: "choice",
      value: "one of the options, as a string",
    },
  },
  "topic-new": {
    options: false,
    question:
      "Is this group of records a real topic worth tracking? Answer p, the probability of yes.",
    shape: {
      answer_with: "value",
      type: "probability",
      value: "p, the probability of yes, 0 to 1",
    },
  },
  "topic-route": {
    options: true,
    question:
      "Which of the listed topics does the record belong to? Answer with one option, or `none`.",
    shape: {
      answer_with: "value",
      confidence: "the probability of the chosen option, 0 to 1",
      type: "choice",
      value: "one of the options, as a string",
    },
  },
  "topic-same": {
    options: true,
    question: "Are these two topics the same topic? Answer `same` or `different`.",
    shape: {
      answer_with: "value",
      confidence: "the probability of the chosen option, 0 to 1",
      type: "choice",
      value: "one of the options, as a string",
    },
  },
};
const DECIDED: Readonly<Record<"none" | (typeof MODES)[number], unknown>> = {
  enforce: [
    "event_kind",
    "human_readable",
    "milestone_done",
    "question_resolved",
    "topic_new",
    "topic_route",
    "topic_same",
  ],
  none: "not-configured",
  off: [],
  shadow: [
    "event_kind",
    "human_readable",
    "milestone_done",
    "question_resolved",
    "topic_new",
    "topic_route",
    "topic_same",
  ],
};
/** The seven in their registration order, as the agent is offered them. */
const OFFER_ORDER = [
  "topic-route",
  "topic-new",
  "topic-same",
  "event-kind",
  "question-resolved",
  "milestone-done",
  "human-readable",
];
const OFFERED: unknown = {
  none: OFFER_ORDER,
  off: OFFER_ORDER,
  shadow: [],
  enforce: [],
  // One use in enforce: every operation but the one of that use.
  "one-enforce": Object.fromEntries(
    USES.map((use) => [use, OFFER_ORDER.filter((op) => op.replaceAll("-", "_") !== use)]),
  ),
};
/**
 * The waiting items of each operation on the seeds, measured. A held rule
 * is never asked `event-kind` (a topic item comes from notes and decision
 * events only), and the held note is also asked `human-readable`.
 */
const COUNT: Readonly<Record<string, number>> = {
  "event-kind": 1,
  "human-readable": 2,
  "milestone-done": 1,
  "question-resolved": 2,
  "topic-new": 1,
  "topic-route": 1,
  "topic-same": 1,
};
/** Every operation's group: its use, its count, every item under `reason`, and `executor`. */
function groupsOf(reason: string, executor: boolean): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(COUNT).map(([op, n]) => [
      op,
      { use: op.replaceAll("-", "_"), count: n, reasons: { [reason]: n }, executor },
    ]),
  );
}
const VIEWED: unknown = {
  none: groupsOf("no-model", false),
  off: groupsOf("no-model", false),
  shadow: groupsOf("not-reached", true),
  enforce: groupsOf("not-reached", true),
  agent: groupsOf("not-reached", true),
  "agent-enforce": groupsOf("not-reached", true),
};
