/**
 * The time of the hooks at each occasion: of each one, and as `all` the
 * time a person waits, which is until the last of those is done that do
 * not run in the background.
 */
import { hookCases, prepareTranscript, timeHooks } from "../lib/hook-cases.ts";
import { STORE_SIZES, type Figure, type Metric } from "../lib/parts.ts";
import { countsFor } from "../lib/times.ts";

export default {
  dimension: "time",
  title: "Hooks by occasion, started together",
  unit: "ms",
  stores: STORE_SIZES,
  async measure({ build, brain, repeats }) {
    const figures: Figure[] = [];
    for (const size of STORE_SIZES) {
      const place = await brain(size);
      prepareTranscript(place);
      for (const { name, payload } of hookCases(build)) {
        const counts = countsFor(repeats);
        figures.push(...(await timeHooks(place, `${size}/${name}`, payload, counts)));
      }
    }
    return figures;
  },
} satisfies Metric;
