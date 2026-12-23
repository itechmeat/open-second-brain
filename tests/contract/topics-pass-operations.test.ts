/**
 * What the topics take from the dream and the decision model for a pass.
 * Each member is the binding of its owner's door, every entry refuses a
 * missing one by its name before it reads or writes anything, on a dry run
 * too, and a refusal raised inside a pass leaves the catches that absorb
 * every other failure.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";

import { AGENT_PROGRAMS } from "../../src/core/runtime/run-program.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { o2bCommand } from "../../src/core/maintenance/o2b-command.ts";
import { openDecisionModel } from "../../src/core/decision-model/index.ts";
import { openDream } from "../../src/core/dream/index.ts";
import type { DreamRunSummary } from "../../src/core/dream/index.ts";
import { MissingOperationError } from "../../src/core/paths/index.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import {
  prepareClosedQuestions,
  TOPIC_ASK_MEMBERS,
  type PrepareClosedQuestionsOptions,
} from "../../src/core/topics/decide-auto.ts";
import { registerTopicWorkOperations } from "../../src/core/topics/decide-operations.ts";
import {
  TOPIC_PLANNING_MEMBERS,
  TOPIC_WORK_MEMBERS,
} from "../../src/core/topics/decide-questions.ts";
import type { TopicPassOperations } from "../../src/core/topics/index.ts";
import { withTopicPass } from "../../src/core/topics/dream-topic-step.ts";
import { runAutoTopicPlanning, runTopicPlanning } from "../../src/core/topics/planning.ts";
import { closedFixture, type ClosedFixture } from "../core/topics/fixtures/closed-fixture.ts";
import { fileContents } from "../core/topics/fixtures/store-files.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { answerClosedQuestions, bindTestDreamOwner } from "../helpers/closed-answers.ts";
import { testDreamOperations } from "../helpers/dream-operations.ts";
import { testPlace } from "../helpers/dream-place.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { testTopicOperations } from "../helpers/topic-operations.ts";

const { BOARD_HOST } = await openInstall().boardHost();

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

type Member = keyof TopicPassOperations;

let f: ClosedFixture;
let device: string | undefined;
beforeEach(() => {
  f = closedFixture();
  // An entry that opens the store itself does so as this device.
  device = process.env["O2B_DEVICE_ID"];
  process.env["O2B_DEVICE_ID"] = "dev-a";
});
afterEach(() => {
  if (device === undefined) delete process.env["O2B_DEVICE_ID"];
  else process.env["O2B_DEVICE_ID"] = device;
  f.cleanup();
});

const summary = { changed: false } as unknown as DreamRunSummary;

function step(operations: TopicPassOperations, dryRun: boolean): DreamRunSummary {
  return withTopicPass(
    summary,
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      place: testPlace(f.configPath),
      operations: testDreamOperations,
      now: new Date(f.still()),
      dryRun,
    },
    operations,
  );
}

function front(
  topicOperations: TopicPassOperations,
  own: Partial<PrepareClosedQuestionsOptions> = {},
) {
  return prepareClosedQuestions(null, {
    platformDirsEnv: processDirsEnv(),
    protectToOwner: restrictToOwner,
    o2bCommand,
    boardHost: BOARD_HOST,
    agentHost: AGENT_PROGRAMS,
    place: testPlace(f.configPath),
    operations: testDreamOperations,
    topicOperations,
    now: f.still,
    env: f.env(""),
    ...own,
  });
}

const planning = (operations: TopicPassOperations) =>
  runTopicPlanning(f.a, {
    agent: "dream",
    now: f.now,
    place: testPlace(f.configPath),
    operations,
  });

const auto = (operations: TopicPassOperations, configPath: string) =>
  runAutoTopicPlanning({ place: testPlace(configPath), operations, now: f.still });

type Entry = readonly [string, (operations: TopicPassOperations, configPath: string) => unknown];
const ENTRIES: ReadonlyArray<readonly [string, Readonly<Record<string, true>>, Entry[]]> = [
  [
    "the registration",
    TOPIC_WORK_MEMBERS,
    [["registerTopicWorkOperations", registerTopicWorkOperations]],
  ],
  [
    "the closed questions",
    TOPIC_ASK_MEMBERS,
    [
      [
        "prepareClosedQuestions",
        (operations, configPath) => front(operations, { place: testPlace(configPath) }),
      ],
    ],
  ],
  [
    "the planning",
    TOPIC_PLANNING_MEMBERS,
    [
      ["runTopicPlanning", planning],
      ["runAutoTopicPlanning", auto],
      ["the topic step", (operations) => step(operations, false)],
      ["the topic step of a dry run", (operations) => step(operations, true)],
    ],
  ],
];

async function refusalOf(call: () => unknown): Promise<unknown> {
  try {
    await call();
  } catch (err) {
    return err;
  }
  return undefined;
}

test("the composer gives exactly the members the entries ask for, each its owner's", async () => {
  const wanted = new Set(ENTRIES.flatMap(([, members]) => Object.keys(members)));
  expect(Object.keys(testTopicOperations).toSorted()).toEqual([...wanted].toSorted());
  const owners: Record<string, unknown> = {
    ...(await openDream().groups("queue", "executors")),
    ...(await openDecisionModel().groups("questions", "topicQuestions", "operations")),
  };
  for (const [name, value] of Object.entries(testTopicOperations)) {
    expect([name, value === owners[name]]).toEqual([name, true]);
  }
});

for (const [group, members, entries] of ENTRIES) {
  describe(`${group}, without a member`, () => {
    test.each(Object.keys(members))("%s", async (member) => {
      const partial = {
        ...testTopicOperations,
        [member]: undefined,
      } as unknown as TopicPassOperations;
      f.held("A note about the garden path");
      const before = fileContents(f.m.parent);
      // Where the store is not there, or names no device, a pass answers early.
      const { OPEN_SECOND_BRAIN_STORE_ROOT: root } = process.env;
      const places = [
        { root: root!, configPath: f.configPath },
        { root: join(f.m.parent, "no-store"), configPath: f.configPath },
        { root: root!, configPath: join(f.m.parent, "no-config.yaml") },
      ];
      for (const place of places) {
        process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = place.root;
        if (place.configPath !== f.configPath) delete process.env["O2B_DEVICE_ID"];
        for (const [name, call] of entries) {
          const said = await refusalOf(() => call(partial, place.configPath));
          expect([name, said instanceof MissingOperationError]).toEqual([name, true]);
          expect((said as Error).message).toContain(member);
        }
      }
      process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = root;
      expect(fileContents(f.m.parent)).toEqual(before);
    });
  });
}

test.each(["loadBrainConfig", "preferencePageProse"])(
  "the closed questions without %s of the dream are refused by that name",
  async (member) => {
    const operations = { ...testDreamOperations, [member]: undefined } as never;
    const before = fileContents(f.m.parent);
    const said = await refusalOf(() => front(testTopicOperations, { operations }));
    expect(said).toBeInstanceOf(MissingOperationError);
    expect((said as Error).message).toContain(member);
    expect(fileContents(f.m.parent)).toEqual(before);
  },
);

describe("a failure inside a pass", () => {
  const refuse = (): never => {
    throw new MissingOperationError("a deeper consumer needs someOperation");
  };
  const broken = (): never => {
    throw new Error("the disk is gone");
  };
  /** A process that meets the owner's claim for the first time waits one pass. */
  const ownerSettled = async (): Promise<void> => {
    bindTestDreamOwner(f.a, f.now);
    await front(testTopicOperations);
    expect(await front(testTopicOperations)).toBeDefined();
  };
  const having = (member: Member, value: () => never): TopicPassOperations =>
    ({ ...testTopicOperations, [member]: value }) as TopicPassOperations;

  test.each(["dreamQueueOn", "runDecisionExecutor", "runAgentExecutor"] as const)(
    "of the closed questions, in %s: a refusal by name leaves, another failure asks nothing",
    async (member) => {
      await ownerSettled();
      expect(await refusalOf(() => front(having(member, refuse)))).toBeInstanceOf(
        MissingOperationError,
      );
      expect(await front(having(member, broken))).toBeUndefined();
    },
  );

  test("of the settings of the budget: another failure takes the default budget", async () => {
    await ownerSettled();
    const withSettings = (loadBrainConfig: () => never) =>
      front(testTopicOperations, { operations: { ...testDreamOperations, loadBrainConfig } });
    expect(await refusalOf(() => withSettings(refuse))).toBeInstanceOf(MissingOperationError);
    expect(await withSettings(broken)).toMatchObject({ agent: { status: "skipped" } });
  });

  test.each(["readDreamWork", "markAppliedByPlanning"] as const)(
    "of the planning, in %s: a refusal by name leaves the pass",
    (member) => {
      for (let i = 0; i < 5; i++) {
        f.nextDay();
        f.held(`Shard compaction keeps monthly shard files small ${i}`, { session: `s${i % 3}` });
      }
      answerClosedQuestions(f.a, undefined, { now: f.now });
      expect(() => step(having(member, refuse), false)).toThrow(MissingOperationError);
      expect(step(having(member, broken), false).topics?.report).toMatchObject({
        status: "error",
        error: "the disk is gone",
      });
    },
  );
});
