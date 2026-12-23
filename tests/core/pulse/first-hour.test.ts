/**
 * The first hour after an update from 2.2.0 (design D5, D12, D15; review
 * of the whole change). A machine that ran 2.2.0 updates while its store
 * holds open and answered items of a 2.2.0 group named after a plain
 * folder, one of them displaced by another device's claim, the group's
 * work lines, a queue of the change command (schema 1) and a snapshot of
 * schema 1. The entry points then run in each order: the dispatcher
 * before the first refresh or after it, and the session start before the
 * first board write or after it; that write is refused while the folder's
 * group holds open or answered items, until the owner places the group
 * with `adopt` (change pulse-project-names, D9, D10). Whatever the order, every change 2.2.0
 * queued is delivered once with its record, the session sees every open
 * and answered item of its folder, no change is delivered twice, and no
 * item changes its number without a record that says so; the machine
 * writes no record of a 2.2.0 kind, and a machine still on 2.2.0 rejects
 * nothing of what it wrote.
 *
 * No dispatcher process starts here: before each entry point the liveness
 * file names this process with a fresh beat, so a refresh finds a
 * dispatcher running and starts none, and the dispatcher runs in this
 * process.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  PULSE_RECORD_KINDS,
  PULSE_RENUMBER_KIND,
  PULSE_STREAM,
} from "../../../src/core/pulse/constants.ts";
import { pulseDispatcherHost } from "../../../src/core/runtime/pulse-command.ts";
import { foldPulse, recordMs } from "../../../src/core/pulse/fold.ts";
import { adoptPulseGroup } from "../../../src/core/pulse/adopt.ts";
import { pulseWrite, type PulseCaller } from "../../../src/core/pulse/handler.ts";
import { pulseSessionBlock } from "../../../src/core/pulse/session-block.ts";
import { pulseSnapshotPath, refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { pulseTriggerFiles } from "../../../src/core/pulse/trigger.ts";
import { runPulseDispatcher } from "../../../src/core/pulse/trigger-run.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { foldPulse as fold220 } from "./fixtures/fold-220/fold.ts";
import { putRecords } from "./fixtures/machines.ts";
import { answerRec, itemRec, linesRec, ref, slotRec } from "./fixtures/records.ts";
import { commandCalls, commandLine, writeMachineConfig } from "./fixtures/trigger.ts";
import { PULSE_HOST_FACTS } from "../../../src/core/maintenance/pulse-operations.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const DEVICE = "dev-a";
const MINUTE = 60_000;
const stores: TestStore[] = [];
let store: TestStore;
let handle: StoreHandle;
let config: string;
let out: string;
let notes: string;

beforeEach(() => {
  store = makeTestStore("o2b-pulse-first-hour-");
  stores.push(store);
  handle = openStore({ root: store.root, device: DEVICE });
  config = join(dirname(store.root), "config.yaml");
  out = join(dirname(store.root), "calls.jsonl");
  notes = join(dirname(store.root), "work", "notes");
  mkdirSync(notes, { recursive: true });
  writeMachineConfig(config, { pulse_command: commandLine(out), pulse_command_window_ms: "0" });
});
afterEach(() => {
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const files = () => pulseTriggerFiles(handle);
const iso = (ms: number): string => new Date(ms).toISOString();

/** The liveness file naming this process with a fresh beat: a dispatcher runs, none starts. */
function holdDispatcher(): void {
  mkdirSync(dirname(files().state), { recursive: true });
  writeFileSync(
    files().state,
    JSON.stringify({ pid: process.pid, started: null, beat_at: new Date().toISOString() }),
  );
}

/** What 2.2.0 left: its records of group `notes`, the queue of schema 1 and the snapshot of schema 1. */
function updateLeft() {
  const start = Date.now() - 60 * MINUTE;
  const claim = ref(start);
  const lost = ref(start + MINUTE);
  const item = (n: number, at: number, extra: Record<string, unknown> = {}) =>
    itemRec({ ref: ref(at), claim, n, at, device: DEVICE, project: "notes", ...extra });
  const open = item(1, start + 2 * MINUTE, { summary: "Open question" });
  const answered = item(2, start + 3 * MINUTE, { summary: "Answered question" });
  const answer = answerRec({
    item: answered.body["ref"] as string,
    text: "Use the second one",
    at: start + 4 * MINUTE,
    device: DEVICE,
  });
  const notice = item(3, start + 5 * MINUTE, { kind: "notice", summary: "Open notice" });
  // Another device claimed slot 1 offline: its item lost the number 1.
  const displaced = itemRec({
    ref: ref(start + 6 * MINUTE),
    claim: lost,
    n: 1,
    at: start + 6 * MINUTE,
    device: "dev-b",
    project: "notes",
    summary: "Displaced question",
  });
  const records = [
    slotRec({ ref: claim, at: start, device: DEVICE }),
    slotRec({ ref: lost, at: start + MINUTE, device: "dev-b" }),
    open,
    answered,
    answer,
    notice,
    displaced,
    linesRec({ at: start + 7 * MINUTE, device: DEVICE, project: "notes", now: "Old work" }),
  ];
  putRecords({ root: store.root, device: DEVICE }, records);
  mkdirSync(dirname(files().pending), { recursive: true });
  writeFileSync(
    pulseSnapshotPath(handle),
    `${JSON.stringify({ schema: 1, store_id: handle.storeId, device: DEVICE, groups: [] })}\n`,
  );
  const change = (op: string, number: string, at: number, extra: Record<string, unknown>) => ({
    op,
    number,
    previous_number: null,
    project: "notes",
    origin: "local",
    at: iso(at),
    ...extra,
  });
  writeFileSync(
    files().pending,
    `${JSON.stringify({
      schema: 1,
      previous_change_at: iso(start),
      first_queued_at: iso(start + 4 * MINUTE),
      changes: [
        change("answered", "2", start + 4 * MINUTE, {
          kind: "question",
          summary: "Answered question",
          waiting: "blocked",
          state: "answered",
        }),
        change("raised", "3", start + 5 * MINUTE, {
          kind: "notice",
          summary: "Open notice",
          waiting: null,
          state: "open",
        }),
      ],
      line_changes: [
        {
          project: "notes",
          now: "Old work",
          recent: [],
          next: [],
          origin: "local",
          at: iso(start + 7 * MINUTE),
        },
      ],
    })}\n`,
  );
  return { records, answer, notice, updatedAt: Date.now() };
}

/** The agent of a session in the plain folder `notes`, as the tool resolves it. */
const inNotes: PulseCaller = {
  project: "outside",
  folderKey: "notes",
  agent: "agent-1",
  session: "first-hour-session",
  authority: "agent",
};

const records = (): StoreRecord[] =>
  [...readStreamRecords(store.root, "shared", { stream: PULSE_STREAM }).records].toSorted((a, b) =>
    a.hlc < b.hlc ? -1 : a.hlc > b.hlc ? 1 : 0,
  );

/** Each entry point, as this machine runs it. */
const entry = {
  dispatcher: async (): Promise<void> => {
    holdDispatcher();
    expect(
      await runPulseDispatcher(handle, {
        configPath: config,
        now: Date.now,
        host: pulseDispatcherHost(),
        settings: PULSE_HOST_FACTS,
      }),
    ).toBe(0);
  },
  refresh: (): void => {
    holdDispatcher();
    withDeviceId(DEVICE, () =>
      refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: Date.now, configPath: config }),
    );
  },
  sessionStart: (): string => {
    holdDispatcher();
    return withDeviceId(DEVICE, () =>
      pulseSessionBlock({
        view: PULSE_VIEW_OPERATIONS,
        webAddress: PULSE_VIEW_OPERATIONS.servedAddress,
        vault: null,
        workspaceDir: notes,
        configPath: config,
      }),
    );
  },
  boardWrite: (): void => {
    holdDispatcher();
    const once = () =>
      withDeviceId(DEVICE, () =>
        pulseWrite(
          { view: PULSE_VIEW_OPERATIONS, caller: inNotes, configPath: config },
          withChangeText({ lines: { now: "Work after the update" } }),
        ),
      );
    const first = once();
    // The folder's group holds open and answered items: the first write is
    // refused until the owner places it, here into outside projects
    // (change pulse-project-names, D9, D10).
    expect(first.status === "refused" ? first.refusals[0]?.field : null).toBe("adoption");
    withDeviceId(DEVICE, () =>
      adoptPulseGroup(handle, "notes", "outside", { agent: "owner", configPath: config }),
    );
    expect(once().status).toBe("ok");
  },
};

describe("the first hour after an update from 2.2.0", () => {
  test.each([
    ["the dispatcher", "the session start"],
    ["the dispatcher", "the board write"],
    ["the refresh", "the session start"],
    ["the refresh", "the board write"],
  ] as const)(
    "%s first, then %s first: nothing is lost, doubled or renumbered without a record",
    async (first, sessionOrWrite) => {
      const left = updateLeft();
      if (first === "the dispatcher") {
        await entry.dispatcher();
        // Before the first refresh nothing is delivered and the queue stays whole.
        expect(commandCalls(out)).toEqual([]);
        entry.refresh();
      } else {
        entry.refresh();
        await entry.dispatcher();
      }
      let block: string;
      if (sessionOrWrite === "the session start") {
        block = entry.sessionStart();
        entry.boardWrite();
      } else {
        entry.boardWrite();
        block = entry.sessionStart();
      }
      await entry.dispatcher();

      // The session sees every open and answered item of its folder's group.
      for (const summary of [
        "Open question",
        "Answered question",
        "Open notice",
        "Displaced question",
      ]) {
        expect(block).toContain(summary);
      }

      // Every change 2.2.0 queued, delivered once with its record and time.
      const delivered = commandCalls(out).flatMap((p) => p.changes);
      const lines = commandCalls(out).flatMap((p) => p.line_changes);
      const ofId = (id: string) => delivered.filter((c) => c["id"] === id);
      expect(ofId(left.answer.id)).toEqual([
        expect.objectContaining({ op: "answered", token: "2", at: iso(recordMs(left.answer)) }),
      ]);
      expect(ofId(left.notice.id)).toEqual([
        expect.objectContaining({ op: "raised", token: "3", at: iso(recordMs(left.notice)) }),
      ]);
      expect(lines.filter((l) => l["now"] === "Old work")).toHaveLength(1);
      // No change of an item delivered twice.
      const keys = delivered.map(
        (c) => `${String(c["item"])} ${String(c["id"])} ${String(c["op"])}`,
      );
      expect(new Set(keys).size).toBe(keys.length);

      // No item changed its number without a record that says so.
      const now = Date.now();
      const fold = foldPulse(records(), { now });
      const renumbered = new Set(
        records()
          .filter((r) => r.kind === PULSE_RENUMBER_KIND)
          .map((r) => r.body["item"] as string),
      );
      for (const record of left.records.filter((r) => r.kind === "pulse-item")) {
        const item = fold.items.get(record.body["ref"] as string)!;
        expect(item.displaced).toBe(false);
        if (item.number !== String(record.body["n"])) expect(renumbered.has(item.id)).toBe(true);
      }
      expect(renumbered.size).toBe(1);
      expect(fold.items.size).toBe(4);
      // Every record written since the update is of a kind 2.2.0 skips, and
      // a machine still on 2.2.0 rejects nothing of the board.
      const since = records().filter((r) => recordMs(r) >= left.updatedAt);
      expect(
        since.filter((r) => (PULSE_RECORD_KINDS as ReadonlyArray<string>).includes(r.kind)),
      ).toEqual([]);
      expect(fold220(records(), { now }).rejected).toEqual([]);
      expect(fold.rejected).toEqual([]);
    },
  );
});
