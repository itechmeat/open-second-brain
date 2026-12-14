/**
 * The process-wide read slots of the shared MCP process (`ReadSlots`,
 * `src/core/serving/stdio.ts`): at most the limit taken at once, a waiting read
 * gets a released slot in arrival order, and a release given twice frees
 * one slot only.
 */

import { describe, expect, test } from "bun:test";

import {
  ReadSlots,
  SHARED_READ_CONCURRENCY,
  STDIO_READ_CONCURRENCY,
} from "../../src/core/serving/stdio.ts";

describe("read slots", () => {
  test("the shared cap is above one connection's and below two sessions' sum plus one", () => {
    expect(SHARED_READ_CONCURRENCY).toBeGreaterThanOrEqual(STDIO_READ_CONCURRENCY);
    expect(SHARED_READ_CONCURRENCY).toBeLessThanOrEqual(2 * STDIO_READ_CONCURRENCY);
  });

  test("hands slots over in arrival order and never exceeds the limit", async () => {
    const slots = new ReadSlots(2);
    const a = await slots.acquire();
    const b = await slots.acquire();
    expect(slots.inUse).toBe(2);
    const order: string[] = [];
    const c = slots.acquire().then((release) => {
      order.push("c");
      return release;
    });
    const d = slots.acquire().then((release) => {
      order.push("d");
      return release;
    });
    await Promise.resolve();
    expect(slots.waiting).toBe(2);
    expect(order).toEqual([]);
    a();
    a(); // a second release of one slot frees nothing more
    const releaseC = await c;
    expect(order).toEqual(["c"]);
    expect(slots.inUse).toBe(2);
    b();
    const releaseD = await d;
    expect(order).toEqual(["c", "d"]);
    releaseC();
    releaseD();
    expect(slots.inUse).toBe(0);
    expect(slots.waiting).toBe(0);
  });

  test("refuses a limit below one", () => {
    expect(() => new ReadSlots(0)).toThrow();
  });
});
