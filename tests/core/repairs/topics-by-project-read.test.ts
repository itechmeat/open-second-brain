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
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import {
  allRecords,
  append,
  cloneStore,
  newStore,
  repairsOn,
  syncInto,
  tempRoot,
  type TempRoot,
} from "./helpers.ts";
import { undoRepairs } from "../../../src/core/repairs/undo.ts";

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

describe("what a shared topic's project rests on", () => {
  test("only shared records and shared assignments: a machine without private decides alike", () => {
    const old = Date.now() - 60 * DAY;
    const topic = (title: string) => {
      const id = newUlid(old);
      append(store, [
        {
          partition: "shared",
          stream: "topics",
          kind: "topic-create",
          topic: id,
          body: { authority: "model", title, scope: "personal" },
        },
      ]);
      return id;
    };
    const assign = (partition: "shared" | "private", t: string, record: string) =>
      append(store, [
        {
          partition,
          stream: "topics",
          kind: "assign",
          topic: t,
          body: { authority: "model", record },
        },
      ]);
    // One shared note naming atlas and one private note it holds.
    const mixed = topic("Mixed holdings");
    assign("shared", mixed, note("Shared step", "atlas").id);
    assign("private", mixed, note("Private step", null, "private").id);
    // Two shared notes naming atlas, held only through private assignments.
    const hidden = topic("Held in private");
    assign("private", hidden, note("First hidden step", "atlas").id);
    assign("private", hidden, note("Second hidden step", "atlas").id);

    const full = readRepairState(store, [topicsByProjectRule], Date.now());
    const sharedOnly = {
      ...full,
      store: {
        ...full.store!,
        records: full.store!.records.filter((r) => !full.store!.privateIds.has(r.id)),
        privateIds: new Set<string>(),
      },
    };
    const projects = (state: typeof full) =>
      topicsByProjectRule
        .detect(state)
        .map((v) => v.target)
        .filter((t) => t.startsWith("topic-project:"))
        .toSorted();
    expect(projects(full)).toEqual(projects(sharedOnly));
    expect(projects(full)).toEqual([`topic-project:${mixed}`]);
  });
});

describe("an undo on one machine and the same repair from another", () => {
  test("a copy that syncs in after the owner's undo is taken back by the next pass", () => {
    const old = Date.now() - 60 * DAY;
    const topic = newUlid(old);
    append(store, [
      {
        partition: "shared",
        stream: "topics",
        kind: "topic-create",
        topic,
        body: { authority: "model", title: "Sync engine", scope: "personal" },
      },
    ]);
    for (const text of ["First step", "Second step"]) {
      const held = note(text, "atlas");
      append(store, [
        {
          partition: "shared",
          stream: "topics",
          kind: "assign",
          topic,
          body: { authority: "model", record: held.id },
        },
      ]);
    }
    const b = cloneStore(store, root.dir, "machine-b", "dev-b");
    // Both machines repair the topic before they sync.
    runRepairs({ store, only: topicsByProjectRule.id, costs: ["background"] });
    runRepairs({ store: b, only: topicsByProjectRule.id, costs: ["background"] });
    // The owner undoes the rule on machine A; then B's copy syncs in.
    undoRepairs(store, { rule: topicsByProjectRule.id }, { agent: "owner" });
    syncInto(b, store);
    const shown = () => foldTopics(allRecords(store)).topics.get(topic)!;
    runRepairs({ store, only: topicsByProjectRule.id, costs: ["background"] });
    expect(shown().scope).toBe("personal");
    expect(shown().status).toBe("active");
    // Converged: a further pass writes nothing.
    const again = runRepairs({ store, only: topicsByProjectRule.id, costs: ["background"] });
    expect(again.results[0]!.wrote).toBe(0);
  });
});
