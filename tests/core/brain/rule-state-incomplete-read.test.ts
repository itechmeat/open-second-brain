/**
 * A rule's state reaches `shared` only from a whole read of the store
 * (`brain/rule-state-place.ts`, repair `rule-states-follow-rules`): a
 * shard that cannot be read, or a record whose body has not arrived, may
 * hold the mark that reserves the rule as private, so neither the write
 * path nor the repair adds anything to `shared` then (fail closed). A
 * rule with private history stays eligible once the read is whole again.
 *
 * And the retirement loop's checked entry: a retirement given the entry
 * of the loop's snapshot decides from it, completeness included, instead
 * of reading the whole store again.
 */

import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

import { preferencePath } from "../../../src/core/brain/paths.ts";
import { moveToRetired } from "../../../src/core/rules/preference.ts";
import { withRuleState } from "../../../src/core/rules/rule-state-place.ts";
import { REPAIR_RULES } from "../../../src/core/repairs/registry.ts";
import { runRepairs } from "../../../src/core/repairs/runner.ts";
import { RULE_STATES_FOLLOW_RULES_RULE } from "../../../src/core/repairs/rules/rule-states-follow-rules.ts";
import { appendRecords, type AppendInput } from "../../../src/core/store/appender.ts";
import type { DualWriteRecord } from "../../../src/core/store/dual-write.ts";
import * as entities from "../../../src/core/store/read/store-entities.ts";
import { markEvents } from "../../../src/core/store/read/events-mark.ts";
import { configuredStore, readStoreEntities } from "../../../src/core/store/read/store-entities.ts";
import { addQuarantine } from "../../../src/core/store/shard-quarantine-write.ts";
import { lineSha256At } from "../../../src/core/store/shard-quarantine.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { records, repairsOn } from "../repairs/helpers.ts";

let env: StoreEnv;
let store: StoreHandle;
let other: StoreHandle;
let restoreRepairs: () => void;

beforeEach(() => {
  env = makeStoreEnv("o2b-rule-state-incomplete-", { legacyTree: false, dualWrite: false });
  store = openStore({ root: env.storeRoot, device: "dev-a" });
  // Another machine's shards, synced in: the older ones of the store.
  other = openStore({ root: env.storeRoot, device: "dev-b" });
  restoreRepairs = repairsOn();
});

afterEach(() => {
  restoreRepairs();
  env.cleanup();
});

type Partition = "shared" | "private";

const RULE = "pref-ask";
const PRINCIPLE = "Ask before widening the scope of a task.";

function fields(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    topic: "working-style",
    principle: PRINCIPLE,
    created_at: "2026-11-01T09:00:00.000Z",
    unconfirmed_until: "2026-11-08T09:00:00.000Z",
    status: "confirmed",
    confirmed_at: "2026-11-02T09:00:00.000Z",
    evidenced_by: [],
    ...extra,
  };
}

function set(
  partition: Partition,
  body: Record<string, unknown>,
  authority = "agent",
): AppendInput {
  return {
    partition,
    stream: "events",
    kind: "preference-set",
    agent: "dream",
    body: { authority, preference: RULE, fields: body },
  };
}

/** A rule as a long-lived brain holds it: its shared version, then private history. */
function seedRule(): void {
  appendRecords(store, [
    set("shared", fields()),
    set("private", fields()),
    set("private", fields()),
  ]);
}

/** The other machine's private shard. */
function otherPrivateShard(): string {
  return listShards(partitionDir(env.storeRoot, "private"), { stream: "events" }).find(
    (s) => s.device === "dev-b",
  )!.path;
}

/**
 * Make the other machine's private shard unreadable: every line but a
 * last, unrelated one gets a checksum that does not match (a line cut
 * short reads as a torn write, no gap), so the shard reads with a gap and
 * none of the rule's records; returns the undo.
 */
function breakOtherPrivateShard(): () => void {
  appendRecords(other, [
    {
      partition: "private",
      stream: "events",
      kind: "preference-set",
      agent: "dream",
      body: { authority: "agent", preference: "pref-unrelated", fields: { topic: "tone" } },
    },
  ]);
  const path = otherPrivateShard();
  const bytes = readFileSync(path);
  const lines = bytes.toString("utf8").split("\n");
  const last = lines.length - 2;
  writeFileSync(
    path,
    lines
      .map((line, i) =>
        line === "" || i === last
          ? line
          : line.replace(/"sum":"(.)/u, (_m, c: string) => `"sum":"${c === "0" ? "1" : "0"}`),
      )
      .join("\n"),
  );
  return () => writeFileSync(path, bytes);
}

/**
 * The other machine's private mark, written with a body long enough to be
 * stored as a blob, whose blob has not arrived on this machine: the line
 * is quarantined as pending, so the shard reads as whole and the record is
 * left out (`skippedPending`).
 */
function pendingPrivateMark(): void {
  appendRecords(other, [
    set("private", { visibility: "private", principle: `${PRINCIPLE} ${"x".repeat(20_000)}` }),
  ]);
  const root = partitionDir(env.storeRoot, "private");
  renameSync(join(root, "blobs"), join(env.parent, "blobs-aside"));
  const path = otherPrivateShard();
  expect(readFileSync(path, "utf8").split("\n").filter(Boolean)).toHaveLength(1);
  const sha256 = lineSha256At(path, 0, root)!;
  addQuarantine(env.storeRoot, {
    partition: "private",
    shard: relative(root, path).split("\\").join("/"),
    offset: 0,
    sha256,
    kind: "blob-pending",
    reason: "test",
  });
  const read = readStoreEntities()!;
  expect(read.unreadable).toEqual([]);
  expect(read.skippedPending).toBe(true);
}

/** The retirement loop's snapshot of the rule: its entry, and the mark taken before the read. */
function checkedEntry() {
  const mark = markEvents(configuredStore()!);
  return { entry: readStoreEntities()!.preferences.get(RULE)!, mark };
}

/** A retirement of the rule whose partition verdict is private. */
function retirement(): DualWriteRecord {
  return {
    stream: "events",
    kind: "preference-set",
    private: true,
    body: {
      preference: RULE,
      authority: "agent",
      fields: { status: "retired", retired_at: "2026-12-10T09:00:00.000Z" },
    },
  };
}

/** The records `withRuleState` adds for `shared`. */
const added = (write: ReadonlyArray<DualWriteRecord>) =>
  withRuleState(RULE, write).filter((r) => r.located !== undefined);

const sharedStates = () =>
  records(store, "shared").filter(
    (r) => r.body["preference"] === RULE && r.body["state_only"] === true,
  );

const productCopies = () =>
  records(store, "shared").filter(
    (r) => r.body["preference"] === RULE && r.body["authority"] === "product",
  );

function pass() {
  return runRepairs({ store, rules: REPAIR_RULES, budgetMs: 60_000 }).results.find(
    (r) => r.rule === RULE_STATES_FOLLOW_RULES_RULE,
  )!;
}

test("a private mark in a shard that cannot be read adds no state to shared", () => {
  seedRule();
  appendRecords(other, [set("private", { visibility: "private" })]);
  const restore = breakOtherPrivateShard();
  expect(readStoreEntities()!.unreadable).not.toEqual([]);
  expect(added([retirement()])).toEqual([]);
  restore();
  // Whole again: the mark is read and keeps the rule out of shared.
  expect(added([retirement()])).toEqual([]);
});

test("a retirement while a private shard cannot be read writes no state to shared", () => {
  seedRule();
  appendRecords(other, [set("private", { visibility: "private" })]);
  const restore = breakOtherPrivateShard();
  moveToRetired(env.vault, preferencePath(env.vault, "ask"), "user-rejected", {
    now: new Date(Date.now() + 5_000),
    retired_by: "[[2026-12-13]]",
    user_rejected_reason: "Not wanted any more.",
  });
  restore();
  expect(sharedStates()).toEqual([]);
});

test("a private mark whose body has not arrived adds no state to shared", () => {
  seedRule();
  pendingPrivateMark();
  expect(added([retirement()])).toEqual([]);
});

test("a rule with private history is eligible again once the read is whole", () => {
  seedRule();
  appendRecords(other, [set("private", fields())]);
  const restore = breakOtherPrivateShard();
  expect(added([retirement()])).toEqual([]);
  restore();
  const state = added([retirement()]);
  expect(state).toHaveLength(1);
  expect(state[0]!.body).toEqual({
    authority: "agent",
    preference: RULE,
    fields: { status: "retired", retired_at: "2026-12-10T09:00:00.000Z" },
    state_only: true,
  });
});

test("the repair copies nothing while a private shard cannot be read", () => {
  seedRule();
  appendRecords(store, [
    set("private", { status: "retired", retired_at: "2026-12-01T10:00:00.000Z" }),
  ]);
  appendRecords(other, [set("private", { visibility: "private" })]);
  const restore = breakOtherPrivateShard();
  const result = pass();
  restore();
  expect(result.status).toBe("incomplete-read");
  expect(productCopies()).toEqual([]);
  // Whole again: the mark keeps the rule out.
  pass();
  expect(productCopies()).toEqual([]);
});

test("the repair copies nothing while a private record's body has not arrived", () => {
  seedRule();
  appendRecords(store, [
    set("private", { status: "retired", retired_at: "2026-12-01T10:00:00.000Z" }),
  ]);
  pendingPrivateMark();
  const result = pass();
  expect(result.status).toBe("incomplete-read");
  expect(productCopies()).toEqual([]);
});

test("a retirement given the loop's checked entry decides from it, its completeness included", () => {
  seedRule();
  appendRecords(other, [set("private", fields())]);
  const restore = breakOtherPrivateShard();
  // The retirement loop's snapshot, read while the other shard was not whole.
  const entry = checkedEntry();
  restore();
  // A fresh read is whole now and would put the state in shared.
  expect(added([retirement()])).toHaveLength(1);
  moveToRetired(env.vault, preferencePath(env.vault, "ask"), "stale-no-evidence", {
    now: new Date(Date.now() + 5_000),
    authority: "agent",
    retired_by: "[[2026-12-13]]",
    storeEntry: entry,
  });
  expect(sharedStates()).toEqual([]);
});

test("a retirement given a whole checked entry puts the state in shared", () => {
  seedRule();
  const entry = checkedEntry();
  moveToRetired(env.vault, preferencePath(env.vault, "ask"), "stale-no-evidence", {
    now: new Date(Date.now() + 5_000),
    authority: "agent",
    retired_by: "[[2026-12-13]]",
    storeEntry: entry,
  });
  expect(sharedStates()).toHaveLength(1);
  expect(sharedStates()[0]!.body["fields"]).toMatchObject({ status: "retired" });
});

test("a retirement given a whole checked entry reads the store no more for the rule's state", () => {
  seedRule();
  const entry = checkedEntry();
  const reads = spyOn(entities, "readStoreEntities");
  try {
    moveToRetired(env.vault, preferencePath(env.vault, "ask"), "stale-no-evidence", {
      now: new Date(Date.now() + 5_000),
      authority: "agent",
      retired_by: "[[2026-12-13]]",
      storeEntry: entry,
    });
    // A batch reads the whole store once for its snapshot, not once more
    // per retirement (each append before it makes that a rebuild).
    expect(reads).not.toHaveBeenCalled();
  } finally {
    reads.mockRestore();
  }
  expect(sharedStates()).toHaveLength(1);
});
