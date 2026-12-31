/** The time from the start of each server of the plugin until it has listed its tools. */
import { STORE_SIZES, type Figure, type Metric } from "../lib/parts.ts";
import { greet, startServer } from "../lib/server.ts";
import { countsFor, takeSamples, timeFigures } from "../lib/times.ts";
import { pluginServers } from "../lib/tool-lists.ts";

export default {
  dimension: "time",
  title: "Start of each server until its tools are listed",
  unit: "ms",
  stores: STORE_SIZES,
  async measure({ build, brain, repeats }) {
    const figures: Figure[] = [];
    for (const size of STORE_SIZES) {
      const place = await brain(size);
      for (const [name, args] of Object.entries(pluginServers(build))) {
        const once = async (): Promise<number> => {
          const start = performance.now();
          const client = startServer(place, args);
          try {
            await greet(client);
            return performance.now() - start;
          } finally {
            await client.close();
          }
        };
        const samples = await takeSamples(place, countsFor(repeats), once);
        figures.push(...timeFigures(`${size}/${name}`, samples));
      }
    }
    return figures;
  },
} satisfies Metric;
