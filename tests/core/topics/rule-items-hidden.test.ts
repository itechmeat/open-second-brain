/**
 * An item a model derived from a rule (its id is a signal capture's id)
 * stays in the store and is never shown or used as topic text (spec
 * `topics` "A rule is never a topic item"): not on the topic tool's page
 * or in its items, not in the words a routing question matches a topic
 * by, and never asked about as an open question a record may resolve.
 */
import { readTopicQuestionState } from "../../helpers/topic-operations.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";

import { appendRecord } from "../../../src/core/store/appender.ts";
import { buildRecord } from "../../../src/core/store/envelope.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { TOPIC_QUESTION_KIND } from "../../../src/core/topics/constants.ts";
import { closedQuestions } from "../../../src/core/topics/decide-operations.ts";
import type { TopicCandidate } from "../../../src/core/topics/candidates.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import { planTopics } from "../../../src/core/topics/plan.ts";
import type { PlanSettings } from "../../../src/core/dream/index.ts";
import type { Fleet } from "../store-migration/fixtures/fleet.ts";
import { seedTopicRecord } from "../view/fixtures/seed.ts";
import { closedFixture } from "./fixtures/closed-fixture.ts";
import { switchedMachine } from "./fixtures/record-project.ts";
import { runTopicShowWithPage } from "../../helpers/view-topics.ts";

const T0 = Date.UTC(2026, 11, 1, 9);

let fleet: Fleet;
let store: StoreHandle;
let clock = T0;
let seq = 0;

/** A capture of a signal: a new one, or another capture of `id`. */
function capture(text: string, id?: string): string {
  seq += 1;
  return appendRecord(
    store,
    {
      partition: "shared",
      stream: "events",
      kind: "signal",
      agent: "agent-1",
      body: {
        id: id ?? `sig-2026-12-01-r${seq}`,
        path: `Brain/inbox/r${seq}.md`,
        staged: false,
        frontmatter: { principle: text, session: "s1" },
        raw: null,
        raw_shape: "bare",
      },
    },
    { now: () => (clock += 60_000) },
  ).record.id;
}

function topicRec(topic: string, kind: string, body: Record<string, unknown>): void {
  seedTopicRecord(store, (clock += 60_000), kind, topic, body, { authority: "agent" });
}

describe("the topic tool", () => {
  beforeEach(() => {
    clock = T0;
    seq = 0;
    const made = switchedMachine();
    fleet = made.fleet;
    store = made.machine.store();
  });
  afterEach(() => fleet.cleanup());

  test("show hides an item derived from a rule the topic does not hold, and counts captures of one rule once", () => {
    const topic = newUlid(T0);
    topicRec(topic, "topic-create", { title: "Release media", scope: "personal" });
    const first = capture("Name the models in the release post");
    const second = capture("Name the models in every release post", "sig-2026-12-01-r1");
    const unheld = capture("Always credit the voice actor");
    topicRec(topic, "assign", { record: first });
    topicRec(topic, "assign", { record: second });
    // A model re-labelled the unheld rule as a decision of this topic.
    topicRec(topic, "decision", { item: unheld, text: "Always credit the voice actor" });
    topicRec(topic, "decision", { item: "d1", text: "Ship the film on Friday" });
    const shown = runTopicShowWithPage({ action: "show", topic });
    const page = String(shown["page"]);
    expect(page).toContain("Ship the film on Friday");
    expect(page).not.toContain("credit the voice actor");
    expect(page).toContain("1 rule was learned here");
    const items = (shown["topic"] as { items: Array<{ id: string }> }).items.map((i) => i.id);
    expect(items).toContain("d1");
    expect(items).not.toContain(unheld);
  });

  test("show withholds a model's item it cannot classify while an events shard is unreadable, and keeps one derived from a held note", () => {
    const topic = newUlid(T0);
    topicRec(topic, "topic-create", { title: "Release media", scope: "personal" });
    const note = appendRecord(
      store,
      {
        partition: "shared",
        stream: "log",
        kind: "log-event",
        agent: "seed",
        body: {
          timestamp: new Date(T0).toISOString(),
          event_type: "note",
          body: { text: "We will ship the film on Friday" },
        },
      },
      { now: () => (clock += 60_000) },
    ).record.id;
    topicRec(topic, "assign", { record: note });
    const rule = appendRecord(
      store,
      {
        partition: "shared",
        stream: "events",
        kind: "signal",
        agent: "agent-1",
        body: {
          id: "sig-2026-12-01-u1",
          path: "Brain/inbox/u1.md",
          staged: false,
          frontmatter: { principle: "Always credit the voice actor", session: "s1" },
          raw: null,
          raw_shape: "bare",
        },
      },
      { now: () => (clock += 60_000) },
    );
    const model = (item: string, text: string): void => {
      seedTopicRecord(
        store,
        (clock += 60_000),
        "decision",
        topic,
        { item, text, source: item, verdict: {} },
        { authority: "model" },
      );
    };
    // A later record of the same shard, so the capture's line is not its last.
    capture("Keep the credits short");
    model(rule.record.id, "Always credit the voice actor");
    model(note, "Ship the film on Friday");
    topicRec(topic, "decision", { item: "d1", text: "Keep the trailer short" });
    // The capture's line no longer parses: its shard reads only in part.
    const lines = readFileSync(rule.path, "utf8").split("\n");
    const at = lines.findIndex((line) => line.includes(rule.record.id));
    lines[at] = "{not a record";
    writeFileSync(rule.path, lines.join("\n"));
    const shown = runTopicShowWithPage({ action: "show", topic });
    const page = String(shown["page"]);
    expect(page).toContain("Keep the trailer short");
    expect(page).toContain("Ship the film on Friday");
    expect(page).not.toContain("credit the voice actor");
    const items = (shown["topic"] as { items: Array<{ id: string }> }).items.map((i) => i.id);
    expect(items).toEqual(expect.arrayContaining(["d1", note]));
    expect(items).not.toContain(rule.record.id);
  });
});

const SETTINGS: PlanSettings = {
  minRecords: 5,
  minSessions: 2,
  quietDays: 30,
  minNotes: 1,
  minNoteSessions: 1,
  minNoteDays: 1,
};

function topicRecord(at: number, kind: string, topic: string, body: Record<string, unknown>) {
  return buildRecord({
    hlc: { physical: at, counter: 0 },
    device: "dev-a",
    agent: "seed",
    kind,
    topic,
    body: { authority: "agent", ...body },
  });
}

test("a routing question never matches a topic by the words of an item derived from a rule", () => {
  const topic = newUlid(T0);
  const rule = "rule-capture-1";
  const fold = foldTopics([
    topicRecord(T0, "topic-create", topic, { title: "Garden", scope: "personal" }),
    topicRecord(T0 + 1, "decision", topic, {
      item: rule,
      text: "Compaction thresholds keep monthly shard files small",
    }),
  ]);
  const candidates: TopicCandidate[] = [
    {
      id: rule,
      kind: "signal",
      text: "Compaction thresholds keep monthly shard files small",
      project: null,
      session: "s0",
      at: T0,
      private: false,
      topic: null,
    },
    {
      id: "note-1",
      kind: "note",
      text: "Compaction thresholds for monthly shard files were tuned",
      project: null,
      session: "s1",
      at: T0 + 2,
      private: false,
      topic: null,
    },
  ];
  const plan = planTopics(fold, candidates, SETTINGS, T0 + 10);
  expect(plan.asks.routes.map((r) => r.record)).not.toContain("note-1");
});

test("an open question derived from a rule is never asked as resolved by a newer record", () => {
  const f = closedFixture();
  try {
    const topic = f.seedTopic("Shard compaction");
    const rule = f.signal("Ask how often shards compact before tuning them");
    f.seedItem(topic, TOPIC_QUESTION_KIND, { item: rule, text: "How often do shards compact?" });
    const record = f.held("Compaction runs monthly from now on");
    f.holdRecord(topic, record);
    const asked = closedQuestions(readTopicQuestionState(f.a, f.still())!).filter(
      (q) => q.operation === "question-resolved",
    );
    expect(asked).toEqual([]);
  } finally {
    f.cleanup();
  }
});
