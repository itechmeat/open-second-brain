/**
 * The storage operations of the change `decouple-storage-and-diagnostics`
 * (Part 3, design Decision 2) at their lowest public boundaries:
 *
 *  - a state digest takes the topic owner's contribution explicitly, and
 *    one called without it is refused before anything is read or
 *    published;
 *  - the topic contribution decides which streamed records the topic fold
 *    reads, so the streamed publication and the whole read agree;
 *  - the mandatory freeze check is storage's own, so a direct store-only
 *    content write meets it without the policy module, and the policy
 *    face throws the very same refusal;
 *  - two independent stores written in turns in one process stay apart,
 *    and reopen to what each was given.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { frozenMarkerPath } from "../../../src/core/brain/freeze-marker.ts";
import { VaultFrozenError as PolicyVaultFrozenError } from "../../../src/core/store/freeze-gate.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import type { RecordBody, StoreRecord } from "../../../src/core/store-engine/index.ts";
import { assertStoreContentWrite } from "../../../src/core/store/content-write-gates.ts";
import { resetFreezeMarkerCache, VaultFrozenError } from "../../../src/core/store/freeze-gate.ts";
import {
  buildDigestBody,
  DIGEST_STREAM,
  foldHashes,
  publishStateDigest,
  readPartition,
  TopicContributionMissingError,
  type TopicDigestContributor,
} from "../../../src/core/store/state-digest.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { TOPIC_DIGEST_CONTRIBUTOR } from "../../../src/core/topics/digest-contributor.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { makeTempStore, type TempStore } from "./fixtures/temp-store.ts";

const NOW = Date.UTC(2026, 10, 6, 12, 0, 0);
const at = (ms: number) => () => ms;
const mkTemp = tempDirs();

function write(store: StoreHandle, ms: number, kind: string, body: RecordBody) {
  return appendRecord(
    store,
    { partition: "shared", stream: "events", kind, agent: "agent-1", body },
    { now: at(ms) },
  );
}

/** A preference and a topic, the two kinds of digest fold input this file uses. */
function seed(store: StoreHandle, ms: number, tag: string): void {
  write(store, ms, "preference-set", {
    authority: "agent",
    preference: `p-${tag}`,
    fields: { principle: `rule ${tag}` },
  });
  write(store, ms + 1, "topic-create", {
    authority: "agent",
    topic: `01JTOPIC${tag.toUpperCase().padEnd(18, "0")}`,
    title: `Topic ${tag}`,
  });
}

/** The contents of the pinned records of `store`'s shared partition, in order. */
function pinnedContents(store: StoreHandle): string[] {
  return readPartition(partitionDir(store.root, "shared"))
    .flatMap((shard) => [...shard.records])
    .filter((record) => record.kind === "pinned-set")
    .map((record) => String(record.body["content"]));
}

/** The records of the digests stream of `store`'s shared partition. */
function digests(store: StoreHandle): StoreRecord[] {
  return readPartition(partitionDir(store.root, "shared"))
    .filter((shard) => shard.stream === DIGEST_STREAM)
    .flatMap((shard) => [...shard.records]);
}

describe("the topic contribution of a state digest", () => {
  let tmp: TempStore;
  beforeEach(() => {
    tmp = makeTempStore("o2b-storage-operations-");
  });
  afterEach(() => tmp.cleanup());

  test("a publication without the contribution is refused before anything is published", () => {
    const a = tmp.open("dev-a");
    seed(a, NOW - 10, "a");
    const missing = undefined as unknown as TopicDigestContributor;
    expect(() =>
      publishStateDigest(a, { partition: "shared", agent: "t", now: at(NOW), topics: missing }),
    ).toThrow(TopicContributionMissingError);
    expect(digests(a)).toEqual([]);
  });

  test("a contribution missing an operation is refused by every digest operation", () => {
    const a = tmp.open("dev-a");
    seed(a, NOW - 10, "a");
    const shards = readPartition(partitionDir(a.root, "shared"));
    const halfway = {
      isRecordKind: TOPIC_DIGEST_CONTRIBUTOR.isRecordKind,
    } as TopicDigestContributor;
    expect(() => foldHashes([], halfway)).toThrow(TopicContributionMissingError);
    expect(() => buildDigestBody("shared", shards, halfway)).toThrow(TopicContributionMissingError);
    expect(() =>
      publishStateDigest(a, { partition: "shared", agent: "t", now: at(NOW), topics: halfway }),
    ).toThrow(TopicContributionMissingError);
    expect(digests(a)).toEqual([]);
  });

  test("the streamed publication and the whole read agree at one cut with the topic owner's contribution", () => {
    const a = tmp.open("dev-a");
    seed(a, NOW - 10, "a");
    const whole = buildDigestBody(
      "shared",
      readPartition(partitionDir(a.root, "shared")),
      TOPIC_DIGEST_CONTRIBUTOR,
    );
    const published = publishStateDigest(a, {
      partition: "shared",
      agent: "t",
      now: at(NOW),
      topics: TOPIC_DIGEST_CONTRIBUTOR,
    });
    expect(published.published).toBe(true);
    expect(published.body).toEqual(whole);
  });

  test("the contribution decides which streamed records the topic fold reads", () => {
    const a = tmp.open("dev-a");
    seed(a, NOW - 10, "a");
    const seen: string[][] = [];
    const recording = (isRecordKind: (kind: string) => boolean): TopicDigestContributor => ({
      isRecordKind,
      fingerprint: (records) => {
        seen.push(records.map((record) => record.kind).toSorted());
        return TOPIC_DIGEST_CONTRIBUTOR.fingerprint(records);
      },
    });
    const withTopics = publishStateDigest(a, {
      partition: "shared",
      agent: "t",
      now: at(NOW),
      topics: recording(TOPIC_DIGEST_CONTRIBUTOR.isRecordKind),
    });
    const b = tmp.open("dev-b");
    const withoutTopics = publishStateDigest(b, {
      partition: "shared",
      agent: "t",
      now: at(NOW + 5),
      topics: recording(() => false),
    });
    expect(seen[0]).toContain("topic-create");
    expect(seen[1]).not.toContain("topic-create");
    expect(seen[1]).toContain("preference-set");
    // The preference, pinned and settings folds do not depend on the topic
    // contribution; only the topic fold's hash does.
    expect(withoutTopics.body.folds.preferences).toBe(withTopics.body.folds.preferences);
    expect(withoutTopics.body.folds.topics).not.toBe(withTopics.body.folds.topics);
  });
});

describe("the mandatory freeze check of storage", () => {
  let vault: string;
  beforeEach(() => {
    vault = mkTemp("o2b-storage-freeze-");
    resetFreezeMarkerCache();
  });
  afterEach(() => {
    resetFreezeMarkerCache();
    rmSync(vault, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  function freeze(text: string): void {
    const path = frozenMarkerPath(vault);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text, "utf8");
  }

  test("an unfrozen vault lets a direct store-only content write through", () => {
    expect(() => assertStoreContentWrite(vault)).not.toThrow();
  });

  test("a marker written directly refuses the write, with the policy face's own class", () => {
    freeze(
      JSON.stringify({ schema: 1, frozen_at: "2026-09-10T08:00:00Z", by: "@x", reason: "audit" }),
    );
    let caught: unknown;
    try {
      assertStoreContentWrite(vault);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(VaultFrozenError);
    expect(caught).toBeInstanceOf(PolicyVaultFrozenError);
    expect(VaultFrozenError).toBe(PolicyVaultFrozenError);
    expect((caught as VaultFrozenError).frozen_at).toBe("2026-09-10T08:00:00Z");
  });

  test("a marker that cannot be read is a freeze too", () => {
    freeze("{ not json");
    expect(() => assertStoreContentWrite(vault)).toThrow(VaultFrozenError);
  });
});

describe("two independent stores in one process", () => {
  let one: TempStore;
  let two: TempStore;
  beforeEach(() => {
    one = makeTempStore("o2b-storage-one-");
    two = makeTempStore("o2b-storage-two-");
  });
  afterEach(() => {
    one.cleanup();
    two.cleanup();
  });

  test("records written in turns stay with their store, and both reopen to what each was given", () => {
    const a = one.open("dev-a");
    const b = two.open("dev-a");
    for (let index = 0; index < 4; index += 1) {
      write(a, NOW + index * 10, "pinned-set", { authority: "agent", content: `one ${index}` });
      write(b, NOW + index * 10 + 1, "pinned-set", { authority: "agent", content: `two ${index}` });
    }
    const reopenedA = openStore({ root: one.root, device: "dev-a", dirs: one.dirs("dev-a") });
    const reopenedB = openStore({ root: two.root, device: "dev-a", dirs: two.dirs("dev-a") });
    expect(pinnedContents(reopenedA)).toEqual(["one 0", "one 1", "one 2", "one 3"]);
    expect(pinnedContents(reopenedB)).toEqual(["two 0", "two 1", "two 2", "two 3"]);
    const digestA = publishStateDigest(reopenedA, {
      partition: "shared",
      agent: "t",
      now: at(NOW + 100),
      topics: TOPIC_DIGEST_CONTRIBUTOR,
    });
    const digestB = publishStateDigest(reopenedB, {
      partition: "shared",
      agent: "t",
      now: at(NOW + 100),
      topics: TOPIC_DIGEST_CONTRIBUTOR,
    });
    expect(digestA.body.folds.pinned).not.toBe(digestB.body.folds.pinned);
    expect(digests(reopenedA)).toHaveLength(1);
    expect(digests(reopenedB)).toHaveLength(1);
  });
});
