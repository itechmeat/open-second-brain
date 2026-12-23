/**
 * Producing the closed questions (change `dream-closed-questions`, design
 * D3, spec "Every closed question is a queue item", task 3.1): one item
 * per eligible subject, however old, oldest first, never twice for the
 * same input, bounded only by the deadline.
 */
import {
  closedProduceSpec,
  readTopicQuestionState,
  produceTopicQuestions,
  testTopicOperations,
} from "../../helpers/topic-operations.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  DREAM_WORK_LIFE_OVER_NOTE,
  RELEASE_EGRESS_REFUSED,
} from "../../../src/core/dream/queue/constants.ts";
import {
  answerWork,
  cancelWork,
  produceWork,
  releaseWork,
  takeWork,
} from "../../../src/core/dream/queue/queue.ts";
import { dreamWorkResourceBarrier } from "../../../src/core/dream/queue/records.ts";
import { TOPIC_USE_QUESTION_VERSION } from "../../../src/core/decision-model/questions-topics.ts";
import { closedQuestion, closedQuestions } from "../../../src/core/topics/decide-operations.ts";
import {
  PRODUCE_CHUNK,
  produceTopicQuestions as produceWith,
  TOPIC_REASK_MAX,
} from "../../../src/core/topics/decide-auto.ts";
import { closedFixture, T0, type ClosedFixture } from "./fixtures/closed-fixture.ts";

let f: ClosedFixture;
const DAY = 24 * 3600_000;

beforeEach(() => {
  f = closedFixture();
});

afterEach(() => {
  f.cleanup();
});

function produce(until = Number.POSITIVE_INFINITY, clock: () => number = f.still) {
  const state = readTopicQuestionState(f.a, f.still())!;
  return produceTopicQuestions(f.queue, state, { until, clock });
}

describe("produceTopicQuestions", () => {
  test("one item per eligible subject for each operation", () => {
    const shard = f.seedTopic("Shard compaction keeps monthly shard files small");
    f.seedTopic("Shard compaction window settings");
    const routed = f.signal("Shard compaction thresholds were tuned today");
    const held = f.held("We decided to compact shards monthly");
    f.holdRecord(shard, held);
    const note = f.note("A note for the weekly history");
    const result = produce();
    const subjects = (op: string) => f.items(op).map((i) => i.body.subject);
    expect(subjects("topic-route")).toEqual([routed]);
    expect(subjects("event-kind")).toEqual([held]);
    expect(subjects("human-readable")).toEqual([held, note]);
    expect(subjects("topic-same")).toHaveLength(1);
    expect(result.produced).toBe(f.items().length);
    expect(result.left).toBe(0);
    expect(result.asked["topic-route"]).toBe(1);
  });

  test("records older than eight weeks get items, the oldest first", () => {
    f.seedTopic("Shard compaction keeps monthly shard files small");
    const fresh = f.signal("Shard compaction thresholds were tuned today", { at: T0 + DAY });
    const old = f.signal("Shard compaction thresholds were tuned in spring", {
      at: T0 - 90 * DAY,
    });
    produce();
    expect(f.items("topic-route").map((i) => i.body.subject)).toEqual([old, fresh]);
  });

  test("a second run produces none", () => {
    f.seedTopic("Shard compaction keeps monthly shard files small");
    f.signal("Shard compaction thresholds were tuned today");
    f.note("A note");
    expect(produce().produced).toBe(2);
    const again = produce();
    expect(again.produced).toBe(0);
    expect(again.existing).toBe(2);
  });

  test("produces wording beside an already queued topic question without losing resource barriers", () => {
    // Notes from three sessions on three days: a group that opens a topic.
    const members = [
      f.held("Alley garden beds watering notes from meeting 0", { session: "s1" }),
      f.held("Alley garden beds watering notes from meeting 1", { session: "s1" }),
    ];
    f.nextDay();
    members.push(
      f.held("Alley garden beds watering notes from meeting 2", { session: "s2" }),
      f.held("Alley garden beds watering notes from meeting 3", { session: "s2" }),
    );
    f.nextDay();
    members.push(f.held("Alley garden beds watering notes from meeting 4", { session: "s3" }));
    const state = readTopicQuestionState(f.a, f.still())!;
    const question = closedQuestions(state).find(
      (candidate) => candidate.operation === "topic-new",
    )!;
    const resource = `record:${members[0]!}`;
    produceWork(f.queue, {
      operation: "private-prior",
      subject: "private-prior",
      occurrence: "0",
      input: {},
      prompt_version: "1",
      schema_version: "1",
      answer_schema: {},
      after: [],
      resources: [resource],
      evidence: [],
      payload: {},
      sources: ["private"],
    });
    const { id: topicNew } = produceWork(f.queue, closedProduceSpec(question));
    const taken = takeWork(f.queue, { run: "answer", filter: (item) => item.id === topicNew });
    expect(taken.item).not.toBeNull();
    const answer = answerWork(f.queue, {
      item: topicNew,
      generation: taken.item!.generation,
      lease_token: taken.item!.lease_token,
      value: { p: 1, provider: "test", model: "test-model" },
      agent: "test",
      model: "test-model",
    });
    expect(answer.status).toBe("accepted");

    const result = produce();

    // Each note also gets its history question; the wording is the one other item.
    expect(f.items("human-readable")).toHaveLength(members.length);
    expect(result.produced).toBe(members.length + 1);
    expect(f.items("topic-new")).toHaveLength(1);
    expect(f.items("topic-wording")).toHaveLength(1);
    expect(f.items("topic-wording")[0]!.body.private_resource_barriers).toContain(
      dreamWorkResourceBarrier(resource),
    );
    expect(produce().produced).toBe(0);
    expect(f.items("topic-wording")).toHaveLength(1);
  });

  test("an item of an older question version does not stand for the current one", () => {
    f.seedTopic("Shard compaction keeps monthly shard files small");
    const record = f.signal("Shard compaction thresholds were tuned today");
    const question = closedQuestion(
      readTopicQuestionState(f.a, f.still())!,
      "topic-route",
      record,
    )!;
    produceWork(f.queue, { ...closedProduceSpec(question), prompt_version: "1" });
    expect(produce().produced).toBe(1);
    const versions = f.items("topic-route").map((i) => i.body.prompt_version);
    expect(versions).toEqual(["1", String(TOPIC_USE_QUESTION_VERSION.topic_route)]);
  });

  test("the eligibility thresholds still hold a group back", () => {
    // One note a day, each from its own session: the notes pass the bar,
    // the record count holds the group back until it has five.
    for (let i = 0; i < 3; i++) {
      f.nextDay();
      f.held(`Alley garden beds watering notes from meeting ${i}`, { session: `s${i}` });
    }
    produce();
    expect(f.items("topic-new")).toEqual([]);
    for (let i = 3; i < 5; i++) {
      f.nextDay();
      f.held(`Alley garden beds watering notes from meeting ${i}`, { session: `s${i}` });
    }
    produce();
    expect(f.items("topic-new")).toHaveLength(1);
  });

  test("a private subject's payload holds the real text, in the private partition", () => {
    f.seedTopic("Shard compaction keeps monthly shard files small");
    const record = f.signal("Shard compaction thresholds for the secret cluster", {
      partition: "private",
    });
    produce();
    const [item] = f.items("topic-route");
    expect(item!.body.subject).toBe(record);
    expect(item!.partition).toBe("private");
    expect(item!.body.payload["text"]).toBe("Shard compaction thresholds for the secret cluster");
  });

  test("production stops at the deadline, says how many are left, and the next run continues", () => {
    const n = PRODUCE_CHUNK + 20;
    for (let i = 0; i < n; i++) f.note(`Note number ${i}`, T0 - (n - i) * 60_000);
    let ticks = 0;
    // The deadline passes once the first chunk is written.
    const first = produce(1, () => (ticks++ === 0 ? 0 : 2));
    expect(first.produced).toBe(PRODUCE_CHUNK);
    expect(first.left).toBe(20);
    const second = produce();
    expect(second.produced).toBe(20);
    expect(second.left).toBe(0);
    expect(f.items("human-readable")).toHaveLength(n);
  }, 30_000);

  test("a bounded later pass reaches subjects after the queued prefix", () => {
    const n = PRODUCE_CHUNK * 2 + 20;
    for (let i = 0; i < n; i++) f.note(`Later note ${i}`, T0 - (n - i) * 60_000);
    let ticks = 0;
    const first = produce(1, () => (ticks++ === 0 ? 0 : 2));
    expect(first.produced).toBe(PRODUCE_CHUNK);
    ticks = 0;
    const second = produce(1, () => (ticks++ === 0 ? 0 : 2));
    expect(second.produced).toBe(PRODUCE_CHUNK);
    expect(second.existing).toBe(PRODUCE_CHUNK);
    expect(second.left).toBe(20);
  }, 30_000);

  test("a question that still stands after the queue closed its asking is asked again, a bounded number of times", () => {
    f.seedTopic("Shard compaction keeps monthly shard files small");
    const record = f.signal("Shard compaction thresholds were tuned today");
    produce();
    const asked = () => f.items("topic-route").filter((i) => i.body.subject === record);
    expect(asked()).toHaveLength(1);
    for (let n = 1; n <= TOPIC_REASK_MAX; n += 1) {
      const open = asked().find((i) => i.state === "waiting")!;
      cancelWork(f.queue, open.id, "subject gone");
      expect(produce().produced).toBe(1);
      expect(asked().find((i) => i.state === "waiting")!.body.occurrence).toEndWith(`/again-${n}`);
    }
    cancelWork(f.queue, asked().find((i) => i.state === "waiting")!.id, "subject gone");
    expect(produce().produced).toBe(0);
    expect(asked()).toHaveLength(TOPIC_REASK_MAX + 1);
  });

  test("an asking set aside after an egress refusal does not close the older one that is offered", () => {
    f.seedTopic("Shard compaction keeps monthly shard files small");
    f.signal("Shard compaction thresholds were tuned today");
    const [question] = closedQuestions(readTopicQuestionState(f.a, f.still())!);
    const spec = closedProduceSpec(question!);
    // The later asking is out and set aside before the earlier one arrives here.
    const newer = produceWork(f.queue, { ...spec, occurrence: `${spec.occurrence}/again-1` });
    const taken = takeWork(f.queue, { run: "r", filter: (item) => item.id === newer.id }).item!;
    const lease = { generation: taken.generation, lease_token: taken.lease_token };
    releaseWork(f.queue, { item: newer.id, ...lease, reason: RELEASE_EGRESS_REFUSED });
    const older = produceWork(f.queue, spec);
    expect(produce()).toMatchObject({ duplicates: 0, produced: 0 });
    expect(f.items("topic-route").map((item) => [item.id, item.state])).toEqual([
      [older.id, "waiting"],
      [newer.id, "waiting"],
    ]);
  });

  test("a queue that becomes unreadable between the two looks at it asks nothing again", () => {
    f.seedTopic("Shard compaction keeps monthly shard files small");
    f.signal("Shard compaction thresholds were tuned today");
    produce();
    const before = f.items().map((item) => item.id);
    let repair = () => {};
    const again = () =>
      produceWith(
        f.queue,
        readTopicQuestionState(f.a, f.still())!,
        { until: Number.POSITIVE_INFINITY, clock: f.still },
        {
          ...testTopicOperations,
          closeDuplicateWork: (...args) => {
            const closed = testTopicOperations.closeDuplicateWork(...args);
            repair = f.damageQueue();
            return closed;
          },
          // The shard is whole again before the first write, whose own check would refuse it.
          readDreamWork: (...args) => {
            const read = testTopicOperations.readDreamWork(...args);
            repair();
            return read;
          },
        },
      );
    expect(again).toThrow("incomplete snapshot");
    expect(f.items().map((item) => item.id)).toEqual(before);
  });

  test("a routing question whose life ended is never asked again", () => {
    f.seedTopic("Shard compaction keeps monthly shard files small");
    const record = f.signal("Shard compaction thresholds were tuned today");
    produce();
    const [item] = f.items("topic-route");
    cancelWork(f.queue, item!.id, DREAM_WORK_LIFE_OVER_NOTE);
    expect(produce().produced).toBe(0);
    expect(f.items("topic-route").map((i) => i.body.subject)).toEqual([record]);
  });

  test("a held rule is never asked what topic item it is; a held note is", () => {
    const shard = f.seedTopic("Shard compaction keeps monthly shard files small");
    const rule = f.signal("Always compact shards monthly");
    const note = f.held("We decided to compact shards monthly");
    f.holdRecord(shard, rule);
    f.holdRecord(shard, note);
    produce();
    expect(f.items("event-kind").map((i) => i.body.subject)).toEqual([note]);
  });
});
