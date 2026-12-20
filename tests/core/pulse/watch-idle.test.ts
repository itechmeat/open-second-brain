/**
 * An idle watch service writes nothing and barely wakes (stage 0 of the
 * resident-process work): no board change, no open page, no pending
 * trigger. The service runs in this process on a clock the test moves, so
 * an hour of the loop passes in a moment; every file of the store, of its
 * device-local state and of the view folder is fingerprinted (inode, size,
 * modification time) before and after, so any write, an atomic rewrite of
 * the same bytes included, shows.
 *
 * Beside the idle hour: a local write is seen at once through the wake
 * channel; a change that arrives with no wake (by sync) within the poll
 * bound; a time-driven change at its instant with one wait and no slices,
 * and within the resume bound after the machine slept past it; the
 * single-instance rule without a heartbeat (two starts, a crashed holder,
 * a holder whose start identity cannot be read proven by its wake channel);
 * and both directions of compatibility of the state file.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  closeSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { PULSE_STATE_DIR, PULSE_WAKE_FILE } from "../../../src/core/pulse/constants.ts";
import type { PulseCaller } from "../../../src/core/pulse/handler.ts";
import { PULSE_STRINGS } from "../../../src/core/pulse/i18n.ts";
import { readPulseSnapshot, refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import {
  startPulseWatch,
  WATCH_RESUME_BOUND_MS,
  type PulseWatchService,
} from "../../../src/core/pages/pulse/watch.ts";
import {
  PULSE_WATCH_STATE_SCHEMA,
  pulseWatchFiles,
  pulseWatchStaleAfterMs,
  pulseWatchStateWrittenAt,
  readPulseWatchState,
  runningPulseWatch,
  type PulseWatchState,
} from "../../../src/core/pages/pulse/watch-state.ts";
import { pulseWatchModule } from "../../../src/core/serving/shared/watch-module.ts";
import { processAlive } from "../../../src/core/runtime/process-alive.ts";
import { processStartIdentity } from "../../../src/core/runtime/process-identity.ts";
import { holderLiveness } from "../../../src/core/store/holder-liveness.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { deliver, machines, raiseOn, writeOn, type Machine } from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import {
  enterMachine,
  rememberFreePort,
  TestClock,
  until,
  watchedMachine,
  type Watched,
} from "./fixtures/watch.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";

const mkTemp = tempDirs();
const stores: TestStore[] = [];
const services: PulseWatchService[] = [];
const leave: Array<() => void> = [];
afterEach(async () => {
  // oxlint-disable-next-line no-await-in-loop -- each service stops before its store goes
  for (const s of services.splice(0)) await s.stop();
  for (const restore of leave.splice(0).toReversed()) restore();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const HOUR = 60 * 60_000;
const MINUTE = 60_000;

const caller: PulseCaller = {
  project: repoProject("sample-notes-box"),
  agent: "agent-one",
  session: "watch-idle-session",
  authority: "agent",
};

function writerMachine(keys: Readonly<Record<string, string>> = {}): Watched {
  return watchedMachine(stores, mkTemp, "dev-a", {
    writer: true,
    keys: { pulse_web: "off", ...keys },
  });
}

/**
 * How the service under test is started: as the service of its own
 * (`o2b brain pulse watch` with the shared switch off), or as the module of
 * the shared MCP process (`src/core/serving/shared/watch-module.ts`, held). The
 * idle guarantees hold for both.
 */
type Starter = "own process" | "shared process module";
let starter: Starter = "own process";

async function start(w: Watched, clock: TestClock): Promise<PulseWatchService> {
  leave.push(enterMachine(w));
  if (starter === "shared process module") {
    const module = pulseWatchModule({
      mode: "held",
      configPath: w.config,
      env: process.env,
      log: () => {},
      clock,
    });
    const state = await module.start();
    const service = module.service();
    if (state.state !== "on" || service === null) {
      throw new Error(`module not on: ${JSON.stringify(state)}`);
    }
    services.push(service);
    return service;
  }
  const started = await startPulseWatch(w.store, {
    view: PULSE_VIEW_OPERATIONS,
    configPath: w.config,
    clock,
  });
  if (started.kind !== "started") throw new Error(`not started: ${JSON.stringify(started)}`);
  services.push(started.service);
  return started.service;
}

/** Every file and folder under `roots`: inode, size and modification time, by path. */
function fingerprint(roots: ReadonlyArray<string>): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string): void => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const path = join(dir, name);
      try {
        const st = lstatSync(path);
        out.set(path, `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`);
        if (st.isDirectory()) walk(path);
      } catch {
        // gone between the listing and the stat
      }
    }
  };
  for (const root of roots) walk(root);
  return out;
}

/** The paths whose fingerprint differs between `a` and `b`, added and removed ones included. */
function changed(a: Map<string, string>, b: Map<string, string>): string[] {
  const paths = new Set([...a.keys(), ...b.keys()]);
  return [...paths].filter((p) => a.get(p) !== b.get(p)).toSorted();
}

/** The time the clock slept since sleep number `from`. */
const sleptSince = (clock: TestClock, from: number): number =>
  clock.sleeps.slice(from).reduce((sum, ms) => sum + ms, 0);

/**
 * A clock whose waits end only when they are cut short (a wake, a stop)
 * once `held` is set: then nothing but a wake can start a check.
 */
class HeldClock extends TestClock {
  held = false;
  /** How many held waits began. */
  heldWaits = 0;

  override async sleep(ms: number, signal: AbortSignal): Promise<void> {
    if (!this.held) return super.sleep(ms, signal);
    this.heldWaits += 1;
    this.sleeps.push(ms);
    await new Promise<void>((resolve) => {
      if (signal.aborted) resolve();
      else signal.addEventListener("abort", () => resolve(), { once: true });
    });
    this.wall += 1;
    this.mono += 1;
  }
}

/** The clock time of the first log line of `w` that matches `re`, `null` when none does. */
function loggedAt(w: Watched, re: RegExp): number | null {
  const line = w.log().find((l) => re.test(l));
  return line === undefined ? null : Date.parse(line.slice(0, line.indexOf(" ")));
}

/** How many of the waits from sleep number `from` on it takes to cover `ms`. */
function waitsToCover(clock: TestClock, from: number, ms: number): number {
  let sum = 0;
  let n = 0;
  for (const wait of clock.sleeps.slice(from)) {
    if (sum >= ms) break;
    sum += wait;
    n += 1;
  }
  return n;
}

/** Wait until the clock has slept `ms` since sleep number `from`. */
const sleepFor = (clock: TestClock, from: number, ms: number): Promise<boolean> =>
  until(() => sleptSince(clock, from) >= ms, 30_000);

describe.each(["own process", "shared process module"] as const)("started as the %s", (kind) => {
  beforeEach(() => {
    starter = kind;
  });
  afterEach(() => {
    starter = "own process";
  });

  describe("an idle hour", () => {
    test("writes no file of the store, of its device-local state or of the view folder", async () => {
      const a = writerMachine();
      raiseOn(a.machine, caller, "Waits quietly");
      const clock = new TestClock();
      await start(a, clock);
      expect(a.page()).toContain("Waits quietly");
      // No time-driven change of the board falls into the hour.
      const next = readPulseSnapshot(a.store)?.next_change_at ?? null;
      expect(next === null || Date.parse(next) > clock.now() + 2 * HOUR).toBe(true);
      // The loop is past its start.
      expect(await until(() => clock.sleeps.length >= 3)).toBe(true);
      const roots = [a.machine.root, a.store.deviceStateDir, a.view];
      const before = fingerprint(roots);
      const from = clock.sleeps.length;
      expect(await sleepFor(clock, from, HOUR)).toBe(true);
      expect(changed(before, fingerprint(roots))).toEqual([]);
    });

    test("wakes at most once a minute, with one wait per check and no shorter slices", async () => {
      const a = writerMachine();
      const clock = new TestClock();
      await start(a, clock);
      expect(await until(() => clock.sleeps.length >= 3)).toBe(true);
      const from = clock.sleeps.length;
      expect(await sleepFor(clock, from, HOUR)).toBe(true);
      const n = waitsToCover(clock, from, HOUR);
      expect(n).toBe(60);
      expect(clock.sleeps.slice(from, from + n).every((ms) => ms === MINUTE)).toBe(true);
    });

    test("with a longer interval it still waits no longer than the resume bound, a minute", async () => {
      const a = writerMachine({ pulse_watch_interval_s: "3600" });
      const clock = new TestClock();
      await start(a, clock);
      expect(await until(() => clock.sleeps.length >= 3)).toBe(true);
      const from = clock.sleeps.length;
      expect(await sleepFor(clock, from, 10 * MINUTE)).toBe(true);
      expect(WATCH_RESUME_BOUND_MS).toBe(MINUTE);
      expect(clock.sleeps.slice(from).every((ms) => ms === WATCH_RESUME_BOUND_MS)).toBe(true);
    });

    test("the state file stays as the start left it, and names a running service all the while", async () => {
      const a = writerMachine();
      const clock = new TestClock();
      await start(a, clock);
      expect(await until(() => clock.sleeps.length >= 3)).toBe(true);
      const path = pulseWatchFiles(a.store).state;
      const writtenAt = pulseWatchStateWrittenAt(path);
      const from = clock.sleeps.length;
      expect(await sleepFor(clock, from, HOUR)).toBe(true);
      expect(pulseWatchStateWrittenAt(path)).toBe(writtenAt);
      expect(runningPulseWatch(a.store)?.pid).toBe(process.pid);
    });
  });

  describe("with no wake channel", () => {
    test.skipIf(process.platform === "win32")(
      "the state file stays the heartbeat: written at every check, so a reader without the identity still sees the service",
      async () => {
        const a = writerMachine();
        // Something that is no pipe and cannot be replaced holds the channel's path.
        const dir = join(a.store.deviceStateDir, PULSE_STATE_DIR);
        mkdirSync(join(dir, PULSE_WAKE_FILE, "occupied"), { recursive: true });
        const clock = new TestClock();
        await start(a, clock);
        expect(a.log().some((l) => l.includes("no wake channel could be made"))).toBe(true);
        expect(await until(() => clock.sleeps.length >= 3)).toBe(true);
        const path = pulseWatchFiles(a.store).state;
        const first = readPulseWatchState(path)!.last_check_at;
        expect(await sleepFor(clock, clock.sleeps.length, 3 * MINUTE)).toBe(true);
        expect(await until(() => readPulseWatchState(path)?.last_check_at !== first)).toBe(true);
      },
    );
  });

  describe("what still wakes it", () => {
    test.skipIf(process.platform === "win32")(
      "a local board write is seen at once through the wake channel",
      async () => {
        const a = writerMachine({ pulse_watch_interval_s: "3600" });
        const clock = new HeldClock();
        await start(a, clock);
        expect(await until(() => clock.sleeps.length >= 3)).toBe(true);
        // From now on no timer ends a wait: only a wake can start a check.
        clock.held = true;
        // The wait in flight when the clock was held ends by its timer; the next one is held.
        expect(await until(() => clock.heldWaits > 0)).toBe(true);
        const path = pulseWatchFiles(a.store).state;
        const before = readPulseWatchState(path)!.last_check_at;
        const wall = clock.wall;
        raiseOn(a.machine, caller, "Written here");
        // The woken check is a check with a cause: the state file names it.
        expect(
          await until(() => {
            const at = readPulseWatchState(path)?.last_check_at ?? null;
            return at !== before && at !== null && Date.parse(at) >= wall;
          }, 3000),
        ).toBe(true);
        expect(a.page()).toContain("Written here");
        // No timer ran out: the clock moved only by the cut waits.
        expect(clock.wall - wall).toBeLessThan(1000);
      },
    );

    test("a change that arrives by sync, with no wake, is seen within the poll bound", async () => {
      const a = writerMachine();
      const b: Machine = machines(stores, "dev-b")[0]!;
      const clock = new TestClock();
      await start(a, clock);
      expect(await until(() => clock.sleeps.length >= 3)).toBe(true);
      raiseOn(b, caller, "Arrived by sync");
      // The arrival: the clock's time when the shards are in place.
      const arrived = clock.now();
      deliver(b, a.machine);
      expect(await until(() => (a.page() ?? "").includes("Arrived by sync"))).toBe(true);
      // The check that wrote it came within the poll bound of the arrival
      // (the wait in flight at the arrival included).
      const checked = loggedAt(a, / change: record /);
      expect(checked).not.toBeNull();
      expect(checked! - arrived).toBeLessThanOrEqual(MINUTE);
    });

    test("a time-driven change comes at its instant with one wait, no slices", async () => {
      const a = writerMachine({ pulse_watch_interval_s: "3600" });
      const raised = writeOn(
        a.machine,
        caller,
        withChangeText({
          changes: [
            { action: "raise", kind: "question", summary: "Waits for days", waiting: "blocked" },
          ],
        }),
      );
      expect(raised.status).toBe("ok");
      const boundary = Date.parse(
        refreshPulse(a.store, { view: PULSE_VIEW_OPERATIONS, now: Date.now, configPath: a.config })
          .snapshot.next_change_at!,
      );
      const clock = new TestClock(boundary - 32_500);
      await start(a, clock);
      expect(
        await until(() =>
          (a.page() ?? "")
            .split("\n")
            .some((l) => l.includes("Waits for days") && l.includes(PULSE_STRINGS.stale)),
        ),
      ).toBe(true);
      expect(clock.sleeps[0]).toBe(32_500);
    });

    test("a time-driven change the machine slept past comes within the resume bound of the wake", async () => {
      const a = writerMachine({ pulse_watch_interval_s: "3600" });
      writeOn(
        a.machine,
        caller,
        withChangeText({
          changes: [
            { action: "raise", kind: "question", summary: "Due while asleep", waiting: "blocked" },
          ],
        }),
      );
      const boundary = Date.parse(
        refreshPulse(a.store, { view: PULSE_VIEW_OPERATIONS, now: Date.now, configPath: a.config })
          .snapshot.next_change_at!,
      );
      const clock = new TestClock(boundary - 30 * MINUTE);
      await start(a, clock);
      expect(await until(() => clock.sleeps.length >= 2)).toBe(true);
      const stale = (): boolean =>
        (a.page() ?? "")
          .split("\n")
          .some((l) => l.includes("Due while asleep") && l.includes(PULSE_STRINGS.stale));
      expect(stale()).toBe(false);
      // The machine sleeps two hours: the wall clock runs on, the monotonic clock does not.
      const resumed = clock.now() + 2 * HOUR;
      clock.suspend(2 * HOUR);
      expect(await until(stale)).toBe(true);
      // The wake is seen within the resume bound of awake time (the wait in flight included).
      const seen = loggedAt(a, / wake: the wall clock ran \d+ s ahead/);
      expect(seen).not.toBeNull();
      expect(seen! - resumed).toBeLessThanOrEqual(WATCH_RESUME_BOUND_MS);
    });
  });
});

// ---------------------------------------------------------------------------
// One service per store, with no heartbeat
// ---------------------------------------------------------------------------

/** A state file of another process (this test's parent by default), written `ageMs` ago. */
function otherState(
  w: Watched,
  spec: { pid?: number; started?: string | null; ageMs?: number; version?: string | null } = {},
): void {
  const pid = spec.pid ?? process.ppid;
  const files = pulseWatchFiles(w.store);
  mkdirSync(files.dir, { recursive: true });
  const state: Record<string, unknown> = {
    schema: PULSE_WATCH_STATE_SCHEMA,
    pid,
    started: spec.started === undefined ? processStartIdentity(pid) : spec.started,
    instance: "another start",
    since: new Date(Date.now() - (spec.ageMs ?? 0)).toISOString(),
    interval_s: 60,
    writer: false,
    last_check_at: null,
    snapshot: "complete",
    web: "off",
    web_address: null,
    web_message: null,
  };
  if (spec.version !== null) state["version"] = spec.version ?? "2.6.1";
  writeFileSync(files.state, `${JSON.stringify(state)}\n`);
  const at = (Date.now() - (spec.ageMs ?? 0)) / 1000;
  utimesSync(files.state, at, at);
}

/** Hold the wake channel of `w`'s board open for reading, as a running service does; returns the release. */
function holdWakeChannel(w: Watched): () => void {
  const dir = join(w.store.deviceStateDir, PULSE_STATE_DIR);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, PULSE_WAKE_FILE);
  if (!existsSync(path)) spawnSync("mkfifo", ["-m", "600", path], { stdio: "ignore" });
  const fd = openSync(path, constants.O_RDWR);
  return () => closeSync(fd);
}

function machine(): Watched {
  const w = writerMachine();
  rememberFreePort(w.store);
  leave.push(enterMachine(w));
  return w;
}

describe("one service per store, with no heartbeat", () => {
  test("two starts at once: one service starts, the other reports it", async () => {
    const w = machine();
    const [one, two] = await Promise.all([
      startPulseWatch(w.store, {
        view: PULSE_VIEW_OPERATIONS,
        configPath: w.config,
        clock: new TestClock(),
      }),
      startPulseWatch(w.store, {
        view: PULSE_VIEW_OPERATIONS,
        configPath: w.config,
        clock: new TestClock(),
      }),
    ]);
    for (const s of [one, two]) if (s.kind === "started") services.push(s.service);
    expect([one.kind, two.kind].toSorted()).toEqual(["running", "started"]);
  });

  test("the file of a holder that crashed is taken over by the next start", async () => {
    const w = machine();
    const child = Bun.spawn([process.execPath, "--version"], { stdout: "ignore" });
    await child.exited;
    otherState(w, { pid: child.pid, started: null });
    const started = await startPulseWatch(w.store, {
      view: PULSE_VIEW_OPERATIONS,
      configPath: w.config,
      clock: new TestClock(),
    });
    if (started.kind === "started") services.push(started.service);
    expect(started.kind).toBe("started");
    expect(readPulseWatchState(pulseWatchFiles(w.store).state)?.pid).toBe(process.pid);
  });

  test.skipIf(process.platform === "win32")(
    "a holder whose start identity cannot be read runs while it holds the wake channel, however old its file",
    async () => {
      const w = machine();
      otherState(w, { started: null, ageMs: 6 * HOUR });
      expect(runningPulseWatch(w.store)).toBeNull();
      const release = holdWakeChannel(w);
      try {
        expect(runningPulseWatch(w.store)?.instance).toBe("another start");
        const started = await startPulseWatch(w.store, {
          view: PULSE_VIEW_OPERATIONS,
          configPath: w.config,
          clock: new TestClock(),
        });
        if (started.kind === "started") services.push(started.service);
        expect(started).toMatchObject({ kind: "running", pid: process.ppid });
      } finally {
        release();
      }
      // Let go of the channel, the holder is gone by every proof: the next start takes over.
      expect(runningPulseWatch(w.store)).toBeNull();
    },
  );
});

// ---------------------------------------------------------------------------
// Compatibility of the state file
// ---------------------------------------------------------------------------

/**
 * The running rule of 2.6.1, as an older `watch status`, session start or
 * update applies it to a state file: the start identity when it can be
 * read, else a file written within three intervals (five minutes at least).
 */
function olderReaderRuns(state: PulseWatchState, writtenAt: number | null, now: number): boolean {
  const liveness = holderLiveness(state.pid, state.started, {
    alive: processAlive,
    identity: processStartIdentity,
  });
  if (liveness === "dead") return false;
  if (liveness === "alive") return true;
  if (writtenAt === null) return false;
  const age = now - writtenAt;
  return age <= pulseWatchStaleAfterMs(state.interval_s) && -age <= state.interval_s * 1000;
}

describe("the state file across versions", () => {
  test("an older reader of the file an idle hour left finds the service running, with sane values", async () => {
    const a = writerMachine();
    const clock = new TestClock();
    await start(a, clock);
    expect(await until(() => clock.sleeps.length >= 3)).toBe(true);
    expect(await sleepFor(clock, clock.sleeps.length, HOUR)).toBe(true);
    const path = pulseWatchFiles(a.store).state;
    // The older reader parses it by the same schema.
    const state = readPulseWatchState(path);
    expect(state).not.toBeNull();
    expect(state!.pid).toBe(process.pid);
    expect(state!.started).toBe(processStartIdentity(process.pid));
    expect(state!.last_check_at === null || Number.isFinite(Date.parse(state!.last_check_at))).toBe(
      true,
    );
    // Read from another process an hour later, the identity proves it, the file's age aside.
    expect(olderReaderRuns(state!, pulseWatchStateWrittenAt(path), Date.now() + HOUR)).toBe(
      state!.started !== null,
    );
  });

  test("a file an older service wrote (no version, a heartbeat) is read as before", () => {
    const w = machine();
    otherState(w, { started: null, ageMs: 2 * MINUTE, version: null });
    expect(runningPulseWatch(w.store)?.instance).toBe("another start");
    otherState(w, { started: null, ageMs: 10 * MINUTE, version: null });
    expect(runningPulseWatch(w.store)).toBeNull();
    otherState(w, { ageMs: 10 * HOUR, version: null });
    expect(runningPulseWatch(w.store)?.instance).toBe("another start");
  });
});
