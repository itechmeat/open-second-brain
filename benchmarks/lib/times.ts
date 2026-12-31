/** Times taken again and again, and what is said about them. */
import { cpSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";

import type { Figure } from "./parts.ts";
import type { Place } from "./place.ts";
import { settle } from "./rest.ts";

function ranked(samples: readonly number[]): number[] {
  if (samples.length === 0) throw new Error("no samples were taken");
  return samples.toSorted((a, b) => a - b);
}

export function median(samples: readonly number[]): number {
  const sorted = ranked(samples);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** By nearest rank: with fewer than twenty samples the 95th percentile is the largest. */
export function percentile(samples: readonly number[], percent: number): number {
  const sorted = ranked(samples);
  return sorted[Math.max(0, Math.ceil((percent / 100) * sorted.length) - 1)]!;
}

export interface Samples<T = number> {
  /** Starts without the state and the caches of an earlier one. */
  readonly first: readonly T[];
  readonly repeated: readonly T[];
}

/** How many samples of each kind to take. */
export interface SampleCounts {
  readonly first: number;
  readonly repeated: number;
}

/** A first start costs a restored state each time, so fewer are taken. */
export const countsFor = (repeats: number): SampleCounts => ({
  first: Math.max(1, Math.ceil(repeats / 3)),
  repeated: repeats,
});

const tenth = (value: number): number => Math.round(value * 10) / 10;

export function timeFigures(name: string, samples: Samples): Figure[] {
  return (["first", "repeated"] as const).flatMap((kind) => [
    { name: `${name}/${kind}/median`, value: tenth(median(samples[kind])) },
    { name: `${name}/${kind}/p95`, value: tenth(percentile(samples[kind], 95)) },
  ]);
}

/** What the product keeps between two starts: its state, its caches and the runtime's. */
const KEPT = [".local/state", ".cache", "tmp"];
const SAVED = "kept-before";

/** Remembers the state of a place, so that `forget` can go back to it. */
export function remember(place: Place): void {
  for (const folder of KEPT) {
    cpSync(join(place.outside, folder), join(place.outside, SAVED, folder), { recursive: true });
  }
}

/**
 * Puts back what the product keeps beside the brain. The brain itself
 * stays, with what earlier samples wrote into it: the large one is too
 * large to be copied for each sample.
 */
export function forget(place: Place): void {
  for (const folder of KEPT) {
    const now = join(place.outside, folder);
    rmSync(now, { recursive: true, force: true, maxRetries: 5 });
    const saved = join(place.outside, SAVED, folder);
    if (existsSync(saved)) cpSync(saved, now, { recursive: true });
  }
}

/** Takes the samples of `once`, which returns the milliseconds it took. */
export async function takeSamples<T>(
  place: Place,
  counts: SampleCounts,
  once: () => Promise<T>,
): Promise<Samples<T>> {
  if (!existsSync(join(place.outside, SAVED))) {
    await settle(place);
    remember(place);
  }
  const first: T[] = [];
  const repeated: T[] = [];
  for (let taken = 0; taken < counts.first; taken += 1) {
    forget(place);
    first.push(await once());
    await settle(place);
  }
  for (let taken = 0; taken < counts.repeated; taken += 1) {
    repeated.push(await once());
    await settle(place);
  }
  return { first, repeated };
}

export async function timed(run: () => Promise<unknown>): Promise<number> {
  const start = performance.now();
  await run();
  return performance.now() - start;
}
