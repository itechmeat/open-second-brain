/**
 * The pulse board's change command, on the side of the refresh
 * (design D7): the queue of changes, the rule that says whether a
 * dispatcher serves it, and the dispatcher's start.
 *
 * `refreshPulse` calls {@link queuePulseChanges} under its
 * refresh lock, only after it wrote a snapshot with a non-empty diff, and
 * {@link checkPulseQueue} on every path but an incomplete read and a
 * baseline. Nothing here runs the operator's command: the dispatcher
 * (`o2b brain pulse trigger run`, `trigger-run.ts`) does, in a
 * detached process of its own, so a board write never waits for it.
 * Every failure is a line in the device-local trigger log and never
 * reaches the caller.
 *
 * Files, in the board's folder of the store's device-local state:
 *
 *  - `trigger-pending.json`: the queue, rewritten atomically under the
 *    refresh lock (never an append-mode file);
 *  - `trigger-state.json`: which dispatcher runs (`pid`, its process
 *    start identity `started`, its last beat `beat_at`), and, while it
 *    runs the command, that command (`command`: its `pid` and `started`),
 *    so the dispatcher that takes the file over from one that was killed
 *    stops it before its own first call;
 *  - `trigger.log`: one line per failure, kept to its last 200 lines;
 *  - `trigger-run.log`: the dispatcher's own error output, emptied at
 *    each start.
 */

import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  PULSE_COMMAND_TIMEOUT_MS,
  PULSE_COMMAND_WINDOW_MS,
  resolvePulseCommand,
  resolvePulseCommandTimeoutMs,
  resolvePulseCommandWindowMs,
} from "../config.ts";
import { atomicWriteText } from "../fs-atomic.ts";
import { o2bCommand, spawnSelfDetached } from "../maintenance/o2b-command.ts";
import { withLocalLock } from "../store/local-lock.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { holderLiveness, processAlive } from "../store-migration/holder-liveness.ts";
import {
  PULSE_REFRESH_LOCK,
  PULSE_STATE_DIR,
  PULSE_TRIGGER_ERRORS_FILE,
  PULSE_TRIGGER_GRACE_MS,
  PULSE_TRIGGER_LOG_FILE,
  PULSE_TRIGGER_LOG_LINES,
  PULSE_TRIGGER_PENDING_FILE,
  PULSE_TRIGGER_SCHEMA,
  PULSE_TRIGGER_STATE_FILE,
} from "./constants.ts";
import type {
  PulseChanges,
  PulseTriggerCommand,
  PulseTriggerHolder,
  PulseTriggerQueue,
  PulseTriggerState,
} from "./types.ts";

/** The change command's files and the refresh lock beside them. */
export interface PulseTriggerFiles {
  readonly dir: string;
  readonly pending: string;
  readonly state: string;
  readonly log: string;
  readonly errors: string;
  /** The refresh lock's target (design D5), which also guards the queue and the state. */
  readonly lock: string;
}

/** The change command's files of this machine's board. */
export function pulseTriggerFiles(store: StoreHandle): PulseTriggerFiles {
  const dir = join(store.deviceStateDir, PULSE_STATE_DIR);
  return {
    dir,
    pending: join(dir, PULSE_TRIGGER_PENDING_FILE),
    state: join(dir, PULSE_TRIGGER_STATE_FILE),
    log: join(dir, PULSE_TRIGGER_LOG_FILE),
    errors: join(dir, PULSE_TRIGGER_ERRORS_FILE),
    lock: join(dir, PULSE_REFRESH_LOCK),
  };
}

const isoOf = (ms: number): string => new Date(ms).toISOString();

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * Append one line to the trigger log, keeping its last 200 lines by
 * rewriting it atomically. The caller holds the refresh lock when another
 * process may write the log too. Never throws.
 */
export function appendPulseTriggerLog(
  store: StoreHandle,
  message: string,
  now: number = Date.now(),
): void {
  const files = pulseTriggerFiles(store);
  try {
    let lines: string[] = [];
    try {
      lines = readFileSync(files.log, "utf8")
        .split("\n")
        .filter((line) => line !== "");
    } catch {
      // no log yet
    }
    lines.push(`${isoOf(now)} ${message.replace(/[\r\n]+/g, " ")}`);
    mkdirSync(files.dir, { recursive: true });
    atomicWriteText(files.log, `${lines.slice(-PULSE_TRIGGER_LOG_LINES).join("\n")}\n`);
  } catch {
    // the log is best effort
  }
}

/** A queue file that is there and cannot be read, with the read failure. */
export interface UnreadableTriggerQueue {
  readonly unreadable: string;
}

/**
 * The queue: `null` when there is none, `"corrupt"` when content that was
 * read does not parse (only that is removed as corrupt), and
 * {@link UnreadableTriggerQueue} when the file is there and cannot be
 * read: its content may be a whole batch, so it is left in place.
 */
export function readTriggerQueue(
  path: string,
): PulseTriggerQueue | null | "corrupt" | UnreadableTriggerQueue {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    const failure = err as NodeJS.ErrnoException;
    if (failure.code === "ENOENT") return null;
    return { unreadable: messageOf(err) };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return "corrupt";
  }
  if (
    !isRecord(parsed) ||
    parsed["schema"] !== PULSE_TRIGGER_SCHEMA ||
    typeof parsed["first_queued_at"] !== "string" ||
    (parsed["previous_change_at"] !== null && typeof parsed["previous_change_at"] !== "string") ||
    !Array.isArray(parsed["changes"]) ||
    !Array.isArray(parsed["line_changes"])
  ) {
    return "corrupt";
  }
  return parsed as unknown as PulseTriggerQueue;
}

/** Whether `value` names a dispatcher: a positive pid, a start identity or `null`, a beat. */
function isHolder(value: unknown): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    Number.isInteger(value["pid"]) &&
    (value["pid"] as number) > 0 &&
    (value["started"] === null || typeof value["started"] === "string") &&
    typeof value["beat_at"] === "string"
  );
}

/** Whether `value` names a command a dispatcher runs: a positive pid and a start identity or `null`. */
function isCommand(value: unknown): value is PulseTriggerCommand {
  return (
    isRecord(value) &&
    Number.isInteger(value["pid"]) &&
    (value["pid"] as number) > 0 &&
    (value["started"] === null || typeof value["started"] === "string")
  );
}

/** The liveness file, or `null` when there is none or it does not parse. */
export function readTriggerState(path: string): PulseTriggerState | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!isHolder(parsed) || (parsed["replaces"] !== undefined && !isHolder(parsed["replaces"]))) {
      return null;
    }
    if (parsed["command"] !== undefined && !isCommand(parsed["command"])) return null;
    return parsed as unknown as PulseTriggerState;
  } catch {
    return null;
  }
}

/** Write the liveness file atomically. */
export function writeTriggerState(path: string, state: PulseTriggerState): void {
  atomicWriteText(path, `${JSON.stringify(state)}\n`);
}

/** How long a beat stays fresh: the window plus the time limit plus a grace. */
function freshBeatMs(configPath: string | undefined): number {
  try {
    return (
      resolvePulseCommandWindowMs(configPath) +
      resolvePulseCommandTimeoutMs(configPath) +
      PULSE_TRIGGER_GRACE_MS
    );
  } catch {
    return (
      PULSE_COMMAND_WINDOW_MS.fallback + PULSE_COMMAND_TIMEOUT_MS.fallback + PULSE_TRIGGER_GRACE_MS
    );
  }
}

/** How old `holder`'s beat is, in milliseconds (`Infinity` when it does not parse). */
function beatAge(holder: PulseTriggerHolder, now: number): number {
  const beat = Date.parse(holder.beat_at);
  return Number.isFinite(beat) ? now - beat : Number.POSITIVE_INFINITY;
}

/** Whether `holder`'s beat is at most the window plus the time limit plus the grace old. */
function freshBeat(holder: PulseTriggerHolder, now: number, configPath?: string): boolean {
  return beatAge(holder, now) <= freshBeatMs(configPath);
}

/**
 * Whether the dispatcher `state` names runs, by the cheap judge the
 * refresh paths use (design D7): its pid is alive by the signal probe and
 * its beat is fresh. No identity query and no process start. A healthy
 * dispatcher beats before every run and a run lasts at most the time
 * limit, so a stale beat means it does not serve the queue: a dispatcher
 * that died before it beat again and whose pid another process took, or
 * one that stopped. A new dispatcher may then start; its own start makes
 * the exact check ({@link dispatcherTrulyRuns}).
 */
export function dispatcherRuns(
  state: PulseTriggerState | null,
  now: number,
  configPath?: string,
): boolean {
  if (state === null || !processAlive(state.pid)) return false;
  return freshBeat(state, now, configPath);
}

/**
 * The exact judge, paid only by a dispatcher's own start, in the
 * background: `holder` runs when its pid is alive and either its beat is
 * fresh or its process start identity is the recorded one and its beat is
 * under the hand-back ceiling, twice the fresh-beat bound. A holder with
 * no recorded identity, or one that cannot be read, and a stale beat does
 * not count as running; nor does one whose beat is past the ceiling: a
 * healthy dispatcher beats at least once per bound (a run settles by the
 * limit plus a second), so it is stuck (stopped, or held by a run that
 * never settled), and a new start that handed it the file back would
 * leave the queue unserved while every write started another dispatcher.
 */
export function dispatcherTrulyRuns(
  holder: PulseTriggerHolder,
  now: number,
  configPath?: string,
): boolean {
  if (!processAlive(holder.pid)) return false;
  const bound = freshBeatMs(configPath);
  const age = beatAge(holder, now);
  if (age <= bound) return true;
  if (age > 2 * bound) return false;
  return holderLiveness(holder.pid, holder.started) === "alive";
}

/** What {@link configuredPulseCommand} answers. */
export type ConfiguredCommand =
  | { readonly kind: "command"; readonly command: string }
  | { readonly kind: "none" }
  | { readonly kind: "unreadable"; readonly reason: string };

/**
 * The change command the machine config sets: a `command`; `none` for a
 * config that was read and sets none (or a blank one); `unreadable` for a
 * config that cannot be read at this moment, with the read failure. The
 * three are never confused: `none` alone removes a queue, and `unreadable`
 * leaves everything for the next entry point, as the operator's command
 * may well be set behind the failure.
 */
export function configuredPulseCommand(configPath: string | undefined): ConfiguredCommand {
  try {
    const command = resolvePulseCommand(configPath);
    return command === undefined ? { kind: "none" } : { kind: "command", command };
  } catch (err) {
    return { kind: "unreadable", reason: messageOf(err) };
  }
}

/**
 * Start the dispatcher, detached, and record its pid with no start
 * identity and a fresh beat, so no second refresh starts another. The
 * caller holds the refresh lock. A failure to start is logged and leaves
 * the queue for the next entry point.
 */
function startDispatcher(
  store: StoreHandle,
  now: number,
  configPath: string | undefined,
  previous: PulseTriggerState | null,
): void {
  const files = pulseTriggerFiles(store);
  // The dispatcher this one starts over, when its pid is still alive (its
  // beat is stale, or the cheap judge would have kept it), or the one that
  // dispatcher itself was started over: the new start checks it exactly.
  let replaces: PulseTriggerHolder | undefined;
  if (previous !== null) {
    replaces = processAlive(previous.pid)
      ? { pid: previous.pid, started: previous.started, beat_at: previous.beat_at }
      : previous.replaces;
  }
  try {
    const { pid } = spawnSelfDetached([...o2bCommand(), "brain", "pulse", "trigger", "run"], {
      stderrLog: files.errors,
      // The dispatcher reads the machine config this refresh read.
      ...(configPath !== undefined
        ? { env: { ...process.env, OPEN_SECOND_BRAIN_CONFIG: configPath } }
        : {}),
    });
    writeTriggerState(files.state, {
      pid,
      started: null,
      beat_at: isoOf(now),
      ...(replaces !== undefined ? { replaces } : {}),
      // The command the dispatcher replaced ran when it died or stopped: the
      // new one stops it before its first run, when it is still alive.
      ...(previous?.command !== undefined ? { command: previous.command } : {}),
    });
  } catch (err) {
    appendPulseTriggerLog(
      store,
      `could not start the change command dispatcher: ${messageOf(err)}`,
      now,
    );
  }
}

/** What {@link queuePulseChanges} takes. */
export interface QueueChangesInput {
  /** The `last_change_at` of the snapshot this rebuild replaced. */
  readonly previousChangeAt: string | null;
  readonly changes: PulseChanges;
  readonly now: number;
  readonly configPath?: string;
}

/**
 * Queue a written rebuild's changes for the change command and make sure
 * a dispatcher serves them (design D7). Runs under the refresh lock, only
 * after the snapshot was written and only with a non-empty diff; with no
 * command configured it does nothing, and with a machine config that
 * cannot be read it queues the changes but starts no dispatcher (design
 * D7). A queue that is absent or empty
 * starts a batch (`previous_change_at` and `first_queued_at` set now);
 * otherwise the changes are appended. A queue file whose read content does
 * not parse is replaced and named in the log; one that cannot be read is
 * left as it is, the failure is logged and no dispatcher is started for
 * it (it could not read the queue either). Never throws.
 */
export function queuePulseChanges(store: StoreHandle, input: QueueChangesInput): void {
  const configured = configuredPulseCommand(input.configPath);
  if (configured.kind === "none") return;
  const files = pulseTriggerFiles(store);
  try {
    const read = readTriggerQueue(files.pending);
    if (read !== null && typeof read === "object" && "unreadable" in read) {
      appendPulseTriggerLog(
        store,
        `could not read ${PULSE_TRIGGER_PENDING_FILE} (${read.unreadable}): left it as it is`,
        input.now,
      );
      return;
    }
    if (read === "corrupt") {
      appendPulseTriggerLog(
        store,
        `replaced ${PULSE_TRIGGER_PENDING_FILE}, which did not parse`,
        input.now,
      );
    }
    const open =
      read === null ||
      read === "corrupt" ||
      (read.changes.length === 0 && read.line_changes.length === 0)
        ? null
        : read;
    const queue: PulseTriggerQueue =
      open === null
        ? {
            schema: PULSE_TRIGGER_SCHEMA,
            previous_change_at: input.previousChangeAt,
            first_queued_at: isoOf(input.now),
            changes: input.changes.changes,
            line_changes: input.changes.line_changes,
          }
        : {
            ...open,
            changes: [...open.changes, ...input.changes.changes],
            line_changes: [...open.line_changes, ...input.changes.line_changes],
          };
    mkdirSync(files.dir, { recursive: true });
    atomicWriteText(files.pending, `${JSON.stringify(queue)}\n`);
  } catch (err) {
    appendPulseTriggerLog(store, `could not queue a board change: ${messageOf(err)}`, input.now);
    return;
  }
  if (configured.kind === "unreadable") return;
  const state = readTriggerState(files.state);
  if (!dispatcherRuns(state, input.now, input.configPath)) {
    startDispatcher(store, input.now, input.configPath, state);
  }
}

/** What {@link checkPulseQueue} takes. */
export interface CheckQueueInput {
  readonly now: number;
  readonly configPath?: string;
  /** How long to wait for the refresh lock; absent: the store lock wait. */
  readonly budgetMs?: number;
  /** The caller already holds the refresh lock. */
  readonly locked: boolean;
}

/**
 * The queue check (design D5 step 5, D7): when a queue exists and no
 * dispatcher runs, start one, under the refresh lock and after checking
 * again under it. A dispatcher killed mid-run leaves no queue (it removed
 * the file before it spawned its command) but its liveness file naming
 * the command, whose time limit died with it: a liveness file that names
 * no running dispatcher and a command starts a dispatcher too, which
 * stops that command. A liveness file that names no running dispatcher,
 * no command and belongs with no queue serves nothing: it is removed
 * under the lock, after a check under it, so the idle entry points stop
 * reading it. A lock busy past the caller's wait leaves it to the next
 * entry point, and so does a machine config that cannot be read: no
 * dispatcher is started for it and nothing is removed. When nothing is
 * queued and no liveness file exists, two `statSync` calls are the whole
 * cost. Never throws.
 */
export function checkPulseQueue(store: StoreHandle, input: CheckQueueInput): void {
  const files = pulseTriggerFiles(store);
  const queued = (): boolean => {
    try {
      statSync(files.pending);
      return true;
    } catch {
      return false;
    }
  };
  /** A liveness file naming no running dispatcher and a command it left running. */
  const leftCommand = (): boolean => {
    const state = readTriggerState(files.state);
    return (
      state !== null &&
      state.command !== undefined &&
      !dispatcherRuns(state, input.now, input.configPath)
    );
  };
  try {
    if (!queued()) {
      statSync(files.state);
      const state = readTriggerState(files.state);
      if (state === null || dispatcherRuns(state, input.now, input.configPath)) return;
      if (state.command === undefined) {
        // A dispatcher that died with nothing queued and no command left
        // running: the file names nothing to serve or to stop.
        const removeIfIdle = (): void => {
          const again = readTriggerState(files.state);
          if (
            again !== null &&
            again.command === undefined &&
            !dispatcherRuns(again, input.now, input.configPath)
          )
            rmSync(files.state, { force: true });
        };
        if (input.locked) removeIfIdle();
        else withLocalLock(files.lock, removeIfIdle, input.budgetMs);
        return;
      }
    }
    if (dispatcherRuns(readTriggerState(files.state), input.now, input.configPath)) return;
    const startUnlessServed = (): void => {
      if (!queued() && !leftCommand()) return;
      const state = readTriggerState(files.state);
      if (dispatcherRuns(state, input.now, input.configPath)) return;
      // Read here, where a process would start: a dispatcher started for a
      // config that cannot be read would only log the failure and leave.
      if (configuredPulseCommand(input.configPath).kind === "unreadable") return;
      startDispatcher(store, input.now, input.configPath, state);
    };
    if (input.locked) startUnlessServed();
    else withLocalLock(files.lock, startUnlessServed, input.budgetMs);
  } catch {
    // a busy lock or an unreadable state: the next entry point checks again
  }
}
