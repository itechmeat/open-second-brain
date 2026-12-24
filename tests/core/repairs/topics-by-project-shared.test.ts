/**
 * A shared topic is repaired from shared records alone (review of pull
 * request 418): its dormancy, the day it went quiet, its owner's status
 * and whether it was merged away come from the shared topic records, so a
 * private record attached to a shared topic, or a private merge of it,
 * neither reaches a shared repair record nor makes a machine with the
 * private partition decide otherwise than one without it.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { runRepairs } from "../../../src/core/repairs/runner.ts";
import { topicsByProjectRule } from "../../../src/core/repairs/rules/topics-by-project.ts";
import { appendRecords, type AppendInput } from "../../../src/core/store/appender.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { join } from "node:path";
import { cpSync } from "node:fs";
import { records, repairsOn, tempRoot, type TempRoot } from "./helpers.ts";

const DAY = 86_400_000;
const OLD = Date.now() - 60 * DAY;

let root: TempRoot;
let restore: () => void;

beforeEach(() => {
  restore = repairsOn();
  root = tempRoot("o2b-topics-shared-");
});

afterEach(() => {
  root.cleanup();
  restore();
});

function write(store: StoreHandle, at: number, input: Omit<AppendInput, "agent">): string {
  return appendRecords(store, [{ agent: "dream", ...input }], { now: () => at })[0]!.record.id;
}

/** A shared topic made at `OLD` holding two shared notes of `atlas`; its id. */
function sharedTopic(store: StoreHandle, title = "Sync engine"): string {
  const topic = newUlid(OLD);
  write(store, OLD, {
    partition: "shared",
    stream: "topics",
    kind: "topic-create",
    topic,
    body: { authority: "model", title, scope: "personal" },
  });
  for (const text of ["First step", "Second step"]) {
    const note = write(store, OLD, {
      partition: "shared",
      stream: "log",
      kind: "log-event",
      body: {
        timestamp: new Date(OLD).toISOString(),
        event_type: "note",
        body: { text, project: "atlas" },
      },
    });
    write(store, OLD, {
      partition: "shared",
      stream: "topics",
      kind: "assign",
      topic,
      body: { authority: "model", record: note },
    });
  }
  return topic;
}

/** A private note attached to `topic` at `at`, as the writer places it. */
function privateActivity(store: StoreHandle, topic: string, at: number): void {
  const note = write(store, at, {
    partition: "private",
    stream: "log",
    kind: "log-event",
    body: {
      timestamp: new Date(at).toISOString(),
      event_type: "note",
      body: { text: "A private step", project: "atlas" },
    },
  });
  write(store, at, {
    partition: "private",
    stream: "topics",
    kind: "assign",
    topic,
    body: { authority: "agent", record: note },
  });
}

/** The store, and a copy of its shared partition alone (a machine without `private`). */
function twoMachines(): { full: StoreHandle; sharedOnly: () => StoreHandle } {
  const full = (() => {
    const at = join(root.dir, "full");
    initStore({ root: at, partitions: ["shared", "private"] });
    return openStore({ root: at, device: "dev-a" });
  })();
  const sharedOnly = (): StoreHandle => {
    const at = join(root.dir, "shared-only");
    initStore({ root: at, partitions: ["shared"] });
    const handle = openStore({ root: at, device: "dev-b" });
    cpSync(join(full.root, "shared"), join(at, "shared"), { recursive: true, force: true });
    return openStore({ root: handle.root, device: "dev-b" });
  };
  return { full, sharedOnly };
}

const pass = (store: StoreHandle) =>
  runRepairs({ store, only: topicsByProjectRule.id, costs: ["background"] });

/** The repair bodies of `topic` in the shared topics stream, by kind. */
function sharedRepairs(store: StoreHandle, topic: string) {
  return records(store, "shared", "topics")
    .filter((r) => r.topic === topic && (r.kind === "topic-dormant" || r.kind === "topic-project"))
    .map((r) => ({
      kind: r.kind,
      body: { ...r.body, repair: undefined } as Record<string, unknown>,
    }));
}

describe("a shared topic's dormancy rests on shared records", () => {
  test("the day it went quiet is its last shared record's, never a private one's", () => {
    const { full, sharedOnly } = twoMachines();
    const topic = sharedTopic(full);
    privateActivity(full, topic, Date.now() - 40 * DAY);
    const other = sharedOnly();
    pass(full);
    pass(other);
    const day = new Date(OLD).toISOString().slice(0, 10);
    const dormant = (store: StoreHandle) =>
      sharedRepairs(store, topic).filter((r) => r.kind === "topic-dormant");
    expect(dormant(full).map((r) => r.body["quiet_since"])).toEqual([day]);
    expect(dormant(full).map((r) => r.body)).toEqual(dormant(other).map((r) => r.body));
    // Converged: a further pass writes nothing.
    expect(pass(full).results[0]!.wrote).toBe(0);
  });

  test("private activity inside the quiet period makes no machine decide otherwise", () => {
    const { full, sharedOnly } = twoMachines();
    const topic = sharedTopic(full);
    privateActivity(full, topic, Date.now() - 5 * DAY);
    const other = sharedOnly();
    pass(full);
    pass(other);
    const kinds = (store: StoreHandle) =>
      sharedRepairs(store, topic)
        .map((r) => r.kind)
        .toSorted();
    expect(kinds(full)).toEqual(kinds(other));
    expect(kinds(full)).toContain("topic-dormant");
    expect(pass(full).results[0]!.wrote).toBe(0);
  });
});

describe("a shared topic merged away in private", () => {
  test("is still given its project, as a machine without the private partition gives it", () => {
    const { full, sharedOnly } = twoMachines();
    const topic = sharedTopic(full);
    const home = newUlid(OLD + 1);
    write(full, OLD + 1, {
      partition: "private",
      stream: "topics",
      kind: "topic-create",
      topic: home,
      body: { authority: "agent", title: "Private home", scope: "personal" },
    });
    write(full, OLD + 2, {
      partition: "private",
      stream: "topics",
      kind: "merge",
      topic,
      body: { authority: "agent", into: home },
    });
    const other = sharedOnly();
    pass(full);
    pass(other);
    const projects = (store: StoreHandle) =>
      sharedRepairs(store, topic)
        .filter((r) => r.kind === "topic-project")
        .map((r) => r.body["project"]);
    expect(projects(other)).toEqual(["atlas"]);
    expect(projects(full)).toEqual(["atlas"]);
  });
});
