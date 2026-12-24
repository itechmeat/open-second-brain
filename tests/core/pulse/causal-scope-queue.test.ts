/**
 * The causal scope across machines and across releases (change
 * pulse-causal-scope; spec `pulse-trigger` "A change is made at the scope
 * of its cause", "A queue is compacted to its causes before it is sent").
 *
 *  - A sync step that brings items already over makes no change for them;
 *    each live ask it brings keeps its own change.
 *  - A queue an earlier release left with one `renamed` change per item
 *    is sent as one project change, and the trigger log says so.
 *  - An item raised and ended before the queue is sent is sent as nothing.
 *  - After a rename, every item's history and the page still show the new
 *    token and the rename that gave it.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { PULSE_TRIGGER_SCHEMA } from "../../../src/core/pulse/constants.ts";
import { pulseDispatcherHost } from "../../../src/core/runtime/pulse-command.ts";
import { pulseWrite, type PulseWriteInput } from "../../../src/core/pulse/handler.ts";
import { resolveSpelling } from "../../../src/core/pulse/resolver.ts";
import {
  readPulseIndex,
  readPulseSnapshot,
  refreshPulse,
} from "../../../src/core/pulse/snapshot.ts";
import { pulseTriggerFiles } from "../../../src/core/pulse/trigger.ts";
import { runPulseDispatcher } from "../../../src/core/pulse/trigger-run.ts";
import type { PulseChanges } from "../../../src/core/pulse/types.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import {
  AFTER_AT,
  BASELINE_AT,
  BOARD_T0,
  NEXT_AT,
  archive2Rec,
  burstBoard,
  renameAlpha,
} from "./fixtures/burst-board.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { putRecords, type Machine } from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import { projectRec, raiseRec, ref, transitionRec } from "./fixtures/records.ts";
import { commandCalls, commandLine, writeMachineConfig } from "./fixtures/trigger.ts";
import { PULSE_HOST_FACTS } from "../../../src/core/maintenance/pulse-operations.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";
import { renderPulsePage } from "../../helpers/pulse-page.ts";

const stores: TestStore[] = [];
afterEach(() => {
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

/** A machine of device `device`, with a machine config that names no command. */
function machine(device: string) {
  const store = makeTestStore(`o2b-causal-${device}-`);
  stores.push(store);
  const m: Machine = { root: store.root, device };
  const handle = openStore({ root: store.root, device });
  const config = join(dirname(store.root), "config.yaml");
  writeFileSync(config, "agent_name: owner-agent\n");
  const refresh = (now: number): PulseChanges =>
    refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: () => now, configPath: config })
      .changes;
  return { m, handle, refresh };
}

describe("a sync step (change pulse-causal-scope)", () => {
  test("items it brings already over make no change; each live ask it brings keeps its own", () => {
    const b = machine("dev-b");
    const alpha = ref(BOARD_T0);
    // Both machines know the project; dev-b took its baseline before the sync.
    const project = projectRec({ at: BOARD_T0, key: "alpha", id: alpha, letters: "al" });
    putRecords(b.m, [project]);
    b.refresh(BOARD_T0 + 1000);
    // What dev-a wrote offline: ten items it raised and ended, three asks still live.
    const offline = [];
    const live: string[] = [];
    let n = 0;
    for (const end of [
      "closed",
      "closed",
      "closed",
      "closed",
      "closed",
      "withdrawn",
      "withdrawn",
      "withdrawn",
      "archived",
      "archived",
    ] as const) {
      const at = BOARD_T0 + 60_000 * ++n;
      const item = ref(at);
      offline.push(raiseRec({ at, item, project_id: alpha, n }));
      const close = ref(at + 1000);
      offline.push(
        transitionRec({
          at: at + 1000,
          item,
          op: end === "withdrawn" ? "withdrawn" : "closed",
          ref: close,
        }),
      );
      if (end === "archived") offline.push(archive2Rec(item, at + 2000, "retention", close));
    }
    const asks = [];
    for (let i = 0; i < 3; i++) {
      const at = BOARD_T0 + 60_000 * ++n;
      const item = ref(at);
      live.push(item);
      const raise = raiseRec({ at, item, project_id: alpha, n, summary: `live ask ${i}` });
      asks.push(raise);
      offline.push(raise);
    }
    putRecords(b.m, offline);
    const changes = b.refresh(BASELINE_AT);
    expect(changes.changes.map((c) => [c.op, c.item, c.id, c.origin])).toEqual(
      asks.map((r) => ["raised", r.body["item"] as string, r.id, "sync"]),
    );
    expect(changes.project_changes).toEqual([]);
  });
});

describe("the queue the dispatcher sends (change pulse-causal-scope)", () => {
  let store: TestStore;
  let handle: StoreHandle;
  let config: string;
  let out: string;
  const DEVICE = "dev-a";

  beforeEach(() => {
    store = makeTestStore("o2b-causal-queue-");
    stores.push(store);
    handle = openStore({ root: store.root, device: DEVICE });
    config = join(dirname(store.root), "config.yaml");
    out = join(dirname(store.root), "calls.jsonl");
    writeMachineConfig(config, { pulse_command: commandLine(out), pulse_command_window_ms: "0" });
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

  test("a queue an earlier release left with 53 renamed changes of one rename is sent as one project change", async () => {
    // A snapshot of the board, which the delivery reads.
    const board = burstBoard();
    putRecords({ root: store.root, device: DEVICE }, board.records);
    refreshPulse(handle, {
      view: PULSE_VIEW_OPERATIONS,
      now: () => BASELINE_AT,
      configPath: config,
    });
    const RENAME = ref(NEXT_AT);
    const at = new Date(NEXT_AT).toISOString();
    // The queue as release 2.6.2 wrote it: no project_changes, one change per item.
    const changes = Array.from({ length: 53 }, (_, i) => ({
      op: "renamed",
      token: `ax${i + 1}`,
      previous_token: `al${i + 1}`,
      item: ref(BOARD_T0 + i),
      kind: "question",
      project: "alpha",
      project_name: null,
      project_spoken_name: "alpha",
      actor: "owner",
      summary: `alpha item ${i + 1}`,
      waiting: "blocked",
      state: i % 2 === 0 ? "open" : "done",
      origin: "local",
      at,
      id: RENAME,
      text: "Given new letters for its project.",
      spoken_text: null,
      spoken: `Given new letters for its project. alpha item ${i + 1}`,
      details: null,
      changed: null,
      answer: null,
      reason: null,
    }));
    mkdirSync(files().dir, { recursive: true });
    writeFileSync(
      files().pending,
      `${JSON.stringify({
        schema: PULSE_TRIGGER_SCHEMA,
        previous_change_at: null,
        first_queued_at: at,
        changes,
        line_changes: [],
      })}\n`,
    );
    holdDispatcher();
    expect(await dispatch()).toBe(0);
    const calls = commandCalls(out);
    expect(calls).toHaveLength(1);
    const document = calls[0]! as unknown as Record<string, unknown>;
    expect(document["changes"]).toEqual([]);
    expect(document["line_changes"]).toEqual([]);
    expect(document["project_changes"]).toEqual([
      {
        op: "letters_changed",
        project: "alpha",
        project_name: null,
        project_spoken_name: "alpha",
        letters: "ax",
        previous_letters: "al",
        group: null,
        agent: null,
        actor: "owner",
        origin: "local",
        at,
        id: RENAME,
        text: "The project's letters changed from al to ax.",
        spoken_text: null,
        spoken: null,
        sentence_key: "project.letters_changed",
        sentence_values: { previous_letters: "al", letters: "ax" },
        language: null,
      },
    ]);
    expect(log()).toContain(
      "compacted the queue before sending it: 53 item changes of 1 letters rename sent as 1 project change",
    );
  });

  test("a queue an earlier release left with 41 archived changes runs no command, and the log counts them", async () => {
    const board = burstBoard();
    putRecords({ root: store.root, device: DEVICE }, board.records);
    refreshPulse(handle, {
      view: PULSE_VIEW_OPERATIONS,
      now: () => BASELINE_AT,
      configPath: config,
    });
    const at = new Date(NEXT_AT).toISOString();
    // One step where the retention of 41 closed items ended, as 2.6.2 queued it.
    const changes = Array.from({ length: 41 }, (_, i) => ({
      op: "archived",
      token: `al${i + 1}`,
      previous_token: null,
      item: ref(BOARD_T0 + i),
      kind: "question",
      project: "alpha",
      project_name: null,
      project_spoken_name: "alpha",
      actor: "product",
      summary: `alpha item ${i + 1}`,
      waiting: null,
      state: i % 3 === 0 ? "withdrawn" : "done",
      origin: "time",
      at,
      id: null,
      text: "Archived after its retention ended.",
      spoken_text: null,
      spoken: null,
      details: null,
      changed: null,
      answer: null,
      reason: null,
    }));
    mkdirSync(files().dir, { recursive: true });
    writeFileSync(
      files().pending,
      `${JSON.stringify({
        schema: PULSE_TRIGGER_SCHEMA,
        previous_change_at: null,
        first_queued_at: at,
        changes,
        line_changes: [],
      })}\n`,
    );
    holdDispatcher();
    expect(await dispatch()).toBe(0);
    expect(commandCalls(out)).toEqual([]);
    expect(log()).toContain(
      "compacted the queue before sending it: 41 of archives the board's housekeeping made left out",
    );
  });

  test("a rebuild whose only difference is a retention end sends no document", async () => {
    const caller = {
      project: repoProject("alpha"),
      agent: "agent-1",
      session: "queue-session",
      authority: "agent",
    } as const;
    const write = (input: PulseWriteInput) => {
      const answer = withDeviceId(DEVICE, () =>
        pulseWrite(
          { view: PULSE_VIEW_OPERATIONS, caller, configPath: config },
          withChangeText(input),
        ),
      );
      if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
      return answer;
    };
    // The baseline: the first write's rebuild queues nothing.
    write({ changes: [{ action: "raise", kind: "notice", summary: "seed" }] });
    holdDispatcher();
    const raised = write({
      changes: [
        { action: "raise", kind: "question", summary: "Which database?", waiting: "blocked" },
      ],
    });
    expect(await dispatch()).toBe(0);
    holdDispatcher();
    write({ changes: [{ action: "close", number: raised.results[0]!.token! }] });
    expect(await dispatch()).toBe(0);
    // The raise and the close were sent, one document each; then the retention end passes.
    const sent = commandCalls(out).length;
    expect(sent).toBe(2);
    const closedAt = Date.parse(readPulseSnapshot(handle)!.last_change_at!);
    const later = refreshPulse(handle, {
      view: PULSE_VIEW_OPERATIONS,
      now: () => closedAt + 8 * 24 * 60 * 60 * 1000,
      configPath: config,
    });
    expect(later.rebuilt).toBe(true);
    expect(later.snapshot.groups.flatMap((g) => g.items).map((i) => i.summary)).toEqual(["seed"]);
    holdDispatcher();
    expect(await dispatch()).toBe(0);
    expect(commandCalls(out)).toHaveLength(sent);
    expect(log()).toContain("1 of archives the board's housekeeping made");
  });

  test("an item raised and withdrawn before the queue is sent is sent as nothing, and the log says so", async () => {
    const caller = {
      project: repoProject("alpha"),
      agent: "agent-1",
      session: "queue-session",
      authority: "agent",
    } as const;
    const write = (input: PulseWriteInput) => {
      const answer = withDeviceId(DEVICE, () =>
        pulseWrite(
          { view: PULSE_VIEW_OPERATIONS, caller, configPath: config },
          withChangeText(input),
        ),
      );
      if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
      return answer;
    };
    // The baseline: the first write's rebuild queues nothing.
    write({ changes: [{ action: "raise", kind: "notice", summary: "seed" }] });
    holdDispatcher();
    const raised = write({
      changes: [
        { action: "raise", kind: "question", summary: "Which database?", waiting: "blocked" },
      ],
    });
    write({ changes: [{ action: "withdraw", number: raised.results[0]!.token! }] });
    expect(await dispatch()).toBe(0);
    expect(commandCalls(out)).toEqual([]);
    expect(log()).toContain(
      "compacted the queue before sending it: 2 item changes of 1 item raised and ended before sending left out",
    );
  });
});

describe("the page and the history after a rename (change pulse-causal-scope)", () => {
  test("every item still shows the new token, its former token and the rename that gave it", () => {
    const { m, handle, refresh } = machine("dev-a");
    const board = burstBoard();
    putRecords(m, board.records);
    refresh(BASELINE_AT);
    const rename = renameAlpha(board, "human");
    putRecords(m, [rename]);
    refresh(AFTER_AT);
    const snapshot = readPulseSnapshot(handle)!;
    const index = readPulseIndex(handle);
    const alpha = snapshot.groups.find((g) => g.project === "alpha")!;
    expect(alpha.letters).toBe("ax");
    expect(alpha.items.length).toBe(45);
    for (const item of alpha.items) {
      expect(item.number.startsWith("ax")).toBe(true);
      expect(item.diff.at(-1)).toMatchObject({
        id: rename.id,
        op: "renamed",
        text: "Given new letters for its project.",
      });
      // The former token still names the item: the reply the owner types with it resolves
      // (a displaced item is named by its holder's token, as before the rename).
      if (item.displaced) continue;
      const former = item.number.replace(/^ax/, "al");
      const named = resolveSpelling(former, index);
      expect(named.items.map((e) => e.item)).toContain(item.id);
    }
    // The snapshot holds the project's state the change was taken from.
    expect(snapshot.projects).toContainEqual({ project: "alpha", letters: "ax", adopted: [] });
    const page = renderPulsePage(snapshot);
    for (const item of alpha.items.filter((i) => i.state === "open")) {
      expect(page).toContain(item.number);
    }
    expect(page).not.toMatch(/\bal\d+\b/);
  });
});
