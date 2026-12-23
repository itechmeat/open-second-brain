/**
 * The store requirements' rules (`src/core/repairs/requirements.ts`):
 * who may write one, how a record is validated, which kinds can never be
 * gated, the owner's withdrawal, how two machines' requirements converge,
 * and how the device-local file keeps the gate on across a downgrade, a
 * sync inside the recheck window and every repair switched off.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { repairsCheck } from "../../../src/core/brain/doctor/repairs-check.ts";
import type { DoctorFindings } from "../../../src/core/brain/doctor/check.ts";
import { REPAIRS_OFF_ENV } from "../../../src/core/repairs/kill-switch.ts";
import { REQUIREMENTS_FILE, repairsPath } from "../../../src/core/store/device-state-files.ts";
import { writeBackoffs } from "../../../src/core/repairs/local-state.ts";
import { PRODUCT_AUTHORITY } from "../../../src/core/store/repair-records.ts";
import { REPAIR_AGENT, STORE_REQUIREMENT_KIND } from "../../../src/core/repairs/records.ts";
import {
  assertKindsAllowed,
  readBlockedKinds,
  StoreRequirementError,
} from "../../../src/core/store/requirement-gate.ts";
import {
  blockedKinds,
  foldRequirementState,
  foldRequirements,
  keepRequirementsCurrent,
  refreshRequirementsFile,
  withdrawRequirement,
} from "../../../src/core/repairs/requirements.ts";
import { repairsAtStart, runRepairWorker } from "../../../src/core/repairs/start.ts";
import type { RepairRule } from "../../../src/core/repairs/types.ts";
import { appendRecords } from "../../../src/core/store/appender.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../../../src/core/version.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import {
  append,
  records,
  repairLauncher,
  repairsOn,
  tempRoot,
  newStore,
  cloneStore,
  syncInto,
} from "./helpers.ts";

let ts: TestStore;
let store: StoreHandle;
let restore: () => void;

beforeEach(() => {
  ts = makeTestStore("o2b-repair-req-");
  store = openStore({ root: ts.root, device: "test-device" });
  restore = repairsOn();
});

afterEach(() => {
  restore();
  ts.cleanup();
});

function requirementRecord(body: Record<string, unknown>, agent: string = REPAIR_AGENT) {
  return {
    partition: "shared" as const,
    stream: "settings" as const,
    kind: STORE_REQUIREMENT_KIND,
    agent,
    body,
  };
}

function productRequirement(
  rule: string,
  kinds: string[],
  minVersion: string,
  release: string = minVersion,
): Record<string, unknown> {
  return {
    authority: PRODUCT_AUTHORITY,
    rule,
    kinds,
    min_version: minVersion,
    release,
    line: `${rule} needs ${minVersion}`,
  };
}

const settings = (s: StoreHandle = store): StoreRecord[] => records(s, "shared", "settings");

describe("who may write a requirement", () => {
  test("a requirement of any authority but the product's is ignored and reported", () => {
    append(store, [
      requirementRecord({
        ...productRequirement("r-agent", ["k-agent"], "99.0.0"),
        authority: "agent",
      }),
      requirementRecord({
        ...productRequirement("r-human", ["k-human"], "99.0.0"),
        authority: "human",
      }),
      requirementRecord({
        ...productRequirement("r-none", ["k-none"], "99.0.0"),
        authority: undefined,
      }),
      requirementRecord(productRequirement("r-ok", ["k-ok"], "99.0.0")),
    ]);
    expect([...blockedKinds(foldRequirements(settings())).keys()]).toEqual(["k-ok"]);
    const state = foldRequirementState(settings());
    expect(state.ignored.map((i) => i.rule).toSorted()).toEqual(["r-agent", "r-human", "r-none"]);
  });

  test("a product requirement written under another agent's name is ignored", () => {
    append(store, [
      requirementRecord(productRequirement("r-forged", ["k"], "99.0.0"), "some-agent"),
    ]);
    expect(blockedKinds(foldRequirements(settings())).size).toBe(0);
    expect(foldRequirementState(settings()).ignored).toHaveLength(1);
  });
});

describe("what a requirement may name", () => {
  test("the records a machine needs to stay coherent are never gated", () => {
    const never = [
      "repair-undo",
      "store-requirement",
      "device-release",
      "view-writer-claim",
      "view-writer-released",
      "dream-owner-released",
      "setting-set",
      "setting-unset",
      "compacted",
    ];
    append(store, [requirementRecord(productRequirement("r-one", [...never, "k-real"], "99.0.0"))]);
    expect([...blockedKinds(foldRequirements(settings())).keys()]).toEqual(["k-real"]);
    refreshRequirementsFile(store.deviceStateDir, settings());
    for (const kind of never) {
      expect(() => assertKindsAllowed(store.deviceStateDir, [kind])).not.toThrow();
    }
    expect(() => assertKindsAllowed(store.deviceStateDir, ["k-real"])).toThrow(
      StoreRequirementError,
    );
  });

  test("a file that names a never-gated kind does not gate it either", () => {
    mkdirSync(join(store.deviceStateDir, "repairs"), { recursive: true });
    writeFileSync(
      repairsPath(store.deviceStateDir, REQUIREMENTS_FILE),
      JSON.stringify({
        version: OPEN_SECOND_BRAIN_VERSION,
        blocked: { "repair-undo": "x", "view-writer-released": "x" },
        requirements: [
          {
            rule: "r-one",
            kinds: ["repair-undo", "view-writer-released"],
            minVersion: "99.0.0",
            release: "99.0.0",
            line: "x",
          },
        ],
      }),
    );
    expect(() =>
      appendRecords(store, [
        {
          partition: "shared",
          stream: "events",
          kind: "repair-undo",
          agent: "a",
          body: { authority: "human", rule: "r", target: "t", voids: [] },
        },
      ]),
    ).not.toThrow();
  });

  test("a version that does not parse, or one above the release that wrote it, is ignored and reported", () => {
    append(store, [
      requirementRecord(productRequirement("r-garbage", ["k1"], "garbage", "2.7.0")),
      requirementRecord(productRequirement("r-empty", ["k2"], "", "2.7.0")),
      requirementRecord(productRequirement("r-above", ["k3"], "99.0.0", "2.7.0")),
      requirementRecord({
        ...productRequirement("r-norelease", ["k4"], "99.0.0"),
        release: undefined,
      }),
      requirementRecord(productRequirement("r-badkind", ["Not A Kind"], "99.0.0")),
    ]);
    expect(blockedKinds(foldRequirements(settings())).size).toBe(0);
    expect(
      foldRequirementState(settings())
        .ignored.map((i) => i.rule)
        .toSorted(),
    ).toEqual(["r-above", "r-badkind", "r-empty", "r-garbage", "r-norelease"]);
  });
});

test("the doctor reports an ignored requirement until the owner withdraws its rule", () => {
  append(store, [
    requirementRecord({ ...productRequirement("r-agent", ["k"], "99.0.0"), authority: "agent" }),
  ]);
  const doctor = (): string[] => {
    keepRequirementsCurrent(store);
    const out = { issues: [], uncertain: [] } as unknown as DoctorFindings;
    repairsCheck.run({ now: new Date() } as never, out);
    return (out.issues as Array<{ code: string; message: string }>)
      .filter((i) => i.code === "store-requirement-ignored")
      .map((i) => i.message);
  };
  const before = doctor();
  expect(before).toHaveLength(1);
  expect(before[0]).toContain("o2b brain repair withdraw r-agent");
  withdrawRequirement(store, "r-agent", { agent: "owner" });
  expect(doctor()).toHaveLength(0);
});

test("a failing content repair is told at local reach alone", () => {
  const now = new Date("2026-06-02T00:00:00Z");
  writeBackoffs(
    store.deviceStateDir,
    new Map([
      [
        "some-rule",
        {
          failures: 2,
          until: now.getTime() + 60_000,
          error: "EACCES: private/events/dev-a/2026-06.jsonl",
        },
      ],
    ]),
  );
  const told = (withholdsPrivate: boolean): string => {
    const out: DoctorFindings = { issues: [], uncertain: [] };
    repairsCheck.run({ now, withholdsPrivate } as never, out);
    return out.issues.find((i) => i.code === "content-repairs-failing")?.message ?? "";
  };
  expect(told(false)).toContain("in a row (EACCES: private/events/dev-a/2026-06.jsonl)");
  expect(told(true)).toBe("");
});

test("the targets a repair changed are counted at local reach alone", () => {
  const partitions = ["shared", "private"] as const;
  const rule: RepairRule = {
    id: "both-parts",
    since: OPEN_SECOND_BRAIN_VERSION,
    scope: "shared-store",
    kind: "mechanical-safe",
    cost: "background",
    writes: { kinds: ["content-quarantine"], local: [] },
    after: [],
    reads: [{ stream: "events", kinds: ["preference-set"] }],
    olderReaders: "a kind an older release does not know",
    summary: "a rule of the tests",
    detect: () =>
      partitions.map((partition) => ({ target: `record:${partition}`, partition, detail: {} })),
    plan: (found) => ({
      records: found.map(({ target, partition }) => ({
        target,
        partition: partition!,
        stream: "events" as const,
        kind: "content-quarantine",
        body: { authority: PRODUCT_AUTHORITY, target, quarantined: true, reason: "t" },
      })),
      moves: [],
      work: [],
    }),
  };
  runRepairWorker({ rules: [rule], render: () => {} });
  const told = (withholdsPrivate: boolean): string => {
    const out: DoctorFindings = { issues: [], uncertain: [] };
    repairsCheck.run({ now: new Date(), withholdsPrivate } as never, out);
    return out.uncertain.find((i) => i.code === "content-repairs")?.message ?? "";
  };
  expect(told(false)).toContain("; 2 target(s) changed by this release here;");
  // The summary does not say which part of the store a target is in.
  expect(told(true)).toContain("content repairs last ran ");
  expect(told(true)).not.toContain("target(s)");
});

describe("withdrawal and convergence", () => {
  test("the owner withdraws a requirement with one command; the release does not publish it again", () => {
    const rule: RepairRule = {
      id: "needs-new",
      since: OPEN_SECOND_BRAIN_VERSION,
      scope: "shared-store",
      kind: "mechanical-safe",
      cost: "background",
      writes: { kinds: ["content-quarantine"], local: [] },
      after: [],
      reads: [{ stream: "events", kinds: ["preference-set"] }],
      olderReaders: "a kind an older release does not know",
      summary: "a rule of the tests",
      requires: [{ kind: "k-new", line: "k-new needs the new version" }],
      detect: () => [],
      plan: () => ({ records: [], moves: [], work: [] }),
    };
    runRepairWorker({ rules: [rule], render: () => {} });
    const published = foldRequirements(settings());
    expect(published.map((r) => r.rule)).toEqual(["needs-new"]);
    // A version older than the requirement blocks k-new...
    expect(blockedKinds(published, "0.0.1").has("k-new")).toBe(true);
    const wrote = withdrawRequirement(store, "needs-new", { agent: "owner" });
    expect(wrote).toBe(1);
    const after = foldRequirementState(settings());
    expect(after.requirements).toHaveLength(0);
    expect([...after.withdrawn]).toEqual(["needs-new"]);
    expect(blockedKinds(after.requirements, "0.0.1").size).toBe(0);
    // ...and a later worker pass of the same release does not publish it again.
    runRepairWorker({ rules: [rule], render: () => {} });
    expect(foldRequirements(settings())).toHaveLength(0);
    // A withdrawal of another authority counts for nothing.
    append(store, [
      requirementRecord(productRequirement("r2", ["k2"], "99.0.0")),
      requirementRecord({ authority: "agent", rule: "r2", withdrawn: true }),
    ]);
    expect(foldRequirements(settings()).map((r) => r.rule)).toEqual(["r2"]);
  });

  test("two machines' different requirements for one rule fold alike on both", () => {
    const dir = tempRoot("o2b-repair-req-two-");
    try {
      const a = newStore(dir.dir, "a", "device-a");
      const b = cloneStore(a, dir.dir, "b", "device-b");
      append(a, [requirementRecord(productRequirement("same-rule", ["k-a"], "50.0.0", "50.0.0"))]);
      append(b, [requirementRecord(productRequirement("same-rule", ["k-b"], "60.0.0", "60.0.0"))]);
      syncInto(a, b);
      syncInto(b, a);
      const fa = foldRequirements(settings(a));
      const fb = foldRequirements(settings(b));
      expect(fa).toEqual(fb);
      expect(fa).toHaveLength(1);
      expect(fa[0]?.rule).toBe("same-rule");
    } finally {
      dir.cleanup();
    }
  });
});

describe("the device-local file", () => {
  test("a file a newer version wrote still gates this one (a downgrade)", () => {
    mkdirSync(join(store.deviceStateDir, "repairs"), { recursive: true });
    writeFileSync(
      repairsPath(store.deviceStateDir, REQUIREMENTS_FILE),
      JSON.stringify({
        version: "99.9.9",
        blocked: {},
        requirements: [
          {
            rule: "r-one",
            kinds: ["future-kind"],
            minVersion: "99.9.9",
            release: "99.9.9",
            line: "update",
          },
        ],
      }),
    );
    expect(readBlockedKinds(store.deviceStateDir).has("future-kind")).toBe(true);
  });

  test("a requirement synced in within the recheck window is taken in at the next start", () => {
    // A pass just ran: the fingerprint is fresh.
    runRepairWorker({ rules: [], render: () => {} });
    expect(repairsAtStart({ rules: [], launcher: repairLauncher() })).not.toBe("failed");
    append(store, [requirementRecord(productRequirement("r-one", ["k-late"], "99.0.0"))]);
    repairsAtStart({ rules: [], launcher: repairLauncher() });
    expect(() => assertKindsAllowed(store.deviceStateDir, ["k-late"])).toThrow(
      StoreRequirementError,
    );
  });

  test("with every repair off by the environment, a start still takes in a new requirement", () => {
    append(store, [requirementRecord(productRequirement("r-one", ["k-off"], "99.0.0"))]);
    process.env[REPAIRS_OFF_ENV] = "all";
    let spawned = false;
    expect(repairsAtStart({ launcher: repairLauncher(() => (spawned = true)) })).toBe("all-off");
    expect(spawned).toBe(false);
    expect(() => assertKindsAllowed(store.deviceStateDir, ["k-off"])).toThrow(
      StoreRequirementError,
    );
  });
});
