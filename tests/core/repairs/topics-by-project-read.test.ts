/**
 * What the repair `topics-by-project` reads of the log: only the notes a
 * topic holds (an assignment, a split's records, or the note's own topic),
 * never the whole log, so a pass over a store with a large log keeps a
 * few records in memory instead of every note. The rule's outcome is the
 * same as over the whole log.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { readRepairState, runRepairs } from "../../../src/core/repairs/runner.ts";
import { topicsByProjectRule } from "../../../src/core/repairs/rules/topics-by-project.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import type { StoreHandle } from "../../../src/core/store/store-open.ts";
import { allRecords, append, newStore, repairsOn, tempRoot, type TempRoot } from "./helpers.ts";

const DAY = 86_400_000;

let root: TempRoot;
let restore: () => void;
let store: StoreHandle;

beforeEach(() => {
  restore = repairsOn();
  root = tempRoot("o2b-topics-read-");
  store = newStore(root.dir, "store", "dev-a");
});

afterEach(() => {
  root.cleanup();
  restore();
});

function note(text: string, project: string | null, partition: "shared" | "private" = "shared") {
  return append(store, [
    {
      partition,
      stream: "log",
      kind: "log-event",
      body: {
        timestamp: new Date().toISOString(),
        event_type: "note",
        body: { text, ...(project !== null ? { project } : {}) },
      },
    },
  ])[0]!;
}

describe("the log read of topics-by-project", () => {
  test("keeps only the notes a topic holds, and the rule still names the project", () => {
    const topic = newUlid(Date.now() - 60 * DAY);
    const other = newUlid(Date.now() - 60 * DAY + 1);
    for (const [id, title] of [
      [topic, "Sync engine"],
      [other, "Split target"],
    ] as const) {
      append(store, [
        {
          partition: "shared",
          stream: "topics",
          kind: "topic-create",
          topic: id,
          body: { authority: "model", title, scope: "personal" },
        },
      ]);
    }
    const assigned = note("Assigned note", "atlas");
    const split = note("Split note", "atlas");
    const unheld = [note("Loose note one", "atlas"), note("Loose note two", "beta")];
    const privateHeld = note("Private held note", "atlas", "private");
    const own = append(store, [
      {
        partition: "shared",
        stream: "log",
        kind: "log-event",
        topic,
        body: {
          timestamp: new Date().toISOString(),
          event_type: "note",
          body: { text: "Own topic note", project: "atlas" },
        },
      },
    ])[0]!;
    append(store, [
      {
        partition: "shared",
        stream: "topics",
        kind: "assign",
        topic,
        body: { authority: "model", record: assigned.id },
      },
      {
        partition: "shared",
        stream: "topics",
        kind: "split",
        topic: other,
        body: { authority: "agent", into: topic, records: [split.id] },
      },
    ]);
    append(store, [
      {
        partition: "private",
        stream: "topics",
        kind: "assign",
        topic: other,
        body: { authority: "model", record: privateHeld.id },
      },
    ]);

    const state = readRepairState(store, [topicsByProjectRule], Date.now());
    const logIds = new Set(
      state.store!.records.filter((r) => r.kind === "log-event").map((r) => r.id),
    );
    expect(logIds).toEqual(new Set([assigned.id, split.id, own.id, privateHeld.id]));
    for (const r of unheld) expect(logIds.has(r.id)).toBe(false);

    // The narrow read changes nothing the rule decides.
    const report = runRepairs({ store, only: topicsByProjectRule.id, costs: ["background"] });
    expect(report.results[0]!.status).toBe("repaired");
    const fold = foldTopics(allRecords(store));
    expect(fold.topics.get(topic)!.scope).toBe("project:atlas");
  });
});
