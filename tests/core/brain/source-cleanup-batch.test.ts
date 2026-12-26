/**
 * On a machine that keeps its pages in the brain store a forget is one write:
 * the signals and the pages of the other folders go in one append, the rules
 * whose signals went in a second one, each with the records of `shared`
 * before those of `private`. What is removed and reported is what removing
 * the same pages one by one removes and reports.
 */
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { join } from "node:path";
import * as fc from "fast-check";

import { listContinuityRecords } from "../../../src/core/audit/continuity/store.ts";
import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/index.ts";
import { oneRecoveryPointGate } from "../../../src/core/snapshots/snapshot-gate.ts";
import {
  deleteBySource,
  removeDerivedPage,
  type SourceCleanupPlan,
} from "../../../src/core/sources/source-cleanup.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import * as appender from "../../../src/core/store/appender.ts";
import { lanePageExists, writeLanePage } from "../../../src/core/store/lane-pages.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { checkProperty } from "../../helpers/check-property.ts";
import { SOURCE_CLEANUP_EFFECTS } from "../../helpers/destructive-effects.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { makeLaneEnv, type LaneEnv } from "../lanes/fixtures/lane-env.ts";

const { storeMemoryPageAt, writePreference, writeSignal } = await openRules().groups(
  "pages",
  "preferences",
  "signals",
);

const NOW = new Date("2026-06-13T12:00:00Z");
const TIMEOUT_MS = 120_000;
const REMOVALS = new Set(["signal-removed", "lane-entry-remove", "preference-remove"]);
const PRIVATE_PART = "<private>Une adresse.</private>";

let lane: LaneEnv;
let vault: string;
let made = 0;
beforeAll(() => {
  lane = makeLaneEnv("store", "o2b-forget-batch-");
  vault = lane.vault;
});
afterAll(() => lane.cleanup());

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

/** Where the records of a page lie: in one partition, or in both. */
const PLACES = ["shared", "private", "both"] as const;
type Place = (typeof PLACES)[number];

const handle = () => openStore({ root: lane.env.storeRoot, device: "dev-a" });

function signalOf(sources: ReadonlyArray<string>, place: Place): string {
  const slug = `s${(made += 1)}`;
  const { id } = writeSignal(
    vault,
    {
      topic: slug,
      signal: "positive",
      agent: "tester",
      principle: `Garder le titre ${slug}.`,
      created_at: "2026-06-12T00:00:00Z",
      date: "2026-06-12",
      slug,
      source: sources.map((source) => `[[${source}]]`),
      ...(place === "private" ? { raw: PRIVATE_PART } : {}),
    },
    { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
  );
  if (place === "both") {
    appender.appendRecord(handle(), {
      partition: "private",
      stream: "events",
      kind: "signal-state",
      agent: "tester",
      body: { authority: "agent", signal: id, fields: { note: "Une note." } },
    });
  }
  return id;
}

function ruleOn(signals: ReadonlyArray<string>, place: Place): string {
  const slug = `r${(made += 1)}`;
  writePreference(
    vault,
    {
      slug,
      topic: slug,
      principle: `Garder le titre ${slug}.${place === "private" ? ` ${PRIVATE_PART}` : ""}`,
      created_at: "2026-06-12T00:00:00Z",
      unconfirmed_until: "2026-06-19T00:00:00Z",
      status: "confirmed",
      evidenced_by: signals.map((id) => `[[${id}]]`),
    },
    { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), configPath: defaultConfigPath() },
  );
  if (place === "both") {
    appender.appendRecord(handle(), {
      partition: "private",
      stream: "events",
      kind: "preference-set",
      agent: "tester",
      body: { authority: "agent", preference: `pref-${slug}`, fields: { note: "Une note." } },
    });
  }
  return `Brain/preferences/pref-${slug}.md`;
}

function entityOf(sources: ReadonlyArray<string>, place: Place): string {
  const rel = `Brain/entities/concept/e${(made += 1)}.md`;
  const links = sources.map((source) => `[[${source}]]`);
  const text = place === "private" ? PRIVATE_PART : "Un nom.";
  writeLanePage(vault, join(vault, rel), { kind: "brain-entity", source: links }, text);
  return rel;
}

const inboxPage = (id: string): string => `Brain/inbox/${id}.md`;
const held = (rel: string): boolean =>
  storeMemoryPageAt(vault, rel) !== null || lanePageExists(vault, join(vault, rel));

interface Removal {
  readonly partition: "shared" | "private";
  readonly record: StoreRecord;
}

/** Every removal record of the store, with its partition. */
function removals(): Removal[] {
  return (["shared", "private"] as const).flatMap((partition) =>
    readPartition(join(lane.env.storeRoot, partition))
      .flatMap((shard) => shard.all)
      .filter((record) => REMOVALS.has(record.kind))
      .map((record) => ({ partition, record })),
  );
}

const snapshotGate = oneRecoveryPointGate(() => ({ configPath: defaultConfigPath() }));

/** Forget `source`, with `before` run between the trace and the removal. */
function forget(source: string, before: () => void = () => {}): SourceCleanupPlan {
  return deleteBySource(
    vault,
    source,
    {
      ...SOURCE_CLEANUP_EFFECTS,
      snapshotGate: (at, reason, op, opts) =>
        snapshotGate(
          at,
          reason,
          (snapshot) => {
            before();
            return op(snapshot);
          },
          opts,
        ),
    },
    { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), confirm: true, now: NOW },
  );
}

/**
 * The partitions of the removal records of every append made from now on. The
 * append of number `at` fails before it writes, or after its first partition.
 */
function watchAppends(fault?: { readonly at: number; readonly before: boolean }): string[][] {
  const calls: string[][] = [];
  const original = appender.appendRecords;
  const full = (): never => {
    throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
  };
  const spy = spyOn(appender, "appendRecords").mockImplementation((store, inputs, options) => {
    const removing = inputs.filter((input) => REMOVALS.has(input.kind));
    if (removing.length === 0) return original(store, inputs, options);
    calls.push(removing.map((input) => input.partition));
    if (fault?.at !== calls.length) return original(store, inputs, options);
    return fault.before ? full() : original(store, inputs, { ...options, afterShard: full });
  });
  restore = () => spy.mockRestore();
  return calls;
}

/** The list with each run of one value given once. */
const runsOf = (values: ReadonlyArray<string>): string[] =>
  values.filter((value, at) => value !== values[at - 1]);

describe("the number of appends", () => {
  test.each([1, 2, 200])(
    "is two at most for each partition, for %d entries",
    (count) => {
      const source = `Articles ${(made += 1)}/a.md`;
      const pages: string[] = [];
      while (pages.length < count) {
        const place = PLACES[pages.length % PLACES.length]!;
        const id = signalOf([source], place);
        pages.push(inboxPage(id));
        if (pages.length < count && pages.length % 2 === 1) pages.push(ruleOn([id], place));
        if (pages.length < count && pages.length > 2) pages.push(entityOf([source], place));
      }
      const calls = watchAppends();
      const plan = forget(source);
      expect(plan.failed).toEqual([]);
      expect(plan.deleted.toSorted()).toEqual(pages.toSorted());
      expect(plan.deleted).toEqual(plan.derived.map((entry) => entry.path));
      expect(pages.filter(held)).toEqual([]);
      expect(calls).toHaveLength(count === 1 ? 1 : 2);
      // Each partition once in an append, `shared` before `private`.
      for (const call of calls) {
        expect([["shared"], ["private"], ["shared", "private"]]).toContainEqual(runsOf(call));
      }
      const audit = listContinuityRecords(vault).find(({ id }) => id === plan.auditRecordId);
      expect(String(audit!.payload["reason"])).toContain(`removed ${count} derived/original entr`);
    },
    TIMEOUT_MS,
  );
});

describe("an append that fails", () => {
  test("after its first partition leaves the private pages and the rules on them", () => {
    const source = `Articles ${(made += 1)}/a.md`;
    const [open, closed, both] = PLACES.map((place) => signalOf([source], place)) as [
      string,
      string,
      string,
    ];
    const [onOpen, onClosed, onAll] = [
      ruleOn([open], "shared"),
      ruleOn([closed], "shared"),
      ruleOn([open, both], "shared"),
    ];
    const entity = entityOf([source], "private");
    watchAppends({ at: 1, before: false });
    const plan = forget(source);
    expect(plan.deleted).toEqual([inboxPage(open), onOpen]);
    expect(plan.failed.map((entry) => entry.path).toSorted()).toEqual(
      [entity, inboxPage(closed), inboxPage(both), onClosed, onAll].toSorted(),
    );
    const said = new Map(plan.failed.map((entry) => [entry.path, entry.message]));
    expect(said.get(inboxPage(closed))).toContain("ENOSPC");
    expect(said.get(onClosed)).toBe(`it rests on ${inboxPage(closed)}, which was not removed`);
    expect([entity, inboxPage(closed), onClosed, onAll].every(held)).toBe(true);
    restore?.();
    const rest = forget(source);
    expect(rest.failed).toEqual([]);
    expect([entity, inboxPage(closed), inboxPage(both), onClosed].filter(held)).toEqual([]);
  });

  test("before it wrote removes nothing and says so of every page", () => {
    const source = `Articles ${(made += 1)}/a.md`;
    const id = signalOf([source], "both");
    const pages = [entityOf([source], "shared"), inboxPage(id), ruleOn([id], "both")];
    const calls = watchAppends({ at: 1, before: true });
    const plan = forget(source);
    expect(plan.deleted).toEqual([]);
    expect(plan.failed.map((entry) => entry.path)).toEqual(pages);
    expect(calls).toHaveLength(1);
    expect(pages.every(held)).toBe(true);
    expect(plan.auditRecordId).toBeNull();
  });

  test("in the second step leaves the rules, and the signals are gone", () => {
    const source = `Articles ${(made += 1)}/a.md`;
    const id = signalOf([source], "shared");
    const rule = ruleOn([id], "shared");
    watchAppends({ at: 2, before: true });
    const plan = forget(source);
    expect(plan.deleted).toEqual([inboxPage(id)]);
    expect(plan.failed.map((entry) => entry.path)).toEqual([rule]);
    expect(held(rule)).toBe(true);
  });
});

describe("what changes between the trace and the write", () => {
  test("an entry another process removed is neither removed nor failed", () => {
    const source = `Articles ${(made += 1)}/a.md`;
    const id = signalOf([source], "shared");
    const [entity, gone] = [entityOf([source], "shared"), entityOf([source], "shared")];
    const plan = forget(source, () => {
      removeDerivedPage(vault, inboxPage(id), snapshotGate);
      removeDerivedPage(vault, gone, snapshotGate);
    });
    expect([plan.deleted, plan.failed]).toEqual([[entity], []]);
  });

  test("an entry that is written again while the rules go is reported at the end", () => {
    const source = `Articles ${(made += 1)}/a.md`;
    const [entity, id] = [entityOf([source], "shared"), signalOf([source], "shared")];
    const rule = ruleOn([id], "shared");
    const original = appender.appendRecords;
    const spy = spyOn(appender, "appendRecords").mockImplementation((store, inputs, options) => {
      const done = original(store, inputs, options);
      if (inputs[0]!.kind === "preference-remove") {
        writeLanePage(vault, join(vault, entity), { kind: "brain-entity" }, "Encore un nom.");
      }
      return done;
    });
    restore = () => spy.mockRestore();
    const plan = forget(source);
    expect(plan.deleted).toEqual([inboxPage(id), rule]);
    expect(plan.failed.map((entry) => entry.path)).toEqual([entity]);
  });
});

/** The pages of one source: signals, rules on some of them, entities; some cite a second source. */
interface Drawn {
  readonly signals: ReadonlyArray<{ readonly place: Place; readonly shared: boolean }>;
  readonly rules: ReadonlyArray<{ readonly place: Place; readonly on: ReadonlyArray<number> }>;
  readonly entities: ReadonlyArray<{ readonly place: Place; readonly shared: boolean }>;
}
const drawnPlace = fc.constantFrom(...PLACES);
const sometimes = fc.nat({ max: 3 }).map((n) => n === 0);
const page = fc.record({ place: drawnPlace, shared: sometimes });
const drawn = fc.record<Drawn>({
  signals: fc.array(page, { minLength: 1, maxLength: 4 }),
  rules: fc.array(
    fc.record({
      place: drawnPlace,
      on: fc.uniqueArray(fc.nat({ max: 3 }), { minLength: 1, maxLength: 2 }),
    }),
    { maxLength: 3 },
  ),
  entities: fc.array(page, { maxLength: 3 }),
});

/** Write the drawn pages for a source of their own; answers the source and their paths in order. */
function write({ signals, rules, entities }: Drawn): {
  readonly source: string;
  readonly pages: ReadonlyArray<string>;
} {
  const source = `Articles ${(made += 1)}/a.md`;
  const cited = (shared: boolean) => (shared ? [source, "Articles/autre.md"] : [source]);
  const ids = signals.map((s) => signalOf(cited(s.shared), s.place));
  const folded = rules.map((r) =>
    ruleOn([...new Set(r.on.map((n) => ids[n % ids.length]!))], r.place),
  );
  const named = entities.map((e) => entityOf(cited(e.shared), e.place));
  return { source, pages: [...ids.map(inboxPage), ...folded, ...named] };
}

const removalIds = (): Set<string> => new Set(removals().map(({ record }) => record.id));

/** Every removal record since `before`: its kind, its place, the number of its page, its authority. */
function writtenSince(before: ReadonlySet<string>, pages: ReadonlyArray<string>): string[] {
  return removals()
    .filter(({ record }) => !before.has(record.id))
    .map(({ partition, record: { kind, body } }) => {
      const id = String(body["signal"] ?? body["preference"] ?? body["entry"]);
      const stem = id.split("/").at(-1)!.replace(/\.md$/u, "");
      const at = pages.findIndex((rel) => rel.endsWith(`/${stem}.md`));
      return `${kind} ${partition} ${at} ${String(body["authority"])}`;
    })
    .toSorted();
}

interface Seen {
  privateRules: number;
  keptRules: number;
  bothPlaces: number;
}
const nothingSeen = (): Seen => ({ privateRules: 0, keptRules: 0, bothPlaces: 0 });

/** The law: the batch writes, removes and reports what the single removals of a twin do. */
function law(batch: (source: string) => SourceCleanupPlan, seen: Seen) {
  return fc.property(drawn, (one) => {
    const [together, apart] = [write(one), write(one)];
    const numbers = (of: ReadonlyArray<string>, rels: ReadonlyArray<string>) =>
      rels.map((rel) => of.indexOf(rel)).toSorted((a, b) => a - b);

    const start = removalIds();
    const plan = batch(together.source);
    const inOne = writtenSince(start, together.pages);

    const middle = removalIds();
    const twin = deleteBySource(vault, apart.source, SOURCE_CLEANUP_EFFECTS, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      now: NOW,
    });
    const removed = twin.derived
      .map((entry) => entry.path)
      .filter((path) => removeDerivedPage(vault, path, snapshotGate));
    const oneByOne = writtenSince(middle, apart.pages);

    if (oneByOne.some((line) => line.startsWith("preference-remove private"))) {
      seen.privateRules += 1;
    }
    if (twin.mentions.some((entry) => entry.kind === "preference")) seen.keptRules += 1;
    if (one.signals.some((s) => s.place === "both" && !s.shared)) seen.bothPlaces += 1;

    expect(oneByOne.every((line) => !line.includes(" -1 "))).toBe(true);
    expect(inOne).toEqual(oneByOne);
    expect(plan.failed).toEqual([]);
    expect(numbers(together.pages, plan.deleted)).toEqual(numbers(apart.pages, removed));
    expect(together.pages.map(held)).toEqual(apart.pages.map(held));
  });
}

const RUNS = { seed: 20261225, numRuns: 25 };

describe("the batch and the single removals", () => {
  test(
    "write, remove and report the same",
    async () => {
      const seen = nothingSeen();
      const run = await checkProperty(law(forget, seen), RUNS);
      expect(run.errorInstance ?? null).toBeNull();
      expect(run.failed).toBe(false);
      expect(Object.values(seen).every((count) => count >= 5)).toBe(true);
    },
    TIMEOUT_MS,
  );

  test(
    "differ when one partition is left out",
    async () => {
      const original = appender.appendRecords;
      const withoutShared = (source: string): SourceCleanupPlan => {
        const spy = spyOn(appender, "appendRecords").mockImplementation((store, inputs, options) =>
          original(
            store,
            inputs.filter((input) => !(input.partition === "shared" && REMOVALS.has(input.kind))),
            options,
          ),
        );
        try {
          return forget(source);
        } finally {
          spy.mockRestore();
        }
      };
      const run = await checkProperty(law(withoutShared, nothingSeen()), {
        ...RUNS,
        endOnFailure: true,
      });
      expect(run.failed).toBe(true);
    },
    TIMEOUT_MS,
  );
});
