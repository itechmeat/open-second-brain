/**
 * The mechanism of the content repairs, apart from any one rule: the
 * registry's declarations, the runner's contract (no tombstone, declared
 * writes only, one failing rule never stalls another, back-off, `after`),
 * the kill switch, the start check and the worker, the fingerprint, the
 * store requirements and device releases, and a retired setting that
 * folds without an error.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { foldSettings, settingValue } from "../../../src/core/store/fold-settings.ts";
import { compareVersions } from "../../../src/core/text/index.ts";
import {
  idle,
  currentFingerprint,
  readFingerprint,
  RECHECK_MS,
} from "../../../src/core/repairs/fingerprint.ts";
import { parseRepairsOff, REPAIRS_OFF_ENV } from "../../../src/core/repairs/kill-switch.ts";
import { backoffMs, readBackoffs, readJournal } from "../../../src/core/repairs/local-state.ts";
import { REPAIR_RULES } from "../../../src/core/repairs/registry.ts";
import {
  DEVICE_RELEASE_KIND,
  REPAIR_AGENT,
  STORE_REQUIREMENT_KIND,
} from "../../../src/core/repairs/records.ts";
import { PRODUCT_AUTHORITY } from "../../../src/core/store/repair-records.ts";
import {
  assertKindsAllowed,
  StoreRequirementError,
} from "../../../src/core/store/requirement-gate.ts";
import {
  blockedKinds,
  foldRequirements,
  refreshRequirementsFile,
  requirementBody,
} from "../../../src/core/repairs/requirements.ts";
import { runRepairs, RepairContractError } from "../../../src/core/repairs/runner.ts";
import {
  repairsAtStart,
  runRepairWorker,
  type StartOptions,
} from "../../../src/core/repairs/start.ts";
import { DetachedLauncherMissingError } from "../../../src/core/store-migration/detached-launcher.ts";
import {
  REPAIR_COSTS,
  REPAIR_KINDS,
  REPAIR_SCOPES,
  type RepairRule,
} from "../../../src/core/repairs/types.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../../../src/core/version.ts";
import { appendRecords } from "../../../src/core/store/appender.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { fixture as leakFixture } from "./fixtures/leaked-test-samples.ts";
import { append, records, repairLauncher, repairsOn } from "./helpers.ts";

describe("the registry", () => {
  test("every rule declares every field, with an immutable unique id", () => {
    const ids = REPAIR_RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of REPAIR_RULES) {
      expect(r.id).toMatch(/^[a-z][a-z0-9-]{1,63}$/);
      expect(compareVersions(r.since, "2.6.2")).toBeGreaterThan(0);
      expect(REPAIR_SCOPES).toContain(r.scope);
      expect(REPAIR_KINDS).toContain(r.kind);
      expect(REPAIR_COSTS).toContain(r.cost);
      expect(Array.isArray(r.writes.kinds)).toBe(true);
      expect(Array.isArray(r.writes.local)).toBe(true);
      expect(r.writes.kinds.length + r.writes.local.length).toBeGreaterThan(0);
      for (const a of r.after) expect(ids).toContain(a);
      expect(Array.isArray(r.reads)).toBe(true);
      expect(r.olderReaders.length).toBeGreaterThan(20);
      expect(r.summary.length).toBeGreaterThan(10);
      expect(typeof r.detect).toBe("function");
      expect(typeof r.plan).toBe("function");
      // A device-local rule reads no stream; a store rule reads at least one.
      expect(r.scope === "device-local" ? r.reads.length === 0 : r.reads.length > 0).toBe(true);
      // Only instant rules run inside a start, and they are device-local.
      if (r.cost === "instant") expect(r.scope).toBe("device-local");
    }
  });
});

let ts: TestStore;
let store: StoreHandle;
let restore: () => void;

beforeEach(() => {
  ts = makeTestStore("o2b-repair-mech-");
  store = openStore({ root: ts.root, device: "test-device" });
  restore = repairsOn();
});

afterEach(() => {
  restore();
  ts.cleanup();
});

function rule(overrides: Partial<RepairRule>): RepairRule {
  return {
    id: "test-rule",
    since: "2.6.3",
    scope: "shared-store",
    kind: "mechanical-safe",
    cost: "background",
    writes: { kinds: ["content-quarantine"], local: [] },
    after: [],
    reads: [{ stream: "events", kinds: ["preference-set"] }],
    olderReaders: "a kind an older release does not know",
    summary: "a rule of the tests",
    detect: () => [{ target: "record:X", partition: "shared", detail: {} }],
    plan: (v) => ({
      records: v.map((x) => ({
        target: x.target,
        partition: "shared" as const,
        stream: "events" as const,
        kind: "content-quarantine",
        body: { authority: PRODUCT_AUTHORITY, target: x.target, quarantined: true, reason: "t" },
      })),
      moves: [],
      work: [],
    }),
    ...overrides,
  };
}

describe("the runner", () => {
  test("a plan with a tombstone or an undeclared kind fails its rule only, with a back-off", () => {
    const tombstone = rule({
      id: "bad-tombstone",
      plan: () => ({
        records: [
          {
            target: "pref:x",
            partition: "shared",
            stream: "events",
            kind: "preference-remove",
            body: { preference: "x" },
          },
        ],
        moves: [],
        work: [],
      }),
    });
    const good = rule({ id: "good-rule" });
    const waiting = rule({ id: "after-bad", after: ["bad-tombstone"] });
    const report = runRepairs({ store, rules: [tombstone, good, waiting] });
    const by = new Map(report.results.map((r) => [r.rule, r]));
    expect(by.get("bad-tombstone")?.status).toBe("failed");
    expect(by.get("bad-tombstone")?.error).toContain("tombstone");
    expect(by.get("good-rule")?.status).toBe("repaired");
    expect(by.get("after-bad")?.status).toBe("waiting");
    expect(report.pending).toBe(true);
    expect(records(store, "shared").some((r) => r.kind === "preference-remove")).toBe(false);
    const backoff = readBackoffs(store.deviceStateDir).get("bad-tombstone");
    expect(backoff?.failures).toBe(1);
    // In back-off, the next pass skips it.
    const again = runRepairs({ store, rules: [tombstone] });
    expect(again.results[0]?.status).toBe("backoff");
    expect(readJournal(store.deviceStateDir).some((l) => l.rule === "good-rule")).toBe(true);
    expect(RepairContractError).toBeDefined();
  });

  test("the back-off is one hour doubling to twenty-four", () => {
    expect(backoffMs(1)).toBe(3_600_000);
    expect(backoffMs(2)).toBe(7_200_000);
    expect(backoffMs(5)).toBe(16 * 3_600_000);
    expect(backoffMs(6)).toBe(24 * 3_600_000);
    expect(backoffMs(9)).toBe(24 * 3_600_000);
  });

  test("the kill switch turns one rule off, or all, by the environment or the store setting", () => {
    expect(parseRepairsOff("all").all).toBe(true);
    expect([...parseRepairsOff("a-rule, b-rule").rules]).toEqual(["a-rule", "b-rule"]);
    process.env[REPAIRS_OFF_ENV] = "good-rule";
    const one = runRepairs({ store, rules: [rule({ id: "good-rule" })] });
    expect(one.results[0]?.status).toBe("off");
    delete process.env[REPAIRS_OFF_ENV];
    append(store, [
      {
        partition: "shared",
        stream: "settings",
        kind: "setting-set",
        body: { authority: "human", key: "repairs.off", value: "all" },
      },
    ]);
    const all = runRepairs({ store, rules: [rule({ id: "good-rule" })] });
    expect(all.results[0]?.status).toBe("off");
    expect(records(store, "shared").filter((r) => r.kind === "content-quarantine")).toHaveLength(0);
  });
});

describe("the start check and the worker", () => {
  test("a start without its host launcher refuses by name before any read or effect", () => {
    expect(() => repairsAtStart({} as StartOptions)).toThrow(DetachedLauncherMissingError);
  });

  test("a start with every repair off by the environment runs no rule and starts no worker", () => {
    process.env[REPAIRS_OFF_ENV] = "all";
    let spawned = false;
    mkdirSync(store.deviceStateDir, { recursive: true });
    writeFileSync(join(store.deviceStateDir, "decide-asked.json"), "{}\n");
    expect(repairsAtStart({ launcher: repairLauncher(() => (spawned = true)) })).toBe("all-off");
    expect(spawned).toBe(false);
    // The instant rule did not run, nothing was journalled or fingerprinted;
    // only the store requirements' file is kept (a gate, not a repair).
    expect(existsSync(join(store.deviceStateDir, "decide-asked.json"))).toBe(true);
    expect(existsSync(join(store.deviceStateDir, "repairs", "journal.jsonl"))).toBe(false);
    expect(existsSync(join(store.deviceStateDir, "repairs", "fingerprint.json"))).toBe(false);
  });

  test("a changed store starts the worker; after its pass the next start is idle", () => {
    leakFixture.seed(store);
    writeFileSync(join(store.deviceStateDir, "decide-asked.json"), "{}\n");
    const spawns: string[][] = [];
    expect(repairsAtStart({ launcher: repairLauncher((argv) => spawns.push([...argv])) })).toBe(
      "spawned",
    );
    expect(spawns[0]).toContain("--worker");
    // The instant rule ran in place.
    expect(existsSync(join(store.deviceStateDir, "decide-asked.json"))).toBe(false);
    const worker = runRepairWorker({ render: () => {} });
    expect(worker.status).toBe("ran");
    expect(records(store, "shared").some((r) => r.kind === "content-quarantine")).toBe(true);
    expect(
      records(store, "shared", "settings").some(
        (r) => r.kind === DEVICE_RELEASE_KIND && r.body["version"] === OPEN_SECOND_BRAIN_VERSION,
      ),
    ).toBe(true);
    expect(repairsAtStart({ launcher: repairLauncher((argv) => spawns.push([...argv])) })).toBe(
      "idle",
    );
    expect(spawns).toHaveLength(1);
    // Nothing changed, but a rule's verdict changes with time alone (a
    // topic's quiet period passes): a day after the pass, a start looks again.
    expect(
      repairsAtStart({
        now: () => Date.now() + 86_400_000,
        launcher: repairLauncher((argv) => spawns.push([...argv])),
      }),
    ).not.toBe("idle");
  });

  test("the worker renders only when a repair is about to write", () => {
    let renders = 0;
    expect(runRepairWorker({ render: () => (renders += 1) }).status).toBe("ran");
    expect(renders).toBe(0);
    leakFixture.seed(store);
    runRepairWorker({ render: () => (renders += 1) });
    // Once before the repairs (the owner's edits first), once after (the pages follow).
    expect(renders).toBe(2);
  });

  test("changed shards start a pass at most once an hour; a new release at once", () => {
    const fp = currentFingerprint({
      root: store.root,
      partitions: ["shared", "private"],
      deviceStateDir: store.deviceStateDir,
      rules: REPAIR_RULES,
    });
    const stored = { ...fp, pending: false, retryAt: 0, passAt: 1_000_000 };
    expect(idle(stored, fp, 1_000_001)).toBe(true);
    const moved = { ...fp, shards: "other" };
    expect(idle(stored, moved, 1_000_000 + RECHECK_MS - 1)).toBe(true);
    expect(idle(stored, moved, 1_000_000 + RECHECK_MS)).toBe(false);
    expect(idle(stored, { ...fp, version: "9.9.9" }, 1_000_001)).toBe(false);
    expect(idle({ ...stored, pending: true, retryAt: 2_000_000 }, fp, 1_500_000)).toBe(true);
    expect(idle({ ...stored, pending: true, retryAt: 2_000_000 }, fp, 2_000_000)).toBe(false);
    // A time-driven recheck: unchanged shards look again once its time has passed.
    expect(idle(stored, fp, 1_000_000 + 5_000 - 1, 5_000)).toBe(true);
    expect(idle(stored, fp, 1_000_000 + 5_000, 5_000)).toBe(false);
    expect(readFingerprint(store.deviceStateDir)).toBeNull();
  });
});

function requirement(min: string, kinds: string[]) {
  return {
    partition: "shared" as const,
    stream: "settings" as const,
    kind: STORE_REQUIREMENT_KIND,
    agent: REPAIR_AGENT,
    body: requirementBody({
      rule: "r-test",
      kinds,
      minVersion: min,
      release: min,
      line: `needs ${min}`,
    }),
  };
}

describe("store requirements", () => {
  test("a version older than a requirement does not write its kind; an unreadable one is ignored", () => {
    append(store, [requirement("99.0.0", ["future-kind"])]);
    append(store, [
      {
        partition: "shared",
        stream: "settings",
        kind: STORE_REQUIREMENT_KIND,
        agent: REPAIR_AGENT,
        body: {
          authority: PRODUCT_AUTHORITY,
          rule: "x-rule",
          kinds: ["odd-kind"],
          min_version: "soon",
          release: "2.7.0",
        },
      },
    ]);
    append(store, [
      {
        ...requirement("0.0.1", ["old-kind"]),
        body: requirementBody({
          rule: "r-old",
          kinds: ["old-kind"],
          minVersion: "0.0.1",
          line: "x",
        }),
      },
    ]);
    const reqs = foldRequirements(records(store, "shared", "settings"));
    const blocked = blockedKinds(reqs);
    expect([...blocked.keys()].toSorted()).toEqual(["future-kind"]);
    refreshRequirementsFile(store.deviceStateDir, records(store, "shared", "settings"));
    expect(() => assertKindsAllowed(store.deviceStateDir, ["future-kind"])).toThrow(
      StoreRequirementError,
    );
    expect(() =>
      appendRecords(store, [
        { partition: "shared", stream: "events", kind: "future-kind", agent: "a", body: {} },
      ]),
    ).toThrow(StoreRequirementError);
    expect(() =>
      appendRecords(store, [
        { partition: "shared", stream: "events", kind: "old-kind", agent: "a", body: {} },
      ]),
    ).not.toThrow();
  });
});

test("a store holding a retired language setting folds without an error", () => {
  append(store, [
    {
      partition: "shared",
      stream: "settings",
      kind: "setting-set",
      body: { authority: "human", key: "view.language", value: "fr" },
    },
    {
      partition: "shared",
      stream: "settings",
      kind: "setting-set",
      body: { authority: "human", key: "pulse.language", value: "fr" },
    },
  ]);
  const fold = foldSettings(records(store, "shared", "settings"));
  expect(fold.rejected).toEqual([]);
  // The retired key folds as a key this release does not know: kept, with no effect.
  expect(settingValue(fold, "view.language")).toBe("fr");
  const report = runRepairs({ store });
  expect(report.results.every((r) => r.status !== "failed")).toBe(true);
});
