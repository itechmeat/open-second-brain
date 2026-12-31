/**
 * The time of the two tools a session reads its brain with. The first
 * call is the first of a new server, the repeated ones are later calls
 * to the same server.
 */
import { STORE_SIZES, type Figure, type Metric } from "../lib/parts.ts";
import { settle } from "../lib/rest.ts";
import { greet, startServer } from "../lib/server.ts";
import { countsFor, timed, timeFigures } from "../lib/times.ts";
import { pluginServers } from "../lib/tool-lists.ts";

const SERVER = "open-second-brain-writer";
const CALLS = [
  { name: "brain_context", arguments: {} },
  { name: "brain_pulse", arguments: { op: "read" } },
];

export default {
  dimension: "time",
  title: "Reading the brain and the board with a tool",
  unit: "ms",
  stores: STORE_SIZES,
  async measure({ build, brain, repeats }) {
    const args = pluginServers(build)[SERVER];
    if (args === undefined) throw new Error(`the plugin declares no server ${SERVER}`);
    const figures: Figure[] = [];
    for (const size of STORE_SIZES) {
      const place = await brain(size);
      await settle(place);
      for (const call of CALLS) {
        const first: number[] = [];
        const repeated: number[] = [];
        const counts = countsFor(repeats);
        for (let start = 0; start < counts.first; start += 1) {
          const client = startServer(place, args);
          const once = (): Promise<number> =>
            timed(async () => {
              const { isError } = await client.ask("tools/call", call);
              if (isError === true) throw new Error(`${call.name} answered with an error`);
            });
          try {
            await greet(client);
            first.push(await once());
            for (let again = 0; again < Math.ceil(counts.repeated / counts.first); again += 1) {
              repeated.push(await once());
            }
          } finally {
            await client.close();
          }
          await settle(place);
        }
        figures.push(...timeFigures(`${size}/${call.name}`, { first, repeated }));
      }
    }
    return figures;
  },
} satisfies Metric;
