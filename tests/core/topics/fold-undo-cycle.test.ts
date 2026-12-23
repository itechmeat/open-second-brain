/**
 * Undo records that name each other: no writer makes them, since an undo
 * names a record that exists, so only a forged record closes such a
 * cycle. The fold ends, and gives one answer whatever order the records
 * arrive in.
 */
import { expect, test } from "bun:test";

import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import { rec, seededRandom, seededUlid } from "../store/fixtures/fold-records.ts";

const T0 = Date.UTC(2026, 10, 1, 9, 0, 0);
const TOPIC = seededUlid(seededRandom(7), T0);

function topicRec(at: number, kind: string, body: Record<string, unknown>): StoreRecord {
  return rec({
    physical: T0 + at * 1000,
    kind,
    topic: TOPIC,
    agent: "agent-1",
    device: "dev-a",
    body: { authority: "human", ...body },
  });
}

function permutations<T>(items: ReadonlyArray<T>): T[][] {
  if (items.length < 2) return [[...items]];
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]),
  );
}

test("two undos that name each other fold the same in any order", () => {
  const made = topicRec(0, "topic-create", { title: "Store", scope: "project:o2b" });
  const item = topicRec(1, "decision", { item: "d1", text: "Keep the shards" });
  const first = topicRec(2, "undo", { record: item.id });
  const second = topicRec(3, "undo", { record: first.id });
  // Forged: the first undo now names the second as well as being named by it.
  const forged: StoreRecord = { ...first, body: { ...first.body, record: second.id } };
  const outcomes = permutations([made, item, forged, second]).map((records) => {
    const fold = foldTopics(records);
    return JSON.stringify({
      voided: [...fold.voided].toSorted(),
      items: fold.topics.get(TOPIC)?.items.map((i) => i.id),
    });
  });
  expect(new Set(outcomes).size).toBe(1);
  // Exactly one of the two stands, and neither touches the item.
  const { voided, items } = JSON.parse(outcomes[0]!) as { voided: string[]; items: string[] };
  expect(voided).toHaveLength(1);
  expect([forged.id, second.id]).toContain(voided[0]!);
  expect(items).toEqual(["d1"]);
});
