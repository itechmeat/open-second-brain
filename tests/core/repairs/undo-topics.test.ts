/**
 * An undo of a topic repair writes to two streams, `topics` (the topic
 * undo the topic fold reads) and `events` (the repair undo that also
 * exempts the target), each committed on its own. An undo cut off between
 * the two stays retryable (review of pull request 418): the topic undos
 * are written first, so a failure leaves either nothing or a topic undo
 * whose completion a retry writes, never a completed undo whose topic
 * repair still stands.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { runRepairs } from "../../../src/core/repairs/runner.ts";
import { topicsByProjectRule } from "../../../src/core/repairs/rules/topics-by-project.ts";
import { undoRepairs } from "../../../src/core/repairs/undo.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { allRecords, append, newStore, repairsOn, tempRoot, type TempRoot } from "./helpers.ts";

const DAY = 86_400_000;

let root: TempRoot;
let restore: () => void;
let store: StoreHandle;

beforeEach(() => {
  restore = repairsOn();
  root = tempRoot("o2b-undo-topics-");
  store = newStore(root.dir, "store", "dev-a");
});

afterEach(() => {
  setWritable(true, "topics");
  setWritable(true, "events");
  root.cleanup();
  restore();
});

/** Every folder and file under the shared stream `stream`, deepest first. */
function streamPaths(stream: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      out.push(path);
    }
  };
  const top = join(partitionDir(store.root, "shared"), stream);
  mkdirSync(top, { recursive: true });
  walk(top);
  return [...out, top];
}

/** The shared stream `stream` made read-only (`false`) or writable again (`true`). */
function setWritable(writable: boolean, stream: string): void {
  try {
    for (const path of writable ? streamPaths(stream).toReversed() : streamPaths(stream)) {
      const dir = statSync(path).isDirectory();
      chmodSync(path, writable ? (dir ? 0o755 : 0o644) : dir ? 0o555 : 0o444);
    }
  } catch {
    // Nothing to restore in a store already removed.
  }
}

/** A topic two shared notes of project `atlas` fill, quiet for 60 days; its id. */
function seedTopic(): string {
  const topic = newUlid(Date.now() - 60 * DAY);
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
    const held = append(store, [
      {
        partition: "shared",
        stream: "log",
        kind: "log-event",
        body: {
          timestamp: new Date(Date.now() - 60 * DAY).toISOString(),
          event_type: "note",
          body: { text, project: "atlas" },
        },
      },
    ])[0]!;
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
  return topic;
}

describe("an undo of a topic repair cut off between its two streams", () => {
  for (const refusing of ["topics", "events"] as const) {
    test.skipIf(CHMOD_CANNOT_DENY)(
      `with the ${refusing} stream refusing, a retry takes the topic repair back and exempts it`,
      () => {
        const topic = seedTopic();
        runRepairs({ store, only: topicsByProjectRule.id, costs: ["background"] });
        const shown = () => foldTopics(allRecords(store)).topics.get(topic)!;
        expect(shown().scope).toBe("project:atlas");

        // One stream refuses the write: the undo fails part way.
        setWritable(false, refusing);
        expect(() =>
          undoRepairs(store, { rule: topicsByProjectRule.id }, { agent: "owner" }),
        ).toThrow();
        setWritable(true, refusing);
        // No completed undo: the retry still finds the repair and finishes it.
        const retry = undoRepairs(store, { rule: topicsByProjectRule.id }, { agent: "owner" });
        expect(retry.targets.length).toBe(1);
        expect(shown().scope).toBe("personal");
        expect(shown().status).toBe("active");
        // The target is exempt: a later pass applies the repair there no more.
        const again = runRepairs({ store, only: topicsByProjectRule.id, costs: ["background"] });
        expect(again.results[0]!.wrote).toBe(0);
        expect(shown().scope).toBe("personal");
      },
    );
  }
});
