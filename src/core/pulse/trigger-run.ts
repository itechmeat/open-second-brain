/**
 * The pulse board's change command, on the side of the dispatcher
 * (design D7): the loop `o2b brain pulse trigger run` runs, and the
 * runner that hands the operator's command one JSON document on standard
 * input through the platform shell.
 *
 * The dispatcher holds the refresh lock only to read and rewrite the
 * queue and the liveness file, never while the command runs:
 *
 *  1. start: when the liveness file names another dispatcher that runs,
 *     exit, and when it names one that does not, stop the command it left
 *     running; when the machine config sets no command any more, remove
 *     the queue and the liveness file, log it and exit; when it cannot be
 *     read, log the read failure, remove nothing and exit; else record
 *     this process (its start identity, read before the lock, and a beat);
 *  2. loop: when the liveness file no longer names this process, exit;
 *     when the queue is absent or empty, remove it and the liveness file
 *     in the same lock hold and exit (a refresh that queues after that
 *     finds no dispatcher and starts one); when the queue cannot be read,
 *     log the read failure, remove the liveness file and exit, the queue
 *     left whole (only content that does not parse is removed as corrupt;
 *     a queue the previous build wrote is carried over to schema 2, the
 *     changes whose fields or recent changes do not allow it dropped with
 *     one log line);
 *     else beat; when the batch's
 *     window is still ahead, sleep until it ends; else take the queue,
 *     run the command, log a failure, and loop. A machine config that
 *     cannot be read at a step ends the dispatcher, the queue left whole.
 *
 * At most one call runs at a time on a machine, and changes queued during
 * a run make the next call after it ends. A dispatcher records the command
 * it runs in the liveness file, so that one killed mid-run, whose command
 * lost its time limit with it, is stopped by the dispatcher that takes the
 * file over, before its own first run; SIGTERM and SIGINT stop the running
 * command the same way and then end the dispatcher.
 */

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { rmSync } from "node:fs";
import { resolve } from "node:path";

import { resolvePulseCommandTimeoutMs, resolvePulseCommandWindowMs } from "../config.ts";
import { treeKillInvocation } from "../runtime/run-program.ts";
import { shellArgv } from "../reliability/command-bridge.ts";
import { LockBusyError, withLocalLock } from "../store/local-lock.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { processAlive } from "../runtime/process-alive.ts";
import { processStartIdentity } from "../runtime/process-identity.ts";
import { holderLiveness, type HolderProbes } from "../store/holder-liveness.ts";
import {
  PULSE_COMMAND_SETTLE_MS,
  PULSE_TRIGGER_PENDING_FILE,
  PULSE_TRIGGER_SCHEMA,
  PULSE_TRIGGER_TEST_BUFFER,
} from "./constants.ts";
import { PULSE_FIXED_LANGUAGE, PULSE_STRINGS, pulseGroupLabel } from "./i18n.ts";
import { pulseSnapshotIndex, pulseSnapshotPath, readPulseSnapshot } from "./snapshot.ts";
import {
  appendPulseTriggerLog,
  carriedQueueLine,
  pulseTriggerFiles,
  configuredPulseCommand,
  type PulseTriggerFiles,
  dispatcherTrulyRuns,
  namedQueueChanges,
  readTriggerQueue,
  readTriggerState,
  writeTriggerState,
} from "./trigger.ts";
import { compactQueue } from "./causal-scope.ts";
import { foldPulse, readPulseRecords, type PulseFold } from "./fold.ts";
import { pulseSentenced } from "./sentences.ts";
import type {
  PulseItemChange,
  PulseLineChange,
  PulseProjectChange,
  PulseTriggerCommand,
  PulseTriggerPayload,
  PulseTriggerQueue,
  PulseTriggerState,
  SnapshotCounts,
} from "./types.ts";

/** The two looks at a running process the liveness rule of storage judges a holder with. */
const HOLDER_PROBES: HolderProbes = {
  alive: (pid) => processAlive(pid),
  identity: (pid, timeoutMs) => processStartIdentity(pid, timeoutMs),
};

const isoOf = (ms: number): string => new Date(ms).toISOString();

/**
 * The agent that raised an item, from the board's records, archived items
 * included: the queue a release before left names a silence by an item,
 * and an item that left the board is in no snapshot. The board is folded
 * once, on the first item asked for; a board that cannot be read names
 * none.
 */
function agentOfRecords(store: StoreHandle, now: number): (item: string) => string | null {
  let fold: PulseFold | null | undefined;
  return (item) => {
    if (fold === undefined) {
      try {
        fold = foldPulse(readPulseRecords(store).records, { now });
      } catch {
        fold = null;
      }
    }
    return fold?.items.get(item)?.agent ?? null;
  };
}

/** What {@link pulsePayload} takes. */
interface PayloadInput {
  readonly event: PulseTriggerPayload["event"];
  readonly storeId: string | null;
  readonly device: string | null;
  readonly snapshotPath: string | null;
  readonly counts: SnapshotCounts | null;
  readonly previousChangeAt: string | null;
  readonly changes: ReadonlyArray<PulseItemChange>;
  readonly lineChanges: ReadonlyArray<PulseLineChange>;
  readonly projectChanges: ReadonlyArray<PulseProjectChange>;
}

/**
 * The document the command reads (design D7). `seconds_since_previous`
 * counts whole seconds from `previous_change_at` to the batch's earliest
 * change, never below 0 (a record from a device whose clock is behind),
 * and is `null` with no previous change.
 */
function pulsePayload(input: PayloadInput): PulseTriggerPayload {
  let earliest: number | null = null;
  // The top-level `language`, kept for compatibility (change
  // pulse-writing-language): the tag of the newest change that carries
  // one, the later in the document on a tie, else the fixed words' `en`.
  let newest: { readonly ms: number; readonly tag: string } | null = null;
  for (const change of [...input.changes, ...input.lineChanges, ...input.projectChanges]) {
    const ms = Date.parse(change.at);
    if (Number.isFinite(ms) && (earliest === null || ms < earliest)) earliest = ms;
    const tag = change.language ?? null;
    if (tag !== null && Number.isFinite(ms) && (newest === null || ms >= newest.ms))
      newest = { ms, tag };
  }
  const previous =
    input.previousChangeAt === null ? Number.NaN : Date.parse(input.previousChangeAt);
  return {
    schema: PULSE_TRIGGER_SCHEMA,
    event: input.event,
    store_id: input.storeId,
    device: input.device,
    language: newest?.tag ?? PULSE_FIXED_LANGUAGE,
    changes: input.changes,
    line_changes: input.lineChanges,
    project_changes: input.projectChanges,
    previous_change_at: input.previousChangeAt,
    seconds_since_previous:
      earliest === null || !Number.isFinite(previous)
        ? null
        : Math.max(0, Math.floor((earliest - previous) / 1000)),
    snapshot: input.snapshotPath,
    counts: input.counts,
  };
}

/** One run of the command. */
export interface PulseCommandRun {
  /** The exit status, `null` when it was stopped or did not start. */
  readonly status: number | null;
  readonly signal: string | null;
  /** Stopped at its time limit. */
  readonly timedOut: boolean;
  /** Why it could not start, `null` otherwise. */
  readonly error: string | null;
  /** Captured output past {@link PULSE_TRIGGER_TEST_BUFFER} bytes of a stream was dropped. */
  readonly truncated: boolean;
  /** Captured output (`trigger test` only; "" otherwise). */
  readonly stdout: string;
  readonly stderr: string;
  /** The log line of a stop at the time limit that failed or timed out; `null` otherwise. */
  readonly stopFailure: string | null;
}

/** How long the Windows tree stop (`taskkill`) may take before it is given up. */
const TREE_STOP_LIMIT_MS = 5_000;

/**
 * Stop a command with the processes of its process group: on POSIX the
 * group (the command leads one of its own) gets the kill signal, which no
 * command can ignore; on Windows its process tree is ended with
 * `taskkill /T /F`, given up after {@link TREE_STOP_LIMIT_MS}. A process
 * that left the group (a new session) is not stopped. Returns the log
 * line of a Windows stop that failed or timed out (the tree may run on),
 * `null` otherwise.
 */
function stopCommandTree(pid: number): string | null {
  const invocation = treeKillInvocation(pid, process.platform);
  if (invocation === null) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // The group is gone already.
    }
    return null;
  }
  let result: ReturnType<typeof spawnSync>;
  try {
    result = spawnSync(invocation.command, [...invocation.args], {
      stdio: "ignore",
      windowsHide: true,
      timeout: TREE_STOP_LIMIT_MS,
    });
  } catch (err) {
    return `the stop of the change command ${pid} failed: ${err instanceof Error ? err.message : String(err)}`;
  }
  const failure = result.error as NodeJS.ErrnoException | undefined;
  if (failure?.code === "ETIMEDOUT")
    return `the stop of the change command ${pid} was given up after ${TREE_STOP_LIMIT_MS} ms: a program it started may run on`;
  if (failure !== undefined)
    return `the stop of the change command ${pid} failed: ${failure.message}`;
  if (result.status !== 0)
    return `the stop of the change command ${pid} ended with status ${result.status}: a program it started may run on`;
  return null;
}

/** Up to {@link PULSE_TRIGGER_TEST_BUFFER} bytes of one captured stream. */
class CapturedStream {
  private readonly chunks: Buffer[] = [];
  private bytes = 0;
  cut = false;

  add(chunk: Buffer): void {
    const room = PULSE_TRIGGER_TEST_BUFFER - this.bytes;
    if (room <= 0) {
      this.cut = true;
      return;
    }
    const kept = chunk.length > room ? chunk.subarray(0, room) : chunk;
    if (kept.length < chunk.length) this.cut = true;
    this.chunks.push(kept);
    this.bytes += kept.length;
  }

  text(): string {
    return Buffer.concat(this.chunks).toString("utf8");
  }
}

/** The run of a command that could not start. */
function notStarted(err: unknown): PulseCommandRun {
  return {
    status: null,
    signal: null,
    timedOut: false,
    error: err instanceof Error ? err.message : String(err),
    truncated: false,
    stdout: "",
    stderr: "",
    stopFailure: null,
  };
}

/**
 * Run `cmd` once through the platform shell with `input` on standard
 * input, stopped at `timeoutMs` with the processes of its process group
 * (on POSIX it runs in a process group of its own, which gets the kill
 * signal at the limit; on Windows its tree is ended; a process that left
 * the group, in a session of its own, is not stopped). A child the command leaves running
 * when it exits before the limit is its own, unless it holds the captured
 * output: a captured run ends when its output closes, so such a child is
 * stopped at the limit. The run settles at most
 * {@link PULSE_COMMAND_SETTLE_MS} after the stop, even when a process
 * the stop cannot reach (one that left the group, a tree `taskkill`
 * missed) holds an output pipe. The dispatcher drops the output; `capture`
 * (for `trigger test`) keeps up to 1 MiB of each stream. `onSpawn` hears
 * the command's pid once it runs, and `onEnd` that the run is over.
 */
async function runPulseCommandOnce(
  cmd: string,
  input: string,
  timeoutMs: number,
  capture = false,
  onSpawn: (pid: number) => void = () => undefined,
  onEnd: () => void = () => undefined,
): Promise<PulseCommandRun> {
  const [shell, argv] = shellArgv(cmd);
  const windows = process.platform === "win32";
  return await new Promise<PulseCommandRun>((settle) => {
    let child: ChildProcess;
    try {
      child = spawn(shell, argv, {
        // A process group of its own on POSIX, so the limit reaches its children.
        detached: process.platform !== "win32",
        windowsVerbatimArguments: windows,
        windowsHide: true,
        stdio: ["pipe", capture ? "pipe" : "ignore", capture ? "pipe" : "ignore"],
      });
    } catch (err) {
      settle(notStarted(err));
      return;
    }
    if (child.pid !== undefined) onSpawn(child.pid);
    const stdout = new CapturedStream();
    const stderr = new CapturedStream();
    let settled = false;
    let exited = false;
    let timedOut = false;
    let exitStatus: number | null = null;
    let exitSignal: NodeJS.Signals | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let stopFailure: string | null = null;
    const ran = (status: number | null, signal: NodeJS.Signals | null): PulseCommandRun => ({
      status: timedOut ? null : status,
      signal,
      timedOut,
      error: null,
      truncated: stdout.cut || stderr.cut,
      stdout: capture ? stdout.text() : "",
      stderr: capture ? stderr.text() : "",
      stopFailure,
    });
    const timer = setTimeout(() => {
      // Still running at the limit: stop it with its children. A command
      // that exited, leaving a child that holds its output open, has that
      // child stopped here too, so the run ends by the limit.
      timedOut = !exited;
      if (child.pid !== undefined) stopFailure = stopCommandTree(child.pid);
      // "close" waits for every output pipe, and a process the stop cannot
      // reach may hold one: settle from what is known a short grace later.
      settleTimer = setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        finish(ran(exitStatus, exitSignal));
      }, PULSE_COMMAND_SETTLE_MS);
    }, timeoutMs);
    const finish = (run: PulseCommandRun): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (settleTimer !== null) clearTimeout(settleTimer);
      onEnd();
      settle(run);
    };
    child.once("exit", (status: number | null, signal: NodeJS.Signals | null) => {
      exited = true;
      exitStatus = status;
      exitSignal = signal;
    });
    child.once("error", (err) => {
      // A command that could not start has no pid; one that did ends with "close".
      if (child.pid === undefined) finish(notStarted(err));
    });
    child.stdout?.on("data", (chunk: Buffer) => stdout.add(chunk));
    child.stderr?.on("data", (chunk: Buffer) => stderr.add(chunk));
    // A command that does not read its input closes the pipe; that is no failure.
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(input);
    child.once("close", (status: number | null, signal: NodeJS.Signals | null) => {
      finish(ran(status, signal));
    });
  });
}

/** The log line of a run that failed, or `null` for exit status 0. */
export function pulseCommandFailure(run: PulseCommandRun, timeoutMs: number): string | null {
  if (run.timedOut) return `pulse command stopped at its time limit of ${timeoutMs} ms`;
  if (run.status === 0) return null;
  if (run.status !== null) return `pulse command exited with status ${run.status}`;
  if (run.error !== null) return `pulse command could not start: ${run.error}`;
  return `pulse command stopped by signal ${run.signal ?? "unknown"}`;
}

/**
 * How long one wait for the refresh lock lasts: the dispatcher's own
 * budget, not the store's (`OPEN_SECOND_BRAIN_LOCK_WAIT_MS`), which an
 * operator may shorten to a few hundred milliseconds for hooks.
 */
const LOCK_WAIT_MS = 1_000;

/** Run `fn` under the refresh lock; `null` when the lock stays busy past {@link LOCK_WAIT_MS}. */
function locked<T>(files: PulseTriggerFiles, fn: () => T): T | null {
  try {
    return withLocalLock(files.lock, fn, LOCK_WAIT_MS);
  } catch (err) {
    if (err instanceof LockBusyError) return null;
    throw err;
  }
}

/** The log line of a machine config that could not be read, naming the read failure. */
const UNREADABLE_CONFIG_LINE = (reason: string): string =>
  `the machine config could not be read (${reason}): left the queue for the next entry point and ran nothing`;

/** A log line written under the refresh lock, or without it when the lock stays busy. */
function logLocked(store: StoreHandle, files: PulseTriggerFiles, message: string): void {
  if (locked(files, () => appendPulseTriggerLog(store, message)) === null) {
    appendPulseTriggerLog(store, message);
  }
}

/** How often the record of a running command is retried after a lock wait that stayed busy. */
const RECORD_RETRY_MS = 300;

/** The command record was written, or nothing is owed: no retry. */
type RecordOutcome =
  | { readonly kind: "settled" }
  /** The lock stayed busy, or the write threw: the record is still owed. */
  | { readonly kind: "owed" };

/**
 * Write the record of the command this dispatcher runs to the liveness
 * file under the refresh lock, as the file is written otherwise; `command`
 * is read under the lock, so a record owed when the run ended meanwhile
 * is never written after its removal. A write without the lock could
 * overwrite a takeover written under it, so a lock that stays busy past
 * the budget writes nothing. Nothing is written once the file names
 * another dispatcher. A write that throws is owed like a busy lock: the
 * record is retried until it is written, the file names another
 * dispatcher or the run ends. Never throws.
 */
function recordCommandNow(
  files: PulseTriggerFiles,
  command: () => PulseTriggerCommand | undefined,
): RecordOutcome {
  let outcome: RecordOutcome = { kind: "owed" };
  const write = (): void => {
    const state = readTriggerState(files.state);
    if (state === null || state.pid !== process.pid) {
      outcome = { kind: "settled" };
      return;
    }
    const running = command();
    try {
      writeTriggerState(files.state, {
        pid: state.pid,
        started: state.started,
        beat_at: state.beat_at,
        ...(state.replaces !== undefined ? { replaces: state.replaces } : {}),
        ...(running !== undefined ? { command: running } : {}),
      });
    } catch {
      // The write failed (a full disk, say): the record is owed still.
      return;
    }
    outcome = { kind: "settled" };
  };
  try {
    locked(files, write);
  } catch {
    // the file stays as it is
  }
  return outcome;
}

/**
 * Stop the command a dispatcher that no longer runs left behind (it was
 * killed mid-run, so the command's time limit died with it), when that
 * command's process is alive with the start identity recorded for it, and
 * name it in the trigger log. One whose identity was not recorded, or
 * whose pid another process took since, is left alone.
 */
function stopLeftCommand(store: StoreHandle, state: PulseTriggerState, now: number): void {
  const command = state.command;
  if (
    command === undefined ||
    holderLiveness(command.pid, command.started, HOLDER_PROBES) !== "alive"
  )
    return;
  const stopFailure = stopCommandTree(command.pid);
  // The dispatcher that ran the command: the one recorded with it, or else
  // the one a refresh started this dispatcher over, or the file's own.
  const owner = command.dispatcher ?? state.replaces?.pid ?? state.pid;
  appendPulseTriggerLog(
    store,
    `stopped the change command ${command.pid} left running by dispatcher ${owner}, which no longer runs`,
    now,
  );
  if (stopFailure !== null) appendPulseTriggerLog(store, stopFailure, now);
}

const removeQuietly = (path: string): void => rmSync(path, { force: true });

/**
 * The time limit and the window, an ignored value named in the log once
 * per dispatcher (`logged` holds the ones named already).
 */
function limits(
  store: StoreHandle,
  configPath: string | undefined,
  logged: Set<string>,
): { readonly timeoutMs: number; readonly windowMs: number } {
  const ignored = (key: string) => (raw: string) => {
    const seen = `${key}\u0000${raw}`;
    if (logged.has(seen)) return;
    logged.add(seen);
    appendPulseTriggerLog(
      store,
      `ignored ${key} ${JSON.stringify(raw)}: not a whole number in its range; using the default`,
    );
  };
  return {
    timeoutMs: resolvePulseCommandTimeoutMs(configPath, ignored("pulse_command_timeout_ms")),
    windowMs: resolvePulseCommandWindowMs(configPath, ignored("pulse_command_window_ms")),
  };
}

/** What {@link runPulseDispatcher} takes. */
export interface DispatcherOptions {
  readonly configPath?: string;
  /** Epoch milliseconds now (production passes `Date.now`). */
  readonly now: () => number;
}

type Step =
  | { readonly kind: "exit" }
  | { readonly kind: "sleep"; readonly ms: number }
  | {
      readonly kind: "run";
      readonly queue: PulseTriggerQueue;
      readonly command: string;
      readonly timeoutMs: number;
    };

const NO_COMMAND_LINE =
  "pulse_command is not set in the machine config: removed the queue and ran nothing";

/** The dispatcher's log line for a queue an earlier version wrote, met before the first refresh of this one. */
const WAITING_QUEUE_LINE =
  `${PULSE_TRIGGER_PENDING_FILE} was written by an earlier version: left it whole until the ` +
  "first refresh of the board writes the snapshot it is delivered with";

/**
 * Give up after this many lock waits in a row, each of {@link LOCK_WAIT_MS}
 * and {@link BUSY_SLEEP_MS} (about twelve seconds in all): a lock held
 * that long is stuck, and the next entry point starts a dispatcher again.
 */
const BUSY_TURNS = 10;
/** The sleep between two busy turns, so the lock is not retried in a tight loop. */
const BUSY_SLEEP_MS = 200;

/**
 * The dispatcher (`o2b brain pulse trigger run`): serve the queue
 * until it is empty, one call at a time. Returns the exit code (0).
 */
export async function runPulseDispatcher(
  store: StoreHandle,
  options: DispatcherOptions,
): Promise<number> {
  const files = pulseTriggerFiles(store);
  // Paid here, in the background, never on a write.
  const started = processStartIdentity(process.pid);
  // A busy lock, another dispatcher that runs, or no command: nothing to serve.
  const start = (): "serve" | "done" | "busy" =>
    locked(files, (): "serve" | "done" => {
      const now = options.now();
      const state = readTriggerState(files.state);
      // The exact judge, here only: another dispatcher that truly runs keeps
      // the queue. One the starting refresh judged stale (its pid alive) is
      // named in `replaces`; when it truly runs, it gets the file back.
      if (state !== null && state.pid !== process.pid) {
        if (dispatcherTrulyRuns(state, now, options.configPath)) return "done";
      } else if (state?.replaces !== undefined && state.replaces.pid !== process.pid) {
        const other = state.replaces;
        if (dispatcherTrulyRuns(other, now, options.configPath)) {
          // The holder runs on, and so does the command the file named
          // for it: both go back.
          writeTriggerState(files.state, {
            pid: other.pid,
            started: other.started,
            beat_at: other.beat_at,
            ...(state.command !== undefined ? { command: state.command } : {}),
          });
          return "done";
        }
      }
      // A dispatcher killed mid-run leaves its command running with no
      // limit, and a refresh carries it into the file it writes for this
      // one: no command runs here yet, so the one named is left over, and
      // is stopped before this dispatcher's first run.
      if (state !== null) stopLeftCommand(store, state, now);
      const configured = configuredPulseCommand(options.configPath);
      if (configured.kind === "unreadable") {
        // Nothing is removed: the operator's command may be set behind the
        // read failure, and the next entry point checks again.
        if (state !== null && state.pid === process.pid) removeQuietly(files.state);
        appendPulseTriggerLog(store, UNREADABLE_CONFIG_LINE(configured.reason), now);
        return "done";
      }
      if (configured.kind === "none") {
        removeQuietly(files.pending);
        removeQuietly(files.state);
        appendPulseTriggerLog(store, NO_COMMAND_LINE, now);
        return "done";
      }
      writeTriggerState(files.state, { pid: process.pid, started, beat_at: isoOf(now) });
      return "serve";
    }) ?? "busy";
  // A lock held by a refresh for a few seconds is no reason to leave the
  // queue: the start, like the loop, waits through several busy turns.
  let setup = start();
  for (let turn = 1; setup === "busy" && turn < BUSY_TURNS; turn++) {
    // oxlint-disable-next-line no-await-in-loop -- a busy lock is retried after a sleep
    await Bun.sleep(BUSY_SLEEP_MS);
    setup = start();
  }
  if (setup !== "serve") return 0;
  const logged = new Set<string>();

  // The running command, its record in the liveness file while it runs
  // (`command`, `null` once the run ended), and the signal that ends this
  // dispatcher: SIGTERM and SIGINT stop the command with the processes of
  // its process group (on Windows its process tree). The handler only
  // records the signal; the loop sees the record, removes the liveness
  // file and returns, and the command line ends the process.
  let running: number | null = null;
  let record: PulseTriggerCommand | null = null;
  /**
   * Write the record of the running command, and while the refresh lock
   * stays busy or the write throws retry every {@link RECORD_RETRY_MS}
   * until the record is written, the file names another dispatcher or the
   * run ends: a dispatcher killed during the run must leave a record a
   * takeover can find. Never written without the lock.
   */
  const recordCommand = async (): Promise<void> => {
    for (;;) {
      if (record === null) return;
      if (recordCommandNow(files, () => record ?? undefined).kind === "settled") return;
      // oxlint-disable-next-line no-await-in-loop -- a busy lock is retried after a sleep
      await Bun.sleep(RECORD_RETRY_MS);
    }
  };
  /** The run ended: its record is removed, once, as the file is written otherwise. */
  const forgetCommand = (): void => {
    record = null;
    recordCommandNow(files, () => undefined);
  };
  let stopping: NodeJS.Signals | null = null;
  let wake: (() => void) | null = null;
  const leave = (): void => {
    locked(files, (): true => {
      if (readTriggerState(files.state)?.pid === process.pid) removeQuietly(files.state);
      return true;
    });
  };
  const onSignal = (signal: NodeJS.Signals): void => {
    stopping = signal;
    if (running !== null) {
      const stopFailure = stopCommandTree(running);
      if (stopFailure !== null) appendPulseTriggerLog(store, stopFailure);
    }
    wake?.();
  };
  /**
   * Sleep `ms`, or less when a signal arrives meanwhile: the loop then
   * ends at its next turn instead of waiting the window out. The timer
   * is cleared when the signal wins, so no pending sleep keeps the
   * process alive for the rest of the window.
   */
  const sleepUnlessSignalled = async (ms: number): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sleeping = new Promise<void>((done) => {
      timer = setTimeout(done, ms);
    });
    const signalled = new Promise<void>((rouse) => {
      wake = rouse;
    });
    await Promise.race([sleeping, signalled]);
    clearTimeout(timer);
    wake = null;
  };
  const onTerm = (): void => onSignal("SIGTERM");
  const onInt = (): void => onSignal("SIGINT");
  process.once("SIGTERM", onTerm);
  process.once("SIGINT", onInt);
  try {
    let busy = 0;
    for (;;) {
      // A recorded signal ends the dispatcher: the liveness file goes, and
      // the queue it would have served stays for the next entry point.
      if (stopping !== null) {
        leave();
        return 0;
      }
      const step = locked(files, (): Step => {
        const now = options.now();
        const state = readTriggerState(files.state);
        if (state === null || state.pid !== process.pid) return { kind: "exit" };
        // A queue the previous build wrote is carried over with the snapshot
        // of this build and the index of its generation; before the first
        // refresh wrote them, it is left whole for that refresh.
        let read = readTriggerQueue(files.pending, () => {
          const snapshot = readPulseSnapshot(store);
          const index = snapshot === null ? null : pulseSnapshotIndex(store, snapshot);
          return snapshot === null || index === null ? null : { index, snapshot };
        });
        if (read !== null && typeof read === "object" && "waiting" in read) {
          removeQuietly(files.state);
          appendPulseTriggerLog(store, WAITING_QUEUE_LINE, now);
          return { kind: "exit" };
        }
        // A queue the previous build wrote is delivered in the shape of
        // schema 2; the changes its fields do not allow are dropped, once,
        // with one line in the log.
        if (read !== null && typeof read === "object" && "carried" in read) {
          const line = carriedQueueLine(read);
          if (line !== null) appendPulseTriggerLog(store, line, now);
          read = read.carried;
        }
        if (read !== null && typeof read === "object" && "unreadable" in read) {
          // Not a corrupt file: its content may be a whole batch, so it
          // stays for the next entry point, and nothing runs.
          removeQuietly(files.state);
          appendPulseTriggerLog(
            store,
            `could not read ${PULSE_TRIGGER_PENDING_FILE} (${read.unreadable}): left it in place and ran nothing`,
            now,
          );
          return { kind: "exit" };
        }
        if (read === "corrupt") {
          appendPulseTriggerLog(
            store,
            `${PULSE_TRIGGER_PENDING_FILE} did not parse; removed it`,
            now,
          );
        }
        if (
          read === null ||
          read === "corrupt" ||
          (read.changes.length === 0 &&
            read.line_changes.length === 0 &&
            read.project_changes.length === 0)
        ) {
          removeQuietly(files.pending);
          removeQuietly(files.state);
          return { kind: "exit" };
        }
        // The command, its limit and its window are read again before each
        // step: a command removed meanwhile ends the dispatcher and its
        // queue; a config that cannot be read ends the dispatcher alone.
        const configured = configuredPulseCommand(options.configPath);
        if (configured.kind === "unreadable") {
          removeQuietly(files.state);
          appendPulseTriggerLog(store, UNREADABLE_CONFIG_LINE(configured.reason), now);
          return { kind: "exit" };
        }
        if (configured.kind === "none") {
          removeQuietly(files.pending);
          removeQuietly(files.state);
          appendPulseTriggerLog(store, NO_COMMAND_LINE, now);
          return { kind: "exit" };
        }
        const command = configured.command;
        const { timeoutMs, windowMs } = limits(store, options.configPath, logged);
        // The beat names this dispatcher alone: the command left over (stopped
        // above) and the dispatcher this one replaced are dropped with it.
        writeTriggerState(files.state, {
          pid: state.pid,
          started: state.started,
          beat_at: isoOf(now),
        });
        const due = Date.parse(read.first_queued_at) + windowMs;
        if (Number.isFinite(due) && due > now) return { kind: "sleep", ms: due - now };
        removeQuietly(files.pending);
        return { kind: "run", queue: read, command, timeoutMs };
      });
      if (step === null) {
        busy += 1;
        if (busy >= BUSY_TURNS) return 0;
        // oxlint-disable-next-line no-await-in-loop -- a busy lock is retried after a sleep
        await sleepUnlessSignalled(BUSY_SLEEP_MS);
        continue;
      }
      busy = 0;
      if (step.kind === "exit") return 0;
      if (step.kind === "sleep") {
        // oxlint-disable-next-line no-await-in-loop -- the loop waits for its batch's window
        await sleepUnlessSignalled(Math.max(1, Math.ceil(step.ms)));
        continue;
      }
      const snapshot = readPulseSnapshot(store);
      // A queue an earlier release wrote names no display name: it gets one here.
      // Then the queue is compacted to its causes (change pulse-causal-scope):
      // a queue an earlier release left with one change per item of a
      // project's record is sent as the one project change, and an item
      // raised and ended before sending is sent as nothing; the log names
      // what was left out or made.
      const compacted = compactQueue(namedQueueChanges(step.queue, snapshot), snapshot, {
        spokenOf: (project) => pulseGroupLabel(project, PULSE_STRINGS),
        agentOf: agentOfRecords(store, options.now()),
      });
      if (compacted.line !== null) logLocked(store, files, compacted.line);
      const named = compacted.changes;
      if (
        named.changes.length === 0 &&
        named.line_changes.length === 0 &&
        named.project_changes.length === 0
      )
        continue;
      const payload = pulsePayload({
        event: "pulse-changed",
        storeId: store.storeId,
        device: store.device,
        snapshotPath: resolve(pulseSnapshotPath(store)),
        counts: snapshot?.counts ?? null,
        previousChangeAt: step.queue.previous_change_at,
        changes: named.changes,
        lineChanges: named.line_changes,
        projectChanges: named.project_changes,
      });
      // oxlint-disable-next-line no-await-in-loop -- one call at a time, by design
      const run = await runPulseCommandOnce(
        step.command,
        JSON.stringify(payload),
        step.timeoutMs,
        false,
        (pid) => {
          running = pid;
          record = { pid, started: processStartIdentity(pid), dispatcher: process.pid };
          void recordCommand();
        },
        () => {
          running = null;
          forgetCommand();
        },
      );
      // A stop at the limit that failed or timed out is named as such: the
      // command or a program it started may run on.
      if (run.stopFailure !== null) logLocked(store, files, run.stopFailure);
      const failure = pulseCommandFailure(run, step.timeoutMs);
      if (failure !== null) logLocked(store, files, failure);
    }
  } finally {
    process.removeListener("SIGTERM", onTerm);
    process.removeListener("SIGINT", onInt);
  }
}

/** What `trigger test` found. */
export type PulseCommandTest =
  | { readonly kind: "no-command" }
  | { readonly kind: "ran"; readonly run: PulseCommandRun; readonly timeoutMs: number };

/**
 * `o2b brain pulse trigger test`: run the configured command once,
 * synchronously, within its time limit, with `event` `pulse-test`
 * and one sample change, capturing its output. `store` is `null` off the
 * store (the payload then names no store, device or snapshot). Writes no
 * board record.
 */
export async function testPulseCommand(
  store: StoreHandle | null,
  configPath: string | undefined,
): Promise<PulseCommandTest> {
  const configured = configuredPulseCommand(configPath);
  // A config that cannot be read answers as one that sets no command: the
  // verb refuses such a config before it comes here, with the read failure.
  if (configured.kind !== "command") return { kind: "no-command" };
  const command = configured.command;
  const timeoutMs =
    store === null
      ? resolvePulseCommandTimeoutMs(configPath)
      : limits(store, configPath, new Set()).timeoutMs;
  const now = isoOf(Date.now());
  const snapshot = store === null ? null : readPulseSnapshot(store);
  // The sample change (change pulse-spoken-name): the fields every change
  // of the document carries.
  const strings = PULSE_STRINGS;
  const sample = strings.sampleSentence;
  const payload = pulsePayload({
    event: "pulse-test",
    storeId: store?.storeId ?? null,
    device: store?.device ?? null,
    snapshotPath: store === null ? null : resolve(pulseSnapshotPath(store)),
    counts: snapshot?.counts ?? null,
    previousChangeAt: null,
    changes: [
      {
        op: "raised",
        token: "o2b1",
        previous_token: null,
        item: "01JD0000000000000000000000",
        kind: "question",
        project: "example",
        project_name: "Example",
        project_spoken_name: pulseGroupLabel("example", strings, "Example"),
        actor: "agent",
        summary: sample,
        waiting: "blocked",
        state: "open",
        origin: "local",
        at: now,
        id: "01JD0000000000000000000001",
        // The sample's own fixed sentence, by its key (change pulse-sentence-key).
        ...pulseSentenced("test.sample"),
        spoken_text: null,
        // A fixed sentence is never spoken (change pulse-writing-language).
        spoken: null,
        spoken_summary: null,
        language: null,
        details: null,
        changed: null,
        answer: null,
        reason: null,
      },
    ],
    lineChanges: [],
    projectChanges: [],
  });
  return {
    kind: "ran",
    run: await runPulseCommandOnce(command, JSON.stringify(payload), timeoutMs, true),
    timeoutMs,
  };
}
