/**
 * An agent's silence is a time boundary, told once (change
 * pulse-causal-scope; spec `pulse-trigger` "An agent's silence is told
 * once per agent and project").
 *
 * The rule: an `agent_stale` for an agent and a project is made only when
 * time passed over the agent's silence boundary in this step for an item
 * the previous snapshot already showed live, not stale and in that
 * project (or in a 2.2.0 group adopted into it), and only when the
 * previous snapshot showed no stale item of that agent there.
 *
 * Every case here puts the boundary after the previous snapshot was built
 * and before the rebuild measured (`built_at < boundary <= now`), the
 * timing a board whose records all predate its baseline by days never
 * produces; and every case asserts its precondition: the item the case
 * names is stale after the step.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { PULSE_STALE_MS } from "../../../src/core/pulse/constants.ts";
import { readPulseSnapshot, refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import type { PulseChanges, SnapshotItem } from "../../../src/core/pulse/types.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { moveRec } from "./fixtures/burst-board.ts";
import { putRecords, type Machine } from "./fixtures/machines.ts";
import { MINUTE, T0, projectRec, raiseRec, ref, transitionRec } from "./fixtures/records.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

const DEVICE = "dev-a";
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const stores: TestStore[] = [];
afterEach(() => {
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

/** The ids of the two projects every case starts from, made five days before T0: `pine` (`pi`) and `quay` (`qu`). */
const PINE = ref(T0);
const QUAY = ref(T0 + 1);

/** A machine holding the two projects and `records`, rebuilt at `at`. */
function machine(records: ReadonlyArray<StoreRecord>, at: number) {
  const store = makeTestStore("o2b-stale-boundary-");
  stores.push(store);
  const m: Machine = { root: store.root, device: DEVICE };
  const handle = openStore({ root: store.root, device: DEVICE });
  const config = join(dirname(store.root), "config.yaml");
  writeFileSync(config, "agent_name: owner-agent\n");
  const refresh = (now: number): PulseChanges =>
    refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: () => now, configPath: config })
      .changes;
  putRecords(m, [
    projectRec({ at: T0 - 5 * DAY, key: "pine", id: PINE, letters: "pi" }),
    projectRec({ at: T0 - 5 * DAY + 1000, key: "quay", id: QUAY, letters: "qu" }),
    ...records,
  ]);
  refresh(at);
  return { m, handle, refresh };
}

/** Every change of a rebuild, of the three lists, as `[list, op]`. */
const events = (changes: PulseChanges): Array<[string, string]> => [
  ...changes.changes.map((c): [string, string] => ["item", c.op]),
  ...changes.line_changes.map((): [string, string] => ["lines", "lines"]),
  ...changes.project_changes.map((c): [string, string] => ["project", c.op]),
];

/** The item of id `id` on the snapshot on disk, with the group it is in. */
function itemOn(handle: StoreHandle, id: string): SnapshotItem & { readonly group: string } {
  const snapshot = readPulseSnapshot(handle)!;
  for (const g of snapshot.groups) {
    const found = g.items.find((i) => i.id === id);
    if (found !== undefined) return { ...found, group: g.project };
  }
  throw new Error(`item ${id} is not on the board`);
}

/** The built_at of the snapshot on disk, in ms. */
const builtAt = (handle: StoreHandle): number => Date.parse(readPulseSnapshot(handle)!.built_at);

describe("only time passing over a live item's boundary makes an agent_stale", () => {
  test("nothing but time passed: exactly one agent_stale, at the boundary", () => {
    const item = ref(T0 + MINUTE);
    const { handle, refresh } = machine(
      [raiseRec({ at: T0 + MINUTE, item, project_id: PINE, n: 1 })],
      T0 + HOUR,
    );
    const boundary = T0 + MINUTE + PULSE_STALE_MS;
    expect(builtAt(handle)).toBeLessThan(boundary);
    const changes = refresh(boundary + HOUR);
    expect(itemOn(handle, item).stale).toBe(true);
    expect(events(changes)).toEqual([["project", "agent_stale"]]);
    expect(changes.project_changes[0]).toMatchObject({
      project: "pine",
      agent: "agent-1",
      at: new Date(boundary).toISOString(),
    });
    // And told once: the next rebuild, later still, tells nothing.
    expect(events(refresh(boundary + 2 * HOUR))).toEqual([]);
  });

  test("time and a record in one step: the boundary of a live item and the record each make their change", () => {
    // agent-1 holds an open item in pine and a closed one; the owner
    // reopens the closed one after the boundary passed for both.
    const open = ref(T0 + MINUTE);
    const closed = ref(T0 + 2 * MINUTE);
    const close = ref(T0 + 3 * MINUTE);
    const { m, handle, refresh } = machine(
      [
        raiseRec({ at: T0 + MINUTE, item: open, project_id: PINE, n: 1 }),
        raiseRec({ at: T0 + 2 * MINUTE, item: closed, project_id: PINE, n: 2 }),
        transitionRec({ at: T0 + 3 * MINUTE, item: closed, op: "closed", ref: close }),
      ],
      T0 + HOUR,
    );
    const boundary = T0 + 3 * MINUTE + PULSE_STALE_MS;
    expect(builtAt(handle)).toBeLessThan(boundary);
    putRecords(m, [
      transitionRec({
        at: boundary + HOUR,
        item: closed,
        op: "reopened",
        closes: close,
        authority: "human",
        agent: "owner",
      }),
    ]);
    const changes = refresh(boundary + 2 * HOUR);
    expect(itemOn(handle, open).stale).toBe(true);
    expect(itemOn(handle, closed).stale).toBe(true);
    expect(events(changes)).toEqual([
      ["item", "reopened"],
      ["project", "agent_stale"],
    ]);
  });
});

describe("a record that changes which items exist or where they are makes no agent_stale", () => {
  test("the owner reopens a closed item after its agent's boundary passed: one reopened", () => {
    // Every item of agent-1 in pine is closed when the snapshot is built,
    // so nothing of it can turn stale by time; the boundary passes; the
    // owner's reopen brings back an item that is stale at once.
    const item = ref(T0 + MINUTE);
    const close = ref(T0 + 2 * MINUTE);
    const { m, handle, refresh } = machine(
      [
        raiseRec({ at: T0 + MINUTE, item, project_id: PINE, n: 1 }),
        transitionRec({ at: T0 + 2 * MINUTE, item, op: "closed", ref: close }),
      ],
      T0 + HOUR,
    );
    const boundary = T0 + 2 * MINUTE + PULSE_STALE_MS;
    expect(builtAt(handle)).toBeLessThan(boundary);
    const reopenAt = boundary + HOUR;
    putRecords(m, [
      transitionRec({
        at: reopenAt,
        item,
        op: "reopened",
        closes: close,
        authority: "human",
        agent: "owner",
      }),
    ]);
    const changes = refresh(reopenAt + MINUTE);
    expect(itemOn(handle, item).stale).toBe(true);
    expect(events(changes)).toEqual([["item", "reopened"]]);
  });

  test("the owner moves a fresh item into a project where its agent's boundary passed: one moved", () => {
    // agent-1 was last active in pine three days before the move and holds
    // no open item there; its item in quay is fresh. Moved into pine, the
    // item takes pine's boundary, which passed after the snapshot.
    const old = ref(T0 + MINUTE);
    const close = ref(T0 + 2 * MINUTE);
    const fresh = ref(T0 + 2 * DAY);
    const { m, handle, refresh } = machine(
      [
        raiseRec({ at: T0 + MINUTE, item: old, project_id: PINE, n: 1 }),
        transitionRec({ at: T0 + 2 * MINUTE, item: old, op: "closed", ref: close }),
        raiseRec({ at: T0 + 2 * DAY, item: fresh, project_id: QUAY, n: 1 }),
      ],
      T0 + 2 * DAY + HOUR,
    );
    const boundary = T0 + 2 * MINUTE + PULSE_STALE_MS;
    expect(builtAt(handle)).toBeLessThan(boundary);
    expect(itemOn(handle, fresh)).toMatchObject({ group: "quay", stale: false });
    const moveAt = boundary + HOUR;
    putRecords(m, [moveRec(fresh, PINE, 5, moveAt)]);
    const changes = refresh(moveAt + MINUTE);
    expect(itemOn(handle, fresh)).toMatchObject({ group: "pine", stale: true });
    expect(events(changes)).toEqual([["item", "moved"]]);
  });

  test("a sync brings an old raise whose boundary passed after the snapshot: one raised", () => {
    const baseline = T0 + HOUR;
    const first = ref(T0 + MINUTE);
    const { m, handle, refresh } = machine(
      [raiseRec({ at: T0 + MINUTE, item: first, project_id: PINE, n: 1 })],
      baseline,
    );
    // Written on another machine five minutes past three days before the
    // baseline; it arrives an hour after it.
    const raisedAt = baseline - PULSE_STALE_MS + 5 * MINUTE;
    const item = ref(raisedAt);
    putRecords(m, [
      raiseRec({
        at: raisedAt,
        item,
        project_id: QUAY,
        n: 1,
        device: "dev-b",
        agent: "agent-9",
      }),
    ]);
    const changes = refresh(baseline + HOUR);
    expect(builtAt(handle)).toBeGreaterThan(baseline);
    expect(itemOn(handle, item).stale).toBe(true);
    expect(events(changes)).toEqual([["item", "raised"]]);
  });

  test("a delayed raise of an agent whose silence was told already: one raised, no second agent_stale", () => {
    const told = ref(T0 + MINUTE);
    const { m, handle, refresh } = machine(
      [raiseRec({ at: T0 + MINUTE, item: told, project_id: PINE, n: 1 })],
      T0 + HOUR,
    );
    // The silence passes and is told.
    const tick = refresh(T0 + PULSE_STALE_MS + HOUR);
    expect(events(tick)).toEqual([["project", "agent_stale"]]);
    expect(itemOn(handle, told).stale).toBe(true);
    // A raise of the same agent written two hours after the first arrives
    // late by sync: the boundary moves to two hours past three days,
    // after the snapshot that told the silence, and passes again before now.
    const lateAt = T0 + 2 * HOUR;
    const late = ref(lateAt);
    putRecords(m, [raiseRec({ at: lateAt, item: late, project_id: PINE, n: 2, device: "dev-b" })]);
    const changes = refresh(T0 + PULSE_STALE_MS + 3 * HOUR);
    expect(itemOn(handle, told).stale).toBe(true);
    expect(itemOn(handle, late).stale).toBe(true);
    expect(events(changes)).toEqual([["item", "raised"]]);
  });
});
