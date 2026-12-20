/**
 * A running watch service whose store goes away (review of design D10.1):
 * a store root absent at every check for ten minutes ends the service with
 * the configuration exit, and its device-local state folder is not made
 * again; a store that comes back sooner (a syncer, a mounted disk) is
 * followed again with no restart. The service runs in this process on a
 * clock the test moves, one check per wait; the store is the test's own,
 * moved aside and back.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, renameSync, rmSync } from "node:fs";

import {
  pulseWatchFiles,
  startPulseWatch,
  type PulseWatchService,
} from "../../../src/core/pages/pulse/watch.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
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

setDefaultTimeout(30_000);

const MINUTE = 60_000;

async function started(clock: TestClock): Promise<{ w: Watched; service: PulseWatchService }> {
  const w = watchedMachine(stores, mkTemp, "dev-a", {
    keys: { pulse_web: "off", pulse_watch_interval_s: "5" },
  });
  rememberFreePort(w.store);
  leave.push(enterMachine(w));
  const start = await startPulseWatch(w.store, {
    view: PULSE_VIEW_OPERATIONS,
    configPath: w.config,
    clock,
  });
  if (start.kind !== "started") throw new Error("not started");
  services.push(start.service);
  return { w, service: start.service };
}

describe("the store goes away while the service runs", () => {
  test("absent for ten minutes: the service ends on its configuration, its state folder not made again", async () => {
    const clock = new TestClock();
    const { w, service } = await started(clock);
    let ended = false;
    void service.done.then(() => {
      ended = true;
    });
    const aside = `${w.machine.root}.aside`;
    renameSync(w.machine.root, aside);
    rmSync(pulseWatchFiles(w.store).dir, { recursive: true, force: true });
    const from = clock.now();
    expect(await until(() => ended, 10_000)).toBe(true);
    expect(clock.now() - from).toBeGreaterThanOrEqual(10 * MINUTE);
    expect(service.endReason()).toBe("store-gone");
    expect(existsSync(pulseWatchFiles(w.store).dir)).toBe(false);
    renameSync(aside, w.machine.root);
  });

  test("back sooner: the service follows it again, with no restart", async () => {
    const clock = new TestClock();
    const { w, service } = await started(clock);
    let ended = false;
    void service.done.then(() => {
      ended = true;
    });
    const aside = `${w.machine.root}.aside`;
    renameSync(w.machine.root, aside);
    const from = clock.now();
    expect(await until(() => clock.now() - from > 3 * MINUTE, 10_000)).toBe(true);
    renameSync(aside, w.machine.root);
    expect(await until(() => clock.now() - from > 15 * MINUTE, 10_000)).toBe(true);
    expect(ended).toBe(false);
    expect(w.log().some((line) => / store root is gone/.test(line))).toBe(true);
    expect(w.log().some((line) => / store root is back/.test(line))).toBe(true);
  });
});
