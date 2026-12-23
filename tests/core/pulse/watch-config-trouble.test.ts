/**
 * A machine config that cannot be read while the watch service runs never
 * ends it (review of design D10.1): the loop keeps the last good interval
 * and web page settings, names the problem once in its log, and once more
 * when it clears. Only a start exits on its configuration. The service
 * runs in this process on a clock the test moves; the machine config is
 * the test's own, made unreadable by a folder at its path.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";

import * as policyModule from "../../../src/core/brain/policy/index.ts";
import {
  appendPulseWatchLog,
  pulseWatchStatus,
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

describe("a machine config that cannot be read while the service runs", () => {
  test("the service keeps running and names the problem once, and when it clears", async () => {
    const w = watchedMachine(stores, mkTemp, "dev-a", {
      writer: true,
      // One wait of the loop is one slice: each slice the test counts is a check.
      keys: { pulse_watch_interval_s: "5" },
    });
    rememberFreePort(w.store);
    leave.push(enterMachine(w));
    const clock = new TestClock();
    const started = await startPulseWatch(w.store, {
      view: PULSE_VIEW_OPERATIONS,
      configPath: w.config,
      clock,
    });
    if (started.kind !== "started") throw new Error("not started");
    services.push(started.service);
    let ended: unknown = null;
    started.service.done.then(
      () => {
        ended = "resolved";
      },
      (err: unknown) => {
        ended = err;
      },
    );
    const text = readFileSync(w.config, "utf8");
    const aside = `${w.config}.aside`;
    renameSync(w.config, aside);
    mkdirSync(w.config);
    const checked = clock.sleeps.length;
    expect(await until(() => clock.sleeps.length > checked + 6, 10_000)).toBe(true);
    expect(ended).toBeNull();
    const named = w.log().filter((line) => / machine config cannot be read/.test(line));
    expect(named).toHaveLength(1);
    rmSync(w.config, { recursive: true });
    renameSync(aside, w.config);
    expect(readFileSync(w.config, "utf8")).toBe(text);
    expect(
      await until(() => w.log().some((line) => / machine config can be read again/.test(line))),
    ).toBe(true);
    expect(ended).toBeNull();
    expect(w.log().filter((line) => / machine config cannot be read/.test(line))).toHaveLength(1);
  });
});

test("a start whose settings writes cannot be loaded leaves no claim, and the next start runs", async () => {
  const w = watchedMachine(stores, mkTemp, "dev-a", { keys: { pulse_web: "off" } });
  leave.push(enterMachine(w));
  const start = () =>
    startPulseWatch(w.store, {
      view: PULSE_VIEW_OPERATIONS,
      configPath: w.config,
      clock: new TestClock(),
    });
  const load = spyOn(policyModule, "openPolicy").mockImplementation(() => {
    throw new Error("the settings writes cannot be loaded");
  });
  let failure: unknown = null;
  try {
    await start();
  } catch (err) {
    failure = err;
  } finally {
    load.mockRestore();
  }
  expect(String(failure)).toContain("cannot be loaded");
  expect(pulseWatchStatus(w.store, w.config, PULSE_VIEW_OPERATIONS)).toMatchObject({
    running: false,
  });
  const started = await start();
  expect(started.kind).toBe("started");
  if (started.kind === "started") services.push(started.service);
});

describe("watch status and the log", () => {
  test("watch status gives the default interval when the config cannot be read, and names why", () => {
    const w = watchedMachine(stores, mkTemp, "dev-a", { keys: { pulse_watch_interval_s: "30" } });
    leave.push(enterMachine(w));
    expect(pulseWatchStatus(w.store, w.config, PULSE_VIEW_OPERATIONS)).toMatchObject({
      interval_s: 30,
      config_problem: null,
    });
    renameSync(w.config, `${w.config}.aside`);
    mkdirSync(w.config);
    const status = pulseWatchStatus(w.store, w.config, PULSE_VIEW_OPERATIONS);
    expect(status.interval_s).toBe(60);
    expect(status.config_problem).toContain("not a regular file");
  });

  test("a line of the log is one line by the board's line-break rule", () => {
    const w = watchedMachine(stores, mkTemp, "dev-a", {});
    appendPulseWatchLog(w.store, "one\u2028two\u0085three\vfour\r\nfive", Date.now());
    const lines = w.log();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toEndWith(" one two three four five");
  });
});
