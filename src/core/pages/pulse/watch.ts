/**
 * The pulse board's watch service (design D10, D13): one process per store
 * and machine that keeps the device-local snapshot current, rewrites the
 * Markdown page on the machine that holds the view writer role, feeds the
 * change command, appends the renumbers a collision owes, and serves the
 * live web page, with no agent session, tool server or model.
 *
 * One check ({@link runWatchTick}):
 *
 *  1. the board's refresh (`refreshPulse`): the cheap check of the
 *     `pulse` and `settings` shards and of the next time-driven change,
 *     then, when something changed, the rebuild under the refresh lock,
 *     held for that check only, which also writes the page on the writer
 *     machine and queues the change command (design D5, D7). A shard that
 *     cannot be read whole writes nothing: the last complete snapshot and
 *     page stay, and the next check tries again;
 *  2. a displaced item with no renumber (design D2): one `pulse-renumber`
 *     each, under the board's write lock (`pulseRenumberDisplaced`), and
 *     the refresh again; the check appends no other record. A store that
 *     refuses the append (a frozen one) leaves the item displaced: the
 *     reason is logged once, and the rest of the check runs;
 *  3. on the writer machine, the page written again when its file is
 *     missing, and at the service's first check and a writer hand-over
 *     whatever its bytes.
 *
 * After each check the loop counts the marks of this machine's servers
 * whose outdated-server guard refuses (`outdated-marks.ts`, change
 * stale-session-after-update, design D7.5), removing the ones that do not
 * count; a changed count rewrites the Markdown page on the writer machine
 * and changes the web page's document, so its revision is raised.
 *
 * The loop ({@link startPulseWatch}) checks at its start, then at the
 * interval (`pulse_watch_interval_s`, 5 to 3600 seconds, default 60, read
 * again at every check) or at the next time-driven change of the snapshot
 * when that comes first, at once on a byte of the wake channel (a local
 * board write), and after the machine slept, which it tells by the wall
 * clock running ahead of the monotonic clock, or past the wait where the
 * monotonic clock runs on in sleep, across one wait. One timer
 * is armed per wait, for the sooner of the two; a wait longer than
 * {@link WATCH_RESUME_BOUND_MS} is cut at that bound only to compare the
 * clocks (the reason is beside the constant). The interval is the poll
 * for changes no wake reports: a record that arrives by sync from another
 * machine, a writer of an older release or one that died before its byte,
 * an outdated-server mark, a changed machine config.
 *
 * An idle service writes nothing: the state file is written only when its
 * content changes, and a check that finds nothing writes no other file
 * (stage 0 of the resident-process work). The state file stays the
 * heartbeat, written at every check, only where it is the one proof of
 * the service a reader has: no wake channel could be made or it was lost,
 * or the service's own start identity cannot be read (a reader of an
 * older release knows no channel).
 *
 * The web page is served by the same process (`web-server.ts` through the
 * port rule of `web-port.ts`) when `pulse_web` allows it: every machine
 * serves its own complete board, the writer role limits only the Markdown
 * file, and a listener that fails leaves the loop and the page working.
 * The four web page settings are read again at every check: a new access
 * token or host list ends the open event streams and applies to the next
 * request, and a change of `pulse_web` or of the bind closes the listener
 * and starts it again by the port rule. The service holds one brain, the
 * store it was given and the vault configured at its start: while the
 * machine config names another store or vault, none of its web settings,
 * its view folder and its change command is taken over, the listener is
 * closed, and the reason is in the log and the state file. The checks and
 * their renumbers go on, on the store the service holds.
 * The document `/board.json` serves is built from the snapshot the last
 * check left ({@link boardForBrowser}); the revision is raised whenever
 * that document changes, which is every snapshot that was written anew and
 * every change of the page's place. On the writer machine the Markdown
 * page names the listener's address while it serves (`watch-state.ts`
 * holds the state every renderer reads): the page is rendered again once
 * the listener runs and once the service stopped.
 *
 * Device-local files, in the board's folder of the store's device-local
 * state: `watch-state.json` (which service runs, its process start
 * identity, its interval, the writer role, the last successful check, the
 * snapshot's state, the web listener's state and address, and the version
 * it runs; written only when that content changes), `watch.log`
 * (its last 200 lines: the start, values of the machine config it
 * ignored, each change it wrote with the record time, the arrival time,
 * the page rewrite time and the snapshot time, a partial read, the
 * renumbers, a wake, a failed check, the stop) and the wake channel. A
 * second start for the same store finds a running service named in the
 * state file (its start identity, or where that cannot be read its hold on
 * the wake channel: no heartbeat is written), or proves the listener on
 * its port as this product's, and
 * starts no second loop or listener and leaves the first's wake channel
 * alone: only the one running service makes or takes over the channel. A
 * start that cannot write the state file starts no service.
 */

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  PULSE_WATCH_INTERVAL_S,
  resolveAgentName,
  resolvePulseWatchIntervalS,
  resolveVault,
} from "../../config.ts";
import { atomicWriteText } from "../../fs-atomic.ts";
import { MigrationInProgressError } from "../../migration-gate.ts";
import { isContentStop } from "../../store/content-write-gates.ts";
import { VaultFrozenError } from "../../store/freeze-gate.ts";
import { LockBusyError, withLocalLock, withLockWaitCap } from "../../store/local-lock.ts";
import { StoreWriteError } from "../../store/store-write.ts";
import type { StoreHandle } from "../../store/store-open.ts";
import { processStartIdentity } from "../../runtime/process-identity.ts";
import { processDirsEnv } from "../../runtime/platform-dirs.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../../version.ts";
import {
  PULSE_STREAM,
  PULSE_WATCH_ERRORS_FILE,
  PULSE_WATCH_LOG_LINES,
  pulseOneLine,
} from "../../pulse/constants.ts";
import { pulseRenumberDisplaced } from "../../pulse/handler.ts";
import { countOutdatedServers, type OutdatedServerCount } from "../../pulse/outdated-marks.ts";
import {
  pulseViewWriterRole,
  readPulseSnapshot,
  refreshPulse,
  type RefreshResult,
} from "../../pulse/snapshot.ts";
import type { PulseSnapshot } from "../../pulse/types.ts";
import { boardForBrowser } from "./web-board.ts";
import type { PulseWebBoardBody } from "./web-page.ts";
import { startPulseWeb, type PulseWebStart } from "./web-port.ts";
import { writePulseProjectOrder } from "../../pulse/project-order.ts";
import { pulseMarkSeen } from "../../pulse/seen.ts";
import {
  PulseWebRevision,
  type PulseWebListener,
  type PulseWebOrderWriter,
  type PulseWebSeenWriter,
} from "./web-server.ts";
import { readPulseWebSettings, type PulseWebSettings } from "./web-settings.ts";
import { listenPulseWake } from "./web-wake.ts";
import {
  configuredElsewhere,
  heldBrain,
  heldCommandSettings,
  type HeldBrain,
  markPulseWatchRunningHere,
  outdatedServerProbes,
  PULSE_WATCH_STATE_SCHEMA,
  pulseWatchChannelProof,
  pulseWatchFiles,
  pulseWatchServiceRuns,
  pulseWatchStateWrittenAt,
  readPulseWatchState,
  unmarkPulseWatchRunningHere,
  type PulseWatchState,
  type PulseWatchWebState,
} from "./watch-state.ts";
import { pulseWatchUnitInstalled } from "./watch-unit.ts";
import {
  requireMembers,
  requirePulseLaunchOperations,
  requirePulseViewOperations,
  type PulseLaunchOperations,
  type PulseViewOperations,
} from "../../pulse/view-operations.ts";
import { SHARED_SESSION_ONLY_ENV } from "../../runtime/session-only-env.ts";

/**
 * The longest one wait of the loop lasts before it compares the two
 * clocks. Why a wait is cut at all: the runtime's timers run on a clock
 * that stops while the machine sleeps, and the runtime offers no timer on
 * the wall clock and no event at a resume, so a wait armed before a sleep
 * ends only after its whole length of awake time. The bound is how late a
 * time-driven change the machine slept past (a stale mark, a retention
 * end, a deadline) and a change that arrived meanwhile can be seen after
 * the wake: the owner's promise for the board is a minute. At the default
 * interval of 60 seconds no wait is cut; a longer interval costs one wake
 * a minute that compares the clocks and checks nothing else.
 */
export const WATCH_RESUME_BOUND_MS = 60_000;

/** How far the wall clock may run ahead of the monotonic clock across one wait before it counts as a wake. */
export const WATCH_WAKE_JUMP_MS = 10_000;

const isoOf = (ms: number): string => new Date(ms).toISOString();

/**
 * How long the loop waits at `now` for the next time-driven change `due`
 * (epoch milliseconds) of a check that read the board at `checkedAt`: the
 * time left when it is sooner than `intervalMs`, else the interval. An
 * instant that passed after the check read the board (while the check
 * still ran) is waited for by a millisecond, not by the interval; one the
 * check already read is never waited for again, so no instant spins the
 * loop.
 */
export function watchWaitMs(
  due: number,
  intervalMs: number,
  now: number,
  checkedAt: number,
): number {
  if (!Number.isFinite(due) || due <= checkedAt) return intervalMs;
  const left = due - now;
  return left < intervalMs ? Math.max(1, left) : intervalMs;
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

// ---------------------------------------------------------------------------
// One check
// ---------------------------------------------------------------------------

/** What {@link runWatchTick} takes. */
export interface WatchTickOptions {
  /** Epoch milliseconds now. */
  readonly now: () => number;
  /** The view operations the page refresh and render run through. */
  readonly view: PulseViewOperations;
  readonly configPath: string;
  /** The vault configured when the service opened its store; its stop holds back the renumbers. */
  readonly vault?: string | null;
  /**
   * The writer role the previous check found: absent at the service's
   * first check. The page is written whatever its bytes at the first
   * check and when the role arrived since the previous one.
   */
  readonly previousWriter?: boolean | null;
}

/** The four times of a change the check wrote (design D10, "The four times"). */
export interface WatchChangeTimes {
  /** The clock of the newest record of the change. */
  readonly recordAt: string;
  /** When the board's shards were last complete on this machine: their newest modification. */
  readonly arrivedAt: string | null;
  /** When the check rewrote the page, `null` when it did not. */
  readonly pageAt: string | null;
  /** When the snapshot on disk changed. */
  readonly snapshotAt: string;
}

/** What one check found and did. */
export interface WatchTick {
  /** Partition-relative paths of the board shards that could not be read whole. */
  readonly incomplete: ReadonlyArray<string>;
  /** Whether the check wrote a new snapshot. */
  readonly rebuilt: boolean;
  /** How many renumbers the check appended. */
  readonly renumbered: number;
  /**
   * Why the store took no renumber (a frozen store, for one), `null` when
   * none was refused: the items stay displaced, the rest of the check
   * runs, and the next check tries again.
   */
  readonly renumberProblem: string | null;
  /**
   * What tells one {@link renumberProblem} from another: the message of a
   * running migration changes with its progress, the run does not.
   */
  readonly renumberProblemKey: string | null;
  /** Whether this machine writes the Markdown page; `null` when the settings cannot be read whole. */
  readonly writer: boolean | null;
  /** The last complete snapshot on disk, `null` when none was ever written. */
  readonly snapshot: PulseSnapshot | null;
  /** The times of the change the check wrote, `null` when it wrote none. */
  readonly change: WatchChangeTimes | null;
}

/** What tells one write of the file at `path` from another (inode, size, times), `null` when there is none. */
function stampOf(path: string): string | null {
  try {
    const st = statSync(path);
    return `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
  } catch {
    return null;
  }
}

/** The modification time of `path`, `null` when there is no file. */
function mtimeOf(path: string | null): number | null {
  if (path === null) return null;
  try {
    return statSync(path).mtimeMs;
  } catch {
    return null;
  }
}

/** The clock of the newest change a refresh took, `null` for none. */
function newestChange(result: RefreshResult): number | null {
  let newest: number | null = null;
  for (const change of [
    ...result.changes.changes,
    ...result.changes.line_changes,
    ...result.changes.project_changes,
  ]) {
    const ms = Date.parse(change.at);
    if (Number.isFinite(ms) && (newest === null || ms > newest)) newest = ms;
  }
  return newest;
}

/** The newest modification of the board's shards the snapshot was built from. */
function arrivedAt(snapshot: PulseSnapshot): number | null {
  let newest: number | null = null;
  for (const [key, stamp] of Object.entries(snapshot.source)) {
    if (!key.startsWith(`shared/${PULSE_STREAM}/`)) continue;
    if (newest === null || stamp.mtime_ms > newest) newest = stamp.mtime_ms;
  }
  return newest;
}

/** Whether the snapshot shows an item displaced by a collision (design D2), of a token or of a number of 2.2.0. */
function hasDisplaced(snapshot: PulseSnapshot): boolean {
  return snapshot.groups.some((g) => g.items.some((i) => i.displaced));
}

/**
 * Whether the store refuses an append for now: a freeze, a migration, a
 * partition this machine does not hold, or records a private operation
 * keeps out of `shared`. Any other failure (no space, no access, no
 * device, another store) is a fault of the machine and not one to wait out.
 */
function isStoreRefusal(err: unknown): err is Error {
  return (
    isContentStop(err) ||
    (err instanceof StoreWriteError &&
      (err.reason === "partition-unavailable" || err.reason === "shared-only"))
  );
}

/** What one refusal of the store ({@link isStoreRefusal}) is told from another by. */
function refusalKey(err: Error): string {
  const cause = err instanceof StoreWriteError ? err.cause : err;
  if (cause instanceof VaultFrozenError) return `frozen ${cause.frozen_at} ${cause.reason}`;
  if (cause instanceof MigrationInProgressError) {
    return `migration ${cause.gate.run_id} ${cause.holder} ${cause.fault?.kind ?? ""}`;
  }
  return err.message;
}

/**
 * One check of the board (see the module docblock). Throws what the
 * store's reads throw, and any failure of a renumber but these: a lock busy
 * past its wait (the board's or the append's) and a refusal of the store ({@link isStoreRefusal})
 * leave the renumbers to the next check.
 */
export function runWatchTick(store: StoreHandle, options: WatchTickOptions): WatchTick {
  const view = requirePulseViewOperations(options.view, "runWatchTick", {
    view: ["pageFile"],
    host: ["agentName", "deviceId"],
  });
  const { configPath } = options;
  const refreshOptions = {
    now: options.now,
    view,
    configPath,
  };
  const pageFile = view.pageFile(store, configPath);
  const pageBefore = mtimeOf(pageFile);
  let result = refreshPulse(store, refreshOptions);
  if (result.incomplete.length > 0) {
    return {
      incomplete: result.incomplete,
      rebuilt: false,
      renumbered: 0,
      renumberProblem: null,
      renumberProblemKey: null,
      writer: pulseViewWriterRole(store, view),
      snapshot: readPulseSnapshot(store),
      change: null,
    };
  }
  let rebuilt = result.rebuilt;
  let changedAt = newestChange(result);
  let renumbered = 0;
  let renumberProblem: string | null = null;
  let renumberProblemKey: string | null = null;
  if (hasDisplaced(result.snapshot)) {
    try {
      renumbered = pulseRenumberDisplaced(store, configPath, options.vault ?? null, view.host);
    } catch (err) {
      // A refused append must not keep the board from the page: the reason
      // is the check's answer, and anything but a refusal of the store ends it.
      if (isStoreRefusal(err)) {
        renumberProblem = err.message;
        renumberProblemKey = refusalKey(err);
        // The board's lock, or the append's own, which the store write wraps.
      } else if (!((err instanceof StoreWriteError ? err.cause : err) instanceof LockBusyError)) {
        throw err;
      }
    }
    if (renumbered > 0) {
      const again = refreshPulse(store, refreshOptions);
      if (again.incomplete.length > 0) {
        // The refresh after the renumber decides the check: the board could not be read whole.
        return {
          incomplete: again.incomplete,
          rebuilt,
          renumbered,
          renumberProblem,
          renumberProblemKey,
          writer: pulseViewWriterRole(store, view),
          snapshot: readPulseSnapshot(store),
          change: null,
        };
      }
      result = again;
      rebuilt ||= again.rebuilt;
      const later = newestChange(again);
      if (later !== null && (changedAt === null || later > changedAt)) changedAt = later;
    }
  }
  const writer = pulseViewWriterRole(store, view);
  const handOver = writer === true && options.previousWriter !== true;
  if (writer === true && pageFile !== null && (handOver || !existsSync(pageFile))) {
    view.refreshPage(store, {
      viewWriter: true,
      current: () => readPulseSnapshot(store),
      configPath,
    });
  }
  const snapshot = readPulseSnapshot(store);
  const pageAfter = mtimeOf(pageFile);
  const pageAt = pageAfter !== null && pageAfter !== pageBefore ? isoOf(pageAfter) : null;
  const arrived = snapshot === null ? null : arrivedAt(snapshot);
  return {
    incomplete: [],
    rebuilt,
    renumbered,
    renumberProblem,
    renumberProblemKey,
    writer,
    snapshot,
    change:
      rebuilt && changedAt !== null && snapshot !== null
        ? {
            recordAt: isoOf(changedAt),
            arrivedAt: arrived === null ? null : isoOf(arrived),
            pageAt,
            snapshotAt: snapshot.built_at,
          }
        : null,
  };
}

// ---------------------------------------------------------------------------
// The device-local files
// ---------------------------------------------------------------------------

export {
  pulseWatchFiles,
  readPulseWatchState,
  type PulseWatchFiles,
  type PulseWatchState,
  type PulseWatchWebState,
} from "./watch-state.ts";

/**
 * Append one line to the watch log, keeping its last 200 lines by
 * rewriting it atomically. Never throws.
 */
export function appendPulseWatchLog(store: StoreHandle, message: string, now: number): void {
  const files = pulseWatchFiles(store);
  try {
    let lines: string[] = [];
    try {
      lines = readFileSync(files.log, "utf8")
        .split("\n")
        .filter((line) => line !== "");
    } catch {
      // no log yet
    }
    lines.push(`${isoOf(now)} ${pulseOneLine(message)}`);
    mkdirSync(files.dir, { recursive: true });
    atomicWriteText(files.log, `${lines.slice(-PULSE_WATCH_LOG_LINES).join("\n")}\n`);
  } catch {
    // the log is best effort
  }
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

/** The web page's state as `watch status` reports it. */
export type PulseWatchWeb = "off" | "not-running" | PulseWatchWebState;

/** What `o2b brain pulse watch status` prints (design D10.1, D13). */
export interface PulseWatchStatus {
  readonly running: boolean;
  readonly pid: number | null;
  /**
   * Whether the installer's operating-system unit of the service is on
   * this machine (its file is there: `watch-unit.ts`).
   */
  readonly installed: boolean;
  readonly interval_s: number;
  /** Whether this machine writes the Markdown page; `null` when the settings cannot be read whole. */
  readonly writer: boolean | null;
  readonly last_check_at: string | null;
  readonly web: PulseWatchWeb;
  /** The bound address, while the listener runs. */
  readonly web_address: string | null;
  readonly web_message: string | null;
  /** Whether the last check read the board whole, while the service runs. */
  readonly snapshot: "complete" | "incomplete" | null;
  /** Why the machine config cannot be read (the defaults are shown then), `null` when it can. */
  readonly config_problem: string | null;
}

/** The state of the watch service of `store` on this machine. Throws only for a missing operation, by its name. */
export function pulseWatchStatus(
  store: StoreHandle,
  configPath: string | undefined,
  view: Pick<PulseViewOperations, "viewWriterOf">,
): PulseWatchStatus {
  requireMembers("pulseWatchStatus", view, ["viewWriterOf"]);
  const path = pulseWatchFiles(store).state;
  const state = readPulseWatchState(path);
  const running =
    state !== null &&
    pulseWatchServiceRuns(
      state,
      pulseWatchStateWrittenAt(path),
      Date.now(),
      pulseWatchChannelProof(store.deviceStateDir),
    );
  const installed = pulseWatchUnitInstalled(processDirsEnv());
  // A machine config that cannot be read shows the defaults, and says why.
  let configProblem: string | null = null;
  let webEnabled = true;
  try {
    webEnabled = readPulseWebSettings(configPath).enabled;
  } catch (err) {
    configProblem = messageOf(err);
  }
  let interval: number = PULSE_WATCH_INTERVAL_S.fallback;
  try {
    interval = resolvePulseWatchIntervalS(configPath);
  } catch (err) {
    configProblem ??= messageOf(err);
  }
  if (!running) {
    return {
      running: false,
      pid: null,
      installed,
      interval_s: interval,
      writer: pulseViewWriterRole(store, view),
      last_check_at: state?.last_check_at ?? null,
      web: webEnabled ? "not-running" : "off",
      web_address: null,
      web_message: null,
      snapshot: null,
      config_problem: configProblem,
    };
  }
  return {
    running: true,
    pid: state.pid,
    installed,
    interval_s: state.interval_s,
    writer: state.writer,
    last_check_at: state.last_check_at,
    web: state.web,
    web_address: state.web === "running" ? state.web_address : null,
    web_message: state.web_message,
    snapshot: state.snapshot,
    config_problem: configProblem,
  };
}

// ---------------------------------------------------------------------------
// The service
// ---------------------------------------------------------------------------

/** The clocks and the wait of the loop. */
export interface WatchClock {
  /** The wall clock, epoch milliseconds. */
  now(): number;
  /** A clock that does not run while the machine sleeps, in milliseconds. */
  monotonic(): number;
  /** Wait `ms`, or less when `signal` aborts. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

/** The system's clocks and timers. */
export const SYSTEM_WATCH_CLOCK: WatchClock = Object.freeze({
  now: () => Date.now(),
  monotonic: () => performance.now(),
  sleep: (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      if (signal.aborted) {
        resolve();
        return;
      }
      const done = (): void => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal.addEventListener("abort", done, { once: true });
    }),
});

/** The size past which a background start cuts the service's error log. */
export const PULSE_WATCH_RUN_LOG_MAX_BYTES = 256 * 1024;

/** How much of the error log's end a cut keeps. */
export const PULSE_WATCH_RUN_LOG_KEPT_BYTES = 128 * 1024;

/**
 * Bound the error log of the background service at each background start
 * (not while the service runs): past {@link PULSE_WATCH_RUN_LOG_MAX_BYTES}
 * only its last {@link PULSE_WATCH_RUN_LOG_KEPT_BYTES} stay, from a line
 * start. Never throws; a log that cannot be read or written is left as it is.
 */
function boundPulseWatchRunLog(path: string): void {
  try {
    if (statSync(path).size <= PULSE_WATCH_RUN_LOG_MAX_BYTES) return;
    const bytes = readFileSync(path);
    let from = bytes.length - PULSE_WATCH_RUN_LOG_KEPT_BYTES;
    // The kept part starts at a line start; a byte before it ends a line.
    const newline = bytes.indexOf(0x0a, from - 1);
    from = newline === -1 ? bytes.length : newline + 1;
    atomicWriteText(path, bytes.subarray(from).toString("utf8"));
  } catch {
    // no log yet, or one this start cannot touch
  }
}

/**
 * Start the watch service of `store` detached (`o2b brain pulse watch`),
 * reading the machine config `configPath`, its error output appended to
 * the board's device-local folder (bounded by
 * {@link PULSE_WATCH_RUN_LOG_MAX_BYTES}); returns its pid. The service
 * itself makes sure it is the only one of the store. Throws when it
 * cannot be started.
 */
export function spawnPulseWatch(
  store: StoreHandle,
  configPath: string | undefined,
  launch: PulseLaunchOperations,
  options: { readonly shared?: boolean } = {},
): number {
  const launchOps = requirePulseLaunchOperations(launch, "spawnPulseWatch");
  const stderrLog = join(pulseWatchFiles(store).dir, PULSE_WATCH_ERRORS_FILE);
  boundPulseWatchRunLog(stderrLog);
  const env = pulseWatchSpawnEnv(process.env, {
    configPath,
    ...(options.shared === true ? { shared: true } : {}),
  });
  const { pid } = launchOps.spawnSelfDetached(
    [...launchOps.o2bCommand(), "brain", "pulse", "watch"],
    {
      stderrLog,
      // Appended: the error output of an earlier service is still there to read.
      appendStderrLog: true,
      ...(env !== null ? { env } : {}),
    },
  );
  return pid;
}

/**
 * The environment of a detached start of the watch service, or `null` when
 * it inherits this process's as it is. The service reads the machine config
 * this command read. It runs as the shared MCP process when the switch is
 * on here or `shared` asks for it (`o2b update` restarting the watch a
 * shared process ran, whatever its own shell says), and then starts with
 * the runtime's repeating heap timer off (`SHARED_GC_TIMER_ENV`) and the
 * stand-in mark (`SHARED_STAND_IN_ENV`): a start of the service itself (its
 * unit, or a start by hand) takes the place of a detached one, never the
 * other way round (`src/core/serving/shared-socket.ts`).
 */
export function pulseWatchSpawnEnv(
  env: Readonly<Record<string, string | undefined>>,
  options: { readonly configPath?: string; readonly shared?: boolean },
): Record<string, string | undefined> | null {
  const shared = options.shared === true || env["OPEN_SECOND_BRAIN_SHARED_SERVER"] === "on";
  if (options.configPath === undefined && !shared) return null;
  const own = { ...env };
  // The shared process never runs with the identity or the secret of the
  // session that started it (`SHARED_SESSION_ONLY_ENV`).
  if (shared) for (const name of SHARED_SESSION_ONLY_ENV) delete own[name];
  return {
    ...own,
    ...(options.configPath !== undefined ? { OPEN_SECOND_BRAIN_CONFIG: options.configPath } : {}),
    ...(shared
      ? {
          OPEN_SECOND_BRAIN_SHARED_SERVER: "on",
          BUN_GC_TIMER_DISABLE: "1",
          O2B_PULSE_WATCH_STAND_IN: "1",
        }
      : {}),
  };
}

/** What {@link startPulseWatch} takes. */
export interface PulseWatchOptions {
  /** The view operations the watch service renders and refreshes the page through. */
  readonly view: PulseViewOperations;
  readonly configPath: string;
  /** The clocks and the wait; the system's when absent. */
  readonly clock?: WatchClock;
  /**
   * The start identity the service records; this process's when absent
   * (a test names `null`, as on a system where it cannot be read).
   */
  readonly startIdentity?: string | null;
}

/** The web page of a service: its listener's state and address as the last check left them. */
export interface PulseWatchWebInfo {
  readonly state: Exclude<PulseWatchWebState, "starting">;
  readonly address: string | null;
  readonly message: string | null;
}

/** A service that runs. */
export interface PulseWatchService {
  readonly intervalS: number;
  readonly writer: boolean | null;
  readonly web: PulseWatchWebInfo;
  /** Stop the loop, the listener and the wake channel; resolves once they ended. */
  stop(): Promise<void>;
  /** Settles when the service ended. */
  readonly done: Promise<void>;
  /** Why it ended (`stop` while it runs). */
  endReason(): PulseWatchEndReason;
}

/**
 * Why a service ended: stopped (a signal, a stop), its store root gone for
 * ten minutes (the command exits on its configuration), or its place taken
 * by another start's claim.
 */
export type PulseWatchEndReason = "stop" | "store-gone" | "taken";

/** How long a store root may be absent at every check before the service stops. */
export const PULSE_WATCH_STORE_GONE_MS = 10 * 60_000;

/** What a start found: a service of its own, or the one that already runs for this store. */
export type PulseWatchStart =
  | { readonly kind: "started"; readonly service: PulseWatchService }
  | { readonly kind: "running"; readonly pid: number | null; readonly address: string | null };

/** A value of the machine config the service replaced by its default, as its log names it. */
function ignoredLine(key: string, raw: string, rule: string): string {
  return `ignored ${key} ${JSON.stringify(raw)} in the machine config: ${rule}; the default is used`;
}

const IGNORED_RULES: Readonly<Record<string, string>> = Object.freeze({
  pulse_watch_interval_s: "a whole number of seconds from 5 to 3600",
  pulse_web: "on or off",
  pulse_web_bind: "one IPv4 or IPv6 address",
  pulse_web_hosts: "host names separated by commas",
  pulse_web_token: "16 or more letters, digits, '-', '.', '_' or '~'",
});

/** The code of a file system error, else its message. */
function reasonOf(err: unknown): string {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code : messageOf(err);
}

/** Why a start that cannot write the state file starts no service. */
function stateFileRefusal(err: unknown): Error {
  return new Error(
    `the state file cannot be written (${reasonOf(err)}), and a service that watch status ` +
      "and every other start cannot see is not started",
  );
}

/** The web page of a listener's start, as the service reports it. */
function webInfoOf(start: PulseWebStart): PulseWatchWebInfo {
  if (start.kind === "bound") return { state: "running", address: start.address, message: null };
  if (start.kind === "off") return { state: "off", address: null, message: null };
  return { state: "listener-failed", address: null, message: start.message };
}

/** The web page's state in the words of the service's log. */
function webWords(info: PulseWatchWebInfo): string {
  if (info.state === "running") return `running at ${info.address}`;
  if (info.state === "off") return "off";
  return `listener failed: ${info.message}`;
}

/** What the log and the web page's state say while the config names another brain. */
const elsewhereLine = (reason: string): string =>
  `the machine config no longer names the brain this service holds (${reason}); the web page, ` +
  "the Markdown page and the change command are stopped until it does again; restart the " +
  "service to serve the other brain";

/**
 * `view` as the service of `held` uses it: every place the page goes and
 * the change command are read first and used only while the machine config
 * still names `held`, so the board of one brain never reaches the view
 * folder or the command of another. Until then the page is left for later,
 * as for a busy lock.
 */
function heldView(view: PulseViewOperations, held: HeldBrain): PulseViewOperations {
  const own = <T>(value: T, configPath: string | undefined): T | null => {
    try {
      return configuredElsewhere(held, configPath) === null ? value : null;
    } catch {
      return null; // a config that cannot be read names no brain
    }
  };
  return {
    ...view,
    host: heldCommandSettings(view.host, held),
    pageFile: (store, configPath) => own(view.pageFile(store, configPath), configPath),
    pageLocation: (store, configPath) => own(view.pageLocation(store, configPath), configPath),
    refreshPage: (store, options) => {
      const file = view.pageFile(store, options.configPath);
      if (own(true, options.configPath) === null) return options.viewWriter ? "busy" : "nothing";
      return view.refreshPage(
        store,
        file === null ? options : { ...options, viewTarget: dirname(file) },
      );
    },
  };
}

/** Whether two lists of host names are the same, in order. */
const sameHosts = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
  a.length === b.length && a.every((name, i) => name === b[i]);

/**
 * Start the watch service of `store`: claim it for this process, check
 * once, start the web listener, open the wake channel, then loop until
 * {@link PulseWatchService.stop}. A service that already runs for the
 * store is reported, and nothing is started; a state file that cannot be
 * written starts nothing either (the promise rejects with the reason),
 * since no other start could see the service.
 */
export async function startPulseWatch(
  store: StoreHandle,
  options: PulseWatchOptions,
): Promise<PulseWatchStart> {
  const given = requirePulseViewOperations(options.view, "startPulseWatch", {
    view: ["pageFile", "pageLocation"],
    host: [
      "agentName",
      "deviceId",
      "homeDir",
      "tempRoots",
      "repositoryRoot",
      "repositoryRootNameBefore",
    ],
  });
  const { configPath } = options;
  // The brain this service holds to its end, whatever the machine config names later.
  const held = heldBrain(store, configPath);
  const view = heldView(given, held);
  const clock = options.clock ?? SYSTEM_WATCH_CLOCK;
  const files = pulseWatchFiles(store);
  const instance = randomBytes(9).toString("base64url");
  const started =
    options.startIdentity === undefined ? processStartIdentity(process.pid) : options.startIdentity;
  const logged = new Set<string>();
  // Since when the store root has been absent at every check, `null` while
  // it is there. While it is absent nothing makes its device-local folder
  // again: the log is written only while that folder is still there.
  let storeGoneSince: number | null = null;
  // Why the service ended, for the command's exit code.
  let endReason: PulseWatchEndReason = "stop";
  const log = (message: string): void => {
    if (storeGoneSince !== null && !existsSync(files.dir)) return;
    appendPulseWatchLog(store, message, clock.now());
  };
  const logOnce = (message: string): void => {
    if (logged.has(message)) return;
    logged.add(message);
    log(message);
  };
  const ignored = (key: string) => (raw: string) =>
    logOnce(ignoredLine(key, raw, IGNORED_RULES[key] ?? "a value of another shape"));
  const ignoredWeb = (key: string, raw: string): void => ignored(key)(raw);
  const readInterval = (): number =>
    resolvePulseWatchIntervalS(configPath, ignored("pulse_watch_interval_s"));
  // A machine config the start cannot read ends the start (exit 78); one
  // that cannot be read while the service runs never ends it: the loop keeps
  // the last good interval and web settings and names the trouble once in
  // its log, and once more when it clears.
  let lastIntervalS = readInterval();
  let configTrouble = false;
  const noteConfig = (err: unknown): void => {
    if (err !== null) {
      if (configTrouble) return;
      configTrouble = true;
      log(
        `the machine config cannot be read (${messageOf(err)}); the service keeps its last ` +
          "interval and web page settings",
      );
    } else if (configTrouble) {
      configTrouble = false;
      log("the machine config can be read again");
    }
  };
  /** The interval, read again; the last good one while the config cannot be read. */
  const intervalS = (): number => {
    try {
      lastIntervalS = readInterval();
      noteConfig(null);
    } catch (err) {
      noteConfig(err);
    }
    return lastIntervalS;
  };

  let state: PulseWatchState = {
    schema: PULSE_WATCH_STATE_SCHEMA,
    pid: process.pid,
    started,
    instance,
    since: isoOf(clock.now()),
    interval_s: lastIntervalS,
    writer: null,
    last_check_at: null,
    snapshot: "complete",
    web: "starting",
    web_address: null,
    web_message: null,
    // The version this service runs (change stale-session-after-update, D7.6).
    version: OPEN_SECOND_BRAIN_VERSION,
  };
  // The loop's wait: woken by a byte of the channel or by a stop.
  let stopping = false;
  let woken = false;
  let waiting: AbortController | null = null;

  // Whether the state file still names this service: set at the claim,
  // cleared once another start's claim is found in its place.
  let ownsClaim = false;
  // What this service last wrote to the state file and the file's stamp
  // right after (inode, size, times): a check writes the file again only
  // when its content changed or the file is no longer the one written
  // (another start's claim, a removal), so an idle service writes nothing.
  let lastWrite: { readonly text: string; readonly stamp: string } | null = null;
  // Until the wake channel is made the file is kept fresh at every check,
  // and so it is when no channel could be made or the channel is lost:
  // then nothing but a fresh file proves this service to a reader that
  // cannot read its start identity (the rule of `pulseWatchServiceRuns`).
  // So it is too when this service's own start identity cannot be read:
  // a reader of an older release, which knows no channel, then has
  // nothing but the file.
  let heartbeat = true;

  /** What one write of the state file found. */
  type Commit =
    | { readonly kind: "written" }
    /** The file names a running service of another start (a claim only). */
    | { readonly kind: "running"; readonly other: PulseWatchState }
    /** The file names another start's claim, running by the rule: this service's place is taken. */
    | { readonly kind: "taken"; readonly by: PulseWatchState }
    /** The file named the claim of a start that does not run: taken back and written. */
    | { readonly kind: "reclaimed"; readonly from: PulseWatchState };

  /**
   * The one writer of the state file, under the start lock (design D10.1,
   * "one service per store"): it never overwrites a claim that is not this
   * start's own (by the instance id this start wrote). The claim
   * (`claim`) takes over a file whose service does not run by the running
   * rule, and reports one that runs, touching nothing. Every later write
   * finds the place taken only when another start's claim is there and
   * that start runs by the same rule; the claim of a start that does not
   * run (one that died before its listener) is taken back. Throws what the
   * lock and the write throw.
   */
  const commit = (claim: boolean): Commit =>
    withLocalLock(files.lock, (): Commit => {
      const current = readPulseWatchState(files.state);
      let reclaimed: PulseWatchState | null = null;
      if (current !== null && current.instance !== instance) {
        const runs = pulseWatchServiceRuns(
          current,
          pulseWatchStateWrittenAt(files.state),
          Date.now(),
          pulseWatchChannelProof(store.deviceStateDir),
        );
        if (runs)
          return claim ? { kind: "running", other: current } : { kind: "taken", by: current };
        if (!claim) reclaimed = current;
      }
      mkdirSync(files.dir, { recursive: true });
      const text = `${JSON.stringify(state)}\n`;
      atomicWriteText(files.state, text);
      const stamp = stampOf(files.state);
      lastWrite = stamp === null ? null : { text, stamp };
      return reclaimed === null ? { kind: "written" } : { kind: "reclaimed", from: reclaimed };
    });

  /** The claim of a start that does not run was in the file: one line, and this service goes on. */
  const noteReclaimed = (from: PulseWatchState): void => {
    log(
      `took the state file back from the claim of a start that does not run (pid ${from.pid}); ` +
        "this service goes on",
    );
  };

  /** Another start's claim holds the file: this service stops, leaving that claim alone. */
  const yieldTo = (by: PulseWatchState): void => {
    if (!ownsClaim) return;
    ownsClaim = false;
    endReason = "taken";
    unmarkPulseWatchRunningHere(instance);
    log(
      `another start (pid ${by.pid}) claimed this store's service; this one stops and leaves ` +
        "its claim and the wake channel alone",
    );
    stopping = true;
    waiting?.abort();
  };

  /**
   * The state file written again at a check, only when its content changed
   * or it is no longer the file this service wrote (read by its stamp, no
   * write), and at every check while the file is the heartbeat: a failure
   * is named in the log once.
   */
  const save = (): void => {
    if (
      !heartbeat &&
      lastWrite !== null &&
      lastWrite.text === `${JSON.stringify(state)}\n` &&
      stampOf(files.state) === lastWrite.stamp
    ) {
      return;
    }
    try {
      const result = commit(false);
      if (result.kind === "taken") yieldTo(result.by);
      if (result.kind === "reclaimed") noteReclaimed(result.from);
    } catch (err) {
      logOnce(
        `the state file cannot be written (${reasonOf(err)}): watch status does not show ` +
          "what this service last found",
      );
    }
  };

  // The settings writes of the order, loaded before the claim: a load that
  // fails leaves no claim of a service that never ran.
  const { openPolicy } = await import("../../brain/policy/index.ts");
  const settings = await openPolicy({ vault: null, configPath }).boardSettings();
  // One service per store and machine: the claim, under the start lock. A
  // running service of another start is reported, its file untouched; a
  // claim that cannot be written starts nothing.
  mkdirSync(files.dir, { recursive: true });
  let claimed: Commit;
  try {
    claimed = commit(true);
  } catch (err) {
    throw stateFileRefusal(err);
  }
  // A claim is written or finds a running service; nothing else.
  if (claimed.kind === "running") {
    const other = claimed.other;
    return {
      kind: "running",
      pid: other.pid,
      address: other.web === "running" ? other.web_address : null,
    };
  }
  ownsClaim = true;
  markPulseWatchRunningHere(instance);
  /**
   * The state file is let go, when it still names this service, and with
   * it whatever `alsoOwned` removes (the wake channel): decided under the
   * start lock, so a service whose place another start took, though it
   * has not checked since, never removes what that start uses.
   */
  const release = (alsoOwned?: () => void): void => {
    unmarkPulseWatchRunningHere(instance);
    // A folder that went with its store is not made again for the lock.
    if (!existsSync(files.dir)) return;
    try {
      withLocalLock(files.lock, () => {
        if (readPulseWatchState(files.state)?.instance === instance) {
          rmSync(files.state, { force: true });
          alsoOwned?.();
        }
      });
    } catch {
      // the next start judges the file by the pid
    }
  };

  /** The ports a listener's start passed over because a former service of this store holds them. */
  const logProven = (ports: ReadonlyArray<number>, address: string): void => {
    if (ports.length === 0) return;
    log(
      `web page: port ${ports.join(", ")} is held by this store's former service, which stops ` +
        `at its next check; this one serves at ${address}`,
    );
  };

  /** The page of the writer machine rendered again from the snapshot on disk; never throws. */
  const rewritePage = (): void => {
    if (state.writer !== true) return;
    view.refreshPage(store, {
      viewWriter: true,
      current: () => readPulseSnapshot(store),
      configPath,
    });
  };

  // The board document the listener serves, and its revision.
  const revision = new PulseWebRevision();
  let body: PulseWebBoardBody | null = null;
  let bodyKey: string | null = null;
  let markdownPage: string | null = null;
  // Set once a listener could have served a document: from then on every
  // change of the document is announced, the first board after a time with
  // none included, so a tab that was told "not available" fetches it.
  let announce = false;
  // The count of this machine's outdated servers the last check found
  // (change stale-session-after-update, design D7.5); `null` before the first.
  let outdatedServers: OutdatedServerCount | null = null;
  const takeBoard = (tick: WatchTick): void => {
    if (tick.snapshot === null) return;
    if (tick.writer !== null) {
      markdownPage = tick.writer ? view.pageLocation(store, configPath) : null;
    }
    const next = boardForBrowser(tick.snapshot, {
      markdownPage,
      outdatedServers: outdatedServers?.count ?? 0,
      outdatedServersAtLeast: outdatedServers?.atLeast ?? false,
      outdatedServerList: outdatedServers?.servers ?? [],
    });
    const key = JSON.stringify(next);
    if (key === bodyKey) return;
    body = next;
    bodyKey = key;
    if (announce) revision.raise();
  };
  const board = (): PulseWebBoardBody => {
    if (body === null) throw new Error("the board has not been read whole yet");
    return body;
  };
  // The page's first write (change pulse-project-order, design D3): the
  // owner's order of the projects through the settings path, then a check
  // at once, as on a byte of the wake channel, so the stream announces it.
  const order: PulseWebOrderWriter = (ids) =>
    withLockWaitCap(() => {
      const done = writePulseProjectOrder(store, ids, {
        vault: resolveVault(configPath),
        configPath,
        agent: resolveAgentName(configPath),
        settings,
      });
      woken = true;
      waiting?.abort();
      if (done.kind === "incomplete" || done.kind === "other-store" || done.kind === "empty") {
        return done.kind;
      }
      return "saved";
    }, 0);
  // The page's second write (change pulse-notices, design D5): the owner's
  // mark of a notice as seen, the board write of the owner's terminal close
  // on the service's own store, then a check at once, as after an order.
  const seen: PulseWebSeenWriter = (mark) =>
    withLockWaitCap(() => {
      const done = pulseMarkSeen(
        store,
        {
          configPath,
          agent: resolveAgentName(configPath),
          view,
        },
        mark,
      );
      woken = true;
      waiting?.abort();
      if (done.kind === "incomplete-read") return "incomplete";
      return done.kind === "not-on-store" ? "other-store" : done.kind;
    }, 0);

  let previousWriter: boolean | null | undefined;
  // The `renumberProblemKey` last logged, `null` when no renumber waits.
  let loggedProblemKey: string | null = null;
  // When the last check began, before it read the board.
  let checkedAt = Number.NEGATIVE_INFINITY;
  /**
   * Whether the store root is there at this check. Absent at every check
   * for {@link PULSE_WATCH_STORE_GONE_MS}, the service stops on its
   * configuration; back sooner, it is followed again with no restart.
   */
  const storeThere = (at: number): boolean => {
    if (existsSync(store.root)) {
      if (storeGoneSince !== null) {
        storeGoneSince = null;
        log("the store root is back; the service follows it again");
      }
      return true;
    }
    if (storeGoneSince === null) {
      storeGoneSince = at;
      log(
        "the store root is gone; the service waits for it ten minutes and stops if it does " +
          "not come back",
      );
    } else if (at - storeGoneSince >= PULSE_WATCH_STORE_GONE_MS && !stopping) {
      log("the store root has been gone for ten minutes; the service stops");
      endReason = "store-gone";
      stopping = true;
      waiting?.abort();
    }
    return false;
  };
  /**
   * One check; `polled` when only the interval's timer started it (no
   * wake, no resume): such a check that finds nothing changed leaves the
   * state as it was.
   */
  const check = (polled = false): WatchTick | null => {
    const at = clock.now();
    checkedAt = at;
    // A store that is gone is not checked, and its state is not written.
    if (!storeThere(at)) return null;
    try {
      const tick = runWatchTick(store, {
        now: () => clock.now(),
        view,
        configPath,
        vault: held.vault,
        ...(previousWriter !== undefined ? { previousWriter } : {}),
      });
      previousWriter = tick.writer;
      if (tick.incomplete.length > 0) {
        log(
          `incomplete: ${tick.incomplete.join(", ")} could not be read whole; the last ` +
            "complete page is kept and the next check tries again",
        );
      }
      if (tick.renumberProblem !== null && tick.renumberProblemKey !== loggedProblemKey) {
        log(`a displaced item keeps its number for now: ${tick.renumberProblem}`);
      }
      if (tick.renumberProblemKey !== null) loggedProblemKey = tick.renumberProblemKey;
      // A check that met a busy lock says nothing of the store: the item is still displaced.
      else if (tick.incomplete.length === 0 && !(tick.snapshot && hasDisplaced(tick.snapshot))) {
        loggedProblemKey = null;
      }
      if (tick.renumbered > 0) {
        log(`renumbered ${tick.renumbered} item(s) displaced by a collision`);
      }
      if (tick.change !== null) {
        const c = tick.change;
        log(
          `change: record ${c.recordAt}, arrived ${c.arrivedAt ?? "-"}, page ${c.pageAt ?? "-"}, ` +
            `snapshot ${c.snapshotAt}`,
        );
      }
      // The last check that read the board whole and had a cause: the start,
      // a wake (a local write), a resume, or a change the poll found (every
      // check while the file is the heartbeat). An idle poll leaves the
      // state as it was, so the file is not written.
      const incomplete = tick.incomplete.length > 0;
      const found =
        !polled ||
        tick.rebuilt ||
        tick.renumbered > 0 ||
        state.last_check_at === null ||
        (state.snapshot === "incomplete") !== incomplete;
      state = {
        ...state,
        interval_s: intervalS(),
        writer: tick.writer,
        snapshot: incomplete ? "incomplete" : "complete",
        last_check_at: !incomplete && (found || heartbeat) ? isoOf(at) : state.last_check_at,
      };
      save();
      // The marks of the servers that cannot write the board (design D7.5):
      // counted, the ones that do not count removed; a changed count is on
      // the Markdown page and in the web page's document at once.
      const outdated = countOutdatedServers(store, at, outdatedServerProbes(view.host));
      const outdatedChanged =
        outdatedServers !== null &&
        (outdated.count !== outdatedServers.count || outdated.atLeast !== outdatedServers.atLeast);
      outdatedServers = outdated;
      if (outdatedChanged) rewritePage();
      takeBoard(tick);
      return tick;
    } catch (err) {
      log(`check failed: ${messageOf(err)}`);
      // The file still says that this service runs.
      save();
      return null;
    }
  };

  /** How long to wait after `tick`: the interval, or the next time-driven change when sooner. */
  const nextWaitMs = (tick: WatchTick | null): number => {
    const interval = intervalS() * 1000;
    const next = tick?.snapshot?.next_change_at;
    if (tick === null || tick.incomplete.length > 0 || next === null || next === undefined) {
      return interval;
    }
    return watchWaitMs(Date.parse(next), interval, clock.now(), checkedAt);
  };

  /**
   * Wait `ms`, one timer at a time, each at most
   * {@link WATCH_RESUME_BOUND_MS} (the reason is beside the constant);
   * what ended the wait.
   */
  const wait = async (ms: number): Promise<"timer" | "wake" | "jump" | "stop"> => {
    let left = ms;
    while (left > 0) {
      if (stopping) return "stop";
      if (woken) {
        woken = false;
        return "wake";
      }
      const slice = Math.min(left, WATCH_RESUME_BOUND_MS);
      const wall = clock.now();
      const mono = clock.monotonic();
      waiting = new AbortController();
      // oxlint-disable-next-line no-await-in-loop -- one timer at a time: the clocks are compared after each
      await clock.sleep(slice, waiting.signal);
      waiting = null;
      if (stopping) return "stop";
      if (woken) {
        woken = false;
        return "wake";
      }
      // The machine slept: the wall clock ran ahead of the monotonic clock
      // (Linux, macOS), or past the wait (where the monotonic clock and the
      // timers run on in sleep, as on Windows, and the timer ends at the wake).
      const elapsed = clock.now() - wall;
      const ahead = Math.max(elapsed - (clock.monotonic() - mono), elapsed - slice);
      if (ahead > WATCH_WAKE_JUMP_MS) {
        log(`wake: the wall clock ran ${Math.round(ahead / 1000)} s ahead while the machine slept`);
        return "jump";
      }
      // A shorter sleep is counted too, so short sleeps never add up into a late change.
      left -= Math.max(slice, elapsed);
    }
    return "timer";
  };

  // Why the machine config names another brain, `null` while it names this one.
  let elsewhere: string | null = null;
  /** The listener of `settings`, or why there is none while the config names another brain. */
  const startWeb = async (settings: PulseWebSettings): Promise<PulseWebStart> =>
    elsewhere === null || !settings.enabled
      ? await startPulseWeb({ store, settings, board, revision, order, seen })
      : { kind: "listener-failed", message: elsewhereLine(elsewhere) };

  // The first check, before the listener, so the page never serves an empty board.
  let tick = check();

  // The web page (design D13). A machine config that cannot be read gives
  // up the start: the claim is let go first.
  let applied: PulseWebSettings;
  try {
    applied = readPulseWebSettings(configPath, ignoredWeb);
    // Asked after the settings were read: they are this brain's, or they start nothing.
    elsewhere = configuredElsewhere(held, configPath);
  } catch (err) {
    release();
    throw err;
  }
  if (elsewhere !== null) log(elsewhereLine(elsewhere));
  // This start holds the claim: it never defers to a port's occupant, even
  // one that proves to be a former service of this store (that one stops at
  // its next check, seeing the claim is not its own).
  const web = await startWeb(applied);
  if (web.kind === "bound") logProven(web.proven, web.address);
  let listener: PulseWebListener | null = web.kind === "bound" ? web.listener : null;
  let webInfo = webInfoOf(web);
  announce = true;

  // The wake channel, made or taken over only now that this is the one
  // service of the store, so a start that found another leaves its channel
  // alone. A write made while the listener started, before the channel was
  // there, is caught by one more check now.
  const wake = listenPulseWake(
    store.deviceStateDir,
    () => {
      woken = true;
      waiting?.abort();
    },
    () => {
      // The pipe server's listen failed after it was opened, or it stopped
      // serving (Windows): the file proves the service again, from now on.
      if (stopping) return;
      heartbeat = true;
      log(
        "the wake channel is lost: local writes wait for the interval, and the state file is " +
          "written at every check to prove the service",
      );
      save();
    },
  );
  if (wake === null) {
    log(
      "no wake channel could be made: local writes wait for the interval, and the state file " +
        "is written at every check to prove the service",
    );
  } else {
    // A start identity a reader can read proves the service, else the
    // channel does for a reader of this release; one of an older release
    // knows only the file, which stays the heartbeat then.
    if (started !== null) heartbeat = false;
    tick = check();
  }

  state = {
    ...state,
    web: webInfo.state,
    web_address: webInfo.address,
    web_message: webInfo.message,
  };
  let written: Commit | null = null;
  if (ownsClaim) {
    try {
      written = commit(false);
    } catch (err) {
      await listener?.close().catch(() => undefined);
      wake?.close({ keepChannel: true });
      release(() => wake?.remove());
      throw stateFileRefusal(err);
    }
    if (written.kind === "taken") yieldTo(written.by);
    if (written.kind === "reclaimed") noteReclaimed(written.from);
  }
  if (!ownsClaim) {
    // Another start claimed the store while this one started: it ends here,
    // leaving that claim and the wake channel alone.
    await listener?.close().catch(() => undefined);
    wake?.close({ keepChannel: true });
    release();
    const by = readPulseWatchState(files.state);
    return {
      kind: "running",
      pid: by?.pid ?? null,
      address: by?.web === "running" ? by.web_address : null,
    };
  }

  // The page of the writer machine names the address while this service
  // serves it (design D13): written again now that the state file names it.
  rewritePage();
  log(
    `start: every ${state.interval_s} s; writes the Markdown page: ` +
      `${state.writer === null ? "unknown" : state.writer ? "yes" : "no"}; web page: ` +
      webWords(webInfo),
  );

  /** Close the listener and start it again by `settings`, or leave it closed (see `startWeb`). */
  const restartWeb = async (settings: PulseWebSettings): Promise<void> => {
    await listener?.close().catch(() => undefined);
    listener = null;
    const restarted = await startWeb(settings);
    if (restarted.kind === "bound") {
      listener = restarted.listener;
      logProven(restarted.proven, restarted.address);
    }
    webInfo = webInfoOf(restarted);
    state = {
      ...state,
      web: webInfo.state,
      web_address: webInfo.address,
      web_message: webInfo.message,
    };
    save();
    rewritePage();
  };

  /**
   * The web page's settings read again at a check (design D13), so a change
   * applies within one interval: a new access token or host list ends every
   * open event stream and judges each request by the new values; a change
   * of `pulse_web` or of the bind closes the listener and starts it again
   * by the port rule. The same settings leave everything as it is, a
   * listener that failed included.
   *
   * Settings are this brain's only while the config names this brain,
   * asked after they were read. Once it names another store or vault
   * none is taken over and the listener is closed, its open streams with
   * it: the token this service was started with opens nothing more. When
   * the config names this brain again the listener starts by the settings
   * read then.
   */
  const followSettings = async (): Promise<void> => {
    const before = elsewhere;
    let next: PulseWebSettings;
    try {
      next = readPulseWebSettings(configPath, ignoredWeb);
      elsewhere = configuredElsewhere(held, configPath);
      noteConfig(null);
    } catch (err) {
      noteConfig(err);
      return;
    }
    if (elsewhere !== null) {
      if (before === elsewhere) return;
      log(elsewhereLine(elsewhere));
      await restartWeb(applied);
      return;
    }
    if (before !== null) {
      log("the machine config names the brain this service holds again");
      applied = next;
      await restartWeb(next);
      return;
    }
    const sameListener =
      next.enabled === applied.enabled &&
      next.bind === applied.bind &&
      next.refusal === applied.refusal;
    if (sameListener) {
      if (next.token === applied.token && sameHosts(next.hosts, applied.hosts)) return;
      applied = next;
      if (listener === null) return;
      listener.configure({ hosts: next.hosts, token: next.token });
      log(
        "web page: the access token or the host names changed; the open event streams were ended",
      );
      return;
    }
    applied = next;
    await restartWeb(next);
    log(`web page: the settings changed; ${webWords(webInfo)}`);
  };

  const done = (async () => {
    try {
      // `stopping` is set by `stop`, which runs while the loop awaits its wait.
      // oxlint-disable-next-line no-unmodified-loop-condition -- set by `stop` between two awaits
      while (!stopping) {
        // oxlint-disable-next-line no-await-in-loop -- the loop waits between its checks
        const ended = await wait(nextWaitMs(tick));
        if (ended === "stop") break;
        tick = check(ended === "timer");
        // oxlint-disable-next-line no-await-in-loop -- a changed listener is in place before the next wait
        await followSettings();
      }
    } finally {
      await listener?.close().catch(() => undefined);
      // The channel is removed only while the state file still names this
      // service (under the lock, in `release`): a service whose place
      // another start took leaves that start's channel, though it has not
      // checked since.
      wake?.close({ keepChannel: true });
      log("stop");
      release(() => wake?.remove());
      // No service serves the page any more: its address leaves the page
      // (not when the store went, whose device-local folder stays gone).
      // (Set by `storeThere` between two awaits.)
      if ((endReason as PulseWatchEndReason) !== "store-gone") rewritePage();
    }
  })();

  return {
    kind: "started",
    service: {
      intervalS: state.interval_s,
      writer: state.writer,
      get web() {
        return webInfo;
      },
      stop: async () => {
        stopping = true;
        waiting?.abort();
        await done;
      },
      done,
      endReason: () => endReason,
    },
  };
}
