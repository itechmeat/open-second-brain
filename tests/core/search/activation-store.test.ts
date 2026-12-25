/**
 * Activation event store (Time-Aware Recall & Activation Suite,
 * t_2bc79017 + t_c5ef25a3): one JSON file per recorded access under
 * `Brain/search/activation/`, a replayable fold into the derived
 * activation state, and a bounded sweep.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { freezeVault, unfreezeVault } from "../../../src/core/brain/policy/freeze.ts";
import { VaultFrozenError } from "../../../src/core/store/freeze-gate.ts";
import {
  ACCESS_EVENT_PATHS_CAP,
  activationDir,
  activationStateFingerprint,
  activationStatePath,
  computeActivationState,
  loadAccessEvents,
  readActivationState,
  recordAccessEvent,
  sweepActivationEvents,
  writeActivationState,
} from "../../../src/core/search/activation/store.ts";
import type { ActivationAccessEvent } from "../../../src/core/search/activation/types.ts";

let vault: string;

const T0 = Date.UTC(2026, 5, 1, 10, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

function ev(ts: number, paths: string[]): ActivationAccessEvent {
  return { ts, queryHash: "deadbeef", paths };
}

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-activation-"));
  // A legacy Brain/ tree: an unswitched machine (a vault without one is store-only).
  mkdirSync(join(vault, "Brain"), { recursive: true });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

describe("the folder of the events", () => {
  const linkSearchTo = (to: string): void => {
    mkdirSync(to, { recursive: true });
    symlinkSync(to, join(vault, "Brain", "search"), "junction");
  };

  test("reads as empty behind a link into a key folder", () => {
    linkSearchTo(join(vault, ".ssh"));
    expect(loadAccessEvents(vault)).toEqual([]);
  });

  test("reports a link that leads out of the vault instead of reading as empty", () => {
    const outside = mkdtempSync(join(tmpdir(), "o2b-activation-outside-"));
    try {
      linkSearchTo(outside);
      expect(() => loadAccessEvents(vault)).toThrow("escapes vault");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe("recordAccessEvent", () => {
  test("writes one event file and refreshes the derived state", () => {
    recordAccessEvent(vault, ev(T0, ["Brain/notes/a.md", "Brain/notes/b.md"]));
    expect(readdirSync(activationDir(vault)).filter((f) => f.endsWith(".json"))).toHaveLength(1);
    const state = readActivationState(vault);
    expect(state?.events).toBe(1);
    expect(state?.paths["Brain/notes/a.md"]?.accessCount).toBe(1);
  });

  test("recording the identical event twice is idempotent", () => {
    recordAccessEvent(vault, ev(T0, ["Brain/notes/a.md"]));
    recordAccessEvent(vault, ev(T0, ["Brain/notes/a.md"]));
    expect(loadAccessEvents(vault)).toHaveLength(1);
  });

  test("surfaced paths are capped per event", () => {
    const many = Array.from({ length: 25 }, (_, i) => `Brain/notes/n${i}.md`);
    recordAccessEvent(vault, ev(T0, many));
    const events = loadAccessEvents(vault);
    expect(events[0]?.paths).toHaveLength(ACCESS_EVENT_PATHS_CAP);
  });

  test("recordAccessEvent refuses a frozen vault, then writes the same state when healthy", () => {
    freezeVault(vault, { agent: "@test", deviceProvider: () => "dev-a", reason: "hold" });
    expect(() => recordAccessEvent(vault, ev(T0, ["Brain/notes/a.md"]))).toThrow(VaultFrozenError);
    expect(existsSync(activationDir(vault))).toBe(false);
    expect(existsSync(activationStatePath(vault))).toBe(false);
    unfreezeVault(vault, { agent: "@test" });
    recordAccessEvent(vault, ev(T0, ["Brain/notes/a.md"]));
    expect(loadAccessEvents(vault)).toHaveLength(1);
    expect(readActivationState(vault)?.paths["Brain/notes/a.md"]?.accessCount).toBe(1);
  });

  test("writeActivationState refuses a frozen vault, then writes the same bytes when healthy", () => {
    const state = computeActivationState([ev(T0, ["Brain/x.md"])]);
    writeActivationState(vault, state);
    const recorded = readFileSync(activationStatePath(vault), "utf8");
    freezeVault(vault, { agent: "@test", deviceProvider: () => "dev-a", reason: "hold" });
    expect(() => writeActivationState(vault, computeActivationState([]))).toThrow(VaultFrozenError);
    expect(readFileSync(activationStatePath(vault), "utf8")).toBe(recorded);
    unfreezeVault(vault, { agent: "@test" });
    const next = computeActivationState([]);
    writeActivationState(vault, next);
    expect(readFileSync(activationStatePath(vault), "utf8")).toBe(
      JSON.stringify(next, null, 2) + "\n",
    );
  });
});

describe("computeActivationState", () => {
  test("strength accumulates per access and caps at 1.0", () => {
    const events = Array.from({ length: 12 }, (_, i) => ev(T0 + i * 1000, ["Brain/notes/hot.md"]));
    const state = computeActivationState(events);
    expect(state.paths["Brain/notes/hot.md"]?.strength).toBe(1);
    expect(state.paths["Brain/notes/hot.md"]?.accessCount).toBe(12);
    expect(state.paths["Brain/notes/hot.md"]?.lastAccessAt).toBe(T0 + 11 * 1000);
  });

  test("the fold is order-insensitive", () => {
    const a = ev(T0, ["Brain/x.md", "Brain/y.md"]);
    const b = ev(T0 + 1000, ["Brain/y.md", "Brain/z.md"]);
    const c = ev(T0 + 2000, ["Brain/x.md"]);
    expect(computeActivationState([a, b, c])).toEqual(computeActivationState([c, a, b]));
  });

  test("co-access pairs count unordered companions", () => {
    const state = computeActivationState([
      ev(T0, ["Brain/x.md", "Brain/y.md"]),
      ev(T0 + 1000, ["Brain/y.md", "Brain/x.md"]),
      ev(T0 + 2000, ["Brain/x.md", "Brain/z.md"]),
    ]);
    const xy = state.coAccess.find((p) => p.a === "Brain/x.md" && p.b === "Brain/y.md");
    expect(xy?.count).toBe(2);
    const xz = state.coAccess.find((p) => p.a === "Brain/x.md" && p.b === "Brain/z.md");
    expect(xz?.count).toBe(1);
  });

  test("empty input yields the neutral state", () => {
    const state = computeActivationState([]);
    expect(state.events).toBe(0);
    expect(Object.keys(state.paths)).toHaveLength(0);
    expect(state.coAccess).toHaveLength(0);
  });
});

describe("replayability and robustness", () => {
  test("deleting the derived state and refolding reproduces it exactly", () => {
    recordAccessEvent(vault, ev(T0, ["Brain/x.md", "Brain/y.md"]));
    recordAccessEvent(vault, ev(T0 + 1000, ["Brain/y.md"]));
    const first = readActivationState(vault);
    rmSync(activationStatePath(vault));
    const refolded = computeActivationState(loadAccessEvents(vault));
    expect(refolded).toEqual(first!);
  });

  test("a malformed event file never breaks the fold", () => {
    recordAccessEvent(vault, ev(T0, ["Brain/x.md"]));
    writeFileSync(join(activationDir(vault), "zz-junk.json"), "{not json");
    writeFileSync(join(activationDir(vault), "zz-shape.json"), JSON.stringify({ ts: "no" }));
    expect(loadAccessEvents(vault)).toHaveLength(1);
  });

  test("corrupt nested rows in the derived state read as null (fail closed)", () => {
    recordAccessEvent(vault, ev(T0, ["Brain/x.md"]));
    const good = readActivationState(vault)!;
    const poisonPath = {
      ...good,
      paths: { "Brain/x.md": { strength: "NaN", lastAccessAt: T0, accessCount: 1 } },
    };
    writeFileSync(activationStatePath(vault), JSON.stringify(poisonPath));
    expect(readActivationState(vault)).toBeNull();
    const poisonPair = { ...good, coAccess: [{ a: "Brain/x.md", count: 2 }] };
    writeFileSync(activationStatePath(vault), JSON.stringify(poisonPair));
    expect(readActivationState(vault)).toBeNull();
  });

  test("fingerprint is 'off' without state and stable with it", () => {
    expect(activationStateFingerprint(vault)).toBe("off");
    recordAccessEvent(vault, ev(T0, ["Brain/x.md"]));
    const fp = activationStateFingerprint(vault);
    expect(fp).not.toBe("off");
    expect(activationStateFingerprint(vault)).toBe(fp);
  });
});

describe("sweepActivationEvents", () => {
  test("drops events older than the retention window and refolds", () => {
    recordAccessEvent(vault, ev(T0 - 120 * DAY, ["Brain/old.md"]));
    recordAccessEvent(vault, ev(T0, ["Brain/new.md"]));
    const outcome = sweepActivationEvents(vault, { nowMs: T0 + 1000 });
    expect(outcome.removed).toBe(1);
    expect(outcome.kept).toBe(1);
    const state = readActivationState(vault);
    expect(state?.paths["Brain/old.md"]).toBeUndefined();
    expect(state?.paths["Brain/new.md"]).toBeDefined();
  });

  test("keeps only the newest events beyond the count cap", () => {
    for (let i = 0; i < 7; i++) {
      recordAccessEvent(vault, ev(T0 + i * 1000, [`Brain/n${i}.md`]));
    }
    const outcome = sweepActivationEvents(vault, { nowMs: T0 + DAY, maxEvents: 3 });
    expect(outcome.removed).toBe(4);
    expect(outcome.kept).toBe(3);
    expect(loadAccessEvents(vault).map((e) => e.ts)).toEqual([T0 + 4000, T0 + 5000, T0 + 6000]);
  });

  test("a missing event directory refolds a leftover derived state to empty", () => {
    recordAccessEvent(vault, ev(T0, ["Brain/x.md"]));
    rmSync(activationDir(vault), { recursive: true, force: true });
    const outcome = sweepActivationEvents(vault, { nowMs: T0 + DAY });
    expect(outcome).toEqual({ removed: 0, kept: 0 });
    const state = readActivationState(vault);
    expect(state?.events).toBe(0);
    expect(Object.keys(state?.paths ?? { x: 1 })).toHaveLength(0);
  });

  test("sweepActivationEvents refuses a frozen vault and leaves events and state unchanged", () => {
    recordAccessEvent(vault, ev(T0 - 120 * DAY, ["Brain/old.md"]));
    recordAccessEvent(vault, ev(T0, ["Brain/new.md"]));
    const stateBefore = readFileSync(activationStatePath(vault), "utf8");
    const eventsBefore = readdirSync(activationDir(vault)).toSorted();
    freezeVault(vault, { agent: "@test", deviceProvider: () => "dev-a", reason: "hold" });
    expect(() => sweepActivationEvents(vault, { nowMs: T0 + 1000 })).toThrow(VaultFrozenError);
    expect(readFileSync(activationStatePath(vault), "utf8")).toBe(stateBefore);
    expect(readdirSync(activationDir(vault)).toSorted()).toEqual(eventsBefore);
    unfreezeVault(vault, { agent: "@test" });
    const outcome = sweepActivationEvents(vault, { nowMs: T0 + 1000 });
    expect(outcome.removed).toBe(1);
    expect(outcome.kept).toBe(1);
    expect(readActivationState(vault)?.paths["Brain/old.md"]).toBeUndefined();
    expect(readActivationState(vault)?.paths["Brain/new.md"]).toBeDefined();
  });
});

test("no event and no state is written or removed through a link into a key folder", () => {
  const key = join(vault, ".ssh", "key");
  mkdirSync(join(vault, ".ssh"));
  writeFileSync(key, "key\n");
  recordAccessEvent(vault, ev(T0 - 120 * DAY, ["Brain/old.md"]));
  recordAccessEvent(vault, ev(T0, ["Brain/new.md"]));
  const state = activationStatePath(vault);
  rmSync(state);
  symlinkSync(key, state);
  expect(() => writeActivationState(vault, computeActivationState([]))).toThrow("key folder");
  expect(activationStateFingerprint(vault)).toBe("off");
  expect(readActivationState(vault)).toBeNull();
  rmSync(state);

  const events = activationDir(vault);
  const files = readdirSync(events).toSorted();
  for (const file of files) {
    writeFileSync(join(vault, ".ssh", file), readFileSync(join(events, file), "utf8"));
  }
  rmSync(events, { recursive: true });
  symlinkSync(join(vault, ".ssh"), events, "junction");
  expect(() => recordAccessEvent(vault, ev(T0 + 1, ["Brain/x.md"]))).toThrow("key folder");
  expect(loadAccessEvents(vault)).toEqual([]);
  expect(() => sweepActivationEvents(vault, { nowMs: T0 + 1000 })).toThrow("key folder");
  expect(readdirSync(join(vault, ".ssh")).toSorted()).toEqual([...files, "key"].toSorted());
  expect(readFileSync(key, "utf8")).toBe("key\n");
});

test("one odd link among the events does not end the sweep, and is named", () => {
  const events = activationDir(vault);
  mkdirSync(join(events), { recursive: true });
  const outside = mkdtempSync(join(tmpdir(), "o2b-activation-out-"));
  try {
    writeFileSync(join(outside, "x.json"), "{}\n");
    symlinkSync(join(outside, "x.json"), join(events, "1-outside.json"));
    symlinkSync(join(events, "2-loop.json"), join(events, "2-loop.json"));
    recordAccessEvent(vault, ev(T0 - 120 * DAY, ["Brain/old.md"]));
    recordAccessEvent(vault, ev(T0, ["Brain/new.md"]));
    const outcome = sweepActivationEvents(vault, { nowMs: T0 + 1000 });
    expect(outcome).toMatchObject({ removed: 1, kept: 3 });
    expect(outcome.skipped?.map((event) => event.name)).toEqual(["1-outside.json", "2-loop.json"]);
    expect(outcome.skipped?.[0]?.reason).toContain("escapes vault");
    expect(readFileSync(join(outside, "x.json"), "utf8")).toBe("{}\n");
    expect(readActivationState(vault)?.paths["Brain/old.md"]).toBeUndefined();
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

test("a state in a key folder is refused before an event is written or removed", () => {
  recordAccessEvent(vault, ev(T0 - 120 * DAY, ["Brain/old.md"]));
  const before = readdirSync(activationDir(vault));
  mkdirSync(join(vault, ".ssh"));
  rmSync(activationStatePath(vault));
  symlinkSync(
    join(vault, ".ssh", "state"),
    join(vault, "Brain", "search", "activation-state.json"),
  );
  expect(() => recordAccessEvent(vault, ev(T0, ["Brain/new.md"]))).toThrow("key folder");
  expect(() => sweepActivationEvents(vault, { nowMs: T0 + 1000 })).toThrow("key folder");
  expect(readdirSync(activationDir(vault))).toEqual(before);
  expect(readdirSync(join(vault, ".ssh"))).toEqual([]);
});

describe("bare vaults (store-only, design D14 item 1)", () => {
  test("two bare vaults on one machine never share activation", () => {
    const parent = mkdtempSync(join(tmpdir(), "o2b-activation-bare-"));
    try {
      const a = join(parent, "a");
      const b = join(parent, "b");
      mkdirSync(a, { recursive: true });
      mkdirSync(b, { recursive: true });
      recordAccessEvent(a, ev(T0, ["notes/shared-name.md"]));
      expect(readActivationState(a)?.paths["notes/shared-name.md"]).toBeDefined();
      expect(activationStatePath(a).startsWith(a)).toBe(false);
      expect(activationStatePath(b)).not.toBe(activationStatePath(a));
      expect(readActivationState(b)?.paths["notes/shared-name.md"]).toBeUndefined();
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });
});
