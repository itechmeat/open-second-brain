/**
 * The promises of `docs/modules/core/pulse.md`, each through the door
 * alone (spec `pulse-board-module`, change design Decision 8). Promise 7
 * is held in `pulse-two-vaults.test.ts`. The edges of every promise have
 * their own files under `tests/core/pulse/`.
 */
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { defaultConfigPath } from "../../src/core/config.ts";
import { PULSE_HOST_FACTS } from "../../src/core/maintenance/pulse-operations.ts";
import { holdMigrationGate, releaseMigrationGate } from "../../src/core/migration-gate.ts";
import {
  openPulse,
  type PulseCaller,
  type PulseChangeInput,
  type PulseDispatcherHost,
  type PulseViewOperations,
  type PulseWriteAnswer,
} from "../../src/core/pulse/index.ts";
import { listShards } from "../../src/core/store/shard-list.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../src/core/store/store-handle.ts";
import { partitionDir } from "../../src/core/store-engine/index.ts";
import type { TestStore } from "../helpers/test-store.ts";
import { treeSnapshot } from "../helpers/vault-digest.ts";
import { withChangeText } from "../core/pulse/fixtures/change-text.ts";
import { boardFiles, viewWith } from "../core/pulse/fixtures/host-record.ts";
import { deliver, machines, type Machine } from "../core/pulse/fixtures/machines.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { on } from "../core/pulse/fixtures/store-on.ts";
import { boardRecords } from "../core/pulse/fixtures/writers.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

const {
  foldPulse,
  pulseRead,
  pulseRenumberDisplaced,
  pulseWrite,
  readPulseRecords,
  readPulseSnapshot,
  refreshPulse,
  runPulseDispatcher,
} = await openPulse().groups("call", "board", "dispatch", "fold");

/** The variable that marks a child session. */
const SESSION_ROLE = "OPEN_SECOND_BRAIN_SESSION_ROLE";

const START = Date.UTC(2026, 10, 2, 9, 0, 0);
const stores: TestStore[] = [];
const leave: Array<() => void> = [];
let clock = START;
/** Move the clock on, so every step orders after the one before it. */
const tick = (): void => void setSystemTime(new Date((clock += 60_000)));

beforeEach(() => {
  clock = START;
  setSystemTime(new Date(clock));
});
afterEach(() => {
  setSystemTime();
  for (const restore of leave.splice(0).toReversed()) restore();
  for (const store of stores.splice(0).toReversed()) store.cleanup();
});

const callerAs = (authority: PulseCaller["authority"]): PulseCaller => ({
  project: repoProject("sample-notes-box"),
  agent: "agent-one",
  session: "promise-session",
  authority,
});
const notice = (summary: string): PulseChangeInput => ({
  action: "raise",
  kind: "notice",
  summary,
});

interface Ways {
  readonly view?: PulseViewOperations;
  readonly authority?: PulseCaller["authority"];
}

function write(changes: ReadonlyArray<PulseChangeInput>, ways: Ways = {}): PulseWriteAnswer {
  return pulseWrite(
    {
      view: ways.view ?? viewWith(),
      caller: callerAs(ways.authority ?? "agent"),
      configPath: defaultConfigPath(),
    },
    withChangeText({ changes }),
  );
}

function tokenOf(answer: PulseWriteAnswer): string {
  if (answer.status !== "ok") throw new Error(JSON.stringify(answer));
  return answer.results[0]!.token!;
}

/** One machine with a store and a vault of its own. */
function machine(): { readonly env: StoreEnv; readonly store: StoreHandle } {
  const env = makeStoreEnv("o2b-pulse-promise-", { dualWrite: false });
  leave.push(() => env.cleanup());
  switchDevice(env.storeRoot);
  return { env, store: openStore({ root: env.storeRoot, device: "dev-a" }) };
}

/** What a board shows of its items: the token, the state and the text. */
const shown = (records: ReturnType<typeof readPulseRecords>["records"]): string[] =>
  [...foldPulse(records, { now: clock }).items.values()].map((item) =>
    JSON.stringify([item.number, item.state, item.displaced, item.was, item.fields]),
  );

test("1. any order, grouping or repetition of the same records gives the same board", () => {
  const { store } = machine();
  const question = tokenOf(
    write([{ action: "raise", kind: "question", summary: "Which one", waiting: "blocked" }]),
  );
  tick();
  tokenOf(write([notice("Second")]));
  tick();
  write([{ action: "answer", number: question, text: "The first" }], { authority: "human" });
  tick();
  write([{ action: "close", number: question, answer: "The first" }]);
  const { records } = readPulseRecords(store);
  const board = shown(records);
  expect(board).toHaveLength(2);
  expect(board.join()).toContain('"done"');
  const half = Math.floor(records.length / 2);
  for (const other of [
    records.toReversed(),
    [...records.slice(half), ...records.slice(0, half)],
    [...records, ...records],
  ]) {
    expect(shown(other)).toEqual(board);
  }
});

test("2. a number is not used again, and a displaced item stays addressable", () => {
  const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
  const raise = (m: Machine, summary: string): string => {
    tick();
    return on(m.root, m.device, () => tokenOf(write([notice(summary)])));
  };
  const first = raise(a, "First");
  deliver(a, b);
  const onA = raise(a, "Raised on a");
  const onB = raise(b, "Raised on b");
  expect(onB).toBe(onA);
  deliver(a, b);
  tick();
  const store = openStore(b);
  expect(
    on(b.root, b.device, () => pulseRenumberDisplaced(store, undefined, null, PULSE_HOST_FACTS)),
  ).toBe(1);
  const items = [...foldPulse(readPulseRecords(store).records, { now: clock }).items.values()];
  const numbers = items.map((item) => item.number);
  expect(new Set(numbers).size).toBe(3);
  const displaced = items.find((item) => item.fields.summary === "Raised on b")!;
  expect(displaced.was).toBe(onA);
  // The token it had lists it beside the item that holds the number.
  const read = on(b.root, b.device, () =>
    pulseRead(
      { view: viewWith(), caller: callerAs("agent"), configPath: defaultConfigPath() },
      { tokens: [onA] },
    ),
  );
  expect(JSON.stringify(read)).toContain("Raised on b");
  const next = raise(b, "After the renumber");
  expect([first, ...numbers]).not.toContain(next);
});

describe("3. only a board write appends, to the store it was decided from", () => {
  /** The records `run` adds to the store of `env`. */
  const added = (env: StoreEnv, run: () => unknown): string[] => {
    const before = new Set(boardRecords(env.storeRoot));
    run();
    return boardRecords(env.storeRoot).filter((record) => !before.has(record));
  };

  test("a write appends to the shared partition, a read, a refresh and a repeated write do not", () => {
    const { env, store } = machine();
    const raise = { ...notice("Once"), key: "one-key" };
    const records = added(env, () => write([raise]));
    expect(records.length).toBeGreaterThan(0);
    expect(records.every((record) => record.startsWith("shared "))).toBe(true);
    expect(added(env, () => write([raise]))).toEqual([]);
    const view = viewWith();
    expect(
      added(env, () => {
        pulseRead(
          { view, caller: callerAs("agent"), configPath: defaultConfigPath() },
          { scope: "all" },
        );
        refreshPulse(store, { view, now: Date.now });
      }),
    ).toEqual([]);
  });

  test("a private text and an act of the owner by an agent are refused, and nothing is appended", () => {
    const { env } = machine();
    const token = tokenOf(write([notice("For the owner to end")]));
    for (const change of [
      notice("Open <private>hidden</private>"),
      { action: "close", number: token } as const,
    ]) {
      let answer: PulseWriteAnswer | undefined;
      expect(added(env, () => (answer = write([change])))).toEqual([]);
      expect(answer).toMatchObject({ status: "refused" });
    }
  });

  test("a frozen store gets nothing, and a held migration gate changes no vault file", async () => {
    const { env } = machine();
    holdMigrationGate(env.vault, "promise-run");
    leave.push(() => releaseMigrationGate(env.vault, "promise-run"));
    const vault = treeSnapshot(env.vault, { mtime: true });
    expect(added(env, () => write([notice("While the vault moves")]))).not.toEqual([]);
    expect(treeSnapshot(env.vault, { mtime: true })).toEqual(vault);
    releaseMigrationGate(env.vault, "promise-run");
    const freezer = await openPolicy({
      vault: env.vault,
      configPath: env.configPath,
      deviceProvider: () => "dev-a",
    }).freeze();
    freezer.freezeVault({ agent: "@operator", reason: "hold" });
    const before = boardRecords(env.storeRoot);
    let outcome = "";
    try {
      outcome = JSON.stringify(write([notice("Too late")]));
    } catch (err) {
      outcome = String(err);
    }
    expect(outcome).toContain("frozen");
    expect(boardRecords(env.storeRoot)).toEqual(before);
  });
});

test("4. a snapshot is written from a whole read or not at all", () => {
  const { env, store } = machine();
  write([notice("Kept")]);
  const whole = readPulseSnapshot(store);
  expect(JSON.stringify(whole)).toContain("Kept");
  const [shard] = listShards(partitionDir(env.storeRoot, "shared"), { stream: "pulse" });
  rmSync(shard!.path);
  mkdirSync(shard!.path);
  tick();
  const { incomplete } = refreshPulse(store, { view: viewWith(), now: Date.now });
  expect(incomplete).toEqual([shard!.rel]);
  expect(readPulseSnapshot(store)).toEqual(whole);
});

describe("5. the change command stays out of the way of a write", () => {
  const host = (
    calls: string[],
    during: () => Promise<void> = async () => undefined,
  ): PulseDispatcherHost => ({
    pid: 4_000_000,
    alive: () => true,
    startIdentity: () => "started",
    liveness: () => "alive",
    onStop: () => () => undefined,
    runCommand: async (request) => {
      calls.push(request.input);
      await during();
      return {
        status: 0,
        signal: null,
        timedOut: false,
        error: null,
        truncated: false,
        stdout: "",
        stderr: "",
        stopFailure: null,
      };
    },
    stopCommandTree: () => null,
  });

  test("a start that fails leaves the write recorded once and the queue waiting, and is logged", () => {
    const { env, store } = machine();
    write([notice("The baseline")]);
    const before = boardRecords(env.storeRoot);
    let starts = 0;
    const broken = viewWith();
    const view: PulseViewOperations = {
      ...broken,
      launch: {
        ...broken.launch,
        spawnSelfDetached: () => {
          starts += 1;
          throw new Error("no process");
        },
      },
    };
    const answer = write([notice("Recorded all the same")], { view });
    expect(answer).toMatchObject({ status: "ok", results: [{ outcome: "recorded" }] });
    expect(answer).not.toHaveProperty("board_error");
    expect(starts).toBeGreaterThan(0);
    expect(boardRecords(env.storeRoot)).toHaveLength(before.length + 1);
    const files = boardFiles(store);
    expect(files["trigger-pending.json"]).toContain("Recorded all the same");
    expect(files["trigger.log"]).toContain("could not start the change command dispatcher");
    expect(files["trigger.log"]).toContain("no process");
  });

  test("close changes make one call, and a second dispatcher leaves the queue to the first", async () => {
    const { store } = machine();
    write([notice("The baseline")]);
    for (const summary of ["One change", "Another change"]) {
      tick();
      write([notice(summary)]);
    }
    setSystemTime();
    const run = (
      calls: string[],
      pid?: number,
      during: () => Promise<void> = async () => undefined,
    ): Promise<number> =>
      runPulseDispatcher(store, {
        now: Date.now,
        host: { ...host(calls, during), ...(pid === undefined ? {} : { pid }) },
        settings: viewWith().host,
      });
    const calls: string[] = [];
    const late: string[] = [];
    // A change that comes while the first command runs waits in the queue,
    // and the second dispatcher starts beside it.
    const first = run(calls, undefined, async () => {
      if (calls.length !== 1) return;
      tick();
      write([notice("While it runs")], { view: viewWith({ alive: () => true }) });
      setSystemTime();
      expect(await run(late, 4_000_001)).toBe(0);
    });
    expect(await first).toBe(0);
    expect(late).toEqual([]);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("One change");
    expect(calls[0]).toContain("Another change");
    expect(calls[1]).toContain("While it runs");
  });
});

describe("6. host values come from the caller", () => {
  test("a missing member is refused by name before any effect", () => {
    const { env, store } = machine();
    const before = boardRecords(env.storeRoot);
    const whole = viewWith();
    const { refreshPage: _page, ...noPage } = whole;
    const { deviceId: _device, ...noDevice } = whole.host;
    for (const [view, member] of [
      [noPage, "refreshPage"],
      [{ ...whole, host: noDevice }, "deviceId"],
    ] as const) {
      expect(() => write([notice("Never")], { view: view as PulseViewOperations })).toThrow(member);
    }
    expect(boardRecords(env.storeRoot)).toEqual(before);
    expect(readPulseSnapshot(store)).toBeNull();
  });

  test("the environment of the caller decides, not the one of the process", () => {
    machine();
    const child = { [SESSION_ROLE]: "child" };
    expect(write([notice("From a child")], { view: viewWith({ env: () => child }) })).toMatchObject(
      {
        status: "refused",
        reason: "child-session",
      },
    );
    const saved = process.env[SESSION_ROLE];
    leave.push(() => {
      if (saved === undefined) delete process.env[SESSION_ROLE];
      else process.env[SESSION_ROLE] = saved;
    });
    process.env[SESSION_ROLE] = "child";
    expect(write([notice("Not a child")], { view: viewWith({ env: () => ({}) }) })).toMatchObject({
      status: "ok",
    });
  });
});

test("the page of the module names these promises", () => {
  const page = join(import.meta.dir, "../../docs/modules/core/pulse.md");
  expect(existsSync(page)).toBe(true);
  expect(readFileSync(page, "utf8").match(/^\d+\. /gm)).toHaveLength(7);
});
