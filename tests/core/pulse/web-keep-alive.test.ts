/**
 * The keep-alive of the page's event stream (stage 0 of the
 * resident-process work): nothing is sent while nothing changes, except
 * the comment line that keeps the connection open through the listener's
 * own idle timeout and a proxy's; one timer serves every open stream, and
 * it runs only while a stream is open.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { parsePulseWebShell } from "../../../src/core/pages/pulse/web-page.ts";
import {
  PULSE_WEB_IDLE_TIMEOUT_S,
  PULSE_WEB_KEEP_ALIVE_MS,
  PulseWebRevision,
  servePulseWeb,
} from "../../../src/core/pages/pulse/web-server.ts";
import { webBody } from "./fixtures/web-boards.ts";
import { untilAsync } from "./fixtures/watch.ts";
import { Listeners, readStream } from "./fixtures/web-http.ts";

const listeners = new Listeners();
const restore: Array<() => void> = [];
afterEach(async () => {
  for (const r of restore.splice(0)) r();
  await listeners.closeAll();
});

const SHELL = parsePulseWebShell(
  '<!doctype html><html lang="en"><head><style>body { color: #1f1f1f; }</style></head>' +
    '<body><main id="board"></main><script>"use strict"; void 0;</script></body></html>',
);

const KEEP_ALIVE = 37;

/** Count the intervals of the keep-alive period armed and not yet cleared. */
function spyIntervals(): { armed: () => number; made: () => number } {
  const real = { set: globalThis.setInterval, clear: globalThis.clearInterval };
  const live = new Set<unknown>();
  let made = 0;
  globalThis.setInterval = ((fn: () => void, ms?: number, ...args: unknown[]) => {
    const handle = real.set(fn, ms, ...args);
    if (ms === KEEP_ALIVE) {
      made += 1;
      live.add(handle);
    }
    return handle;
  }) as typeof setInterval;
  globalThis.clearInterval = ((handle: unknown) => {
    live.delete(handle);
    real.clear(handle as ReturnType<typeof setInterval>);
  }) as typeof clearInterval;
  restore.push(() => {
    globalThis.setInterval = real.set;
    globalThis.clearInterval = real.clear;
  });
  return { armed: () => live.size, made: () => made };
}

describe("the event stream's keep-alive", () => {
  test("is as rare as the listener's idle timeout allows, with a margin", () => {
    // The runtime closes a connection with nothing sent for the idle
    // timeout; it checks in ticks of about four seconds.
    expect(PULSE_WEB_KEEP_ALIVE_MS).toBeGreaterThanOrEqual(30_000);
    expect(PULSE_WEB_KEEP_ALIVE_MS).toBeLessThanOrEqual(PULSE_WEB_IDLE_TIMEOUT_S * 1000 - 10_000);
  });

  test("one timer serves every open stream, and none runs while no stream is open", async () => {
    const spy = spyIntervals();
    const listener = listeners.add(
      servePulseWeb({
        bind: "127.0.0.1",
        port: 0,
        hosts: [],
        token: null,
        storeId: "store-one",
        secret: new Uint8Array(32).fill(7),
        shell: SHELL,
        board: () => webBody([]),
        revision: new PulseWebRevision(),
        keepAliveMs: KEEP_ALIVE,
      }),
    );
    expect(spy.armed()).toBe(0);
    const origin = `http://127.0.0.1:${listener.port}`;
    const open = await Promise.all([1, 2, 3].map(() => fetch(`${origin}/events`)));
    // Every stream gets the keep-alive.
    const texts = await Promise.all(
      open.map((res) => readStream(res, (t) => t.includes(": keep-alive"), 3000)),
    );
    for (const text of texts) expect(text).toContain(": keep-alive");
    expect(spy.made()).toBe(1);
    // Every stream ended: the timer is gone.
    expect(await untilAsync(async () => spy.armed() === 0)).toBe(true);
  });
});
