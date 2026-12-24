/**
 * Golden fixture of `topics-by-project`: topics of the personal scope that
 * an earlier release made from records stamped with a project, as the
 * first batch of topics left them, quiet for longer than the quiet period.
 * One shared topic names one project, one names two, one private topic
 * names one, one is fresh.
 */

import { appendRecords, type AppendInput } from "../../../../src/core/store/appender.ts";
import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { newUlid } from "../../../../src/core/store/ulid.ts";
import type { RepairFixture } from "./types.ts";

const DAY = 86_400_000;
/** Long enough ago that the default quiet period of 30 days has passed. */
const OLD = Date.now() - 60 * DAY;

/** A topic made `at`, holding one note per project named, all written then. */
function seedTopic(
  store: StoreHandle,
  at: number,
  options: {
    readonly partition: "shared" | "private";
    readonly projects: ReadonlyArray<string | null>;
    readonly authority?: string;
    readonly title: string;
  },
): string {
  const topic = newUlid(at);
  const write = (input: AppendInput): string =>
    appendRecords(store, [input], { now: () => at })[0]!.record.id;
  write({
    partition: options.partition,
    stream: "topics",
    kind: "topic-create",
    agent: "dream",
    topic,
    body: { authority: options.authority ?? "model", title: options.title, scope: "personal" },
  });
  for (const [i, project] of options.projects.entries()) {
    const note = write({
      partition: options.partition,
      stream: "log",
      kind: "log-event",
      agent: "agent-a",
      body: {
        timestamp: new Date(at).toISOString(),
        event_type: "note",
        body: { text: `${options.title} step ${i + 1}`, ...(project !== null ? { project } : {}) },
      },
    });
    write({
      partition: options.partition,
      stream: "topics",
      kind: "assign",
      agent: "dream",
      topic,
      body: { authority: "model", record: note },
    });
  }
  return topic;
}

export const fixture: RepairFixture = {
  rule: "topics-by-project",
  seed(store: StoreHandle): string[] {
    const atlas = seedTopic(store, OLD, {
      partition: "shared",
      title: "Sync engine",
      projects: ["atlas", "atlas", null],
    });
    // Two projects named: the topic stays personal, but it is quiet.
    const mixed = seedTopic(store, OLD + 1000, {
      partition: "shared",
      title: "Shared tooling",
      projects: ["atlas", "beta"],
    });
    const secret = seedTopic(store, OLD + 2000, {
      partition: "private",
      title: "Private plan",
      projects: ["beta", "beta"],
    });
    // Fresh: neither quiet nor named.
    seedTopic(store, Date.now() - DAY, {
      partition: "shared",
      title: "Fresh work",
      projects: [null],
    });
    return [
      `topic-project:${atlas}`,
      `topic-dormant:${atlas}`,
      `topic-dormant:${mixed}`,
      `topic-project:${secret}`,
      `topic-dormant:${secret}`,
    ];
  },
  olderMachine(store: StoreHandle): string[] {
    const old = openStore({ root: store.root, device: "old-machine" });
    const late = seedTopic(old, OLD + 5000, {
      partition: "shared",
      title: "Late synced topic",
      projects: ["gamma", "gamma"],
    });
    return [`topic-project:${late}`, `topic-dormant:${late}`];
  },
  ownerHeld(store: StoreHandle): string {
    const owner = seedTopic(store, OLD + 9000, {
      partition: "shared",
      title: "My own topic",
      projects: ["atlas", "atlas"],
      authority: "human",
    });
    return `topic-project:${owner}`;
  },
};
