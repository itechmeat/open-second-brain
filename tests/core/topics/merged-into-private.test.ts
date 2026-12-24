/**
 * A shared topic merged into a private one keeps its id, and its items are
 * changed under that id. What the user types on the private topic lands in
 * the private partition only, also through a completion of the board. An
 * undo carries no text and stays beside the record it undoes, and a caller
 * below local reach, who sees no merge, changes the shared topic it sees.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { cpSync } from "node:fs";
import { join } from "node:path";

import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { openBoard } from "../../../src/core/board/index.ts";
import { boardPages } from "../../../src/core/pages/html-state.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import type { StorePartition } from "../../../src/core/store-engine/index.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { runTopicAction, type TopicActionInput } from "../../../src/core/topics/actions.ts";
import { readTopics } from "../../../src/core/topics/read.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

const { runBoardAction } = await openBoard().actions();

let env: StoreEnv;
let work: string;
let home: string;
let merge: string;
beforeEach(() => {
  env = makeStoreEnv("o2b-topics-merged-", { legacyTree: false });
  work = topicOf(act({ action: "create", title: "Work", scope: "project:o2b" }));
  home = topicOf(act({ action: "create", title: "Home", scope: "personal" }));
  record(work, "open-question", { item: "q1", text: "Which bank?" });
  record(work, "milestone", { item: "m1", text: "Open an account" });
  record(work, "decision", { item: "d1", text: "Ask around" });
  merge = idOf(act({ action: "merge", topic: work, into: home }));
});
afterEach(() => env.cleanup());

/** The milestone of the merged topic, completed on the board with a word of the user as its grounds. */
function completed(root: string, topics: typeof BOARD_TOPICS = BOARD_TOPICS) {
  return runBoardAction(
    env.vault,
    { action: "close", id: `milestone:${work}/m1`, evidence: "My brother's letter" },
    {
      source: OWN_STORE,
      ...(root === env.storeRoot ? {} : { store: openStore({ root, device: "dev-a" }) }),
      topics,
      boardHost: BOARD_HOST,
      pages: boardPages(),
      readable: () => true,
      authority: "agent",
      agent: "probe",
      channel: "mcp",
      now: new Date(),
      project: null,
      captureProject: null,
    },
  );
}

function act(input: TopicActionInput): Record<string, unknown> {
  return runTopicAction(input, { configPath: env.configPath, agent: "probe", humanRequest: true });
}
const topicOf = (answer: Record<string, unknown>): string => String(answer["topic"]);
const idOf = (answer: Record<string, unknown>): string => (answer["records"] as string[])[0]!;
const record = (topic: string, kind: string, fields: Record<string, unknown>): string =>
  idOf(act({ action: "record", topic, kind, fields }));

function topicRecords(partition: StorePartition, root = env.storeRoot) {
  return readPartition(join(root, partition))
    .filter((shard) => shard.stream === "topics")
    .flatMap((shard) => shard.records);
}
const partitionOf = (id: string): StorePartition[] =>
  (["shared", "private"] as const).filter((p) => topicRecords(p).some((r) => r.id === id));

test.each([
  ["an edit", "decision", { item: "d1", text: "Ask my brother" }],
  ["an answer", "question-resolved", { question: "q1", answer: "My brother's bank" }],
  ["a completion", "milestone-done", { milestone: "m1", evidence: "My brother's letter" }],
] as const)("%s typed on the private topic stays private", (_name, kind, fields) => {
  const written = record(home, kind, fields);
  expect(partitionOf(written)).toEqual(["private"]);
  expect(JSON.stringify(topicRecords("shared"))).not.toContain("brother");
  // It is still the change of the shared topic's own item.
  expect(topicRecords("private").find((r) => r.id === written)?.topic).toBe(work);
});

test.each(["the configured store", "a store the caller opened"])(
  "a completion through the board keeps its evidence private in %s",
  (name) => {
    let root = env.storeRoot;
    if (name !== "the configured store") {
      root = join(env.parent, "other-store");
      cpSync(env.storeRoot, root, { recursive: true });
    }
    const answer = completed(root);
    expect(answer.refusal).toBeNull();
    const done = (partition: StorePartition) =>
      topicRecords(partition, root).filter((r) => r.kind === "milestone-done").length;
    expect([done("shared"), done("private")]).toEqual([0, 1]);
  },
);

test("an undo stays beside the shared record it undoes", () => {
  const decision = topicRecords("shared").find((r) => r.kind === "decision")!.id;
  const undo = idOf(act({ action: "undo", record: decision }));
  expect(partitionOf(undo)).toEqual(["shared"]);
});

test("once the merge is undone the topic takes shared changes again", () => {
  act({ action: "undo", record: merge });
  expect(partitionOf(record(work, "decision", { item: "d1", text: "Ask the team" }))).toEqual([
    "shared",
  ]);
});

test("a caller below local reach changes the shared topic it sees and learns of no merge", () => {
  const answer = withPrivateWithheld(true, () =>
    runTopicAction(
      { action: "record", topic: work, kind: "decision", fields: { item: "d1", text: "Ask us" } },
      { configPath: env.configPath, agent: "probe" },
    ),
  );
  expect(partitionOf(idOf(answer))).toEqual(["shared"]);
  const seen = withPrivateWithheld(true, () => readTopics(env.configPath));
  expect(seen.fold.topics.get(work)?.items.find((i) => i.id === "d1")?.text).toBe("Ask us");
});

test("text typed on the private topic stays private when the merge is undone before the write", () => {
  // The fields are read between the look at the topic and the write of the record.
  const fields = Object.defineProperty({ item: "d1" } as Record<string, unknown>, "text", {
    enumerable: true,
    get: () => {
      if (readTopics(env.configPath).fold.canonical(work) === home) {
        act({ action: "undo", record: merge });
      }
      return "Ask my brother";
    },
  });
  const written = record(home, "decision", fields);
  expect(readTopics(env.configPath).fold.canonical(work)).toBe(work);
  expect(partitionOf(written)).toEqual(["private"]);
});

test("text typed over a private change stays private when that change is undone before the write", () => {
  act({ action: "undo", record: merge });
  const change = idOf(
    act({
      action: "record",
      topic: work,
      kind: "decision",
      fields: { item: "d1", text: "Ask my brother" },
      private: true,
    }),
  );
  let undone = false;
  const fields = Object.defineProperty({ item: "d1" } as Record<string, unknown>, "text", {
    enumerable: true,
    get: () => {
      if (!undone) {
        undone = true;
        act({ action: "undo", record: change });
      }
      return "Ask my brother again";
    },
  });
  const written = record(work, "decision", fields);
  expect(undone).toBe(true);
  expect(partitionOf(written)).toEqual(["private"]);
});

test("a completion keeps its evidence private when the merge is undone before the write", () => {
  let undone = false;
  const topics: typeof BOARD_TOPICS = {
    ...BOARD_TOPICS,
    writeTopicEvents: (...args) => {
      undone = true;
      act({ action: "undo", record: merge });
      return BOARD_TOPICS.writeTopicEvents(...args);
    },
  };
  expect(completed(env.storeRoot, topics).refusal).toBeNull();
  expect(undone).toBe(true);
  expect(readTopics(env.configPath).fold.canonical(work)).toBe(work);
  const done = topicRecords("private").filter((r) => r.kind === "milestone-done");
  expect(done.map((r) => r.topic)).toEqual([work]);
  expect(JSON.stringify(topicRecords("shared"))).not.toContain("brother");
});

test("a caller below local reach still sees its change of an item the private topic changed too", () => {
  record(home, "decision", { item: "d1", text: "Ask my brother" });
  const answer = withPrivateWithheld(true, () =>
    runTopicAction(
      { action: "record", topic: work, kind: "decision", fields: { item: "d1", text: "Ask us" } },
      { configPath: env.configPath, agent: "probe" },
    ),
  );
  expect(partitionOf(idOf(answer))).toEqual(["shared"]);
  const seen = withPrivateWithheld(true, () => readTopics(env.configPath));
  expect(seen.fold.topics.get(work)?.items.find((i) => i.id === "d1")?.text).toBe("Ask us");
});
