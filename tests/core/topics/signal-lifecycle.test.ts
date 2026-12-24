/**
 * Topic planning and its closed questions follow the lifecycle of a signal
 * (spec `topics` "Planning follows the lifecycle of a signal"): the text of
 * a signal the owner rejected, removed or marked as a tombstone reaches no
 * work item and no decision provider, and the text of one made private
 * after its capture reaches neither a shared record nor a hosted provider,
 * also when an item was planned from it before.
 */
import {
  produceTopicQuestions,
  readTopicQuestionState,
  runTopicPlanning,
} from "../../helpers/topic-operations.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";

import type { DecisionProvider } from "../../../src/core/decision-model/index.ts";
import { openDream } from "../../../src/core/dream/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import type { StorePartition } from "../../../src/core/store-engine/index.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import { TOPIC_MILESTONE_KIND, TOPIC_QUESTION_KIND } from "../../../src/core/topics/constants.ts";
import { closedQuestions } from "../../../src/core/topics/decide-operations.ts";
import { FakeDecisionProvider } from "../../helpers/fake-decision-provider.ts";
import { closedFixture, type ClosedFixture } from "./fixtures/closed-fixture.ts";
import { ask, plan } from "./fixtures/closed-run.ts";

const { answerWork, takeWork } = await openDream().executor();

/** A word only the signal under test carries. */
const MARKER = "Halcyon";
const TOPIC = "Shard compaction keeps monthly shard files small";
const TEXT = `Shard compaction thresholds ${MARKER} were tuned today`;
/** The id the fixture gives its first signal. */
const SIGNAL = "sig-2026-12-01-c1";

let f: ClosedFixture;
let sent: string[];

beforeEach(() => {
  f = closedFixture();
  sent = [];
  f.tune("topic_route", { route_min: 0.5 });
});
afterEach(() => f.cleanup());

/** A hosted provider that keeps every request it is sent. */
function provider(): FakeDecisionProvider {
  return new FakeDecisionProvider({
    answer: (id: string, request: Parameters<DecisionProvider["decide"]>[0]) => {
      sent.push(JSON.stringify(request));
      const question = request.questions[id] as { criteria?: Record<string, unknown> };
      return Object.keys(question.criteria ?? {}).find((key) => key !== "none") ?? 0.95;
    },
  });
}

interface Change {
  readonly partition: StorePartition;
  readonly kind?: string;
  readonly body: Record<string, unknown>;
}

function change({ partition, kind, body }: Change): void {
  appendRecord(
    f.a,
    {
      partition,
      stream: "events",
      kind: kind ?? "signal-state",
      agent: "owner",
      body: { authority: "human", signal: SIGNAL, ...body },
    },
    { now: f.now },
  );
}

/** The shared records, other than the captures themselves, that carry the marker. */
function sharedCopies(): string[] {
  return readPartition(join(f.m.root("dev-a"), "shared"))
    .flatMap((shard) => shard.records)
    .filter((r) => r.kind !== "signal" && JSON.stringify(r.body).includes(MARKER))
    .map((r) => r.kind);
}

function produce(): void {
  produceTopicQuestions(f.queue, readTopicQuestionState(f.a, f.still())!, {
    until: Number.POSITIVE_INFINITY,
    clock: f.still,
  });
}

const FORGOTTEN: ReadonlyArray<readonly [string, Change]> = [
  ["rejected", { partition: "shared", body: { state: "rejected" } }],
  ["rejected in private", { partition: "private", body: { state: "rejected" } }],
  ["removed", { partition: "shared", kind: "signal-removed", body: {} }],
  ["a tombstone", { partition: "shared", body: { fields: { status: "tombstoned" } } }],
];
const PRIVATE: ReadonlyArray<readonly [string, Change]> = [
  ["by a private record", { partition: "private", body: { fields: { visibility: "private" } } }],
  ["by a shared record", { partition: "shared", body: { fields: { visibility: "private" } } }],
  ["by an informal marker", { partition: "shared", body: { fields: { access: "private" } } }],
];

test("control: a live shared signal is asked about", async () => {
  f.seedTopic(TOPIC);
  f.signal(TEXT);
  await ask(f, "topic_route:enforce", provider());
  expect(sent.join()).toContain(MARKER);
  expect(sharedCopies()).toEqual(["dream-work-item"]);
});

describe("before planning", () => {
  test.each(FORGOTTEN)("a signal that is %s causes no work item", async (_name, record) => {
    f.seedTopic(TOPIC);
    f.signal(TEXT);
    change(record);
    await ask(f, "topic_route:enforce", provider());
    expect(f.items("topic-route")).toEqual([]);
    expect(sharedCopies()).toEqual([]);
    expect(sent).toEqual([]);
  });

  test.each(PRIVATE)("a signal made private %s is asked in private", async (_name, record) => {
    f.seedTopic(TOPIC);
    f.signal(TEXT);
    change(record);
    await ask(f, "topic_route:enforce", provider());
    expect(f.items("topic-route").map((item) => item.partition)).toEqual(["private"]);
    expect(sharedCopies()).toEqual([]);
    expect(sent).toEqual([]);
  });

  test("a signal stays private once a record made it so, whatever a later one says", async () => {
    f.seedTopic(TOPIC);
    f.signal(TEXT);
    change(PRIVATE[1]![1]);
    change({ partition: "shared", body: { fields: { visibility: null } } });
    await ask(f, "topic_route:enforce", provider());
    expect(f.items("topic-route").map((item) => item.partition)).toEqual(["private"]);
    expect(sharedCopies()).toEqual([]);
    expect(sent).toEqual([]);
  });

  test("a signal captured again after its removal is a new signal", () => {
    f.seedTopic(TOPIC);
    const first = f.signal(TEXT);
    change({ partition: "shared", kind: "signal-removed", body: {} });
    const again = appendRecord(
      f.a,
      {
        partition: "shared",
        stream: "events",
        kind: "signal",
        agent: "agent-1",
        body: {
          id: SIGNAL,
          path: "Brain/inbox/c1.md",
          staged: false,
          frontmatter: { principle: TEXT, project: "o2b", session: "s1" },
          raw: null,
          raw_shape: "bare",
        },
      },
      { now: f.now },
    ).record.id;
    const ids = readTopicQuestionState(f.a, f.still())!.candidates.map((c) => c.id);
    expect(ids).toContain(again);
    expect(ids).not.toContain(first);
  });
});

test("the counts for a caller below local reach do not tell of a private lifecycle record", () => {
  f.signal(TEXT);
  const counts = () => {
    const report = runTopicPlanning(f.a, { agent: "o2b", now: f.still, queue: f.queue });
    if (report.status !== "planned") throw new Error(report.status);
    return [report.unheld, report.shared.unheld];
  };
  expect(counts()).toEqual([1, 1]);
  // A machine that holds only `shared` cannot see the record, and still counts the signal.
  change(FORGOTTEN[1]![1]);
  expect(counts()).toEqual([0, 1]);
  change(FORGOTTEN[0]![1]);
  expect(counts()).toEqual([0, 0]);
});

describe("an item planned while the signal was shared", () => {
  test.each(FORGOTTEN)("is closed unsent once the signal is %s", async (_name, record) => {
    f.seedTopic(TOPIC);
    f.signal(TEXT);
    produce();
    change(record);
    await ask(f, "topic_route:enforce", provider());
    expect(f.items("topic-route").map((item) => item.state)).toEqual(["closed"]);
    expect(sent).toEqual([]);
  });

  test.each(PRIVATE)("is replaced by a private one made private %s", async (_name, record) => {
    f.seedTopic(TOPIC);
    f.signal(TEXT);
    produce();
    change(record);
    await ask(f, "topic_route:enforce", provider());
    const items = f.items("topic-route").map((item) => [item.partition, item.state]);
    expect(items).toContainEqual(["shared", "closed"]);
    expect(items).toContainEqual(["private", "waiting"]);
    expect(items).toHaveLength(2);
    expect(sent).toEqual([]);
  });

  test("takes no answer once the signal is private", () => {
    f.seedTopic(TOPIC);
    f.signal(TEXT);
    produce();
    const taken = takeWork(f.queue, { run: "r1" }).item!;
    change(PRIVATE[1]![1]);
    const answered = answerWork(f.queue, {
      item: taken.id,
      generation: taken.generation,
      lease_token: taken.lease_token,
      value: { choice: "none", confidence: 1, provider: "p", model: "m" },
      agent: "a",
      model: "m",
    });
    expect(answered.status).toBe("superseded");
  });
});

test("the wording of a group is replaced by a private one once the group is private", async () => {
  const notes = (partition: StorePartition): void => {
    for (let i = 0; i < 5; i += 1) {
      f.nextDay();
      f.held(`Alley garden beds watering notes from meeting ${i}`, {
        session: `s${i % 3}`,
        partition,
      });
    }
  };
  const wordings = () =>
    f.items("topic-wording").map((item) => [item.partition, item.state, item.body.subject]);
  // The signal is the oldest of its group, which is known by it.
  const leader = f.signal("Alley garden beds watering notes from the first meeting");
  notes("shared");
  f.tune("topic_new", { veto_below: 0.3 });
  await ask(
    f,
    "topic_new:enforce",
    new FakeDecisionProvider({ answer: (id) => (id.startsWith("new_") ? 0.9 : undefined) }),
  );
  plan(f);
  expect(wordings()).toEqual([["shared", "waiting", leader]]);
  change(PRIVATE[1]![1]);
  notes("private");
  takeWork(f.queue, { run: "w", filter: (item) => item.body.operation === "topic-wording" });
  expect(wordings()).toContainEqual(["shared", "closed", leader]);
  expect(wordings().filter(([partition]) => partition === "private")).toHaveLength(1);
});

describe("text an older build derived from a signal", () => {
  /** The closed questions of the state whose input carries the marker, by operation and privacy. */
  const carrying = (): string[] =>
    closedQuestions(readTopicQuestionState(f.a, f.still())!)
      .filter((q) => JSON.stringify(q.input).includes(MARKER))
      .map((q) => `${q.operation}:${q.private ? "private" : "shared"}`);

  function derived(kind: string): void {
    const topic = f.seedTopic("Release notes");
    const signal = f.signal(TEXT);
    f.seedItem(topic, kind, { item: signal, text: `Tune ${MARKER} thresholds` });
    f.holdRecord(topic, f.held("The release notes are on the site"));
  }

  test("a milestone of a rejected signal is not asked about", () => {
    derived(TOPIC_MILESTONE_KIND);
    expect(carrying()).toContain("milestone-done:shared");
    change(FORGOTTEN[0]![1]);
    expect(carrying()).toEqual([]);
  });

  test("a milestone of a signal made private is asked in private", () => {
    derived(TOPIC_MILESTONE_KIND);
    change(PRIVATE[1]![1]);
    expect(carrying().filter((q) => q.startsWith("milestone-done"))).toEqual([
      "milestone-done:private",
    ]);
  });

  test("an open question of a rejected signal is not asked about", () => {
    derived(TOPIC_QUESTION_KIND);
    change(FORGOTTEN[0]![1]);
    expect(carrying()).toEqual([]);
  });
});
