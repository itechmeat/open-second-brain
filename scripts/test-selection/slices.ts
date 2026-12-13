/**
 * Deterministic slices of an affected selection for each platform.
 *
 * Weights come from the platform's staged timings (the starting map with
 * its run files replayed, `scripts/test-timings.ts stage`) and only
 * balance the slices: they never decide whether a file runs. The result
 * does not depend on the order the files or the timings are listed in.
 */

import { compareCodeUnits, type Platform, PLATFORM_SLICES } from "./plan.ts";

/** The weight in milliseconds of every inventory file on one platform. */
export function weights(
  inventory: ReadonlyArray<string>,
  timingsText: string | null,
): Map<string, number> {
  const measured = new Map<string, number>();
  let parsed: unknown = null;
  if (timingsText !== null) {
    try {
      parsed = JSON.parse(timingsText);
    } catch {
      parsed = null;
    }
  }
  const files =
    typeof parsed === "object" && parsed !== null
      ? (parsed as { files?: unknown }).files
      : undefined;
  if (typeof files === "object" && files !== null && !Array.isArray(files)) {
    for (const [key, value] of Object.entries(files as Record<string, unknown>)) {
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) continue;
      measured.set(key.replaceAll("\\", "/"), Math.ceil(value));
    }
  }
  const valid = inventory
    .map((path) => measured.get(path))
    .filter((value): value is number => value !== undefined);
  const fallback = valid.length === 0 ? 1 : median(valid);
  return new Map(
    inventory.map((path) => [path, valid.length === 0 ? 1 : (measured.get(path) ?? fallback)]),
  );
}

/** The median, the average of the middle pair rounded up for an even count. */
export function median(values: ReadonlyArray<number>): number {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : Math.ceil((sorted[mid - 1]! + sorted[mid]!) / 2);
}

/** The number of slices a subset of weight `subset` of an inventory of weight `total` gets. */
export function sliceCount(files: number, subset: number, total: number, maximum: number): number {
  return Math.min(files, maximum, Math.max(1, Math.ceil((subset * maximum) / total)));
}

/**
 * Assign `selected` to slices: heaviest first (equal weights by path) to
 * the least loaded slice (ties to the lowest number); each slice sorted by
 * path. Every file lands in exactly one nonempty slice.
 */
export function assignSlices(
  platform: Platform,
  selected: ReadonlyArray<string>,
  weight: ReadonlyMap<string, number>,
): string[][] {
  const maximum = PLATFORM_SLICES[platform];
  const total = [...weight.values()].reduce((sum, w) => sum + w, 0);
  const subset = selected.reduce((sum, path) => sum + (weight.get(path) ?? 1), 0);
  const count = sliceCount(selected.length, subset, Math.max(total, subset), maximum);
  const order = selected.toSorted(
    (a, b) => (weight.get(b) ?? 1) - (weight.get(a) ?? 1) || compareCodeUnits(a, b),
  );
  const slices: string[][] = Array.from({ length: count }, () => []);
  const load = new Array<number>(count).fill(0);
  for (const path of order) {
    let target = 0;
    for (let i = 1; i < count; i += 1) if (load[i]! < load[target]!) target = i;
    slices[target]!.push(path);
    load[target]! += weight.get(path) ?? 1;
  }
  return slices.map((slice) => slice.toSorted(compareCodeUnits));
}
