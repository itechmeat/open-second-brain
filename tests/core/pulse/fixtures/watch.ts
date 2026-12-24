/**
 * Test helper shared by the tests of the pulse board's watch service: a
 * clock the test moves, a machine whose machine config names a view
 * folder (and, when asked, makes it the view writer), the machine's store
 * and device as this process's for the test, and waits on what the
 * service writes. Every store goes onto the caller's list and every
 * folder through the caller's temp helper, so both are taken back.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { PULSE_WATCH_LOG_FILE } from "../../../../src/core/pages/pulse/watch-state.ts";
import { PULSE_STATE_DIR } from "../../../../src/core/pulse/constants.ts";
import type { WatchClock } from "../../../../src/core/pages/pulse/watch.ts";
import { PULSE_WEB_PORT_FILE } from "../../../../src/core/pages/pulse/web-port.ts";
import { STORE_ROOT_ENV } from "../../../../src/core/store/constants.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";
import { VIEW_PULSE_PAGE } from "../../../../src/core/view/constants.ts";
import { claimViewWriter } from "../../../helpers/view-writer.ts";
import type { TestStore } from "../../../helpers/test-store.ts";
import { machines, type Machine } from "./machines.ts";
import { freePortRun } from "./web-http.ts";

/**
 * A clock the test drives: each wait of the loop passes a few real
 * milliseconds and moves both clocks on by what it was asked to wait (by
 * one millisecond when it is cut short), so a minute of the loop passes
 * in a moment. {@link suspend} moves the wall clock alone, as a machine
 * that slept.
 */
export class TestClock implements WatchClock {
  wall: number;
  mono = 0;
  /** Every wait the loop asked for, in order. */
  readonly sleeps: number[] = [];

  constructor(start: number = Date.now()) {
    this.wall = start;
  }

  now(): number {
    return this.wall;
  }

  monotonic(): number {
    return this.mono;
  }

  async sleep(ms: number, signal: AbortSignal): Promise<void> {
    this.sleeps.push(ms);
    await new Promise<void>((resolve) => {
      const timer = setTimeout(done, 3);
      function done(): void {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        resolve();
      }
      signal.addEventListener("abort", done, { once: true });
    });
    const step = signal.aborted ? 1 : ms;
    this.wall += step;
    this.mono += step;
  }

  /** The machine sleeps for `ms`: the wall clock runs on, the monotonic clock does not. */
  suspend(ms: number): void {
    this.wall += ms;
  }
}

/** The text of the file at `path`, `null` when there is none. */
function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/** Write the machine config at `config`: the agent name, the view folder `view` and `keys`. */
function writeWatchedConfig(
  config: string,
  view: string,
  keys: Readonly<Record<string, string>>,
): void {
  const lines = ["agent_name: watch-agent", `view_target: '${view}'`];
  for (const [key, value] of Object.entries(keys)) lines.push(`${key}: '${value}'`);
  writeFileSync(config, `${lines.join("\n")}\n`);
}

/** Give `w`'s machine config the further `keys` in place of the ones it had, as an owner's edit does. */
export function setMachineKeys(w: Watched, keys: Readonly<Record<string, string>>): void {
  writeWatchedConfig(w.config, w.view, keys);
}

/** Wait until `done` resolves true, polling every 10 ms, up to `ms`; whether it did. */
export async function untilAsync(done: () => Promise<boolean>, ms = 5000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // oxlint-disable-next-line no-await-in-loop -- a poll
    if (await done()) return true;
    // oxlint-disable-next-line no-await-in-loop -- a poll
    await Bun.sleep(10);
  }
  return await done();
}

/** A machine the watch service runs on. */
export interface Watched {
  readonly machine: Machine;
  readonly store: StoreHandle;
  /** Its machine config. */
  readonly config: string;
  /** Its view folder, where the Markdown page goes. */
  readonly view: string;
  /** The page's text, `null` when there is none. */
  page(): string | null;
  /** The lines of the service's log. */
  log(): string[];
}

/**
 * A machine with a view folder named in its machine config, and the
 * machine config's further `keys`. `writer` makes it the view writer.
 */
export function watchedMachine(
  stores: TestStore[],
  mkTemp: (prefix: string) => string,
  device: string,
  options: { readonly writer?: boolean; readonly keys?: Readonly<Record<string, string>> } = {},
): Watched {
  const [machine] = machines(stores, device) as [Machine];
  const store = openStore({ root: machine.root, device });
  const dir = mkTemp(`o2b-pulse-watch-${device}-`);
  const view = join(dir, "view");
  mkdirSync(view);
  const config = join(dir, "config.yaml");
  writeWatchedConfig(config, view, options.keys ?? {});
  if (options.writer === true) {
    if (!claimViewWriter(store, { agent: "t", now: Date.now }).claimed) {
      throw new Error("the view writer role could not be claimed");
    }
  }
  return {
    machine,
    store,
    config,
    view,
    page: () => readText(join(view, VIEW_PULSE_PAGE)),
    log: () =>
      (readText(join(store.deviceStateDir, PULSE_STATE_DIR, PULSE_WATCH_LOG_FILE)) ?? "")
        .split("\n")
        .filter((line) => line !== ""),
  };
}

/**
 * Make `w`'s store, device and machine config this process's until the
 * returned function runs, as they are for every process of that machine:
 * the board writes of the service (its renumbers) go to its store, and a
 * board write of the test reads the same machine config as the service.
 * Called after every store of the test was made: making a store points
 * the process at it.
 */
export function enterMachine(w: Watched): () => void {
  const names = [STORE_ROOT_ENV, "O2B_DEVICE_ID", "OPEN_SECOND_BRAIN_CONFIG"] as const;
  const saved = names.map((name) => process.env[name]);
  process.env[STORE_ROOT_ENV] = w.machine.root;
  process.env["O2B_DEVICE_ID"] = w.machine.device;
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = w.config;
  return () => {
    names.forEach((name, i) => {
      const value = saved[i];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    });
  };
}

/**
 * Remember a free loopback port as the page's port of `store`, as an
 * earlier start would have: the port rule tries it first, so the test's
 * listener never binds the product's default port.
 */
export function rememberFreePort(store: StoreHandle): number {
  const port = freePortRun(1);
  const dir = join(store.deviceStateDir, PULSE_STATE_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, PULSE_WEB_PORT_FILE), `${port}\n`);
  return port;
}

/** Wait until `done` holds, polling every 10 ms, up to `ms`; whether it held. */
export async function until(done: () => boolean, ms = 5000): Promise<boolean> {
  const end = Date.now() + ms;
  while (!done() && Date.now() < end) {
    // oxlint-disable-next-line no-await-in-loop -- a poll
    await Bun.sleep(10);
  }
  return done();
}
