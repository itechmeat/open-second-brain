/**
 * What proves a running watch service to every reader and every start,
 * and what a stop or a lost race leaves of another service's proof (one
 * service per store, design D10.1; stage 0 of the resident-process work):
 *
 *  1. with no wake channel the state file is the heartbeat at every
 *     check, a check that cannot read the board whole or that fails
 *     included;
 *  2. a service whose own start identity cannot be read keeps the
 *     heartbeat beside its wake channel, so an older reader, which knows
 *     no channel, still finds it;
 *  3. a service whose place another start took leaves that start's wake
 *     channel at its stop, even when it had not checked since;
 *  4. a start that loses its claim while it starts leaves the other
 *     start's claim and channel alone;
 *  5. a channel served by a pipe server (the Windows form) whose listen
 *     fails after the call returned says so, so the service keeps the
 *     heartbeat.
 *
 * The services run in this process on a clock the test moves.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  closeSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:net";
import { join } from "node:path";

import {
  PULSE_STATE_DIR,
  PULSE_STREAM,
  PULSE_WAKE_FILE,
} from "../../../src/core/pulse/constants.ts";
import type { PulseCaller } from "../../../src/core/pulse/handler.ts";
import { startPulseWatch, type PulseWatchService } from "../../../src/core/pages/pulse/watch.ts";
import {
  PULSE_WATCH_STATE_SCHEMA,
  pulseWatchFiles,
  pulseWatchStaleAfterMs,
  readPulseWatchState,
  type PulseWatchState,
} from "../../../src/core/pages/pulse/watch-state.ts";
import { listenWakeServer, pulseWakeHeld } from "../../../src/core/pages/pulse/web-wake.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { partitionDir } from "../../../src/core/store/store-paths.ts";
import { processAlive } from "../../../src/core/runtime/process-alive.ts";
import { processStartIdentity } from "../../../src/core/runtime/process-identity.ts";
import { holderLiveness } from "../../../src/core/store/holder-liveness.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { deliver, machines, raiseOn, type Machine } from "./fixtures/machines.ts";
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
const servers: Server[] = [];
afterEach(async () => {
  // oxlint-disable-next-line no-await-in-loop -- each service stops before its store goes
  for (const s of services.splice(0)) await s.stop();
  for (const s of servers.splice(0)) s.close();
  for (const restore of leave.splice(0).toReversed()) restore();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const MINUTE = 60_000;

const caller: PulseCaller = {
  project: repoProject("sample-notes-box"),
  agent: "agent-one",
  session: "watch-proof-session",
  authority: "agent",
};

function writerMachine(keys: Readonly<Record<string, string>> = {}): Watched {
  const w = watchedMachine(stores, mkTemp, "dev-a", {
    writer: true,
    keys: { pulse_web: "off", ...keys },
  });
  rememberFreePort(w.store);
  leave.push(enterMachine(w));
  return w;
}

/**
 * A clock whose waits end only when they are cut short (a wake, a stop)
 * once `held` is set: then no timer starts a check.
 */
class HeldClock extends TestClock {
  held = false;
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

/** The state file's stamp: inode and modification time, `null` when there is none. */
function stampOf(path: string): string | null {
  try {
    const st = statSync(path);
    return `${st.ino}:${st.mtimeMs}`;
  } catch {
    return null;
  }
}

/** The claim of another start (this test's parent process, alive by its identity) in `w`'s state file. */
function otherClaim(w: Watched): void {
  const files = pulseWatchFiles(w.store);
  mkdirSync(files.dir, { recursive: true });
  const state = {
    schema: PULSE_WATCH_STATE_SCHEMA,
    pid: process.ppid,
    started: processStartIdentity(process.ppid),
    instance: "another start",
    since: new Date().toISOString(),
    interval_s: 60,
    writer: false,
    last_check_at: null,
    snapshot: "complete",
    web: "off",
    web_address: null,
    web_message: null,
    version: "2.6.2",
  };
  writeFileSync(files.state, `${JSON.stringify(state)}\n`);
  const at = Date.now() / 1000;
  utimesSync(files.state, at, at);
}

const wakePathOf = (w: Watched): string =>
  join(w.store.deviceStateDir, PULSE_STATE_DIR, PULSE_WAKE_FILE);

/** Hold `w`'s wake channel open for reading, as a running service does; returns the release. */
function holdWakeChannel(w: Watched): () => void {
  const path = wakePathOf(w);
  mkdirSync(join(w.store.deviceStateDir, PULSE_STATE_DIR), { recursive: true });
  if (!existsSync(path)) spawnSync("mkfifo", ["-m", "600", path], { stdio: "ignore" });
  const fd = openSync(path, constants.O_RDWR);
  return () => closeSync(fd);
}

/**
 * The running rule of 2.6.1, as an older `watch status`, session start or
 * update applies it: the start identity when it can be read, else a file
 * written within three intervals (five minutes at least).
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

describe("with no wake channel, the state file is the heartbeat at every check", () => {
  test.skipIf(process.platform === "win32")(
    "a board that cannot be read whole check after check still writes the file each time",
    async () => {
      const a = writerMachine();
      const [b] = machines(stores, "dev-b") as [Machine];
      raiseOn(b, caller, "From the other machine");
      deliver(b, a.machine);
      // Something that is no pipe and cannot be replaced holds the channel's path.
      mkdirSync(join(wakePathOf(a), "occupied"), { recursive: true });
      const clock = new TestClock();
      const started = await startPulseWatch(a.store, {
        view: PULSE_VIEW_OPERATIONS,
        configPath: a.config,
        clock,
      });
      if (started.kind !== "started") throw new Error(`not started: ${started.kind}`);
      services.push(started.service);
      expect(a.log().some((l) => l.includes("no wake channel could be made"))).toBe(true);
      // The other device's shard stops being whole, and stays so.
      const shard = listShards(partitionDir(a.machine.root, "shared"), {
        stream: PULSE_STREAM,
      }).find((s) => s.device === b.device)!;
      rmSync(shard.path);
      mkdirSync(shard.path);
      const path = pulseWatchFiles(a.store).state;
      expect(await until(() => readPulseWatchState(path)?.snapshot === "incomplete")).toBe(true);
      // Every later check is incomplete too: the file is still written at each.
      const first = stampOf(path);
      const from = clock.sleeps.length;
      expect(await until(() => clock.sleeps.length >= from + 3)).toBe(true);
      expect(await until(() => stampOf(path) !== first, 2000)).toBe(true);
    },
  );
});

describe("a service whose own start identity cannot be read", () => {
  test.skipIf(process.platform === "win32")(
    "keeps the heartbeat beside its wake channel, so an older reader still finds it",
    async () => {
      const a = writerMachine();
      const clock = new TestClock();
      const started = await startPulseWatch(a.store, {
        view: PULSE_VIEW_OPERATIONS,
        configPath: a.config,
        clock,
        startIdentity: null,
      });
      if (started.kind !== "started") throw new Error(`not started: ${started.kind}`);
      services.push(started.service);
      expect(pulseWakeHeld(a.store.deviceStateDir)).toBe(true);
      expect(await until(() => clock.sleeps.length >= 3)).toBe(true);
      const path = pulseWatchFiles(a.store).state;
      expect(readPulseWatchState(path)?.started).toBeNull();
      const first = readPulseWatchState(path)!.last_check_at;
      const from = clock.sleeps.length;
      // Ten minutes of the loop: an older reader judges by the file alone.
      expect(await until(() => clock.sleeps.length >= from + 10)).toBe(true);
      expect(await until(() => readPulseWatchState(path)?.last_check_at !== first, 2000)).toBe(
        true,
      );
      const last = Date.parse(readPulseWatchState(path)!.last_check_at!);
      expect(clock.now() - last).toBeLessThanOrEqual(2 * MINUTE);
      expect(olderReaderRuns(readPulseWatchState(path)!, statSync(path).mtimeMs, Date.now())).toBe(
        true,
      );
    },
  );
});

describe("a service whose place another start took", () => {
  test.skipIf(process.platform === "win32")(
    "leaves that start's wake channel at its stop, though it had not checked since",
    async () => {
      const a = writerMachine({ pulse_watch_interval_s: "3600" });
      const clock = new HeldClock();
      const started = await startPulseWatch(a.store, {
        view: PULSE_VIEW_OPERATIONS,
        configPath: a.config,
        clock,
      });
      if (started.kind !== "started") throw new Error(`not started: ${started.kind}`);
      expect(await until(() => clock.sleeps.length >= 2)).toBe(true);
      // From now on no timer starts a check.
      clock.held = true;
      expect(await until(() => clock.heldWaits > 0)).toBe(true);
      // Another start took the store and listens on the same channel.
      otherClaim(a);
      const release = holdWakeChannel(a);
      try {
        await started.service.stop();
        expect(lstatSync(wakePathOf(a)).isFIFO()).toBe(true);
        expect(pulseWakeHeld(a.store.deviceStateDir)).toBe(true);
        expect(readPulseWatchState(pulseWatchFiles(a.store).state)?.instance).toBe("another start");
      } finally {
        release();
      }
    },
  );

  test.skipIf(process.platform === "win32")(
    "a service that still holds its place removes its channel and its state file at its stop",
    async () => {
      const a = writerMachine();
      const started = await startPulseWatch(a.store, {
        view: PULSE_VIEW_OPERATIONS,
        configPath: a.config,
        clock: new TestClock(),
      });
      if (started.kind !== "started") throw new Error(`not started: ${started.kind}`);
      expect(lstatSync(wakePathOf(a)).isFIFO()).toBe(true);
      await started.service.stop();
      expect(existsSync(wakePathOf(a))).toBe(false);
      expect(existsSync(pulseWatchFiles(a.store).state)).toBe(false);
    },
  );
});

describe("a start that loses its claim while it starts", () => {
  test.skipIf(process.platform === "win32")(
    "leaves the other start's claim and wake channel alone",
    async () => {
      const a = writerMachine();
      const files = pulseWatchFiles(a.store);
      let release: (() => void) | null = null;
      // The first clock reading after this start's claim is on disk: another
      // start takes the store and listens on the channel.
      class TakenClock extends TestClock {
        override now(): number {
          if (release === null && readPulseWatchState(files.state)?.pid === process.pid) {
            otherClaim(a);
            release = holdWakeChannel(a);
          }
          return super.now();
        }
      }
      try {
        const started = await startPulseWatch(a.store, {
          view: PULSE_VIEW_OPERATIONS,
          configPath: a.config,
          clock: new TakenClock(),
        });
        if (started.kind === "started") services.push(started.service);
        expect(release).not.toBeNull();
        expect(started).toMatchObject({ kind: "running", pid: process.ppid });
        expect(lstatSync(wakePathOf(a)).isFIFO()).toBe(true);
        expect(pulseWakeHeld(a.store.deviceStateDir)).toBe(true);
        expect(readPulseWatchState(files.state)?.instance).toBe("another start");
      } finally {
        (release as (() => void) | null)?.();
      }
    },
  );
});

describe("a channel served by a pipe server (the Windows form)", () => {
  test.skipIf(process.platform === "win32")(
    "whose listen fails after the call returned says so",
    async () => {
      const dir = mkTemp("o2b-pulse-wake-server-");
      const path = join(dir, "wake.sock");
      const holder = createServer(() => undefined);
      servers.push(holder);
      await new Promise<void>((resolve) => holder.listen(path, resolve));
      let lost = 0;
      const channel = listenWakeServer(
        path,
        () => undefined,
        () => {
          lost += 1;
        },
      );
      expect(channel).not.toBeNull();
      expect(await until(() => lost > 0, 2000)).toBe(true);
      channel?.close();
      expect(lost).toBe(1);
    },
  );

  test.skipIf(process.platform === "win32")(
    "that listens hears a byte and is not reported lost",
    async () => {
      const dir = mkTemp("o2b-pulse-wake-server-");
      const path = join(dir, "wake.sock");
      let heard = 0;
      let lost = 0;
      const channel = listenWakeServer(
        path,
        () => {
          heard += 1;
        },
        () => {
          lost += 1;
        },
      );
      expect(channel).not.toBeNull();
      const { connect } = await import("node:net");
      expect(
        await until(() => {
          try {
            return statSync(path).isSocket();
          } catch {
            return false;
          }
        }, 2000),
      ).toBe(true);
      const socket = connect(path);
      socket.on("error", () => undefined);
      socket.end(Buffer.from([1]));
      expect(await until(() => heard > 0, 2000)).toBe(true);
      channel?.close();
      expect(lost).toBe(0);
    },
  );
});
