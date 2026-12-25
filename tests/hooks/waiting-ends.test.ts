/**
 * The wait of a session start for the handoff note of the session that ended
 * just before it (change capture-own-words, design 2.8), over a real outbox
 * and a clock of the test.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { HANDOFF_WAIT_MS, handoffWritten, waitingEnds } from "../../hooks/lib/waiting-ends.ts";
import { captureSessionKey } from "../../src/core/delivery/anticipatory-queue.ts";
import { makeScratch, put, type Scratch, SECOND, T0 } from "../core/delivery/fixtures/outbox.ts";

let scratch: Scratch;
beforeEach(() => {
  scratch = makeScratch();
});
afterEach(() => scratch.cleanup());

/** Wait on a clock that begins at `from`; `slept` is told of each sleep. Returns what the wait took. */
async function waited(from: number, slept: (now: number) => void = () => {}): Promise<number> {
  let now = from;
  await handoffWritten(scratch.outbox, {
    now: () => now,
    sleep: async (ms) => {
      now += ms;
      slept(now);
    },
  });
  return now - from;
}

test("a start waits half a second for an end that stays, and not for an empty outbox or another event", async () => {
  expect(await waited(T0)).toBe(0);
  await put(scratch.outbox, { at: T0, session: "s1" });
  expect(await waited(T0)).toBe(0);
  await put(scratch.outbox, { at: T0 + 1, event: "SessionEnd", session: "s1" });
  expect(await waited(T0 + 2)).toBe(HANDOFF_WAIT_MS);
  expect(HANDOFF_WAIT_MS).toBe(500);
});

test("it goes on as soon as the end was captured", async () => {
  const { name } = await put(scratch.outbox, { at: T0, event: "SessionEnd", session: "s1" });
  const took = await waited(T0 + 1, (now) => {
    if (now >= T0 + 100) rmSync(join(scratch.outbox, name), { force: true });
  });
  expect(took).toBeGreaterThanOrEqual(99);
  expect(took).toBeLessThan(200);
});

test("an end that something keeps back for longer delays no start, and is told of all the same", async () => {
  await put(scratch.outbox, { at: T0, event: "SessionEnd", session: "s1" });
  await put(scratch.outbox, { at: T0 + 1, event: "SessionEnd", session: null });
  expect(await waited(T0 + 61 * SECOND)).toBe(0);
  // Nor does one from the future: the clock was moved back since.
  expect(await waited(T0 - 61 * SECOND)).toBe(0);
  expect(waitingEnds(scratch.outbox)).toEqual([
    { session: captureSessionKey("s1"), at: new Date(T0).toISOString() },
  ]);
});
