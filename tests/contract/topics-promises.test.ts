/**
 * Promises 2 to 6 of the topics contract page, exercised through the door
 * of `core/topics`. Every brain is temporary, with a configuration, a store
 * and a device state of its own, and no model is asked. The first promise is
 * `tests/core/topics/fold-property.test.ts`, the seventh is
 * `topics-two-vaults.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { resetFreezeMarkerCache } from "../../src/core/brain/freeze-marker.ts";
import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { openDream, type DreamPassStep } from "../../src/core/dream/index.ts";
import { withPrivateWithheld } from "../../src/core/store/caller-reach.ts";
import { newUlid } from "../../src/core/store/ulid.ts";
import { openTopics, type TopicActionInput } from "../../src/core/topics/index.ts";
import { runTopicShowWithPage } from "../../src/core/view/topic-show.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { closedFixture, type ClosedFixture } from "../core/topics/fixtures/closed-fixture.ts";
import { ask } from "../core/topics/fixtures/closed-run.ts";
import { fileContents } from "../core/topics/fixtures/store-files.ts";
import { testPlace } from "../helpers/dream-place.ts";
import { FakeDecisionProvider } from "../helpers/fake-decision-provider.ts";
import { produceTopicQuestions, readTopicQuestionState } from "../helpers/topic-operations.ts";

setDefaultTimeout(60_000);

const topics = await openTopics().groups("actions", "note", "questions", "step");
const { runTopicAction, TopicActionError, NoteTopicError, planNoteTopic, attachNoteToTopic } =
  topics;
const { assertDreamOwner } = await openDream().owner();
const step = topics.topicDreamPassStep(await topics.loadTopicPassOperations());

let f: ClosedFixture;
const deviceBefore = process.env["O2B_DEVICE_ID"];
beforeEach(() => {
  f = closedFixture();
  switchDevice(f.m.root("dev-a"));
  process.env["O2B_DEVICE_ID"] = "dev-a";
});
afterEach(() => {
  if (deviceBefore === undefined) delete process.env["O2B_DEVICE_ID"];
  else process.env["O2B_DEVICE_ID"] = deviceBefore;
  f.cleanup();
  resetFreezeMarkerCache();
});

const act = (input: TopicActionInput, more: Record<string, unknown> = {}) =>
  runTopicAction(input, { configPath: f.configPath, ...more });
const listed = (): ReadonlyArray<Record<string, unknown>> =>
  act({ action: "list" })["topics"] as ReadonlyArray<Record<string, unknown>>;
const stored = () => fileContents(f.m.root("dev-a"));

function refusal(run: () => unknown): Error {
  try {
    run();
  } catch (err) {
    return err as Error;
  }
  throw new Error("the call was not refused");
}

/** The topic step of one pass on the fixture device. */
function pass(more: Record<string, unknown> = {}) {
  type Context = Parameters<DreamPassStep["run"]>[0];
  const opts = { place: testPlace(f.configPath), now: new Date(f.now()), ...more };
  const run = { summary: {}, opts, vault: f.vault, store: f.a, owned: true, queue: null };
  return step.run({ ...run, stages: {} } as unknown as Context).topics?.report;
}

describe("promise 2: below local reach a private topic", () => {
  let id: string;
  beforeEach(() => {
    id = f.seedTopic("Harbour ledger", { partition: "private" });
    f.seedTopic("Shard compaction");
  });

  test("is in no list, and its id answers as one that was never written", () => {
    expect(listed()).toHaveLength(2);
    withPrivateWithheld(true, () => {
      expect(JSON.stringify(act({ action: "list" }))).not.toContain("Harbour");
      const absent = newUlid(f.still());
      const show = (topic: string) =>
        refusal(() => runTopicShowWithPage({ action: "show", topic }, { configPath: f.configPath }))
          .message;
      const said = show(id);
      expect(said).toContain(id);
      expect(said).toBe(show(absent).replace(absent, id));
    });
  });

  test("takes no change", () => {
    const before = stored();
    withPrivateWithheld(true, () => {
      const said = refusal(() => act({ action: "status", topic: id, status: "done" }));
      expect(said).toBeInstanceOf(TopicActionError);
    });
    expect(stored()).toEqual(before);
  });
});

test("promise 3: a question about private notes is stored in the private partition only", () => {
  for (let i = 0; i < 5; i += 1) {
    f.nextDay();
    f.held(`Harbour ledger entry, meeting ${i}`, {
      session: `s${i % 3}`,
      partition: "private",
    });
  }
  produceTopicQuestions(f.queue, readTopicQuestionState(f.a, f.still())!, {
    until: Number.POSITIVE_INFINITY,
    clock: f.still,
  });
  const work = Object.entries(stored()).filter(([path]) => path.includes("dream-work"));
  expect(work.length).toBeGreaterThan(0);
  expect(work.filter(([path]) => !path.startsWith("private")).map(([path]) => path)).toEqual([]);
});

describe("promise 4: a change", () => {
  test("that is refused writes nothing, for a wrong value and under a freeze", async () => {
    const id = f.seedTopic("Shard compaction");
    const before = stored();
    expect(refusal(() => act({ action: "status", topic: id, status: "sleeping" }))).toMatchObject({
      reason: "invalid",
    });
    expect(stored()).toEqual(before);

    expect(act({ action: "status", topic: id, status: "waiting" })["records"]).toHaveLength(1);
    const policy = openPolicy({
      vault: f.vault,
      configPath: f.configPath,
      deviceProvider: () => "dev-a",
    });
    (await policy.freeze()).freezeVault({ agent: "a", reason: "a check" });
    policy.close();
    const frozen = stored();
    expect(refusal(() => act({ action: "status", topic: id, status: "done" })).message).toContain(
      "frozen",
    );
    expect(stored()).toEqual(frozen);
  });

  test("over topics that could not be read in full is refused, and a list says it is incomplete", () => {
    f.seedTopic("Shard compaction");
    expect(act({ action: "list" })).not.toHaveProperty("incomplete");
    const dir = join(f.m.root("dev-a"), "shared", "topics", "dev-a");
    const shard = join(dir, readdirSync(dir)[0]!);
    writeFileSync(shard, `{broken\n${readFileSync(shard, "utf8")}`);
    expect(act({ action: "list" })["incomplete"]).toBe(true);
    const said = refusal(() =>
      act({ action: "status", topic: newUlid(f.still()), status: "done" }),
    );
    expect(said).toMatchObject({ reason: "unreadable" });
  });
});

describe("promise 5: a note that names a topic", () => {
  test("joins the one open topic of its project", () => {
    const id = f.seedTopic("Shard compaction");
    const plan = planNoteTopic("shard-compaction", "o2b", f.configPath, f.vault);
    const note = f.note("The window is one hour");
    expect(attachNoteToTopic(plan, note, { configPath: f.configPath, agent: "a" })).toMatchObject({
      attached: true,
    });
    expect(listed().map((topic) => topic["id"])).toEqual([id]);
  });

  test("is refused for a name of none or of several, and no topic opens", () => {
    f.seedTopic("Shard compaction");
    f.seedTopic("Shard compaction");
    const before = stored();
    for (const name of ["Garden beds", "shard-compaction?"]) {
      const said = refusal(() => planNoteTopic(name, "o2b", f.configPath, f.vault));
      expect(said).toBeInstanceOf(NoteTopicError);
      expect(said.message).toContain("Shard compaction");
    }
    expect(stored()).toEqual(before);
  });
});

describe("promise 6: the pass", () => {
  const answer = () =>
    ask(
      f,
      "topic_route:enforce",
      new FakeDecisionProvider({
        answer: (id) => (id.startsWith("route_") ? "T0" : undefined),
        probability: 0.9,
        model: "enforce-model-3",
      }),
    );
  let id: string;
  let other: string;
  let note: string;
  beforeEach(async () => {
    // The first look at an own claim settles it, and is refused.
    expect(() =>
      assertDreamOwner(f.vault, { place: testPlace(f.configPath), live: true }),
    ).toThrow();
    id = f.seedTopic("Garden watering schedule for the alley beds");
    other = f.seedTopic("Shard compaction keeps monthly shard files small");
    note = f.held("Shard compaction and garden watering schedules were tuned today");
    f.tune("topic_route", { route_min: 0.6 });
    await answer();
  });

  test("does not route a record again whose route the user undid", async () => {
    const first = pass() as unknown as { routed: Array<{ record: string; assign: string }> };
    expect(first).toMatchObject({ status: "planned", routed: [{ record: note, topic: id }] });
    act({ action: "undo", record: first.routed[0]!.assign }, { humanRequest: true });
    await answer();
    // The undone topic is no option any more: the same answer now names the other one.
    const second = pass() as unknown as { status: string; routed: Array<{ topic: string }> };
    expect(second.status).toBe("planned");
    expect(second.routed.map((route) => route.topic)).toEqual([other]);
  });

  test("plans on the device of the dream owner only", () => {
    process.env["O2B_DEVICE_ID"] = "dev-b";
    const before = stored();
    expect(pass()).toMatchObject({ status: "not-owner", owner: "dev-a" });
    expect(stored()).toEqual(before);
  });
});
