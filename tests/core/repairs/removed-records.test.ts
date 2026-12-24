/**
 * A removed record is not repaired: a rule removed by its tombstone
 * (`preference-remove`) is not classified, offered to agents, held back or
 * counted as a strike, and a lane entry removed by its tombstone
 * (`lane-entry-remove`) is not quarantined.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { holdBackMisfiled, listUnclassified } from "../../../src/core/rules/rule-classify.ts";
import { readRuleSubjects } from "../../../src/core/rules/rule-subject-store.ts";
import { REPAIR_RULES } from "../../../src/core/repairs/registry.ts";
import { runRepairs } from "../../../src/core/repairs/runner.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { fixture as leakFixture } from "./fixtures/leaked-test-samples.ts";
import { append, repairsOn } from "./helpers.ts";

let ts: TestStore;
let store: StoreHandle;
let restore: () => void;

beforeEach(() => {
  ts = makeTestStore("o2b-repair-removed-");
  store = openStore({ root: ts.root, device: "test-device" });
  restore = repairsOn();
});

afterEach(() => {
  restore();
  ts.cleanup();
});

const byId = (id: string) => REPAIR_RULES.find((r) => r.id === id)!;

function targetsOf(id: string): string[] {
  const report = runRepairs({ store, rules: [byId(id)], dryRun: true });
  return [...(report.results[0]?.targets ?? [])].toSorted();
}

describe("a removed rule", () => {
  test("is not classified, listed, held back or counted", () => {
    append(store, [
      {
        partition: "shared",
        stream: "pulse",
        kind: "pulse-project",
        body: { name: "Atlas", key: "atlas" },
      },
      {
        partition: "shared",
        stream: "events",
        kind: "preference-set",
        body: {
          authority: "agent",
          preference: "pref-gone",
          fields: { principle: "In Atlas, run the release script first.", status: "confirmed" },
        },
      },
      {
        partition: "shared",
        stream: "events",
        kind: "preference-set",
        body: {
          authority: "agent",
          preference: "pref-gone-person",
          fields: { principle: "Write plainly about Atlas.", status: "confirmed" },
        },
      },
      {
        partition: "shared",
        stream: "events",
        kind: "rule-subject",
        agent: "agent-x",
        body: {
          authority: "agent",
          preference: "pref-gone-person",
          about: "person",
          facet: "tone",
        },
      },
    ]);
    append(store, [
      {
        partition: "shared",
        stream: "events",
        kind: "preference-remove",
        body: { authority: "human", preference: "pref-gone" },
      },
      {
        partition: "shared",
        stream: "events",
        kind: "preference-remove",
        body: { authority: "human", preference: "pref-gone-person" },
      },
    ]);
    expect(targetsOf("rules-without-subject")).toEqual([]);
    const read = readRuleSubjects()!;
    expect(listUnclassified(read).total).toBe(0);
    expect(holdBackMisfiled({ now: new Date() })).toEqual([]);
    expect(readRuleSubjects()!.strikes).toHaveLength(0);
  });
});

describe("a removed lane entry", () => {
  test("is not quarantined", () => {
    const targets = leakFixture.seed(store);
    const lane = targets.find((t) => t.startsWith("lane:decisions/"))!;
    const [laneName, entry] = lane.slice("lane:".length).split("/") as [string, string];
    append(store, [
      {
        partition: "shared",
        stream: "events",
        kind: "lane-entry-remove",
        body: { authority: "human", lane: laneName, entry },
      },
    ]);
    expect(targetsOf("leaked-test-samples")).not.toContain(lane);
    expect(targetsOf("leaked-test-samples").length).toBe(targets.length - 1);
  });
});
