/**
 * A rule's state reaches `shared` only from a read that is whole and
 * current for that rule (`brain/rule-state-place.ts`): no shard it could
 * not read, no record whose body has not arrived anywhere the read could
 * not see (beyond a dream window's boundary too), and nothing about the
 * rule, and no partition, arrived since the read. In every other case
 * nothing is added to `shared`; the whole write still lands where its
 * privacy puts it, and the repair brings the state later.
 *
 * One test per kind of read: a plain read, a viewed read (a resumed dream
 * window), the retirement loop's snapshot, and the repair runner.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { readdirSync, readFileSync, renameSync } from "node:fs";
import { join, relative } from "node:path";

import {
  memoryPatchRecords,
  type MemoryTarget,
} from "../../../src/core/rules/lifecycle/memory-target.ts";
import { preferencePath } from "../../../src/core/brain/paths.ts";
import { moveToRetired, preferenceStoreRecords } from "../../../src/core/rules/preference.ts";
import {
  rewriteStorePreference,
  routePreferencePage,
  storePreferencePages,
} from "../../../src/core/rules/preference-page-write.ts";
import { sharedRuleState, withRuleState } from "../../../src/core/rules/rule-state-place.ts";
import { REPAIR_RULES } from "../../../src/core/repairs/registry.ts";
import { runRepairs } from "../../../src/core/repairs/runner.ts";
import {
  RULE_STATES_FOLLOW_RULES_RULE,
  ruleStatesFollowRulesRule,
} from "../../../src/core/repairs/rules/rule-states-follow-rules.ts";
import { appendRecords, type AppendInput } from "../../../src/core/store/appender.ts";
import type { DualWriteRecord } from "../../../src/core/store/dual-write.ts";
import { withStoreReadView, type StoreReadView } from "../../../src/core/store/read/read-view.ts";
import {
  markEvents,
  preferenceTouchedSince,
  type EventsMark,
} from "../../../src/core/store/read/events-mark.ts";
import { configuredStore, readStoreEntities } from "../../../src/core/store/read/store-entities.ts";
import { addQuarantine } from "../../../src/core/store/shard-quarantine-write.ts";
import { lineSha256At } from "../../../src/core/store/shard-quarantine.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { inspectStore } from "../../../src/core/store/store-inspect.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { records, repairsOn } from "../repairs/helpers.ts";

let env: StoreEnv | null = null;
let restoreRepairs: (() => void) | null = null;
beforeEach(() => {
  restoreRepairs = repairsOn();
});
afterEach(() => {
  restoreRepairs?.();
  env?.cleanup();
  env = null;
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

function set(partition: Partition, body: Record<string, unknown>): AppendInput {
  return {
    partition,
    stream: "events",
    kind: "preference-set",
    agent: "dream",
    body: { authority: "agent", preference: RULE, fields: body },
  };
}

function open(partitions: ReadonlyArray<Partition>): { a: StoreHandle; b: StoreHandle } {
  env = makeStoreEnv("o2b-rule-state-current-", {
    legacyTree: false,
    dualWrite: false,
    partitions,
  });
  return {
    a: openStore({ root: env.storeRoot, device: "dev-a" }),
    b: openStore({ root: env.storeRoot, device: "dev-b" }),
  };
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

/** The mark of the `events` stream now, as the retirement loop takes it before its snapshot. */
const markNow = (): EventsMark => markEvents(configuredStore()!);

/** The retirement loop's snapshot of the rule: its entry, and the mark taken before the read. */
function checkedEntry() {
  const mark = markNow();
  return { entry: readStoreEntities()!.preferences.get(RULE)!, mark };
}

/** The records `withRuleState` adds for `shared`. */
const added = (write: ReadonlyArray<DualWriteRecord>) =>
  withRuleState(RULE, write).filter((r) => r.located !== undefined);

/** Every record about the rule in `shared` written after `before` of them. */
function sharedAbout(store: StoreHandle): ReturnType<typeof records> {
  return records(store, "shared").filter((r) => r.body["preference"] === RULE);
}

/** The window of a dream pass: every `events` shard up to where it ends now. */
function viewNow(): StoreReadView {
  const boundary = [];
  for (const partition of ["shared", "private"] as const) {
    const root = partitionDir(env!.storeRoot, partition);
    let shards: ReturnType<typeof listShards>;
    try {
      shards = listShards(root, { stream: "events" });
    } catch {
      continue;
    }
    for (const shard of shards) {
      boundary.push({
        partition,
        stream: "events",
        device: shard.device,
        shard: shard.rel,
        offset: readFileSync(shard.path).length,
        prefix_hash: "",
      });
    }
  }
  return {
    token: `view-${Math.random()}`,
    boundary,
    instant: new Date("2026-12-12T00:00:00.000Z"),
    effective: new Map(),
  };
}

/**
 * Device `b`'s private mark of the rule, written with a body long enough
 * to be stored as a blob, whose blob has not arrived on this machine: the
 * line is quarantined as pending, so the shard reads as whole and the
 * record is left out.
 */
function pendingPrivateMark(b: StoreHandle): void {
  appendRecords(b, [
    set("private", { visibility: "private", principle: `${PRINCIPLE} ${"x".repeat(20_000)}` }),
  ]);
  const root = partitionDir(env!.storeRoot, "private");
  renameSync(join(root, "blobs"), join(env!.parent, "blobs-aside"));
  const path = listShards(root, { stream: "events" }).find((s) => s.device === "dev-b")!.path;
  addQuarantine(env!.storeRoot, {
    partition: "private",
    shard: relative(root, path).split("\\").join("/"),
    offset: 0,
    sha256: lineSha256At(path, 0, root)!,
    kind: "blob-pending",
    reason: "test",
  });
}

// ----- A viewed read (a resumed dream window) ---------------------------------------

test("a viewed read is not whole while a body beyond its boundary has not arrived", () => {
  const { a, b } = open(["shared", "private"]);
  appendRecords(a, [set("shared", fields()), set("private", fields())]);
  const view = viewNow();
  // Beyond the window's boundary: another device's private mark, its body not here.
  pendingPrivateMark(b);
  const plain = readStoreEntities()!;
  expect(plain.skippedPending).toBe(true);
  expect(plain.preferences.get(RULE)!.readWhole).toBe(false);
  withStoreReadView(view, () => {
    const viewed = readStoreEntities()!;
    expect(viewed.skippedPending).toBe(true);
    expect(viewed.pendingBlobs).toHaveLength(1);
    expect(viewed.preferences.get(RULE)!.readWhole).toBe(false);
  });
});

test("a resumed dream window adds no state to shared for a mark whose body is beyond its boundary", () => {
  const { a, b } = open(["shared", "private"]);
  appendRecords(a, [set("shared", fields()), set("private", fields())]);
  const view = viewNow();
  pendingPrivateMark(b);
  withStoreReadView(view, () => {
    expect(added([retirement()])).toEqual([]);
  });
  // Outside the window the same read withholds it too.
  expect(added([retirement()])).toEqual([]);
});

test("a viewed read that missed a body is not kept for the next reader of the window", () => {
  const { a, b } = open(["shared", "private"]);
  appendRecords(a, [set("shared", fields()), set("private", fields())]);
  const view = viewNow();
  pendingPrivateMark(b);
  withStoreReadView(view, () => {
    const first = readStoreEntities()!;
    const second = readStoreEntities()!;
    expect(second).not.toBe(first);
    expect(second.preferences.get(RULE)!.readWhole).toBe(false);
  });
});

test("a viewed read with every body beyond its boundary here is whole and places the state", () => {
  const { a } = open(["shared", "private"]);
  appendRecords(a, [set("shared", fields()), set("private", fields())]);
  const view = viewNow();
  // Beyond the boundary: a state record with its body here.
  appendRecords(a, [set("private", { confirmed_at: "2026-11-03T09:00:00.000Z" })]);
  withStoreReadView(view, () => {
    expect(readStoreEntities()!.preferences.get(RULE)!.readWhole).toBe(true);
    expect(added([retirement()])).toHaveLength(1);
  });
});

// ----- The retirement loop's snapshot -------------------------------------------------

test("a partition that arrives after the loop's snapshot keeps the retirement and its state out of shared", () => {
  const { a } = open(["shared"]);
  appendRecords(a, [set("shared", fields())]);
  // The retirement loop's snapshot.
  const entry = checkedEntry();
  const before = sharedAbout(a).length;
  // A sync delivers `private`, where another device reserved the rule as private.
  initStore({ root: env!.storeRoot, partitions: ["private"] });
  const b = openStore({ root: env!.storeRoot, device: "dev-b" });
  appendRecords(b, [set("private", { visibility: "private" })]);
  moveToRetired(env!.vault, preferencePath(env!.vault, "ask"), "stale-no-evidence", {
    now: new Date(Date.now() + 5_000),
    authority: "agent",
    retired_by: "[[2026-12-13]]",
    storeEntry: entry,
  });
  // Nothing about the rule reached shared: neither the retirement nor its state.
  expect(sharedAbout(a).slice(before)).toEqual([]);
  expect(readStoreEntities()!.preferences.get(RULE)!.state.fields["status"]).toBe("retired");
});

test("a partition that arrives after the mark makes the snapshot unproven", () => {
  const { a } = open(["shared"]);
  appendRecords(a, [set("shared", fields())]);
  const mark = markNow();
  expect(preferenceTouchedSince(mark, RULE)).toBe(false);
  initStore({ root: env!.storeRoot, partitions: ["private"] });
  // No shard in it yet: the partition alone is what changed.
  expect(preferenceTouchedSince(mark, RULE)).toBeNull();
});

test("a record whose body has not arrived, appended after the mark, makes the snapshot unproven", () => {
  const { a, b } = open(["shared", "private"]);
  appendRecords(a, [set("shared", fields()), set("private", fields())]);
  // Device b's private shard exists at the mark, so its record is an append to it.
  appendRecords(b, [
    {
      partition: "private",
      stream: "events",
      kind: "preference-set",
      agent: "dream",
      body: { authority: "agent", preference: "pref-unrelated", fields: { topic: "tone" } },
    },
  ]);
  const mark = markNow();
  const root = partitionDir(env!.storeRoot, "private");
  const path = listShards(root, { stream: "events" }).find((s) => s.device === "dev-b")!.path;
  const offset = readFileSync(path).length;
  appendRecords(b, [
    set("private", { visibility: "private", principle: `${PRINCIPLE} ${"x".repeat(20_000)}` }),
  ]);
  renameSync(join(root, "blobs"), join(env!.parent, "blobs-aside"));
  addQuarantine(env!.storeRoot, {
    partition: "private",
    shard: relative(root, path).split("\\").join("/"),
    offset,
    sha256: lineSha256At(path, offset, root)!,
    kind: "blob-pending",
    reason: "test",
  });
  // Its body may name the rule: the check cannot tell, so it proves nothing.
  expect(preferenceTouchedSince(mark, RULE)).toBeNull();
});

test("a record about the rule appended after the mark makes the snapshot read afresh", () => {
  const { a, b } = open(["shared", "private"]);
  appendRecords(a, [set("shared", fields())]);
  // Device b's private shard exists at the mark, so its record is an append to it.
  appendRecords(b, [
    {
      partition: "private",
      stream: "events",
      kind: "preference-set",
      agent: "dream",
      body: { authority: "agent", preference: "pref-unrelated", fields: { topic: "tone" } },
    },
  ]);
  const checked = checkedEntry();
  expect(sharedRuleState(RULE, undefined, checked)).not.toBeNull();
  // Another device reserves the rule as private after the snapshot.
  appendRecords(b, [set("private", { visibility: "private" })]);
  expect(preferenceTouchedSince(checked.mark, RULE)).toBe(true);
  expect(sharedRuleState(RULE, undefined, checked)).toBeNull();
  expect(withRuleState(RULE, [retirement()], undefined, checked)).toEqual([retirement()]);
});

test("a snapshot of another store decides nothing for the configured one: it is read afresh", () => {
  const { a } = open(["shared", "private"]);
  appendRecords(a, [set("shared", fields())]);
  const checked = checkedEntry();
  // A second store, untouched since its mark: the mark proves nothing
  // about the configured store, whatever it says about its own.
  const otherRoot = join(env!.parent, "other-store");
  initStore({ root: otherRoot });
  const elsewhere = {
    mark: markEvents(inspectStore(otherRoot)!),
    // The entry says its read was not whole; the configured store reads whole.
    entry: { ...checked.entry, readWhole: false },
  };
  expect(sharedRuleState(RULE, undefined, elsewhere)).not.toBeNull();
  expect(sharedRuleState(RULE, undefined, { ...elsewhere, mark: checked.mark })).toBeNull();
});

test("a plain read made after a partition arrived places nothing for a rule it reserves", () => {
  const { a } = open(["shared"]);
  appendRecords(a, [set("shared", fields())]);
  expect(added([retirement()])).toHaveLength(1);
  initStore({ root: env!.storeRoot, partitions: ["private"] });
  const b = openStore({ root: env!.storeRoot, device: "dev-b" });
  appendRecords(b, [set("private", { visibility: "private" })]);
  expect(added([retirement()])).toEqual([]);
});

// ----- The repair runner --------------------------------------------------------------

test("the repair writes no copy when a mark about the rule arrives between its read and its write", () => {
  const { a, b } = open(["shared", "private"]);
  appendRecords(a, [
    set("shared", fields()),
    set("private", fields()),
    set("private", { status: "retired", retired_at: "2026-12-01T10:00:00.000Z" }),
  ]);
  let arrived = false;
  const rule = {
    ...ruleStatesFollowRulesRule,
    plan(...args: Parameters<typeof ruleStatesFollowRulesRule.plan>) {
      const plan = ruleStatesFollowRulesRule.plan(...args);
      if (!arrived) {
        // A sync delivers another device's private mark after the read.
        arrived = true;
        appendRecords(b, [set("private", { visibility: "private" })]);
      }
      return plan;
    },
  };
  const copies = () => sharedAbout(a).filter((r) => r.body["authority"] === "product");
  const first = runRepairs({ store: a, rules: [rule], budgetMs: 60_000 }).results[0]!;
  expect(first.status).toBe("incomplete-read");
  expect(copies()).toEqual([]);
  // The next pass reads the mark and keeps the rule out of shared.
  const second = runRepairs({ store: a, rules: REPAIR_RULES, budgetMs: 60_000 }).results.find(
    (r) => r.rule === RULE_STATES_FOLLOW_RULES_RULE,
  )!;
  expect(second.status).not.toBe("failed");
  expect(copies()).toEqual([]);
});

test("the repair writes its copy when nothing about the rule arrives between its read and its write", () => {
  const { a } = open(["shared", "private"]);
  appendRecords(a, [
    set("shared", fields()),
    set("private", fields()),
    set("private", { status: "retired", retired_at: "2026-12-01T10:00:00.000Z" }),
  ]);
  const result = runRepairs({ store: a, rules: REPAIR_RULES, budgetMs: 60_000 }).results.find(
    (r) => r.rule === RULE_STATES_FOLLOW_RULES_RULE,
  )!;
  expect(result.status).toBe("repaired");
  expect(sharedAbout(a).filter((r) => r.body["authority"] === "product")).toHaveLength(1);
});

// ----- Every caller of the shared-state step --------------------------------------------

/**
 * Each caller that writes a rule (`preferenceStoreRecords` callers, the
 * page writes, the lifecycle patch, the retirement, a removal) on a rule
 * the pages show with private history. `run` performs its write;
 * `placed` says whether a state for `shared` was produced.
 */
const CALLERS: ReadonlyArray<{
  readonly name: string;
  readonly run: () => boolean;
}> = [
  {
    // `writePreference` and the diagnostics repair of `evidenced_by` build their records here.
    name: "a preference write's records",
    run: () =>
      (preferenceStoreRecords(RULE, fields({ status: "retired" }), "agent", true) ?? []).some(
        (r) => r.located !== undefined,
      ),
  },
  {
    name: "a removal's tombstone (forgetting a page by its source)",
    run: () =>
      withRuleState(RULE, [
        {
          stream: "events",
          kind: "preference-remove",
          private: true,
          body: { authority: "agent", preference: RULE },
        },
      ]).some((r) => r.located !== undefined),
  },
  {
    name: "a lifecycle patch",
    run: () => {
      const target: MemoryTarget = {
        kind: "preference",
        rel: "Brain/preferences/pref-ask.md",
        abs: join(env!.vault, "Brain/preferences/pref-ask.md"),
        id: RULE,
        inStore: true,
        meta: {},
        body: "",
        storeId: RULE,
      };
      return memoryPatchRecords(
        env!.vault,
        target,
        { _status: "retired", retired_at: "2026-12-10T09:00:00.000Z" },
        "agent",
      ).some((r) => r.located !== undefined);
    },
  },
  {
    name: "a page rewrite",
    run: () => {
      const before = sharedStateCount();
      const page = storePreferencePages(env!.vault).find((p) => p.slug === "ask")!;
      rewriteStorePreference(env!.vault, page, {
        ...page.meta,
        _status: "retired",
        retired_at: "2026-12-10T09:00:00.000Z",
      });
      return sharedStateCount() > before;
    },
  },
  {
    name: "a routed page write",
    run: () => {
      const before = sharedStateCount();
      const page = storePreferencePages(env!.vault).find((p) => p.slug === "ask")!;
      routePreferencePage({
        vault: env!.vault,
        slug: "ask",
        frontmatter: { ...page.meta, _status: "retired", retired_at: "2026-12-10T09:00:00.000Z" },
        legacy: () => undefined,
      });
      return sharedStateCount() > before;
    },
  },
  {
    name: "a retirement",
    run: () => {
      const before = sharedStateCount();
      moveToRetired(env!.vault, preferencePath(env!.vault, "ask"), "stale-no-evidence", {
        now: new Date(Date.now() + 5_000),
        authority: "agent",
        retired_by: "[[2026-12-13]]",
      });
      return sharedStateCount() > before;
    },
  },
];

let storeA: StoreHandle | null = null;
const sharedStateCount = () =>
  sharedAbout(storeA!).filter((r) => r.body["state_only"] === true).length;

for (const caller of CALLERS) {
  test(`${caller.name} adds no state to shared while a private body has not arrived`, () => {
    const { a, b } = open(["shared", "private"]);
    storeA = a;
    appendRecords(a, [set("shared", fields()), set("private", fields())]);
    pendingPrivateMark(b);
    expect(caller.run()).toBe(false);
  });

  test(`${caller.name} adds the state to shared from a whole and current read`, () => {
    const { a } = open(["shared", "private"]);
    storeA = a;
    appendRecords(a, [set("shared", fields()), set("private", fields())]);
    expect(caller.run()).toBe(true);
  });
}

// ----- One gate ------------------------------------------------------------------------

/** Every TypeScript source file of the product, by path from the repository root. */
function productSources(): Array<{ readonly path: string; readonly text: string }> {
  const root = join(import.meta.dir, "../../..");
  return (readdirSync(join(root, "src"), { recursive: true }) as string[])
    .filter((rel) => rel.endsWith(".ts"))
    .map((rel) => {
      const path = `src/${rel.split("\\").join("/")}`;
      // The code alone: comment lines name these shapes too.
      const text = readFileSync(join(root, path), "utf8")
        .split("\n")
        .filter((line) => !/^\s*(?:\*|\/\/|\/\*)/u.test(line))
        .join("\n");
      return { path, text };
    });
}

test("a rule's state for shared is built in one module, from one read of the store", () => {
  const sources = productSources();
  const building = sources
    .filter((s) => /\[STATE_ONLY_FIELD\]:\s*true|\bstate_only:\s*true/u.test(s.text))
    .map((s) => s.path);
  expect(building).toEqual(["src/core/rules/rule-state-place.ts"]);
  const place = sources.find((s) => s.path === "src/core/rules/rule-state-place.ts")!.text;
  // Its builder is not exported: the only way to it is `withRuleState`,
  // through `sharedRuleState` and `decidingEntry`.
  expect(place).not.toMatch(/export function ruleStateRecords/u);
  // The one read of the store the decision is made from, in `currentEntry`.
  expect(place.match(/readStoreEntities\(/gu)).toHaveLength(1);
  expect(place.match(/preferenceTouchedSince\(/gu)).toHaveLength(1);
});
