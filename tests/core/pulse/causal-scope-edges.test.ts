/**
 * Edges of the causal scope found by the review of pull request 412
 * (change pulse-causal-scope): a replacement is told once, by its
 * successor, whether the predecessor's raise still waits in the queue or
 * the successor's record is an edit that changes no field.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { PULSE_STALE_MS, PULSE_TRIGGER_SCHEMA } from "../../../src/core/pulse/constants.ts";
import { pulseDispatcherHost } from "../../../src/core/runtime/pulse-command.ts";
import { pulseWrite, type PulseWriteInput } from "../../../src/core/pulse/handler.ts";
import {
  pulseSnapshotPath,
  readPulseSnapshot,
  refreshPulse,
} from "../../../src/core/pulse/snapshot.ts";
import { pulseTriggerFiles } from "../../../src/core/pulse/trigger.ts";
import { runPulseDispatcher } from "../../../src/core/pulse/trigger-run.ts";
import type { PulseChanges } from "../../../src/core/pulse/types.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import {
  AFTER_AT,
  BASELINE_AT,
  NEXT_AT,
  archive2Rec,
  burstBoard,
  moveRec,
} from "./fixtures/burst-board.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { putRecords, type Machine } from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import {
  MINUTE,
  T0,
  adoptRec,
  answerRec,
  closeRec,
  projectRec,
  raiseRec,
  ref,
  renameRec,
  reopenRec,
  transitionRec,
} from "./fixtures/records.ts";
import { commandCalls, commandLine, writeMachineConfig } from "./fixtures/trigger.ts";
import { PULSE_HOST_FACTS } from "../../../src/core/maintenance/pulse-operations.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

const DEVICE = "dev-a";

let store: TestStore;
let handle: StoreHandle;
let config: string;
let out: string;
/** Stores of further machines a test makes (`machineOf`), after the test's own. */
const extra: TestStore[] = [];

beforeEach(() => {
  store = makeTestStore("o2b-causal-edges-");
  handle = openStore({ root: store.root, device: DEVICE });
  config = join(dirname(store.root), "config.yaml");
  out = join(dirname(store.root), "calls.jsonl");
  writeMachineConfig(config, { pulse_command: commandLine(out), pulse_command_window_ms: "0" });
});
// One teardown, last made first: every store points the store root at
// itself until its cleanup, which restores the value it found. Removed in
// any other order, a further machine's cleanup would put back the root of
// the test's own store, already removed, for every later file of the
// process (the Windows shards run files in one process).
afterEach(() => {
  for (const s of extra.splice(0).toReversed()) s.cleanup();
  store.cleanup();
});

const files = () => pulseTriggerFiles(handle);
const log = (): string => (existsSync(files().log) ? readFileSync(files().log, "utf8") : "");

/** The liveness file naming this process with a fresh beat: a dispatcher runs, none starts. */
function holdDispatcher(): void {
  mkdirSync(dirname(files().state), { recursive: true });
  writeFileSync(
    files().state,
    JSON.stringify({ pid: process.pid, started: null, beat_at: new Date().toISOString() }),
  );
}

const dispatch = (): Promise<number> =>
  runPulseDispatcher(handle, {
    configPath: config,
    now: Date.now,
    host: pulseDispatcherHost(),
    settings: PULSE_HOST_FACTS,
  });

const caller = {
  project: repoProject("alpha"),
  agent: "agent-1",
  session: "edges-session",
  authority: "agent",
} as const;

/** One write through the agent's tool; its rebuild queues the changes it made. */
function write(input: PulseWriteInput) {
  const answer = withDeviceId(DEVICE, () =>
    pulseWrite({ view: PULSE_VIEW_OPERATIONS, caller, configPath: config }, withChangeText(input)),
  );
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer;
}

const tokenOf = (answer: ReturnType<typeof write>): string => answer.results[0]!.token!;

/** The changes of every document the command received, as `[op, summary]`. */
const sent = (): Array<[string, string]> =>
  commandCalls(out).flatMap((d) =>
    d.changes.map((c) => [c["op"] as string, c["summary"] as string] as [string, string]),
  );

describe("a notice replaced while its raise waits in the queue (change pulse-causal-scope)", () => {
  test("the successor's raise is sent alone: the replaced notice's raise is not", async () => {
    // The baseline: the first write's rebuild queues nothing.
    write({ changes: [{ action: "raise", kind: "notice", summary: "seed" }] });
    holdDispatcher();
    const a = tokenOf(
      write({ changes: [{ action: "raise", kind: "notice", summary: "Old news" }] }),
    );
    write({
      changes: [{ action: "raise", kind: "notice", summary: "New news", replaces: [a] }],
    });
    expect(await dispatch()).toBe(0);
    expect(sent()).toEqual([["raised", "New news"]]);
    expect(log()).toContain("raised and ended before sending left out");
  });

  test("a reopen of the replaced notice before sending keeps its raise and its reopen", async () => {
    write({ changes: [{ action: "raise", kind: "notice", summary: "seed" }] });
    holdDispatcher();
    const a = tokenOf(
      write({ changes: [{ action: "raise", kind: "notice", summary: "Old news" }] }),
    );
    write({
      changes: [{ action: "raise", kind: "notice", summary: "New news", replaces: [a] }],
    });
    write({ changes: [{ action: "reopen", number: a, reason: "still news" }] });
    expect(await dispatch()).toBe(0);
    expect(sent()).toEqual([
      ["raised", "Old news"],
      ["raised", "New news"],
      ["reopened", "Old news"],
    ]);
  });
});

describe("an edit whose only act is a replacement (change pulse-causal-scope)", () => {
  test("is told once, as the successor's edit, and the predecessor's end is not told", async () => {
    write({ changes: [{ action: "raise", kind: "notice", summary: "seed" }] });
    const a = tokenOf(
      write({ changes: [{ action: "raise", kind: "notice", summary: "Old news" }] }),
    );
    const b = tokenOf(
      write({ changes: [{ action: "raise", kind: "notice", summary: "New news" }] }),
    );
    holdDispatcher();
    expect(await dispatch()).toBe(0);
    const before = commandCalls(out).length;
    holdDispatcher();
    write({ changes: [{ action: "edit", number: b, replaces: [a] }] });
    expect(await dispatch()).toBe(0);
    const documents = commandCalls(out).slice(before);
    expect(documents).toHaveLength(1);
    const changes = documents[0]!.changes;
    expect(changes.map((c) => [c["op"], c["summary"], c["actor"]])).toEqual([
      ["edited", "New news", "agent"],
    ]);
    // Nothing editable changed: the edit names no field.
    expect(changes[0]!["changed"]).toBeNull();
    // A later write of another item does not tell the replacement again.
    holdDispatcher();
    write({ changes: [{ action: "raise", kind: "notice", summary: "Other news" }] });
    expect(await dispatch()).toBe(0);
    expect(
      commandCalls(out)
        .slice(before + 1)
        .flatMap((d) => d.changes.map((c) => [c["op"], c["summary"]])),
    ).toEqual([["raised", "Other news"]]);
  });
});

// ---------------------------------------------------------------------------
// A machine fed records directly, rebuilt at a given clock
// ---------------------------------------------------------------------------

const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const PINE = ref(T0);
const QUAY = ref(T0 + 1);
const projects = (): StoreRecord[] => [
  projectRec({ at: T0 - 5 * DAY, key: "pine", id: PINE, letters: "pi" }),
  projectRec({ at: T0 - 5 * DAY + 1000, key: "quay", id: QUAY, letters: "qu" }),
];

/** A machine of `device` holding `records`, with its refresh at a given clock. */
function machineOf(device: string, records: ReadonlyArray<StoreRecord>) {
  const s = makeTestStore(`o2b-causal-edges-${device}-`);
  extra.push(s);
  const m: Machine = { root: s.root, device };
  const h = openStore({ root: s.root, device });
  const cfg = join(dirname(s.root), "config.yaml");
  writeFileSync(cfg, "agent_name: owner-agent\n");
  const refresh = (now: number): PulseChanges =>
    refreshPulse(h, { view: PULSE_VIEW_OPERATIONS, now: () => now, configPath: cfg }).changes;
  putRecords(m, records);
  return { m, handle: h, refresh };
}

/** Every change of a rebuild, of the three lists, as `[list, op]`. */
const events = (changes: PulseChanges): Array<[string, string]> => [
  ...changes.changes.map((c): [string, string] => ["item", c.op]),
  ...changes.line_changes.map((): [string, string] => ["lines", "lines"]),
  ...changes.project_changes.map((c): [string, string] => ["project", c.op]),
];

/** The snapshot on disk, rewritten as a release before change pulse-causal-scope wrote it. */
function asEarlierRelease(h: StoreHandle): void {
  const path = pulseSnapshotPath(h);
  const old = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  delete old["projects"];
  // That release showed no group for a project with no item and no session.
  old["groups"] = (old["groups"] as Array<{ items: unknown[]; sessions: unknown[] }>).filter(
    (g) => g.items.length > 0 || g.sessions.length > 0,
  );
  writeFileSync(path, `${JSON.stringify(old, null, 2)}\n`);
}

describe("an empty project's rename after an upgrade (change pulse-causal-scope)", () => {
  const item = ref(T0 + MINUTE);
  const start = () =>
    machineOf("dev-a", [
      ...projects(),
      raiseRec({ at: T0 + MINUTE, item, project_id: PINE, n: 1 }),
    ]);

  test("the first rename of a project an earlier snapshot showed no group for is one letters_changed", () => {
    const { m, handle: h, refresh } = start();
    refresh(T0 + HOUR);
    asEarlierRelease(h);
    const rename = renameRec({
      at: T0 + 2 * HOUR,
      project_id: QUAY,
      letters: "qx",
      was: "qu",
      authority: "human",
    });
    putRecords(m, [rename]);
    const changes = refresh(T0 + 3 * HOUR);
    expect(events(changes)).toEqual([["project", "letters_changed"]]);
    expect(changes.project_changes[0]).toMatchObject({
      project: "quay",
      letters: "qx",
      previous_letters: "qu",
      id: rename.id,
      actor: "owner",
    });
  });

  test("an upgrade with no rename since the earlier snapshot makes no change", () => {
    const { handle: h, refresh } = start();
    refresh(T0 + HOUR);
    asEarlierRelease(h);
    expect(events(refresh(T0 + 3 * HOUR))).toEqual([]);
  });

  test("a rename the earlier snapshot already showed makes no change after the upgrade", () => {
    const { m, handle: h, refresh } = start();
    putRecords(m, [
      renameRec({ at: T0 + 30 * MINUTE, project_id: QUAY, letters: "qx", was: "qu" }),
    ]);
    refresh(T0 + HOUR);
    asEarlierRelease(h);
    expect(events(refresh(T0 + 3 * HOUR))).toEqual([]);
  });

  test("a project made after the earlier snapshot, and renamed, makes no change: it is new to the board", () => {
    const { m, handle: h, refresh } = start();
    refresh(T0 + HOUR);
    asEarlierRelease(h);
    const reed = ref(T0 + 2 * HOUR);
    putRecords(m, [
      projectRec({ at: T0 + 2 * HOUR, key: "reed", id: reed, letters: "re" }),
      renameRec({ at: T0 + 2 * HOUR + MINUTE, project_id: reed, letters: "rx", was: "re" }),
    ]);
    expect(events(refresh(T0 + 3 * HOUR))).toEqual([]);
  });
});

describe("an adoption a sync moves to another project (change pulse-causal-scope)", () => {
  test("is one group_adopted of the project that now holds the group, with the winning record", () => {
    const board = burstBoard();
    const { m, refresh } = machineOf("dev-a", board.records);
    refresh(BASELINE_AT);
    putRecords(m, [
      adoptRec({ at: NEXT_AT, old_key: "notes", project_id: board.ids.beta, authority: "human" }),
    ]);
    const first = refresh(AFTER_AT);
    expect(first.project_changes.map((c) => [c.op, c.project, c.group])).toEqual([
      ["group_adopted", "beta", "notes"],
    ]);
    // dev-b adopted the group into alpha earlier; the sync brings it, and it holds.
    const earlier = adoptRec({
      at: NEXT_AT - 30_000,
      old_key: "notes",
      project_id: board.ids.alpha,
      authority: "human",
      device: "dev-b",
    });
    putRecords(m, [earlier]);
    const moved = refresh(AFTER_AT + MINUTE);
    expect(moved.project_changes.map((c) => [c.op, c.project, c.group, c.id, c.origin])).toEqual([
      ["group_adopted", "alpha", "notes", earlier.id, "sync"],
    ]);
    // Told once: the next rebuild tells nothing.
    expect(refresh(AFTER_AT + 2 * MINUTE).project_changes).toEqual([]);
  });
});

describe("a silence boundary that passed while the item was closed (change pulse-causal-scope)", () => {
  test("the owner closed the only live item before the boundary and reopened it after: one reopened", () => {
    const item = ref(T0 + MINUTE);
    const {
      m,
      handle: h,
      refresh,
    } = machineOf("dev-a", [
      ...projects(),
      raiseRec({ at: T0 + MINUTE, item, project_id: PINE, n: 1 }),
    ]);
    refresh(T0 + HOUR);
    const boundary = T0 + MINUTE + PULSE_STALE_MS;
    const close = ref(boundary - HOUR);
    putRecords(m, [
      transitionRec({
        at: boundary - HOUR,
        item,
        op: "closed",
        ref: close,
        authority: "human",
        agent: "owner",
      }),
      transitionRec({
        at: boundary + HOUR,
        item,
        op: "reopened",
        closes: close,
        authority: "human",
        agent: "owner",
      }),
    ]);
    const changes = refresh(boundary + 2 * HOUR);
    expect(staleOnDisk(h, item)).toBe(true);
    expect(events(changes)).toEqual([["item", "reopened"]]);
  });

  test("another live item of the agent crossed the boundary: its silence is still told", () => {
    const item = ref(T0 + MINUTE);
    const other = ref(T0 + 2 * MINUTE);
    const { m, refresh } = machineOf("dev-a", [
      ...projects(),
      raiseRec({ at: T0 + MINUTE, item, project_id: PINE, n: 1 }),
      raiseRec({ at: T0 + 2 * MINUTE, item: other, project_id: PINE, n: 2 }),
    ]);
    refresh(T0 + HOUR);
    const boundary = T0 + 2 * MINUTE + PULSE_STALE_MS;
    const close = ref(boundary - HOUR);
    putRecords(m, [
      transitionRec({
        at: boundary - HOUR,
        item,
        op: "closed",
        ref: close,
        authority: "human",
        agent: "owner",
      }),
      transitionRec({
        at: boundary + HOUR,
        item,
        op: "reopened",
        closes: close,
        authority: "human",
        agent: "owner",
      }),
    ]);
    const changes = refresh(boundary + 2 * HOUR);
    expect(events(changes)).toEqual([
      ["item", "reopened"],
      ["project", "agent_stale"],
    ]);
  });
});

describe("an owner's answer that brought a closed item back before its boundary (change pulse-causal-scope)", () => {
  // Two devices held the open question: the owner closed it on one and
  // answered it on the other before the close reached it. The answer
  // orders after the close, so the round stands answered with no reopen
  // record; the agent wrote nothing since its raise.
  const step = (answerAt: (boundary: number) => number) => {
    const item = ref(T0 + MINUTE);
    const machine = machineOf("dev-a", [
      ...projects(),
      raiseRec({ at: T0 + MINUTE, item, project_id: PINE, n: 1 }),
    ]);
    machine.refresh(T0 + HOUR);
    const boundary = T0 + MINUTE + PULSE_STALE_MS;
    putRecords(machine.m, [
      transitionRec({
        at: boundary - 2 * HOUR,
        item,
        op: "closed",
        ref: ref(boundary - 2 * HOUR),
        authority: "human",
        agent: "owner",
      }),
      answerRec({
        at: answerAt(boundary),
        item,
        text: "Yes, go on.",
        agent: "owner",
        device: "dev-b",
      }),
    ]);
    const changes = machine.refresh(boundary + 2 * HOUR);
    const shown = readPulseSnapshot(machine.handle)!
      .groups.flatMap((g) => g.items)
      .find((i) => i.id === item)!;
    return { changes, shown };
  };

  test("before the boundary: the item was live when the boundary passed, so the agent's silence is told once", () => {
    const { changes, shown } = step((boundary) => boundary - HOUR);
    expect([shown.state, shown.stale]).toEqual(["answered", true]);
    expect(events(changes).filter(([list]) => list === "project")).toEqual([
      ["project", "agent_stale"],
    ]);
  });

  test("after the boundary: the item was closed when the boundary passed, so no silence is told", () => {
    const { changes, shown } = step((boundary) => boundary + HOUR);
    expect([shown.state, shown.stale]).toEqual(["answered", true]);
    expect(events(changes).filter(([list]) => list === "project")).toEqual([]);
  });
});

/** Whether the item of id `id` is stale on the snapshot on disk. */
const staleOnDisk = (h: StoreHandle, id: string): boolean =>
  readPulseSnapshot(h)!
    .groups.flatMap((g) => g.items)
    .find((i) => i.id === id)?.stale ?? false;

describe("an item first seen after more moves than its recent changes hold (change pulse-causal-scope)", () => {
  test("is told by its raise, not by a move", () => {
    const item = ref(T0 + MINUTE);
    const records: StoreRecord[] = [raiseRec({ at: T0 + MINUTE, item, project_id: PINE, n: 1 })];
    for (let i = 0; i < 10; i++) {
      records.push(moveRec(item, i % 2 === 0 ? QUAY : PINE, i + 2, T0 + (2 + i) * MINUTE));
    }
    const b = machineOf("dev-b", projects());
    b.refresh(T0);
    putRecords(b.m, records);
    const changes = b.refresh(T0 + HOUR);
    expect(changes.changes.map((c) => [c.op, c.item])).toEqual([["raised", item]]);
  });

  // A device that missed the reopen archives the round it closed: the fold
  // keeps the archive in the item's history and the item stays live. That
  // archive is the board's housekeeping of an earlier round, never what a
  // first sight tells; the reopen that brought the item back is.
  const reopenedThenArchived = (moves: number) => {
    const item = ref(T0 + MINUTE);
    const close = ref(T0 + 2 * MINUTE);
    const records: StoreRecord[] = [
      raiseRec({ at: T0 + MINUTE, item, project_id: PINE, n: 1 }),
      closeRec({ at: T0 + 2 * MINUTE, item, ref: close, authority: "human", agent: "owner" }),
      reopenRec({ at: T0 + 3 * MINUTE, item, closes: close, authority: "human", agent: "owner" }),
      archive2Rec(item, T0 + 4 * MINUTE, "retention", close, "dev-c"),
    ];
    for (let i = 0; i < moves; i++) {
      records.push(moveRec(item, i % 2 === 0 ? QUAY : PINE, i + 2, T0 + (5 + i) * MINUTE));
    }
    return { item, records };
  };
  for (const moves of [2, 10]) {
    test(`with ${moves} moves after an earlier round's archive: told by the reopen`, () => {
      const { item, records } = reopenedThenArchived(moves);
      const b = machineOf("dev-b", projects());
      b.refresh(T0);
      putRecords(b.m, records);
      const changes = b.refresh(T0 + HOUR);
      const shown = readPulseSnapshot(b.handle)!
        .groups.flatMap((g) => g.items)
        .find((i) => i.id === item);
      expect(shown?.state).toBe("open");
      expect(changes.changes.map((c) => [c.op, c.item])).toEqual([["reopened", item]]);
    });
  }
});

// ---------------------------------------------------------------------------
// A queue an earlier release left, sent against the board as it is now
// ---------------------------------------------------------------------------

/** One change as release 2.6.2 queued it: one per item, no project_changes list. */
function legacyChange(o: {
  readonly op: string;
  readonly item: string;
  readonly token: string;
  readonly previous_token?: string | null;
  readonly state: string;
  readonly at: string;
  readonly id: string | null;
}): Record<string, unknown> {
  return {
    op: o.op,
    token: o.token,
    previous_token: o.previous_token ?? null,
    item: o.item,
    kind: "question",
    project: "pine",
    project_name: null,
    project_spoken_name: "pine",
    actor: o.id === null ? "product" : "agent",
    summary: `item ${o.token}`,
    waiting: "blocked",
    state: o.state,
    origin: o.id === null ? "time" : "local",
    at: o.at,
    id: o.id,
    text: "A change as an earlier release queued it.",
    spoken_text: null,
    spoken: null,
    details: null,
    changed: null,
    answer: null,
    reason: null,
  };
}

/** Write `changes` as the pending queue an earlier release left, and send it. */
async function sendLegacy(changes: ReadonlyArray<Record<string, unknown>>): Promise<void> {
  const first = (changes[0]?.["at"] as string | undefined) ?? new Date(T0).toISOString();
  mkdirSync(files().dir, { recursive: true });
  writeFileSync(
    files().pending,
    `${JSON.stringify({
      schema: PULSE_TRIGGER_SCHEMA,
      previous_change_at: null,
      first_queued_at: first,
      changes,
      line_changes: [],
    })}\n`,
  );
  holdDispatcher();
  expect(await dispatch()).toBe(0);
}

/** The board of the queue cases: pine with three items, and the snapshot built over them. */
function legacyBoard(records: ReadonlyArray<StoreRecord>): void {
  putRecords({ root: store.root, device: DEVICE }, [...projects(), ...records]);
  refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: () => T0 + DAY, configPath: config });
}

/** `m` minutes after T0, as an ISO instant. */
const isoAt = (m: number): string => new Date(T0 + m * MINUTE).toISOString();

/** Items of two agents in pine, two of them closed and archived before the queue is sent. */
function silentBoard() {
  const live = ref(T0 + MINUTE);
  const gone1 = ref(T0 + 2 * MINUTE);
  const gone2 = ref(T0 + 3 * MINUTE);
  const close1 = ref(T0 + 4 * MINUTE);
  const close2 = ref(T0 + 5 * MINUTE);
  legacyBoard([
    raiseRec({ at: T0 + MINUTE, item: live, project_id: PINE, n: 1 }),
    raiseRec({ at: T0 + 2 * MINUTE, item: gone1, project_id: PINE, n: 2 }),
    raiseRec({ at: T0 + 3 * MINUTE, item: gone2, project_id: PINE, n: 3, agent: "agent-2" }),
    transitionRec({ at: T0 + 4 * MINUTE, item: gone1, op: "closed", ref: close1 }),
    transitionRec({
      at: T0 + 5 * MINUTE,
      item: gone2,
      op: "closed",
      ref: close2,
      agent: "agent-2",
    }),
    archive2Rec(gone1, T0 + 6 * MINUTE, "retention", close1),
    archive2Rec(gone2, T0 + 7 * MINUTE, "retention", close2),
  ]);
  const onBoard = readPulseSnapshot(handle)!.groups.flatMap((g) => g.items.map((i) => i.id));
  expect(onBoard).toContain(live);
  expect(onBoard).not.toContain(gone1);
  expect(onBoard).not.toContain(gone2);
  return { live, gone1, gone2 };
}

const staleRow = (item: string, token: string, at: string) =>
  legacyChange({ op: "stale", item, token, state: "open", at, id: null });

describe("a queue an earlier release left (change pulse-causal-scope)", () => {
  test("a rename row of an item raised and closed in the queue is still the project's one letters_changed", async () => {
    legacyBoard([]);
    const item = ref(T0 + MINUTE);
    const rename = ref(T0 + 3 * MINUTE);
    const at = isoAt;
    await sendLegacy([
      legacyChange({
        op: "raised",
        item,
        token: "pi1",
        state: "open",
        at: at(1),
        id: ref(T0 + MINUTE),
      }),
      legacyChange({
        op: "renamed",
        item,
        token: "px1",
        previous_token: "pi1",
        state: "open",
        at: at(3),
        id: rename,
      }),
      legacyChange({
        op: "closed",
        item,
        token: "px1",
        state: "done",
        at: at(4),
        id: ref(T0 + 4 * MINUTE),
      }),
    ]);
    const calls = commandCalls(out);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.changes).toEqual([]);
    const project = (calls[0] as unknown as { project_changes: Array<Record<string, unknown>> })
      .project_changes;
    expect(
      project.map((c) => [c["op"], c["letters"], c["previous_letters"], c["id"], c["spoken"]]),
    ).toEqual([["letters_changed", "px", "pi", rename, null]]);
  });

  test("one agent's silence over an item still shown and one that left the board is one agent_stale, named", async () => {
    const { live, gone1 } = silentBoard();
    const at = new Date(T0 + 4 * DAY).toISOString();
    await sendLegacy([staleRow(live, "pi1", at), staleRow(gone1, "pi2", at)]);
    const project = (
      commandCalls(out)[0] as unknown as { project_changes: Array<Record<string, unknown>> }
    ).project_changes;
    expect(project.map((c) => [c["op"], c["agent"]])).toEqual([["agent_stale", "agent-1"]]);
  });

  test("two agents' silences at the same instant over items that left the board stay two, each named", async () => {
    const { gone1, gone2 } = silentBoard();
    const at = new Date(T0 + 4 * DAY).toISOString();
    await sendLegacy([staleRow(gone1, "pi2", at), staleRow(gone2, "pi3", at)]);
    const project = (
      commandCalls(out)[0] as unknown as { project_changes: Array<Record<string, unknown>> }
    ).project_changes;
    expect(project.map((c) => [c["op"], c["agent"]])).toEqual([
      ["agent_stale", "agent-1"],
      ["agent_stale", "agent-2"],
    ]);
  });

  test("silences of items no record names stay one per item: nothing shows they share a cause", async () => {
    silentBoard();
    const at = new Date(T0 + 4 * DAY).toISOString();
    await sendLegacy([
      staleRow(ref(T0 + 8 * MINUTE), "pi8", at),
      staleRow(ref(T0 + 9 * MINUTE), "pi9", at),
    ]);
    const project = (
      commandCalls(out)[0] as unknown as { project_changes: Array<Record<string, unknown>> }
    ).project_changes;
    expect(project.map((c) => [c["op"], c["agent"]])).toEqual([
      ["agent_stale", null],
      ["agent_stale", null],
    ]);
  });
});
