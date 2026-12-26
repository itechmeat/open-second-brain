/**
 * What the search index holds of a topic's records is what the topic fold
 * shows: the index names the topic kinds itself, because the topics module
 * lies above it, and this holds its reading to `foldTopics` over random
 * histories with splits, merges, removals and undos of undos, whose lines
 * reached the store in any order.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { openSearch } from "../../../src/core/search/index.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { shardPath } from "../../../src/core/store/store-paths.ts";
import { openTopics } from "../../../src/core/topics/index.ts";
import { pick, rec, seededRandom, seededUlid, shuffled } from "../store/fixtures/fold-records.ts";
import { LOCAL_DEVICE, makeStoreIndexFixture } from "./fixtures/brain-store-index.ts";

const { foldTopics } = await openTopics().fold();
const { reindexVault } = await openSearch().index();
const { Store } = await openSearch().store();

const T = Date.UTC(2026, 10, 6, 12, 0, 0);
const ITEMS = ["i1", "i2"];
const ITEM_KINDS = { decision: "d", "open-question": "q", "log-entry": "l", milestone: "m" };
const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);

/** Records the topics reject: each breaks one rule of its kind, and `bad` is what it would say. */
const MALFORMED: ReadonlyArray<(bad: string, item: string) => [string, Record<string, unknown>]> = [
  (bad) => ["topic-create", { title: bad, scope: "somewhere" }],
  (bad) => ["topic-create", { title: bad, scope: "project: " }],
  (bad) => ["topic-create", { title: "", scope: "personal", goal: bad }],
  (bad) => ["topic-create", { title: bad, scope: "personal", description: `${bad}\nmore` }],
  (bad) => ["topic-rename", { title: `${bad}\nmore` }],
  (bad) => ["topic-rename", { title: bad.padEnd(201, "-") }],
  (bad) => ["topic-rename", { title: null, description: bad }],
  (bad) => ["topic-rename", { title: bad, authority: "nobody" }],
  () => ["topic-goal", {}],
  () => ["topic-goal", { goal: " " }],
  (bad) => ["topic-goal", { goal: bad.padEnd(4001, "-") }],
  (bad, item) => ["log-entry", { item: `l${item}`, text: bad, class: "unheard" }],
  (bad, item) => ["log-entry", { item: `l${item}`, text: bad, class: "note", reason: "" }],
  (bad, item) => ["decision", { item: `d${item}`, text: bad, serves: "m1" }],
  (bad, item) => ["decision", { item: `d${item}`, text: bad, serves: ["no id"] }],
  (_, item) => ["open-question", { item: `q${item}`, text: 7 }],
  (_, item) => ["milestone", { item: `m${item}`, removed: true, authority: 1 }],
  (_, item) => ["milestone", { item: `m ${item}`, removed: true }],
  (bad, item) => ["milestone-done", { milestone: [`m${item}`], evidence: bad }],
  (_, item) => ["milestone-done", { milestone: `m${item}`, evidence: "" }],
  (_, item) => ["question-resolved", { question: `q${item}`, answer: 7 }],
  (_, item) => ["split", { into: "nowhere", items: [`d${item}`] }],
  () => ["split", { into: seededUlid(seededRandom(9), T), items: [] }],
  () => ["undo", { record: "nothing" }],
];

/**
 * Every topic with every item, then random records over them; each text
 * names its record. A seed has its own topics and texts, so the histories
 * of all seeds fit in one store.
 */
function history(seed: number): StoreRecord[] {
  const rng = seededRandom(seed);
  const TOPICS = [0, 1, 2].map((i) => seededUlid(rng, T - 1000 + i));
  let at = T;
  const out: StoreRecord[] = [];
  const add = (topic: string, kind: string, body: Record<string, unknown>): void => {
    out.push(
      rec({ rng, physical: (at += Math.floor(rng() * 3)), counter: out.length, topic, kind, body }),
    );
  };
  const itemBody = (kind: string, text: string) => ({
    text,
    ...(kind === "log-entry" ? { class: "routine" } : {}),
  });
  for (const topic of TOPICS) {
    add(topic, "topic-create", {
      authority: "human",
      title: `titlex${seed}x${out.length}x`,
      scope: "personal",
      goal: `goalx${seed}x${out.length}x`,
    });
    for (const [kind, prefix] of Object.entries(ITEM_KINDS)) {
      for (const id of ITEMS) {
        add(topic, kind, {
          authority: pick(rng, ["human", "agent"]),
          item: prefix + id,
          ...itemBody(kind, `itemx${seed}x${out.length}x`),
        });
      }
    }
  }
  const creates = out.filter((r) => r.kind === "topic-create");
  const base = out.length;
  while (out.length < base + 40) {
    const n = out.length;
    const topic = pick(rng, TOPICS);
    const other = pick(rng, TOPICS);
    const authority = pick(rng, ["human", "agent", "agent", "model"]);
    const kind = pick(rng, Object.keys(ITEM_KINDS));
    const item = ITEM_KINDS[kind as keyof typeof ITEM_KINDS] + pick(rng, ITEMS);
    pick<() => void>(rng, [
      () => add(topic, "topic-rename", { authority, title: `titlex${seed}x${n}x` }),
      () => add(topic, "topic-rename", { authority, description: `descriptionx${seed}x${n}x` }),
      () =>
        add(topic, "topic-goal", { authority, goal: rng() < 0.2 ? null : `goalx${seed}x${n}x` }),
      () => add(topic, kind, { authority, item, ...itemBody(kind, `itemx${seed}x${n}x`) }),
      () => add(topic, kind, { authority, item, ...itemBody(kind, `itemx${seed}x${n}x`) }),
      () => add(topic, kind, { authority, item, removed: true }),
      () =>
        add(topic, "milestone-done", {
          authority,
          milestone: `m${pick(rng, ITEMS)}`,
          ...(rng() < 0.7 ? { evidence: `evidencex${seed}x${n}x` } : {}),
        }),
      () =>
        add(topic, "question-resolved", {
          authority,
          question: `q${pick(rng, ITEMS)}`,
          ...(rng() < 0.7 ? { answer: `answerx${seed}x${n}x` } : {}),
        }),
      () => {
        if (other !== topic) add(topic, "split", { authority, into: other, items: [item] });
      },
      () => {
        if (other !== topic) add(topic, "merge", { authority, into: other });
      },
      () => add(topic, "undo", { authority, record: pick(rng, out.slice(base - 2)).id }),
      () => add(topic, "undo", { authority, record: pick(rng, out.slice(base - 2)).id }),
      () => {
        if (rng() < 0.3) {
          add(topic, "undo", { authority: "human", record: pick(rng, creates).id });
        }
      },
      // A field the kind does not say of a topic, in a record the topics take.
      () =>
        add(topic, "topic-rename", {
          authority: "human",
          description: `descriptionx${seed}x${n}x`,
          goal: rng() < 0.5 ? null : `goalx${seed}x${n}x`,
        }),
      () => add(topic, "topic-goal", { authority, goal: null, title: `titlex${seed}x${n}x` }),
      () => {
        const [bad, body] = pick(rng, MALFORMED)(`itemx${seed}x${n}x`, pick(rng, ITEMS));
        add(topic, bad, { authority: "human", ...body });
      },
    ])();
  }
  return out;
}

const TEXT_RE = /(?:title|description|goal|item|evidence|answer)x\d+x\d+x/g;
const textsIn = (value: unknown): string[] => JSON.stringify(value).match(TEXT_RE) ?? [];

/** What the fold shows of the topics: their heads, the proposed goals and their items. */
function shownTexts(records: ReadonlyArray<StoreRecord>): Set<string> {
  const topics = [...foldTopics(records).topics.values()];
  return new Set(
    topics.flatMap((t) => textsIn([t.title, t.description, t.goal, t.goalProposals, t.items])),
  );
}

/** The texts of the records the fold rejects: they replace nothing, and nothing replaces them. */
function rejectedTexts(records: ReadonlyArray<StoreRecord>): Set<string> {
  const rejected = new Set(foldTopics(records).rejected.map((r) => r.id));
  return new Set(records.filter((r) => rejected.has(r.id)).flatMap((r) => textsIn(r.body)));
}

/** An answer or evidence only a decision model gave proposes; it replaces nothing and stays. */
function proposedOnly(records: ReadonlyArray<StoreRecord>): Set<string> {
  return new Set(
    records
      .filter((r) => r.body["authority"] === "model")
      .flatMap((r) => textsIn([r.body["evidence"] ?? null, r.body["answer"] ?? null])),
  );
}

/** The texts of every topic in an index built from the store that holds all histories. */
let indexed: string[] = [];
const fx = makeStoreIndexFixture("o2b-store-topics-");
// The index of all histories is built here; a busy machine needs more than the default 5 s.
beforeAll(async () => {
  fx.open(LOCAL_DEVICE);
  const shard = shardPath(fx.root, "shared", { stream: "topics" }, LOCAL_DEVICE, "2026-11");
  mkdirSync(dirname(shard), { recursive: true });
  const lines = shuffled(seededRandom(7), SEEDS.flatMap(history)).map((r) => JSON.stringify(r));
  writeFileSync(shard, `${lines.join("\n")}\n`);
  const config = fx.config();
  await reindexVault(config);
  const index = await Store.open(config, { mode: "read" });
  try {
    const rows = index.rawQuery<{ content: string }>("SELECT content FROM chunks");
    indexed = [...new Set(rows.flatMap((r) => textsIn(r.content)))];
  } finally {
    await index.close();
  }
}, 60_000);
afterAll(() => fx.cleanup());

describe("the topic texts the index holds", () => {
  test("the random histories replace, remove, undo, split and merge", () => {
    const folds = SEEDS.map((seed) => foldTopics(history(seed)));
    const topics = folds.flatMap((f) => [...f.topics.values()]);
    const items = topics.flatMap((t) => t.items);
    expect(folds.some((f) => f.voided.size > 1)).toBe(true);
    expect(topics.some((t) => t.mergedInto !== null)).toBe(true);
    // The creation of a topic with three of them, undone.
    expect(folds.some((f) => f.topics.size < 3)).toBe(true);
    expect(topics.some((t) => t.goalProposals.length > 0)).toBe(true);
    expect(items.some((i) => i.done?.evidence != null)).toBe(true);
    expect(items.some((i) => i.resolved?.answer != null)).toBe(true);
    expect(folds.some((f) => [...f.topics.keys()].some((t) => f.movedAway(t, "di1")))).toBe(true);
    const id = seededUlid(seededRandom(3), T);
    const rejected = MALFORMED.map((form, i) => {
      const [kind, body] = form("bad", "i1");
      const rng = seededRandom(i);
      return foldTopics([
        rec({ rng, physical: T, topic: id, kind, body: { authority: "human", ...body } }),
      ]).rejected.length;
    });
    expect(rejected).toEqual(MALFORMED.map(() => 1));
  });

  test.each(SEEDS)("seed %i: are those the fold shows", (seed) => {
    const records = history(seed);
    const apart = new Set([...proposedOnly(records), ...rejectedTexts(records)]);
    const own = new RegExp(`x${seed}x\\d+x$`);
    const kept = indexed.filter((text) => own.test(text) && !apart.has(text));
    expect(kept.toSorted()).toEqual([...shownTexts(records)].toSorted());
  });
});
