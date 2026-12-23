/**
 * Which state file names a running service, and the claim of a start
 * (review of design D10.1). One rule: the process the file names is alive
 * and its start identity is the recorded one, however old the file is (a
 * machine that slept or a long check never costs a live service its
 * place). Only where the identity cannot be read (`started: null`) must
 * the file also be fresh: written within three intervals, at least five
 * minutes, and not more than one interval in the future. `watch status`,
 * the address on the page and in the session block, `open` and the session
 * start read that rule.
 *
 * A start reads the file by the rule under the start lock: a running
 * service is reported and its file left untouched; anything else is taken
 * over by this start's claim, and from then on every write of the file,
 * the start's own included, refuses to overwrite a claim that is not this
 * start's: a service that finds its claim taken stops. The files of the
 * test's own store; the live process a file names is this test's parent,
 * a process gone is a child that already ended.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";

import {
  pulseWatchStatus,
  startPulseWatch,
  type PulseWatchService,
} from "../../../src/core/pages/pulse/watch.ts";
import {
  PULSE_WATCH_STATE_SCHEMA,
  pulseWatchFiles,
  readPulseWatchState,
  runningPulseWatch,
  servedPulseWebAddress,
} from "../../../src/core/pages/pulse/watch-state.ts";
import { processStartIdentity } from "../../../src/core/runtime/process-identity.ts";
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

const MINUTE = 60_000;

function machine(): Watched {
  const w = watchedMachine(stores, mkTemp, "dev-a", { keys: { pulse_web: "off" } });
  rememberFreePort(w.store);
  leave.push(enterMachine(w));
  return w;
}

/** The pid of a child that already ended. */
async function goneProcess(): Promise<number> {
  const child = Bun.spawn([process.execPath, "--version"], { stdout: "ignore", stderr: "ignore" });
  await child.exited;
  return child.pid;
}

interface StateSpec {
  readonly pid?: number;
  /** The start identity; `undefined` reads the live one, `null` records none. */
  readonly started?: string | null;
  /** How long ago the file was written; negative is the future. */
  readonly ageMs?: number;
  readonly intervalS?: number;
  readonly instance?: string;
}

/** A state file of another process, by default this test's parent with its identity. */
function stateOf(w: Watched, spec: StateSpec = {}): void {
  const pid = spec.pid ?? process.ppid;
  const files = pulseWatchFiles(w.store);
  mkdirSync(files.dir, { recursive: true });
  writeFileSync(
    files.state,
    `${JSON.stringify({
      schema: PULSE_WATCH_STATE_SCHEMA,
      pid,
      started: spec.started === undefined ? processStartIdentity(pid) : spec.started,
      instance: spec.instance ?? "earlier",
      since: new Date(Date.now() - (spec.ageMs ?? 0)).toISOString(),
      interval_s: spec.intervalS ?? 60,
      writer: false,
      last_check_at: null,
      snapshot: "complete",
      web: "running",
      web_address: "http://127.0.0.1:7999/",
      web_message: null,
    })}\n`,
  );
  const at = (Date.now() - (spec.ageMs ?? 0)) / 1000;
  utimesSync(files.state, at, at);
}

const runs = (w: Watched): boolean => runningPulseWatch(w.store) !== null;

describe("a state file names a running service", () => {
  test("a confirmed live process runs however old its file is", () => {
    const w = machine();
    stateOf(w, { ageMs: 6 * 60 * MINUTE });
    expect(runs(w)).toBe(true);
    expect(pulseWatchStatus(w.store, w.config, PULSE_VIEW_OPERATIONS).running).toBe(true);
    expect(servedPulseWebAddress(w.store)).toBe("http://127.0.0.1:7999/");
  });

  test("a process that is gone runs not, however fresh its file is", async () => {
    const w = machine();
    stateOf(w, { pid: await goneProcess(), started: null });
    expect(runs(w)).toBe(false);
    expect(pulseWatchStatus(w.store, w.config, PULSE_VIEW_OPERATIONS)).toMatchObject({
      running: false,
      web_address: null,
    });
    expect(servedPulseWebAddress(w.store)).toBeNull();
  });

  test("without a start identity the file must be fresh: three intervals, five minutes at least", () => {
    const w = machine();
    stateOf(w, { started: null, ageMs: 4 * MINUTE, intervalS: 5 });
    expect(runs(w)).toBe(true);
    stateOf(w, { started: null, ageMs: 6 * MINUTE, intervalS: 5 });
    expect(runs(w)).toBe(false);
    stateOf(w, { started: null, ageMs: 20 * MINUTE, intervalS: 600 });
    expect(runs(w)).toBe(true);
    stateOf(w, { started: null, ageMs: 31 * MINUTE, intervalS: 600 });
    expect(runs(w)).toBe(false);
  });

  test("without a start identity, a write time more than one interval ahead is not fresh", () => {
    const w = machine();
    stateOf(w, { started: null, ageMs: -30_000, intervalS: 60 });
    expect(runs(w)).toBe(true);
    stateOf(w, { started: null, ageMs: -2 * MINUTE, intervalS: 60 });
    expect(runs(w)).toBe(false);
  });
});

describe("the claim of a start", () => {
  test("a running service is reported and its file left untouched", async () => {
    const w = machine();
    stateOf(w, { ageMs: 6 * 60 * MINUTE });
    const path = pulseWatchFiles(w.store).state;
    const before = { text: readFileSync(path, "utf8"), mtime: statSync(path).mtimeMs };
    const started = await startPulseWatch(w.store, {
      view: PULSE_VIEW_OPERATIONS,
      configPath: w.config,
      clock: new TestClock(),
    });
    expect(started).toMatchObject({ kind: "running", pid: process.ppid });
    expect({ text: readFileSync(path, "utf8"), mtime: statSync(path).mtimeMs }).toEqual(before);
  });

  test("the file of a process that is gone, or an unconfirmable stale one, is taken over", async () => {
    for (const spec of [
      { started: null, ageMs: 10 * MINUTE },
      { pid: await goneProcess(), started: null },
    ]) {
      const w = machine();
      stateOf(w, spec);
      // oxlint-disable-next-line no-await-in-loop -- one machine at a time
      const started = await startPulseWatch(w.store, {
        view: PULSE_VIEW_OPERATIONS,
        configPath: w.config,
        clock: new TestClock(),
      });
      expect(started.kind).toBe("started");
      if (started.kind === "started") services.push(started.service);
      expect(readPulseWatchState(pulseWatchFiles(w.store).state)?.pid).toBe(process.pid);
    }
  });

  test("a claim taken while the start runs is never written over by the start", async () => {
    const w = machine();
    const pending = startPulseWatch(w.store, {
      view: PULSE_VIEW_OPERATIONS,
      configPath: w.config,
      clock: new TestClock(),
    });
    // The claim is written; the start awaits its listener. Another start takes the claim now.
    stateOf(w, { instance: "the start that took over" });
    const started = await pending;
    if (started.kind === "started") services.push(started.service);
    expect(started.kind).toBe("running");
    expect(readPulseWatchState(pulseWatchFiles(w.store).state)?.instance).toBe(
      "the start that took over",
    );
  });

  test("a claim of a start that is not running is taken back: the service goes on", async () => {
    const w = machine();
    const started = await startPulseWatch(w.store, {
      view: PULSE_VIEW_OPERATIONS,
      configPath: w.config,
      clock: new TestClock(),
    });
    if (started.kind !== "started") throw new Error("not started");
    services.push(started.service);
    let ended = false;
    void started.service.done.then(() => {
      ended = true;
    });
    // The file is lost; a start claims it and dies before its listener.
    const path = pulseWatchFiles(w.store).state;
    rmSync(path);
    stateOf(w, { pid: await goneProcess(), started: null, instance: "a start that died" });
    expect(
      await until(() => readPulseWatchState(path)?.instance !== "a start that died", 4000),
    ).toBe(true);
    expect(ended).toBe(false);
    expect(readPulseWatchState(path)?.pid).toBe(process.pid);
    expect(w.log().some((line) => / took the state file back /.test(line))).toBe(true);
  });

  test("a service whose claim another start took stops at its next check", async () => {
    const w = machine();
    const started = await startPulseWatch(w.store, {
      view: PULSE_VIEW_OPERATIONS,
      configPath: w.config,
      clock: new TestClock(),
    });
    if (started.kind !== "started") throw new Error("not started");
    let ended = false;
    void started.service.done.then(() => {
      ended = true;
    });
    stateOf(w, { instance: "the start that took over" });
    expect(await until(() => ended, 4000)).toBe(true);
    // It leaves the other start's file alone.
    expect(readPulseWatchState(pulseWatchFiles(w.store).state)?.instance).toBe(
      "the start that took over",
    );
  });
});
