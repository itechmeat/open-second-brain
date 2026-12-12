/**
 * Ceiling for the regression guards that prove a pass over a large input
 * stays linear. A quadratic pass over 256 KiB takes tens of seconds (the old
 * quote normaliser: 50 s, the old fence mask: 20 s); linear code takes well
 * under 0.5 s on a quiet runner and has been observed up to about 4 s on a
 * loaded CI runner, so the ceiling keeps an order of magnitude over the quiet
 * case while still sitting far below any quadratic time.
 */
export const LINEAR_CEILING_MS = 5000;

/**
 * The backstop of {@link expectLinear}: no single call of the work on the
 * larger input may take longer. It is not what proves the growth (the ratio
 * does); it only catches a pass that has become hopelessly slow at every
 * size, and sits far above what a loaded runner adds to linear code.
 */
export const LINEAR_BACKSTOP_MS = 30_000;

/**
 * A test that calls {@link expectLinear} runs its work at two sizes many
 * times, and twice over when the first measurement fails, so it gets a
 * time-out of its own, far above what that takes.
 */
export const LINEAR_TEST_TIMEOUT_MS = 120_000;

/** How many times its starting size the smaller input may grow to at most. */
export const LINEAR_MAX_GROWTH = 16;

/**
 * The second measurement of {@link expectLinear} moves to the next window
 * of sizes only while a sample of the first one's larger input takes at
 * most this long: the next window's larger input is `factor` times larger
 * again, so past it the same window is measured again, and a test stays
 * well inside {@link LINEAR_TEST_TIMEOUT_MS}.
 */
export const LINEAR_NEXT_WINDOW_MS = 500;

export interface LinearOptions {
  /** How many times larger the second input is than the first. Default 4. */
  readonly factor?: number;
  /**
   * Timed samples of each size, taken in turn after one warm-up of each;
   * the least time of each size counts. Default 5.
   */
  readonly runs?: number;
  /**
   * Bound on the least time of the larger input over the least time of the
   * smaller. Linear work gives about `factor`, quadratic work about `factor`
   * squared; the default, twice `factor`, sits between the two.
   */
  readonly maxRatio?: number;
  /**
   * The largest size the smaller input may grow to while it is too quick to
   * time (see {@link LinearOptions.minMs}); the larger input is `factor`
   * times it. Set it where a larger input would no longer take the path the
   * test is about (a read limit). The smaller input never grows past
   * {@link LINEAR_MAX_GROWTH} times the size it starts at either, so work
   * that reads only part of its input does not grow it without end. Past
   * either bound, the work is repeated within one sample instead.
   */
  readonly maxSize?: number;
  /**
   * Every sample takes at least about this long. A sample of the smaller
   * input makes `factor` times as many calls as one of the larger, so one
   * call of the smaller input must take this over `factor`: its size doubles
   * until it does, and where `maxSize` stops the doubling, the work is
   * repeated within one sample until it does. Default 40 ms, long enough
   * that a timer tick, a collection or a tier-up of the interpreter is a
   * small part of it.
   */
  readonly minMs?: number;
  /** See {@link LINEAR_BACKSTOP_MS}. */
  readonly ceilingMs?: number;
}

export interface LinearMeasure {
  /** The smaller size. */
  readonly size: number;
  /**
   * How many calls of the work on the larger input one sample makes; a
   * sample of the smaller input makes `factor` times as many.
   */
  readonly repeat: number;
  /** The least time of `repeat` calls on the smaller input. */
  readonly smallMs: number;
  /** The least time of `repeat` calls on the larger input. */
  readonly largeMs: number;
  readonly ratio: number;
}

/** The time of `repeat` calls of the work on one input, after a collection. */
function sample<T>(work: (input: T) => void, input: T, repeat: number): number {
  Bun.gc(true);
  const started = performance.now();
  for (let k = 0; k < repeat; k += 1) work(input);
  return performance.now() - started;
}

/**
 * Times the same work at `size` and at `factor` times `size` in this
 * process and returns how much longer the larger input took. Sizes are
 * whatever `build` reads them as (characters, lines, entries).
 *
 * A sample is made long enough to time (see {@link LinearOptions.minMs}),
 * and samples of both sizes last about as long: one of the smaller input
 * makes `factor` times as many calls. On a loaded machine a short sample
 * can fall between two preemptions while a long one cannot, so samples of
 * unequal length would make the larger input look slower than it is. The
 * sizes are sampled in turn, so a busy moment of the machine falls on both,
 * and the least time of each counts: load only ever adds time, so the least
 * time is the one closest to the work's own cost.
 */
export function measureGrowth<T>(
  build: (size: number) => T,
  work: (input: T) => void,
  size: number,
  opts: LinearOptions = {},
): LinearMeasure {
  const factor = opts.factor ?? 4;
  const runs = opts.runs ?? 5;
  const callMs = (opts.minMs ?? 40) / factor;
  const maxSize = Math.min(opts.maxSize ?? Number.POSITIVE_INFINITY, size * LINEAR_MAX_GROWTH);
  const least = (input: T, repeat: number): number =>
    Math.min(sample(work, input, repeat), sample(work, input, repeat));
  let n = size;
  let small = build(n);
  work(small);
  let ms = least(small, 1);
  while (ms < callMs && n * 2 <= maxSize) {
    n *= 2;
    small = build(n);
    work(small);
    ms = least(small, 1);
  }
  let repeat = 1;
  while (ms < callMs) {
    repeat *= 2;
    ms = least(small, repeat);
  }
  const large = build(n * factor);
  work(large);
  let smallMs = Number.POSITIVE_INFINITY;
  let largeMs = Number.POSITIVE_INFINITY;
  for (let run = 0; run < runs; run += 1) {
    smallMs = Math.min(smallMs, sample(work, small, repeat * factor) / factor);
    largeMs = Math.min(largeMs, sample(work, large, repeat));
  }
  return { size: n, repeat, smallMs, largeMs, ratio: largeMs / Math.max(smallMs, 0.001) };
}

function described(m: LinearMeasure, factor: number): string {
  const calls = m.repeat === 1 ? "" : ` (${m.repeat} calls a sample)`;
  return (
    `size ${m.size} took ${m.smallMs.toFixed(2)} ms, ${factor} times that took ` +
    `${m.largeMs.toFixed(2)} ms${calls}, a ratio of ${m.ratio.toFixed(1)}`
  );
}

/**
 * Proves `work` grows linearly with its input: see {@link measureGrowth}.
 * The ratio of the two least times is bounded, so the proof does not depend
 * on how fast the machine is.
 *
 * It fails only when a second, independent measurement exceeds the bound
 * as well. Load on the machine is not correlated between two measurements:
 * to inflate a ratio it must slow every sample of the larger input while
 * sparing one of the smaller, and do so again in the second measurement. A
 * term that grows faster than the input is in the work itself and shows in
 * both. The second measurement builds its inputs again and starts at the
 * first one's larger size (within `maxSize` and {@link
 * LINEAR_NEXT_WINDOW_MS}), so its window of sizes does not overlap the
 * first: a regular expression engine leaves its fast path at a fixed size,
 * a step in cost that is linear on both sides, and such a step can lie
 * inside one window but not inside both, while a term that grows with the
 * square of the input shows in every window. A second measurement that
 * stays in the first one's window does not grow its smaller input past the
 * first one's size. {@link LINEAR_BACKSTOP_MS} bounds one call on the
 * larger input of each measurement a verdict rests on, only as a backstop.
 */
export function expectLinear<T>(
  build: (size: number) => T,
  work: (input: T) => void,
  size: number,
  opts: LinearOptions = {},
): LinearMeasure {
  const factor = opts.factor ?? 4;
  const maxRatio = opts.maxRatio ?? factor * 2;
  const ceilingMs = opts.ceilingMs ?? LINEAR_BACKSTOP_MS;
  const backstop = (m: LinearMeasure): void => {
    if (m.largeMs / m.repeat > ceilingMs) {
      throw new Error(`over the backstop of ${ceilingMs} ms: ${described(m, factor)}`);
    }
  };
  const first = measureGrowth(build, work, size, opts);
  backstop(first);
  if (first.ratio <= maxRatio) return first;
  const next = Math.max(
    first.largeMs <= LINEAR_NEXT_WINDOW_MS
      ? Math.min(first.size * factor, opts.maxSize ?? Number.POSITIVE_INFINITY)
      : first.size,
    first.size,
  );
  // In the same window the smaller input stays at the first one's size: a
  // fresh allowance to grow would build a larger input than the window has.
  const second = measureGrowth(
    build,
    work,
    next,
    next === first.size ? { ...opts, maxSize: first.size } : opts,
  );
  backstop(second);
  if (second.ratio <= maxRatio) return second;
  throw new Error(
    `not linear, over ${maxRatio} twice: ${described(first, factor)}; ` +
      `then ${described(second, factor)}`,
  );
}
