/**
 * The front door of the closed questions and the read of the last planning
 * pass need the host operations and facts of their caller: without one the
 * call is refused by name before it reads or writes, also where it would
 * answer early, and is never answered as "no questions" or "no pass yet".
 */
import { afterEach, beforeEach, expect, test } from "bun:test";

import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { AGENT_PROGRAMS } from "../../../src/core/runtime/run-program.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { o2bCommand } from "../../../src/core/maintenance/o2b-command.ts";
import { MissingOperationError } from "../../../src/core/paths/index.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import {
  prepareClosedQuestions,
  type PrepareClosedQuestionsOptions,
} from "../../../src/core/topics/decide-auto.ts";
import { readTopicPlanOutcome } from "../../../src/core/topics/plan-outcome.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { testDreamOperations } from "../../helpers/dream-operations.ts";
import { testTopicOperations } from "../../helpers/topic-operations.ts";
import { closedFixture, type ClosedFixture } from "./fixtures/closed-fixture.ts";
import { fileContents } from "./fixtures/store-files.ts";

const { BOARD_HOST } = await openInstall().boardHost();

let f: ClosedFixture | undefined;
const suiteDevice = process.env["O2B_DEVICE_ID"];
beforeEach(() => {
  f = undefined;
  // The fixture's config names its device; the suite's own must not hide it.
  delete process.env["O2B_DEVICE_ID"];
});
afterEach(() => {
  f?.cleanup();
  if (suiteDevice !== undefined) process.env["O2B_DEVICE_ID"] = suiteDevice;
});

const CASES = [
  ["on the device of the dream owner", true],
  ["on a brain with no owner, which answers early", false],
] as const;

function options(m: ClosedFixture): PrepareClosedQuestionsOptions {
  return {
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    boardHost: BOARD_HOST,
    o2bCommand,
    place: testPlace(m.configPath),
    agentHost: AGENT_PROGRAMS,
    operations: testDreamOperations,
    topicOperations: testTopicOperations,
    now: m.still,
    env: {},
  };
}

/** A brain with a topic and a record that would be asked about. */
function brain(bindOwner: boolean): ClosedFixture {
  f = closedFixture({ bindOwner });
  f.seedTopic("Shard compaction window tuning");
  f.held("Shard compaction notes from meeting 1");
  return f;
}

test.each(CASES)("without the owner protection %s nothing is asked", async (_name, bound) => {
  const m = brain(bound);
  const before = fileContents(m.m.parent);
  await expect(
    prepareClosedQuestions(null, { ...options(m), protectToOwner: undefined as never }),
  ).rejects.toThrow("owner protection is required");
  expect(fileContents(m.m.parent)).toEqual(before);
});

for (const member of [
  "platformDirsEnv",
  "boardHost",
  "o2bCommand",
  "place",
  "agentHost",
  "operations",
  "topicOperations",
] as const) {
  test.each(CASES)(`without ${member} %s the call is refused by name`, async (_name, bound) => {
    const m = brain(bound);
    const before = fileContents(m.m.parent);
    const refused = await prepareClosedQuestions(null, {
      ...options(m),
      [member]: undefined as never,
    }).then(
      () => null,
      (err: unknown) => err,
    );
    expect(refused).toBeInstanceOf(MissingOperationError);
    expect((refused as Error).message).toContain(member);
    expect(fileContents(m.m.parent)).toEqual(before);
  });
}

test("with every operation the questions are asked on the owner's device alone", async () => {
  const m = brain(true);
  // This process meets the owner's claim for the first time: it waits one pass.
  expect(await prepareClosedQuestions(null, options(m))).toBeUndefined();
  expect((await prepareClosedQuestions(null, options(m)))?.produced).toBeGreaterThan(0);
  m.cleanup();
  const other = brain(false);
  for (const _pass of [1, 2])
    expect(await prepareClosedQuestions(null, options(other))).toBeUndefined();
});

test.each(["device", "platformDirsEnv"] as const)(
  "the last planning pass is not read without %s",
  (member) => {
    const m = brain(true);
    const host = { device: "a-device", platformDirsEnv: processDirsEnv() };
    expect(readTopicPlanOutcome(m.configPath, host)).toBeNull();
    let refused: unknown;
    try {
      readTopicPlanOutcome(m.configPath, { ...host, [member]: undefined as never });
    } catch (err) {
      refused = err;
    }
    expect(refused).toBeInstanceOf(MissingOperationError);
    expect((refused as Error).message).toContain(member);
  },
);
