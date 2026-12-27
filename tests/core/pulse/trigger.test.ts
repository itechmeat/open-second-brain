import { machineCommand } from "../../../src/core/paths/index.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The change command's configuration, queue and payload (design D7; spec
 * `pulse-trigger` "The change command is set only by the operator of
 * the machine", "The operator sets the time limit and the batching
 * window", "The command receives one JSON document per batch", "Change
 * times are the times the changes took effect", "The first snapshot on a
 * machine is a baseline", "Synced changes fire on every machine that has
 * a command").
 *
 * No dispatcher process starts here: a test that queues writes the
 * liveness file naming this process with a fresh beat first, which counts
 * as a running dispatcher, and runs the dispatcher loop in this process
 * when it needs a call. The detached starts are in
 * `trigger-dispatch.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

import {
  PULSE_SNAPSHOT_SCHEMA,
  PULSE_STREAM,
  PULSE_TRIGGER_SCHEMA,
} from "../../../src/core/pulse/constants.ts";
import { pulseDispatcherHost } from "../../../src/core/runtime/pulse-command.ts";
import { adoptPulseGroup } from "../../../src/core/pulse/adopt.ts";
import { recordMs } from "../../../src/core/pulse/fold.ts";
import {
  pulseWrite,
  type PulseCaller,
  type PulseWriteInput,
} from "../../../src/core/pulse/handler.ts";
import { pulseMarkSeen } from "../../../src/core/pulse/seen.ts";
import { pulseSnapshotPath, refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import {
  appendPulseTriggerLog,
  namedQueueChanges,
  pulseTriggerFiles,
} from "../../../src/core/pulse/trigger.ts";
import {
  pulseCommandFailure,
  runPulseDispatcher,
  testPulseCommand,
} from "../../../src/core/pulse/trigger-run.ts";
import type {
  PulseItemChange,
  PulseProjectChange,
  PulseSnapshot,
  PulseTriggerQueue,
} from "../../../src/core/pulse/types.ts";
import {
  resolvePulseCommand,
  resolvePulseCommandTimeoutMs,
  resolvePulseCommandWindowMs,
} from "../../../src/core/config.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { processAlive } from "../../../src/core/runtime/process-alive.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { bodyChecksum } from "../../../src/core/store-engine/index.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { CHANGE_TEXT, SPOKEN_TEXT, withChangeText } from "./fixtures/change-text.ts";
import {
  answerRec,
  claimAndItem,
  closeRec,
  editRec,
  itemRec,
  numberRec,
  ref,
  slotRec,
} from "./fixtures/records.ts";
import { putRecords } from "./fixtures/machines.ts";
import { commandCalls, commandLine, writeMachineConfig } from "./fixtures/trigger.ts";
import { repoProject } from "./fixtures/project.ts";
import { PULSE_HOST_FACTS } from "../../../src/core/maintenance/pulse-operations.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const DEVICE = "dev-a";
const stores: TestStore[] = [];
let store: TestStore;
let handle: StoreHandle;
let parent: string;
let config: string;
let out: string;

beforeEach(() => {
  store = makeTestStore("o2b-pulse-trigger-");
  stores.push(store);
  handle = openStore({ root: store.root, device: DEVICE });
  parent = dirname(store.root);
  config = join(parent, "config.yaml");
  out = join(parent, "calls.jsonl");
  writeMachineConfig(config, {});
});
afterEach(() => {
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const caller = {
  project: repoProject("alpha"),
  agent: "agent-1",
  // A session of its own: its work lines are kept per session (design D11).
  session: "trigger-session",
  authority: "agent",
} as const;

function write(input: PulseWriteInput, by: PulseCaller = caller): void {
  const answer = withDeviceId(DEVICE, () =>
    pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller: by, configPath: config },
      withChangeText(input),
    ),
  );
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
}

const raise = (summary: string): void =>
  write({ changes: [{ action: "raise", kind: "question", summary, waiting: "blocked" }] });

const files = () => pulseTriggerFiles(handle);

/** The liveness file naming this process with a fresh beat: a dispatcher runs, none starts. */
function holdDispatcher(): void {
  mkdirSync(dirname(files().state), { recursive: true });
  writeFileSync(
    files().state,
    JSON.stringify({ pid: process.pid, started: null, beat_at: new Date().toISOString() }),
  );
}

interface Queue {
  readonly schema: number;
  readonly previous_change_at: string | null;
  readonly first_queued_at: string;
  readonly changes: ReadonlyArray<PulseItemChange>;
  readonly line_changes: ReadonlyArray<Record<string, unknown>>;
  readonly project_changes: ReadonlyArray<PulseProjectChange>;
}

const queue = (): Queue => JSON.parse(readFileSync(files().pending, "utf8")) as Queue;

const onDisk = (): PulseSnapshot =>
  JSON.parse(readFileSync(pulseSnapshotPath(handle), "utf8")) as PulseSnapshot;

const log = (): string => (existsSync(files().log) ? readFileSync(files().log, "utf8") : "");

const refresh = (now: number = Date.now()) =>
  refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: () => now, configPath: config });

const streamDir = (root: string): string => join(partitionDir(root, "shared"), PULSE_STREAM);

/** Every record of the board this machine holds, in fold order. */
const boardRecords = () =>
  [...readStreamRecords(store.root, "shared", { stream: PULSE_STREAM }).records].sort((a, b) =>
    a.hlc < b.hlc ? -1 : a.hlc > b.hlc ? 1 : 0,
  );

const dispatch = (): Promise<number> =>
  runPulseDispatcher(handle, {
    configPath: config,
    now: Date.now,
    host: pulseDispatcherHost(),
    settings: PULSE_HOST_FACTS,
  });

/** With a command that records to `out`, after one seeding write: the baseline. */
function withCommand(extra: Readonly<Record<string, string>> = {}): void {
  writeMachineConfig(config, {
    pulse_command: commandLine(out),
    pulse_command_window_ms: "0",
    ...extra,
  });
  raise("seed");
}

describe("the machine config keys", () => {
  const ENV_NAMES = [
    "OPEN_SECOND_BRAIN_PULSE_COMMAND",
    "OPEN_SECOND_BRAIN_PULSE_COMMAND_TIMEOUT_MS",
    "OPEN_SECOND_BRAIN_PULSE_COMMAND_WINDOW_MS",
  ];

  test("are read from the config file and nothing from the environment", () => {
    const saved = ENV_NAMES.map((name) => [name, process.env[name]] as const);
    for (const name of ENV_NAMES) process.env[name] = "1000";
    try {
      expect(resolvePulseCommand(config)).toBeUndefined();
      expect(resolvePulseCommandTimeoutMs(config)).toBe(30000);
      expect(resolvePulseCommandWindowMs(config)).toBe(2000);
      writeMachineConfig(config, {
        pulse_command: "render-board --now",
        pulse_command_timeout_ms: "100",
        pulse_command_window_ms: "0",
      });
      expect(resolvePulseCommand(config)).toBe(machineCommand("render-board --now"));
      expect(resolvePulseCommandTimeoutMs(config)).toBe(100);
      expect(resolvePulseCommandWindowMs(config)).toBe(0);
      writeMachineConfig(config, { pulse_command: "  " });
      expect(resolvePulseCommand(config)).toBeUndefined();
    } finally {
      for (const [name, value] of saved) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  test.each([
    ["pulse_command_timeout_ms", resolvePulseCommandTimeoutMs, 100, 600000, 30000],
    ["pulse_command_window_ms", resolvePulseCommandWindowMs, 0, 60000, 2000],
  ] as const)(
    "%s takes its range edges and replaces anything else by its default",
    (key, resolve, min, max, fallback) => {
      for (const edge of [min, max]) {
        writeMachineConfig(config, { [key]: String(edge) });
        expect(resolve(config)).toBe(edge);
      }
      for (const bad of ["5", "700000", "-1", "x", "1.5"]) {
        if (bad === "5" && min === 0) continue; // 5 is inside the window's range
        writeMachineConfig(config, { [key]: bad });
        const ignored: string[] = [];
        expect(resolve(config, (raw) => ignored.push(raw))).toBe(fallback);
        expect(ignored).toEqual([bad]);
      }
    },
  );

  test("o2b brain settings set refuses pulse_command and writes no settings record", async () => {
    const settingShards = () =>
      listShards(partitionDir(store.root, "shared"), { stream: "settings" }).length;
    const before = settingShards();
    const result = await runCli(["brain", "settings", "set", "pulse_command", "x"], {
      env: {
        [STORE_ROOT_ENV]: store.root,
        O2B_DEVICE_ID: DEVICE,
        HOME: join(parent, "home"),
        XDG_STATE_HOME: join(parent, "state"),
        LOCALAPPDATA: join(parent, "local"),
        OPEN_SECOND_BRAIN_CONFIG: config,
      },
    });
    expect(result.returncode).not.toBe(0);
    expect(result.stderr).toContain("pulse_command");
    expect(settingShards()).toBe(before);
  });
});

describe("no command configured", () => {
  test("a board change queues nothing and starts nothing", () => {
    raise("seed");
    raise("Which database?");
    expect(existsSync(files().pending)).toBe(false);
    expect(existsSync(files().state)).toBe(false);
  });
});

describe("the queue", () => {
  test("a batch starts with the replaced snapshot's last change and now; later changes append", () => {
    withCommand();
    holdDispatcher();
    const previous = onDisk().last_change_at;
    expect(previous).not.toBeNull();
    const before = Date.now();
    raise("first");
    const after = Date.now();
    const started = queue();
    expect(started.schema).toBe(2);
    expect(started.previous_change_at).toBe(previous);
    const queuedAt = Date.parse(started.first_queued_at);
    expect(queuedAt).toBeGreaterThanOrEqual(before);
    expect(queuedAt).toBeLessThanOrEqual(after);
    expect(started.changes.map((c) => [c.op, c.summary])).toEqual([["raised", "first"]]);

    raise("second");
    const appended = queue();
    expect(appended.previous_change_at).toBe(previous);
    expect(appended.first_queued_at).toBe(started.first_queued_at);
    expect(appended.changes.map((c) => c.summary)).toEqual(["first", "second"]);
  });

  test("a queue file that does not parse is replaced and named in the log", () => {
    withCommand();
    holdDispatcher();
    raise("first");
    writeFileSync(files().pending, "{ not json");
    const previous = onDisk().last_change_at;
    raise("second");
    expect(queue().changes.map((c) => c.summary)).toEqual(["second"]);
    expect(queue().previous_change_at).toBe(previous);
    expect(log()).toContain("trigger-pending.json");
  });

  // A file that cannot be read is not a corrupt one: its content may be
  // the whole batch, so it is left in place by the refresh and by the
  // dispatcher, the failure is named in the log, and nothing runs.
  test.skipIf(CHMOD_CANNOT_DENY)(
    "a queue file that cannot be read is left as it is, the failure is logged, and nothing runs",
    async () => {
      withCommand();
      holdDispatcher();
      raise("first");
      const before = readFileSync(files().pending, "utf8");
      chmodSync(files().pending, 0o000);
      try {
        // The refresh: the change is not queued over a file it cannot read.
        raise("second");
        expect(readFailureLines()).toHaveLength(1);
        expect(readFailureLines()[0]).toContain("left it as it is");
        // The dispatcher: it removes only its own liveness file and ends.
        expect(await dispatch()).toBe(0);
        expect(readFailureLines()).toHaveLength(2);
        expect(readFailureLines()[1]).toContain("ran nothing");
        expect(existsSync(files().state)).toBe(false);
        expect(commandCalls(out)).toHaveLength(0);
      } finally {
        chmodSync(files().pending, 0o600);
      }
      // The queue is the one written before the failure, whole.
      expect(readFileSync(files().pending, "utf8")).toBe(before);
    },
  );

  test("work lines are listed apart from the item changes", () => {
    withCommand();
    holdDispatcher();
    write({ lines: { now: "migrating the index", recent: ["wrote the plan"], next: ["review"] } });
    expect(queue().changes).toEqual([]);
    expect(queue().line_changes).toEqual([
      expect.objectContaining({
        project: "alpha",
        now: "migrating the index",
        recent: ["wrote the plan"],
        next: ["review"],
        origin: "local",
      }),
    ]);
  });

  test("a baseline queues nothing and starts no dispatcher", () => {
    writeMachineConfig(config, { pulse_command: commandLine(out) });
    raise("on a fresh store");
    expect(existsSync(pulseSnapshotPath(handle))).toBe(true);
    expect(existsSync(files().pending)).toBe(false);
    expect(existsSync(files().state)).toBe(false);
    rmSync(pulseSnapshotPath(handle));
    expect(refresh().rebuilt).toBe(true);
    expect(existsSync(files().pending)).toBe(false);
    expect(existsSync(files().state)).toBe(false);
  });

  test("a rebuild whose snapshot write failed queues nothing; the next written one queues once", () => {
    withCommand();
    holdDispatcher();
    const path = pulseSnapshotPath(handle);
    const old = readFileSync(path, "utf8");
    rmSync(path);
    mkdirSync(path);
    raise("during the failure");
    expect(existsSync(files().pending)).toBe(false);

    rmSync(path, { recursive: true });
    writeFileSync(path, old);
    expect(refresh().changes.changes).toHaveLength(1);
    expect(queue().changes.map((c) => [c.op, c.summary])).toEqual([
      ["raised", "during the failure"],
    ]);
    refresh();
    expect(queue().changes).toHaveLength(1);
  });

  test("a synced shard queues its change once, with origin sync", () => {
    withCommand();
    holdDispatcher();
    const other = makeTestStore("o2b-pulse-trigger-b-");
    stores.push(other);
    process.env[STORE_ROOT_ENV] = other.root;
    try {
      const answer = withDeviceId("dev-b", () =>
        pulseWrite(
          {
            view: PULSE_VIEW_OPERATIONS,
            caller: { ...caller, agent: "agent-b" },
            configPath: defaultConfigPath(),
          },
          withChangeText({ changes: [{ action: "raise", kind: "notice", summary: "from dev-b" }] }),
        ),
      );
      expect(answer.status).toBe("ok");
    } finally {
      process.env[STORE_ROOT_ENV] = store.root;
    }
    cpSync(join(streamDir(other.root), "dev-b"), join(streamDir(store.root), "dev-b"), {
      recursive: true,
    });
    const shard = listShards(partitionDir(store.root, "shared"), { stream: PULSE_STREAM }).find(
      (s) => s.device === "dev-b",
    )!;
    const stamp = Math.max(statSync(shard.path).mtimeMs, statSync(shard.path).ctimeMs);

    expect(refresh(stamp + 3000).changes.changes).toHaveLength(1);
    expect(queue().changes).toEqual([
      expect.objectContaining({ op: "raised", summary: "from dev-b", origin: "sync" }),
    ]);
    refresh(stamp + 4000);
    refresh(stamp + 5000);
    expect(queue().changes).toHaveLength(1);
  });
});

const change = (at: string): PulseItemChange => ({
  op: "raised",
  token: "al14",
  previous_token: null,
  item: "01JD0000000000000000000000",
  kind: "question",
  project: "alpha",
  project_name: null,
  project_spoken_name: "alpha",
  actor: "agent",
  summary: "Which database?",
  waiting: "blocked",
  state: "open",
  origin: "local",
  at,
  id: "01JD0000000000000000000001",
  text: "Need your choice between the two schemas.",
  spoken_text: null,
  spoken: "Need your choice between the two schemas.",
  sentence_key: null,
  sentence_values: null,
  spoken_summary: null,
  language: null,
  details: null,
  changed: null,
  answer: null,
  reason: null,
});

/** The trigger log's lines that name a queue file that could not be read. */
function readFailureLines(): string[] {
  return log()
    .split("\n")
    .filter((line) => line.includes("could not read"));
}

/** A folder at the config path: the config is present and cannot be read. */
function makeConfigUnreadable(): void {
  rmSync(config, { force: true });
  mkdirSync(config);
}

/** The trigger log's lines that name a config that could not be read. */
function failureLines(): string[] {
  return log()
    .split("\n")
    .filter((line) => line.includes("could not be read"));
}

describe("a machine config that cannot be read", () => {
  test("a queued batch survives a dispatcher run and a refresh, the failure is logged once, and the batch is delivered once the config reads again", async () => {
    withCommand();
    holdDispatcher();
    writeFileSync(
      files().pending,
      JSON.stringify({
        schema: 2,
        previous_change_at: null,
        first_queued_at: new Date(0).toISOString(),
        changes: [change("2026-11-02T09:01:00.000Z")],
        line_changes: [],
      }),
    );
    makeConfigUnreadable();
    // The dispatcher ends without running or removing anything.
    expect(await dispatch()).toBe(0);
    expect(queue().changes).toHaveLength(1);
    expect(existsSync(files().state)).toBe(false);
    expect(failureLines()).toHaveLength(1);
    expect(failureLines()[0]).toContain("left the queue");

    // A synced change reaches the board while the config stays unreadable:
    // the refresh queues it, starts no dispatcher and removes nothing.
    const other = makeTestStore("o2b-pulse-trigger-c-");
    stores.push(other);
    process.env[STORE_ROOT_ENV] = other.root;
    try {
      const answer = withDeviceId("dev-b", () =>
        pulseWrite(
          {
            view: PULSE_VIEW_OPERATIONS,
            caller: { ...caller, agent: "agent-b" },
            configPath: defaultConfigPath(),
          },
          withChangeText({ changes: [{ action: "raise", kind: "notice", summary: "from dev-b" }] }),
        ),
      );
      expect(answer.status).toBe("ok");
    } finally {
      process.env[STORE_ROOT_ENV] = store.root;
    }
    cpSync(join(streamDir(other.root), "dev-b"), join(streamDir(store.root), "dev-b"), {
      recursive: true,
    });
    const shard = listShards(partitionDir(store.root, "shared"), { stream: PULSE_STREAM }).find(
      (s) => s.device === "dev-b",
    )!;
    const stamp = Math.max(statSync(shard.path).mtimeMs, statSync(shard.path).ctimeMs);
    expect(refresh(stamp + 3000).changes.changes).toHaveLength(1);
    refresh(stamp + 4000);
    expect(queue().changes.map((c) => c.summary)).toEqual(["Which database?", "from dev-b"]);
    expect(existsSync(files().state)).toBe(false);
    expect(commandCalls(out)).toHaveLength(0);
    expect(failureLines()).toHaveLength(1);

    // The config reads again: the next dispatcher serves the whole queue once.
    rmSync(config, { recursive: true });
    writeMachineConfig(config, {
      pulse_command: commandLine(out),
      pulse_command_window_ms: "0",
    });
    expect(await dispatch()).toBe(0);
    expect(commandCalls(out)).toHaveLength(1);
    expect(commandCalls(out)[0]!.changes.map((c) => c["summary"])).toEqual([
      "Which database?",
      "from dev-b",
    ]);
    expect(existsSync(files().pending)).toBe(false);
    expect(failureLines()).toHaveLength(1);
  });
});

/**
 * The document the command receives for a queued batch with `previous` as
 * its previous change and one change at each of `ats`: the queue file is
 * written as a refresh writes it and drained by the dispatcher (after
 * {@link withCommand}, so no board write starts a dispatcher of its own).
 */
async function payloadOf(previous: string | null, ats: ReadonlyArray<string>) {
  holdDispatcher();
  writeFileSync(
    files().pending,
    JSON.stringify({
      schema: 2,
      previous_change_at: previous,
      first_queued_at: new Date(0).toISOString(),
      changes: ats.map(change),
      line_changes: [],
    }),
  );
  expect(await dispatch()).toBe(0);
  const calls = commandCalls(out);
  rmSync(out, { force: true });
  expect(calls).toHaveLength(1);
  return calls[0]!;
}

describe("the payload", () => {
  test("one raise: one document with schema 2 and one raised change of origin local, its record's id and text", async () => {
    withCommand();
    holdDispatcher();
    raise("Which database?");
    expect(await dispatch()).toBe(0);
    const calls = commandCalls(out);
    expect(calls).toHaveLength(1);
    const [payload] = calls;
    expect(payload).toMatchObject({
      schema: 2,
      event: "pulse-changed",
      store_id: handle.storeId,
      device: DEVICE,
      language: "en",
      line_changes: [],
      snapshot: pulseSnapshotPath(handle),
      counts: { groups: 1, open: 2, answered: 0, blocked: 2, stale: 0 },
    });
    expect(isAbsolute(payload!.snapshot!)).toBe(true);
    const raised = boardRecords().find(
      (r) => r.kind === "pulse-raise" && r.body["summary"] === "Which database?",
    )!;
    expect(payload!.changes).toEqual([
      {
        op: "raised",
        token: "al2",
        previous_token: null,
        item: raised.body["item"],
        kind: "question",
        project: "alpha",
        project_name: null,
        project_spoken_name: "alpha",
        actor: "agent",
        summary: "Which database?",
        waiting: "blocked",
        state: "open",
        origin: "local",
        at: new Date(recordMs(raised)).toISOString(),
        id: raised.id,
        text: CHANGE_TEXT,
        spoken_text: SPOKEN_TEXT,
        spoken: SPOKEN_TEXT,
        // The agent's own sentence: no key (change pulse-sentence-key).
        sentence_key: null,
        sentence_values: null,
        spoken_summary: null,
        // The write stated no tag (change pulse-writing-language).
        language: null,
        details: null,
        changed: null,
        answer: null,
        reason: null,
      },
    ]);
    expect(payload!.previous_change_at).not.toBeNull();
    expect(payload!.seconds_since_previous).toBeGreaterThanOrEqual(0);
    // The dispatcher took the queue and left no state behind.
    expect(existsSync(files().pending)).toBe(false);
    expect(existsSync(files().state)).toBe(false);
  });

  test("a time limit out of range runs with the default limit and is named in the log", async () => {
    withCommand({ pulse_command_timeout_ms: "5" });
    holdDispatcher();
    raise("with a bad limit");
    expect(await dispatch()).toBe(0);
    // A 5 ms limit would stop the command before it records anything.
    expect(commandCalls(out)).toHaveLength(1);
    expect(log()).toMatch(/pulse_command_timeout_ms.*"5"/);
  });

  test("seconds since the previous change count from the batch's earliest change", async () => {
    withCommand();
    expect(
      await payloadOf("2026-11-29T10:00:00.000Z", [
        "2026-11-29T10:06:00.000Z",
        "2026-11-29T10:05:30.000Z",
      ]),
    ).toMatchObject({
      previous_change_at: "2026-11-29T10:00:00.000Z",
      seconds_since_previous: 330,
    });
    // A synced change stamped before the previous change: never negative.
    expect(
      (await payloadOf("2026-11-29T10:05:00.000Z", ["2026-11-29T09:50:00.000Z"]))
        .seconds_since_previous,
    ).toBe(0);
    expect((await payloadOf(null, ["2026-11-29T10:05:30.000Z"])).seconds_since_previous).toBeNull();
  });
});

describe("the changes of schema 2 (design D15)", () => {
  test("two documents of two edits of one item carry different ids, each with its edit's text", async () => {
    withCommand();
    holdDispatcher();
    raise("Which database?");
    expect(await dispatch()).toBe(0);
    const texts = [
      "Deadline moved to Friday so the review fits.",
      "Deadline moved back to Thursday for the release.",
    ];
    for (const [i, text] of texts.entries()) {
      holdDispatcher();
      write({
        changes: [
          { action: "edit", number: "al2", deadline: `2026-12-0${i + 4}`, change_text: text },
        ],
      });
      // oxlint-disable-next-line no-await-in-loop -- one document per edit, in order
      expect(await dispatch()).toBe(0);
    }
    const edits = commandCalls(out)
      .slice(1)
      .map((p) => p.changes[0]!);
    const records = boardRecords().filter((r) => r.kind === "pulse-transition");
    expect(edits).toEqual([
      expect.objectContaining({ op: "edited", token: "al2", id: records[0]!.id, text: texts[0] }),
      expect.objectContaining({ op: "edited", token: "al2", id: records[1]!.id, text: texts[1] }),
    ]);
    expect(edits[0]!["id"]).not.toBe(edits[1]!["id"]);
  });

  test("an agent's silence on its two open items is one agent_stale project change, with no id and the boundary as its time (change pulse-causal-scope)", () => {
    withCommand();
    holdDispatcher();
    raise("Which database?");
    const raisedAt = Date.parse(onDisk().last_change_at!);
    refresh(raisedAt + 4 * 24 * 60 * 60 * 1000);
    expect(queue().changes.filter((c) => c.op === "stale")).toEqual([]);
    expect(queue().project_changes).toEqual([
      expect.objectContaining({
        op: "agent_stale",
        project: "alpha",
        agent: "agent-1",
        actor: "product",
        origin: "time",
        id: null,
        at: new Date(raisedAt + 3 * 24 * 60 * 60 * 1000).toISOString(),
        text: "agent-1 has given no news for three days on its open items in alpha.",
        // A fixed sentence is never spoken (change pulse-writing-language).
        spoken: null,
        language: null,
      }),
    ]);
  });

  test("a notice is never reported stale: the silent agent's question is, and the document counts it alone (change pulse-notices)", async () => {
    withCommand();
    holdDispatcher();
    write({
      changes: [
        {
          action: "raise",
          kind: "notice",
          summary: "Merged: the import fix",
          change_text: "The import fix is merged",
        },
      ],
    });
    // The raise is reported with its kind and its text.
    expect(queue().changes.filter((c) => c.summary === "Merged: the import fix")).toEqual([
      expect.objectContaining({ op: "raised", kind: "notice", text: "The import fix is merged" }),
    ]);
    expect(await dispatch()).toBe(0);
    const document = commandCalls(out).at(-1)!;
    expect(document.changes).toEqual([
      expect.objectContaining({ op: "raised", kind: "notice", text: "The import fix is merged" }),
    ]);
    holdDispatcher();
    const raisedAt = Date.parse(onDisk().last_change_at!);
    refresh(raisedAt + 4 * 24 * 60 * 60 * 1000);
    // The seeding question of the same agent is stale; the notice is not:
    // the agent's silence is told once, for the project (change
    // pulse-causal-scope), and no item change is made for it.
    expect(queue().changes).toEqual([]);
    expect(queue().project_changes.map((c) => [c.op, c.project, c.agent])).toEqual([
      ["agent_stale", "alpha", "agent-1"],
    ]);
    // The counts the document carries are the snapshot's: one stale item, two open ones.
    expect(onDisk().counts).toMatchObject({ open: 2, stale: 1 });
  });

  test("a notice marked seen on the page is one closed change with the fixed sentence of the mark", async () => {
    withCommand();
    holdDispatcher();
    write({ changes: [{ action: "raise", kind: "notice", summary: "Merged: the import fix" }] });
    expect(await dispatch()).toBe(0);
    holdDispatcher();
    const notice = onDisk().groups[0]!.items.find((i) => i.kind === "notice")!;
    const marked = withDeviceId(DEVICE, () =>
      pulseMarkSeen(
        handle,
        { view: PULSE_VIEW_OPERATIONS, configPath: config, agent: "owner" },
        { item: notice.id, seen: notice.diff.at(-1)!.id },
      ),
    );
    expect(marked).toEqual({ kind: "seen" });
    expect(queue().changes).toEqual([
      expect.objectContaining({
        op: "closed",
        kind: "notice",
        state: "done",
        item: notice.id,
        text: "Marked as seen by the owner on the page.",
      }),
    ]);
    expect(await dispatch()).toBe(0);
    expect(commandCalls(out).at(-1)!.changes).toEqual([
      expect.objectContaining({ op: "closed", text: "Marked as seen by the owner on the page." }),
    ]);
  });

  test("a previous snapshot that marks a notice stale and a next one that does not give no change", () => {
    withCommand();
    holdDispatcher();
    write({ changes: [{ action: "raise", kind: "notice", summary: "Merged: the import fix" }] });
    // The snapshot as an earlier release built it four days on: the notice marked stale.
    const earlier = onDisk();
    const marked = {
      ...earlier,
      counts: { ...earlier.counts, stale: earlier.counts.stale + 1 },
      groups: earlier.groups.map((g) => ({
        ...g,
        items: g.items.map((i) => (i.kind === "notice" ? { ...i, stale: true } : i)),
      })),
    };
    writeFileSync(pulseSnapshotPath(handle), JSON.stringify(marked));
    rmSync(files().pending, { force: true });
    // A change of the work lines makes the next rebuild.
    write({ lines: { now: "Working on the next step" } });
    const next = onDisk();
    const notice = next.groups[0]!.items.find((i) => i.kind === "notice")!;
    expect(notice.stale).toBe(false);
    const queued = queue();
    expect(queued.changes).toEqual([]);
    expect(queued.line_changes).toHaveLength(1);
  });

  test("a rename of letters is one letters_changed project change, silent, and no change per item (change pulse-causal-scope)", async () => {
    withCommand();
    holdDispatcher();
    raise("Which database?");
    expect(await dispatch()).toBe(0);
    write(
      { changes: [{ action: "rename", from: "al", letters: "ax" }] },
      { project: null, session: null, authority: "human" },
    );
    const rename = boardRecords().find((r) => r.kind === "pulse-rename")!;
    expect(queue().changes).toEqual([]);
    expect(
      queue().project_changes.map((c) => [
        c.op,
        c.project,
        c.previous_letters,
        c.letters,
        c.id,
        c.actor,
        c.text,
        c.spoken,
      ]),
    ).toEqual([
      [
        "letters_changed",
        "alpha",
        "al",
        "ax",
        rename.id,
        "owner",
        "The project's letters changed from al to ax.",
        null,
      ],
    ]);
    // The items keep the rename in their recent changes, and the page shows the new tokens.
    const items = onDisk().groups.find((g) => g.project === "alpha")!.items;
    expect(items.map((i) => [i.number, i.diff.at(-1)!.op, i.diff.at(-1)!.id])).toEqual([
      ["ax1", "renamed", rename.id],
      ["ax2", "renamed", rename.id],
    ]);
  });

  test("an adoption is one group_adopted project change, and no change per item of the old group (change pulse-causal-scope)", async () => {
    withCommand();
    holdDispatcher();
    // A group 2.2.0 named after the plain folder "notes".
    putRecords(
      { root: store.root, device: DEVICE },
      claimAndItem({ at: Date.now() - 60_000, project: "notes", summary: "an old question" })
        .records,
    );
    refresh();
    expect(await dispatch()).toBe(0);
    // Its item is open, so the owner allows its move into outside projects
    // (change pulse-project-names, D9, D10), then the folder writes.
    withDeviceId(DEVICE, () =>
      adoptPulseGroup(openStore({ root: store.root, device: DEVICE }), "notes", "outside", {
        agent: "owner",
      }),
    );
    write(
      { changes: [{ action: "raise", kind: "notice", summary: "from the folder" }] },
      { ...caller, project: "outside", folderKey: "notes" },
    );
    const adopt = boardRecords().find((r) => r.kind === "pulse-adopt")!;
    expect(queue().changes.map((c) => [c.op, c.token, c.previous_token, c.project])).toEqual([
      ["raised", "q1", null, "outside projects"],
    ]);
    expect(queue().project_changes).toEqual([
      expect.objectContaining({
        op: "group_adopted",
        project: "outside projects",
        group: "notes",
        letters: "q",
        id: adopt.id,
        actor: "owner",
        text: "The 2.2.0 group notes joined the project.",
        spoken: null,
      }),
    ]);
  });

  // An adoption that is still automatic: the first write of an agent adopts
  // with its own authority, and the adopted change names its record.
  test("the first write from a repository adopts its 2.2.0 group, one group_adopted change with the adoption's record", async () => {
    withCommand();
    holdDispatcher();
    // A group 2.2.0 named after the repository "my-app", with one open item.
    putRecords(
      { root: store.root, device: DEVICE },
      claimAndItem({ at: Date.now() - 60_000, project: "my-app", summary: "an old question" })
        .records,
    );
    refresh();
    expect(await dispatch()).toBe(0);
    holdDispatcher();
    write(
      { changes: [{ action: "raise", kind: "notice", summary: "from the repository" }] },
      { ...caller, project: repoProject("my-app") },
    );
    const adopt = boardRecords().find((r) => r.kind === "pulse-adopt")!;
    expect(adopt.body).toMatchObject({ old_key: "my-app", authority: "agent" });
    expect(queue().changes.map((c) => [c.op, c.summary, c.project])).toEqual([
      ["raised", "from the repository", "my-app"],
    ]);
    // The adoption the write owed is the agent's own (change pulse-spoken-name).
    expect(queue().project_changes).toEqual([
      expect.objectContaining({
        op: "group_adopted",
        project: "my-app",
        group: "my-app",
        id: adopt.id,
        actor: "agent",
        spoken: null,
      }),
    ]);
  });

  test("the first write from a folder whose 2.2.0 group holds closed items only moves it outside, one group_adopted change with the adoption's record", async () => {
    withCommand();
    holdDispatcher();
    const at = Date.now() - 60_000;
    const old = claimAndItem({ at, project: "notes", summary: "a closed question" });
    putRecords({ root: store.root, device: DEVICE }, [
      ...old.records,
      closeRec({ item: old.item, ref: ref(at + 1000), at: at + 1000 }),
    ]);
    refresh();
    expect(await dispatch()).toBe(0);
    holdDispatcher();
    write(
      { changes: [{ action: "raise", kind: "notice", summary: "from the folder" }] },
      { ...caller, project: "outside", folderKey: "notes" },
    );
    const adopt = boardRecords().find((r) => r.kind === "pulse-adopt")!;
    expect(adopt.body).toMatchObject({ old_key: "notes", outside: true, authority: "agent" });
    // The closed item the group carried makes no change of its own.
    expect(queue().changes.map((c) => [c.op, c.summary, c.project])).toEqual([
      ["raised", "from the folder", "outside projects"],
    ]);
    expect(queue().project_changes).toEqual([
      expect.objectContaining({
        op: "group_adopted",
        project: "outside projects",
        group: "notes",
        id: adopt.id,
        actor: "agent",
      }),
    ]);
  });

  test("a work line change names its session", () => {
    withCommand();
    holdDispatcher();
    write({ lines: { now: "migrating the index" } });
    expect(queue().line_changes).toEqual([
      expect.objectContaining({ project: "alpha", session: "trigger-session" }),
    ]);
  });
});

/** Wait until `check` holds, polling, at most `ms` milliseconds. */
async function waitUntil(check: () => boolean, ms: number): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error(`timed out after ${ms} ms`);
    // oxlint-disable-next-line no-await-in-loop -- a poll waits between its checks
    await Bun.sleep(20);
  }
}

/** The 2.2.0 item of {@link legacyQueue}: its id and its raise time. */
interface LegacyItem {
  readonly item: string;
  readonly at: number;
}

type LegacyChanges = ReadonlyArray<Record<string, unknown>>;

const MINUTE = 60_000;
const isoAt = (ms: number): string => new Date(ms).toISOString();

/** A change of the previous build's queue for an item of group `notes`, with `fields` over its defaults. */
const legacyChange = (fields: Record<string, unknown>): Record<string, unknown> => ({
  op: "edited",
  number: "1",
  previous_number: null,
  kind: "question",
  project: "notes",
  summary: "Old question",
  waiting: "blocked",
  state: "open",
  origin: "sync",
  ...fields,
});

/**
 * A 2.2.0 item numbered 1 in group `notes`, raised on another machine an
 * hour ago, the records `more` adds, and a queue of the previous build
 * naming its raise, a line change and `extra` item changes. The queued
 * raise carries `raiseAt` (`at`, the raise's time), as 2.2.0 wrote it.
 */
function legacyQueue(
  extra: LegacyChanges | ((old: LegacyItem) => LegacyChanges) = [],
  more: (old: LegacyItem) => ReadonlyArray<StoreRecord> = () => [],
  raiseAt: (old: LegacyItem) => number = ({ at }) => at,
) {
  const at = Date.now() - 60 * 60 * 1000;
  const old = claimAndItem({
    at,
    device: "dev-b",
    project: "notes",
    kind: "question",
    summary: "Old question",
  });
  const legacy: LegacyItem = { item: old.item, at };
  putRecords({ root: store.root, device: DEVICE }, [...old.records, ...more(legacy)]);
  refresh();
  const raisedAt = isoAt(raiseAt(legacy));
  const extras = typeof extra === "function" ? extra(legacy) : extra;
  mkdirSync(dirname(files().pending), { recursive: true });
  writeFileSync(
    files().pending,
    `${JSON.stringify({
      schema: 1,
      previous_change_at: null,
      first_queued_at: raisedAt,
      changes: [
        {
          op: "raised",
          number: "1",
          previous_number: null,
          kind: "question",
          project: "notes",
          summary: "Old question",
          waiting: "blocked",
          state: "open",
          origin: "sync",
          at: raisedAt,
        },
        ...extras,
      ],
      line_changes: [
        {
          project: "notes",
          now: "Old work line",
          recent: [],
          next: [],
          origin: "sync",
          at: raisedAt,
        },
      ],
    })}\n`,
  );
  return { item: old.item, raise: old.records[1]!, raisedAt };
}

/**
 * What an update from 2.2.0 leaves on this machine before any refresh of
 * the new build: the 2.2.0 item of {@link legacyQueue}, the snapshot of
 * schema 1 and the queue of schema 1 naming its raise and a line change,
 * with the command configured and no snapshot of schema 2 or index yet.
 */
function updateLeft() {
  writeMachineConfig(config, { pulse_command: commandLine(out), pulse_command_window_ms: "0" });
  const at = Date.now() - 60 * 60 * 1000;
  const old = claimAndItem({
    at,
    device: "dev-b",
    project: "notes",
    kind: "question",
    summary: "Old question",
  });
  putRecords({ root: store.root, device: DEVICE }, old.records);
  mkdirSync(dirname(files().pending), { recursive: true });
  writeFileSync(
    pulseSnapshotPath(handle),
    `${JSON.stringify({ schema: 1, store_id: handle.storeId, device: DEVICE, groups: [] })}\n`,
  );
  const raisedAt = isoAt(at);
  const queued = `${JSON.stringify({
    schema: 1,
    previous_change_at: null,
    first_queued_at: raisedAt,
    changes: [legacyChange({ op: "raised", at: raisedAt })],
    line_changes: [
      {
        project: "notes",
        now: "Old work line",
        recent: [],
        next: [],
        origin: "sync",
        at: raisedAt,
      },
    ],
  })}\n`;
  writeFileSync(files().pending, queued);
  return { item: old.item, raise: old.records[1]!, raisedAt, queued };
}

describe("a queue and a snapshot 2.2.0 left, met in either order", () => {
  test("a dispatcher before the first refresh leaves the queue untouched and delivers nothing; the dispatcher after it delivers every change", async () => {
    const left = updateLeft();
    holdDispatcher();
    expect(await dispatch()).toBe(0);
    expect(commandCalls(out)).toEqual([]);
    expect(readFileSync(files().pending, "utf8")).toBe(left.queued);
    // The first refresh replaces the snapshot of schema 1 and writes the index.
    holdDispatcher();
    refresh();
    expect(await dispatch()).toBe(0);
    const calls = commandCalls(out);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.changes).toEqual([
      expect.objectContaining({
        op: "raised",
        token: "1",
        item: left.item,
        at: left.raisedAt,
        id: left.raise.id,
      }),
    ]);
    expect(calls[0]!.line_changes).toEqual([
      expect.objectContaining({ project: "notes", now: "Old work line" }),
    ]);
    expect(log()).not.toContain("dropped");
    expect(existsSync(files().pending)).toBe(false);
  });
});

describe("a queue the previous build left (schema 1)", () => {
  test("its changes are delivered once in the shape of schema 2", async () => {
    withCommand();
    holdDispatcher();
    const { item, raise: raised, raisedAt } = legacyQueue();
    expect(await dispatch()).toBe(0);
    const calls = commandCalls(out);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.schema).toBe(2);
    expect(calls[0]!.changes).toEqual([
      {
        op: "raised",
        token: "1",
        previous_token: null,
        item,
        kind: "question",
        project: "notes",
        project_name: null,
        project_spoken_name: "notes",
        actor: "agent",
        summary: "Old question",
        waiting: "blocked",
        state: "open",
        origin: "sync",
        at: raisedAt,
        id: raised.id,
        text: "Raised by an earlier version.",
        spoken_text: null,
        // The record carries no sentence: an agent made it, so the
        // summary's first sentence is spoken, never the fixed one
        // (change pulse-writing-language).
        spoken: "Old question",
        sentence_key: "item.raised_by_earlier_version",
        sentence_values: {},
        spoken_summary: "Old question",
        language: null,
        details: null,
        changed: null,
        answer: null,
        reason: null,
      },
    ]);
    expect(calls[0]!.line_changes).toEqual([
      {
        project: "notes",
        project_name: null,
        project_spoken_name: "notes",
        session: null,
        now: "Old work line",
        recent: [],
        next: [],
        // A line change 2.2.0 queued carries no sentence (change pulse-spoken-text).
        text: null,
        spoken_text: null,
        spoken: null,
        language: null,
        origin: "sync",
        at: raisedAt,
      },
    ]);
    expect(log()).not.toContain("did not parse");
    // Delivered once: the queue is gone and a second dispatcher calls nothing.
    expect(existsSync(files().pending)).toBe(false);
    expect(await dispatch()).toBe(0);
    expect(commandCalls(out)).toHaveLength(1);
  });

  test("a board change queued over it keeps its changes, carried over once", async () => {
    withCommand();
    holdDispatcher();
    legacyQueue();
    raise("first");
    expect(queue().schema).toBe(2);
    expect(queue().changes.map((c) => [c.op, c.token, c.summary])).toEqual([
      ["raised", "1", "Old question"],
      ["raised", "al2", "first"],
    ]);
    expect(log()).not.toContain("did not parse");
    expect(await dispatch()).toBe(0);
    expect(commandCalls(out).flatMap((p) => p.changes.map((c) => c["summary"]))).toEqual([
      "Old question",
      "first",
    ]);
  });

  test("a change whose fields do not allow the new shape is dropped with one log line", async () => {
    withCommand();
    holdDispatcher();
    legacyQueue([
      // A number that names no item of the board.
      {
        op: "closed",
        number: "9",
        previous_number: null,
        kind: "notice",
        project: "notes",
        summary: "Gone",
        waiting: null,
        state: "done",
        origin: "sync",
        at: new Date().toISOString(),
      },
      // A change without its number.
      { op: "edited", kind: "notice", project: "notes", summary: "No number" },
    ]);
    expect(await dispatch()).toBe(0);
    const calls = commandCalls(out);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.changes.map((c) => c["summary"])).toEqual(["Old question"]);
    const dropped = log()
      .split("\n")
      .filter((line) => line.includes("earlier version"));
    expect(dropped).toHaveLength(1);
    expect(dropped[0]).toContain("dropped 2");
  });

  test("one queued answered change with two answers of the item in the snapshot is delivered with answer null", async () => {
    withCommand();
    holdDispatcher();
    const { item: answeredItem } = legacyQueue(
      ({ at }) => [legacyChange({ op: "answered", state: "answered", at: isoAt(at + 3 * MINUTE) })],
      ({ item, at }) => [
        // The first answer an earlier delivery already took; the second is
        // the round's answer the queue still holds. A positional match
        // would restore the first one.
        answerRec({ item, text: "Answer A.", at: at + MINUTE, device: DEVICE }),
        answerRec({ item, text: "Answer B.", at: at + 2 * MINUTE, device: DEVICE }),
      ],
    );
    expect(await dispatch()).toBe(0);
    const calls = commandCalls(out);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.changes.filter((c) => c.op === "answered")).toEqual([
      expect.objectContaining({
        summary: "Old question",
        item: answeredItem,
        answer: null,
        reason: null,
      }),
    ]);
  });

  test("a later answer stamped before the queued change restores no answer when the item's raise left the ten", async () => {
    withCommand();
    holdDispatcher();
    // Answer A the queue holds was delivered once and has left the ten.
    // The queue stamps its `at` with the item's `updated_at`, the time of
    // the known edit at minute 12. A later sync brings answer B at minute
    // 3 and the eight edits of minutes 4 to 11: the ten then hold B, the
    // eight edits and the edit of minute 12, and neither A nor the raise
    // is among them. One `answered` entry, one queued `answered` change,
    // and B's stamp is before the queue's `at` — yet B is the record of
    // another change: the item's history in the diff is provably
    // incomplete without its `raised` entry, so nothing is restored.
    const { item } = legacyQueue(
      ({ at }) => [
        legacyChange({ op: "answered", state: "answered", at: isoAt(at + 12 * MINUTE) }),
      ],
      ({ item, at }) => [
        answerRec({ item, text: "Answer A.", at: at + 2 * MINUTE, device: DEVICE }),
        editRec({
          item,
          at: at + 12 * MINUTE,
          device: DEVICE,
          fields: { deadline: "2026-12-20" },
        }),
        answerRec({ item, text: "Answer B.", at: at + 3 * MINUTE, device: DEVICE }),
        ...Array.from({ length: 8 }, (_, i) =>
          editRec({
            item,
            at: at + (4 + i) * MINUTE,
            device: DEVICE,
            fields: { deadline: `2026-12-0${i + 1}` },
          }),
        ),
      ],
    );
    expect(await dispatch()).toBe(0);
    const calls = commandCalls(out);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.changes.filter((c) => c.op === "answered")).toEqual([
      expect.objectContaining({ item, summary: "Old question", answer: null, reason: null }),
    ]);
  });

  test("one queued answered change and one answer of the item in the snapshot are delivered with that answer", async () => {
    withCommand();
    holdDispatcher();
    legacyQueue(
      ({ at }) => [legacyChange({ op: "answered", state: "answered", at: isoAt(at + 2 * MINUTE) })],
      ({ item, at }) => [
        answerRec({ item, text: "The only answer.", at: at + MINUTE, device: DEVICE }),
      ],
    );
    expect(await dispatch()).toBe(0);
    const calls = commandCalls(out);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.changes.filter((c) => c.op === "answered")).toEqual([
      expect.objectContaining({ summary: "Old question", answer: "The only answer." }),
    ]);
  });

  test("a queued change whose snapshot entry carries no authority is the agent's by the simple fallback, never the owner's", async () => {
    withCommand();
    holdDispatcher();
    const { item } = legacyQueue();
    // The snapshot on disk is one an earlier release wrote: its diff
    // entries name no authority, so none is restored from them.
    const legacy = JSON.parse(readFileSync(pulseSnapshotPath(handle), "utf8")) as Record<
      string,
      unknown
    >;
    for (const group of legacy["groups"] as Array<Record<string, unknown>>)
      for (const entry of (group["items"] as Array<Record<string, unknown>>).flatMap(
        (i) => i["diff"] as Array<Record<string, unknown>>,
      ))
        delete entry["authority"];
    writeFileSync(pulseSnapshotPath(handle), `${JSON.stringify(legacy)}\n`);
    expect(await dispatch()).toBe(0);
    const calls = commandCalls(out);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.changes).toEqual([
      expect.objectContaining({ op: "raised", item, actor: "agent" }),
    ]);
  });

  test("a lone answered entry stamped after the queued change restores no answer: the counts alone prove no identity", async () => {
    withCommand();
    holdDispatcher();
    // Answer A the queue holds was delivered once and has left the ten;
    // the edits that pushed it out left answer B the only `answered`
    // entry — stamped after the queued change's `at`, which is the item's
    // `updated_at` when 2.2.0 wrote the queue. One entry, one queued
    // change: the counts match, and still B is not the queued record.
    const { item } = legacyQueue(
      ({ at }) => [legacyChange({ op: "answered", state: "answered", at: isoAt(at + 2 * MINUTE) })],
      ({ item, at }) => [
        answerRec({ item, text: "Answer A.", at: at + MINUTE, device: DEVICE }),
        answerRec({ item, text: "Answer B.", at: at + 3 * MINUTE, device: DEVICE }),
        ...Array.from({ length: 9 }, (_, i) =>
          editRec({
            item,
            at: at + (4 + i) * MINUTE,
            device: DEVICE,
            fields: { deadline: `2026-12-0${(i % 9) + 1}` },
          }),
        ),
      ],
    );
    expect(await dispatch()).toBe(0);
    const calls = commandCalls(out);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.changes.filter((c) => c.op === "answered")).toEqual([
      expect.objectContaining({ item, summary: "Old question", answer: null, reason: null }),
    ]);
  });

  test("two queued edits of one item at one time carry the two edits' ids in order; one more is dropped with its log line", async () => {
    withCommand();
    holdDispatcher();
    let edits: StoreRecord[] = [];
    legacyQueue(
      ({ at }) => [0, 1, 2].map(() => legacyChange({ at: isoAt(at + MINUTE) })),
      ({ item, at }) => {
        // Two edits stamped in one millisecond: one ISO time, two records.
        edits = [0, 1].map((counter) =>
          editRec({
            item,
            at: at + MINUTE,
            counter,
            device: "dev-b",
            fields: { deadline: `2026-12-0${counter + 4}` },
          }),
        );
        return edits;
      },
    );
    expect(await dispatch()).toBe(0);
    const calls = commandCalls(out);
    expect(calls).toHaveLength(1);
    const delivered = calls[0]!.changes.filter((c) => c["op"] === "edited");
    expect(delivered.map((c) => [c["id"], c["at"], c["text"]])).toEqual([
      [edits[0]!.id, isoAt(recordMs(edits[0]!)), "Edited by an earlier version."],
      [edits[1]!.id, isoAt(recordMs(edits[1]!)), "Edited by an earlier version."],
    ]);
    const dropped = log()
      .split("\n")
      .filter((line) => line.includes("earlier version"));
    expect(dropped).toHaveLength(1);
    expect(dropped[0]).toContain("dropped 1");
  });

  // 2.2.0 queued `at` as the item's `updated_at`, the time of its newest
  // record of any kind, not of the record that made the change.
  test("a 2.2.0 raise queued at the item's later edit time takes the raise entry's id, time and text; a renumbered with no entry is dropped with its log line", async () => {
    withCommand();
    holdDispatcher();
    let edit: StoreRecord | undefined;
    const {
      item,
      raise: raised,
      raisedAt,
    } = legacyQueue(
      // A letters rename of 2.2.0: the item has no `renumbered` entry.
      () => [legacyChange({ op: "renumbered", previous_number: null })],
      ({ item: editedItem, at }) => {
        edit = editRec({
          item: editedItem,
          at: at + MINUTE,
          device: "dev-b",
          fields: { deadline: "2026-12-04" },
        });
        return [edit];
      },
      // Raised at T.0, edited at T.1 before one rebuild: 2.2.0 queued the
      // raise with the edit's time.
      ({ at }) => at + MINUTE,
    );
    expect(raisedAt).toBe(isoAt(recordMs(edit!)));
    expect(await dispatch()).toBe(0);
    const calls = commandCalls(out);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.changes).toEqual([
      {
        op: "raised",
        token: "1",
        previous_token: null,
        item,
        kind: "question",
        project: "notes",
        project_name: null,
        project_spoken_name: "notes",
        actor: "agent",
        summary: "Old question",
        waiting: "blocked",
        state: "open",
        origin: "sync",
        at: isoAt(recordMs(raised)),
        id: raised.id,
        text: "Raised by an earlier version.",
        spoken_text: null,
        // The record carries no sentence: an agent made it, so the
        // summary's first sentence is spoken, never the fixed one
        // (change pulse-writing-language).
        spoken: "Old question",
        sentence_key: "item.raised_by_earlier_version",
        sentence_values: {},
        spoken_summary: "Old question",
        language: null,
        details: null,
        changed: null,
        answer: null,
        reason: null,
      },
    ]);
    const dropped = log()
      .split("\n")
      .filter((line) => line.includes("earlier version"));
    expect(dropped).toHaveLength(1);
    expect(dropped[0]).toContain("dropped 1");
  });

  test("a carried summary and carried work lines have their line breaks collapsed as the board collapses them", async () => {
    withCommand();
    holdDispatcher();
    legacyQueue(
      [],
      () => [],
      ({ at }) => at,
    );
    const pending = JSON.parse(readFileSync(files().pending, "utf8")) as Queue;
    writeFileSync(
      files().pending,
      `${JSON.stringify({
        ...pending,
        changes: [{ ...pending.changes[0], summary: "Old\u2028question" }],
        line_changes: [
          {
            project: "notes",
            now: "One\u2029two",
            recent: ["Three\u0085four"],
            next: ["Five\u2028six"],
            origin: "sync",
            at: pending.first_queued_at,
          },
        ],
      })}\n`,
    );
    expect(await dispatch()).toBe(0);
    const calls = commandCalls(out);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.changes.map((c) => c["summary"])).toEqual(["Old question"]);
    expect(calls[0]!.line_changes).toEqual([
      {
        project: "notes",
        project_name: null,
        project_spoken_name: "notes",
        session: null,
        now: "One two",
        recent: ["Three four"],
        next: ["Five six"],
        text: null,
        spoken_text: null,
        spoken: null,
        language: null,
        origin: "sync",
        at: pending.first_queued_at,
      },
    ]);
    expect(JSON.stringify(calls[0])).not.toContain("\u2028");
    expect(log()).not.toContain("earlier version");
  });

  test("a displaced 2.2.0 spelling is delivered by the token the page shows, and the plain number by its holder", async () => {
    withCommand();
    holdDispatcher();
    let displaced = "";
    let raised: StoreRecord | undefined;
    legacyQueue(
      ({ at }) => [
        legacyChange({
          op: "raised",
          number: "1@dev-c",
          summary: "Displaced question",
          at: isoAt(at + 2 * MINUTE),
        }),
      ],
      ({ at }) => {
        // Another machine raised under 2.2.0 with the same number: its item lost it.
        const lost = ref(at + MINUTE);
        displaced = ref(at + 2 * MINUTE);
        raised = itemRec({
          ref: displaced,
          claim: lost,
          n: 1,
          at: at + 2 * MINUTE,
          device: "dev-c",
          project: "notes",
          summary: "Displaced question",
        });
        return [slotRec({ ref: lost, at: at + MINUTE, device: "dev-c" }), raised];
      },
    );
    expect(await dispatch()).toBe(0);
    const calls = commandCalls(out);
    expect(calls).toHaveLength(1);
    // The queue's own raise of number 1 names its holder alone while the
    // other has no number yet (design D2, D5).
    expect(calls[0]!.changes).toEqual([
      expect.objectContaining({ op: "raised", token: "1", summary: "Old question" }),
      expect.objectContaining({
        op: "raised",
        token: "1",
        previous_token: null,
        item: displaced,
        id: raised!.id,
        text: "Raised by an earlier version.",
      }),
    ]);
    expect(JSON.stringify(calls[0]!.changes)).not.toContain("dev-c");
    expect(log()).not.toContain("dropped");
  });

  test("a 2.2.0 renumber names its former displaced spelling as the page showed it", async () => {
    withCommand();
    holdDispatcher();
    let displaced = "";
    let numbered: StoreRecord | undefined;
    legacyQueue(
      ({ at }) => [
        legacyChange({
          op: "renumbered",
          number: "2.1",
          previous_number: "1@dev-c",
          summary: "Displaced question",
          at: isoAt(at + 11 * MINUTE),
        }),
      ],
      ({ at }) => {
        const lost = ref(at + MINUTE);
        const claim = ref(at + 10 * MINUTE);
        displaced = ref(at + 2 * MINUTE);
        numbered = numberRec({
          item: displaced,
          claim,
          n: 1,
          at: at + 11 * MINUTE,
          device: "dev-c",
        });
        return [
          slotRec({ ref: lost, at: at + MINUTE, device: "dev-c" }),
          itemRec({
            ref: displaced,
            claim: lost,
            n: 1,
            at: at + 2 * MINUTE,
            device: "dev-c",
            project: "notes",
            summary: "Displaced question",
          }),
          slotRec({ ref: claim, slot: 2, replaces: lost, at: at + 10 * MINUTE, device: "dev-c" }),
          numbered,
        ];
      },
    );
    expect(await dispatch()).toBe(0);
    const calls = commandCalls(out);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.changes).toEqual([
      // The queue's raise of 1 names its holder, as 2.2.0 meant it.
      expect.objectContaining({ op: "raised", token: "1", summary: "Old question" }),
      expect.objectContaining({
        op: "renumbered",
        token: "2.1",
        previous_token: "1",
        item: displaced,
        id: numbered!.id,
      }),
    ]);
    expect(JSON.stringify(calls[0]!.changes)).not.toContain("dev-c");
  });

  test("a queued plain 2.2.0 number names its holder, also within the seven days the board's resolver names two items by it", async () => {
    withCommand();
    holdDispatcher();
    // Another machine's item lost the number 1 and was numbered 2.1 under
    // 2.2.0 a minute ago: for seven days the board names both items by 1.
    const { item, raise: raised } = legacyQueue([], ({ at }) => {
      const lost = ref(at + MINUTE);
      const claim = ref(at + 10 * MINUTE);
      const displaced = ref(at + 2 * MINUTE);
      return [
        slotRec({ ref: lost, at: at + MINUTE, device: "dev-c" }),
        itemRec({
          ref: displaced,
          claim: lost,
          n: 1,
          at: at + 2 * MINUTE,
          device: "dev-c",
          project: "notes",
          summary: "Displaced question",
        }),
        slotRec({ ref: claim, slot: 2, replaces: lost, at: at + 10 * MINUTE, device: "dev-c" }),
        numberRec({ item: displaced, claim, n: 1, at: Date.now() - MINUTE, device: "dev-c" }),
      ];
    });
    expect(await dispatch()).toBe(0);
    const calls = commandCalls(out);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.changes).toEqual([
      expect.objectContaining({ op: "raised", token: "1", item, id: raised.id }),
    ]);
    expect(log()).not.toContain("dropped");
  });
});

describe("the time limit", () => {
  // At the limit the command and everything it started are stopped: on
  // POSIX its process group gets the kill signal (on Windows the tree is
  // ended with taskkill), so neither a child it left running nor a shell
  // that ignores the termination signal outlives the limit.
  //
  // Each run is bounded by the limit (300 ms) plus the settle grace
  // (1 s) after the stop, and every test here holds its run to under
  // five seconds: three times that bound, room for a loaded machine. The
  // regression is a stop that reached nothing the run waited for, which
  // left it open until the command's own 30 s ended.
  const posix = process.platform !== "win32";

  test.skipIf(!posix)(
    "a command that starts a background child is gone, child included, shortly after the limit",
    async () => {
      const pidFile = join(parent, "child.pid");
      writeMachineConfig(config, {
        pulse_command: `sleep 30 & echo $! > "${pidFile}"; sleep 30`,
        pulse_command_timeout_ms: "300",
      });
      const started = Date.now();
      const tested = await testPulseCommand(
        handle,
        config,
        pulseDispatcherHost(),
        PULSE_HOST_FACTS,
      );
      expect(Date.now() - started).toBeLessThan(5000);
      expect(tested).toMatchObject({ kind: "ran", run: { timedOut: true }, timeoutMs: 300 });
      const child = Number(readFileSync(pidFile, "utf8").trim());
      expect(child).toBeGreaterThan(0);
      await waitUntil(() => !processAlive(child), 2000);
    },
  );

  test.skipIf(!posix || Bun.which("setsid") === null)(
    "a process that left the command's group holding its output ends the run shortly after the limit",
    async () => {
      // The group kill cannot reach a process in a session of its own, and
      // "close" waits for every output pipe: the run settles a short grace
      // after the stop all the same.
      const pidFile = join(parent, "escaped.pid");
      writeMachineConfig(config, {
        pulse_command: `setsid sleep 30 & echo $! > "${pidFile}"; sleep 30`,
        pulse_command_timeout_ms: "300",
      });
      const started = Date.now();
      try {
        const tested = await testPulseCommand(
          handle,
          config,
          pulseDispatcherHost(),
          PULSE_HOST_FACTS,
        );
        expect(Date.now() - started).toBeLessThan(5000);
        expect(tested).toMatchObject({
          kind: "ran",
          run: { timedOut: true, status: null, error: null },
        });
      } finally {
        // A command that failed before writing the file leaves none: its own
        // failure, not a missing file, is what the run reports.
        if (existsSync(pidFile)) {
          const escaped = Number(readFileSync(pidFile, "utf8").trim());
          if (escaped > 0 && processAlive(escaped)) process.kill(escaped, "SIGKILL");
        }
      }
    },
  );

  test.skipIf(!posix)("a command that traps TERM ends at the limit", async () => {
    writeMachineConfig(config, {
      pulse_command: "trap '' TERM; sleep 30",
      pulse_command_timeout_ms: "300",
    });
    const started = Date.now();
    const tested = await testPulseCommand(handle, config, pulseDispatcherHost(), PULSE_HOST_FACTS);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(tested).toMatchObject({ kind: "ran", run: { timedOut: true, status: null } });
  });
});

describe("the sample change of `trigger test` (change pulse-spoken-name)", () => {
  test("carries the spoken name and the actor, its English sentence, silent, whatever language an earlier release stored", async () => {
    withCommand();
    holdDispatcher();
    raise("Which database?");
    appendRecord(handle, {
      partition: "shared",
      stream: "settings",
      kind: "setting-set",
      agent: "owner",
      body: { key: "pulse.language", value: "fr", authority: "human" },
    });
    holdDispatcher();
    raise("Another question");
    writeMachineConfig(config, { pulse_command: commandLine(out) });
    const tested = await testPulseCommand(handle, config, pulseDispatcherHost(), PULSE_HOST_FACTS);
    expect(tested.kind).toBe("ran");
    const [payload] = commandCalls(out);
    expect(payload!.event).toBe("pulse-test");
    // The compatibility value: the sample carries no tag.
    expect(payload!.language).toBe("en");
    const [sample] = payload!.changes;
    expect(sample).toMatchObject({
      project_spoken_name: "Example",
      actor: "agent",
      summary: "A sample change to test the change command",
      text: "A sample change to test the change command",
      // A fixed sentence is never spoken (change pulse-writing-language).
      spoken_text: null,
      spoken: null,
      sentence_key: "test.sample",
      language: null,
    });
  });
});

describe("captured output past its bound", () => {
  const posix = process.platform !== "win32";

  test.skipIf(!posix)("is reported as cut, never as a failure to start", async () => {
    writeMachineConfig(config, { pulse_command: "head -c 1100000 /dev/zero" });
    const tested = await testPulseCommand(handle, config, pulseDispatcherHost(), PULSE_HOST_FACTS);
    expect(tested).toMatchObject({
      kind: "ran",
      run: { status: 0, timedOut: false, error: null, truncated: true },
    });
    if (tested.kind === "ran") expect(pulseCommandFailure(tested.run, 1000)).toBeNull();

    // A run a signal ended after its output was cut is named by the signal.
    writeMachineConfig(config, { pulse_command: "head -c 1100000 /dev/zero; kill -KILL $$" });
    const killed = await testPulseCommand(handle, config, pulseDispatcherHost(), PULSE_HOST_FACTS);
    expect(killed).toMatchObject({ kind: "ran", run: { status: null, truncated: true } });
    if (killed.kind === "ran") {
      expect(pulseCommandFailure(killed.run, 1000)).toBe("pulse command stopped by signal SIGKILL");
    }
  });
});

describe("the trigger log", () => {
  test("keeps its last 200 lines", () => {
    for (let i = 0; i < 205; i++) appendPulseTriggerLog(handle, `line ${i}`);
    const lines = log().trimEnd().split("\n");
    expect(lines).toHaveLength(200);
    expect(lines[0]).toEndWith("line 5");
    expect(lines[199]).toEndWith("line 204");
  });
});

describe("the display name in the payload (change pulse-project-names, pulse-trigger)", () => {
  const inMyApp: PulseCaller = {
    ...caller,
    project: repoProject("my-app"),
    session: "my-app-session",
  };
  const CHANGE_KEYS = [
    "actor",
    "answer",
    "at",
    "changed",
    "details",
    "id",
    "item",
    "kind",
    "language",
    "op",
    "origin",
    "previous_token",
    "project",
    "project_name",
    "project_spoken_name",
    "reason",
    "sentence_key",
    "sentence_values",
    "spoken",
    "spoken_summary",
    "spoken_text",
    "state",
    "summary",
    "text",
    "token",
    "waiting",
  ];

  function nameProject(key: string, name: string): void {
    appendRecord(handle, {
      partition: "shared",
      stream: "settings",
      kind: "setting-entry",
      agent: "owner",
      body: {
        key: "pulse.project_names",
        entry: `${key} ${name}`,
        present: true,
        authority: "human",
      },
    });
  }

  test("a raise in a project with no name carries project_name null and every other field as before", () => {
    withCommand();
    holdDispatcher();
    raise("Which database?");
    const [change] = queue().changes.filter((c) => c.op === "raised");
    expect(change).toMatchObject({ project: "alpha", project_name: null });
    expect(Object.keys(change!).toSorted()).toEqual(CHANGE_KEYS);
  });

  test("an answered change and a line change of a named project carry its display name", async () => {
    withCommand();
    holdDispatcher();
    write(
      {
        changes: [
          { action: "raise", kind: "question", summary: "Which host?", waiting: "blocked" },
        ],
      },
      inMyApp,
    );
    nameProject("my-app", "My App");
    expect(await dispatch()).toBe(0);
    holdDispatcher();
    write(
      { changes: [{ action: "answer", number: "ma1", text: "The first one" }] },
      { project: null, session: null, authority: "human" },
    );
    write({ lines: { now: "Setting up the host" } }, inMyApp);
    expect(queue().changes.filter((c) => c.op === "answered")).toEqual([
      expect.objectContaining({ project: "my-app", project_name: "My App" }),
    ]);
    expect(queue().line_changes).toEqual([
      expect.objectContaining({
        project: "my-app",
        project_name: "My App",
        session: "my-app-session",
      }),
    ]);
  });

  test("outside projects carries null; a retention end queues no change", () => {
    withCommand();
    holdDispatcher();
    write(
      { changes: [{ action: "raise", kind: "notice", summary: "A one-off" }] },
      { ...caller, project: "outside" },
    );
    write(
      {
        changes: [
          { action: "raise", kind: "question", summary: "Closed soon", waiting: "blocked" },
        ],
      },
      inMyApp,
    );
    nameProject("my-app", "My App");
    expect(queue().changes.filter((c) => c.summary === "A one-off")).toEqual([
      expect.objectContaining({ project: "outside projects", project_name: null }),
    ]);
    write({ changes: [{ action: "close", number: "ma1" }] }, inMyApp);
    holdDispatcher();
    const closedAt = Date.parse(onDisk().last_change_at!);
    refresh(closedAt + 8 * 24 * 60 * 60 * 1000);
    // The archive is the board's housekeeping: the item left the board and no change was queued.
    expect(
      onDisk()
        .groups.flatMap((g) => g.items)
        .map((i) => i.summary),
    ).not.toContain("Closed soon");
    expect(queue().changes.filter((c) => c.op === "archived")).toEqual([]);
    expect(Object.keys(queue().changes[0]!).toSorted()).toEqual(CHANGE_KEYS);
  });

  /**
   * The queue as release 2.3.0 wrote it (schema 2, no `project_name`): a
   * raise of the item `item` of `my-app` and one of alpha's seed, the work
   * lines of a `my-app` session and of a project the board no longer holds.
   */
  function queueOf230(item: string, seed: string): void {
    const at = new Date(Date.now() - 60_000).toISOString();
    const raised = (id: string, project: string, summary: string, token: string) => ({
      op: "raised",
      token,
      previous_token: null,
      item: id,
      kind: "question",
      project,
      summary,
      waiting: "blocked",
      state: "open",
      origin: "local",
      at,
      id: null,
      text: CHANGE_TEXT,
    });
    const line = (project: string) => ({
      project,
      session: "my-app-session",
      now: "Setting up the host",
      recent: [],
      next: [],
      origin: "local",
      at,
    });
    mkdirSync(dirname(files().pending), { recursive: true });
    writeFileSync(
      files().pending,
      `${JSON.stringify({
        schema: 2,
        previous_change_at: null,
        first_queued_at: at,
        changes: [
          raised(item, "my-app", "Which host?", "ma1"),
          raised(seed, "alpha", "seed", "al1"),
        ],
        line_changes: [line("my-app"), line("gone")],
      })}\n`,
    );
  }

  const idOf = (summary: string): string =>
    boardRecords().find((r) => r.kind === "pulse-raise" && r.body["summary"] === summary)!.body[
      "item"
    ] as string;

  test("a queue 2.3.0 left gets project_name when it is dispatched: the name in force, else null", async () => {
    withCommand();
    holdDispatcher();
    write(
      {
        changes: [
          { action: "raise", kind: "question", summary: "Which host?", waiting: "blocked" },
        ],
      },
      inMyApp,
    );
    nameProject("my-app", "My App");
    refresh();
    queueOf230(idOf("Which host?"), idOf("seed"));
    holdDispatcher();
    expect(await dispatch()).toBe(0);
    const [payload] = commandCalls(out).slice(-1);
    expect(payload!.changes.map((c) => [c.project, c["project_name"]])).toEqual([
      ["my-app", "My App"],
      ["alpha", null],
    ]);
    // What a voice says for the group, filled for a queue a release
    // before the field queued, and who made each change: no record made
    // the queued entries of 2.3.0, so each is the product's.
    expect(payload!.changes.map((c) => [c["project_spoken_name"], c["actor"]])).toEqual([
      ["My App", "product"],
      ["alpha", "product"],
    ]);
    expect(payload!.line_changes.map((c) => [c["project"], c["project_name"]])).toEqual([
      ["my-app", "My App"],
      ["gone", null],
    ]);
    expect(payload!.line_changes.map((c) => c["project_spoken_name"])).toEqual(["My App", "gone"]);
  });

  test("a rebuild that queues behind a queue 2.3.0 left delivers every change with project_name", async () => {
    withCommand();
    holdDispatcher();
    write(
      {
        changes: [
          { action: "raise", kind: "question", summary: "Which host?", waiting: "blocked" },
        ],
      },
      inMyApp,
    );
    nameProject("my-app", "My App");
    refresh();
    queueOf230(idOf("Which host?"), idOf("seed"));
    holdDispatcher();
    write({ changes: [{ action: "edit", number: "ma1", deadline: "2026-12-24" }] }, inMyApp);
    expect(queue().changes.map((c) => c.op)).toEqual(["raised", "raised", "edited"]);
    expect(await dispatch()).toBe(0);
    const [payload] = commandCalls(out).slice(-1);
    expect(payload!.changes.map((c) => [c.op, c.project, c["project_name"]])).toEqual([
      ["raised", "my-app", "My App"],
      ["raised", "alpha", null],
      ["edited", "my-app", "My App"],
    ]);
    expect(payload!.line_changes.every((c) => Object.hasOwn(c, "project_name"))).toBe(true);
  });
});

describe("an entry of a queue an earlier release wrote (change pulse-spoken-name, pulse-spoken-ear)", () => {
  // The snapshot holds the record entries the queue's ids name, one of
  // them the close the owner's mark of a notice seen made (change
  // pulse-silence), one of them gone from the board.
  const snapshot = {
    language: "en",
    groups: [
      {
        project: "alpha",
        kind: "project",
        display_name: null,
        name: "My App",
        items: [
          {
            id: "item-1",
            // The item's details, filled into an entry of a queue a
            // release before the field wrote (change pulse-whole-item).
            details: "The whole item's details.",
            diff: [
              {
                id: "rec-owner",
                op: "closed",
                text: "Closed by the owner from a terminal.",
                spoken_text: null,
                fixed: true,
                authority: "human",
                answer: "The close carries its answer.",
              },
              {
                id: "rec-agent",
                op: "closed",
                text: "Closed by the agent's tool.",
                spoken_text: "Closed by the agent, said aloud",
                fixed: false,
                authority: "agent",
              },
              {
                id: "rec-seen",
                op: "closed",
                text: "Marked as seen by the owner on the page.",
                spoken_text: null,
                fixed: true,
                authority: "human",
                via: "seen",
              },
            ],
          },
        ],
      },
    ],
  } as unknown as PulseSnapshot;
  const queued = (id: string, text: string): PulseItemChange =>
    ({
      op: "closed",
      token: "al1",
      previous_token: null,
      item: "item-1",
      kind: "question",
      project: "alpha",
      summary: "Which database?",
      waiting: null,
      state: "open",
      origin: "local",
      at: "2026-11-02T09:01:00.000Z",
      id,
      text,
    }) as PulseItemChange;

  test("the actor, the fixed flag and the silence are restored from the record's entry", () => {
    const { changes } = namedQueueChanges(
      {
        schema: 2,
        previous_change_at: null,
        first_queued_at: "2026-11-02T09:01:00.000Z",
        changes: [
          queued("rec-owner", "Closed by the owner from a terminal."),
          queued("rec-agent", "Closed by the agent's tool."),
          queued("rec-seen", "Marked as seen by the owner on the page."),
        ],
        line_changes: [],
        project_changes: [],
      } as PulseTriggerQueue,
      snapshot,
    );
    // The owner's close keeps the owner's actor and the fixed
    // sentence's key; it is silent, its summary's first sentence kept
    // (change pulse-writing-language).
    expect(changes[0]).toMatchObject({
      actor: "owner",
      project_spoken_name: "My App",
      spoken_text: null,
      spoken: null,
      spoken_summary: "Which database?",
      language: null,
    });
    // The agent's close keeps the agent's actor and speaks its own
    // sentence, the pronounced one first.
    expect(changes[1]).toMatchObject({
      actor: "agent",
      spoken_text: "Closed by the agent, said aloud",
      spoken: "Closed by the agent, said aloud",
    });
    // The seen mark stays silent, its text unchanged.
    expect(changes[2]).toMatchObject({
      actor: "owner",
      text: "Marked as seen by the owner on the page.",
      spoken: null,
    });
  });

  test("an entry whose record is not reachable keeps the simple fallback", () => {
    const { changes } = namedQueueChanges(
      {
        schema: 2,
        previous_change_at: null,
        first_queued_at: "2026-11-02T09:01:00.000Z",
        changes: [queued("rec-gone", "Closed by a record the board no longer holds.")],
        line_changes: [],
        project_changes: [],
      } as PulseTriggerQueue,
      snapshot,
    );
    // The entry's id alone names the agent's, and its sentence is spoken
    // as it stands.
    expect(changes[0]).toMatchObject({
      actor: "agent",
      spoken: "Closed by a record the board no longer holds.",
    });
  });
  test("the whole-item fields are filled for an entry of a queue a release before wrote", () => {
    const { changes } = namedQueueChanges(
      {
        schema: 2,
        previous_change_at: null,
        first_queued_at: "2026-11-02T09:01:00.000Z",
        changes: [
          queued("rec-owner", "Closed by the owner from a terminal."),
          // The item left the board: its details are not reachable, and
          // neither is its record's entry.
          {
            ...queued("rec-gone", "Closed by a record the board no longer holds."),
            item: "item-gone",
          },
        ],
        line_changes: [],
        project_changes: [],
      } as PulseTriggerQueue,
      snapshot,
    );
    // The details come from the snapshot item, the answer from the
    // record's entry; the edited fields are not known at delivery, and a
    // close holds no reopen reason.
    expect(changes[0]).toMatchObject({
      details: "The whole item's details.",
      changed: null,
      answer: "The close carries its answer.",
      reason: null,
    });
    expect(changes[1]).toMatchObject({
      details: null,
      changed: null,
      answer: null,
      reason: null,
    });
  });
});

describe("the whole item in the change document (change pulse-whole-item)", () => {
  const details = "The full details of the item, kept whole.";

  const tokenOf = (summary: string): string => {
    const change = queue().changes.find((c) => c.summary === summary);
    if (change === undefined) throw new Error(`no queued change for ${summary}`);
    return change.token;
  };

  test("every item change carries the item's details, null when it holds none", () => {
    withCommand();
    holdDispatcher();
    write({
      changes: [
        { action: "raise", kind: "question", summary: "With details", waiting: "blocked", details },
        { action: "raise", kind: "question", summary: "Without details", waiting: "blocked" },
      ],
    });
    expect(queue().changes.filter((c) => c.summary === "With details")).toEqual([
      expect.objectContaining({ op: "raised", details, changed: null, answer: null, reason: null }),
    ]);
    expect(queue().changes.find((c) => c.summary === "Without details")!.details).toBeNull();
  });

  test("an edited change lists exactly the editable fields whose value differs, in the set's order", () => {
    withCommand();
    holdDispatcher();
    write({
      changes: [
        {
          action: "raise",
          kind: "question",
          summary: "Which database?",
          waiting: "blocked",
          details: "Two schemas are on the table.",
        },
      ],
    });
    const token = tokenOf("Which database?");
    holdDispatcher();
    write({
      changes: [{ action: "edit", number: token, summary: "Which database serves the index?" }],
    });
    const edits = (): (ReadonlyArray<string> | null)[] =>
      queue()
        .changes.filter((c) => c.op === "edited")
        .map((c) => c.changed);
    // The batch holds every rebuild's change; the last is this rebuild's.
    expect(edits()).toEqual([["summary"]]);
    holdDispatcher();
    write({ changes: [{ action: "edit", number: token, deadline: "2027-01-15" }] });
    expect(edits()).toEqual([["summary"], ["deadline"]]);
    holdDispatcher();
    write({
      changes: [
        {
          action: "edit",
          number: token,
          summary: "Which database serves search?",
          details: "Three schemas now.",
        },
      ],
    });
    expect(edits()).toEqual([["summary"], ["deadline"], ["summary", "details"]]);
  });

  test("an answered change whose answer entry left the ten falls back to an edit that reports changed null, never an empty list", () => {
    withCommand();
    holdDispatcher();
    raise("Alternating edit");
    const item = queue().changes.find((c) => c.summary === "Alternating edit")!.item;
    holdDispatcher();
    // One batch between two snapshots: an owner answer and ten summary
    // edits alternating and ending at the original summary. The answer
    // leaves the ten, so the change stands for an `edited` entry whose
    // editable fields all equal the previous snapshot item.
    // Stamped after the raise, so the fold orders them after it.
    const base = Date.now() + 1000;
    const records = [answerRec({ item, text: "Keep the first schema.", at: base, device: DEVICE })];
    for (let i = 1; i <= 10; i++)
      records.push(
        editRec({
          item,
          fields: { summary: i % 2 === 0 ? "Alternating edit" : `Alternating edit (${i})` },
          at: base + i * 1000,
          device: DEVICE,
        }),
      );
    putRecords({ root: store.root, device: DEVICE }, records);
    refresh();
    const edits = queue().changes.filter(
      (c) => c.op === "edited" && c.summary === "Alternating edit",
    );
    expect(edits).toEqual([expect.objectContaining({ changed: null, answer: null })]);
  });

  test("an edit record whose body carries a stray answer field delivers no answer", () => {
    withCommand();
    holdDispatcher();
    raise("Stray answer");
    const item = queue().changes.find((c) => c.summary === "Stray answer")!.item;
    holdDispatcher();
    // An old record may carry unknown fields: its validators allow them,
    // and an answer field on an edit is never an answer.
    // Stamped after the raise, so the fold orders it after it.
    const edit = editRec({ item, fields: { details: "Edited once." }, at: Date.now() + 1000 });
    const body = { ...edit.body, answer: "A stale answer an edit never held." };
    putRecords({ root: store.root, device: DEVICE }, [{ ...edit, body, sum: bodyChecksum(body) }]);
    refresh();
    expect(queue().changes.filter((c) => c.op === "edited")).toEqual([
      expect.objectContaining({ summary: "Stray answer", answer: null, reason: null }),
    ]);
  });

  test("an answer and a reopen reason travel with the change, a later edit leaves an earlier one alone", () => {
    withCommand();
    holdDispatcher();
    write({
      changes: [
        { action: "raise", kind: "question", summary: "Owner round", waiting: "blocked" },
        { action: "raise", kind: "question", summary: "Agent round", waiting: "blocked" },
      ],
    });
    const ownerToken = tokenOf("Owner round");
    const agentToken = tokenOf("Agent round");
    holdDispatcher();
    write({
      changes: [{ action: "close", number: ownerToken, answer: "The close carries its answer." }],
    });
    expect(queue().changes.filter((c) => c.op === "closed")).toEqual([
      expect.objectContaining({
        answer: "The close carries its answer.",
        reason: null,
        changed: null,
      }),
    ]);
    holdDispatcher();
    write({
      changes: [{ action: "reopen", number: ownerToken, reason: "The database came back." }],
    });
    expect(queue().changes.filter((c) => c.op === "reopened")).toEqual([
      expect.objectContaining({ reason: "The database came back.", answer: null, changed: null }),
    ]);
    holdDispatcher();
    write(
      { changes: [{ action: "answer", number: ownerToken, text: "Use the first schema." }] },
      { project: null, session: null, authority: "human" },
    );
    expect(queue().changes.filter((c) => c.op === "answered")).toEqual([
      expect.objectContaining({
        summary: "Owner round",
        answer: "Use the first schema.",
        reason: null,
      }),
    ]);
    holdDispatcher();
    const agentItem = queue().changes.find((c) => c.summary === "Agent round")!.item;
    write({ changes: [{ action: "answer", item: agentItem, text: "Relayed for the owner." }] });
    expect(
      queue().changes.filter((c) => c.op === "answered" && c.summary === "Agent round"),
    ).toEqual([expect.objectContaining({ answer: "Relayed for the owner.", actor: "agent" })]);
    holdDispatcher();
    write({ changes: [{ action: "edit", number: ownerToken, summary: "Owner round, settled" }] });
    // The earlier queued answered change keeps the answer it was built with.
    expect(
      queue().changes.filter((c) => c.op === "answered" && c.summary === "Owner round"),
    ).toEqual([expect.objectContaining({ answer: "Use the first schema." })]);
  });

  test("an archive queues no change, though the item had details", () => {
    withCommand();
    holdDispatcher();
    write({
      changes: [
        {
          action: "raise",
          kind: "question",
          summary: "Archived whole",
          waiting: "blocked",
          details,
        },
      ],
    });
    const token = tokenOf("Archived whole");
    holdDispatcher();
    write({ changes: [{ action: "close", number: token }] });
    holdDispatcher();
    const closedAt = Date.parse(onDisk().last_change_at!);
    const queued = queue().changes.length;
    refresh(closedAt + 8 * 24 * 60 * 60 * 1000);
    expect(
      onDisk()
        .groups.flatMap((g) => g.items)
        .map((i) => i.summary),
    ).not.toContain("Archived whole");
    expect(queue().changes).toHaveLength(queued);
    expect(queue().changes.filter((c) => c.op === "archived")).toEqual([]);
  });
});

/**
 * The delivery of a queue an earlier release wrote, against a snapshot
 * this release wrote (change pulse-spoken-name, pulse-spoken-ear,
 * pulse-silence): the unit level of the restore, where the shapes of both
 * sides are built by hand.
 */
describe("a schema-2 queue an earlier release wrote, delivered now", () => {
  const AT = "2026-01-05T10:00:00.000Z";
  /** A snapshot item of `id` with one diff entry. */
  const item = (id: string, entry: Record<string, unknown>, state: "open" | "done" = "open") => ({
    id,
    number: id === "successor" ? "a1" : "a2",
    diff: [entry],
    former_numbers: [],
    displaced: false,
    was: null,
    was_until: null,
    kind: "notice",
    state,
    round: 1,
    waiting: null,
    meanwhile: null,
    deadline: null,
    summary: `summary of ${id}`,
    details: null,
    agent: "agent-1",
    device: DEVICE,
    raised_at: AT,
    updated_at: AT,
    updated_device: DEVICE,
    stale: false,
    answers: [],
    closed_at: state === "done" ? AT : null,
    keep_until: null,
    checkpoint: null,
  });
  /** A snapshot of one project whose items are listed in the given order. */
  const snapshotOf = (...items: ReadonlyArray<ReturnType<typeof item>>) =>
    ({
      schema: PULSE_SNAPSHOT_SCHEMA,
      store_id: handle.storeId,
      device: DEVICE,
      built_at: AT,
      generation: null,
      language: "en",
      language_seeded: false,
      notice: false,
      last_change_at: AT,
      next_change_at: null,
      source: {},
      counts: { groups: 1, open: 0, answered: 0, blocked: 0, stale: 0, closed: 0 },
      groups: [
        {
          project: "alpha",
          id: "alpha",
          kind: "project",
          name: "alpha",
          display_name: null,
          letters: "a",
          sessions: [],
          more_sessions: 0,
          open_by_agent: {},
          items,
        },
      ],
    }) as unknown as PulseSnapshot;
  /** A queue change of the earlier release: no `actor`, no speech fields. */
  const queued = (fields: Record<string, unknown>) => ({
    op: "edited",
    token: "a1",
    previous_token: null,
    kind: "notice",
    project: "alpha",
    summary: "summary of successor",
    waiting: null,
    state: "open",
    origin: "local",
    at: AT,
    ...fields,
  });
  const queueOf = (...changes: ReadonlyArray<Record<string, unknown>>) =>
    ({
      schema: PULSE_TRIGGER_SCHEMA,
      previous_change_at: null,
      first_queued_at: AT,
      changes,
      line_changes: [],
    }) as unknown as PulseTriggerQueue;

  test("an owner edit that replaced a notice keeps the owner's actor, though both entries share the record id", () => {
    // Board order: the open successor first, the withdrawn notice after it
    // (closed items sort last), both entries written by the same record —
    // the successor's with the owner's authority, the predecessor's with
    // the agent's of the replacement (design D9.1).
    const shared = "record-one";
    const snapshot = snapshotOf(
      item("successor", {
        id: shared,
        at: AT,
        op: "edited",
        text: "the owner's sentence",
        spoken_text: null,
        fixed: false,
        via: null,
        authority: "human",
      }),
      item(
        "predecessor",
        {
          id: shared,
          at: AT,
          op: "withdrawn",
          text: "the successor's sentence",
          spoken_text: null,
          fixed: false,
          via: null,
          authority: "agent",
        },
        "done",
      ),
    );
    const [delivered] = namedQueueChanges(
      queueOf(queued({ id: shared, item: "successor" })),
      snapshot,
    ).changes;
    expect(delivered).toMatchObject({ item: "successor", actor: "owner" });
  });

  test("an entry of a snapshot before the authority carried restores no actor: the simple fallback names the record's writer's side", () => {
    // A raise an agent made, whose snapshot entry holds no authority: the
    // record's bare existence names the agent's, never the owner's.
    const snapshot = snapshotOf(
      item("raised", {
        id: "record-two",
        at: AT,
        op: "raised",
        text: "Raised by an earlier version.",
        spoken_text: null,
        fixed: true,
        via: null,
      }),
    );
    const [delivered] = namedQueueChanges(
      queueOf(queued({ op: "raised", id: "record-two", item: "raised" })),
      snapshot,
    ).changes;
    expect(delivered).toMatchObject({ actor: "agent" });
  });

  test("an archive no record made and a stale mark an earlier release queued are silent: the product's fixed sentence is never spoken", () => {
    const snapshot = snapshotOf(
      item("gone", {
        id: "record-three",
        at: AT,
        op: "closed",
        text: "Closed by the owner.",
        spoken_text: null,
        fixed: false,
        via: null,
        authority: "human",
      }),
    );
    // Whatever its origin, a change the product made is silent now (change
    // pulse-writing-language); a sync or local one keeps the summary's first
    // sentence for a consumer, a retention's keeps none (change pulse-silence).
    const archive = (origin: string) =>
      queued({
        op: "archived",
        id: null,
        item: "gone",
        summary: "summary of gone",
        text: "Archived by an earlier version.",
        origin,
      });
    const changes = namedQueueChanges(
      queueOf(
        archive("time"),
        archive("sync"),
        archive("local"),
        queued({
          op: "stale",
          id: null,
          item: "gone",
          summary: "summary of gone",
          text: "Has not moved for three days.",
        }),
      ),
      snapshot,
    ).changes;
    expect(changes[0]).toMatchObject({
      op: "archived",
      origin: "time",
      actor: "product",
      text: "Archived by an earlier version.",
      spoken_text: null,
      spoken: null,
    });
    expect(changes[1]).toMatchObject({
      op: "archived",
      origin: "sync",
      actor: "product",
      text: "Archived by an earlier version.",
      spoken_text: null,
      spoken: null,
      spoken_summary: "summary of gone",
    });
    expect(changes[2]).toMatchObject({
      op: "archived",
      origin: "local",
      actor: "product",
      text: "Archived by an earlier version.",
      spoken_text: null,
      spoken: null,
      spoken_summary: "summary of gone",
    });
    expect(changes[3]).toMatchObject({
      op: "stale",
      actor: "product",
      spoken: null,
      spoken_summary: "summary of gone",
    });
  });
});
