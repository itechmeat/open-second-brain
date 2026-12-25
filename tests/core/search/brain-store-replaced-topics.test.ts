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
});
afterAll(() => fx.cleanup());

describe("the topic texts the index holds", () => {
  test("the random histories replace, remove, undo, split and merge", () => {
    const folds = SEEDS.map((seed) => foldTopics(history(seed)));
    const topics = folds.flatMap((f) => [...f.topics.values()]);
    const items = topics.flatMap((t) => t.items);
    expect(folds.some((f) => f.voided.size > 1)).toBe(true);
    expect(topics.some((t) => t.mergedInto !== null)).toBe(true);
    expect(topics.some((t) => t.goalProposals.length > 0)).toBe(true);
    expect(items.some((i) => i.done?.evidence != null)).toBe(true);
    expect(items.some((i) => i.resolved?.answer != null)).toBe(true);
    expect(folds.some((f) => [...f.topics.keys()].some((t) => f.movedAway(t, "di1")))).toBe(true);
    expect(folds.every((f) => f.rejected.length === 0)).toBe(true);
  });

  test.each(SEEDS)("seed %i: are those the fold shows", (seed) => {
    const records = history(seed);
    const proposed = proposedOnly(records);
    const own = new RegExp(`x${seed}x\\d+x$`);
    const kept = indexed.filter((text) => own.test(text) && !proposed.has(text));
    expect(kept.toSorted()).toEqual([...shownTexts(records)].toSorted());
  });
});
