/**
 * The change command's dispatcher, started for real (design D7; spec
 * `pulse-trigger` "Changes close together make one call", "The
 * command never slows or fails a write"): board writes through the CLI
 * start a detached `o2b brain pulse trigger run`, which runs the
 * fixture command of the machine config with the queued changes.
 *
 * Items are seeded through the handler while the machine config names no
 * command (that seeding also writes the baseline snapshot); then the
 * config names the command, a window of 300 ms and a limit of 500 ms, and
 * every change comes from an owner's answer through the CLI. Every
 * process a test started is gone before the next test begins: the
 * dispatcher is left to finish its queue, the teardown waits until no
 * dispatcher runs and the command calls stop growing, and a dispatcher
 * still running is stopped only while it is the very process the test
 * saw (its pid with the start identity it had then), so no other process
 * that took a freed pid is ever signalled.
 *
 * No test counts on a machine's speed. The test's own steps (in-process
 * CLI runs, a second each on a loaded machine) and the dispatcher's
 * steps (the batching window, the run, the time limit, the exit on an
 * empty queue) keep their order by construction: a run a test needs to
 * be on while it acts sleeps {@link LONG_SLEEP} and is ended by the test
 * through the fixture's release file, so the sleep is never waited out;
 * a window several writes must land in is wide; a step that needs the
 * dispatcher gone waits for its exit; a wait waits for the very line or
 * file the next assertion reads; and a fixed sleep appears only where
 * time itself is the subject, with three times the bound.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { pulseWrite } from "../../../src/core/pulse/handler.ts";
import { pulseSnapshotPath, refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { pulseTriggerFiles } from "../../../src/core/pulse/trigger.ts";
import { LOCK_WAIT_BUDGET_ENV } from "../../../src/core/brain/sync-lockfile.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../../src/core/store/local-lock.ts";
import { LockBusyError } from "../../../src/core/store-engine/index.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { processAlive } from "../../../src/core/runtime/process-alive.ts";
import { processStartIdentity } from "../../../src/core/runtime/process-identity.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { commandCalls, commandLine, commandMarks, writeMachineConfig } from "./fixtures/trigger.ts";
import { putRecords } from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import { claimAndItem } from "./fixtures/records.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

setDefaultTimeout(60_000);

const DEVICE = "dev-a";
const WINDOW = "300";
const LIMIT = "500";
/**
 * How long a command that has to outlast the test's steps sleeps: several
 * in-process CLI runs of a loaded machine, with room to spare. A test
 * that is done with the run ends it through the release file instead of
 * waiting the sleep out.
 */
const LONG_SLEEP = 10_000;
/**
 * Room for a command that sleeps on purpose: the 500 ms limit leaves a
 * 400 ms sleep too little margin for the runtime's own start on a loaded
 * machine, and a command stopped at the limit writes no end mark. Three
 * times {@link LONG_SLEEP}: no test's run is stopped by the limit.
 */
const RUN_ROOM = { pulse_command_timeout_ms: "30000" } as const;

let parent: string;
let env: Record<string, string>;
let config: string;
let out: string;
/** The file whose presence ends the run the test is done with (the fixture's release file). */
let releaseFile: string;
/** Every dispatcher pid a test saw in the liveness file. */
let dispatchers: Set<number>;
/** Every process the test may stop, with its start identity when the test saw it (`null`: it was gone). */
let owned: Map<number, string | null>;

/** Remember `pid` as a process of this test, with its start identity now. */
function own(pid: number): void {
  if (pid !== process.pid && !owned.has(pid)) owned.set(pid, processStartIdentity(pid));
}

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), "o2b-pulse-dispatch-"));
  config = join(parent, "config.yaml");
  out = join(parent, "calls.jsonl");
  releaseFile = join(parent, "release");
  env = {
    [STORE_ROOT_ENV]: join(parent, "store"),
    O2B_DEVICE_ID: DEVICE,
    HOME: join(parent, "home"),
    XDG_STATE_HOME: join(parent, "state"),
    LOCALAPPDATA: join(parent, "state"),
    OPEN_SECOND_BRAIN_CONFIG: config,
  };
  dispatchers = new Set();
  owned = new Map();
  initStore({ root: env[STORE_ROOT_ENV]! });
  writeMachineConfig(config, {});
});

afterEach(async () => {
  // A run the test left waiting for its release ends now.
  writeFileSync(releaseFile, "");
  // A dispatcher finishes its queue and removes its liveness file by itself.
  await waitFor(() => !existsSync(files().state), 5000).catch(() => undefined);
  // A few more rounds, so a dispatcher the test never saw (under a
  // regression) is remembered too, until no dispatcher runs and the
  // command calls have stopped growing.
  let marks = -1;
  for (let round = 0; round < 20; round++) {
    const state = readState();
    if (state !== null) {
      own(state.pid);
      if (state.command !== undefined) own(state.command.pid);
    }
    const now = commandMarks(out).length;
    if (state === null && now === marks) break;
    marks = now;
    // oxlint-disable-next-line no-await-in-loop -- a poll waits between its checks
    await Bun.sleep(100);
  }
  for (const [pid, identity] of owned) {
    // Only the very process the test saw: alive with the start identity it had then.
    if (identity === null || processStartIdentity(pid) !== identity) continue;
    // A command leads a process group of its own, with the runtime it
    // started: the group goes with it. One that leads no group (ESRCH)
    // is stopped alone below.
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // no group of that id
    }
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // gone meanwhile
    }
  }
  rmSync(parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** Run `fn` with this test's machine environment, as the CLI runs see it. */
function onMachine<T>(fn: () => T): T {
  const saved = new Map(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    return fn();
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const store = () => onMachine(() => openStore({ root: env[STORE_ROOT_ENV]!, device: DEVICE }));
const files = () => pulseTriggerFiles(store());

function readState(): {
  pid: number;
  started: string | null;
  beat_at: string;
  command?: { pid: number; started: string | null; dispatcher?: number };
} | null {
  try {
    return JSON.parse(readFileSync(files().state, "utf8")) as {
      pid: number;
      started: string | null;
      beat_at: string;
      command?: { pid: number; started: string | null; dispatcher?: number };
    };
  } catch {
    return null;
  }
}

const log = (): string => (existsSync(files().log) ? readFileSync(files().log, "utf8") : "");

async function waitFor(check: () => boolean, ms = 15_000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error(`timed out after ${ms} ms`);
    // oxlint-disable-next-line no-await-in-loop -- a poll waits between its checks
    await Bun.sleep(20);
  }
}

/** Seed `count` open items in repository alpha while no command is configured (the baseline). */
function seed(count: number): void {
  onMachine(() => {
    for (let i = 0; i < count; i++) {
      const written = pulseWrite(
        {
          view: PULSE_VIEW_OPERATIONS,
          caller: {
            project: repoProject("alpha"),
            agent: "agent-1",
            session: null,
            authority: "agent",
          },
          configPath: config,
        },
        withChangeText({
          changes: [
            { action: "raise", kind: "question", summary: `item ${i + 1}`, waiting: "blocked" },
          ],
        }),
      );
      if (written.status !== "ok") throw new Error(`refused: ${JSON.stringify(written)}`);
    }
  });
}

function useCommand(status = 0, sleepMs = 0, extra: Record<string, string> = {}): void {
  writeMachineConfig(config, {
    pulse_command: commandLine(out, status, sleepMs),
    pulse_command_window_ms: WINDOW,
    pulse_command_timeout_ms: LIMIT,
    ...extra,
  });
}

/**
 * A command whose run outlasts the test's steps: it sleeps
 * {@link LONG_SLEEP}, under {@link RUN_ROOM}, until the test releases it
 * (`endRun`), and ends then by itself, with its end mark.
 */
function useReleasedCommand(): void {
  writeMachineConfig(config, {
    pulse_command: commandLine(out, 0, LONG_SLEEP, releaseFile),
    pulse_command_window_ms: WINDOW,
    ...RUN_ROOM,
  });
}

/**
 * End the run that is on. The fixture removes the release file as it
 * takes it, so a release ends one run: the one asserted on the line
 * before, still on.
 */
function endRun(): void {
  commandStillRunning();
  writeFileSync(releaseFile, "");
}

/** The owner answers the `n`-th item seeded through the CLI; the dispatcher it names is remembered. */
async function answer(n: number): Promise<{ ms: number; stdout: string }> {
  const started = Date.now();
  const result = await runCli(["brain", "pulse", "answer", `al${n}`, `answer ${n}`], {
    env,
  });
  const ms = Date.now() - started;
  expect({ code: result.returncode, stderr: result.stderr }).toEqual({ code: 0, stderr: "" });
  const state = readState();
  if (state !== null) {
    dispatchers.add(state.pid);
    own(state.pid);
  }
  return { ms, stdout: result.stdout };
}

const numbersOf = (call: { changes: ReadonlyArray<Record<string, unknown>> }) =>
  call.changes.map((c) => c["token"]);

/** Wait for the running dispatcher's command to start, and return the dispatcher's pid. */
async function runningDispatcher(): Promise<number> {
  await waitFor(() => commandMarks(out).some((m) => m.mark === "start"));
  const state = readState();
  expect(state).not.toBeNull();
  own(state!.pid);
  return state!.pid;
}

/**
 * The command the dispatcher is seen running. The dispatcher writes that
 * record a moment after it starts the command (its start identity query
 * is slow on Windows), so a test waits for it rather than reading at once.
 */
async function recordedCommand(): Promise<
  NonNullable<NonNullable<ReturnType<typeof readState>>["command"]>
> {
  await waitFor(() => readState()?.command != null);
  return readState()!.command!;
}

/**
 * The last command the dispatcher started still runs: its start mark is
 * the last mark written, no end mark after it. (A run stopped at the time
 * limit writes no end mark either; the long sleeps run under
 * {@link RUN_ROOM} so that no test's run meets the limit.)
 */
function commandStillRunning(): void {
  const last = commandMarks(out).findLast((m) => m.mark !== "payload");
  expect(last?.mark).toBe("start");
}

/** How long the test waits for the refresh lock of a dispatcher that is about to release it. */
const LOCK_ROOM_MS = 15_000;

/**
 * Take the refresh lock once the dispatcher released it. The dispatcher
 * writes its files under the lock and flushes their folder to the disk
 * before it releases it, so a record the test can read does not say the
 * lock is free: on a disk the flush takes longer than one poll.
 */
function takeRefreshLock(): () => void {
  return acquireDirLock(files().lock, {
    staleMs: STORE_LOCK_STALE_MS,
    budgetMs: LOCK_ROOM_MS,
    label: "store lock",
    remedy: "-",
  });
}

/**
 * Kill the dispatcher during a run, at a moment the test chose: the run is
 * recorded, its command read the document it was sent, and the dispatcher
 * is outside the refresh lock. A dispatcher killed inside the lock leaves
 * it held until it is old enough to be taken over (a minute), and the
 * next entry point leaves the queue to a later one: another case than the
 * ones these tests hold.
 */
async function kill(pid: number): Promise<void> {
  await recordedCommand();
  await waitFor(() => {
    const marks = commandMarks(out);
    const count = (mark: string): number => marks.filter((m) => m.mark === mark).length;
    return count("payload") === count("start");
  });
  takeRefreshLock()();
  process.kill(pid, "SIGKILL");
  await waitFor(() => !processAlive(pid), 5000);
}

/** A live process the test starts, recorded as a dispatcher with its start identity and a beat `ageMs` old. */
function liveHolder(ageMs: number): { pid: number; stop: () => void } {
  const holder = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 30000)"], {
    stdio: ["ignore", "ignore", "ignore"],
  });
  own(holder.pid);
  mkdirSync(join(store().deviceStateDir, "pulse"), { recursive: true });
  writeFileSync(
    files().state,
    JSON.stringify({
      pid: holder.pid,
      started: processStartIdentity(holder.pid),
      beat_at: new Date(Date.now() - ageMs).toISOString(),
    }),
  );
  return { pid: holder.pid, stop: () => holder.kill("SIGKILL") };
}

/**
 * Hold the refresh lock across the start of the dispatcher's next
 * command, or `null` when the dispatcher's record reached the lock
 * first. The dispatcher takes the queue under the lock and releases it
 * before it spawns that command and records it, so the lock is tried the
 * moment the queue file is gone, and again and again (a busy lock costs
 * one `mkdir`), so the release is caught whatever the machine's load,
 * until the command's record shows the dispatcher won the race (nothing
 * left to hold: the next command's start is another chance) or two
 * seconds passed.
 */
function holdLockAcrossACommandStart(): (() => void) | null {
  const takenBy = Date.now() + 15_000;
  while (existsSync(files().pending)) {
    if (Date.now() > takenBy) throw new Error("the dispatcher did not take the queue");
  }
  const until = Date.now() + 2000;
  for (;;) {
    let unlock: () => void;
    try {
      unlock = acquireDirLock(files().lock, {
        staleMs: STORE_LOCK_STALE_MS,
        budgetMs: 0,
        label: "store lock",
        remedy: "-",
      });
    } catch (err) {
      // The dispatcher still held its step's lock: the record comes next.
      if (!(err instanceof LockBusyError)) throw err;
      if (readState()?.command != null || Date.now() > until) return null;
      continue;
    }
    if (readState()?.command != null) {
      unlock();
      return null;
    }
    return unlock;
  }
}

const endMarks = (): number => commandMarks(out).filter((m) => m.mark === "end").length;

/** The dispatcher's log line for a machine config that sets no command. */
const NO_COMMAND_LINE =
  "pulse_command is not set in the machine config: removed the queue and ran nothing";

describe("batching", () => {
  test("four writes within the window make one call with four changes", async () => {
    seed(4);
    const previous = (
      JSON.parse(readFileSync(join(store().deviceStateDir, "pulse", "board.json"), "utf8")) as {
        last_change_at: string;
      }
    ).last_change_at;
    // A wide window: the batching is the subject, not the window's size.
    // The window counts from the first write's queue step, and the three
    // writes after it must land before it ends: an in-process CLI run
    // takes a second on a loaded machine, so three of them take three
    // seconds, and the window leaves three times that room.
    useCommand(0, 0, { pulse_command_window_ms: "10000" });
    // oxlint-disable-next-line no-await-in-loop -- in-process runs hold the process's streams, so they run in turn
    for (const n of [1, 2, 3, 4]) await answer(n);
    expect(dispatchers.size).toBe(1);
    await waitFor(() => commandCalls(out).length === 1 && !existsSync(files().state));
    const calls = commandCalls(out);
    expect(calls).toHaveLength(1);
    expect(numbersOf(calls[0]!)).toEqual(["al1", "al2", "al3", "al4"]);
    expect(calls[0]!.changes.every((c) => c["op"] === "answered" && c["origin"] === "local")).toBe(
      true,
    );
    expect(calls[0]!.previous_change_at).toBe(previous);
  });

  test("a change during a run makes a second call with only that change", async () => {
    seed(2);
    useReleasedCommand();
    await answer(1);
    await runningDispatcher();
    // The second change lands while the first run is on, however long the
    // write takes: the run waits for the test, and ends when released.
    await answer(2);
    endRun();
    // The second call runs the same command: it ends by its end mark, so
    // it is released too, once it started.
    await waitFor(() => commandMarks(out).filter((m) => m.mark === "start").length === 2);
    endRun();
    await waitFor(() => commandCalls(out).length === 2);
    expect(commandCalls(out).map(numbersOf)).toEqual([["al1"], ["al2"]]);
    // The change arrived during the first run: one dispatcher served both,
    // and the second call started after the first ended.
    expect(dispatchers.size).toBe(1);
    await waitFor(() => commandMarks(out).filter((m) => m.mark === "end").length === 2);
    expect(commandMarks(out).flatMap((m) => (m.mark === "payload" ? [] : [m.mark]))).toEqual([
      "start",
      "end",
      "start",
      "end",
    ]);
  });
});

describe("failures never reach the write", () => {
  test("a command exiting 3 leaves the write ok and logs one line naming status 3", async () => {
    seed(1);
    useCommand(3);
    const { stdout } = await answer(1);
    expect(stdout).toContain("=al1 answer: recorded");
    await waitFor(() => log().includes("status 3"));
    expect(
      log()
        .split("\n")
        .filter((line) => line.includes("status 3")),
    ).toHaveLength(1);
  });

  test("a command sleeping 10 seconds is stopped at the 500 ms limit while the write returns", async () => {
    seed(2);
    useCommand(0, 0);
    const usual = (await answer(1)).ms;
    await waitFor(() => commandCalls(out).length === 1 && !existsSync(files().state));
    useCommand(0, 10_000);
    const { ms } = await answer(2);
    // The regression: a write that waited for the command's run, which
    // ends at the limit plus the settle grace (1.5 s at least). A loaded
    // machine varies a CLI run's time by a second or two, so the bound
    // leaves room for that and still falls short of a second run.
    expect(ms).toBeLessThan(usual + 5000);
    await waitFor(() => log().includes("500 ms"), 10_000);
    expect(log()).toContain("time limit of 500 ms");
  });

  // The command is written for a POSIX shell (`trap`).
  test.skipIf(process.platform === "win32")(
    "a command that ignores the termination signal does not hold the dispatcher past the limit",
    async () => {
      seed(1);
      writeMachineConfig(config, {
        pulse_command: "trap '' TERM; sleep 30",
        pulse_command_window_ms: WINDOW,
        pulse_command_timeout_ms: LIMIT,
      });
      await answer(1);
      await waitFor(() => log().includes("time limit of 500 ms"));
      await waitFor(() => !existsSync(files().state));
    },
  );

  test("a program that does not exist is logged", async () => {
    seed(1);
    writeMachineConfig(config, {
      pulse_command: "o2b-pulse-test-no-such-program",
      pulse_command_window_ms: WINDOW,
      pulse_command_timeout_ms: LIMIT,
    });
    await answer(1);
    await waitFor(() => log().includes("pulse command"));
    expect(log()).toMatch(/pulse command (exited with status \d+|could not start)/);
  });
});

describe("a busy refresh lock", () => {
  test("a lock held for three seconds under a 200 ms store wait does not end the dispatcher", async () => {
    seed(1);
    useCommand();
    // The operator's short wait for hooks: the dispatcher's own wait is longer.
    env[LOCK_WAIT_BUDGET_ENV] = "200";
    await answer(1);
    const pid = readState()?.pid;
    expect(pid).toBeDefined();
    const release = acquireDirLock(files().lock, {
      staleMs: STORE_LOCK_STALE_MS,
      budgetMs: 0,
      label: "store lock",
      remedy: "-",
    });
    try {
      // Three seconds and a half, under a dispatcher that waits through
      // ten busy turns of 1.2 s (twelve seconds): more than three times
      // the hold. The time under the lock is the subject.
      await Bun.sleep(3500);
      // The dispatcher the write started outlasts the hold.
      expect(processAlive(pid!)).toBe(true);
    } finally {
      release();
    }
    // It serves the queue once the lock is free, and no other was started.
    await waitFor(() => commandCalls(out).length === 1 && !existsSync(files().state));
    expect(commandCalls(out).map(numbersOf)).toEqual([["al1"]]);
    expect(dispatchers.size).toBe(1);
  });
});

describe("one dispatcher at a time", () => {
  test("runs never overlap and every change is sent in exactly one call", async () => {
    const count = 20;
    seed(count);
    useCommand(0, 400, RUN_ROOM);
    // The first call is on before the rest are written. A dispatcher may
    // take seconds to start on a loaded machine, and writes that all land
    // before its first step make one batch, so "more than one call" would
    // depend on its speed; from the first call's start mark on, every later
    // write makes a later call, by this dispatcher or by the next one.
    await answer(1);
    await runningDispatcher();
    for (let n = 2; n <= count; n++) {
      // oxlint-disable-next-line no-await-in-loop -- in-process runs hold the process's streams, so they run in turn
      await answer(n);
      // oxlint-disable-next-line no-await-in-loop -- the writes are spaced 150 ms apart
      await Bun.sleep(150);
    }
    await waitFor(() => commandCalls(out).flatMap(numbersOf).length >= count, 20_000);
    await waitFor(() => !existsSync(files().state));
    const sent = commandCalls(out).flatMap(numbersOf);
    expect(sent.toSorted()).toEqual(
      Array.from({ length: count }, (_, i) => `al${i + 1}`).toSorted(),
    );
    const marks = commandMarks(out).filter((m) => m.mark !== "payload");
    marks.forEach((m, i) => expect(m.mark).toBe(i % 2 === 0 ? "start" : "end"));
    expect(commandCalls(out).length).toBeGreaterThan(1);
  });

  // The spec's "a change as the dispatcher ends": the dispatcher removes its
  // state and exits in one hold of the refresh lock, under which a refresh
  // also queues, so a change lands before the exit (and is served) or
  // after it (and starts a new dispatcher). This test proves the second
  // side, a change after the exit; the moment between is the lock's.
  test("a change after the dispatcher exited starts a new one holding that change", async () => {
    seed(2);
    useCommand();
    await answer(1);
    await waitFor(() => commandCalls(out).length === 1 && !existsSync(files().state));
    await answer(2);
    await waitFor(() => commandCalls(out).length === 2);
    expect(commandCalls(out).map(numbersOf)).toEqual([["al1"], ["al2"]]);
  });

  // The dispatcher records its running command in the liveness file, so
  // the dispatcher that takes the file over from one that died stops that
  // command before its own first call: at most one call runs at a time.
  //
  // The four tests after this one kill the dispatcher during a run and
  // expect its command to run on: a POSIX case only. On Windows the command
  // is an ordinary child of the dispatcher, so the kill takes the command's
  // shell with it, and there is no left command for the next dispatcher to
  // stop. (A program that shell started may run on there, with no time
  // limit; the dispatcher's record names the shell, which is gone, so a
  // takeover does not find that program.)
  test.skipIf(process.platform === "win32")(
    "a dispatcher killed during a run: the next write's dispatcher stops the command left running, then sends the queue and the change",
    async () => {
      seed(3);
      // The first command sleeps until a stop ends it: the limit is far off.
      writeMachineConfig(config, {
        pulse_command: commandLine(out, 0, LONG_SLEEP),
        pulse_command_window_ms: WINDOW,
        pulse_command_timeout_ms: RUN_ROOM.pulse_command_timeout_ms,
      });
      await answer(1);
      const pid = await runningDispatcher();
      // The command runs in a process group of its own: the liveness file names
      // the shell that leads it, the fixture's mark the runtime it started.
      const left = await recordedCommand();
      const orphan = left.pid;
      const runtime = commandMarks(out).find((m) => m.mark === "start")!.pid;
      own(orphan);
      own(runtime);
      await answer(2);
      commandStillRunning();
      await kill(pid);
      // The liveness file names the dead dispatcher and its running command.
      expect(readState()).toMatchObject({ pid, command: { pid: orphan } });
      expect(processAlive(orphan)).toBe(true);
      expect(processAlive(runtime)).toBe(true);
      useCommand(0, 400, RUN_ROOM);
      await answer(3);
      expect(readState()?.pid).not.toBe(pid);
      await waitFor(() => commandCalls(out).length === 2);
      expect(commandCalls(out).map(numbersOf)).toEqual([["al1"], ["al2", "al3"]]);
      // The command left running was stopped before the second call, and named in the log.
      // A stopped process stays visible until it is reaped: wait, do not look once.
      await waitFor(() => !processAlive(orphan), 5000);
      // A stopped process stays visible until it is reaped: wait, do not look once.
      await waitFor(() => !processAlive(runtime));
      // Only the second call ends by itself.
      await waitFor(() => commandMarks(out).filter((m) => m.mark === "end").length === 1);
      await waitFor(() => !existsSync(files().state));
      const named = log()
        .split("\n")
        .filter((line) => line.includes(`command ${orphan}`));
      expect(named).toHaveLength(1);
      // The dispatcher named is the dead one, not the one that stopped the command.
      expect(named[0]).toContain(`left running by dispatcher ${pid}, which no longer runs`);
    },
  );

  // A dispatcher removes the queue file before it spawns its command, so
  // one killed mid-run with no change queued leaves no queue: only its
  // liveness file names the command. The next read entry point starts a
  // dispatcher for that alone, which stops the command and removes the file.
  test.skipIf(process.platform === "win32")(
    "a dispatcher killed during a run with nothing queued: the next read stops the command left running",
    async () => {
      seed(1);
      // The command sleeps until a stop ends it: the limit is far off.
      writeMachineConfig(config, {
        pulse_command: commandLine(out, 0, LONG_SLEEP),
        pulse_command_window_ms: WINDOW,
        pulse_command_timeout_ms: RUN_ROOM.pulse_command_timeout_ms,
      });
      await answer(1);
      const pid = await runningDispatcher();
      const left = await recordedCommand();
      // The command is recorded with the dispatcher that runs it.
      expect(left).toMatchObject({ dispatcher: pid });
      const orphan = left.pid;
      const runtime = commandMarks(out).find((m) => m.mark === "start")!.pid;
      own(orphan);
      own(runtime);
      commandStillRunning();
      await kill(pid);
      expect(existsSync(files().pending)).toBe(false);
      expect(readState()).toMatchObject({ pid, command: { pid: orphan } });
      const read = await runCli(["brain", "pulse", "list"], { env });
      expect(read.returncode).toBe(0);
      const state = readState();
      if (state !== null) {
        dispatchers.add(state.pid);
        own(state.pid);
      }
      await waitFor(() => !existsSync(files().state));
      await waitFor(() => !processAlive(orphan));
      // A stopped process stays visible until it is reaped: wait, do not look once.
      await waitFor(() => !processAlive(runtime), 5000);
      // Nothing else ran, and the stop is named with the dead dispatcher.
      expect(commandCalls(out)).toHaveLength(1);
      const named = log()
        .split("\n")
        .filter((line) => line.includes(`command ${orphan}`));
      expect(named).toHaveLength(1);
      expect(named[0]).toContain(`left running by dispatcher ${pid}, which no longer runs`);
    },
  );

  // The command's record is written under the refresh lock only, and a
  // lock held when the command starts is retried while the command runs:
  // a dispatcher killed during the run leaves a record a takeover finds.
  // The lock is held across a command's start (the handshake above, retried
  // on the next command's start when the record wins the race): while it is
  // held the running command has no record; within about a second of the
  // release it has one, the command still running.
  test("a refresh lock held across a command's start: no record while it is held, then the command is recorded within about a second of the release, while it still runs", async () => {
    // Each command outlasts the hold and the retry: it sleeps until the
    // test releases it.
    const attempts = 6;
    seed(attempts);
    useReleasedCommand();
    await answer(1);
    let hold = holdLockAcrossACommandStart();
    let calls = 1;
    while (hold === null && calls < attempts) {
      // A change during the run makes the next call, whose start is the
      // next chance; its queue is taken within milliseconds of this run's
      // end. The change lands during the run for certain: the run waits
      // for the test.
      // oxlint-disable-next-line no-await-in-loop -- each chance needs the change before it
      await answer(calls + 1);
      // The record may come before the command's own start mark.
      const begun = calls;
      // oxlint-disable-next-line no-await-in-loop -- each chance needs the run on
      await waitFor(() => commandMarks(out).filter((m) => m.mark === "start").length === begun);
      endRun();
      const ended = endMarks();
      const endBy = Date.now() + 15_000;
      while (endMarks() === ended) {
        if (Date.now() > endBy) throw new Error("the command did not end");
        Bun.sleepSync(1);
      }
      calls += 1;
      hold = holdLockAcrossACommandStart();
    }
    expect(hold).not.toBeNull();
    try {
      // Three seconds under the hold, past the dispatcher's lock budget
      // of one second: its record attempt under the hold gave up, and the
      // retry is owed. The time under the lock is the subject.
      await Bun.sleep(3000);
      // The command runs (it waits for the test), and nothing records it
      // while the lock is held.
      expect(commandMarks(out).filter((m) => m.mark === "start")).toHaveLength(calls);
      expect(endMarks()).toBe(calls - 1);
      expect(readState()?.command).toBeUndefined();
    } finally {
      hold!();
    }
    const released = Date.now();
    await waitFor(() => readState()?.command != null, 10_000);
    // The retry comes every 300 ms. The regression: a record never
    // retried, or retried only once the run ended (which here it never
    // does, unreleased); four seconds is thirteen retries of room.
    expect(Date.now() - released).toBeLessThan(4000);
    // The command still runs, and the record names the shell that leads it.
    expect(endMarks()).toBe(calls - 1);
    expect(readState()!.command!.pid).toBeGreaterThan(0);
    // The run ends (released here), its record goes with it, and every
    // change was sent once.
    endRun();
    await waitFor(() => !existsSync(files().state));
    expect(endMarks()).toBe(calls);
    expect(commandCalls(out).flatMap(numbersOf)).toEqual(
      Array.from({ length: calls }, (_, i) => `al${i + 1}`),
    );
  });

  // The command's record is written under the refresh lock only: a lock
  // held past the dispatcher's budget leaves the file as it is, so a
  // takeover under that lock is never overwritten from outside it.
  test("a command ending under a refresh lock held past the budget stays recorded until the lock frees", async () => {
    seed(1);
    useReleasedCommand();
    await answer(1);
    await runningDispatcher();
    // The record is written a moment after the start, and the start identity
    // query is slow on Windows: wait for it, or the lock is taken first and
    // the command ends before it was ever recorded.
    await recordedCommand();
    const unlock = takeRefreshLock();
    try {
      // The command ends here, under the lock: it waited for the test.
      endRun();
      await waitFor(() => commandMarks(out).some((m) => m.mark === "end"));
      // Three seconds past the end, past the dispatcher's lock budget of
      // one second, three times over: the time under the lock is the
      // subject.
      await Bun.sleep(3000);
      expect(readState()).toMatchObject({
        pid: expect.any(Number),
        command: { pid: expect.any(Number) },
      });
    } finally {
      unlock();
    }
    // The next step under the lock drops the command, and the dispatcher leaves.
    await waitFor(() => !existsSync(files().state));
    expect(commandCalls(out)).toHaveLength(1);
  });

  // Windows delivers no signal to a handler: a process.kill there ends the
  // dispatcher at once, which is the case of the killed dispatcher above.
  test.skipIf(process.platform === "win32")(
    "a dispatcher stopped by SIGTERM during a run stops its command and exits",
    async () => {
      seed(2);
      // The command sleeps until the signal ends it: the limit is far off.
      writeMachineConfig(config, {
        pulse_command: commandLine(out, 0, LONG_SLEEP),
        pulse_command_window_ms: WINDOW,
        pulse_command_timeout_ms: RUN_ROOM.pulse_command_timeout_ms,
      });
      await answer(1);
      const pid = await runningDispatcher();
      const command = (await recordedCommand()).pid;
      own(command);
      const runtime = commandMarks(out).find((m) => m.mark === "start")!.pid;
      own(runtime);
      await answer(2);
      commandStillRunning();
      process.kill(pid, "SIGTERM");
      await waitFor(() => !processAlive(pid), 5000);
      await waitFor(() => !processAlive(command!), 5000);
      // A stopped process stays visible until it is reaped: wait, do not look once.
      await waitFor(() => !processAlive(runtime));
      // A clean exit: no liveness file is left, and the command never ended by itself.
      await waitFor(() => !existsSync(files().state));
      expect(commandMarks(out).filter((m) => m.mark === "end")).toHaveLength(0);
      expect(existsSync(files().pending)).toBe(true);
    },
  );

  // Windows delivers no signal to a handler: a process.kill there ends the
  // dispatcher at once, which is the case of the killed dispatcher the
  // takeover tests cover.
  test.skipIf(process.platform === "win32")(
    "a dispatcher stopped by SIGTERM while it waits in its batching window exits at once",
    async () => {
      // A wide window: the dispatcher is in the batching sleep, no command
      // runs, and the signal has nothing to stop.
      seed(1);
      useCommand(0, 0, { pulse_command_window_ms: "60000" });
      await answer(1);
      // The refresh records the pid it spawned before the dispatcher runs; its
      // own record carries its start identity, written once it serves.
      await waitFor(() => readState()?.started != null);
      const pid = readState()!.pid;
      expect(pid).not.toBe(process.pid);
      // The dispatcher listens for the signal a few statements after it
      // writes that record. A signal that lands between the two ends it
      // the way a kill does, which the takeover tests cover; this test is
      // about the listening dispatcher, so it gives those statements time.
      await Bun.sleep(300);
      const signalled = Date.now();
      process.kill(pid, "SIGTERM");
      await waitFor(() => !processAlive(pid), 5000);
      // The regression: a dispatcher that slept its window out (60 s)
      // before it saw the signal. Five seconds is a loaded machine's
      // room for the exit itself, and a twelfth of the window.
      expect(Date.now() - signalled).toBeLessThan(5000);
      await waitFor(() => !existsSync(files().state));
      // Nothing ran, and the queue stays for the next entry point.
      expect(commandCalls(out)).toHaveLength(0);
      expect(existsSync(files().pending)).toBe(true);
    },
  );

  test.skipIf(process.platform === "win32")(
    "a dispatcher killed during a run with no write after it: the next read sends the queue",
    async () => {
      seed(2);
      // The first command sleeps until the takeover stops it: the limit is
      // far off, so the second change lands during its run for certain.
      useReleasedCommand();
      await answer(1);
      const pid = await runningDispatcher();
      await answer(2);
      commandStillRunning();
      await kill(pid);
      const read = await runCli(["brain", "pulse", "list"], { env });
      expect(read.returncode).toBe(0);
      const state = readState();
      if (state !== null) {
        dispatchers.add(state.pid);
        own(state.pid);
      }
      // The second call runs the same command, released once it started.
      await waitFor(() => commandMarks(out).filter((m) => m.mark === "start").length === 2);
      endRun();
      await waitFor(() => commandCalls(out).length === 2);
      expect(commandCalls(out).map(numbersOf)).toEqual([["al1"], ["al2"]]);
    },
  );

  test.skipIf(process.platform === "win32")(
    "a queue left with no command configured any more is removed and logged, nothing run but the stop of the command left running",
    async () => {
      seed(2);
      // The first command sleeps until the takeover stops it: the limit is far off.
      writeMachineConfig(config, {
        pulse_command: commandLine(out, 0, LONG_SLEEP),
        pulse_command_window_ms: WINDOW,
        pulse_command_timeout_ms: RUN_ROOM.pulse_command_timeout_ms,
      });
      await answer(1);
      const pid = await runningDispatcher();
      const orphan = (await recordedCommand()).pid;
      own(orphan);
      await answer(2);
      commandStillRunning();
      await kill(pid);
      writeMachineConfig(config, {});
      const read = await runCli(["brain", "pulse", "list"], { env });
      expect(read.returncode).toBe(0);
      const state = readState();
      if (state !== null) {
        dispatchers.add(state.pid);
        own(state.pid);
      }
      // Each line is what the next assertion reads: wait for the lines.
      await waitFor(() => log().includes(NO_COMMAND_LINE));
      await waitFor(() => log().includes(`stopped the change command ${orphan}`));
      await waitFor(() => !existsSync(files().pending) && !existsSync(files().state));
      // The command the killed dispatcher left running was stopped by the one
      // that took over, before it ended by itself; nothing else ran.
      await waitFor(() => !processAlive(orphan!));
      expect(log()).toContain(NO_COMMAND_LINE);
      expect(log()).toContain(`stopped the change command ${orphan}`);
      expect(commandMarks(out).filter((m) => m.mark === "end")).toHaveLength(0);
      expect(commandCalls(out).map(numbersOf)).toEqual([["al1"]]);
    },
  );

  test("a command removed while the dispatcher runs ends it before its next call, removing the queue", async () => {
    seed(2);
    useReleasedCommand();
    await answer(1);
    await runningDispatcher();
    // The second change is queued and the command removed while the first
    // run is on, however long those steps take: the run waits for the test.
    await answer(2);
    writeMachineConfig(config, {});
    // The run ends here, so the dispatcher's next step reads the config
    // without a command, before any second call.
    endRun();
    // The log line is what the next assertion reads: wait for it, not for
    // the files (gone after a delivered call too).
    await waitFor(() => log().includes(NO_COMMAND_LINE));
    await waitFor(() => !existsSync(files().pending) && !existsSync(files().state));
    expect(log()).toContain(NO_COMMAND_LINE);
    await waitFor(() => commandMarks(out).filter((m) => m.mark === "end").length === 1);
    expect(commandCalls(out).map(numbersOf)).toEqual([["al1"]]);
    expect(dispatchers.size).toBe(1);
  });

  test("a liveness file naming a dead pid starts a dispatcher; a live pid with a fresh beat does not", async () => {
    seed(2);
    useCommand();
    const gone = Bun.spawnSync([process.execPath, "-e", ""]);
    expect(gone.exitCode).toBe(0);
    mkdirSync(join(store().deviceStateDir, "pulse"), { recursive: true });
    writeFileSync(
      files().state,
      JSON.stringify({ pid: gone.pid, started: null, beat_at: new Date().toISOString() }),
    );
    await answer(1);
    await waitFor(() => commandCalls(out).length === 1 && !existsSync(files().state));

    writeFileSync(
      files().state,
      JSON.stringify({ pid: process.pid, started: null, beat_at: new Date().toISOString() }),
    );
    dispatchers.delete(process.pid);
    await runCli(["brain", "pulse", "answer", "al2", "answer 2"], { env });
    expect(readState()?.pid).toBe(process.pid);
    // A second, and no call: a dispatcher started by the write would have
    // run its command within a few hundred milliseconds (five times less);
    // nothing may start now, and the time without a start is the subject.
    await Bun.sleep(1000);
    expect(commandCalls(out)).toHaveLength(1);
    expect(existsSync(files().pending)).toBe(true);
    rmSync(files().state);
    rmSync(files().pending);
  });

  test("a liveness file of a dead dispatcher, with nothing queued and no command, is removed by the next read, which starts nothing", async () => {
    seed(1);
    useCommand();
    const gone = Bun.spawnSync([process.execPath, "-e", ""]);
    expect(gone.exitCode).toBe(0);
    mkdirSync(join(store().deviceStateDir, "pulse"), { recursive: true });
    writeFileSync(
      files().state,
      JSON.stringify({ pid: gone.pid, started: null, beat_at: new Date().toISOString() }),
    );
    expect(existsSync(files().pending)).toBe(false);
    // An idle read of the board, with the command configured: nothing is
    // queued and none was left running, so no dispatcher has work.
    const read = await runCli(["brain", "pulse", "show", "al1"], { env });
    expect({ code: read.returncode, stderr: read.stderr }).toEqual({ code: 0, stderr: "" });
    expect(existsSync(files().state)).toBe(false);
    // A second, and no dispatcher: one started by the read would have
    // left its record within a few hundred milliseconds (five times less);
    // nothing may start now, and the time without a start is the subject.
    await Bun.sleep(1000);
    expect(readState()).toBeNull();
    expect(existsSync(files().pending)).toBe(false);
    expect(commandCalls(out)).toHaveLength(0);
  });

  // The fresh-beat bound is the window plus the limit plus 30 s (30.8 s
  // here); the hand-back ceiling is twice that (61.6 s here).
  test("a live dispatcher whose beat is stale but under the ceiling gets the file back", async () => {
    seed(1);
    useCommand();
    const holder = liveHolder(45_000);
    try {
      await runCli(["brain", "pulse", "answer", "al1", "answer 1"], { env });
      // The started dispatcher hands the file back to the holder and leaves.
      await waitFor(() => readState()?.pid === holder.pid, 10_000);
      // A second, and nothing else: a dispatcher started after the hand-back
      // would have run the queue within a few hundred milliseconds (five
      // times less); the time without a start is the subject.
      await Bun.sleep(1000);
      expect(readState()?.pid).toBe(holder.pid);
      expect(commandCalls(out)).toHaveLength(0);
      expect(existsSync(files().pending)).toBe(true);
    } finally {
      holder.stop();
      rmSync(files().state, { force: true });
      rmSync(files().pending, { force: true });
    }
  });

  test("a live dispatcher whose beat is past the ceiling is not given the file back: the queue is served", async () => {
    seed(1);
    useCommand();
    // Alive, its start identity the recorded one, and silent for an hour:
    // stuck, as a stopped process or a run that never settled.
    const holder = liveHolder(3_600_000);
    try {
      await answer(1);
      await waitFor(() => commandCalls(out).length === 1, 10_000);
      expect(commandCalls(out).map(numbersOf)).toEqual([["al1"]]);
      expect(processAlive(holder.pid)).toBe(true);
    } finally {
      holder.stop();
    }
  });

  test("a stale liveness file naming an unrelated live process: the queue is served, not stuck", async () => {
    seed(1);
    useCommand();
    // A live process that is no dispatcher, as when a dead dispatcher's pid
    // was taken by another program; its beat is an hour old.
    const unrelated = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 30000)"], {
      stdio: ["ignore", "ignore", "ignore"],
    });
    own(unrelated.pid);
    try {
      mkdirSync(join(store().deviceStateDir, "pulse"), { recursive: true });
      writeFileSync(
        files().state,
        JSON.stringify({
          pid: unrelated.pid,
          started: null,
          beat_at: new Date(Date.now() - 3_600_000).toISOString(),
        }),
      );
      await answer(1);
      await waitFor(() => commandCalls(out).length === 1, 10_000);
      expect(commandCalls(out).map(numbersOf)).toEqual([["al1"]]);
      expect(processAlive(unrelated.pid)).toBe(true);
    } finally {
      unrelated.kill("SIGKILL");
    }
  });
});

describe("a queue and a snapshot 2.2.0 left, the refresh first", () => {
  test("the first refresh replaces the snapshot of schema 1 and starts a dispatcher, which delivers the queue once", async () => {
    useCommand();
    const at = Date.now() - 60 * 60 * 1000;
    const old = claimAndItem({ at, device: "dev-b", project: "notes", summary: "Old question" });
    putRecords({ root: env[STORE_ROOT_ENV]!, device: DEVICE }, old.records);
    const raisedAt = new Date(at).toISOString();
    mkdirSync(join(store().deviceStateDir, "pulse"), { recursive: true });
    writeFileSync(
      pulseSnapshotPath(store()),
      `${JSON.stringify({ schema: 1, store_id: store().storeId, device: DEVICE, groups: [] })}\n`,
    );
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
        ],
        line_changes: [],
      })}\n`,
    );
    onMachine(() =>
      refreshPulse(store(), { view: PULSE_VIEW_OPERATIONS, now: Date.now, configPath: config }),
    );
    const state = readState();
    if (state !== null) own(state.pid);
    await waitFor(() => commandCalls(out).length === 1);
    expect(commandCalls(out)[0]!.changes).toEqual([
      expect.objectContaining({ op: "raised", token: "1", item: old.item, id: old.records[1]!.id }),
    ]);
    await waitFor(() => !existsSync(files().state), 5000);
    expect(existsSync(files().pending)).toBe(false);
    expect(commandCalls(out)).toHaveLength(1);
  });
});
