/**
 * The state file of the pulse board's watch service (design D10, D13),
 * read by everyone who asks whether a service of this machine runs for a
 * store and where its web page is: `watch status`, `open`, the session
 * start, the Markdown page and the session block. The service itself
 * (`watch.ts`) writes it.
 *
 * `watch-state.json`, in the board's folder of the store's device-local
 * state, names the process that runs the service (its pid and start
 * identity), its interval, the writer role, the last successful check,
 * the snapshot's state, the web listener's state and address, and the
 * version the service runs (absent before 2.3.1). The
 * service writes it only when its content changes (a start, a board change
 * a check found, a new interval, writer role or listener state): an idle
 * service writes nothing, and `last_check_at` is the last check that found
 * a change. A service runs while that process is alive with the recorded
 * start identity, however old the file; where the identity cannot be read,
 * while it holds the board's wake channel open (`pulseWakeHeld`, a proof
 * that costs no write), or while the file is fresh (written within three
 * intervals, at least five minutes: a service of 2.6 and earlier rewrote
 * it at every check, and so does a service that could make no wake
 * channel or lost it, and one whose own start identity cannot be read,
 * for a reader of an older release that knows no channel); a service of
 * this very process, while it is registered here.
 */

import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import { resolveAgentName, resolveVault } from "../../config.ts";
import { ConfigReadError, MissingOperationError } from "../../paths/index.ts";
import { inspectStore, readStoreId } from "../../store/store-open.ts";
import { resolveConfiguredStoreRoot } from "../../store/store-paths.ts";
import { partitionDir, type StoreDescriptor } from "../../store-engine/index.ts";
import {
  ownAccount,
  processAlive,
  processDirsEnv,
  processStartIdentity,
  readProcessFacts,
} from "../../runtime/index.ts";
import { holderLiveness, type HolderProbes } from "../../store/holder-liveness.ts";
import {
  openPulse,
  type OutdatedCountOptions,
  type OutdatedServerCount,
  type PulseCommandSettings,
  type PulsePlaceHost,
  type PulseViewOperations,
} from "../../pulse/index.ts";
import { pulseStateFolder, pulseWakeHeld } from "./web-wake.ts";

/** The marks of outdated servers, loaded with this file: the port reads them synchronously. */
const { countOutdatedServers, namedServerFacts } = await openPulse().outdated();

/** Which watch service runs and what it last found, in the board's device-local folder (design D10). */
export const PULSE_WATCH_STATE_FILE = "watch-state.json";
/** The watch service's log, in the board's device-local folder (design D10.4). */
export const PULSE_WATCH_LOG_FILE = "watch.log";
/** The lock of the watch service's start: one service per store and machine. */
export const PULSE_WATCH_LOCK = "watch";

/** The two looks at a running process the liveness rule of storage judges a holder with. */
const HOLDER_PROBES: HolderProbes = {
  alive: (pid) => processAlive(pid),
  identity: (pid, timeoutMs) => processStartIdentity(pid, timeoutMs),
};

/** The schema of the state file. */
export const PULSE_WATCH_STATE_SCHEMA = 1;

/** The watch service's files of this machine's board. */
export interface PulseWatchFiles {
  readonly dir: string;
  readonly state: string;
  readonly log: string;
  readonly lock: string;
}

/** The watch service's files of `store`. */
export function pulseWatchFiles(store: Pick<StoreDescriptor, "deviceStateDir">): PulseWatchFiles {
  const dir = pulseStateFolder(store.deviceStateDir);
  return {
    dir,
    state: join(dir, PULSE_WATCH_STATE_FILE),
    log: join(dir, PULSE_WATCH_LOG_FILE),
    lock: join(dir, PULSE_WATCH_LOCK),
  };
}

/** The state of the web listener a service reports. */
export type PulseWatchWebState = "starting" | "running" | "listener-failed" | "off";

/** The state file: which service runs and what it last found. */
export interface PulseWatchState {
  readonly schema: typeof PULSE_WATCH_STATE_SCHEMA;
  readonly pid: number;
  /** The process start identity, `null` when it cannot be read. */
  readonly started: string | null;
  /** This service's own id, so two services of one process are told apart. */
  readonly instance: string;
  readonly since: string;
  readonly interval_s: number;
  readonly writer: boolean | null;
  /** The last check that read the board whole. */
  readonly last_check_at: string | null;
  readonly snapshot: "complete" | "incomplete";
  readonly web: PulseWatchWebState;
  /** The address a browser on this machine opens the page at (without the token), while the listener runs. */
  readonly web_address: string | null;
  /** Why the listener failed, `null` otherwise. */
  readonly web_message: string | null;
  /**
   * The version the service runs (change stale-session-after-update,
   * design D7.6), so `o2b update` can replace an older one; absent in the
   * state of a service of 2.3.0 or earlier.
   */
  readonly version?: string;
}

const WEB_STATES: ReadonlySet<string> = new Set(["starting", "running", "listener-failed", "off"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isNullableString = (value: unknown): boolean => value === null || typeof value === "string";

/** The state file, `null` when there is none or it does not parse. */
export function readPulseWatchState(path: string): PulseWatchState | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
  if (
    !isRecord(parsed) ||
    parsed["schema"] !== PULSE_WATCH_STATE_SCHEMA ||
    !Number.isInteger(parsed["pid"]) ||
    (parsed["pid"] as number) <= 0 ||
    !isNullableString(parsed["started"]) ||
    typeof parsed["instance"] !== "string" ||
    typeof parsed["since"] !== "string" ||
    !Number.isInteger(parsed["interval_s"]) ||
    !(parsed["writer"] === null || typeof parsed["writer"] === "boolean") ||
    !isNullableString(parsed["last_check_at"]) ||
    (parsed["snapshot"] !== "complete" && parsed["snapshot"] !== "incomplete") ||
    typeof parsed["web"] !== "string" ||
    !WEB_STATES.has(parsed["web"]) ||
    !isNullableString(parsed["web_address"]) ||
    !isNullableString(parsed["web_message"]) ||
    !(parsed["version"] === undefined || typeof parsed["version"] === "string")
  ) {
    return null;
  }
  return parsed as unknown as PulseWatchState;
}

/** The services of this process that run now, by instance. */
const RUNNING_HERE = new Set<string>();

/** Register a service of this process as running (the service's start). */
export function markPulseWatchRunningHere(instance: string): void {
  RUNNING_HERE.add(instance);
}

/** Register a service of this process as ended (the service's stop). */
export function unmarkPulseWatchRunningHere(instance: string): void {
  RUNNING_HERE.delete(instance);
}

/** The least age past which a state file of an unconfirmable process names no running service. */
export const PULSE_WATCH_STALE_MIN_MS = 5 * 60_000;

/**
 * How long the state file of a service whose start identity cannot be
 * read and that holds no wake channel names a running service after its
 * last write: three of the service's intervals, and at least five minutes.
 * A service of 2.6 and earlier, or one with no wake channel, rewrites the
 * file at every check.
 */
export function pulseWatchStaleAfterMs(intervalS: number): number {
  return Math.max(3 * intervalS * 1000, PULSE_WATCH_STALE_MIN_MS);
}

/** When the file at `path` was last written, `null` when there is none. */
export function pulseWatchStateWrittenAt(path: string): number | null {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * Whether the file of a service whose identity cannot be read is fresh:
 * written within {@link pulseWatchStaleAfterMs}, and not more than one
 * interval in the future (a clock stepped back).
 */
function freshEnough(state: PulseWatchState, writtenAt: number | null, now: number): boolean {
  if (writtenAt === null) return false;
  const age = now - writtenAt;
  return age <= pulseWatchStaleAfterMs(state.interval_s) && -age <= state.interval_s * 1000;
}

/**
 * Whether the service `state` names runs (the one rule every reader and
 * every start applies). In this process: while it is one of the services
 * this process runs. In another: while its pid is alive and its start
 * identity is the recorded one, however old its file (a machine that
 * slept or a long check never costs a live service its place); only when
 * the identity cannot be read (none recorded, or none readable now) must
 * the service also hold the board's wake channel (`channelHeld`, when the
 * caller knows the board), or the file, last written at `writtenAt`, be
 * fresh.
 */
export function pulseWatchServiceRuns(
  state: PulseWatchState,
  writtenAt: number | null,
  now: number = Date.now(),
  channelHeld?: () => boolean,
): boolean {
  if (state.pid === process.pid) return RUNNING_HERE.has(state.instance);
  const liveness = holderLiveness(state.pid, state.started, HOLDER_PROBES);
  if (liveness === "dead") return false;
  if (liveness === "alive") return true;
  return freshEnough(state, writtenAt, now) || channelHeld?.() === true;
}

/**
 * The page host of the vault page: the served web address and the count of
 * outdated servers of this machine, read under the page lock with the
 * runtime probes of the process table.
 */
export function pulsePageHost(host: PulsePlaceHost): {
  readonly servedAddress: (store: Pick<StoreDescriptor, "deviceStateDir">) => string | null;
  readonly outdatedServers: (store: Pick<StoreDescriptor, "deviceStateDir">) => OutdatedServerCount;
} {
  return {
    servedAddress: (store) => servedPulseWebAddress(store),
    outdatedServers: (store) => countOutdatedServers(store, Date.now(), outdatedServerProbes(host)),
  };
}

/**
 * The runtime probes of the process table and the user the
 * outdated-server count runs with, shared by the page host and the watch
 * service so both count, and remove, the same marks.
 */
export function outdatedServerProbes(host: PulsePlaceHost): OutdatedCountOptions {
  const user = { home: processDirsEnv().home, account: ownAccount() };
  return {
    user,
    alive: processAlive,
    identity: (pid, timeoutMs) => processStartIdentity(pid, timeoutMs),
    processFacts: (pid, identity) => namedServerFacts(readProcessFacts(pid, identity), user, host),
  };
}

/** The wake channel's proof of the board whose device-local state is `deviceStateDir`. */
export const pulseWatchChannelProof =
  (deviceStateDir: string): (() => boolean) =>
  () =>
    pulseWakeHeld(deviceStateDir);

/**
 * The state file at `path` when it names a running service, else `null`;
 * `deviceStateDir`, when given, lets the wake channel prove a service whose
 * start identity cannot be read. Never throws.
 */
export function runningPulseWatchAt(
  path: string,
  now: number = Date.now(),
  deviceStateDir?: string,
): PulseWatchState | null {
  try {
    const state = readPulseWatchState(path);
    return state !== null &&
      pulseWatchServiceRuns(
        state,
        pulseWatchStateWrittenAt(path),
        now,
        deviceStateDir === undefined ? undefined : pulseWatchChannelProof(deviceStateDir),
      )
      ? state
      : null;
  } catch {
    return null;
  }
}

/** The state of the service that runs for `store` on this machine, `null` when none runs. Never throws. */
export function runningPulseWatch(
  store: Pick<StoreDescriptor, "deviceStateDir">,
  now: number = Date.now(),
): PulseWatchState | null {
  return runningPulseWatchAt(pulseWatchFiles(store).state, now, store.deviceStateDir);
}

/**
 * The address of the web page a service of this machine serves for
 * `store`, as a browser on this machine opens it (never with the access
 * token); `null` when no service runs, its page is off, or its listener
 * failed or has not started yet. Never throws.
 */
export function servedPulseWebAddress(
  store: Pick<StoreDescriptor, "deviceStateDir">,
  now: number = Date.now(),
): string | null {
  const state = runningPulseWatch(store, now);
  return state !== null && state.web === "running" ? state.web_address : null;
}

/** The brain a long-lived process of the board holds: its store and the vault configured at its start. */
export interface HeldBrain {
  readonly store: StoreDescriptor;
  /** `null` when the machine config named no vault then: no vault is another one. */
  readonly vault: string | null;
}

/** The brain of `store`, held from now on with the vault the machine config at `configPath` names. */
export function heldBrain(store: StoreDescriptor, configPath: string | undefined): HeldBrain {
  try {
    return { store, vault: resolveVault(configPath) };
  } catch {
    return { store, vault: null };
  }
}

/** The same folder, by its real path when it can be read. */
function sameFolder(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return realpathSync.native(a) === realpathSync.native(b);
  } catch {
    return false;
  }
}

/** Whether the store found at `root` is `store`: the same identity at the same place. */
function isHeldStore(root: string, store: StoreDescriptor): boolean {
  if (sameFolder(root, store.root)) {
    try {
      const id = readStoreId(partitionDir(root, "shared"));
      return id === null || id === store.storeId;
    } catch {
      // The held store's own identity file cannot be read now: no sign of another store.
      return true;
    }
  }
  try {
    // An open follows a relocated store: the handle then names the root it was found at.
    const found = inspectStore(root);
    return found !== null && found.storeId === store.storeId && sameFolder(found.root, store.root);
  } catch {
    return false;
  }
}

/**
 * Why the machine config at `configPath` no longer names the brain `held`,
 * `null` while it does. Throws the read's error while the config cannot be
 * read: it names nothing then, and no value read before is known as this
 * brain's. A process that goes on reading a config after its start asks this after
 * it read a web setting, the view folder or the change command and before
 * it uses one: the value may belong to the other brain. A config that is
 * read and names no usable store names another one.
 */
export function configuredElsewhere(
  held: HeldBrain,
  configPath: string | undefined,
): string | null {
  try {
    const vault = resolveVault(configPath);
    const { root } = resolveConfiguredStoreRoot(configPath, vault);
    if (!isHeldStore(root, held.store)) return `it names the brain store at ${root}`;
    return vault === null || held.vault === null || sameFolder(vault, held.vault)
      ? null
      : `it names the vault at ${vault}`;
  } catch (err) {
    if (err instanceof ConfigReadError || err instanceof MissingOperationError) throw err;
    return err instanceof Error ? err.message : String(err);
  }
}

/**
 * `settings` with a change command that is only ever the one of `held`:
 * once the machine config names another brain, reading the command throws,
 * as for a config that cannot be read, so the queue waits and nothing runs.
 */
export function heldCommandSettings<T extends Pick<PulseCommandSettings, "pulseCommand">>(
  settings: T,
  held: HeldBrain,
): T {
  return {
    ...settings,
    pulseCommand: (configPath?: string): ReturnType<PulseCommandSettings["pulseCommand"]> => {
      const command = settings.pulseCommand(configPath);
      const elsewhere = configuredElsewhere(held, configPath);
      if (elsewhere !== null) throw new Error(`it is another brain's: ${elsewhere}`);
      return command;
    },
  };
}

/**
 * `view` as the service of `held` uses it: every place the page goes and
 * the change command are read first and used only while the machine config
 * still names `held`, so the board of one brain never reaches the view
 * folder or the command of another. Until then the page is left for later,
 * as for a busy lock.
 */
export function heldView(view: PulseViewOperations, held: HeldBrain): PulseViewOperations {
  const own = <T>(value: T, configPath: string | undefined): T | null => {
    try {
      return configuredElsewhere(held, configPath) === null ? value : null;
    } catch (err) {
      // A caller's omission is a fault to name, never a page left for later.
      if (err instanceof MissingOperationError) throw err;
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

/**
 * What an owner's write through the service of `held` is judged and stamped
 * by: the vault the service holds, and the agent its machine config names,
 * read first and used only while that config still names `held`. `null`
 * once it names another brain: nothing is written then. A service that was
 * started with no vault takes the one its brain has got since.
 */
export function heldWriter(
  held: HeldBrain,
  configPath: string,
): { readonly vault: string | null; readonly agent: string } | null {
  const vault = held.vault ?? resolveVault(configPath);
  const agent = resolveAgentName(configPath);
  return configuredElsewhere(held, configPath) === null ? { vault, agent } : null;
}

/** What {@link stopPulseWatchService} did. */
export type PulseWatchStop =
  /** No service runs for the store. */
  | { readonly kind: "none" }
  /** The service stopped. */
  | { readonly kind: "stopped"; readonly pid: number; readonly killed: boolean }
  /** A process runs under the pid the file names, but it is not proven to be the service: left alone. */
  | { readonly kind: "unconfirmed"; readonly pid: number }
  /** The service still runs after the request to stop and the kill. */
  | { readonly kind: "still-running"; readonly pid: number };

/** How long a stop waits for the service after asking it to end. */
export const PULSE_WATCH_STOP_WAIT_MS = 10_000;

/** How long a stop waits for the service after killing it. */
export const PULSE_WATCH_KILL_WAIT_MS = 2000;

/** Whether `pid` ended, or became another process, within `waitMs` of elapsed monotonic time. */
function endsWithin(pid: number, started: string | null, waitMs: number): boolean {
  const from = performance.now();
  while (performance.now() - from < waitMs) {
    if (holderLiveness(pid, started, HOLDER_PROBES) === "dead") return true;
    Bun.sleepSync(50);
  }
  return holderLiveness(pid, started, HOLDER_PROBES) === "dead";
}

/**
 * Confirm that `pid` is still the process with the recorded start
 * identity and signal it, with nothing awaited between the two; whether
 * the signal was sent.
 */
function signalConfirmed(pid: number, started: string | null, signal: NodeJS.Signals): boolean {
  if (holderLiveness(pid, started, HOLDER_PROBES) !== "alive") return false;
  try {
    // The instant between the confirmation above and this signal is accepted:
    // a pid reused in it is the one case the start identity cannot rule out.
    process.kill(pid, signal);
    return true;
  } catch {
    return false;
  }
}

/**
 * Stop the service that runs for `store` on this machine (`o2b uninstall
 * --apply-local`): the process its state file names by the running rule,
 * only while its start identity proves it the process that wrote the file,
 * by its own pid and never by a name. Asked to end (SIGTERM) and waited
 * for by elapsed time; still there, confirmed again and killed (SIGKILL)
 * and waited for again. A service of this very process is never
 * signalled. Never throws.
 */
export function stopPulseWatchService(
  store: Pick<StoreDescriptor, "deviceStateDir">,
  waits: { readonly termMs?: number; readonly killMs?: number } = {},
): PulseWatchStop {
  const state = runningPulseWatch(store);
  if (state === null) return { kind: "none" };
  const { pid, started } = state;
  if (pid === process.pid) return { kind: "unconfirmed", pid };
  if (!signalConfirmed(pid, started, "SIGTERM")) {
    return holderLiveness(pid, started, HOLDER_PROBES) === "dead"
      ? { kind: "none" }
      : { kind: "unconfirmed", pid };
  }
  if (endsWithin(pid, started, waits.termMs ?? PULSE_WATCH_STOP_WAIT_MS)) {
    return { kind: "stopped", pid, killed: false };
  }
  if (signalConfirmed(pid, started, "SIGKILL")) {
    if (endsWithin(pid, started, waits.killMs ?? PULSE_WATCH_KILL_WAIT_MS)) {
      return { kind: "stopped", pid, killed: true };
    }
    return { kind: "still-running", pid };
  }
  return holderLiveness(pid, started, HOLDER_PROBES) === "dead"
    ? { kind: "stopped", pid, killed: false }
    : { kind: "still-running", pid };
}
