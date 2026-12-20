/**
 * A time-driven change of the board (a stale mark, a retention end, a
 * deadline) is seen at its instant, and after the machine slept past it
 * within the resume bound of the wake (spec `pulse-watch`; the bound is
 * beside `WATCH_RESUME_BOUND_MS`):
 *
 *  1. an instant that passes while a check runs (after the check read the
 *     board, before the loop arms its wait) is waited for by a moment, not
 *     by a whole interval;
 *  2. a sleep is told by the wall clock running past the wait, also where
 *     the monotonic clock runs on in sleep (Windows), where the runtime's
 *     timers then end at the wake on their own;
 *  3. short sleeps under the wake threshold do not add up into a late
 *     change.
 *
 * The services run in this process on a clock the test moves.
 */
import { afterEach, describe, expect, test } from "bun:test";

import type { PulseCaller } from "../../../src/core/pulse/handler.ts";
import { PULSE_STRINGS } from "../../../src/core/pulse/i18n.ts";
import { refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import {
  startPulseWatch,
  WATCH_RESUME_BOUND_MS,
  watchWaitMs,
  type PulseWatchService,
} from "../../../src/core/pages/pulse/watch.ts";
import { pulseWatchFiles, readPulseWatchState } from "../../../src/core/pages/pulse/watch-state.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { writeOn } from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import { enterMachine, TestClock, until, watchedMachine, type Watched } from "./fixtures/watch.ts";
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
  session: "watch-due-session",
  authority: "agent",
};

/** A writer machine with an hour's interval and one blocked question; the instant it goes stale. */
function machineWithBoundary(summary: string): { w: Watched; boundary: number } {
  const w = watchedMachine(stores, mkTemp, "dev-a", {
    writer: true,
    keys: { pulse_web: "off", pulse_watch_interval_s: "3600" },
  });
  leave.push(enterMachine(w));
  writeOn(
    w.machine,
    caller,
    withChangeText({
      changes: [{ action: "raise", kind: "question", summary, waiting: "blocked" }],
    }),
  );
  const boundary = Date.parse(
    refreshPulse(w.store, { view: PULSE_VIEW_OPERATIONS, now: Date.now, configPath: w.config })
      .snapshot.next_change_at!,
  );
  return { w, boundary };
}

async function start(w: Watched, clock: TestClock): Promise<void> {
  const started = await startPulseWatch(w.store, {
    view: PULSE_VIEW_OPERATIONS,
    configPath: w.config,
    clock,
  });
  if (started.kind !== "started") throw new Error(`not started: ${started.kind}`);
  services.push(started.service);
}

const staleOn = (w: Watched, summary: string): boolean =>
  (w.page() ?? "").split("\n").some((l) => l.includes(summary) && l.includes(PULSE_STRINGS.stale));

/** When the last check that found something ran, by the state file. */
const lastCheckAt = (w: Watched): number =>
  Date.parse(readPulseWatchState(pulseWatchFiles(w.store).state)!.last_check_at!);

describe("an instant that passes while a check runs", () => {
  test("is waited for by a moment, not by the interval", () => {
    const due = Date.parse("2026-12-12T10:00:00.000Z");
    // The check read the board 2 ms before the instant; the wait is armed 1 ms after it.
    expect(watchWaitMs(due, HOUR, due + 1, due - 2)).toBe(1);
    expect(watchWaitMs(due, HOUR, due, due - 2)).toBe(1);
  });

  test("an instant the check already read is never waited for again: the interval", () => {
    const due = Date.parse("2026-12-12T10:00:00.000Z");
    expect(watchWaitMs(due, HOUR, due + 20, due + 10)).toBe(HOUR);
    expect(watchWaitMs(due, HOUR, due + 20, due)).toBe(HOUR);
  });

  test("a later instant is waited for by the time left, at most the interval", () => {
    const now = Date.parse("2026-12-12T10:00:00.000Z");
    expect(watchWaitMs(now + 5000, HOUR, now, now - 3)).toBe(5000);
    expect(watchWaitMs(now + 2 * HOUR, HOUR, now, now - 3)).toBe(HOUR);
  });

  test("with a check that takes time, the change comes within a minute of its instant", async () => {
    /** Each reading of the wall clock takes a millisecond, as a check that does work does. */
    class BusyClock extends TestClock {
      override now(): number {
        this.wall += 1;
        return this.wall;
      }
    }
    // Wherever the instant falls in the start's checks, it is seen at once.
    for (let offset = 1; offset <= 12; offset += 1) {
      const summary = `Due at offset ${offset}`;
      const { w, boundary } = machineWithBoundary(summary);
      const clock = new BusyClock(boundary - offset);
      // oxlint-disable-next-line no-await-in-loop -- one machine at a time
      await start(w, clock);
      // oxlint-disable-next-line no-await-in-loop -- one machine at a time
      expect(await until(() => staleOn(w, summary))).toBe(true);
      expect(lastCheckAt(w) - boundary).toBeLessThan(MINUTE);
      // oxlint-disable-next-line no-await-in-loop -- one machine at a time
      for (const s of services.splice(0)) await s.stop();
      for (const restore of leave.splice(0).toReversed()) restore();
      for (const s of stores.splice(0).toReversed()) s.cleanup();
    }
  });
});

describe("a sleep", () => {
  test("where the monotonic clock runs on in sleep is still told by the wall clock", async () => {
    const summary = "Due while asleep";
    const { w, boundary } = machineWithBoundary(summary);
    /** Both clocks run on in sleep (Windows): the timer in flight ends at the wake. */
    class RunningClock extends TestClock {
      sleepBoth(ms: number): void {
        this.wall += ms;
        this.mono += ms;
      }
    }
    const clock = new RunningClock(boundary - 30 * MINUTE);
    await start(w, clock);
    expect(await until(() => clock.sleeps.length >= 2)).toBe(true);
    expect(staleOn(w, summary)).toBe(false);
    const resumed = clock.now() + 2 * HOUR;
    clock.sleepBoth(2 * HOUR);
    expect(await until(() => staleOn(w, summary))).toBe(true);
    expect(lastCheckAt(w) - resumed).toBeLessThanOrEqual(WATCH_RESUME_BOUND_MS);
  });

  test("short sleeps under the wake threshold do not make a change late", async () => {
    const summary = "Due after naps";
    const { w, boundary } = machineWithBoundary(summary);
    /** Every wait the machine also naps 8 s: the wall clock runs ahead, the monotonic one does not. */
    class NappingClock extends TestClock {
      override async sleep(ms: number, signal: AbortSignal): Promise<void> {
        await super.sleep(ms, signal);
        if (!signal.aborted) this.wall += 8000;
      }
    }
    const clock = new NappingClock(boundary - 30 * MINUTE);
    await start(w, clock);
    expect(await until(() => staleOn(w, summary))).toBe(true);
    expect(lastCheckAt(w) - boundary).toBeLessThanOrEqual(WATCH_RESUME_BOUND_MS);
  });
});
