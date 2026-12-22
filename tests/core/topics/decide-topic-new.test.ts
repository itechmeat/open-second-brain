/**
 * `topic_new` as a queue item (change `dream-closed-questions`; was the
 * decide pass, task 4.1, design D10): a qualifying group is created only
 * on an approval; `off` and `shadow` leave the item waiting and create
 * nothing; an enforced answer at or above `veto_below` approves and the
 * create carries the verdict, one below vetoes; a timeout leaves the item
 * waiting; a group below the thresholds is never asked about.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";

import { listDecisionModelCalls } from "../../../src/core/decision-model/record.ts";
import { CONTENT_QUARANTINE_KIND, recordTarget } from "../../../src/core/repairs/records.ts";
import { appendRecords } from "../../../src/core/store/appender.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import { TOPIC_CREATE_KIND, TOPIC_DECISION_KIND } from "../../../src/core/topics/constants.ts";
import { readTopicQuestionState } from "../../../src/core/topics/decide-operations.ts";
import { FakeDecisionProvider } from "../../helpers/fake-decision-provider.ts";
import { closedFixture, type ClosedFixture } from "./fixtures/closed-fixture.ts";
import { ask, plan, planAndWord } from "./fixtures/closed-run.ts";

let f: ClosedFixture;

beforeEach(() => {
  f = closedFixture();
});

afterEach(() => {
  f.cleanup();
});

/**
 * A qualifying cluster: five notes of one subject from three sessions on
 * three days, the bar a new topic needs.
 */
function cluster(): string[] {
  const ids = [
    f.held("Deprecation windows for the public API start next quarter", { session: "s1" }),
    f.held("Deprecation windows for the public API were drafted", { session: "s1" }),
  ];
  f.nextDay();
  ids.push(
    f.held("Deprecation windows for the public API got reviewed", { session: "s2" }),
    f.held("Deprecation windows for the public API were approved", { session: "s2" }),
  );
  f.nextDay();
  ids.push(f.held("Deprecation windows for the public API announced today", { session: "s3" }));
  return ids;
}

function fresh(p: number, extra: { model?: string; fail?: "timeout" } = {}) {
  return new FakeDecisionProvider({
    answer: (id) => (id.startsWith("new_") ? p : undefined),
    ...extra,
  });
}

function creates(): Array<Record<string, unknown>> {
  return readPartition(join(f.m.root("dev-a"), "shared"))
    .flatMap((s) => s.records)
    .filter((r) => r.kind === TOPIC_CREATE_KIND)
    .map((r) => r.body);
}

describe("topic_new on the queue", () => {
  test("off sends nothing, the create waits for an answer and nothing is written", async () => {
    cluster();
    const fake = fresh(0.9);
    await ask(f, "topic_new:off", fake);
    expect(fake.requests).toEqual([]);
    expect(listDecisionModelCalls(f.vault)).toEqual([]);
    const report = plan(f);
    expect(report.status).toBe("planned");
    if (report.status !== "planned") return;
    expect(report.created).toEqual([]);
    expect(creates()).toEqual([]);
    expect(f.items("topic-new").map((i) => i.state)).toEqual(["waiting"]);
  });

  test("shadow asks once, records the call, and no create is written", async () => {
    cluster();
    const fake = fresh(0.9, { model: "shadow-model-2" });
    await ask(f, "topic_new:shadow", fake);
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]!.use).toBe("topic_new");
    const state = fake.requests[0]!.state as { title: string; groups: Record<string, string> };
    expect(state.title.toLowerCase()).toContain("deprecation");
    expect(Object.keys(state.groups)).toHaveLength(5);
    const calls = listDecisionModelCalls(f.vault);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.payload["mode"]).toBe("shadow");
    expect(calls[0]!.payload["p_yes"]).toBe(0.9);
    const report = plan(f);
    expect(report.status).toBe("planned");
    expect(creates()).toEqual([]);
  });

  test("enforce approval writes the create with the verdict", async () => {
    cluster();
    f.tune("topic_new", { veto_below: 0.3 });
    await ask(f, "topic_new:enforce", fresh(0.9, { model: "approve-model-4" }));
    const report = planAndWord(f);
    expect(report.status).toBe("planned");
    expect(creates()).toHaveLength(1);
    expect(creates()[0]!["verdict"]).toEqual({
      use: "topic_new",
      model: "approve-model-4",
      provider: "compatible",
      version: 1,
      mode: "enforce",
      confidence: 0.9,
    });
    expect(creates()[0]!["authority"]).toBe("agent");
  });

  test("enforce below veto_below vetoes the creation", async () => {
    cluster();
    f.tune("topic_new", { veto_below: 0.3 });
    await ask(f, "topic_new:enforce", fresh(0.2));
    const report = plan(f);
    expect(report.status).toBe("planned");
    if (report.status !== "planned") return;
    expect(report.created).toEqual([]);
    expect(creates()).toEqual([]);
    expect(f.items("topic-new")[0]!.applied?.effects).toEqual(["veto"]);
  });

  test("a group below the thresholds is never asked about and never created", async () => {
    // Two records from one session: below minSessions, whatever p(yes) is.
    f.held("Deprecation windows for the public API start next quarter", { session: "s1" });
    f.held("Deprecation windows for the public API were drafted", { session: "s1" });
    f.tune("topic_new", { veto_below: 0.3 });
    const fake = fresh(1);
    await ask(f, "topic_new:enforce", fake);
    expect(fake.requests).toEqual([]);
    expect(f.items("topic-new")).toEqual([]);
    const report = plan(f);
    expect(report.status).toBe("planned");
    expect(report.status === "planned" ? report.created : []).toEqual([]);
    expect(creates()).toEqual([]);
  });

  test("records a content repair holds in quarantine do not count toward the bar", async () => {
    const ids = cluster();
    // A test run's samples, held by a repair: three of the five notes.
    appendRecords(
      f.a,
      ids.slice(0, 3).map((id) => ({
        partition: "shared" as const,
        stream: "events" as const,
        kind: CONTENT_QUARANTINE_KIND,
        agent: "o2b",
        body: { authority: "human", target: recordTarget(id), quarantined: true, reason: "test" },
      })),
      { now: f.now },
    );
    f.tune("topic_new", { veto_below: 0.3 });
    const fake = fresh(1);
    await ask(f, "topic_new:enforce", fake);
    expect(fake.requests).toEqual([]);
    expect(f.items("topic-new")).toEqual([]);
    expect(creates()).toEqual([]);
    // Neither count of what is left without a topic holds them.
    expect(plan(f)).toMatchObject({ status: "planned", unheld: 2, shared: { unheld: 2 } });
  });

  test("a timeout leaves the item waiting with a retry time and creates nothing", async () => {
    cluster();
    f.tune("topic_new", { veto_below: 0.3 });
    await ask(f, "topic_new:enforce", fresh(0.2, { fail: "timeout" }));
    const [item] = f.items("topic-new");
    expect(item!.attempts).toBe(1);
    expect(item!.retry_at).not.toBe(null);
    const report = plan(f);
    expect(report.status).toBe("planned");
    expect(creates()).toEqual([]);
  });
});

describe("veto_below from the thresholds store", () => {
  test("a stored veto_below under the answer decides, not the built-in default", async () => {
    cluster();
    f.tune("topic_new", { veto_below: 0.05 });
    await ask(f, "topic_new:enforce", fresh(0.1));
    planAndWord(f);
    // The built-in 0.3 would veto at 0.1; the stored 0.05 decides.
    expect(creates()).toHaveLength(1);
  });
});

describe("the planning read and the quarantine", () => {
  test("a topic item a model derived from a record held in quarantine is no part of it", () => {
    const topic = f.seedTopic("Trailer cut for the launch film");
    const sample = f.note("A test run's sample: the trailer cut is ninety seconds");
    const derived = (): boolean =>
      readTopicQuestionState(f.a, f.still())!
        .fold.topics.get(topic)!
        .items.some((item) => item.id === sample);
    appendRecords(
      f.a,
      [
        {
          partition: "shared" as const,
          stream: "topics" as const,
          kind: TOPIC_DECISION_KIND,
          agent: "o2b",
          topic,
          body: {
            authority: "model",
            item: sample,
            text: "The trailer cut is ninety seconds",
            source: sample,
            verdict: {},
          },
        },
      ],
      { now: f.now },
    );
    expect(derived()).toBe(true);
    appendRecords(
      f.a,
      [
        {
          partition: "shared" as const,
          stream: "events" as const,
          kind: CONTENT_QUARANTINE_KIND,
          agent: "o2b",
          body: {
            authority: "human",
            target: recordTarget(sample),
            quarantined: true,
            reason: "test",
          },
        },
      ],
      { now: f.now },
    );
    expect(derived()).toBe(false);
  });
});
