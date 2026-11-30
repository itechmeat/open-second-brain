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

import { PULSE_STREAM } from "../../../src/core/pulse/constants.ts";
import { pulseWrite, type PulseWriteInput } from "../../../src/core/pulse/handler.ts";
import { pulseSnapshotPath, refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { appendPulseTriggerLog, pulseTriggerFiles } from "../../../src/core/pulse/trigger.ts";
import {
  pulseCommandFailure,
  runPulseDispatcher,
  testPulseCommand,
} from "../../../src/core/pulse/trigger-run.ts";
import type { PulseItemChange, PulseSnapshot } from "../../../src/core/pulse/types.ts";
import {
  resolvePulseCommand,
  resolvePulseCommandTimeoutMs,
  resolvePulseCommandWindowMs,
} from "../../../src/core/config.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { openStore, type StoreHandle } from "../../../src/core/store/store-open.ts";
import { partitionDir } from "../../../src/core/store/store-paths.ts";
import { processAlive } from "../../../src/core/store-migration/holder-liveness.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { commandCalls, commandLine, writeMachineConfig } from "./fixtures/trigger.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const DEVICE = "dev-a";
const stores: TestStore[] = [];
let store: TestStore;
let handle: StoreHandle;
let parent: string;
let config: string;
let out: string;

beforeEach(() => {
  store = makeTestStore("osb-pulse-trigger-");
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

const caller = { group: "alpha", agent: "agent-1", session: null, authority: "agent" } as const;

function write(input: PulseWriteInput): void {
  const answer = withDeviceId(DEVICE, () => pulseWrite({ caller, configPath: config }, input));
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
}

const queue = (): Queue => JSON.parse(readFileSync(files().pending, "utf8")) as Queue;

const onDisk = (): PulseSnapshot =>
  JSON.parse(readFileSync(pulseSnapshotPath(handle), "utf8")) as PulseSnapshot;

const log = (): string => (existsSync(files().log) ? readFileSync(files().log, "utf8") : "");

const refresh = (now: number = Date.now()) =>
  refreshPulse(handle, { now: () => now, configPath: config });

const streamDir = (root: string): string => join(partitionDir(root, "shared"), PULSE_STREAM);

const dispatch = (): Promise<number> =>
  runPulseDispatcher(handle, { configPath: config, now: Date.now });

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
      expect(resolvePulseCommand(config)).toBe("render-board --now");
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
    expect(started.schema).toBe(1);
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
    const other = makeTestStore("osb-pulse-trigger-b-");
    stores.push(other);
    process.env[STORE_ROOT_ENV] = other.root;
    try {
      const answer = withDeviceId("dev-b", () =>
        pulseWrite(
          { caller: { ...caller, agent: "agent-b" } },
          { changes: [{ action: "raise", kind: "notice", summary: "from dev-b" }] },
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
  number: "14",
  previous_number: null,
  kind: "question",
  project: "alpha",
  summary: "Which database?",
  waiting: "blocked",
  state: "open",
  origin: "local",
  at,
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
        schema: 1,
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
    const other = makeTestStore("osb-pulse-trigger-c-");
    stores.push(other);
    process.env[STORE_ROOT_ENV] = other.root;
    try {
      const answer = withDeviceId("dev-b", () =>
        pulseWrite(
          { caller: { ...caller, agent: "agent-b" } },
          { changes: [{ action: "raise", kind: "notice", summary: "from dev-b" }] },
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
      schema: 1,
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
  test("one raise: one document with schema 1 and one raised change of origin local", async () => {
    withCommand();
    holdDispatcher();
    raise("Which database?");
    expect(await dispatch()).toBe(0);
    const calls = commandCalls(out);
    expect(calls).toHaveLength(1);
    const [payload] = calls;
    expect(payload).toMatchObject({
      schema: 1,
      event: "pulse-changed",
      store_id: handle.storeId,
      device: DEVICE,
      language: "en",
      line_changes: [],
      snapshot: pulseSnapshotPath(handle),
      counts: { groups: 1, open: 2, answered: 0, blocked: 2, stale: 0 },
    });
    expect(isAbsolute(payload!.snapshot!)).toBe(true);
    expect(payload!.changes).toEqual([
      {
        op: "raised",
        number: "2",
        previous_number: null,
        kind: "question",
        project: "alpha",
        summary: "Which database?",
        waiting: "blocked",
        state: "open",
        origin: "local",
        at: expect.any(String),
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

/** Wait until `check` holds, polling, at most `ms` milliseconds. */
async function waitUntil(check: () => boolean, ms: number): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error(`timed out after ${ms} ms`);
    // oxlint-disable-next-line no-await-in-loop -- a poll waits between its checks
    await Bun.sleep(20);
  }
}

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
      const tested = await testPulseCommand(handle, config);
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
        const tested = await testPulseCommand(handle, config);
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
    const tested = await testPulseCommand(handle, config);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(tested).toMatchObject({ kind: "ran", run: { timedOut: true, status: null } });
  });
});

describe("captured output past its bound", () => {
  const posix = process.platform !== "win32";

  test.skipIf(!posix)("is reported as cut, never as a failure to start", async () => {
    writeMachineConfig(config, { pulse_command: "head -c 1100000 /dev/zero" });
    const tested = await testPulseCommand(handle, config);
    expect(tested).toMatchObject({
      kind: "ran",
      run: { status: 0, timedOut: false, error: null, truncated: true },
    });
    if (tested.kind === "ran") expect(pulseCommandFailure(tested.run, 1000)).toBeNull();

    // A run a signal ended after its output was cut is named by the signal.
    writeMachineConfig(config, { pulse_command: "head -c 1100000 /dev/zero; kill -KILL $$" });
    const killed = await testPulseCommand(handle, config);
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
