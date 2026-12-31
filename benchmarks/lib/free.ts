/**
 * The free level: metrics taken on a synthetic brain, without a model, an
 * account or a network.
 */
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { synthesiseBrain } from "../seeds/brain.ts";
import { STORE_BYTES } from "../seeds/store.ts";
import { buildHash, metricHashes } from "./hashes.ts";
import type { Parts, StoreSize } from "./parts.ts";
import type { Place } from "./place.ts";
import { select } from "./registry.ts";
import { settle } from "./rest.ts";
import { appendResults, NO_HOST, NO_MODEL, type FigureLine } from "./result.ts";

export const RESULTS_FILE = "results.jsonl";

export interface FreeRun {
  /** The folder of raw results and brains, outside version control. */
  readonly work: string;
  readonly metrics: readonly string[];
  readonly arm: string;
  readonly build: string;
  readonly repeats: number;
  readonly round?: number;
  readonly report?: (line: string) => void;
}

/** Takes each selected metric once and appends its figures to the results. */
export async function runMetrics(parts: Parts, run: FreeRun): Promise<FigureLine[]> {
  const selected = run.metrics.map((id) => select(parts.metrics, "metric", id));
  const build = buildHash(run.build);
  const lines: FigureLine[] = [];
  for (const one of selected) {
    const { id, part: metric } = one;
    const hashes = metricHashes(one, parts.root);
    run.report?.(`${id}: ${metric.title}`);
    const brains = join(run.work, "brains", `${id}-${process.pid}`);
    let made = 0;
    const places: Place[] = [];
    const brain = async (size: StoreSize): Promise<Place> => {
      const outside = join(brains, `${size}-${++made}`);
      mkdirSync(outside, { recursive: true });
      const place = await synthesiseBrain(outside, run.build, STORE_BYTES[size]);
      places.push(place);
      return place;
    };
    try {
      const figures = await metric.measure({ build: run.build, brain, repeats: run.repeats });
      const taken = figures.map(({ name, value }): FigureLine => ({
        dimension: metric.dimension,
        id,
        part: name,
        arm: run.arm,
        host: NO_HOST,
        model: NO_MODEL,
        round: run.round ?? 1,
        sample: "first",
        value,
        unit: metric.unit,
        build,
        ...hashes,
      }));
      appendResults(join(run.work, RESULTS_FILE), taken);
      lines.push(...taken);
    } finally {
      // A worker that still writes would bring a removed folder back.
      const settled = await Promise.allSettled(places.map(settle));
      rmSync(brains, { recursive: true, force: true });
      await Promise.all(
        settled.map((one) => (one.status === "rejected" ? Promise.reject(one.reason) : one)),
      );
    }
  }
  return lines;
}
