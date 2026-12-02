/**
 * The stream readers of `fixtures/web-http.ts` leave no timer behind
 * (review finding 10): a read that the stream wins clears the timer it
 * raced against, so a test that reads a stream holds no timer open.
 */
import { afterEach, expect, test } from "bun:test";

import { readStream, streamEnds } from "./fixtures/web-http.ts";

const realSet = globalThis.setTimeout;
const realClear = globalThis.clearTimeout;
afterEach(() => {
  globalThis.setTimeout = realSet;
  globalThis.clearTimeout = realClear;
});

/** Count the timers set and the ones cleared while `fn` runs. */
async function timersOf(fn: () => Promise<unknown>): Promise<{ set: number; left: number }> {
  const open = new Set<unknown>();
  let set = 0;
  globalThis.setTimeout = ((handler: () => void, ms?: number) => {
    set += 1;
    const id = realSet(() => {
      open.delete(id);
      handler();
    }, ms);
    open.add(id);
    return id;
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((id: unknown) => {
    open.delete(id);
    realClear(id as ReturnType<typeof setTimeout>);
  }) as typeof clearTimeout;
  try {
    await fn();
  } finally {
    globalThis.setTimeout = realSet;
    globalThis.clearTimeout = realClear;
  }
  for (const id of open) realClear(id as ReturnType<typeof setTimeout>);
  return { set, left: open.size };
}

const stream = (lines: string[]) =>
  new Response(
    new ReadableStream({
      start(controller) {
        for (const line of lines) controller.enqueue(new TextEncoder().encode(line));
        controller.close();
      },
    }),
  );

test("readStream clears the timer of every read the stream won", async () => {
  const counted = await timersOf(() =>
    readStream(stream(["a", "b", "c\n\n"]), (t) => t.includes("\n\n"), 5000),
  );
  expect(counted.set).toBeGreaterThan(0);
  expect(counted.left).toBe(0);
});

test("streamEnds clears its timers when the stream ends first", async () => {
  const counted = await timersOf(() => streamEnds(stream(["a", "b"]), 5000));
  expect(counted.left).toBe(0);
});
