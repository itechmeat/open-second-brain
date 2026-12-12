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
 * The backstop of {@link expectLinear}: no single timed run of the larger
 * input may take longer. It is not what proves the growth (the ratio does);
 * it only catches a pass that has become hopelessly slow at every size, and
 * sits far above what a loaded runner adds to linear code.
 */
export const LINEAR_BACKSTOP_MS = 30_000;

/**
 * A test that calls {@link expectLinear} runs its work at two sizes several
 * times, so it gets a time-out of its own, far above the backstop's need.
 */
export const LINEAR_TEST_TIMEOUT_MS = 120_000;

export interface LinearOptions {
  /** How many times larger the second input is than the first. Default 4. */
  readonly factor?: number;
  /** Timed runs of each size after one warm-up of each; the best counts. Default 3. */
  readonly runs?: number;
  /**
   * Bound on the best time of the larger input over the best time of the
   * smaller. Linear work gives about `factor`, quadratic work about
   * `factor` squared; the default, twice `factor`, sits between the two.
   */
  readonly maxRatio?: number;
  /**
   * The largest size the smaller input may grow to while it is too quick to
   * time (see {@link LinearOptions.minMs}); the larger input is `factor`
   * times it. Set it where a larger input would no longer take the path the
   * test is about (a read limit). Default: no limit.
   */
  readonly maxSize?: number;
  /** The smaller input doubles until its best run takes this long. Default 5 ms. */
  readonly minMs?: number;
  /** See {@link LINEAR_BACKSTOP_MS}. */
  readonly ceilingMs?: number;
}

export interface LinearMeasure {
  readonly size: number;
  readonly smallMs: number;
  readonly largeMs: number;
  readonly ratio: number;
}

function timed(work: () => void): number {
  Bun.gc(true);
  const started = performance.now();
  work();
  return performance.now() - started;
}

/**
 * Times the same work at `size` and at `factor` times `size` in this
 * process, takes the best of several runs of each (the runs alternate, so a
 * busy moment of the machine falls on both sizes), and returns how much
 * longer the larger input took. Sizes are whatever `build` reads them as
 * (characters, lines, entries). While the smaller input is too quick to
 * time, its size doubles first.
 */
export function measureGrowth<T>(
  build: (size: number) => T,
  work: (input: T) => void,
  size: number,
  opts: LinearOptions = {},
): LinearMeasure {
  const factor = opts.factor ?? 4;
  const runs = opts.runs ?? 3;
  const minMs = opts.minMs ?? 5;
  const maxSize = opts.maxSize ?? Number.POSITIVE_INFINITY;
  let n = size;
  let small = build(n);
  work(small);
  let smallMs = Math.min(
    timed(() => work(small)),
    timed(() => work(small)),
  );
  while (smallMs < minMs && n * 2 <= maxSize) {
    n *= 2;
    small = build(n);
    work(small);
    smallMs = Math.min(
      timed(() => work(small)),
      timed(() => work(small)),
    );
  }
  const large = build(n * factor);
  work(large);
  let largeMs = Number.POSITIVE_INFINITY;
  for (let run = 0; run < runs; run += 1) {
    smallMs = Math.min(
      smallMs,
      timed(() => work(small)),
    );
    largeMs = Math.min(
      largeMs,
      timed(() => work(large)),
    );
  }
  return { size: n, smallMs, largeMs, ratio: largeMs / Math.max(smallMs, 0.001) };
}

/**
 * Proves `work` grows linearly with its input: see {@link measureGrowth}.
 * The ratio of the two best times is bounded, so the proof does not depend
 * on how fast the machine is; {@link LINEAR_BACKSTOP_MS} bounds the larger
 * run only as a backstop.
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
  const m = measureGrowth(build, work, size, opts);
  const said = `size ${m.size} took ${m.smallMs.toFixed(2)} ms, ${factor} times that took ${m.largeMs.toFixed(2)} ms`;
  if (m.ratio > maxRatio) {
    throw new Error(`not linear: ${said}, a ratio of ${m.ratio.toFixed(1)} over ${maxRatio}`);
  }
  if (m.largeMs > ceilingMs) {
    throw new Error(`over the backstop of ${ceilingMs} ms: ${said}`);
  }
  return m;
}
