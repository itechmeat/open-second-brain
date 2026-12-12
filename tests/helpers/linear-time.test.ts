/**
 * The verdicts of the linear-time measure (`linear-time.ts`), on work whose
 * cost per size is set by a fake clock: the per-call backstop holds for
 * every measurement a verdict rests on, and a second measurement that
 * stays in the first one's window builds no larger input.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { expectLinear, type LinearOptions } from "./linear-time.ts";

let clock = 0;
let restore: (() => void) | null = null;

beforeEach(() => {
  clock = 0;
  const spy = spyOn(performance, "now").mockImplementation(() => clock);
  restore = () => spy.mockRestore();
});
afterEach(() => restore?.());

/** Work that takes `cost(size)` milliseconds of the fake clock per call, and the sizes it was built at. */
function timed(cost: (size: number) => number): {
  readonly built: number[];
  readonly run: (opts: LinearOptions) => void;
} {
  const built: number[] = [];
  return {
    built,
    run: (opts) =>
      void expectLinear(
        (size) => {
          built.push(size);
          return size;
        },
        (size) => {
          clock += cost(size);
        },
        1,
        opts,
      ),
  };
}

describe("expectLinear", () => {
  test("a retry whose larger call passes the backstop's ceiling fails", () => {
    // 1, 9 and 36 ms at sizes 1, 4 and 16: the first ratio is 9, the
    // retry's is 4, and its larger call takes 36 ms against a 10 ms ceiling.
    const costs = new Map([
      [1, 1],
      [4, 9],
      [16, 36],
    ]);
    const { run } = timed((size) => costs.get(size) ?? size * 2.25);
    expect(() => run({ ceilingMs: 10, minMs: 4, runs: 1 })).toThrow(/backstop/u);
  });

  test("a retry in the same window builds no input larger than the first window's", () => {
    // Too quick to time up to size 32, so the first measurement grows to
    // its cap of 16 and repeats the work; its larger input takes more than
    // the next-window limit, so the retry measures the same window again.
    const { built, run } = timed((size) => (size <= 32 ? 1 : size * 0.625));
    expect(() => run({ minMs: 40, runs: 1 })).toThrow(/not linear/u);
    expect(Math.max(...built)).toBe(64);
  });

  test("linear work passes, and a retry in the next window may grow", () => {
    const { run } = timed((size) => size);
    expect(() => run({ minMs: 40, runs: 1 })).not.toThrow();
  });
});
